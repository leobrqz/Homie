import Database from "better-sqlite3";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Resolve migrations beside this module so installed builds do not depend on cwd. */
export const migrationsDirectory = fileURLToPath(new URL("../migrations/", import.meta.url));

interface LegacyMovementQuantity {
  id: string;
  household_id: string;
  item_id: string;
  kind: string;
  quantityText: string;
  unit_id: string;
  occurred_on: string;
  member_id: string | null;
  notes: string | null;
  created_at: string;
  created_by_member_id: string;
  purchase_id: string | null;
  cancelled_at: string | null;
  base_unit_id: string | null;
}

function hasColumn(db: Database.Database, table: string, column: string): boolean {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).some(
    (entry) => entry.name === column,
  );
}

function prepareLegacyMovementQuantities(db: Database.Database): void {
  if (hasColumn(db, "pantry_movements", "base_quantity")) return;

  const expectedLegacyColumns = [
    "id",
    "household_id",
    "item_id",
    "kind",
    "quantity",
    "unit_id",
    "occurred_on",
    "member_id",
    "notes",
    "created_at",
    "created_by_member_id",
    "purchase_id",
    "cancelled_at",
  ];
  const actualLegacyColumns = (
    db.prepare("PRAGMA table_info(pantry_movements)").all() as Array<{
      name: string;
    }>
  ).map((column) => column.name);
  if (
    actualLegacyColumns.length !== expectedLegacyColumns.length ||
    actualLegacyColumns.some(
      (column, index) => column !== expectedLegacyColumns[index],
    )
  ) {
    throw new Error(
      "Migração 006 encontrou um esquema legado inesperado em pantry_movements; nenhuma alteração foi aplicada",
    );
  }
  const customIndexes = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='pantry_movements' AND name NOT LIKE 'sqlite_autoindex_%'",
    )
    .all() as Array<{ name: string }>;
  const customTriggers = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='trigger' AND tbl_name='pantry_movements'",
    )
    .all() as Array<{ name: string }>;
  if (
    customIndexes.some((index) => index.name !== "pantry_movements_item") ||
    customTriggers.length > 0
  ) {
    throw new Error(
      "Migração 006 encontrou índices ou triggers legados não reconhecidos em pantry_movements; nenhuma alteração foi aplicada",
    );
  }
  const movements = db
    .prepare(
      `SELECT m.id,m.household_id,m.item_id,m.kind,CAST(m.quantity AS TEXT) quantityText,m.unit_id,m.occurred_on,m.member_id,m.notes,m.created_at,m.created_by_member_id,m.purchase_id,m.cancelled_at,i.unit_id base_unit_id
       FROM pantry_movements m
       LEFT JOIN pantry_items i ON i.id=m.item_id AND i.household_id=m.household_id
       ORDER BY m.id`,
    )
    .all() as LegacyMovementQuantity[];
  const movementCount = (
    db.prepare("SELECT COUNT(*) count FROM pantry_movements").get() as {
      count: number;
    }
  ).count;
  if (movements.length !== movementCount) {
    throw new Error(
      "Migração 006 não conseguiu reconstruir as quantidades: a leitura dos movimentos está incompleta",
    );
  }
  db.exec(
    `CREATE TABLE pantry_movements_rebuilt(
      id TEXT PRIMARY KEY,
      household_id TEXT NOT NULL REFERENCES households(id),
      item_id TEXT NOT NULL REFERENCES pantry_items(id),
      kind TEXT NOT NULL CHECK(kind IN ('in','consume','loss','adjustment')),
      quantity INTEGER NOT NULL,
      base_quantity INTEGER NOT NULL,
      unit_id TEXT NOT NULL,
      occurred_on TEXT NOT NULL,
      member_id TEXT,
      notes TEXT,
      created_at TEXT NOT NULL,
      created_by_member_id TEXT NOT NULL,
      purchase_id TEXT,
      cancelled_at TEXT,
      CHECK(kind='adjustment' OR quantity>0)
    )`,
  );
  const insert = db.prepare(
    `INSERT INTO pantry_movements_rebuilt(
      id,household_id,item_id,kind,quantity,base_quantity,unit_id,occurred_on,
      member_id,notes,created_at,created_by_member_id,purchase_id,cancelled_at
    ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  );

  for (const movement of movements) {
    let baseQuantity: bigint;
    try {
      if (movement.base_unit_id == null) {
        throw new Error("item ou vínculo household/item não existe");
      }
      const quantity = BigInt(movement.quantityText);
      if (movement.unit_id !== movement.base_unit_id) {
        throw new Error(
          "o fator histórico da conversão não está registrado; quantidade ambígua",
        );
      }
      baseQuantity = quantity;
    } catch (error) {
      throw new Error(
        `Migração 006 não conseguiu reconstruir a quantidade base do movimento ${movement.id}: ${error instanceof Error ? error.message : "quantidade inválida"}`,
        { cause: error },
      );
    }

    const numericQuantity = Number(baseQuantity);
    const originalQuantity = Number(movement.quantityText);
    if (
      !Number.isSafeInteger(numericQuantity) ||
      !Number.isSafeInteger(originalQuantity)
    ) {
      throw new Error(
        `Migração 006 não conseguiu reconstruir a quantidade base do movimento ${movement.id}: valor fora do intervalo numérico seguro`,
      );
    }
    const result = insert.run(
      movement.id,
      movement.household_id,
      movement.item_id,
      movement.kind,
      originalQuantity,
      numericQuantity,
      movement.unit_id,
      movement.occurred_on,
      movement.member_id,
      movement.notes,
      movement.created_at,
      movement.created_by_member_id,
      movement.purchase_id,
      movement.cancelled_at,
    );
    if (result.changes !== 1) {
      throw new Error(
        `Migração 006 não conseguiu copiar o movimento ${movement.id} para o esquema canônico`,
      );
    }
  }

  const rebuiltCount = (
    db
      .prepare("SELECT COUNT(*) count FROM pantry_movements_rebuilt")
      .get() as { count: number }
  ).count;
  if (rebuiltCount !== movementCount) {
    throw new Error(
      "Migração 006 não copiou todos os movimentos para o esquema canônico",
    );
  }
  db.exec(
    "DROP TABLE pantry_movements; ALTER TABLE pantry_movements_rebuilt RENAME TO pantry_movements; CREATE INDEX pantry_movements_item ON pantry_movements(household_id,item_id,cancelled_at)",
  );
}

export function openDatabase(filename: string): Database.Database {
  const db = new Database(filename);
  db.pragma("foreign_keys = ON");
  try {
    db.pragma("journal_mode = WAL");
  } catch {
    /* WAL is unavailable for some in-memory/read-only SQLite targets. */
  }
  db.exec(
    "CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)",
  );
  try {
    const applied = new Set(
      (
        db.prepare("SELECT version FROM schema_migrations").all() as {
          version: number;
        }[]
      ).map((x) => x.version),
    );
    for (const file of readdirSync(migrationsDirectory)
      .filter((x) => /^\d+_.*\.sql$/.test(x))
      .sort((a, b) => Number(a.split("_")[0]) - Number(b.split("_")[0]))) {
      const version = Number(file.split("_")[0]);
      if (applied.has(version)) continue;
      const sql = readFileSync(resolve(migrationsDirectory, file), "utf8");
      const rebuildsReferencedTable = version === 11;
      if (rebuildsReferencedTable) db.pragma("foreign_keys = OFF");
      try {
        db.transaction(() => {
          const alreadyApplied = db
            .prepare("SELECT 1 FROM schema_migrations WHERE version=?")
            .get(version);
          if (alreadyApplied) return;
          if (version === 6) prepareLegacyMovementQuantities(db);
          db.exec(sql);
          if (rebuildsReferencedTable) {
            const violations = db.pragma("foreign_key_check");
            if (!Array.isArray(violations) || violations.length > 0) {
              throw new Error(
                "Migração 011 encontrou referências inválidas após reconstruir pantry_items",
              );
            }
          }
          db.prepare(
            "INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)",
          ).run(version, new Date().toISOString());
        }).exclusive();
      } finally {
        if (rebuildsReferencedTable) db.pragma("foreign_keys = ON");
      }
    }
  } catch (error) {
    db.close();
    throw error;
  }
  return db;
}
