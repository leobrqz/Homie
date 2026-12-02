import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../app.js";
import { HOME_ACTIONS, listHomeTools, withActionIdempotency } from "./actions.js";

describe("OurHome action catalog", () => {
  let app: FastifyInstance;
  let memberId: string;

  beforeEach(async () => {
    app = buildApp({ databasePath: ":memory:" });
    await app.ready();
    const setup = await app.inject({
      method: "POST",
      url: "/api/setup",
      payload: { householdName: "Teste isolado", memberName: "Ana" },
    });
    memberId = setup.json().context.memberId as string;
  });

  afterEach(async () => { await app.close(); });

  it("publishes unique typed tools for every requested domain group", () => {
    const names = HOME_ACTIONS.map((entry) => entry.name);
    expect(new Set(names).size).toBe(names.length);
    expect(new Set(HOME_ACTIONS.map((entry) => entry.group))).toEqual(new Set([
      "consultas", "cadastros", "estoque", "faltas", "compras", "tarefas", "agenda", "contas", "despesas",
    ]));
    const tools = listHomeTools();
    expect(tools.length).toBeGreaterThan(35);
    expect(tools.find((tool) => tool.name === "pantry.movements.create")?.inputSchema).toMatchObject({ type: "object" });
    expect(tools.find((tool) => tool.name === "finance.payments.create")?.inputSchema).toMatchObject({ type: "object" });
    const searchTool = tools.find((tool) => tool.name === "records.search");
    expect(searchTool?.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    expect(searchTool?.outputSchema).toMatchObject({ type: "object", properties: { result: { type: "object" } }, required: ["result"] });
    expect(tools.find((tool) => tool.name === "pantry.items.history")?.annotations).toMatchObject({ readOnlyHint: true });
    expect(tools.some((tool) => tool.name === "history.export")).toBe(true);
    expect(JSON.stringify(tools.find((tool) => tool.name === "pantry.purchases.create")?.inputSchema)).not.toContain("idempotencyKey");
    expect(withActionIdempotency("pantry.purchases.create", { occurredOn: "2026-12-02" }, "call-123")).toMatchObject({ idempotencyKey: "call-123" });
    expect(withActionIdempotency("pantry.read", {}, "call-123")).toEqual({});
  });

  it("reuses backend validation and replays a write without creating duplicates", async () => {
    const headers = { "x-ourhome-member-id": memberId };
    const invalid = await app.inject({
      method: "POST", url: "/api/ai/actions", headers,
      payload: { name: "pantry.shopping.create", input: { priority: "urgent" }, idempotencyKey: "chat-123:invalid" },
    });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().error.code).toBe("invalid_tool_arguments");

    const payload = {
      name: "pantry.shopping.create",
      input: { description: "Duas caixas de leite", quantity: "2", priority: "normal" },
      idempotencyKey: "chat-123:shopping-1",
    };
    const first = await app.inject({ method: "POST", url: "/api/ai/actions", headers, payload });
    const replay = await app.inject({ method: "POST", url: "/api/ai/actions", headers, payload });
    expect(first.statusCode).toBe(200);
    expect(first.json().replayed).toBe(false);
    expect(replay.json().replayed).toBe(true);
    expect(replay.json().result).toMatchObject({ id: first.json().result.id, description: "Duas caixas de leite" });

    const pantry = await app.inject({ method: "GET", url: "/api/pantry", headers });
    expect(pantry.json().shopping.filter((row: { description: string }) => row.description === "Duas caixas de leite")).toHaveLength(1);
  });

  it("rejects reuse of a key for another action or input", async () => {
    const headers = { "x-ourhome-member-id": memberId };
    const first = await app.inject({
      method: "POST", url: "/api/ai/actions", headers,
      payload: { name: "pantry.shopping.create", input: { description: "Arroz" }, idempotencyKey: "chat-123:reuse" },
    });
    expect(first.statusCode).toBe(200);
    const conflict = await app.inject({
      method: "POST", url: "/api/ai/actions", headers,
      payload: { name: "pantry.shopping.create", input: { description: "Feijão" }, idempotencyKey: "chat-123:reuse" },
    });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().error.code).toBe("idempotency_conflict");
  });

  it("archives catalog choices from new selections while retaining historical IDs", async () => {
    const headers = { "x-ourhome-member-id": memberId };
    const category = await app.inject({ method: "POST", url: "/api/catalog", headers, payload: { kind: "category", name: "Histórica" } });
    const catalog = await app.inject({ method: "GET", url: "/api/catalog", headers });
    const unit = catalog.json().find((entry: { kind: string }) => entry.kind === "unit");
    const item = await app.inject({ method: "POST", url: "/api/pantry/items", headers, payload: { name: "Item histórico", categoryId: category.json().id, unitId: unit.id, tracked: false } });
    expect(item.statusCode).toBe(201);
    const archived = await app.inject({ method: "PATCH", url: `/api/catalog/${category.json().id}`, headers, payload: { archived: true } });
    expect(archived.json().archivedAt).toBeTruthy();
    const rejected = await app.inject({ method: "POST", url: "/api/pantry/items", headers, payload: { name: "Novo item", categoryId: category.json().id, unitId: unit.id, tracked: false } });
    expect(rejected.statusCode).toBe(400);
    expect(rejected.json().error.code).toBe("invalid_catalog_reference");
    const pantry = await app.inject({ method: "GET", url: "/api/pantry", headers });
    expect(pantry.json().items.find((entry: { id: string }) => entry.id === item.json().id).categoryId).toBe(category.json().id);
  });

  it("applies the natural language stock and shopping examples through typed actions", async () => {
    const headers = { "x-ourhome-member-id": memberId };
    const unit = await app.inject({ method: "POST", url: "/api/catalog", headers, payload: { kind: "unit", name: "unidade teste" } });
    expect(unit.statusCode).toBe(200);
    const item = await app.inject({
      method: "POST", url: "/api/pantry/items", headers,
      payload: { name: "Tomate", unitId: unit.json().id, tracked: true, essential: true },
    });
    expect(item.statusCode).toBe(201);
    const call = async (name: string, input: Record<string, unknown>, idempotencyKey: string) => app.inject({
      method: "POST", url: "/api/ai/actions", headers,
      payload: { name, input, idempotencyKey },
    });
    const added = await call("pantry.movements.create", {
      itemId: item.json().id, kind: "in", quantity: "3", unitId: unit.json().id, occurredOn: "2026-12-02",
    }, "tomate-stock-in");
    expect(added.statusCode).toBe(200);
    const consumed = await call("pantry.movements.create", {
      itemId: item.json().id, kind: "consume", quantity: "3", unitId: unit.json().id, occurredOn: "2026-12-02",
    }, "tomate-consumed");
    expect(consumed.statusCode).toBe(200);
    const shortage = await call("pantry.shortages.create", {
      itemId: item.json().id, occurredOn: "2026-12-02",
    }, "tomate-shortage");
    expect(shortage.statusCode).toBe(200);
    const milk = await app.inject({
      method: "POST", url: "/api/pantry/items", headers,
      payload: { name: "Leite", unitId: unit.json().id, tracked: true },
    });
    const box = await app.inject({ method: "POST", url: "/api/catalog", headers, payload: { kind: "unit", name: "caixa teste" } });
    const shopping = await call("pantry.shopping.create", {
      itemId: milk.json().id, description: "Leite", quantity: "2", unitId: box.json().id,
    }, "milk-two-boxes");
    expect(shopping.statusCode).toBe(200);
    const pantry = await app.inject({ method: "GET", url: "/api/pantry", headers });
    expect(pantry.json().items.find((row: { id: string }) => row.id === item.json().id).balance).toBe("0");
    expect(pantry.json().shortages.some((row: { itemId: string }) => row.itemId === item.json().id)).toBe(true);
    expect(pantry.json().shopping).toEqual(expect.arrayContaining([
      expect.objectContaining({ itemId: milk.json().id, quantity: "2", unitId: box.json().id }),
    ]));
  });
});
