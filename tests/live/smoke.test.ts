/**
 * Live smoke test. Writes to the target database: use a throwaway copy, never production.
 *
 * Skipped unless FM_LIVE_SERVER, FM_LIVE_DATABASE, FM_LIVE_USER and FM_LIVE_PASSWORD are set.
 * The table and field names default to the Contacts sample database and need a
 * relationship from the parent table to the child table.
 */
import { describe, test, expect, beforeAll, afterAll } from '@jest/globals';
import { handleToolCall } from '../../src/tools/index';

const env = process.env;
const live =
  env.FM_LIVE_SERVER && env.FM_LIVE_DATABASE && env.FM_LIVE_USER && env.FM_LIVE_PASSWORD ? describe : describe.skip;

const parent = env.FM_LIVE_PARENT_TABLE || 'contact';
const parentField = env.FM_LIVE_PARENT_FIELD || 'first_name';
const child = env.FM_LIVE_CHILD_TABLE || 'email';
const childField = env.FM_LIVE_CHILD_FIELD || 'address';
const marker = `mcp-live-${Date.now()}`;

live('live smoke test', () => {
  let parentId = '';
  let childId = '';
  let webhookId: number | undefined;

  const call = async (name: string, args: any = {}): Promise<string> => {
    const result = await handleToolCall(`fm_odata_${name}`, args);
    if (result.isError) throw new Error(`${name}: ${result.content[0].text}`);
    return result.content[0].text;
  };
  // The record ID is the first key in the record's edit link.
  const recordId = (text: string) => text.match(/"@editLink":\s*"[^"]*\((\d+)[,)]/)![1];
  const listWebhooks = async () => JSON.parse(await call('list_webhooks')).webhooks as any[];

  beforeAll(async () => {
    env.FM_ALLOW_WEBHOOKS = 'true';
    await call('connect', {
      server: env.FM_LIVE_SERVER,
      database: env.FM_LIVE_DATABASE,
      user: env.FM_LIVE_USER,
      password: env.FM_LIVE_PASSWORD,
      verifySsl: env.FM_LIVE_VERIFY_SSL !== 'false',
    });
  });

  // Removes whatever a failed test left behind.
  afterAll(async () => {
    if (webhookId !== undefined) await handleToolCall('fm_odata_delete_webhook', { webhookId, confirm: true });
    if (childId) await handleToolCall('fm_odata_delete_record', { table: child, recordId: childId });
    if (parentId) await handleToolCall('fm_odata_delete_record', { table: parent, recordId: parentId });
  });

  test('discovers the database and its tables', async () => {
    expect(await call('list_databases')).toContain(env.FM_LIVE_DATABASE);
    const tables = await call('list_tables');
    expect(tables).toContain(parent);
    expect(tables).toContain(child);
  });

  test('creates, queries and updates records', async () => {
    parentId = recordId(await call('create_record', { table: parent, data: { [parentField]: marker } }));
    childId = recordId(await call('create_record', { table: child, data: { [childField]: marker } }));
    expect(await call('query_records', { table: parent, filter: `${parentField} eq '${marker}'` })).toContain(marker);
    await call('update_record', { table: child, recordId: childId, data: { [childField]: `${marker}-updated` } });
    expect(await call('get_record', { table: child, recordId: childId })).toContain(`${marker}-updated`);
  });

  test('reads single fields, including one named like a table', async () => {
    expect(await call('get_field_value', { table: parent, recordId: parentId, field: parentField })).toBe(marker);
    // In the sample schema 'email' is both a contact field and a table.
    await call('update_record', { table: parent, recordId: parentId, data: { [child]: marker } });
    expect(await call('get_field_value', { table: parent, recordId: parentId, field: child })).toBe(marker);
  });

  test('creates a related record', async () => {
    const relation = { table: parent, recordId: parentId, related: child };
    const id = recordId(await call('create_related_record', { ...relation, data: { [childField]: `${marker}-related` } }));
    try {
      expect(await call('get_related_records', relation)).toContain(`${marker}-related`);
    } finally {
      await call('delete_record', { table: child, recordId: id });
    }
  });

  test('cross joins the two tables', async () => {
    const rows = await call('crossjoin', {
      tables: [parent, child],
      expand: `${parent}($select=${parentField}),${child}($select=${childField})`,
      filter: `${parent}/${parentField} eq '${marker}'`,
      top: 1,
    });
    expect(rows).toContain(marker);
  });

  test('links and unlinks records', async () => {
    const relation = { table: parent, recordId: parentId, related: child };
    await call('link_records', { ...relation, relatedKey: childId });
    expect(await call('get_related_records', relation)).toContain(`${marker}-updated`);
    await call('unlink_records', { ...relation, relatedKey: childId, confirm: true });
    expect(await call('get_related_records', relation)).not.toContain(`${marker}-updated`);
  });

  test('adds, lists and deletes a webhook', async () => {
    const created = await call('create_webhook', {
      webhook: `https://${marker}.example.invalid/hook`,
      tableName: parent,
      filter: `${parentField} eq '${marker}-never'`,
      maxFailedAttempts: 1,
    });
    webhookId = Number(created.match(/"webhookID":\s*(\d+)/)![1]);
    expect((await listWebhooks()).map((h) => h.webhookID)).toContain(webhookId);
    await call('delete_webhook', { webhookId, confirm: true });
    expect((await listWebhooks()).map((h) => h.webhookID)).not.toContain(webhookId);
    webhookId = undefined;
  });

  test('deletes the records', async () => {
    await call('delete_record', { table: child, recordId: childId });
    childId = '';
    await call('delete_record', { table: parent, recordId: parentId });
    parentId = '';
    expect(await call('count_records', { table: parent, filter: `${parentField} eq '${marker}'` })).toMatch(/\b0\b/);
  });
});
