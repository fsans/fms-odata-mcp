import { describe, test, expect, beforeEach, jest } from '@jest/globals';
import axios from 'axios';
import { ODataClient, quoteIdField } from '../../src/odata-client';

describe('quoting of the id field', () => {
  test.each([
    ['id eq 3', '"id" eq 3'],
    ['ID gt 3 and id lt 9', '"ID" gt 3 and "id" lt 9'],
    ['( id eq 1 )', '( "id" eq 1 )'],
    ['id,first_name', '"id",first_name'],
    ['name asc,id desc', 'name asc,"id" desc'],
    ['contact/id eq email/contact_id', 'contact/"id" eq email/contact_id'],
    ['email($select=id,type)', 'email($select="id",type)'],
    ['aggregate(id with max as top)', 'aggregate("id" with max as top)'],
    ['cast(id,Edm.String) as id_String', 'cast("id",Edm.String) as id_String'],
  ])('%s', (input, expected) => {
    expect(quoteIdField(input)).toBe(expected);
  });

  test.each([
    '"id" eq 3',
    "name eq 'id' and note eq 'my id, O''Brien id'",
    'uuid eq 1 or contact_id eq 2 or idx eq 3',
    '"my id" eq 1',
    'x eq @id',
    '位id eq 1',
    'FMFID:123 eq 1',
    'aggregate($count as id)',
  ])('leaves %s unchanged', (input) => {
    expect(quoteIdField(input)).toBe(input);
  });

  describe('requests', () => {
    let http: any;
    let client: ODataClient;
    const sent = () => decodeURIComponent((http.get.mock.calls[0]?.[0] ?? '') as string);

    beforeEach(() => {
      http = {
        get: jest.fn<any>().mockResolvedValue({ data: {} }),
        post: jest.fn<any>().mockResolvedValue({ data: {} }),
        interceptors: { request: { use: jest.fn() }, response: { use: jest.fn() } },
      };
      jest.spyOn(axios, 'create').mockReturnValue(http);
      client = new ODataClient({ server: 'https://fms-a.example.com', database: 'db_a', user: 'user_a', password: 'x' });
    });

    test('query options', async () => {
      await client.queryRecords('t', { filter: 'id gt 1', select: 'id,a', orderby: 'id desc', expand: 'r($select=id)' });
      expect(sent()).toContain('$filter="id" gt 1&$select="id",a&$orderby="id" desc&$expand=r($select="id")');
    });

    test('count', async () => {
      await client.countRecords('t', 'id gt 1');
      expect(sent()).toContain('$count?$filter="id" gt 1');
    });

    test('cross join', async () => {
      await client.crossJoin(['a', 'b'], { filter: 'a/id eq b/a_id', orderby: 'a/id' });
      expect(sent()).toContain('$filter=a/"id" eq b/a_id&$orderby=a/"id"');
    });

    test('webhook select and filter', async () => {
      await client.addWebhook({ webhook: 'https://hooks.example.com', tableName: 'id', select: 'id,a', filter: 'id gt 1' });
      expect(http.post.mock.calls[0][1]).toEqual({
        webhook: 'https://hooks.example.com',
        tableName: 'id',
        select: '"id",a',
        filter: '"id" gt 1',
      });
    });
  });
});
