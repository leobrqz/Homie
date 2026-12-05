import Fastify from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase } from "../core/db.js";
import type { RouteContext } from "../core/context.js";
import { registerInsightRoutes } from "./routes.js";
import { registerTaskRoutes } from "../tasks/routes.js";

describe("insight report dates and allocation", () => {
  const db = openDatabase(":memory:");
  const app = Fastify();
  const context: RouteContext = {
    db,
    requireActor: () => ({
      householdId: "h",
      memberId: "m",
      timezone: "America/Sao_Paulo",
    }),
  };
  registerInsightRoutes(app, context);
  registerTaskRoutes(app, context);

  afterEach(() => {
    db.exec(
      "DELETE FROM household_audit; DELETE FROM finance_cash_entries; DELETE FROM custom_field_values; DELETE FROM custom_fields; DELETE FROM task_activities; DELETE FROM tasks; DELETE FROM task_routines; DELETE FROM pantry_shortages; DELETE FROM pantry_movements; DELETE FROM finance_payments; DELETE FROM finance_invoice_lines; DELETE FROM finance_charges; DELETE FROM pantry_purchase_lines; DELETE FROM pantry_purchases; DELETE FROM pantry_items; DELETE FROM catalog_entries; DELETE FROM members; DELETE FROM households;",
    );
  });

  it("lists manual cash entries in filtered money history before pagination", async () => {
    const at="2026-01-01T00:00:00.000Z";
    db.prepare("INSERT INTO households(id,name,timezone,created_at) VALUES('h','Casa','America/Sao_Paulo',?)").run(at);
    db.prepare("INSERT INTO members(id,household_id,name,created_at) VALUES('m','h','Ana',?)").run(at);
    db.prepare("INSERT INTO finance_cash_entries(id,household_id,direction,title,amount_cents,occurred_on,idempotency_key,payload_hash,created_at,created_by_member_id) VALUES('cash-in','h','in','Reembolso',1200,'2026-01-01','cash-in-key','hash',?,'m'),('cash-out','h','out','Taxi',500,'2026-01-02','cash-out-key','hash',?,'m')").run(at,at);
    const response=await app.inject({method:"GET",url:`/api/history?q=${encodeURIComponent(JSON.stringify({activityScope:"money",moneyDirection:"in",pageSize:1}))}`});
    expect(response.statusCode).toBe(200);
    expect(response.json().total).toBe(1);
    expect(response.json().rows[0]).toMatchObject({type:"cash",status:"in",amountCents:1200,source:{path:"/historico?registro=cash-in"}});
    const detail=await app.inject({method:"GET",url:`/api/history?q=${encodeURIComponent(JSON.stringify({recordId:"cash-in",pageSize:1}))}`});
    expect(detail.statusCode).toBe(200);
    expect(detail.json().total).toBe(1);
    expect(detail.json().rows[0]).toMatchObject({id:"cash-in",type:"cash"});
  });

  it("uses a single ad hoc purchase line description in history search and detail", async () => {
    const at = "2026-01-01T00:00:00.000Z";
    db.prepare(
      "INSERT INTO households(id,name,timezone,created_at) VALUES('h','Casa','America/Sao_Paulo',?)",
    ).run(at);
    db.prepare(
      "INSERT INTO members(id,household_id,name,created_at) VALUES('m','h','Ana',?)",
    ).run(at);
    db.prepare(
      "INSERT INTO catalog_entries(id,household_id,kind,name,created_at) VALUES('unit','h','unit','unidade',?)",
    ).run(at);
    db.prepare(
      "INSERT INTO pantry_items(id,household_id,name,unit_id,tracked,essential,occasional_zero_alert,created_at,created_by_member_id) VALUES('item','h','Arroz','unit',1,0,0,?,'m')",
    ).run(at);
    const addPurchase = db.prepare(
      "INSERT INTO pantry_purchases(id,household_id,occurred_on,total_cents,paid_on,idempotency_key,payload_hash,created_at,created_by_member_id,payment_mode) VALUES(?, 'h', '2026-01-01', ?, '2026-01-01', ?, 'hash', ?, 'm', 'direct')",
    );
    addPurchase.run("purchase-ad-hoc", 1250, "purchase-ad-hoc-key", at);
    addPurchase.run("purchase-item", 800, "purchase-item-key", at);
    addPurchase.run("purchase-fallback", 300, "purchase-fallback-key", at);
    const addLine = db.prepare(
      "INSERT INTO pantry_purchase_lines(id,household_id,purchase_id,item_id,description,quantity,line_cents) VALUES(?, 'h', ?, ?, ?, 1000000, ?)",
    );
    addLine.run("line-ad-hoc", "purchase-ad-hoc", null, "Feira da praça", 1250);
    addLine.run("line-item", "purchase-item", "item", null, 800);
    addLine.run("line-fallback", "purchase-fallback", null, null, 300);

    const history = await app.inject({ method: "GET", url: "/api/history" });
    expect(history.statusCode).toBe(200);
    expect(history.json().total).toBe(3);
    const rows = history.json().rows as Array<Record<string, unknown>>;
    expect(rows.find((row) => row.id === "purchase-ad-hoc")).toMatchObject({
      type: "purchase",
      title: "Feira da praça",
      amountCents: 1250,
      itemId: null,
      source: { id: "purchase-ad-hoc", path: "/compras?id=purchase-ad-hoc" },
    });
    expect(rows.find((row) => row.id === "purchase-item")).toMatchObject({
      title: "Arroz",
      amountCents: 800,
      itemId: "item",
    });
    expect(rows.find((row) => row.id === "purchase-fallback")).toMatchObject({
      title: "Compra",
      amountCents: 300,
    });

    const search = await app.inject({
      method: "GET",
      url: `/api/history?q=${encodeURIComponent(
        JSON.stringify({ q: "Feira da praça", type: ["purchase"] }),
      )}`,
    });
    expect(search.statusCode).toBe(200);
    expect(search.json().total).toBe(1);
    expect(search.json().rows).toHaveLength(1);
    expect(search.json().rows[0]).toMatchObject({
      id: "purchase-ad-hoc",
      title: "Feira da praça",
    });

    const detail = await app.inject({
      method: "GET",
      url: `/api/history?q=${encodeURIComponent(
        JSON.stringify({ recordId: "purchase-ad-hoc", type: ["purchase"] }),
      )}`,
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().total).toBe(1);
    expect(detail.json().rows[0]).toMatchObject({
      id: "purchase-ad-hoc",
      title: "Feira da praça",
    });
  });

  it("shows only effective money directions and omits purchase stock side effects from activity", async () => {
    const at = "2026-01-01T00:00:00.000Z";
    db.prepare("INSERT INTO households(id,name,timezone,created_at) VALUES('h','Casa','America/Sao_Paulo',?)").run(at);
    db.prepare("INSERT INTO members(id,household_id,name,created_at) VALUES('m','h','Ana',?)").run(at);
    db.prepare("INSERT INTO catalog_entries(id,household_id,kind,name,created_at) VALUES('food-category','h','category','Alimentos',?),('food-unit','h','unit','unidade',?)").run(at,at);
    db.prepare("INSERT INTO pantry_items(id,household_id,name,category_id,unit_id,tracked,essential,occasional_zero_alert,created_at,created_by_member_id) VALUES('food-item','h','Arroz','food-category','food-unit',1,0,0,?,'m')").run(at);
    db.prepare("INSERT INTO pantry_purchases(id,household_id,occurred_on,total_cents,paid_on,idempotency_key,payload_hash,created_at,created_by_member_id,payment_mode) VALUES('direct-purchase','h','2026-01-01',700,'2026-01-02','direct-purchase-key','hash',?,'m','direct'),('invoice-purchase','h','2026-01-01',900,'2026-01-02','invoice-purchase-key','hash',?,'m','invoice')").run(at,at);
    db.prepare("INSERT INTO pantry_movements(id,household_id,item_id,kind,quantity,base_quantity,unit_id,occurred_on,created_at,created_by_member_id,purchase_id) VALUES('auto-stock','h','food-item','in',1,1,'food-unit','2026-01-01',?,'m','direct-purchase'),('manual-stock','h','food-item','in',2,2,'food-unit','2026-01-01',?,'m',NULL)").run(at,at);
    db.prepare("INSERT INTO finance_charges(id,household_id,title,kind,competence,due_on,billed_cents,alert_days,created_at,created_by_member_id) VALUES('direct-charge','h','Conta quitada','bill','2026-01','2026-01-31',200,3,?,'m')").run(at);
    db.prepare("INSERT INTO finance_payments(id,household_id,charge_id,amount_cents,occurred_on,payment_mode,idempotency_key,payload_hash,created_at,created_by_member_id) VALUES('direct-payment','h','direct-charge',200,'2026-01-02','direct','direct-payment-key','hash',?,'m')").run(at);
    db.prepare("INSERT INTO finance_cash_entries(id,household_id,direction,title,amount_cents,occurred_on,idempotency_key,payload_hash,created_at,created_by_member_id) VALUES('cash-in','h','in','Reembolso',100,'2026-01-02','direction-in-key','hash',?,'m'),('cash-out','h','out','Estacionamento',50,'2026-01-02','direction-out-key','hash',?,'m')").run(at,at);
    const query = (filters: Record<string, unknown>) => `/api/history?q=${encodeURIComponent(JSON.stringify(filters))}`;
    const out = await app.inject({ method:"GET", url:query({ activityScope:"money", moneyDirection:"out", pageSize:100 }) });
    const outRows = out.json().rows as Array<{ id:string }>;
    expect(outRows.map(row=>row.id).sort()).toEqual(["cash-out","direct-payment","direct-purchase"]);
    expect(outRows.map(row=>row.id)).not.toContain("direct-charge");
    const money = await app.inject({ method:"GET", url:query({ activityScope:"money", pageSize:100 }) });
    const moneyRows = money.json().rows as Array<{ id:string; status:string|null }>;
    expect(moneyRows.find(row=>row.id==="direct-charge")?.status).toBe("paid");
    expect(moneyRows.map(row=>row.id)).toContain("invoice-purchase");
    const incoming = await app.inject({ method:"GET", url:query({ activityScope:"money", moneyDirection:"in", pageSize:100 }) });
    expect((incoming.json().rows as Array<{ id:string }>).map(row=>row.id)).toEqual(["cash-in"]);
    const food = await app.inject({ method:"GET", url:query({ activityScope:"food", pageSize:100 }) });
    const foodIds = (food.json().rows as Array<{ id:string }>).map(row=>row.id);
    expect(foodIds).toContain("direct-purchase");
    expect(foodIds).toContain("invoice-purchase");
    expect(foodIds).toContain("manual-stock");
    expect(foodIds).not.toContain("auto-stock");
  });

  it("exposes nullable audit reasons in history", async () => {
    db.prepare(
      "INSERT INTO households(id,name,timezone,created_at) VALUES('h','Casa','America/Sao_Paulo','2026-01-01T00:00:00.000Z')",
    ).run();
    db.prepare(
      "INSERT INTO members(id,household_id,name,created_at) VALUES('m','h','Ana','2026-01-01T00:00:00.000Z')",
    ).run();
    const insertAudit = db.prepare(
      "INSERT INTO household_audit(id,household_id,target_kind,target_id,action,member_id,occurred_at,reason) VALUES(?,?,?,?,?,?,?,?)",
    );
    insertAudit.run(
      "audit-with-reason",
      "h",
      "task",
      "task-a",
      "task_cancelled",
      "m",
      "2026-01-02T12:00:00.000Z",
      "Tarefa duplicada",
    );
    insertAudit.run(
      "audit-without-reason",
      "h",
      "task",
      "task-b",
      "task_cancelled",
      "m",
      "2026-01-03T12:00:00.000Z",
      null,
    );

    const response = await app.inject({ method: "GET", url: "/api/history" });
    const rows = response.json().rows as Array<{
      id: string;
      reason: string | null;
    }>;

    expect(response.statusCode).toBe(200);
    expect(rows.find((row) => row.id === "audit-with-reason")?.reason).toBe(
      "Tarefa duplicada",
    );
    expect(rows.find((row) => row.id === "audit-without-reason")?.reason).toBe(
      null,
    );
  });

  it("shows reasonless task cancellation and excludes another household's audit", async () => {
    const createdAt = "2026-01-01T00:00:00.000Z";
    const insertHousehold = db.prepare(
      "INSERT INTO households(id,name,timezone,created_at) VALUES(?,?,?,?)",
    );
    insertHousehold.run("h", "Casa", "America/Sao_Paulo", createdAt);
    insertHousehold.run("other-home", "Outra casa", "UTC", createdAt);
    const insertMember = db.prepare(
      "INSERT INTO members(id,household_id,name,created_at) VALUES(?,?,?,?)",
    );
    insertMember.run("m", "h", "Ana", createdAt);
    insertMember.run("other-member", "other-home", "Bia", createdAt);

    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { title: "Chamar técnico" },
    });
    expect(created.statusCode).toBe(201);
    const taskId = created.json().id as string;
    const cancelled = await app.inject({
      method: "POST",
      url: `/api/tasks/${taskId}/cancel`,
      payload: {},
    });
    expect(cancelled.statusCode).toBe(200);

    db.prepare(
      "INSERT INTO household_audit(id,household_id,target_kind,target_id,action,member_id,occurred_at,reason) VALUES(?,?,?,?,?,?,?,?)",
    ).run(
      "foreign-audit",
      "other-home",
      "task",
      "foreign-task",
      "cancelled",
      "other-member",
      createdAt,
      "Conteúdo privado",
    );

    const response = await app.inject({ method: "GET", url: "/api/history" });
    const rows = response.json().rows as Array<{
      source: { id: string };
      reason: string | null;
    }>;
    const cancellation = rows.find((row) => row.source.id === taskId);

    expect(response.statusCode).toBe(200);
    expect(cancellation).toMatchObject({ reason: null });
    expect(rows.some((row) => row.source.id === "foreign-task")).toBe(false);
    expect(JSON.stringify(rows)).not.toContain("Conteúdo privado");
  });

  it("uses occurrence date for spending and paid date for cash, excluding invoice purchases", async () => {
    db.prepare(
      "INSERT INTO households(id,name,timezone,created_at) VALUES('h','Casa','America/Sao_Paulo','2026-01-01T00:00:00.000Z')",
    ).run();
    db.prepare(
      "INSERT INTO members(id,household_id,name,created_at) VALUES('m','h','Ana','2026-01-01T00:00:00.000Z')",
    ).run();
    db.prepare(
      "INSERT INTO members(id,household_id,name,created_at) VALUES('b','h','Bia','2026-01-01T00:00:00.000Z')",
    ).run();
    const addCatalog = db.prepare(
      "INSERT INTO catalog_entries(id,household_id,kind,name,created_at) VALUES(?,?,?,?,?)",
    );
    addCatalog.run(
      "cat-a",
      "h",
      "category",
      "Alimentos",
      "2026-01-01T00:00:00.000Z",
    );
    addCatalog.run(
      "cat-b",
      "h",
      "category",
      "Limpeza",
      "2026-01-01T00:00:00.000Z",
    );
    addCatalog.run("unit", "h", "unit", "unidade", "2026-01-01T00:00:00.000Z");
    addCatalog.run("kg", "h", "unit", "quilograma", "2026-01-01T00:00:00.000Z");
    addCatalog.run(
      "pix",
      "h",
      "payment_method",
      "Pix",
      "2026-01-01T00:00:00.000Z",
    );
    db.prepare(
      "INSERT INTO pantry_items(id,household_id,name,category_id,unit_id,tracked,essential,occasional_zero_alert,created_at,created_by_member_id) VALUES('i-a','h','Arroz','cat-a','unit',1,1,0,'2026-01-01T00:00:00.000Z','m')",
    ).run();
    db.prepare(
      "INSERT INTO pantry_items(id,household_id,name,category_id,unit_id,tracked,essential,occasional_zero_alert,created_at,created_by_member_id) VALUES('i-b','h','Sabão','cat-b','unit',1,1,0,'2026-01-01T00:00:00.000Z','m')",
    ).run();
    db.prepare(
      "INSERT INTO pantry_items(id,household_id,name,category_id,unit_id,tracked,essential,occasional_zero_alert,created_at,created_by_member_id) VALUES('i-c','h','Farinha','cat-a','kg',1,1,0,'2026-01-01T00:00:00.000Z','m')",
    ).run();
    const addPurchase = db.prepare(
      "INSERT INTO pantry_purchases(id,household_id,occurred_on,buyer_member_id,payer_member_id,total_cents,paid_on,payment_method_id,idempotency_key,payload_hash,created_at,created_by_member_id,payment_mode) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
    );
    addPurchase.run(
      "p-direct",
      "h",
      "2026-10-30",
      "m",
      "b",
      1200,
      "2026-11-03",
      "pix",
      "key-direct",
      "hash",
      "2026-11-04T00:00:00.000Z",
      "m",
      "direct",
    );
    addPurchase.run(
      "p-card",
      "h",
      "2026-10-31",
      "m",
      null,
      3000,
      "2026-11-04",
      null,
      "key-card",
      "hash",
      "2026-11-04T00:00:00.000Z",
      "m",
      "invoice",
    );
    const addLine = db.prepare(
      "INSERT INTO pantry_purchase_lines(id,household_id,purchase_id,item_id,quantity,unit_id,line_cents,base_quantity,base_unit_id) VALUES(?,?,?,?,?,?,?,?,?)",
    );
    addLine.run(
      "l-direct-a",
      "h",
      "p-direct",
      "i-a",
      1_000_000,
      "unit",
      500,
      1_000_000,
      "unit",
    );
    addLine.run(
      "l-direct-b",
      "h",
      "p-direct",
      "i-b",
      1_000_000,
      "unit",
      500,
      1_000_000,
      "unit",
    );
    addLine.run(
      "l-card",
      "h",
      "p-card",
      "i-a",
      1_000_000,
      "unit",
      3000,
      1_000_000,
      "unit",
    );
    db.prepare(
      "INSERT INTO pantry_shortages(id,household_id,item_id,description,occurred_on,member_id,created_at,created_by_member_id) VALUES('shortage','h','i-a','Arroz','2026-10-29','m','2026-10-29T12:00:00.000Z','m')",
    ).run();
    db.prepare(
      "INSERT INTO pantry_movements(id,household_id,item_id,kind,quantity,base_quantity,unit_id,occurred_on,member_id,created_at,created_by_member_id) VALUES('movement','h','i-a','consume',500000,500000,'unit','2026-10-29','m','2026-10-29T12:00:00.000Z','m')",
    ).run();
    db.prepare(
      "INSERT INTO pantry_movements(id,household_id,item_id,kind,quantity,base_quantity,unit_id,occurred_on,member_id,created_at,created_by_member_id) VALUES('movement-2','h','i-a','consume',1250000,1250000,'unit','2026-10-29','m','2026-10-29T12:00:00.000Z','m')",
    ).run();
    db.prepare(
      "INSERT INTO pantry_movements(id,household_id,item_id,kind,quantity,base_quantity,unit_id,occurred_on,member_id,created_at,created_by_member_id) VALUES('movement-kg','h','i-c','consume',250000,250000,'kg','2026-10-29','m','2026-10-29T12:00:00.000Z','m')",
    ).run();
    db.prepare(
      "INSERT INTO task_activities(id,household_id,title,performed_by_member_id,occurred_on,created_at,created_by_member_id) VALUES('activity','h','Varrer a casa','m','2026-10-29','2026-10-29T12:00:00.000Z','m')",
    ).run();
    addPurchase.run(
      "p-prices",
      "h",
      "2025-05-01",
      "m",
      null,
      400,
      "2025-05-01",
      "pix",
      "key-prices",
      "hash",
      "2025-05-01T12:00:00.000Z",
      "m",
      "direct",
    );
    addPurchase.run(
      "p-no-total",
      "h",
      "2025-04-01",
      "m",
      null,
      null,
      null,
      "pix",
      "key-no-total",
      "hash",
      "2025-04-01T12:00:00.000Z",
      "m",
      "direct",
    );
    addPurchase.run(
      "p-partial",
      "h",
      "2025-04-15",
      "m",
      null,
      null,
      null,
      "pix",
      "key-partial",
      "hash",
      "2025-04-15T12:00:00.000Z",
      "m",
      "direct",
    );
    addPurchase.run(
      "p-discount",
      "h",
      "2025-03-01",
      "m",
      null,
      900,
      "2025-03-01",
      "pix",
      "key-discount",
      "hash",
      "2025-03-01T12:00:00.000Z",
      "m",
      "direct",
    );
    addPurchase.run(
      "p-zero",
      "h",
      "2025-02-10",
      "m",
      null,
      0,
      null,
      null,
      "key-zero",
      "hash",
      "2025-02-10T12:00:00.000Z",
      "m",
      "direct",
    );
    addLine.run(
      "price-half",
      "h",
      "p-prices",
      "i-a",
      500000,
      "unit",
      100,
      500000,
      "unit",
    );
    addLine.run(
      "price-one-quarter",
      "h",
      "p-prices",
      "i-a",
      1250000,
      "unit",
      250,
      1250000,
      "unit",
    );
    addLine.run(
      "price-kg-quarter",
      "h",
      "p-prices",
      "i-c",
      250000,
      "kg",
      50,
      250000,
      "kg",
    );
    addLine.run(
      "no-total-priced-line",
      "h",
      "p-no-total",
      "i-a",
      1750000,
      "unit",
      500,
      1750000,
      "unit",
    );
    addLine.run(
      "partial-priced-line",
      "h",
      "p-partial",
      "i-a",
      1_000_000,
      "unit",
      500,
      1_000_000,
      "unit",
    );
    addLine.run(
      "partial-unpriced-line",
      "h",
      "p-partial",
      "i-b",
      1_000_000,
      "unit",
      null,
      1_000_000,
      "unit",
    );
    addLine.run(
      "discount-line",
      "h",
      "p-discount",
      "i-a",
      1000000,
      "unit",
      1000,
      1000000,
      "unit",
    );
    const addField = db.prepare(
      "INSERT INTO custom_fields(id,household_id,scope,label,kind,created_at,created_by_member_id) VALUES(?,?,?,?,?,?,?)",
    );
    addField.run(
      "field-item",
      "h",
      "item",
      "Grupo de estoque",
      "text",
      "2026-01-01T00:00:00.000Z",
      "m",
    );
    addField.run(
      "field-purchase",
      "h",
      "purchase",
      "Origem",
      "text",
      "2026-01-01T00:00:00.000Z",
      "m",
    );
    addField.run(
      "field-task",
      "h",
      "task",
      "Área",
      "text",
      "2026-01-01T00:00:00.000Z",
      "m",
    );
    addField.run(
      "field-charge",
      "h",
      "charge",
      "Tipo de cobrança",
      "text",
      "2026-01-01T00:00:00.000Z",
      "m",
    );
    addField.run(
      "field-select",
      "h",
      "purchase",
      "Loja preferida",
      "select",
      "2026-01-01T00:00:00.000Z",
      "m",
    );
    addField.run(
      "field-injection",
      "h",
      "purchase",
      "Texto exportado",
      "text",
      "2026-01-01T00:00:00.000Z",
      "m",
    );
    db.prepare(
      "INSERT INTO custom_field_options(id,household_id,field_id,label,created_at) VALUES('option-select-uuid','h','field-select','Mercado Central','2026-01-01T00:00:00.000Z')",
    ).run();
    const addFieldValue = db.prepare(
      "INSERT INTO custom_field_values(household_id,field_id,scope,record_id,value_json,updated_at,updated_by_member_id) VALUES('h',?,?,?,?,'2026-01-01T00:00:00.000Z','m')",
    );
    addFieldValue.run("field-item", "item", "i-a", JSON.stringify("despensa"));
    addFieldValue.run("field-item", "item", "i-c", JSON.stringify("despensa"));
    addFieldValue.run(
      "field-purchase",
      "purchase",
      "p-direct",
      JSON.stringify("registro direto"),
    );
    addFieldValue.run(
      "field-select",
      "purchase",
      "p-direct",
      JSON.stringify("option-select-uuid"),
    );
    addFieldValue.run(
      "field-injection",
      "purchase",
      "p-direct",
      JSON.stringify("=1+1"),
    );
    addFieldValue.run(
      "field-injection",
      "purchase",
      "p-card",
      JSON.stringify("+SUM(A1:A2)"),
    );
    addFieldValue.run(
      "field-injection",
      "purchase",
      "p-prices",
      JSON.stringify("@SUM(1)"),
    );
    addFieldValue.run(
      "field-task",
      "task",
      "activity",
      JSON.stringify("cozinha"),
    );
    addFieldValue.run(
      "field-charge",
      "charge",
      "f-invoice",
      JSON.stringify("cartão"),
    );
    db.prepare(
      "INSERT INTO finance_charges(id,household_id,title,kind,competence,due_on,billed_cents,alert_days,created_at,created_by_member_id) VALUES('f-invoice','h','Fatura do cartão','invoice','2026-10','2026-11-10',2000,3,'2026-11-01T00:00:00.000Z','m')",
    ).run();
    db.prepare(
      "INSERT INTO finance_charges(id,household_id,title,kind,competence,due_on,expected_cents,billed_cents,alert_days,created_at,created_by_member_id) VALUES('f-zero','h','Conta zerada','bill','2025-02','2025-02-28',0,0,3,'2025-02-01T00:00:00.000Z','m')",
    ).run();
    db.prepare(
      "INSERT INTO finance_payments(id,household_id,charge_id,amount_cents,occurred_on,payment_method_id,payment_mode,idempotency_key,payload_hash,created_at,created_by_member_id) VALUES('pay-invoice','h','f-invoice',2000,'2026-11-05','pix','direct','key-pay','hash','2026-11-05T00:00:00.000Z','m')",
    ).run();
    db.prepare(
      "INSERT INTO finance_invoice_lines(id,household_id,charge_id,kind,description,amount_cents,created_at,created_by_member_id) VALUES('invoice-line','h','f-invoice','external','Tarifa',100,'2026-11-01T00:00:00.000Z','m')",
    ).run();

    const getReport = async (query: Record<string, unknown>) => {
      const url = `/api/reports?q=${encodeURIComponent(JSON.stringify(query))}`;
      const response = await app.inject({ method: "GET", url });
      expect(response.statusCode).toBe(200);
      return response.json();
    };
    const getHistory = async (query: Record<string, unknown> = {}) => {
      const url = `/api/history?q=${encodeURIComponent(JSON.stringify(query))}`;
      const response = await app.inject({ method: "GET", url });
      expect(response.statusCode).toBe(200);
      return response.json();
    };
    const spending = await getReport({
      metric: "spending",
      groupBy: "month",
      from: "2026-10-01",
      to: "2026-10-31",
    });
    expect(spending.groups).toEqual([
      expect.objectContaining({ label: "2026-10", value: 4300 }),
    ]);
    const byCategory = await getReport({
      metric: "spending",
      groupBy: "category",
      from: "2026-10-01",
      to: "2026-10-31",
    });
    expect(
      byCategory.groups.reduce(
        (total: number, group: { value: number }) => total + group.value,
        0,
      ),
    ).toBe(4300);
    const cash = await getReport({
      metric: "cashflow",
      groupBy: "month",
      from: "2026-11-01",
      to: "2026-11-30",
    });
    expect(cash.groups).toEqual([
      expect.objectContaining({ label: "2026-11", value: 3200 }),
    ]);
    const consumption = await getReport({
      metric: "consumption",
      groupBy: "custom",
      fieldId: "field-item",
      from: "2026-10-01",
      to: "2026-10-31",
    });
    expect(consumption.groups).toHaveLength(2);
    expect(consumption.groups).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ unitId: "unit", value: 1.75 }),
        expect.objectContaining({ unitId: "kg", value: 0.25 }),
      ]),
    );
    expect(
      consumption.groups.map((group: { unitId: string; value: number }) => [
        group.unitId,
        group.value,
      ]),
    ).toContainEqual(["unit", 1.75]);
    const unitPrices = await getReport({
      metric: "unit_price",
      groupBy: "custom",
      fieldId: "field-item",
      from: "2025-05-01",
      to: "2025-05-31",
    });
    expect(unitPrices.groups).toHaveLength(2);
    expect(unitPrices.groups).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ unitId: "unit", value: 200 }),
        expect.objectContaining({ unitId: "kg", value: 200 }),
      ]),
    );
    expect(
      unitPrices.rows.map((row: { quantity: string }) => row.quantity),
    ).toEqual(["0.5", "1.25", "0.25"]);
    const unitPriceCsv = await app.inject({
      method: "GET",
      url: `/api/reports/export?q=${encodeURIComponent(
        JSON.stringify({
          metric: "unit_price",
          groupBy: "item",
          from: "2025-05-01",
          to: "2025-05-31",
        }),
      )}`,
    });
    expect(unitPriceCsv.body).toContain("Preço unitário (R$/unidade base)");
    expect(unitPriceCsv.body).toContain("Unidade base");
    expect(unitPriceCsv.body).toContain('"2,00","unidade"');
    const spendingCsv = await app.inject({
      method: "GET",
      url: `/api/reports/export?q=${encodeURIComponent(
        JSON.stringify({
          metric: "spending",
          groupBy: "month",
          from: "2026-10-01",
          to: "2026-10-31",
        }),
      )}`,
    });
    expect(spendingCsv.body).toContain('"Total (R$)"');
    expect(spendingCsv.body).toContain('"43,00"');
    const expectedActualCsv = await app.inject({
      method: "GET",
      url: `/api/reports/export?q=${encodeURIComponent(
        JSON.stringify({
          metric: "expected_actual",
          groupBy: "month",
          from: "2025-02-01",
          to: "2025-02-28",
        }),
      )}`,
    });
    expect(expectedActualCsv.body).toContain(
      '"Previsto (R$)","Realizado (R$)"',
    );
    expect(expectedActualCsv.body).toContain('"2025-02","0,00","0,00"');
    const noTotal = await getReport({
      metric: "spending",
      groupBy: "month",
      from: "2025-04-01",
      to: "2025-04-01",
    });
    expect(noTotal.groups).toEqual([
      expect.objectContaining({
        label: "2025-04",
        value: 500,
        incomplete: false,
      }),
    ]);
    expect(
      noTotal.rows.some((row: { title: string }) => row.title === "Sem rateio"),
    ).toBe(false);
    expect(noTotal.rows[0].quantity).toBe("1.75");
    const partiallyPriced = await getReport({
      metric: "spending",
      groupBy: "month",
      from: "2025-04-15",
      to: "2025-04-15",
    });
    expect(partiallyPriced.groups).toEqual([
      expect.objectContaining({
        label: "2025-04",
        value: 500,
        incomplete: true,
      }),
    ]);
    expect(
      partiallyPriced.rows.some(
        (row: { title: string }) => row.title === "Sem rateio",
      ),
    ).toBe(false);
    const discount = await getReport({
      metric: "spending",
      groupBy: "category",
      from: "2025-03-01",
      to: "2025-03-31",
    });
    expect(discount.groups).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: "Sem categoria", value: -100 }),
      ]),
    );
    const discountCsv = await app.inject({
      method: "GET",
      url: `/api/reports/export?q=${encodeURIComponent(
        JSON.stringify({
          metric: "spending",
          groupBy: "category",
          from: "2025-03-01",
          to: "2025-03-31",
        }),
      )}`,
    });
    expect(discountCsv.body).toContain('"-1,00"');
    const historyResponse = await app.inject({
      method: "GET",
      url: "/api/history",
    });
    const directPurchase = historyResponse
      .json()
      .rows.find((row: { id: string }) => row.id === "p-direct");
    expect(directPurchase).toMatchObject({
      occurredOn: "2026-10-30",
      paidOn: "2026-11-03",
      source: { path: "/compras?id=p-direct" },
    });
    const invoicePayment = historyResponse
      .json()
      .rows.find((row: { id: string }) => row.id === "pay-invoice");
    expect(invoicePayment.source.path).toBe("/contas?id=f-invoice");
    const shortage = historyResponse
      .json()
      .rows.find((row: { id: string }) => row.id === "shortage");
    expect(shortage.source.path).toBe("/faltas?id=shortage");
    const movement = historyResponse
      .json()
      .rows.find((row: { id: string }) => row.id === "movement");
    expect(movement.source.path).toBe("/estoque?id=i-a&movement=movement");
    expect(movement.quantity).toBe("0.5");
    const activity = historyResponse
      .json()
      .rows.find((row: { id: string }) => row.id === "activity");
    expect(activity.source.path).toBe("/tarefas?tab=atividades&id=activity");
    const payerFilter = await getHistory({
      personId: "b",
      personRole: "payer",
      type: ["purchase"],
    });
    expect(payerFilter.rows.map((row: { id: string }) => row.id)).toContain(
      "p-direct",
    );
    const anyPersonFilter = await getHistory({
      personId: "b",
      personRole: "any",
      type: ["purchase"],
    });
    expect(anyPersonFilter.rows.map((row: { id: string }) => row.id)).toContain(
      "p-direct",
    );
    const purchaseField = await getHistory({
      type: ["purchase"],
      customFilters: [
        {
          fieldId: "field-purchase",
          operator: "equals",
          value: "registro direto",
        },
      ],
    });
    expect(purchaseField.rows.map((row: { id: string }) => row.id)).toEqual([
      "p-direct",
    ]);
    const customExport = await app.inject({
      method: "GET",
      url: `/api/history/export?q=${encodeURIComponent(
        JSON.stringify({
          type: ["purchase"],
          columns: ["field-purchase", "title"],
        }),
      )}`,
    });
    expect(customExport.statusCode).toBe(200);
    expect(customExport.body).toContain('"Origem (purchase)","Registro"');
    expect(customExport.body).toContain('"registro direto"');
    const historyMoneyCsv = await app.inject({
      method: "GET",
      url: `/api/history/export?q=${encodeURIComponent(
        JSON.stringify({
          type: ["purchase"],
          from: "2025-02-10",
          to: "2025-02-10",
          columns: ["amountCents"],
        }),
      )}`,
    });
    expect(historyMoneyCsv.body).toContain('"Valor (R$)"');
    expect(historyMoneyCsv.body).toContain('"0,00"');
    const selectExport = await app.inject({
      method: "GET",
      url: `/api/history/export?q=${encodeURIComponent(
        JSON.stringify({
          type: ["purchase"],
          columns: ["field-select"],
        }),
      )}`,
    });
    expect(selectExport.body).toContain('"Loja preferida (purchase)"');
    expect(selectExport.body).toContain('"Mercado Central"');
    expect(selectExport.body).not.toContain("option-select-uuid");
    const protectedExport = await app.inject({
      method: "GET",
      url: `/api/history/export?q=${encodeURIComponent(
        JSON.stringify({
          type: ["purchase"],
          columns: ["field-injection"],
        }),
      )}`,
    });
    expect(protectedExport.body).toContain("'=1+1");
    expect(protectedExport.body).toContain("'+SUM(A1:A2)");
    expect(protectedExport.body).toContain("'@SUM(1)");
    const localizedExport = await app.inject({
      method: "GET",
      url: `/api/history/export?q=${encodeURIComponent(
        JSON.stringify({
          type: ["movement"],
          columns: ["type", "status", "personRole"],
        }),
      )}`,
    });
    expect(localizedExport.body).toContain('"Tipo","Situação","Papel"');
    expect(localizedExport.body).toContain(
      '"Movimento de estoque","Consumo","Quem realizou"',
    );
    const taskField = await getHistory({
      type: ["activity"],
      customFilters: [
        { fieldId: "field-task", operator: "equals", value: "cozinha" },
      ],
    });
    expect(taskField.rows.map((row: { id: string }) => row.id)).toEqual([
      "activity",
    ]);
    const chargeField = await getHistory({
      type: ["payment", "charge"],
      customFilters: [
        { fieldId: "field-charge", operator: "equals", value: "cartão" },
      ],
    });
    expect(chargeField.rows.map((row: { id: string }) => row.id)).toEqual(
      expect.arrayContaining(["f-invoice", "pay-invoice", "invoice-line"]),
    );
  });
});
