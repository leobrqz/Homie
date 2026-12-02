import { afterEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../app.js";
import { openDatabase } from "../core/db.js";

describe("record search and detail", () => {
  let app: FastifyInstance;
  let db: ReturnType<typeof openDatabase> | undefined;
  afterEach(async () => { await app?.close(); db?.close(); db = undefined; });

  it("searches accent and case insensitive with combined filters and returns exact details", async () => {
    app = buildApp({ databasePath: ":memory:" });
    await app.ready();
    const setup = await app.inject({ method: "POST", url: "/api/setup", payload: { householdName: "Casa", memberName: "Ana" } });
    const memberId = setup.json().context.memberId as string;
    const headers = { "x-ourhome-member-id": memberId };
    const tag = await app.inject({ method: "GET", url: "/api/catalog?kind=tag", headers });
    const essentialTag = tag.json().find((entry: { name: string }) => entry.name === "Essencial");
    const unit = await app.inject({ method: "POST", url: "/api/catalog", headers, payload: { kind: "unit", name: "pacote" } });
    const item = await app.inject({ method: "POST", url: "/api/pantry/items", headers, payload: { name: "Café Orgânico", tagIds: [essentialTag.id], unitId: unit.json().id, tracked: true } });
    expect(item.statusCode).toBe(201);
    const movement = await app.inject({ method: "POST", url: "/api/pantry/movements", headers, payload: { itemId: item.json().id, kind: "in", quantity: "2", unitId: unit.json().id, occurredOn: "2026-12-02" } });
    expect(movement.statusCode).toBe(201);
    const shopping = await app.inject({ method: "POST", url: "/api/pantry/shopping", headers, payload: { description: "Café para lista" } });
    expect(shopping.statusCode).toBe(201);

    const found = await app.inject({ method: "GET", url: "/api/records/search?query=CAFE&kind=item&status=active&page=1&pageSize=10", headers });
    expect(found.statusCode).toBe(200);
    expect(found.json()).toMatchObject({ total: 1, page: 1, pageSize: 10, records: [expect.objectContaining({ id: item.json().id, title: "Café Orgânico", kind: "item", status: "active" })] });
    const crossType = await app.inject({ method: "GET", url: "/api/records/search?query=CAFE&pageSize=10", headers });
    expect(crossType.statusCode).toBe(200);
    expect(crossType.json().total).toBe(2);
    expect(crossType.json().records.map((row: { kind: string }) => row.kind).sort()).toEqual(["item", "shopping"]);
    const unfiltered = await app.inject({ method: "GET", url: "/api/records/search", headers });
    expect(unfiltered.statusCode).toBe(200);
    expect(unfiltered.json().total).toBe(2);
    const tagged = await app.inject({ method: "GET", url: "/api/records/search?tag=essencial", headers });
    expect(tagged.statusCode).toBe(200);
    expect(tagged.json().records).toEqual([expect.objectContaining({ id: item.json().id, kind: "item" })]);

    const detail = await app.inject({ method: "GET", url: `/api/records/item/${item.json().id}`, headers });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().record).toMatchObject({ id: item.json().id, name: "Café Orgânico", balance: "2", unitId: unit.json().id, unitName: "pacote" });
    const missing = await app.inject({ method: "GET", url: "/api/records/item/missing", headers });
    expect(missing.statusCode).toBe(404);
  });

  it("keeps linked descriptions searchable, scopes named tags to items, and filters shopping by assigned member", async () => {
    app = buildApp({ databasePath: ":memory:" });
    await app.ready();
    const setup = await app.inject({ method: "POST", url: "/api/setup", payload: { householdName: "Casa", memberName: "Ana" } });
    const memberId = setup.json().context.memberId as string;
    const headers = { "x-ourhome-member-id": memberId };
    const tag = await app.inject({ method: "POST", url: "/api/catalog", headers, payload: { kind: "tag", name: "Despênsa" } });
    const units = await app.inject({ method: "GET", url: "/api/catalog?kind=unit", headers });
    const unit = units.json().find((entry: { name: string }) => entry.name === "unidade");
    const item = await app.inject({ method: "POST", url: "/api/pantry/items", headers, payload: { name: "Arroz", tagIds: [tag.json().id], unitId: unit.id, tracked: true } });
    const shopping = await app.inject({ method: "POST", url: "/api/pantry/shopping", headers, payload: { itemId: item.json().id, description: "Arroz integral tipo 1", assignedMemberId: memberId } });
    expect(shopping.statusCode).toBe(201);
    const search = await app.inject({ method: "GET", url: `/api/records/search?query=integral&kind=shopping&memberId=${memberId}&page=1&pageSize=5`, headers });
    expect(search.statusCode).toBe(200);
    expect(search.json()).toMatchObject({ total: 1, records: [expect.objectContaining({ id: shopping.json().id, kind: "shopping" })] });
    const secondShopping = await app.inject({ method: "POST", url: "/api/pantry/shopping", headers, payload: { description: "Feijão", assignedMemberId: memberId } });
    expect(secondShopping.statusCode).toBe(201);
    const page1 = await app.inject({ method: "GET", url: `/api/records/search?kind=shopping&memberId=${memberId}&page=1&pageSize=1`, headers });
    const page2 = await app.inject({ method: "GET", url: `/api/records/search?kind=shopping&memberId=${memberId}&page=2&pageSize=1`, headers });
    expect(page1.json().total).toBe(2);
    expect(page2.json().total).toBe(2);
    expect(page1.json().records).toHaveLength(1);
    expect(page2.json().records).toHaveLength(1);
    const tagSearch = await app.inject({ method: "GET", url: "/api/records/search?tag=despensa", headers });
    expect(tagSearch.json().records.every((record: { kind: string }) => record.kind === "item")).toBe(true);
    expect(tagSearch.json().records).toHaveLength(1);
    const shortage = await app.inject({ method: "POST", url: "/api/pantry/shortages", headers, payload: { itemId: item.json().id, description: "Basmati especial", occurredOn: "2026-12-02" } });
    expect(shortage.statusCode).toBe(201);
    const shortageSearch = await app.inject({ method: "GET", url: "/api/records/search?query=basmati&kind=shortage", headers });
    expect(shortageSearch.json().records).toEqual([expect.objectContaining({ id: shortage.json().id })]);
    const purchase = await app.inject({ method: "POST", url: "/api/pantry/purchases", headers, payload: { occurredOn: "2026-12-02", idempotencyKey: "search-description-purchase", lines: [{ itemId: item.json().id, description: "Grão longo exclusivo", quantity: "1", unitId: unit.id }] } });
    expect(purchase.statusCode).toBe(201);
    const purchaseSearch = await app.inject({ method: "GET", url: "/api/records/search?query=exclusivo&kind=purchase", headers });
    expect(purchaseSearch.json().records).toEqual([expect.objectContaining({ id: purchase.json().id })]);
  });

  it("reports paid, partial, zero-paid and voided-payment charge states consistently", async () => {
    db = openDatabase(":memory:");
    app = buildApp({ database: db });
    await app.ready();
    const setup = await app.inject({ method: "POST", url: "/api/setup", payload: { householdName: "Casa", memberName: "Ana" } });
    const memberId = setup.json().context.memberId as string;
    const householdId = setup.json().context.householdId as string;
    const headers = { "x-ourhome-member-id": memberId };
    const addCharge = db.prepare("INSERT INTO finance_charges(id,household_id,title,kind,competence,due_on,billed_cents,created_at,created_by_member_id) VALUES(?,?,?,'bill','2026-12','2026-12-20',?,?,?)");
    const addPayment = db.prepare("INSERT INTO finance_payments(id,household_id,charge_id,amount_cents,occurred_on,idempotency_key,payload_hash,created_at,created_by_member_id,voided_at) VALUES(?,?,?,?,? ,?,?,?, ?,?)");
    for (const [id, title, billed] of [["paid", "Conta paga", 1000], ["partial", "Conta parcial", 1000], ["zero", "Conta zerada", 0], ["voided", "Pagamento anulado", 1000]] as const)
      addCharge.run(id, householdId, title, billed, "2026-12-02T00:00:00Z", memberId);
    addPayment.run("pay-paid", householdId, "paid", 1000, "2026-12-02", "test-payment-paid", "hash", "2026-12-02T00:00:00Z", memberId, null);
    addPayment.run("pay-partial", householdId, "partial", 250, "2026-12-02", "test-payment-partial", "hash", "2026-12-02T00:00:00Z", memberId, null);
    addPayment.run("pay-zero", householdId, "zero", 0, "2026-12-02", "test-payment-zero", "hash", "2026-12-02T00:00:00Z", memberId, null);
    addPayment.run("pay-voided", householdId, "voided", 1000, "2026-12-02", "test-payment-voided", "hash", "2026-12-02T00:00:00Z", memberId, "2026-12-02T01:00:00Z");
    const paid = await app.inject({ method: "GET", url: "/api/records/search?kind=charge&status=paid", headers });
    expect(paid.json().records.map((row: { id: string }) => row.id).sort()).toEqual(["paid", "zero"]);
    const partial = await app.inject({ method: "GET", url: "/api/records/search?kind=charge&status=partial", headers });
    expect(partial.json().records.map((row: { id: string }) => row.id)).toEqual(["partial"]);
    const open = await app.inject({ method: "GET", url: "/api/records/search?kind=charge&status=open", headers });
    expect(open.json().records.map((row: { id: string }) => row.id)).toEqual(["voided"]);
  });

  it("includes purchase lines in purchase detail", async () => {
    app = buildApp({ databasePath: ":memory:" });
    await app.ready();
    const setup = await app.inject({ method: "POST", url: "/api/setup", payload: { householdName: "Casa", memberName: "Ana" } });
    const headers = { "x-ourhome-member-id": setup.json().context.memberId as string };
    const purchase = await app.inject({ method: "POST", url: "/api/pantry/purchases", headers, payload: { occurredOn: "2026-12-02", idempotencyKey: "purchase-record-test", lines: [{ description: "Café", quantity: "1" }] } });
    expect(purchase.statusCode).toBe(201);
    const detail = await app.inject({ method: "GET", url: `/api/records/purchase/${purchase.json().id}`, headers });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().items).toHaveLength(1);
    expect(detail.json().items[0]).toMatchObject({ description: "Café" });
  });
});
