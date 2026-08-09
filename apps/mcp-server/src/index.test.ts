import { describe, expect, test } from "bun:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { MCP_ENDPOINT, PUBLIC_HOSTNAME, PUBLIC_ORIGIN } from "./config.js";
import worker from "./index.js";

const PROTOCOL_VERSION = "2025-11-25";

const executionContext = {
  passThroughOnException() {},
  props: undefined,
  waitUntil() {},
} as unknown as ExecutionContext;

const testEnv = {
  BIBLE_DB: {
    withSession: () => ({}) as D1DatabaseSession,
  } as D1Database,
} as Env;

function post(body: object, headers: Record<string, string> = {}) {
  return worker.fetch(
    new Request(MCP_ENDPOINT, {
      method: "POST",
      headers: {
        Accept: "application/json, text/event-stream",
        "Content-Type": "application/json",
        Host: PUBLIC_HOSTNAME,
        ...headers,
      },
      body: JSON.stringify(body),
    }),
    testEnv,
    executionContext
  );
}

describe("stateless MCP handler", () => {
  test("serves the health check", async () => {
    const response = await worker.fetch(new Request(PUBLIC_ORIGIN), testEnv, executionContext);

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("LSBible MCP Server - OK");
  });

  test("initializes without creating a protocol session", async () => {
    const response = await post({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: "test", version: "1.0.0" },
      },
    });
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.has("Mcp-Session-Id")).toBe(false);
    expect(body).toContain(`"protocolVersion":"${PROTOCOL_VERSION}"`);
  });

  test("serves tools on an independent request", async () => {
    const response = await post(
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/list",
      },
      { "MCP-Protocol-Version": PROTOCOL_VERSION }
    );
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.has("Mcp-Session-Id")).toBe(false);
    expect(body).toContain('"name":"get_verse"');
    expect(body).toContain('"name":"get_passage"');
    expect(body).toContain('"name":"get_chapter"');
    expect(body).toContain('"name":"search_bible"');
  });

  test("negotiates the modern stateless protocol", async () => {
    const client = new Client(
      { name: "test", version: "1.0.0" },
      { versionNegotiation: { mode: "auto" } }
    );
    const transport = new StreamableHTTPClientTransport(new URL(MCP_ENDPOINT), {
      fetch: async (input, init) => {
        const request = new Request(input, init);
        const headers = new Headers(request.headers);
        headers.set("Host", PUBLIC_HOSTNAME);
        return worker.fetch(new Request(request, { headers }), testEnv, executionContext);
      },
    });

    try {
      await client.connect(transport);
      const { tools } = await client.listTools();

      expect(client.getProtocolEra()).toBe("modern");
      expect(tools.map(({ name }) => name)).toEqual([
        "get_verse",
        "get_passage",
        "get_chapter",
        "search_bible",
      ]);
    } finally {
      await client.close();
    }
  });

  test("rejects untrusted browser origins", async () => {
    const response = await post(
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/list",
      },
      {
        "MCP-Protocol-Version": PROTOCOL_VERSION,
        Origin: "https://malicious.example",
      }
    );

    expect(response.status).toBe(403);
  });

  test("rejects untrusted hostnames", async () => {
    const response = await post(
      {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/list",
      },
      {
        Host: "malicious.example",
        "MCP-Protocol-Version": PROTOCOL_VERSION,
      }
    );

    expect(response.status).toBe(403);
  });
});
