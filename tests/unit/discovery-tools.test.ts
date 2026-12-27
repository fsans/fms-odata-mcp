import { describe, test, expect, beforeEach, jest } from '@jest/globals';
import axios from 'axios';
import { ODataClient } from '../../src/odata-client';
import { connectionManager } from '../../src/connection';
import { handleODataTool, odataTools } from '../../src/tools/odata';

describe('discovery and cross join tools', () => {
  let http: any;
  let client: ODataClient;

  const version = (v: string) => ({ data: `<Annotation Term="Org.OData.Core.V1.ProductVersion" String="${v}"/>` });
  const run = (name: string, args: any = {}) => handleODataTool(name, args);

  beforeEach(() => {
    http = {
      get: jest.fn<any>().mockResolvedValue({ data: '{"value":[]}' }),
      interceptors: { request: { use: jest.fn() }, response: { use: jest.fn() } },
    };
    jest.spyOn(axios, 'create').mockReturnValue(http);
    client = new ODataClient({ server: 'https://fms-a.example.com', database: 'db_a', user: 'user_a', password: 'x' });
    jest.spyOn(connectionManager, 'getCurrentClient').mockReturnValue(client);
  });

  test('both tools accept the optional connection parameter', () => {
    for (const name of ['fm_odata_list_databases', 'fm_odata_crossjoin']) {
      const tool: any = odataTools.find((t) => t.name === name);
      expect(tool.inputSchema.properties.connection).toBeDefined();
    }
  });

  test('list_databases requests the service root without a database', async () => {
    http.get.mockResolvedValue({ data: { value: [{ name: 'db_a' }, { name: 'db_b' }] } });
    const result = await run('fm_odata_list_databases');
    expect(http.get).toHaveBeenCalledWith('https://fms-a.example.com/fmi/odata/v4');
    expect(result.content[0].text).toBe('Available databases:\ndb_a\ndb_b');
  });

  test('list_databases reports server errors', async () => {
    http.get.mockRejectedValue(new Error('OData Error [-1]: denied'));
    const result = await run('fm_odata_list_databases');
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('denied');
  });

  test('crossjoin builds the URL with a default page size', async () => {
    await run('fm_odata_crossjoin', {
      tables: ['contact', 'email'],
      filter: "contact/id_a eq email/id_a",
      expand: 'contact($select=name),email($select=address)',
      skip: 5,
      count: true,
    });
    expect(http.get.mock.calls[0][0]).toBe(
      'https://fms-a.example.com/fmi/odata/v4/db_a/$crossjoin(contact,email)' +
        '?$filter=contact%2Fid_a%20eq%20email%2Fid_a&$top=100&$skip=5' +
        '&$expand=contact($select=name),email($select=address)&$count=true'
    );
  });

  test('crossjoin returns duplicate keys untouched', async () => {
    const body = '{"value":[{"type":"Work","type":null}]}';
    http.get.mockResolvedValue({ data: body });
    const result = await run('fm_odata_crossjoin', { tables: ['email', 'phone'] });
    expect(result.content[0].text).toBe(body);
    expect(http.get.mock.calls[0][1].transformResponse(body)).toBe(body);
  });

  test.each([[['contact']], [['contact', 'a)/b']], ['contact,email']])('crossjoin rejects tables %j', async (tables) => {
    const result = await run('fm_odata_crossjoin', { tables });
    expect(result.isError).toBe(true);
    expect(http.get).not.toHaveBeenCalled();
  });

  test('crossjoin refuses $apply on servers that ignore it', async () => {
    http.get.mockResolvedValue(version('26.0.1'));
    const result = await run('fm_odata_crossjoin', { tables: ['a', 'b'], apply: 'aggregate($count as n)' });
    expect(result.isError).toBe(true);
    expect(http.get).toHaveBeenCalledTimes(1);
  });

  test('crossjoin sends $apply without $top on 26.1.1', async () => {
    http.get.mockResolvedValueOnce(version('26.1.1'));
    await run('fm_odata_crossjoin', { tables: ['a', 'b'], apply: 'aggregate($count as n)' });
    expect(http.get.mock.calls[1][0]).toContain('$crossjoin(a,b)?$apply=aggregate($count%20as%20n)');
    expect(http.get.mock.calls[1][0]).not.toContain('$top');
  });

  test('crossjoin warns about $orderby on older servers', async () => {
    http.get.mockResolvedValueOnce(version('26.0.1'));
    const result = await run('fm_odata_crossjoin', { tables: ['a', 'b'], orderby: 'a/name' });
    expect(result.content[0].text).toContain('[Compatibility]');
  });
});
