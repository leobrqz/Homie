import { spawn } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";

describe("homie CLI", () => {
  let app: FastifyInstance;
  let memberId = "";
  let temporary = "";
  let apiUrl = "";

  async function runCli(args: string[], env: Record<string, string | undefined> = {}) {
    const child = spawn(process.execPath, ["--import", "tsx", resolve("server/cli.ts"), ...args], {
      cwd: process.cwd(),
      env: { ...process.env, LOCALAPPDATA: temporary, ...env },
      stdio: "pipe",
      windowsHide: true,
    });
    let stdout = "", stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => { stdout += chunk; });
    child.stderr.on("data", (chunk: string) => { stderr += chunk; });
    const [code] = await once(child, "close") as [number | null];
    return { code, stdout, stderr };
  }

  beforeEach(async () => {
    temporary = await mkdtemp(join(tmpdir(), "OurHome CLI space "));
    app = buildApp({ databasePath: ":memory:" });
    await app.ready();
    const setup = await app.inject({ method: "POST", url: "/api/setup", payload: { householdName: "CLI teste", memberName: "Ana" } });
    memberId = setup.json().context.memberId as string;
    await app.listen({ host: "127.0.0.1", port: 0 });
    const address = app.server.address();
    if (!address || typeof address === "string") throw new Error("Porta local de teste indisponível.");
    apiUrl = `http://127.0.0.1:${address.port}`;
    const dataDir = join(temporary, "OurHomeData");
    await mkdir(dataDir, { recursive: true });
    await writeFile(join(dataDir, "server.json"), JSON.stringify({ host: "127.0.0.1", port: address.port, pid: process.pid, updatedAt: new Date().toISOString() }), "utf8");
  });

  afterEach(async () => {
    await app.close();
    if (temporary) await rm(temporary, { recursive: true, force: true });
  });

  it("shows offline help and reports useful connection JSON when the host is closed", async () => {
    const help = await runCli(["--help"], { OURHOME_API_URL: "http://127.0.0.1:1" });
    expect(help.code).toBe(0);
    expect(help.stdout).toContain("Grupos:");
    expect(help.stdout).toContain("homie compras");
    const groupHelp = await runCli(["help", "faltas"], { OURHOME_API_URL: "http://127.0.0.1:1" });
    expect(groupHelp.code).toBe(0);
    expect(groupHelp.stdout).toContain("create");
    const catalogHelp = await runCli(["help", "cadastros"], { OURHOME_API_URL: "http://127.0.0.1:1" });
    expect(catalogHelp.stdout).toContain("catalog.list");
    expect(catalogHelp.stdout).toContain("archived:false restaura");
    const offline = await runCli(["status", "--json"], { OURHOME_API_URL: "http://127.0.0.1:1" });
    expect(offline.code).toBe(3);
    expect(JSON.parse(offline.stdout)).toMatchObject({ connected: false, state: "offline" });

    const payload = Buffer.from(JSON.stringify({ description: "Leite (2 caixas)", quantity: "2" }), "utf8").toString("base64");
    const base64Offline = await runCli(["compras", "shopping.create", "--data-base64", payload, "--idempotency-key", "cli-offline-b64-001", "--json"], { OURHOME_API_URL: "http://127.0.0.1:1" });
    expect(base64Offline.code).toBe(3);
    const invalidBase64 = await runCli(["compras", "shopping.create", "--data-base64", "%%%", "--idempotency-key", "cli-invalid-b64-001", "--json"]);
    expect(invalidBase64.code).toBe(2);
    expect(invalidBase64.stderr).toContain("--data-base64");
  });

  it("discovers the host, selects a resident, writes through backend rules and replays safely", async () => {
    const status = await runCli(["status", "--json"]);
    expect(status.code).toBe(0);
    expect(JSON.parse(status.stdout)).toMatchObject({ connected: true, state: "connected", url: apiUrl });
    const selection = await runCli(["auth", "--member-id", memberId, "--json"]);
    expect(selection.code).toBe(0);
    expect(JSON.parse(selection.stdout)).toMatchObject({ authenticated: true, memberId });

    const args = ["compras", "shopping.create", "--data", JSON.stringify({ description: "Leite (2 caixas)", quantity: "2" }), "--idempotency-key", "cli-milk-001", "--json"];
    const first = await runCli(args);
    const replay = await runCli(args);
    expect(first.code).toBe(0);
    expect(replay.code).toBe(0);
    expect(JSON.parse(first.stdout).replayed).toBe(false);
    expect(JSON.parse(replay.stdout).replayed).toBe(true);
    const pantry = await app.inject({ method: "GET", url: "/api/pantry", headers: { "x-ourhome-member-id": memberId } });
    expect(pantry.json().shopping.filter((entry: { description: string }) => entry.description === "Leite (2 caixas)")).toHaveLength(1);

    const base64Payload = Buffer.from(JSON.stringify({ description: "Leite (1 caixa)", quantity: "1" }), "utf8").toString("base64");
    const base64Args = ["compras", "shopping.create", "--data-base64", base64Payload, "--idempotency-key", "cli-milk-b64-001", "--json"];
    const base64First = await runCli(base64Args);
    const base64Replay = await runCli(base64Args);
    expect(base64First.code).toBe(0);
    expect(base64Replay.code).toBe(0);
    expect(JSON.parse(base64First.stdout).replayed).toBe(false);
    expect(JSON.parse(base64Replay.stdout).replayed).toBe(true);
    const afterBase64 = await app.inject({ method: "GET", url: "/api/pantry", headers: { "x-ourhome-member-id": memberId } });
    expect(afterBase64.json().shopping.filter((entry: { description: string }) => entry.description === "Leite (1 caixa)")).toHaveLength(1);
  });

  it("lists, creates, edits, archives, restores, and rejects invalid catalog entries through homie", async () => {
    const key = (suffix: string) => `catalog-cli-${suffix}`;
    let sequence = 0;
    const runCatalog = (operation: string, data?: unknown, idem = key(`${operation.replaceAll(".", "-")}-${sequence++}`)) => runCli([
      "cadastros", operation, ...(data === undefined ? [] : ["--data", JSON.stringify(data)]), "--idempotency-key", idem, "--json",
    ]);
    const listed = await runCatalog("catalog.list", { kind: "unit" });
    expect(listed.code).toBe(0);
    expect(JSON.parse(listed.stdout).result).toEqual(expect.arrayContaining([expect.objectContaining({ name: "unidade", archivedAt: null })]));
    const created = await runCatalog("catalog.create", { kind: "tag", name: "CLI especial" });
    const id = JSON.parse(created.stdout).result.id as string;
    expect(created.code).toBe(0);
    const renamed = await runCatalog("catalog.update", { id, name: "CLI renomeada" });
    expect(JSON.parse(renamed.stdout).result.name).toBe("CLI renomeada");
    const archived = await runCatalog("catalog.update", { id, archived: true });
    expect(JSON.parse(archived.stdout).result.archivedAt).toBeTruthy();
    const restored = await runCatalog("catalog.update", { id, archived: false });
    expect(JSON.parse(restored.stdout).result).toMatchObject({ id, name: "CLI renomeada", archivedAt: null });
    const invalid = await runCatalog("catalog.create", { kind: "bogus", name: "Inválido" }, key("invalid"));
    expect(invalid.code).toBe(2);
    expect(JSON.parse(invalid.stdout).error).toBe("invalid_arguments");
  });
});
