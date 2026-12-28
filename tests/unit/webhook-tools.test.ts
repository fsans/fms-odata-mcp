import { describe, test, expect, beforeEach, afterEach, jest } from '@jest/globals';
import axios from 'axios';
import { ODataClient } from '../../src/odata-client';
import { connectionManager } from '../../src/connection';
import { getAllTools, handleToolCall } from '../../src/tools/index';
import { webhookReadTools, webhookWriteTools } from '../../src/tools/webhooks';

describe('webhook tools', () => {
  let http: any;
  const base = 'https://fms-a.example.com/fmi/odata/v4/db_a';
  const env = { ...process.env };
  const version = (v: string) => ({ data: `<Annotation Term="Org.OData.Core.V1.ProductVersion" String="${v}"/>` });
  const hook = { webhookID: 3, tableName: 't', endpointHeaders: { Authorization: 'secret' }, queryHeaders: { Prefer: 'secret' } };
  const run = (name: string, args: any = {}) => handleToolCall(`fm_odata_${name}`, args);

  beforeEach(() => {
    process.env.FM_ALLOW_WEBHOOKS = 'true';
    delete process.env.FM_ALLOW_SCHEMA_EDITS;
    http = {
      get: jest.fn<any>().mockResolvedValue({ data: { webhooks: [hook] } }),
      post: jest.fn<any>().mockResolvedValue({ data: { webhookResult: { webhookID: 3 } } }),
      interceptors: { request: { use: jest.fn() }, response: { use: jest.fn() } },
    };
    jest.spyOn(axios, 'create').mockReturnValue(http);
    const client = new ODataClient({ server: 'https://fms-a.example.com', database: 'db_a', user: 'user_a', password: 'x' });
    jest.spyOn(connectionManager, 'getCurrentClient').mockReturnValue(client);
  });

  afterEach(() => {
    process.env = { ...env };
  });

  test.each([
    ['false', 'false', 44],
    ['true', 'false', 48],
    ['false', 'true', 50],
    ['true', 'true', 54],
  ])('webhooks=%s schema=%s registers %i tools', (webhooks, schema, total) => {
    process.env.FM_ALLOW_WEBHOOKS = webhooks;
    process.env.FM_ALLOW_SCHEMA_EDITS = schema;
    const names = getAllTools().map((t) => t.name);
    expect(names).toHaveLength(total);
    expect(new Set(names).size).toBe(total);
  });

  test('every tool accepts the optional connection parameter', () => {
    for (const tool of [...webhookReadTools, ...webhookWriteTools]) {
      expect((tool.inputSchema.properties as any).connection).toBeDefined();
    }
  });

  test.each(['create_webhook', 'invoke_webhook', 'delete_webhook', 'delete_all_webhooks'])(
    '%s is refused when webhooks are disabled',
    async (name) => {
      delete process.env.FM_ALLOW_WEBHOOKS;
      const result = await run(name, { confirm: true, webhookId: 3 });
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('FM_ALLOW_WEBHOOKS');
      expect(http.post).not.toHaveBeenCalled();
    }
  );

  test('list and get redact header values', async () => {
    const list = await run('list_webhooks');
    expect(http.get).toHaveBeenLastCalledWith(`${base}/Webhook.GetAll`);
    http.get.mockResolvedValue({ data: hook });
    const one = await run('get_webhook', { webhookId: 3 });
    expect(http.get).toHaveBeenLastCalledWith(`${base}/Webhook.Get(3)`);
    for (const result of [list, one]) {
      expect(result.content[0].text).not.toContain('secret');
      expect(result.content[0].text).toContain('"Authorization": "***"');
    }
  });

  test('list masks query values and credentials in the destination URL', async () => {
    const webhook = 'https://user_a:pw-secret@hooks.example.com/in?token=q-secret&bare-secret#frag-secret';
    http.get.mockResolvedValue({ data: { webhooks: [{ webhookID: 1, webhook }] } });
    const result = await run('list_webhooks');
    expect(result.content[0].text).toContain('"https://***@hooks.example.com/in?token=***&***"');
    expect(result.content[0].text).not.toContain('secret');
  });

  test('a destination URL without secrets is shown unchanged', async () => {
    http.get.mockResolvedValue({ data: { webhooks: [{ webhookID: 1, webhook: 'https://hooks.example.com:8080/in' }] } });
    const result = await run('list_webhooks');
    expect(result.content[0].text).toContain('"https://hooks.example.com:8080/in"');
  });

  test('invoke describes rowIds as ROWIDs', () => {
    const tool: any = webhookWriteTools.find((t) => t.name === 'fm_odata_invoke_webhook');
    expect(tool.inputSchema.properties.rowIds.description).toContain('ROWID');
  });

  test('create posts the definition without the connection argument', async () => {
    const definition = { webhook: 'https://hooks.example.com/x', tableName: 't', select: 'a', maxFailedAttempts: 2 };
    await run('create_webhook', { ...definition, connection: undefined });
    expect(http.post).toHaveBeenCalledWith(`${base}/Webhook.Add`, definition);
  });

  test.each(['ftp://hooks.example.com', 'https://user_a:pw@hooks.example.com', 'not a url'])(
    'create rejects destination %s',
    async (webhook) => {
      const result = await run('create_webhook', { webhook, tableName: 't' });
      expect(result.isError).toBe(true);
      expect(http.post).not.toHaveBeenCalled();
    }
  );

  test('invoke and delete use POST with a JSON body', async () => {
    await run('invoke_webhook', { webhookId: 3, rowIds: [1, 2] });
    expect(http.post).toHaveBeenLastCalledWith(`${base}/Webhook.Invoke(3)`, { rowIDs: [1, 2] });
    await run('delete_webhook', { webhookId: 3, confirm: true });
    expect(http.post).toHaveBeenLastCalledWith(`${base}/Webhook.Delete(3)`, {});
  });

  test.each([
    ['invoke_webhook', { webhookId: 3, rowIds: [] }],
    ['invoke_webhook', { webhookId: '3)', rowIds: [1] }],
    ['delete_webhook', { webhookId: 3 }],
    ['delete_all_webhooks', { confirm: 'true' }],
  ])('%s rejects %j', async (name, args) => {
    const result = await run(name, args);
    expect(result.isError).toBe(true);
    expect(http.post).not.toHaveBeenCalled();
  });

  test('delete_all uses DeleteAll on 26.1.1', async () => {
    http.get.mockResolvedValue(version('26.1.1'));
    await run('delete_all_webhooks', { confirm: true });
    expect(http.post).toHaveBeenCalledWith(`${base}/Webhook.DeleteAll`, {});
  });

  test('delete_all deletes one by one on older servers', async () => {
    http.get.mockResolvedValueOnce(version('26.0.1'));
    await run('delete_all_webhooks', { confirm: true });
    expect(http.post.mock.calls).toEqual([[`${base}/Webhook.Delete(3)`, {}]]);
  });

  test('server errors are reported', async () => {
    http.get.mockRejectedValue(new Error('OData Error [-1061]: Specified Webhook not found'));
    const result = await run('get_webhook', { webhookId: 9 });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('-1061');
  });
});
