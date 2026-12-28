import { describe, test, expect, beforeEach, jest } from '@jest/globals';
import axios from 'axios';
import { ODataClient } from '../../src/odata-client';

describe('field reads for names that collide with a table', () => {
  let http: any;
  let client: ODataClient;
  const base = 'https://fms-a.example.com/fmi/odata/v4/db_a';
  const metadata = `<Annotation Term="Org.OData.Core.V1.ProductVersion" String="26.1.1"/>
    <EntitySet Name="contacts" EntityType="ns.contacts_"/>
    <EntityType Name="contacts_"><Property Name="email" Type="Edm.String">
    <Annotation Term="com.filemaker.odata.FieldID" String="FMFID:123"/></Property></EntityType>`;
  const serve = (ok: string) => async (url: string) => {
    if (url.endsWith('$metadata')) return { status: 200, data: metadata, headers: {} };
    if (url.includes(ok)) return { status: 200, data: Buffer.from('a@example.com'), headers: { 'content-type': 'text/plain' } };
    throw new Error('OData Error [-1019]: No relationship exists');
  };

  beforeEach(() => {
    http = { get: jest.fn(), interceptors: { request: { use: jest.fn() }, response: { use: jest.fn() } } };
    jest.spyOn(axios, 'create').mockReturnValue(http);
    client = new ODataClient({ server: 'https://fms-a.example.com', database: 'db_a', user: 'user_a', password: 'x' });
  });

  test.each(['getFieldValue', 'downloadContainer'] as const)('%s retries by field ID', async (method) => {
    http.get.mockImplementation(serve('FMFID:123'));
    await client[method]('contacts', '42', 'email');
    expect(http.get.mock.calls.at(-1)[0]).toBe(`${base}/contacts(42)/FMFID:123/$value`);
  });

  test('reports the original error when the field has no ID', async () => {
    http.get.mockImplementation(serve('nothing'));
    await expect(client.getFieldValue('contacts', '42', 'unknown')).rejects.toThrow('-1019');
  });
});
