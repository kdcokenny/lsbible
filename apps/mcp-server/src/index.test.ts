import { describe, expect, test } from "bun:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import worker from "./index.js";

const executionContext = {
  passThroughOnException() {},
  props: undefined,
  waitUntil() {},
} satisfies ExecutionContext;

function post(body: object, headers: Record<string, string> = {}) {
  return worker.fetch(
    new Request("https://lsbible.kdco.dev/mcp", {
      method: "POST",
      headers: {
        Accept: "application/json, text/event-stream",
        "Content-Type": "application/json",
        Host: "lsbible.kdco.dev",
        ...headers,
      },
      body: JSON.stringify(body),
    }),
    {} as Env,
    executionContext
  );
}

describe("stateless MCP handler", () => {
  test("serves the health check", async () => {
    const response = await worker.fetch(
      new Request("https://lsbible.kdco.dev/"),
      {} as Env,
      executionContext
    );

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("LSBible MCP Server - OK");
  });

  test("initializes without creating a protocol session", async () => {
    const response = await post({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "test", version: "1.0.0" },
      },
    });
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.has("Mcp-Session-Id")).toBe(false);
    expect(body).toContain('"protocolVersion":"2025-11-25"');
  });

  test("serves tools on an independent request", async () => {
    const response = await post(
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/list",
      },
      { "MCP-Protocol-Version": "2025-11-25" }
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
    const transport = new StreamableHTTPClientTransport(new URL("https://lsbible.kdco.dev/mcp"), {
      fetch: async (input, init) => {
        const request = new Request(input, init);
        const headers = new Headers(request.headers);
        headers.set("Host", "lsbible.kdco.dev");
        return worker.fetch(new Request(request, { headers }), {} as Env, executionContext);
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
        "MCP-Protocol-Version": "2025-11-25",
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
        "MCP-Protocol-Version": "2025-11-25",
      }
    );

    expect(response.status).toBe(403);
  });
});
