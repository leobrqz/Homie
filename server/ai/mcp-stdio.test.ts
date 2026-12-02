import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { once } from "node:events";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../app.js";
import { HOME_ACTIONS } from "./actions.js";

describe("OurHome MCP stdio transport", () => {
  let app: FastifyInstance;
  let child: ChildProcessWithoutNullStreams | undefined;
  let memberId = "";
  let apiUrl = "";
  let pending = "";
  const waiters = new Map<string, { resolve(value: Record<string, unknown>): void; reject(error: Error): void }>();

  beforeEach(async () => {
    app = buildApp({ databasePath: ":memory:" });
    await app.ready();
    const setup = await app.inject({ method: "POST", url: "/api/setup", payload: { householdName: "MCP isolado", memberName: "Ana" } });
    memberId = setup.json().context.memberId as string;
    await app.listen({ host: "127.0.0.1", port: 0 });
    const address = app.server.address();
    if (!address || typeof address === "string") throw new Error("Porta local de teste indisponível.");
    apiUrl = `http://127.0.0.1:${address.port}`;
    pending = "";
    waiters.clear();
  });

  afterEach(async () => {
    if (child && child.exitCode === null) {
      child.kill();
      await Promise.race([once(child, "exit"), new Promise((done) => setTimeout(done, 2000))]);
    }
    child = undefined;
    await app.close();
  });

  it("lists only OurHome tools and repeats a write without duplicating records", async () => {
    child = spawn(process.execPath, ["--import", "tsx", resolve("server/ai/mcp-stdio.ts")], {
      cwd: process.cwd(),
      env: { ...process.env, OURHOME_API_URL: apiUrl, OURHOME_MEMBER_ID: memberId, OURHOME_CHAT_ID: "mcp-chat-test", OURHOME_MCP_INSTANCE_ID: "mcp-test" },
      stdio: "pipe",
      windowsHide: true,
    });
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      pending += chunk;
      while (true) {
        const newline = pending.indexOf("\n");
        if (newline < 0) break;
        const line = pending.slice(0, newline).trim();
        pending = pending.slice(newline + 1);
        if (!line) continue;
        const response = JSON.parse(line) as Record<string, unknown>;
        const id = String(response.id);
        const waiter = waiters.get(id);
        if (waiter) { waiters.delete(id); waiter.resolve(response); }
      }
    });
    child.stderr.setEncoding("utf8");
    let stderr = "";
    child.stderr.on("data", (chunk: string) => { stderr += chunk; });

    const rpc = (id: number, method: string, params?: Record<string, unknown>) => new Promise<Record<string, unknown>>((resolveResponse, reject) => {
      const key = String(id);
      const timer = setTimeout(() => { waiters.delete(key); reject(new Error(`MCP timeout: ${stderr}`)); }, 10_000);
      waiters.set(key, { resolve(value) { clearTimeout(timer); resolveResponse(value); }, reject });
      child!.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, ...(params ? { params } : {}) })}\n`);
    });

    const initialized = await rpc(1, "initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    expect(initialized.result).toMatchObject({ serverInfo: { name: "ourhome" }, capabilities: { tools: { listChanged: false } } });
    const tools = await rpc(2, "tools/list");
    const listed = (tools.result as { tools: Array<{ name: string; inputSchema: unknown }> }).tools;
    expect(listed.map((tool) => tool.name).sort()).toEqual(HOME_ACTIONS.map((action) => action.name).sort());
    expect(listed).toHaveLength(HOME_ACTIONS.length);
    expect(listed[0]).not.toHaveProperty("outputSchema");
    expect(listed[0]).not.toHaveProperty("annotations");

    const params = { name: "pantry.shopping.create", arguments: { description: "Leite (2 caixas)", quantity: "2" } };
    const first = await rpc(3, "tools/call", params);
    const repeated = await rpc(3, "tools/call", params);
    expect((first.result as { isError: boolean }).isError).toBe(false);
    expect(first.result).not.toHaveProperty("structuredContent");
    expect(JSON.parse((first.result as { content: Array<{ text: string }> }).content[0].text)).toHaveProperty("id");
    expect((repeated.result as { isError: boolean }).isError).toBe(false);
    const pantry = await app.inject({ method: "GET", url: "/api/pantry", headers: { "x-ourhome-member-id": memberId } });
    expect(pantry.json().shopping.filter((entry: { description: string }) => entry.description === "Leite (2 caixas)")).toHaveLength(1);

    const catalogCall = async (id: number, name: string, args: Record<string, unknown>) => rpc(id, "tools/call", { name, arguments: args });
    const catalogCreated = await catalogCall(4, "catalog.create", { kind: "tag", name: "MCP especial" });
    expect((catalogCreated.result as { isError: boolean }).isError).toBe(false);
    const createdText = (catalogCreated.result as { content: Array<{ text: string }> }).content[0].text;
    const createdEntry = JSON.parse(createdText) as { id: string; name: string };
    const renamed = await catalogCall(5, "catalog.update", { id: createdEntry.id, name: "MCP renomeada" });
    expect((renamed.result as { isError: boolean }).isError).toBe(false);
    const archived = await catalogCall(6, "catalog.update", { id: createdEntry.id, archived: true });
    expect((archived.result as { isError: boolean }).isError).toBe(false);
    const archivedRead = await catalogCall(7, "catalog.list", { kind: "tag" });
    const archivedEntries = JSON.parse((archivedRead.result as { content: Array<{ text: string }> }).content[0].text) as Array<{ id: string; name: string; archivedAt: string | null }>;
    expect(archivedEntries).toEqual(expect.arrayContaining([expect.objectContaining({ id: createdEntry.id, name: "MCP renomeada", archivedAt: expect.any(String) })]));
    const restored = await catalogCall(8, "catalog.update", { id: createdEntry.id, archived: false });
    expect((restored.result as { isError: boolean }).isError).toBe(false);
    const invalid = await catalogCall(9, "catalog.create", { kind: "invalid", name: "Falha" });
    expect((invalid.result as { isError: boolean }).isError).toBe(true);


  });

  it("falls back to the preferred modern protocol and returns structured content only for valid success envelopes", async () => {
    child = spawn(process.execPath, ["--import", "tsx", resolve("server/ai/mcp-stdio.ts")], {
      cwd: process.cwd(),
      env: { ...process.env, OURHOME_API_URL: apiUrl, OURHOME_MEMBER_ID: memberId },
      stdio: "pipe",
      windowsHide: true,
    });
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      pending += chunk;
      while (true) {
        const newline = pending.indexOf("\n"); if (newline < 0) break;
        const line = pending.slice(0, newline).trim(); pending = pending.slice(newline + 1);
        if (!line) continue;
        const response = JSON.parse(line) as Record<string, unknown>;
        const waiter = waiters.get(String(response.id));
        if (waiter) { waiters.delete(String(response.id)); waiter.resolve(response); }
      }
    });
    child.stderr.setEncoding("utf8");
    let stderr = ""; child.stderr.on("data", (chunk: string) => stderr += chunk);
    const rpc = (id: number, method: string, params?: Record<string, unknown>) => new Promise<Record<string, unknown>>((resolveResponse, reject) => {
      const key = String(id); const timer = setTimeout(() => { waiters.delete(key); reject(new Error(`MCP timeout: ${stderr}`)); }, 10_000);
      waiters.set(key, { resolve(value) { clearTimeout(timer); resolveResponse(value); }, reject });
      child!.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, ...(params ? { params } : {}) })}\n`);
    });

    const initialized = await rpc(1, "initialize", { protocolVersion: "2099-01-01", capabilities: {}, clientInfo: { name: "future-client", version: "1" } });
    expect(initialized.result).toMatchObject({ protocolVersion: "2025-06-18", serverInfo: { name: "ourhome" } });
    const tools = await rpc(2, "tools/list");
    const searchTool = ((tools.result as { tools: Array<Record<string, unknown>> }).tools).find(tool => tool.name === "records.search");
    expect(searchTool).toHaveProperty("outputSchema");
    expect(searchTool).toHaveProperty("annotations");
    const search = await rpc(3, "tools/call", { name: "records.search", arguments: { query: "arroz", kind: "item" } });
    expect((search.result as { isError: boolean }).isError).toBe(false);
    expect(search.result).toHaveProperty("structuredContent.result.records");
    expect(JSON.parse((search.result as { content: Array<{ text: string }> }).content[0].text)).toHaveProperty("records");
    const missing = await rpc(4, "tools/call", { name: "records.get", arguments: { kind: "item", id: "missing-record" } });
    expect((missing.result as { isError: boolean }).isError).toBe(true);
    expect(missing.result).not.toHaveProperty("structuredContent");
    expect((missing.result as { content: Array<{ text: string }> }).content[0].text).toBeTruthy();
  });
});
