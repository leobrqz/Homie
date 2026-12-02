import Fastify from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../core/db.js";
import type { RouteContext } from "../core/context.js";
import { registerPantryRoutes } from "./routes.js";

describe("untracked pantry catalog items", () => {
  let db: ReturnType<typeof openDatabase>;
  let app: Fastify.FastifyInstance;

  beforeEach(() => {
    db = openDatabase(":memory:");
    app = Fastify({ logger: false });
    registerPantryRoutes(app, {
      db,
      requireActor: () => ({
        householdId: "home",
        memberId: "member",
        timezone: "America/Sao_Paulo",
      }),
    } satisfies RouteContext);
  });

  function seed(): void {
    db.prepare("INSERT INTO households(id,name,timezone,created_at) VALUES('home','Casa','America/Sao_Paulo','2024-01-01')").run();
    db.prepare("INSERT INTO members(id,household_id,name,created_at) VALUES('member','home','Ana','2024-01-01')").run();
    db.prepare("INSERT INTO catalog_entries(id,household_id,kind,name,created_at) VALUES('unit','home','unit','unidade','2024-01-01')").run();
  }

  afterEach(async () => {
    await app.close();
    db.close();
  });

  it("creates a name-only item, exposes it as untracked, and rejects stock movements without writes", async () => {
    seed();
    const created = await app.inject({
      method: "POST",
      url: "/api/pantry/items",
      payload: { name: "Pão de mel" },
    });

    expect(created.statusCode).toBe(201);
    expect(created.json()).toEqual(expect.objectContaining({
      name: "Pão de mel",
      categoryId: null,
      unitId: null,
      tracked: false,
      balance: null,
      alert: null,
      suggestedQuantity: null,
    }));
    const listed = await app.inject({ method: "GET", url: "/api/pantry" });
    expect(listed.json().items).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: created.json().id, name: "Pão de mel", categoryId: null, unitId: null, tracked: false, balance: null }),
    ]));

    const movement = await app.inject({
      method: "POST",
      url: "/api/pantry/movements",
      payload: {
        itemId: created.json().id,
        kind: "in",
        quantity: "1",
        unitId: "unit",
        occurredOn: "2024-01-02",
      },
    });
    expect(movement.statusCode).toBe(409);
    expect(movement.json().message).toContain("não acompanha estoque");
    expect(db.prepare("SELECT COUNT(*) count FROM pantry_movements").get()).toEqual({ count: 0 });
  });

  it("keeps stable item tag links and preserves archived tags on partial edits", async () => {
    seed();
    db.prepare("INSERT INTO catalog_entries(id,household_id,kind,name,created_at) VALUES('tag-active','home','tag','Essential','2024-01-01'),('tag-archived','home','tag','Legacy','2024-01-01')").run();
    const created = await app.inject({ method: "POST", url: "/api/pantry/items", payload: { name: "Arroz", tagIds: ["tag-active"] } });
    expect(created.statusCode).toBe(201);
    expect(created.json().tagIds).toEqual(["tag-active"]);
    db.prepare("UPDATE catalog_entries SET archived_at='2026-01-01' WHERE id IN ('tag-active','tag-archived')").run();
    const partial = await app.inject({ method: "PATCH", url: `/api/pantry/items/${created.json().id}`, payload: { name: "Arroz integral" } });
    expect(partial.json()).toMatchObject({ name: "Arroz integral", tagIds: ["tag-active"] });
    const rejected = await app.inject({ method: "PATCH", url: `/api/pantry/items/${created.json().id}`, payload: { tagIds: ["tag-archived"] } });
    expect(rejected.statusCode).toBe(400);
    const listed = await app.inject({ method: "GET", url: "/api/pantry" });
    expect(listed.json().items[0].tagIds).toEqual(["tag-active"]);
  });

  it("requires a unit for tracked creation and allows tracking after assigning an active unit", async () => {
    seed();
    const invalid = await app.inject({
      method: "POST",
      url: "/api/pantry/items",
      payload: { name: "Arroz", tracked: true },
    });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().message).toContain("precisa de uma unidade ativa");
    expect(db.prepare("SELECT COUNT(*) count FROM pantry_items").get()).toEqual({ count: 0 });

    const created = await app.inject({ method: "POST", url: "/api/pantry/items", payload: { name: "Arroz" } });
    const invalidPatch = await app.inject({
      method: "PATCH",
      url: `/api/pantry/items/${created.json().id}`,
      payload: { tracked: true },
    });
    expect(invalidPatch.statusCode).toBe(400);
    expect(db.prepare("SELECT tracked,unit_id FROM pantry_items").get()).toEqual({ tracked: 0, unit_id: null });

    const tracked = await app.inject({
      method: "PATCH",
      url: `/api/pantry/items/${created.json().id}`,
      payload: { tracked: true, unitId: "unit" },
    });
    expect(tracked.statusCode).toBe(200);
    expect(tracked.json()).toEqual(expect.objectContaining({ tracked: true, unitId: "unit", balance: "0" }));
  });

  it("rejects archived catalog references while accepting active unit and category references", async () => {
    seed();
    db.prepare("INSERT INTO catalog_entries(id,household_id,kind,name,created_at) VALUES('category','home','category','Alimentos','2024-01-01')").run();
    db.prepare("UPDATE catalog_entries SET archived_at='2024-02-01' WHERE id='unit'").run();

    const archivedUnit = await app.inject({
      method: "POST",
      url: "/api/pantry/items",
      payload: { name: "Item com unidade arquivada", unitId: "unit" },
    });
    expect(archivedUnit.statusCode).toBe(400);
    expect(archivedUnit.json().message).toContain("Cadastro unit inválido");
    expect(db.prepare("SELECT COUNT(*) count FROM pantry_items").get()).toEqual({ count: 0 });

    db.prepare("UPDATE catalog_entries SET archived_at=NULL WHERE id='unit'").run();
    db.prepare("UPDATE catalog_entries SET archived_at='2024-02-01' WHERE id='category'").run();
    const archivedCategory = await app.inject({
      method: "POST",
      url: "/api/pantry/items",
      payload: { name: "Item com categoria arquivada", categoryId: "category" },
    });
    expect(archivedCategory.statusCode).toBe(400);
    expect(archivedCategory.json().message).toContain("Cadastro category inválido");
    expect(db.prepare("SELECT COUNT(*) count FROM pantry_items").get()).toEqual({ count: 0 });

    db.prepare("UPDATE catalog_entries SET archived_at=NULL WHERE id='category'").run();
    const active = await app.inject({
      method: "POST",
      url: "/api/pantry/items",
      payload: { name: "Item válido", categoryId: "category", unitId: "unit" },
    });
    expect(active.statusCode).toBe(201);
    expect(active.json()).toEqual(expect.objectContaining({ categoryId: "category", unitId: "unit", tracked: true }));
  });

  it("keeps an archived current unit on unrelated edits but rejects archived unit changes and activation", async () => {
    seed();
    db.prepare("INSERT INTO catalog_entries(id,household_id,kind,name,created_at) VALUES('archived-unit','home','unit','caixa','2024-01-01'),('current-category','home','category','Atual','2024-01-01'),('other-archived-category','home','category','Arquivada','2024-01-01'),('active-category','home','category','Ativa','2024-01-01')").run();
    const created = await app.inject({
      method: "POST",
      url: "/api/pantry/items",
      payload: { name: "Arroz", categoryId: "current-category", unitId: "unit" },
    });
    db.prepare("UPDATE catalog_entries SET archived_at='2024-02-01' WHERE id IN ('unit','archived-unit','current-category','other-archived-category')").run();

    const rename = await app.inject({
      method: "PATCH",
      url: `/api/pantry/items/${created.json().id}`,
      payload: { name: "Arroz integral" },
    });
    expect(rename.statusCode).toBe(200);
    expect(rename.json()).toEqual(expect.objectContaining({ name: "Arroz integral", categoryId: "current-category", unitId: "unit", tracked: true }));

    const archivedUnitChange = await app.inject({
      method: "PATCH",
      url: `/api/pantry/items/${created.json().id}`,
      payload: { unitId: "archived-unit" },
    });
    expect(archivedUnitChange.statusCode).toBe(400);
    expect(db.prepare("SELECT unit_id,name FROM pantry_items WHERE id=?").get(created.json().id)).toEqual({ unit_id: "unit", name: "Arroz integral" });

    const archivedCategoryChange = await app.inject({
      method: "PATCH",
      url: `/api/pantry/items/${created.json().id}`,
      payload: { categoryId: "other-archived-category" },
    });
    expect(archivedCategoryChange.statusCode).toBe(400);
    expect(db.prepare("SELECT category_id,unit_id FROM pantry_items WHERE id=?").get(created.json().id)).toEqual({ category_id: "current-category", unit_id: "unit" });

    const activeCategoryChange = await app.inject({
      method: "PATCH",
      url: `/api/pantry/items/${created.json().id}`,
      payload: { categoryId: "active-category" },
    });
    expect(activeCategoryChange.statusCode).toBe(200);
    expect(activeCategoryChange.json()).toEqual(expect.objectContaining({ categoryId: "active-category", unitId: "unit" }));

    const untracked = await app.inject({ method: "POST", url: "/api/pantry/items", payload: { name: "Pão" } });
    const activation = await app.inject({
      method: "PATCH",
      url: `/api/pantry/items/${untracked.json().id}`,
      payload: { tracked: true, unitId: "archived-unit" },
    });
    expect(activation.statusCode).toBe(400);
    expect(db.prepare("SELECT tracked,unit_id FROM pantry_items WHERE id=?").get(untracked.json().id)).toEqual({ tracked: 0, unit_id: null });
  });

  it("preserves unit, conversions, and movement history when tracking is disabled", async () => {
    seed();
    db.prepare("INSERT INTO catalog_entries(id,household_id,kind,name,created_at) VALUES('pack','home','unit','fardo','2024-01-01')").run();
    const created = await app.inject({
      method: "POST",
      url: "/api/pantry/items",
      payload: { name: "Arroz", unitId: "unit", conversions: [{ unitId: "pack", factor: "6" }] },
    });
    const movement = await app.inject({
      method: "POST",
      url: "/api/pantry/movements",
      payload: { itemId: created.json().id, kind: "in", quantity: "1", unitId: "unit", occurredOn: "2024-01-02" },
    });
    expect(movement.statusCode).toBe(201);

    const ambiguousDisable = await app.inject({
      method: "PATCH",
      url: `/api/pantry/items/${created.json().id}`,
      payload: { tracked: false, unitId: null, conversions: [] },
    });
    expect(ambiguousDisable.statusCode).toBe(409);
    expect(db.prepare("SELECT tracked,unit_id FROM pantry_items WHERE id=?").get(created.json().id)).toEqual({ tracked: 1, unit_id: "unit" });
    expect(db.prepare("SELECT unit_id,factor FROM pantry_conversions WHERE item_id=?").get(created.json().id)).toEqual({ unit_id: "pack", factor: 6_000_000 });
    expect(db.prepare("SELECT COUNT(*) count FROM pantry_movements WHERE item_id=?").get(created.json().id)).toEqual({ count: 1 });

    const disabled = await app.inject({
      method: "PATCH",
      url: `/api/pantry/items/${created.json().id}`,
      payload: { tracked: false },
    });
    expect(disabled.statusCode).toBe(200);
    expect(disabled.json()).toEqual(expect.objectContaining({ tracked: false, unitId: "unit", balance: null, conversions: [{ unitId: "pack", factor: "6" }] }));

    const reenabled = await app.inject({
      method: "PATCH",
      url: `/api/pantry/items/${created.json().id}`,
      payload: { tracked: true },
    });
    expect(reenabled.statusCode).toBe(200);
    expect(reenabled.json()).toEqual(expect.objectContaining({ tracked: true, unitId: "unit", balance: "1", conversions: [{ unitId: "pack", factor: "6" }] }));
    expect(db.prepare("SELECT COUNT(*) count FROM pantry_movements WHERE item_id=?").get(created.json().id)).toEqual({ count: 1 });
  });
});
