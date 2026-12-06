import { describe, it, expect, beforeEach, jest } from '@jest/globals';

jest.unstable_mockModule('../../src/connection.js', () => ({
  ConnectionManager: jest.fn(() => ({})),
  connectionManager: {
    createInlineClientNamed: jest.fn(),
    setCurrentConnection: jest.fn(),
    getCurrentConnectionName: jest.fn(),
    getCurrentClient: jest.fn(() => null),
    listActiveSessions: jest.fn(() => []),
    getClientByName: jest.fn(),
    removeClient: jest.fn(),
    clearClients: jest.fn(),
    getServerVersion: jest.fn(),
  },
}));

jest.unstable_mockModule('../../src/config.js', () => ({
  DEFAULT_HTTP_PORT: 3333,
  DEFAULT_HTTPS_PORT: 3443,
  getConfig: jest.fn(),
  getConnection: jest.fn(),
  listConnections: jest.fn(() => []),
  addConnection: jest.fn(),
  removeConnection: jest.fn(),
  setDefaultConnection: jest.fn(),
  getDefaultConnectionName: jest.fn(),
  getDefaultConnection: jest.fn(() => null),
  getConfigDir: jest.fn(() => '/tmp/fms-odata-mcp-test'),
  getConfigFilePath: jest.fn(() => '/tmp/fms-odata-mcp-test/config.json'),
  getEnvFilePath: jest.fn(() => '/tmp/.env'),
  hasConfig: jest.fn(() => false),
  getConnections: jest.fn(() => []),
  resolveVerifySsl: jest.fn(() => false),
  validateConfig: jest.fn(),
  loadConfigFile: jest.fn(),
  saveConfigFile: jest.fn(),
  loadEnvFile: jest.fn(),
}));

const { handleConnectionTool } = await import('../../src/tools/connection.js');
const { connectionManager } = await import('../../src/connection.js');
const { getConfig } = await import('../../src/config.js');

function setConfiguredFileMaker(overrides: Record<string, unknown> = {}) {
  (getConfig as jest.Mock).mockReturnValue({
    server: { transport: 'stdio' },
    filemaker: {
      server: 'https://configured.example.com',
      database: 'ConfiguredDB',
      user: 'configured_user',
      password: 'configured_password',
      verifySsl: false,
      timeout: 30000,
      ...overrides,
    },
  });
}

function mockSuccessfulClient() {
  (connectionManager.createInlineClientNamed as jest.Mock).mockImplementation(
    (_conn: any, _verifySsl: boolean, _timeout: number, alias?: string) => ({
      client: {
        testConnectionDetailed: jest.fn(() => Promise.resolve({ ok: true })),
      },
      name: alias ?? 'inline',
    })
  );
}

describe('configured credential origin policy', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setConfiguredFileMaker();
    mockSuccessfulClient();
  });

  describe('fm_odata_connect', () => {
    it('reuses configured Basic credentials for the same normalized origin', async () => {
      setConfiguredFileMaker({ server: 'https://CONFIGURED.example.com:443/' });

      const result = await handleConnectionTool('fm_odata_connect', {
        server: 'https://configured.example.com',
        database: 'TestDB',
      });

      expect(result.isError).toBeUndefined();
      expect(connectionManager.createInlineClientNamed).toHaveBeenCalledTimes(1);
      const connection = (connectionManager.createInlineClientNamed as jest.Mock).mock.calls[0][0] as any;
      expect(connection.user).toBe('configured_user');
      expect(connection.password).toBe('configured_password');
    });

    it.each([
      'https://other.example.com',
      'http://configured.example.com',
      'https://configured.example.com:8443',
    ])('refuses configured fallback for foreign or non-matching origin %s before any request', async (server) => {
      const result = await handleConnectionTool('fm_odata_connect', {
        server,
        database: 'TestDB',
      });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('user and password are required');
      expect(result.content[0].text).toContain('configured FM_SERVER origin');
      expect(connectionManager.createInlineClientNamed).not.toHaveBeenCalled();
    });

    it('rejects a partially explicit Basic pair instead of completing it from configuration', async () => {
      const result = await handleConnectionTool('fm_odata_connect', {
        server: 'https://configured.example.com',
        database: 'TestDB',
        user: 'explicit_user',
      });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('must be provided together');
      expect(connectionManager.createInlineClientNamed).not.toHaveBeenCalled();
    });

    it('accepts a complete explicit Basic pair for a foreign server', async () => {
      const result = await handleConnectionTool('fm_odata_connect', {
        server: 'https://foreign.example.com',
        database: 'TestDB',
        user: 'foreign_user',
        password: 'foreign_password',
      });

      expect(result.isError).toBeUndefined();
      const connection = (connectionManager.createInlineClientNamed as jest.Mock).mock.calls[0][0] as any;
      expect(connection.user).toBe('foreign_user');
      expect(connection.password).toBe('foreign_password');
    });

    it('reuses configured bearer token only for the configured origin', async () => {
      setConfiguredFileMaker({ authType: 'bearer', bearerToken: 'configured-token' });

      const sameOrigin = await handleConnectionTool('fm_odata_connect', {
        server: 'https://configured.example.com',
        database: 'TestDB',
      });
      expect(sameOrigin.isError).toBeUndefined();
      let connection = (connectionManager.createInlineClientNamed as jest.Mock).mock.calls[0][0] as any;
      expect(connection.bearerToken).toBe('configured-token');

      jest.clearAllMocks();
      setConfiguredFileMaker({ authType: 'bearer', bearerToken: 'configured-token' });
      mockSuccessfulClient();

      const foreign = await handleConnectionTool('fm_odata_connect', {
        server: 'https://foreign.example.com',
        database: 'TestDB',
        authType: 'bearer',
      });
      expect(foreign.isError).toBe(true);
      expect(foreign.content[0].text).toContain('bearerToken is required');
      expect(connectionManager.createInlineClientNamed).not.toHaveBeenCalled();

      const explicitForeign = await handleConnectionTool('fm_odata_connect', {
        server: 'https://foreign.example.com',
        database: 'TestDB',
        authType: 'bearer',
        bearerToken: 'explicit-token',
      });
      expect(explicitForeign.isError).toBeUndefined();
      connection = (connectionManager.createInlineClientNamed as jest.Mock).mock.calls[0][0] as any;
      expect(connection.bearerToken).toBe('explicit-token');
    });
  });

  describe('fm_odata_connect_multi', () => {
    it('reuses configured credentials for the same origin', async () => {
      const result = await handleConnectionTool('fm_odata_connect_multi', {
        server: 'https://configured.example.com',
        databases: [{ database: 'DB1' }, { database: 'DB2' }],
      });

      expect(result.isError).toBe(false);
      expect(connectionManager.createInlineClientNamed).toHaveBeenCalledTimes(2);
      const firstConnection = (connectionManager.createInlineClientNamed as jest.Mock).mock.calls[0][0] as any;
      expect(firstConnection.user).toBe('configured_user');
      expect(firstConnection.password).toBe('configured_password');
    });

    it('accepts complete per-entry credentials for a foreign server', async () => {
      const result = await handleConnectionTool('fm_odata_connect_multi', {
        server: 'https://foreign.example.com',
        databases: [
          { database: 'DB1', user: 'entry_user', password: 'entry_password' },
          { database: 'DB2', user: 'entry_user', password: 'entry_password' },
        ],
      });

      expect(result.isError).toBe(false);
      expect(connectionManager.createInlineClientNamed).toHaveBeenCalledTimes(2);
    });

    it('refuses incomplete shared credentials for a foreign server before connecting any entry', async () => {
      const result = await handleConnectionTool('fm_odata_connect_multi', {
        server: 'https://foreign.example.com',
        user: 'shared_user',
        databases: [{ database: 'DB1' }, { database: 'DB2' }],
      });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('incomplete credentials');
      expect(result.content[0].text).toContain('password');
      expect(connectionManager.createInlineClientNamed).not.toHaveBeenCalled();
    });

    it('does not complete a partial per-entry pair from configured secrets', async () => {
      const result = await handleConnectionTool('fm_odata_connect_multi', {
        server: 'https://configured.example.com',
        databases: [{ database: 'DB1', user: 'entry_user' }],
      });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('incomplete credentials');
      expect(connectionManager.createInlineClientNamed).not.toHaveBeenCalled();
    });

    it('requires explicit bearer tokens for a foreign server', async () => {
      setConfiguredFileMaker({ authType: 'bearer', bearerToken: 'configured-token' });

      const missing = await handleConnectionTool('fm_odata_connect_multi', {
        server: 'https://foreign.example.com',
        authType: 'bearer',
        databases: [{ database: 'DB1' }],
      });
      expect(missing.isError).toBe(true);
      expect(missing.content[0].text).toContain('bearerToken');
      expect(connectionManager.createInlineClientNamed).not.toHaveBeenCalled();

      const explicit = await handleConnectionTool('fm_odata_connect_multi', {
        server: 'https://foreign.example.com',
        authType: 'bearer',
        databases: [{ database: 'DB1', bearerToken: 'entry-token' }],
      });
      expect(explicit.isError).toBe(false);
      const connection = (connectionManager.createInlineClientNamed as jest.Mock).mock.calls[0][0] as any;
      expect(connection.bearerToken).toBe('entry-token');
    });
  });
});
