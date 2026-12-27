import { describe, test, expect, beforeEach, jest } from '@jest/globals';
import axios from 'axios';
import { ODataClient } from '../../src/odata-client';
import { connectionManager } from '../../src/connection';
import { handleODataTool, odataTools } from '../../src/tools/odata';

describe('relationship tools', () => {
  let http: any;
  const base = 'https://fms-a.example.com/fmi/odata/v4/db_a';
  const args = { table: 'parent', recordId: '7', related: 'child' };
  const run = (name: string, extra: any = {}) => handleODataTool(name, { ...args, ...extra });

  beforeEach(() => {
    http = {
      get: jest.fn<any>().mockResolvedValue({ data: { value: [] } }),
      post: jest.fn<any>().mockResolvedValue({ data: { id: 9 } }),
      delete: jest.fn<any>().mockResolvedValue({ data: '' }),
      interceptors: { request: { use: jest.fn() }, response: { use: jest.fn() } },
    };
    jest.spyOn(axios, 'create').mockReturnValue(http);
    const client = new ODataClient({ server: 'https://fms-a.example.com', database: 'db_a', user: 'user_a', password: 'x' });
    jest.spyOn(connectionManager, 'getCurrentClient').mockReturnValue(client);
  });

  test('all four accept the optional connection parameter', () => {
    for (const name of ['get_related_records', 'create_related_record', 'link_records', 'unlink_records']) {
      const tool: any = odataTools.find((t) => t.name === `fm_odata_${name}`);
      expect(tool.inputSchema.properties.connection).toBeDefined();
    }
  });

  test('get builds the navigation URL with query options', async () => {
    await run('fm_odata_get_related_records', { top: 2, count: true });
    expect(http.get).toHaveBeenCalledWith(`${base}/parent(7)/child?$top=2&$count=true`);
  });

  test('create posts the data to the navigation URL', async () => {
    await run('fm_odata_create_related_record', { data: { name: 'n' } });
    expect(http.post).toHaveBeenCalledWith(`${base}/parent(7)/child`, { name: 'n' });
  });

  test('create reports server errors', async () => {
    http.post.mockRejectedValue(new Error('OData Error [-1009]: Key not allowed for insert operation'));
    const result = await run('fm_odata_create_related_record', { data: {} });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('-1009');
  });

  test('link builds @odata.id from the connection', async () => {
    const result = await run('fm_odata_link_records', { relatedKey: '9' });
    expect(result.isError).toBeUndefined();
    expect(http.get).toHaveBeenCalledWith(`${base}/child(9)`);
    expect(http.post).toHaveBeenCalledWith(`${base}/parent(7)/child/$ref`, { '@odata.id': `${base}/child(9)` });
  });

  test('a URL passed as relatedKey stays inside a quoted key', async () => {
    await run('fm_odata_link_records', { relatedKey: 'https://other.example.com/x' });
    expect(http.post.mock.calls[0][1]['@odata.id']).toBe(`${base}/child('https://other.example.com/x')`);
  });

  test('unlink checks the relationship, then deletes the reference', async () => {
    await run('fm_odata_unlink_records', { relatedKey: '9', confirm: true });
    expect(http.get).toHaveBeenCalledWith(`${base}/parent(7)/child(9)`);
    expect(http.delete).toHaveBeenCalledWith(`${base}/parent(7)/child(9)/$ref`);
  });

  test.each([undefined, false, 'true'])('unlink refuses confirm=%j', async (confirm) => {
    const result = await run('fm_odata_unlink_records', { relatedKey: '9', confirm });
    expect(result.isError).toBe(true);
    expect(http.delete).not.toHaveBeenCalled();
  });

  test.each(['link_records', 'unlink_records'])('%s stops when the record check fails', async (name) => {
    http.get.mockRejectedValue(new Error('OData Error [-1023]: Specified record not found'));
    const result = await run(`fm_odata_${name}`, { relatedKey: '9', confirm: true });
    expect(result.isError).toBe(true);
    expect(http.post).not.toHaveBeenCalled();
    expect(http.delete).not.toHaveBeenCalled();
  });

  test.each([{ table: 'a)/b' }, { related: 'x?y' }, { recordId: '' }])('rejects invalid input %j', async (bad) => {
    const result = await run('fm_odata_get_related_records', bad);
    expect(result.isError).toBe(true);
    expect(http.get).not.toHaveBeenCalled();
  });
});
