import Database from "better-sqlite3";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase } from "./db.js";
import { seedHouseholdCatalog } from "./catalog-seed.js";

describe("initial catalog seeding", () => {
  let temporary = "";
  afterEach(() => { if (temporary) rmSync(temporary, { recursive: true, force: true }); });

  it("fills only empty catalog types for existing homes and keeps archived/custom entries", () => {
    temporary = mkdtempSync(join(tmpdir(), "ourhome-catalog-migration-"));
    const filename = join(temporary, "old.sqlite");
    const db = new Database(filename);
    db.pragma("foreign_keys = ON");
    db.exec("CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)");
    for (const file of readdirSync(resolve(process.cwd(), "server/migrations")).filter((name) => Number(name.slice(0, 3)) < 15).sort()) {
      db.exec(readFileSync(resolve(process.cwd(), "server/migrations", file), "utf8"));
      db.prepare("INSERT INTO schema_migrations(version,applied_at) VALUES(?,?)").run(Number(file.slice(0, 3)), "2026-01-01");
    }
    db.prepare("INSERT INTO households(id,name,timezone,created_at) VALUES('existing','Existing','America/Sao_Paulo','2026-01-01')").run();
    db.prepare("INSERT INTO households(id,name,timezone,created_at) VALUES('empty','Empty','America/Sao_Paulo','2026-01-01')").run();
    db.prepare("INSERT INTO catalog_entries(id,household_id,kind,name,archived_at,created_at) VALUES('custom','existing','category','Custom','2026-01-02','2026-01-01'),('archived','existing','unit','obsolete','2026-01-02','2026-01-01')").run();
    db.close();

    const migrated = openDatabase(filename);
    const existing = migrated.prepare("SELECT kind,name,archived_at FROM catalog_entries WHERE household_id='existing' ORDER BY kind,name").all();
    expect(existing).toEqual(expect.arrayContaining([
      { kind: "category", name: "Custom", archived_at: "2026-01-02" },
      { kind: "unit", name: "obsolete", archived_at: "2026-01-02" },
    ]));
    expect(existing).toHaveLength(11);
    expect(migrated.prepare("SELECT COUNT(*) count FROM catalog_entries WHERE household_id='empty'").get()).toEqual({ count: 18 });
    const count = migrated.prepare("SELECT COUNT(*) count FROM catalog_entries WHERE household_id='empty'").get() as { count: number };
    expect(count.count).toBe(18);
    migrated.close();
    const reopened = openDatabase(filename);
    expect((reopened.prepare("SELECT COUNT(*) count FROM catalog_entries WHERE household_id='empty'").get() as { count: number }).count).toBe(18);
    reopened.close();
  });

  it("does not seed a type that has any existing entry, including archived entries", () => {
    const db = new Database(":memory:");
    db.exec("CREATE TABLE catalog_entries(id TEXT,household_id TEXT,kind TEXT,name TEXT,payment_mode TEXT,created_at TEXT,archived_at TEXT)");
    db.prepare("INSERT INTO catalog_entries(id,household_id,kind,name,archived_at) VALUES('archived','h','tag','Legacy', '2026-01-01')").run();
    seedHouseholdCatalog(db, "h");
    const tagCount = db.prepare("SELECT COUNT(*) count FROM catalog_entries WHERE kind='tag'").get() as { count: number };
    expect(tagCount.count).toBe(1);
    expect((db.prepare("SELECT COUNT(*) count FROM catalog_entries WHERE kind='unit'").get() as { count: number }).count).toBe(6);
    db.close();
  });
});
