import { afterEach, describe, expect, it } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import Database from "better-sqlite3";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { openDatabase } from "../core/db.js";
import { materializeFinance } from "./routes.js";
import type { RouteContext } from "../core/context.js";
import { registerFinanceRoutes } from "./routes.js";

const migrationCount = () =>
  readdirSync(resolve(process.cwd(), "server/migrations")).filter((name) =>
    /^\d+_.*\.sql$/.test(name),
  ).length;

describe("finance recurrence materialization", () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;
  let temporaryDirectory: string | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
    db?.close();
    db = undefined;
    if (temporaryDirectory) {
      rmSync(temporaryDirectory, { recursive: true, force: true });
      temporaryDirectory = undefined;
    }
  });
  it("applies each later migration once and preserves legacy pantry rows", () => {
    temporaryDirectory = mkdtempSync(join(tmpdir(), "ourhome-migrations-"));
    const filename = join(temporaryDirectory, "legacy.sqlite");
    const legacy = new Database(filename);
    try {
      legacy.pragma("foreign_keys = ON");
      legacy.transaction(() => {
        legacy.exec(
          "CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)",
        );
        for (const [version, file] of [
          [1, "001_core.sql"],
          [2, "002_pantry.sql"],
        ] as const) {
          legacy.exec(
            readFileSync(join(process.cwd(), "server/migrations", file), "utf8"),
          );
          legacy
            .prepare(
              "INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)",
            )
            .run(version, "2026-01-01T00:00:00.000Z");
        }
        legacy
          .prepare(
            "INSERT INTO households(id,name,timezone,created_at) VALUES('legacy-home','Casa','America/Sao_Paulo','2026-01-01T00:00:00Z')",
          )
          .run();
        legacy
          .prepare(
            "INSERT INTO members(id,household_id,name,created_at) VALUES('legacy-member','legacy-home','Ana','2026-01-01T00:00:00Z')",
          )
          .run();
        for (const [id, kind, name] of [
          ["legacy-category", "category", "Limpeza"],
          ["legacy-unit", "unit", "unidade"],
        ])
          legacy
            .prepare(
              "INSERT INTO catalog_entries(id,household_id,kind,name,created_at) VALUES(?,'legacy-home',?,?,?)",
            )
            .run(id, kind, name, "2026-01-01T00:00:00Z");
        legacy
          .prepare(
            "INSERT INTO pantry_items(id,household_id,name,category_id,unit_id,tracked,essential,occasional_zero_alert,created_at,created_by_member_id) VALUES('legacy-item','legacy-home','Detergente','legacy-category','legacy-unit',1,1,0,'2026-01-01T00:00:00Z','legacy-member')",
          )
          .run();
      }).exclusive();
    } finally {
      legacy.close();
    }

    db = openDatabase(filename);
    const versions = db
      .prepare("SELECT version FROM schema_migrations ORDER BY version")
      .pluck()
      .all();
    expect(versions).toEqual(Array.from({ length: migrationCount() }, (_, index) => index + 1));
    expect(
      db
        .prepare("SELECT id,name FROM pantry_items WHERE id='legacy-item'")
        .get(),
    ).toEqual({ id: "legacy-item", name: "Detergente" });
    expect(db.pragma("foreign_key_check")).toEqual([]);
  });
  it("clamps day 31 to February and creates each competence once", () => {
    db = openDatabase(":memory:");
    db.prepare(
      "INSERT INTO households(id,name,timezone,created_at) VALUES('h','Casa','America/Sao_Paulo','2026-01-01T00:00:00Z')",
    ).run();
    db.prepare(
      "INSERT INTO members(id,household_id,name,created_at) VALUES('m','h','Ana','2026-01-01T00:00:00Z')",
    ).run();
    db.prepare(
      "INSERT INTO finance_series(id,household_id,title,kind,periodicity_months,starts_on,due_day,due_offset_months,alert_days,created_at,created_by_member_id) VALUES('s','h','Energia','bill',1,'2026-01-31',31,0,3,'2026-01-01T00:00:00Z','m')",
    ).run();
    const ctx = {
      db,
      requireActor: () => ({
        householdId: "h",
        memberId: "m",
        timezone: "America/Sao_Paulo",
      }),
    } as RouteContext;
    expect(materializeFinance(ctx, "h", "2026-03")).toBe(3);
    expect(materializeFinance(ctx, "h", "2026-03")).toBe(0);
    expect(
      db
        .prepare(
          "SELECT competence,due_on FROM finance_charges ORDER BY competence",
        )
        .all(),
    ).toEqual([
      { competence: "2026-01", due_on: "2026-01-31" },
      { competence: "2026-02", due_on: "2026-02-28" },
      { competence: "2026-03", due_on: "2026-03-31" },
    ]);
  });
  it("supports distinct card installments and makes payment retries idempotent", async () => {
    db = openDatabase(":memory:");
    db.prepare(
      "INSERT INTO households(id,name,timezone,created_at) VALUES('h','Casa','America/Sao_Paulo','2026-01-01T00:00:00Z')",
    ).run();
    db.prepare(
      "INSERT INTO members(id,household_id,name,created_at) VALUES('m','h','Ana','2026-01-01T00:00:00Z')",
    ).run();
    db.prepare(
      "INSERT INTO catalog_entries(id,household_id,kind,name,payment_mode,created_at) VALUES('method','h','payment_method','Crédito','invoice','2026-01-01T00:00:00Z')",
    ).run();
    db.prepare(
      "INSERT INTO catalog_entries(id,household_id,kind,name,created_at) VALUES('card','h','payment_instrument','Cartão','2026-01-01T00:00:00Z')",
    ).run();
    db.prepare(
      "INSERT INTO finance_charges(id,household_id,title,kind,competence,due_on,billed_cents,alert_days,instrument_id,created_at,created_by_member_id) VALUES('f1','h','Fatura janeiro','invoice','2026-01','2026-02-10',5000,3,'card','2026-01-01T00:00:00Z','m')",
    ).run();
    db.prepare(
      "INSERT INTO finance_charges(id,household_id,title,kind,competence,due_on,billed_cents,alert_days,instrument_id,created_at,created_by_member_id) VALUES('f2','h','Fatura fevereiro','invoice','2026-02','2026-03-10',5000,3,'card','2026-01-01T00:00:00Z','m')",
    ).run();
    db.prepare(
      "INSERT INTO finance_charges(id,household_id,title,kind,competence,due_on,billed_cents,alert_days,instrument_id,created_at,created_by_member_id) VALUES('f3','h','Fatura março','invoice','2026-03','2026-04-10',NULL,3,'card','2026-01-01T00:00:00Z','m')",
    ).run();
    db.prepare(
      "INSERT INTO finance_charges(id,household_id,title,kind,competence,due_on,billed_cents,alert_days,instrument_id,created_at,created_by_member_id) VALUES('f4','h','Conta editável','invoice','2026-04','2026-05-10',5000,3,'card','2026-01-01T00:00:00Z','m')",
    ).run();
    db.prepare(
      "INSERT INTO finance_charges(id,household_id,title,kind,competence,due_on,billed_cents,alert_days,instrument_id,created_at,created_by_member_id) VALUES('f5','h','Fatura zerada','invoice','2026-05','2026-06-10',0,3,'card','2026-01-01T00:00:00Z','m')",
    ).run();
    db.prepare(
      "INSERT INTO pantry_purchases(id,household_id,occurred_on,payer_member_id,total_cents,paid_on,payment_method_id,instrument_id,notes,idempotency_key,payload_hash,created_at,created_by_member_id,payment_mode) VALUES('p','h','2026-01-10','m',10000,'2026-01-10','method','card',NULL,'key-p','hash','2026-01-10T00:00:00Z','m','invoice')",
    ).run();
    const ctx = {
      db,
      requireActor: () => ({
        householdId: "h",
        memberId: "m",
        timezone: "America/Sao_Paulo",
      }),
    } as RouteContext;
    app = Fastify();
    registerFinanceRoutes(app, ctx);
    await app.ready();
    db.prepare("INSERT INTO pantry_purchases(id,household_id,occurred_on,payer_member_id,total_cents,paid_on,payment_method_id,instrument_id,notes,idempotency_key,payload_hash,created_at,created_by_member_id,payment_mode) VALUES('cash-purchase','h','2025-12-31','m',1000,'2026-01-01','method','card',NULL,'cash-purchase-key','h','2026-01-01T00:00:00Z','m','direct'),('cancelled-purchase','h','2026-01-05','m',900,'2026-01-05','method','card',NULL,'cancelled-key','h','2026-01-05T00:00:00Z','m','direct')").run();
    db.prepare("UPDATE pantry_purchases SET cancelled_at='2026-01-06T00:00:00Z' WHERE id='cancelled-purchase'").run();
    db.prepare("INSERT INTO finance_payments(id,household_id,charge_id,amount_cents,occurred_on,payment_method_id,instrument_id,payment_mode,idempotency_key,payload_hash,created_at,created_by_member_id) VALUES('direct-invoice-payment','h','f1',1000,'2026-01-02','method','card','direct','direct-invoice-key','hash','2026-01-02T00:00:00Z','m'),('later-payment','h','f1',500,'2026-02-01','method','card','direct','later-key','hash','2026-02-01T00:00:00Z','m')").run();
    const summary = await app.inject({ method:"GET",url:"/api/finance/summary?month=2026-01" });
    expect(summary.json()).toEqual({month:"2026-01",paidCents:2000,receivedCents:0});
    db.prepare("INSERT INTO catalog_entries(id,household_id,kind,name,payment_mode,created_at) VALUES('cash-method','h','payment_method','Pix','direct','2026-01-01T00:00:00Z')").run();
    db.prepare("INSERT INTO catalog_entries(id,household_id,kind,name,created_at) VALUES('cash-category','h','category','Outros','2026-01-01T00:00:00Z')").run();
    const invoiceMethod=await app.inject({method:"POST",url:"/api/finance/cash-entries",headers:{"idempotency-key":"cash-invoice-0001"},payload:{direction:"out",title:"Cartão",amountCents:400,occurredOn:"2026-01-31",paymentMethodId:"method"}});
    expect(invoiceMethod.statusCode).toBe(400);
    expect(invoiceMethod.json().code).toBe("cash_entry_requires_direct_method");
    const cashPayload={direction:"in",title:"Reembolso",amountCents:1500,occurredOn:"2026-01-31",memberId:"m",paymentMethodId:"cash-method",categoryId:"cash-category"};
    const cash=await app.inject({method:"POST",url:"/api/finance/cash-entries",headers:{"idempotency-key":"cash-retry-0001"},payload:cashPayload});
    expect(cash.statusCode).toBe(201);
    db.prepare("UPDATE catalog_entries SET archived_at='2026-01-31T00:00:00Z' WHERE id IN ('cash-method','cash-category')").run();
    const replay=await app.inject({method:"POST",url:"/api/finance/cash-entries",headers:{"idempotency-key":"cash-retry-0001"},payload:cashPayload});
    expect(replay.statusCode).toBe(200); expect(replay.json().id).toBe(cash.json().id);
    expect((await app.inject({method:"GET",url:"/api/finance/summary?month=2026-01"})).json().receivedCents).toBe(1500);
    const voided=await app.inject({method:"POST",url:`/api/finance/cash-entries/${cash.json().id}/void`,payload:{reason:"Lançado por engano"}});
    expect(voided.statusCode).toBe(200);
    expect((await app.inject({method:"GET",url:"/api/finance/summary?month=2026-01"})).json().receivedCents).toBe(0);
    db.exec("DELETE FROM finance_payments WHERE id IN ('direct-invoice-payment','later-payment'); DELETE FROM pantry_purchases WHERE id IN ('cash-purchase','cancelled-purchase')");
    const allocation = (chargeId: string, installmentNumber: number) =>
      app!.inject({
        method: "POST",
        url: `/api/finance/invoices/${chargeId}/purchases`,
        payload: {
          purchaseId: "p",
          amountCents: 5000,
          description: `Parcela ${installmentNumber}`,
          installmentNumber,
          installmentCount: 2,
        },
      });
    expect((await allocation("f1", 1)).statusCode).toBe(201);
    expect((await allocation("f2", 2)).statusCode).toBe(201);
    expect((await allocation("f2", 2)).statusCode).toBe(409);
    const payment = {
      amountCents: 2500,
      occurredOn: "2026-02-10",
      paymentMethodId: "method",
      instrumentId: "card",
      paymentMode: "direct",
    };
    const first = await app.inject({
      method: "POST",
      url: "/api/finance/charges/f1/payments",
      headers: { "idempotency-key": "payment-retry-0001" },
      payload: payment,
    });
    const retry = await app.inject({
      method: "POST",
      url: "/api/finance/charges/f1/payments",
      headers: { "idempotency-key": "payment-retry-0001" },
      payload: payment,
    });
    expect(first.statusCode).toBe(201);
    expect(retry.statusCode).toBe(200);
    expect(retry.json().id).toBe(first.json().id);
    expect(first.json().paymentMode).toBe("invoice");
    const unknownAmount = await app.inject({
      method: "POST",
      url: "/api/finance/charges/f3/payments",
      headers: { "idempotency-key": "payment-unknown-0001" },
      payload: {
        amountCents: 1000,
        occurredOn: "2026-03-10",
        paymentMethodId: "method",
        instrumentId: "card",
      },
    });
    expect(unknownAmount.statusCode).toBe(201);
    const duplicateOnOtherCharge = await app.inject({
      method: "POST",
      url: "/api/finance/charges/f2/payments",
      headers: { "idempotency-key": "payment-retry-0001" },
      payload: payment,
    });
    expect(duplicateOnOtherCharge.statusCode).toBe(409);
    expect(
      (
        await app.inject({
          method: "PATCH",
          url: "/api/finance/charges/f4",
          payload: { competence: "2026-05", title: "Fatura editada" },
        })
      ).statusCode,
    ).toBe(200);
    const replaced = await app.inject({
      method: "POST",
      url: `/api/finance/payments/${first.json().id}/replace`,
      headers: { "idempotency-key": "payment-replace-0001" },
      payload: {
        reason: "Corrigir valor informado",
        replacement: { ...payment, amountCents: 2000 },
      },
    });
    expect(replaced.statusCode).toBe(201);
    expect(replaced.json().amountCents).toBe(2000);
    expect(
      (
        db
          .prepare("SELECT voided_at FROM finance_payments WHERE id=?")
          .get(first.json().id) as { voided_at: string | null }
      ).voided_at,
    ).not.toBeNull();
    const finance = await app.inject({ method: "GET", url: "/api/finance" });
    expect(
      finance
        .json()
        .charges.find((c: { id: string; status: string }) => c.id === "f1")
        ?.status,
    ).toBe("partial");
    expect(
      finance
        .json()
        .charges.find((c: { id: string; status: string }) => c.id === "f3")
        ?.status,
    ).toBe("partial");
    expect(
      (
        db
          .prepare(
            "SELECT count(*) n FROM finance_payments WHERE voided_at IS NULL",
          )
          .get() as { n: number }
      ).n,
    ).toBe(2);

    const positiveZero = await app.inject({
      method: "POST",
      url: "/api/finance/charges/f4/payments",
      headers: { "idempotency-key": "zero-positive-001" },
      payload: { amountCents: 0, occurredOn: "2026-05-10" },
    });
    expect(positiveZero.statusCode).toBe(409);
    const unknownZero = await app.inject({
      method: "POST",
      url: "/api/finance/charges/f3/payments",
      headers: { "idempotency-key": "zero-unknown-001" },
      payload: { amountCents: 0, occurredOn: "2026-03-10" },
    });
    expect(unknownZero.statusCode).toBe(409);
    const zeroPayment = await app.inject({
      method: "POST",
      url: "/api/finance/charges/f5/payments",
      headers: { "idempotency-key": "zero-due-payment-001" },
      payload: { amountCents: 0, occurredOn: "2026-06-10" },
    });
    expect(zeroPayment.statusCode).toBe(201);
    expect(zeroPayment.json().amountCents).toBe(0);
    expect(
      (
        db
          .prepare(
            "SELECT COUNT(*) n FROM household_audit WHERE target_kind='finance_payment' AND target_id=? AND action='created'",
          )
          .get(zeroPayment.json().id) as { n: number }
      ).n,
    ).toBe(1);
    let financeAfterZero = await app.inject({
      method: "GET",
      url: "/api/finance",
    });
    expect(
      financeAfterZero
        .json()
        .charges.find((c: { id: string; status: string }) => c.id === "f5")
        ?.status,
    ).toBe("paid");

    db.exec(`CREATE TRIGGER reject_waiver_audit BEFORE INSERT ON household_audit
      WHEN NEW.target_kind='finance_charge' AND NEW.action='waived'
      BEGIN SELECT RAISE(FAIL, 'audit unavailable'); END;`);
    const failedWaive = await app.inject({
      method: "POST",
      url: "/api/finance/charges/f4/waive",
      payload: { reason: "Teste de atomicidade" },
    });
    expect(failedWaive.statusCode).toBe(500);
    expect(
      (
        db
          .prepare("SELECT waived_at FROM finance_charges WHERE id='f4'")
          .get() as { waived_at: string | null }
      ).waived_at,
    ).toBeNull();
    db.exec("DROP TRIGGER reject_waiver_audit");

    db.exec(`CREATE TRIGGER reject_payment_void_audit BEFORE INSERT ON household_audit
      WHEN NEW.target_kind='finance_payment' AND NEW.action='voided'
      BEGIN SELECT RAISE(FAIL, 'audit unavailable'); END;`);
    const failedVoid = await app.inject({
      method: "POST",
      url: `/api/finance/payments/${zeroPayment.json().id}/void`,
      payload: { reason: "Teste de atomicidade" },
    });
    expect(failedVoid.statusCode).toBe(500);
    expect(
      (
        db
          .prepare("SELECT voided_at FROM finance_payments WHERE id=?")
          .get(zeroPayment.json().id) as { voided_at: string | null }
      ).voided_at,
    ).toBeNull();
    db.exec("DROP TRIGGER reject_payment_void_audit");

    db.exec(`CREATE TRIGGER reject_line_create_audit BEFORE INSERT ON household_audit
      WHEN NEW.target_kind='finance_invoice_line' AND NEW.action='created'
      BEGIN SELECT RAISE(FAIL, 'audit unavailable'); END;`);
    const failedLineCreate = await app.inject({
      method: "POST",
      url: "/api/finance/invoices/f1/lines",
      payload: {
        kind: "external",
        description: "Linha sem auditoria",
        amountCents: 100,
      },
    });
    expect(failedLineCreate.statusCode).toBe(500);
    expect(
      (
        db
          .prepare(
            "SELECT COUNT(*) n FROM finance_invoice_lines WHERE description='Linha sem auditoria'",
          )
          .get() as { n: number }
      ).n,
    ).toBe(0);
    db.exec("DROP TRIGGER reject_line_create_audit");

    const line = await app.inject({
      method: "POST",
      url: "/api/finance/invoices/f1/lines",
      payload: { kind: "external", description: "Encargo", amountCents: 100 },
    });
    expect(line.statusCode).toBe(201);
    db.exec(`CREATE TRIGGER reject_line_void_audit BEFORE INSERT ON household_audit
      WHEN NEW.target_kind='finance_invoice_line' AND NEW.action='voided'
      BEGIN SELECT RAISE(FAIL, 'audit unavailable'); END;`);
    const failedLineVoid = await app.inject({
      method: "POST",
      url: `/api/finance/invoice-lines/${line.json().id}/void`,
      payload: { reason: "Teste de atomicidade" },
    });
    expect(failedLineVoid.statusCode).toBe(500);
    expect(
      (
        db
          .prepare("SELECT voided_at FROM finance_invoice_lines WHERE id=?")
          .get(line.json().id) as { voided_at: string | null }
      ).voided_at,
    ).toBeNull();
    db.exec("DROP TRIGGER reject_line_void_audit");

    db.prepare(
      "INSERT INTO pantry_purchases(id,household_id,occurred_on,payer_member_id,total_cents,paid_on,payment_method_id,instrument_id,notes,idempotency_key,payload_hash,created_at,created_by_member_id,payment_mode) VALUES('p2','h','2026-04-10','m',100,'2026-04-10','method','card',NULL,'key-p2','hash-p2','2026-04-10T00:00:00Z','m','invoice')",
    ).run();
    db.exec(`CREATE TRIGGER reject_purchase_link_audit BEFORE INSERT ON household_audit
      WHEN NEW.target_kind='finance_invoice_line' AND NEW.action='purchase_linked'
      BEGIN SELECT RAISE(FAIL, 'audit unavailable'); END;`);
    const failedPurchaseLink = await app.inject({
      method: "POST",
      url: "/api/finance/invoices/f4/purchases",
      payload: {
        purchaseId: "p2",
        amountCents: 100,
        description: "Compra sem auditoria",
      },
    });
    expect(failedPurchaseLink.statusCode).toBe(500);
    expect(
      (
        db
          .prepare(
            "SELECT COUNT(*) n FROM finance_invoice_lines WHERE purchase_id='p2'",
          )
          .get() as { n: number }
      ).n,
    ).toBe(0);
    db.exec("DROP TRIGGER reject_purchase_link_audit");

    const zeroVoid = await app.inject({
      method: "POST",
      url: `/api/finance/payments/${zeroPayment.json().id}/void`,
      payload: { reason: "Corrigir o registro de zero" },
    });
    expect(zeroVoid.statusCode).toBe(200);
    financeAfterZero = await app.inject({ method: "GET", url: "/api/finance" });
    expect(
      financeAfterZero
        .json()
        .charges.find((c: { id: string; status: string }) => c.id === "f5")
        ?.status,
    ).toBe("open");
  });
});
