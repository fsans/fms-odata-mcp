import { describe, test, expect, afterEach } from "@jest/globals";
import http from "http";
import net from "net";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { CallToolRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import {
  DEFAULT_MAX_BODY_SIZE,
  getJsonBodyLimit,
  setupSimpleHttpTransport,
  closeHttpServer,
} from "../../src/simple-http-transport.js";

async function getFreePort(): Promise<number> {
  return await new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (!addr || typeof addr === "string") {
        srv.close(() => reject(new Error("Failed to resolve ephemeral port")));
        return;
      }
      const { port } = addr;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function postJson(
  port: number,
  body: string,
  retries = 5
): Promise<{ statusCode: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: "/mcp",
        method: "POST",
        agent: false,
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
          Connection: "close",
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          resolve({
            statusCode: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf-8"),
          });
        });
      }
    );
    req.on("error", (err: NodeJS.ErrnoException) => {
      if (err.code === "ECONNREFUSED" && retries > 0) {
        setTimeout(() => {
          postJson(port, body, retries - 1).then(resolve, reject);
        }, 25);
        return;
      }
      reject(err);
    });
    req.write(body);
    req.end();
  });
}

describe("HTTP transport JSON body limit", () => {
  const originalMaxBody = process.env.MCP_MAX_BODY_SIZE;
  const originalAuthToken = process.env.MCP_AUTH_TOKEN;

  afterEach(async () => {
    await closeHttpServer();
    if (originalMaxBody === undefined) {
      delete process.env.MCP_MAX_BODY_SIZE;
    } else {
      process.env.MCP_MAX_BODY_SIZE = originalMaxBody;
    }
    if (originalAuthToken === undefined) {
      delete process.env.MCP_AUTH_TOKEN;
    } else {
      process.env.MCP_AUTH_TOKEN = originalAuthToken;
    }
  });

  test("getJsonBodyLimit returns default 50mb when unset or whitespace-only", () => {
    delete process.env.MCP_MAX_BODY_SIZE;
    expect(getJsonBodyLimit()).toBe(DEFAULT_MAX_BODY_SIZE);
    expect(getJsonBodyLimit()).toBe("50mb");

    process.env.MCP_MAX_BODY_SIZE = "   ";
    expect(getJsonBodyLimit()).toBe("50mb");
  });

  test("getJsonBodyLimit returns trimmed custom value when MCP_MAX_BODY_SIZE is set", () => {
    process.env.MCP_MAX_BODY_SIZE = " 10mb ";
    expect(getJsonBodyLimit()).toBe("10mb");
  });

  test("accepts JSON-RPC payload larger than 150 KB on /mcp without 413", async () => {
    delete process.env.MCP_MAX_BODY_SIZE;
    delete process.env.MCP_AUTH_TOKEN;

    const server = new Server(
      { name: "test-http-limit", version: "1.0.0" },
      { capabilities: { tools: {} } }
    );
    server.setRequestHandler(CallToolRequestSchema, async (req) => ({
      content: [
        {
          type: "text",
          text: String((req.params.arguments?.base64Data as string | undefined)?.length ?? 0),
        },
      ],
    }));

    const port = await getFreePort();
    try {
      await setupSimpleHttpTransport(server, { host: "127.0.0.1", port });
      const largeBase64 = Buffer.alloc(120 * 1024, 0x41).toString("base64");
      const payload = JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "fm_odata_upload_container",
          arguments: {
            table: "Contacts",
            recordId: "1",
            field: "Photo",
            base64Data: largeBase64,
            filename: "large.bin",
            contentType: "application/octet-stream",
          },
        },
      });
      expect(Buffer.byteLength(payload)).toBeGreaterThan(150 * 1024);

      const res = await postJson(port, payload);
      expect(res.statusCode).toBe(200);
      const parsed = JSON.parse(res.body);
      expect(parsed.id).toBe(1);
      expect(parsed.result.content[0].text).toBe(String(largeBase64.length));
    } finally {
      await server.close();
      await closeHttpServer();
    }
  });

  test("enforces custom MCP_MAX_BODY_SIZE boundary with HTTP 413", async () => {
    process.env.MCP_MAX_BODY_SIZE = "10kb";
    delete process.env.MCP_AUTH_TOKEN;

    const server = new Server(
      { name: "test-http-limit-small", version: "1.0.0" },
      { capabilities: { tools: {} } }
    );
    server.setRequestHandler(CallToolRequestSchema, async () => ({
      content: [{ type: "text", text: "ok" }],
    }));

    const port = await getFreePort();
    try {
      await setupSimpleHttpTransport(server, { host: "127.0.0.1", port });
      const oversizedPayload = JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "fm_odata_upload_container",
          arguments: { data: "x".repeat(20 * 1024) },
        },
      });

      const res = await postJson(port, oversizedPayload);
      expect(res.statusCode).toBe(413);
    } finally {
      await server.close();
      await closeHttpServer();
    }
  });
});
