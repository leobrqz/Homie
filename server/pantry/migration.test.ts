import Fastify from "fastify";
import Database from "better-sqlite3";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase } from "../core/db.js";
import { registerPantryRoutes } from "./routes.js";

const temporaryDirectories: string[] = [];
const migrationCount = () =>
  readdirSync(resolve(process.cwd(), "server/migrations")).filter((name) =>
    /^\d+_.*\.sql$/.test(name),
  ).length;

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function createLegacyV5Fixture(
  failure: "changed-conversion" | "orphan" | null = null,
): string {
  const directory = mkdtempSync(join(tmpdir(), "ourhome-legacy-v5-"));
  temporaryDirectories.push(directory);
  const filename = join(directory, "legacy-v5.sqlite");
  const db = new Database(filename);
  db.pragma("foreign_keys = ON");
  db.exec(
    "CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)",
  );

  db.transaction(() => {
    for (const file of [
      "001_core.sql",
      "002_pantry.sql",
      "003_audit.sql",
      "004_tasks.sql",
      "005_finance.sql",
    ]) {
      db.exec(readFileSync(resolve(process.cwd(), "server/migrations", file), "utf8"));
      db.prepare("INSERT INTO schema_migrations(version, applied_at) VALUES(?, ?)")
        .run(Number(file.slice(0, 3)), "2024-01-01T00:00:00.000Z");
    }

    // The legacy v5 database has cancelled_at but predates base_quantity.
    db.exec("ALTER TABLE pantry_movements DROP COLUMN base_quantity");
    db.prepare("INSERT INTO households(id,name,created_at) VALUES('h','Casa','2024-01-01')").run();
    db.prepare("INSERT INTO members(id,household_id,name,created_at) VALUES('m','h','Ana','2024-01-01')").run();
    db.prepare(
      "INSERT INTO catalog_entries(id,household_id,kind,name,created_at) VALUES('cat','h','category','Alimentos','2024-01-01'),('kg','h','unit','kg','2024-01-01'),('pack','h','unit','pacote','2024-01-01'),('pm','h','payment_method','Cartão','2024-01-01')",
    ).run();
    db.prepare("UPDATE catalog_entries SET payment_mode='direct' WHERE id='pm'").run();
    db.prepare(
      "INSERT INTO pantry_items(id,household_id,name,category_id,unit_id,tracked,essential,occasional_zero_alert,created_at,created_by_member_id) VALUES('rice','h','Arroz','cat','kg',1,1,0,'2024-01-01','m')",
    ).run();
    db.prepare("INSERT INTO pantry_conversions(household_id,item_id,unit_id,factor) VALUES('h','rice','pack',2000000)").run();
    db.prepare(
      "INSERT INTO pantry_shopping(id,household_id,item_id,quantity,remaining_quantity,unit_id,priority,status,created_at,created_by_member_id) VALUES('shopping','h','rice',2000000,1750000,'pack','normal','open','2024-01-01','m')",
    ).run();
    db.prepare(
      "INSERT INTO pantry_purchases(id,household_id,occurred_on,payment_method_id,idempotency_key,payload_hash,created_at,created_by_member_id) VALUES('purchase','h','2024-01-02','pm','purchase-key','payload','2024-01-02','m')",
    ).run();
    db.prepare(
      "INSERT INTO pantry_purchase_lines(id,household_id,purchase_id,item_id,quantity,unit_id,shopping_id) VALUES('line','h','purchase','rice',250000,'pack','shopping')",
    ).run();
    db.prepare(
      "INSERT INTO pantry_movements(id,household_id,item_id,kind,quantity,unit_id,occurred_on,member_id,created_at,created_by_member_id,purchase_id,cancelled_at) VALUES('base-movement','h','rice','in',1500000,'kg','2024-01-01','m','2024-01-01','m',NULL,NULL),('cancelled-movement','h','rice','consume',500000,'kg','2024-01-02','m','2024-01-02','m',NULL,'2024-01-03')",
    ).run();
    if (failure === "changed-conversion") {
      // The movement was made while this factor was 2; only the current factor (3) remains.
      db.prepare("UPDATE pantry_conversions SET factor=3000000 WHERE household_id='h' AND item_id='rice' AND unit_id='pack'").run();
      db.prepare(
        "INSERT INTO pantry_movements(id,household_id,item_id,kind,quantity,unit_id,occurred_on,member_id,created_at,created_by_member_id) VALUES('converted-movement','h','rice','in',250000,'pack','2024-01-02','m','2024-01-02','m')",
      ).run();
    }
  }).exclusive();
  if (failure === "orphan") {
    db.pragma("foreign_keys = OFF");
    db.prepare(
      "INSERT INTO pantry_movements(id,household_id,item_id,kind,quantity,unit_id,occurred_on,created_at,created_by_member_id) VALUES('orphan-movement','h','missing-item','in',1000000,'kg','2024-01-01','2024-01-01','m')",
    ).run();
    db.pragma("foreign_keys = ON");
  }
  db.close();
  return filename;
}

function createDatabaseThroughVersionEleven(filename: string): void {
  const db = new Database(filename);
  db.pragma("foreign_keys = ON");
  db.pragma("journal_mode = WAL");
  db.exec(
    "CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)",
  );
  const files = readdirSync(resolve(process.cwd(), "server/migrations"))
    .filter((name) => /^\d+_.*\.sql$/.test(name) && Number(name.slice(0, 3)) <= 11)
    .sort((left, right) => Number(left.slice(0, 3)) - Number(right.slice(0, 3)));
  for (const file of files) {
    const version = Number(file.slice(0, 3));
    if (version === 11) db.pragma("foreign_keys = OFF");
    try {
      db.transaction(() => {
        db.exec(readFileSync(resolve(process.cwd(), "server/migrations", file), "utf8"));
        db.prepare("INSERT INTO schema_migrations(version,applied_at) VALUES(?,?)")
          .run(version, "2024-01-01T00:00:00.000Z");
      }).exclusive();
    } finally {
      if (version === 11) db.pragma("foreign_keys = ON");
    }
  }
  expect(db.pragma("foreign_key_check")).toEqual([]);
  db.close();
}

async function runSimultaneousInitializers(filename: string): Promise<void> {
  const script = [
    'import { openDatabase } from "./server/core/db.ts";',
    'const db = openDatabase(process.argv[1]);',
    'db.close();',
  ].join("\n");
  const children = Array.from({ length: 4 }, () =>
    spawn(
      process.execPath,
      ["--import", "tsx", "--input-type=module", "-e", script, filename],
      { cwd: process.cwd(), stdio: ["ignore", "ignore", "pipe"] },
    ),
  );
  const stderr = new Map((children).map((child) => [child, ""]));
  for (const child of children)
    child.stderr.on("data", (chunk: Buffer) => {
      stderr.set(child, (stderr.get(child) ?? "") + chunk.toString());
    });

  const exits = children.map(
    (child) =>
      new Promise<void>((resolveExit, rejectExit) => {
        child.once("error", rejectExit);
        child.once("exit", (code) =>
          code === 0
            ? resolveExit()
            : rejectExit(new Error(stderr.get(child) || `Initializer exited with ${code}`)),
        );
      }),
  );
  await Promise.all(exits);
}

describe("pantry completion migration", () => {
  it("keeps canonical schema 002 behavior and infers only exact purchase snapshots", () => {
    const db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    const migrate = (version: number) => {
      const file = readdirSync(resolve(process.cwd(), "server/migrations"))
        .find((name) => name.startsWith(`${String(version).padStart(3, "0")}_`));
      expect(file).toBeDefined();
      if (file) db.exec(readFileSync(resolve(process.cwd(), "server/migrations", file), "utf8"));
    };
    migrate(1);
    migrate(2);
    db.prepare("INSERT INTO households(id,name,created_at) VALUES('h','Casa','2024-01-01')").run();
    db.prepare("INSERT INTO members(id,household_id,name,created_at) VALUES('m','h','Ana','2024-01-01')").run();
    db.prepare("INSERT INTO catalog_entries(id,household_id,kind,name,created_at) VALUES('cat','h','category','Alimentos','2024-01-01'),('unit','h','unit','unidade','2024-01-01'),('pack','h','unit','pacote','2024-01-01'),('pm','h','payment_method','Cartão','2024-01-01')").run();
    db.prepare("UPDATE catalog_entries SET payment_mode='invoice' WHERE id='pm'").run();
    db.prepare("INSERT INTO pantry_items VALUES('item','h','Arroz','cat','unit',NULL,NULL,1,1,0,NULL,NULL,NULL,'2024-01-01','m')").run();
    db.prepare("INSERT INTO pantry_conversions VALUES('h','item','pack',6000000)").run();
    db.prepare("INSERT INTO pantry_shopping VALUES('s','h','item',NULL,NULL,3000000,1500000,'unit','normal',NULL,NULL,'open','2024-01-01','m')").run();
    db.prepare("INSERT INTO pantry_purchases(id,household_id,occurred_on,payment_method_id,idempotency_key,payload_hash,created_at,created_by_member_id) VALUES('p','h','2024-01-02','pm','key','hash','2024-01-02','m')").run();
    db.prepare("INSERT INTO pantry_purchase_lines(id,household_id,purchase_id,item_id,quantity,unit_id,shopping_id) VALUES('l','h','p','item',250000,'pack','s')").run();
    db.prepare("INSERT INTO pantry_movements(id,household_id,item_id,kind,quantity,base_quantity,unit_id,occurred_on,member_id,created_at,created_by_member_id,purchase_id) VALUES('mv','h','item','in',250000,1500000,'pack','2024-01-02','m','2024-01-02','m','p')").run();
    migrate(3);
    migrate(4);
    migrate(5);
    migrate(6);
    expect(db.prepare("SELECT quantity,unit_id,shopping_id,base_quantity,base_unit_id,shopping_deducted_quantity FROM pantry_purchase_lines WHERE id='l'").get()).toEqual({ quantity: 250000, unit_id: "pack", shopping_id: "s", base_quantity: 1500000, base_unit_id: "unit", shopping_deducted_quantity: 1500000 });
    expect(db.prepare("SELECT payment_mode FROM pantry_purchases WHERE id='p'").get()).toEqual({ payment_mode: "invoice" });
    expect(db.prepare("SELECT COUNT(*) count FROM pantry_movements WHERE id='mv' AND cancelled_at IS NULL").get()).toEqual({ count: 1 });
    db.close();
  });

  it("migrates a nonempty v5 legacy file through the current schema, preserving stock, movement rows, and foreign keys", async () => {
    const db = openDatabase(createLegacyV5Fixture());
    const versions = db.prepare("SELECT version FROM schema_migrations ORDER BY version").all();
    expect(versions).toEqual(Array.from({ length: migrationCount() }, (_, index) => ({ version: index + 1 })));
    expect(db.prepare("SELECT id,base_quantity FROM pantry_movements ORDER BY id").all()).toEqual([
      { id: "base-movement", base_quantity: 1500000 },
      { id: "cancelled-movement", base_quantity: 500000 },
    ]);
    expect(db.prepare("SELECT id,kind,quantity,unit_id,cancelled_at FROM pantry_movements ORDER BY id").all()).toEqual([
      { id: "base-movement", kind: "in", quantity: 1500000, unit_id: "kg", cancelled_at: null },
      { id: "cancelled-movement", kind: "consume", quantity: 500000, unit_id: "kg", cancelled_at: "2024-01-03" },
    ]);
    const movementColumns = db.prepare("PRAGMA table_info(pantry_movements)").all() as Array<{
      name: string;
      notnull: number;
      dflt_value: string | null;
    }>;
    expect(movementColumns.find((column) => column.name === "base_quantity")).toEqual({
      cid: 5,
      name: "base_quantity",
      type: "INTEGER",
      notnull: 1,
      dflt_value: null,
      pk: 0,
    });
    expect(db.prepare("PRAGMA index_list(pantry_movements)").all()).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: "pantry_movements_item" })]),
    );
    expect(db.prepare("PRAGMA foreign_key_list(pantry_movements)").all()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ table: "households", from: "household_id", to: "id" }),
        expect.objectContaining({ table: "pantry_items", from: "item_id", to: "id" }),
      ]),
    );
    expect(db.prepare("SELECT base_quantity,base_unit_id,shopping_deducted_quantity FROM pantry_purchase_lines WHERE id='line'").get()).toEqual({
      base_quantity: null,
      base_unit_id: null,
      shopping_deducted_quantity: 250000,
    });
    expect(db.pragma("foreign_key_check")).toEqual([]);
    expect(db.prepare("SELECT id,category_id,unit_id,tracked FROM pantry_items WHERE id='rice'").get()).toEqual({
      id: "rice",
      category_id: "cat",
      unit_id: "kg",
      tracked: 1,
    });
    const itemColumns = db.prepare("PRAGMA table_info(pantry_items)").all() as Array<{ name: string; notnull: number }>;
    expect(itemColumns.find((column) => column.name === "category_id")?.notnull).toBe(0);
    expect(itemColumns.find((column) => column.name === "unit_id")?.notnull).toBe(0);
    expect(db.prepare("PRAGMA index_list(pantry_items)").all()).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: "pantry_items_household" })]),
    );

    const app = Fastify({ logger: false });
    try {
      registerPantryRoutes(app, {
        db,
        requireActor: () => ({ householdId: "h", memberId: "m", timezone: "America/Sao_Paulo" }),
      });
      const response = await app.inject({ method: "GET", url: "/api/pantry" });
      expect(response.statusCode).toBe(200);
      expect(response.json().items).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: "rice", balance: "1.5", unitId: "kg" }),
      ]));
    } finally {
      await app.close();
      db.close();
    }
  });

  it("migrates a fresh canonical database through the current schema with nullable catalog references", () => {
    const db = openDatabase(":memory:");
    expect(db.prepare("SELECT version FROM schema_migrations ORDER BY version").all()).toEqual(
      Array.from({ length: migrationCount() }, (_, index) => ({ version: index + 1 })),
    );
    expect((db.prepare("PRAGMA table_info(pantry_movements)").all() as Array<{ name: string; notnull: number }>).filter((column) => column.name === "base_quantity")).toEqual([
      expect.objectContaining({ name: "base_quantity", notnull: 1 }),
    ]);
    expect(db.pragma("foreign_key_check")).toEqual([]);
    db.close();
  });

  it("serializes concurrent database startup while the mobile migration is pending", async () => {
    const directory = mkdtempSync(join(tmpdir(), "ourhome-concurrent-migrations-"));
    temporaryDirectories.push(directory);
    const filename = join(directory, "pending-mobile-migration.sqlite");
    createDatabaseThroughVersionEleven(filename);

    await runSimultaneousInitializers(filename);

    const db = new Database(filename);
    expect(db.prepare("SELECT version FROM schema_migrations ORDER BY version").all()).toEqual(
      Array.from({ length: migrationCount() }, (_, index) => ({ version: index + 1 })),
    );
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='mobile_devices'").get()).toEqual({ name: "mobile_devices" });
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='mobile_devices_active'").get()).toEqual({ name: "mobile_devices_active" });
    expect(db.pragma("foreign_key_check")).toEqual([]);
    db.close();
  }, 30_000);

  it.each([
    ["a converted movement whose historical factor was replaced", "changed-conversion", /Migração 006.*converted-movement.*fator histórico da conversão não está registrado/],
    ["an orphan movement", "orphan", /Migração 006.*orphan-movement.*item ou vínculo household\/item não existe/],
  ] as const)("rolls back the legacy column and migration version for %s", (_description, failure, error) => {
    const filename = createLegacyV5Fixture(failure);
    expect(() => openDatabase(filename)).toThrow(error);
    const db = new Database(filename);
    expect(db.prepare("SELECT version FROM schema_migrations ORDER BY version").all()).toEqual(
      Array.from({ length: 5 }, (_, index) => ({ version: index + 1 })),
    );
    expect(
      db.prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND (name='pantry_movements_rebuilt' OR name LIKE 'pantry_movements_backup%')",
      ).all(),
    ).toEqual([]);
    expect((db.prepare("PRAGMA table_info(pantry_movements)").all() as Array<{ name: string }>).some((column) => column.name === "base_quantity")).toBe(false);
    db.close();
  });
});
