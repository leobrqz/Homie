import Fastify from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase } from "../core/db.js";
import type { RouteContext } from "../core/context.js";
import { registerPantryRoutes } from "./routes.js";

const householdId = "home-1";
const memberId = "member-1";
const categoryId = "category-1";
const unitId = "unit-1";
const itemId = "item-1";
const shoppingId = "shopping-1";

const makePurchase = (key: string, lines: unknown[], totalCents?: number) => ({
  occurredOn: "2024-03-09",
  buyerMemberId: memberId,
  idempotencyKey: key,
  ...(totalCents === undefined ? {} : { totalCents }),
  lines,
});

describe("pantry purchase confirmation", () => {
  const app = Fastify();
  const db = openDatabase(":memory:");
  const context: RouteContext = {
    db,
    requireActor: () => ({
      householdId,
      memberId,
      timezone: "America/Sao_Paulo",
    }),
  };
  registerPantryRoutes(app, context);

  function seedHousehold(): void {
    db.prepare(
      "INSERT INTO households(id,name,timezone,created_at) VALUES(?,?,?,?)",
    ).run(householdId, "Casa", "America/Sao_Paulo", "2024-01-01T00:00:00.000Z");
    db.prepare(
      "INSERT INTO members(id,household_id,name,created_at) VALUES(?,?,?,?)",
    ).run(memberId, householdId, "Ana", "2024-01-01T00:00:00.000Z");
    const addCatalog = db.prepare(
      "INSERT INTO catalog_entries(id,household_id,kind,name,created_at) VALUES(?,?,?,?,?)",
    );
    addCatalog.run(
      categoryId,
      householdId,
      "category",
      "Alimentos",
      "2024-01-01T00:00:00.000Z",
    );
    addCatalog.run(
      unitId,
      householdId,
      "unit",
      "unidade",
      "2024-01-01T00:00:00.000Z",
    );
    db.prepare(
      "INSERT INTO pantry_items VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    ).run(
      itemId,
      householdId,
      "Arroz",
      categoryId,
      unitId,
      null,
      null,
      1,
      1,
      0,
      null,
      null,
      null,
      "2024-01-01T00:00:00.000Z",
      memberId,
    );
    db.prepare(
      "INSERT INTO pantry_shopping VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    ).run(
      shoppingId,
      householdId,
      itemId,
      null,
      null,
      3_000_000,
      3_000_000,
      unitId,
      "normal",
      null,
      null,
      "open",
      "2024-01-01T00:00:00.000Z",
      memberId,
    );
  }

  afterEach(() => {
    db.exec(
      "DELETE FROM household_audit; DELETE FROM finance_invoice_lines; DELETE FROM pantry_purchase_lines; DELETE FROM pantry_movements; DELETE FROM pantry_purchases; DELETE FROM pantry_shopping; DELETE FROM pantry_shortages; DELETE FROM pantry_items; DELETE FROM pantry_conversions; DELETE FROM catalog_entries; DELETE FROM members; DELETE FROM households;",
    );
  });

  it("records a retroactive partial purchase once when the request is replayed", async () => {
    seedHousehold();
    const payload = makePurchase("purchase-retry-1", [
      { itemId, quantity: "1.25", unitId, shoppingId },
    ]);
    const first = await app.inject({
      method: "POST",
      url: "/api/pantry/purchases",
      payload,
    });
    expect(first.statusCode).toBe(201);
    const purchase = first.json();
    expect(purchase.occurredOn).toBe("2024-03-09");
    expect(purchase.totalCents).toBeNull();
    expect(purchase.buyerMemberId).toBe(memberId);
    expect(purchase.createdByMemberId).toBe(memberId);
    expect(purchase.lines[0].quantity).toBe("1.25");
    expect(purchase.lines[0].unitId).toBe(unitId);
    expect(purchase.replayed).toBe(false);

    const replay = await app.inject({
      method: "POST",
      url: "/api/pantry/purchases",
      payload,
    });
    expect(replay.statusCode).toBe(200);
    expect(replay.json().id).toBe(purchase.id);
    expect(replay.json().replayed).toBe(true);

    const snapshot = await app.inject({ method: "GET", url: "/api/pantry" });
    expect(snapshot.statusCode).toBe(200);
    expect(snapshot.json().items[0].balance).toBe("1.25");
    expect(snapshot.json().shopping[0].remainingQuantity).toBe("1.75");
    expect(snapshot.json().purchases).toHaveLength(1);
    expect(snapshot.json().movements[0].quantity).toBe("1.25");
    expect(snapshot.json().movements[0].unitId).toBe(unitId);
    expect(snapshot.json().movements[0].baseQuantity).toBe("1.25");
  });

  it("deducts an untracked purchase only in the matching shopping unit and restores it on cancellation", async () => {
    seedHousehold();
    db.prepare("UPDATE pantry_items SET tracked=0,unit_id=NULL WHERE id=?").run(itemId);

    const purchase = await app.inject({
      method: "POST",
      url: "/api/pantry/purchases",
      payload: makePurchase("untracked-matching-unit", [
        { itemId, quantity: "1", unitId, shoppingId },
      ]),
    });
    expect(purchase.statusCode).toBe(201);
    expect(purchase.json().lines[0]).toMatchObject({ unitId, baseQuantity: null, baseUnitId: null });
    expect(db.prepare("SELECT remaining_quantity,status FROM pantry_shopping WHERE id=?").get(shoppingId)).toEqual({ remaining_quantity: 2_000_000, status: "open" });
    expect(db.prepare("SELECT COUNT(*) count FROM pantry_movements").get()).toEqual({ count: 0 });

    const cancelled = await app.inject({
      method: "POST",
      url: `/api/pantry/purchases/${purchase.json().id}/cancel`,
      payload: { reason: "Compra registrada por engano" },
    });
    expect(cancelled.statusCode).toBe(200);
    expect(db.prepare("SELECT remaining_quantity,status FROM pantry_shopping WHERE id=?").get(shoppingId)).toEqual({ remaining_quantity: 3_000_000, status: "open" });
    expect(db.prepare("SELECT COUNT(*) count FROM pantry_movements").get()).toEqual({ count: 0 });

    db.prepare("UPDATE pantry_shopping SET unit_id=NULL WHERE id=?").run(shoppingId);
    const unitlessPurchase = await app.inject({
      method: "POST",
      url: "/api/pantry/purchases",
      payload: makePurchase("untracked-both-units-null", [
        { itemId, quantity: "1", shoppingId },
      ]),
    });
    expect(unitlessPurchase.statusCode).toBe(201);
    expect(unitlessPurchase.json().lines[0]).toMatchObject({ unitId: null, baseQuantity: null, baseUnitId: null });
    expect(db.prepare("SELECT remaining_quantity FROM pantry_shopping WHERE id=?").get(shoppingId)).toEqual({ remaining_quantity: 2_000_000 });
    const unitlessCancelled = await app.inject({
      method: "POST",
      url: `/api/pantry/purchases/${unitlessPurchase.json().id}/cancel`,
      payload: { reason: "Compra registrada por engano" },
    });
    expect(unitlessCancelled.statusCode).toBe(200);
    expect(db.prepare("SELECT remaining_quantity,status FROM pantry_shopping WHERE id=?").get(shoppingId)).toEqual({ remaining_quantity: 3_000_000, status: "open" });
  });

  it("rejects an untracked purchase with a shopping-unit mismatch atomically", async () => {
    seedHousehold();
    db.prepare("UPDATE pantry_items SET tracked=0,unit_id=NULL WHERE id=?").run(itemId);
    db.prepare(
      "INSERT INTO catalog_entries(id,household_id,kind,name,created_at) VALUES(?,?,?,?,?)",
    ).run("other-unit", householdId, "unit", "caixa", "2024-01-01T00:00:00.000Z");

    const rejected = await app.inject({
      method: "POST",
      url: "/api/pantry/purchases",
      payload: makePurchase("untracked-unit-mismatch", [
        { itemId, quantity: "1", unitId: "other-unit", shoppingId },
      ]),
    });
    expect(rejected.statusCode).toBe(400);
    expect(rejected.json().message).toContain("corresponder exatamente à unidade da pendência");
    expect(db.prepare("SELECT COUNT(*) count FROM pantry_purchases").get()).toEqual({ count: 0 });
    expect(db.prepare("SELECT COUNT(*) count FROM pantry_purchase_lines").get()).toEqual({ count: 0 });
    expect(db.prepare("SELECT COUNT(*) count FROM pantry_movements").get()).toEqual({ count: 0 });
    expect(db.prepare("SELECT remaining_quantity,status FROM pantry_shopping WHERE id=?").get(shoppingId)).toEqual({ remaining_quantity: 3_000_000, status: "open" });

    db.prepare("UPDATE pantry_shopping SET unit_id=NULL WHERE id=?").run(shoppingId);
    const oneNullMismatch = await app.inject({
      method: "POST",
      url: "/api/pantry/purchases",
      payload: makePurchase("untracked-unitless-mismatch", [
        { itemId, quantity: "1", unitId: "other-unit", shoppingId },
      ]),
    });
    expect(oneNullMismatch.statusCode).toBe(400);
    expect(db.prepare("SELECT COUNT(*) count FROM pantry_purchases").get()).toEqual({ count: 0 });
    expect(db.prepare("SELECT remaining_quantity,status FROM pantry_shopping WHERE id=?").get(shoppingId)).toEqual({ remaining_quantity: 3_000_000, status: "open" });
  });

  it("does not deduct a tracked purchase from a unitless pending quantity and preserves it on cancellation", async () => {
    seedHousehold();
    db.prepare(
      "INSERT INTO catalog_entries(id,household_id,kind,name,created_at) VALUES(?,?,?,?,?),(?,?,?,?,?)",
    ).run(
      "pack-unit", householdId, "unit", "fardo", "2024-01-01T00:00:00.000Z",
      "incompatible-unit", householdId, "unit", "frasco", "2024-01-01T00:00:00.000Z",
    );
    db.prepare("INSERT INTO pantry_conversions(household_id,item_id,unit_id,factor) VALUES(?,?,?,?)").run(householdId, itemId, "pack-unit", 6_000_000);
    db.prepare("UPDATE pantry_shopping SET unit_id=NULL WHERE id=?").run(shoppingId);

    const purchase = await app.inject({
      method: "POST",
      url: "/api/pantry/purchases",
      payload: makePurchase("tracked-unitless-shopping", [
        { itemId, quantity: "0.5", unitId: "pack-unit", shoppingId },
      ]),
    });
    expect(purchase.statusCode).toBe(201);
    expect(purchase.json().lines[0]).toMatchObject({ unitId: "pack-unit", baseQuantity: "3", baseUnitId: unitId, shoppingDeductedQuantity: "0" });
    expect(db.prepare("SELECT remaining_quantity,status,unit_id FROM pantry_shopping WHERE id=?").get(shoppingId)).toEqual({ remaining_quantity: 3_000_000, status: "open", unit_id: null });
    expect(db.prepare("SELECT kind,base_quantity,cancelled_at FROM pantry_movements WHERE purchase_id=?").get(purchase.json().id)).toEqual({ kind: "in", base_quantity: 3_000_000, cancelled_at: null });

    const cancelled = await app.inject({
      method: "POST",
      url: `/api/pantry/purchases/${purchase.json().id}/cancel`,
      payload: { reason: "Compra registrada por engano" },
    });
    expect(cancelled.statusCode).toBe(200);
    expect(db.prepare("SELECT remaining_quantity,status,unit_id FROM pantry_shopping WHERE id=?").get(shoppingId)).toEqual({ remaining_quantity: 3_000_000, status: "open", unit_id: null });
    expect(db.prepare("SELECT base_quantity,cancelled_at FROM pantry_movements WHERE purchase_id=?").get(purchase.json().id)).toEqual({ base_quantity: 3_000_000, cancelled_at: expect.any(String) });

    const incompatible = await app.inject({
      method: "POST",
      url: "/api/pantry/purchases",
      payload: makePurchase("tracked-unitless-incompatible", [
        { itemId, quantity: "1", unitId: "incompatible-unit", shoppingId },
      ]),
    });
    expect(incompatible.statusCode).toBe(400);
    expect(incompatible.json().message).toContain("Unidade sem conversão cadastrada");
    expect(db.prepare("SELECT COUNT(*) count FROM pantry_purchases").get()).toEqual({ count: 1 });
    expect(db.prepare("SELECT COUNT(*) count FROM pantry_purchase_lines").get()).toEqual({ count: 1 });
    expect(db.prepare("SELECT COUNT(*) count FROM pantry_movements").get()).toEqual({ count: 1 });
    expect(db.prepare("SELECT remaining_quantity,status,unit_id FROM pantry_shopping WHERE id=?").get(shoppingId)).toEqual({ remaining_quantity: 3_000_000, status: "open", unit_id: null });
  });

  it("records a free-text shortage and exposes its author and resolution in history", async () => {
    seedHousehold();
    const response = await app.inject({ method: "POST", url: "/api/pantry/shortages", payload: { description: "Lâmpada da lavanderia", occurredOn: "2024-02-17", memberId } });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ itemId: null, description: "Lâmpada da lavanderia", occurredOn: "2024-02-17", memberId, createdByMemberId: memberId, resolvedAt: null, resolvedByMemberId: null });
    expect(db.prepare("SELECT notes FROM pantry_shortages WHERE id=?").get(response.json().id)).toEqual({ notes: null });
    const resolution = await app.inject({ method: "POST", url: `/api/pantry/shortages/${response.json().id}/resolve` });
    expect(resolution.statusCode).toBe(200);
    expect(resolution.json().resolvedByMemberId).toBe(memberId);
    const history = await app.inject({ method: "GET", url: "/api/pantry/shortages/history" });
    expect(history.statusCode).toBe(200);
    expect(history.json()[0]).toMatchObject({ id: response.json().id, itemId: null, description: "Lâmpada da lavanderia", occurredOn: "2024-02-17", memberId, createdByMemberId: memberId, resolvedByMemberId: memberId });
    expect(history.json()[0].resolvedAt).toBeTruthy();
  });

  it("sums two purchase lines for one pending item and converts packs exactly", async () => {
    seedHousehold();
    db.prepare(
      "INSERT INTO catalog_entries(id,household_id,kind,name,created_at) VALUES(?,?,?,?,?)",
    ).run(
      "pack-unit",
      householdId,
      "unit",
      "fardo",
      "2024-01-01T00:00:00.000Z",
    );
    db.prepare(
      "INSERT INTO pantry_conversions(household_id,item_id,unit_id,factor) VALUES(?,?,?,?)",
    ).run(householdId, itemId, "pack-unit", 6_000_000);
    db.prepare(
      "UPDATE pantry_shopping SET quantity=?,remaining_quantity=?,unit_id=? WHERE id=?",
    ).run(1_000_000, 1_000_000, "pack-unit", shoppingId);
    const payload = makePurchase(
      "two-lines-conversion",
      [
        {
          itemId,
          quantity: "0.25",
          unitId: "pack-unit",
          shoppingId,
          lineCents: 0,
        },
        {
          itemId,
          quantity: "0.25",
          unitId: "pack-unit",
          shoppingId,
          lineCents: 20,
        },
      ],
      0,
    );
    const response = await app.inject({
      method: "POST",
      url: "/api/pantry/purchases",
      payload,
    });
    expect(response.statusCode).toBe(201);
    expect(response.json().totalCents).toBe(0);
    const snapshot = await app.inject({ method: "GET", url: "/api/pantry" });
    expect(snapshot.json().items[0].balance).toBe("3");
    expect(snapshot.json().shopping[0].remainingQuantity).toBe("0.5");
    expect(snapshot.json().movements).toHaveLength(2);
    expect(snapshot.json().movements[0].quantity).toBe("0.25");
    expect(snapshot.json().movements[0].unitId).toBe("pack-unit");
    expect(snapshot.json().movements[0].baseQuantity).toBe("1.5");
  });

  it("rolls back the item and existing conversions when a conversion update is invalid", async () => {
    seedHousehold();
    db.prepare(
      "INSERT INTO catalog_entries(id,household_id,kind,name,created_at) VALUES(?,?,?,?,?)",
    ).run(
      "pack-unit",
      householdId,
      "unit",
      "fardo",
      "2024-01-01T00:00:00.000Z",
    );
    db.prepare(
      "INSERT INTO pantry_conversions(household_id,item_id,unit_id,factor) VALUES(?,?,?,?)",
    ).run(householdId, itemId, "pack-unit", 6_000_000);
    const response = await app.inject({
      method: "PATCH",
      url: `/api/pantry/items/${itemId}`,
      payload: {
        name: "Nome alterado",
        conversions: [
          { unitId: "pack-unit", factor: "12" },
          { unitId: "pack-unit", factor: "24" },
        ],
      },
    });
    expect(response.statusCode).toBe(500);
    const item = db
      .prepare("SELECT name FROM pantry_items WHERE id=?")
      .get(itemId) as { name: string };
    const conversion = db
      .prepare(
        "SELECT factor FROM pantry_conversions WHERE item_id=? AND unit_id=?",
      )
      .get(itemId, "pack-unit") as { factor: number };
    expect(item.name).toBe("Arroz");
    expect(conversion.factor).toBe(6_000_000);
  });

  it("preserves the already purchased amount when the pending total is edited", async () => {
    seedHousehold();
    const purchase = await app.inject({
      method: "POST",
      url: "/api/pantry/purchases",
      payload: makePurchase("partial-before-edit", [
        { itemId, quantity: "1", unitId, shoppingId },
      ]),
    });
    expect(purchase.statusCode).toBe(201);
    const update = await app.inject({
      method: "PATCH",
      url: `/api/pantry/shopping/${shoppingId}`,
      payload: { quantity: "4" },
    });
    expect(update.statusCode).toBe(200);
    expect(update.json().quantity).toBe("4");
    expect(update.json().remainingQuantity).toBe("3");
    const invalid = await app.inject({
      method: "PATCH",
      url: `/api/pantry/shopping/${shoppingId}`,
      payload: { itemId: "other-house-item" },
    });
    expect(invalid.statusCode).toBe(404);
  });

  it("preserves a zero quantity string as an explicit amount instead of treating it as missing", async () => {
    seedHousehold();
    const response = await app.inject({
      method: "POST",
      url: "/api/pantry/shopping",
      payload: { itemId, quantity: "0", unitId, priority: "normal" },
    });
    expect(response.statusCode).toBe(201);
    expect(response.json().quantity).toBe("0");
    expect(response.json().remainingQuantity).toBe("0");
  });
  it("rejects zero purchase quantity while retaining explicit zero prices", async () => {
    seedHousehold();
    const response = await app.inject({
      method: "POST",
      url: "/api/pantry/purchases",
      payload: makePurchase(
        "zero-quantity",
        [{ itemId, quantity: "0", unitId, shoppingId, lineCents: 0 }],
        0,
      ),
    });
    expect(response.statusCode).toBe(400);
    expect(
      db.prepare("SELECT COUNT(*) count FROM pantry_purchases").get(),
    ).toMatchObject({ count: 0 });
  });

  it("cancels a partial purchase once and restores its pending quantity", async () => {
    seedHousehold();
    const purchase = await app.inject({ method: "POST", url: "/api/pantry/purchases", payload: makePurchase("cancel-partial", [{ itemId, quantity: "1", unitId, shoppingId }]) });
    expect(purchase.statusCode).toBe(201);
    const id = purchase.json().id as string;
    const cancel = await app.inject({ method: "POST", url: `/api/pantry/purchases/${id}/cancel`, payload: { reason: "Compra lançada em duplicidade" } });
    expect(cancel.statusCode).toBe(200);
    expect(cancel.json().replayed).toBe(false);
    const replay = await app.inject({ method: "POST", url: `/api/pantry/purchases/${id}/cancel`, payload: { reason: "Compra lançada em duplicidade" } });
    expect(replay.statusCode).toBe(200);
    expect(replay.json().replayed).toBe(true);
    const snapshot = await app.inject({ method: "GET", url: "/api/pantry" });
    expect(snapshot.json().items[0].balance).toBe("0");
    expect(snapshot.json().shopping[0].remainingQuantity).toBe("3");
    expect(snapshot.json().movements[0].cancelledAt).toBeTruthy();
  });

  it("rolls back cancellation when restoring an edited pending quantity would exceed its total", async () => {
    seedHousehold();
    const purchase = await app.inject({ method: "POST", url: "/api/pantry/purchases", payload: makePurchase("cancel-rollback", [{ itemId, quantity: "1", unitId, shoppingId }]) });
    const id = purchase.json().id as string;
    db.prepare("UPDATE pantry_shopping SET quantity=?,remaining_quantity=? WHERE id=?").run(500_000, 0, shoppingId);
    const cancel = await app.inject({ method: "POST", url: `/api/pantry/purchases/${id}/cancel`, payload: { reason: "Correção" } });
    expect(cancel.statusCode).toBe(409);
    const stored = db.prepare("SELECT cancelled_at FROM pantry_purchases WHERE id=?").get(id) as { cancelled_at: string | null };
    expect(stored.cancelled_at).toBeNull();
    const snapshot = await app.inject({ method: "GET", url: "/api/pantry" });
    expect(snapshot.json().items[0].balance).toBe("1");
  });

  it("replaces a purchase atomically and replays by replacement idempotency key", async () => {
    seedHousehold();
    const original = await app.inject({ method: "POST", url: "/api/pantry/purchases", payload: makePurchase("replace-original", [{ itemId, quantity: "1", unitId, shoppingId }]) });
    const replacement = makePurchase("replace-next", [{ itemId, quantity: "2", unitId, shoppingId }]);
    const response = await app.inject({ method: "POST", url: `/api/pantry/purchases/${original.json().id}/replace`, payload: { reason: "Quantidade ajustada pelo comprovante", replacement } });
    expect(response.statusCode).toBe(201);
    expect(response.json().lines[0].quantity).toBe("2");
    expect(response.json().replayed).toBe(false);
    const replay = await app.inject({ method: "POST", url: `/api/pantry/purchases/${original.json().id}/replace`, payload: { reason: "Quantidade ajustada pelo comprovante", replacement } });
    expect(replay.statusCode).toBe(200);
    expect(replay.json().id).toBe(response.json().id);
    const old = db.prepare("SELECT cancelled_at,replacement_purchase_id FROM pantry_purchases WHERE id=?").get(original.json().id) as { cancelled_at: string | null; replacement_purchase_id: string | null };
    expect(old.cancelled_at).toBeTruthy();
    expect(old.replacement_purchase_id).toBe(response.json().id);
    const snapshot = await app.inject({ method: "GET", url: "/api/pantry" });
    expect(snapshot.json().items[0].balance).toBe("2");
    expect(snapshot.json().shopping[0].remainingQuantity).toBe("1");
  });

  it("rejects a replacement that would make historical stock negative without partial cancellation", async () => {
    seedHousehold();
    const original = await app.inject({ method: "POST", url: "/api/pantry/purchases", payload: makePurchase("replace-rollback-original", [{ itemId, quantity: "1", unitId, shoppingId }]) });
    await app.inject({ method: "POST", url: "/api/pantry/movements", payload: { itemId, kind: "consume", quantity: "1", unitId, occurredOn: "2024-03-10", memberId } });
    const replacement = makePurchase("replace-rollback-next", [{ description: "Outro item", quantity: "1", lineCents: 0 }]);
    const response = await app.inject({ method: "POST", url: `/api/pantry/purchases/${original.json().id}/replace`, payload: { reason: "Lançamento incorreto", replacement } });
    expect(response.statusCode).toBe(409);
    const old = db.prepare("SELECT cancelled_at FROM pantry_purchases WHERE id=?").get(original.json().id) as { cancelled_at: string | null };
    expect(old.cancelled_at).toBeNull();
    const snapshot = await app.inject({ method: "GET", url: "/api/pantry" });
    expect(snapshot.json().items[0].balance).toBe("0");
  });

  it("corrects a manual movement by preserving the cancelled row and audit reason", async () => {
    seedHousehold();
    const movement = await app.inject({ method: "POST", url: "/api/pantry/movements", payload: { itemId, kind: "in", quantity: "2", unitId, occurredOn: "2024-03-09", memberId } });
    const response = await app.inject({ method: "POST", url: `/api/pantry/movements/${movement.json().id}/replace`, payload: { reason: "Quantidade conferida no recibo", replacement: { itemId, kind: "in", quantity: "3", unitId, occurredOn: "2024-03-09", memberId } } });
    expect(response.statusCode).toBe(200);
    const old = db.prepare("SELECT cancelled_at,cancelled_by_member_id,cancel_reason FROM pantry_movements WHERE id=?").get(movement.json().id) as { cancelled_at: string | null; cancelled_by_member_id: string | null; cancel_reason: string | null };
    expect(old.cancelled_at).toBeTruthy();
    expect(old.cancelled_by_member_id).toBe(memberId);
    expect(old.cancel_reason).toBe("Quantidade conferida no recibo");
    const snapshot = await app.inject({ method: "GET", url: "/api/pantry" });
    expect(snapshot.json().items[0].balance).toBe("3");
  });

  it("accepts an explicit audited quantity when a legacy pending deduction is ambiguous", async () => {
    seedHousehold();
    const purchase = await app.inject({ method: "POST", url: "/api/pantry/purchases", payload: makePurchase("legacy-reconcile", [{ itemId, quantity: "1", unitId, shoppingId }]) });
    const purchaseId = purchase.json().id as string;
    const line = db.prepare("SELECT id FROM pantry_purchase_lines WHERE purchase_id=?").get(purchaseId) as { id: string };
    db.prepare("UPDATE pantry_purchase_lines SET shopping_deducted_quantity=NULL WHERE id=?").run(line.id);
    const blocked = await app.inject({ method: "POST", url: `/api/pantry/purchases/${purchaseId}/cancel`, payload: { reason: "Reconciliação necessária" } });
    expect(blocked.statusCode).toBe(409);
    const cancel = await app.inject({ method: "POST", url: `/api/pantry/purchases/${purchaseId}/cancel`, payload: { reason: "Quantidade confirmada na lista", reconciliations: [{ lineId: line.id, shoppingDeductedQuantity: "1" }] } });
    expect(cancel.statusCode).toBe(200);
    const audit = db.prepare("SELECT reason,details_json FROM household_audit WHERE target_id=? AND action='cancelled'").get(purchaseId) as { reason: string; details_json: string };
    expect(audit.reason).toBe("Quantidade confirmada na lista");
    expect(JSON.parse(audit.details_json).reconciliations[0].lineId).toBe(line.id);
    const snapshot = await app.inject({ method: "GET", url: "/api/pantry" });
    expect(snapshot.json().shopping[0].remainingQuantity).toBe("3");
  });
});
