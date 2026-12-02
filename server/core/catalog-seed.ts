import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";

type CatalogKind = "category" | "tag" | "unit" | "location" | "payment_method";
type SeedEntry = { kind: CatalogKind; name: string; paymentMode?: "direct" | "invoice" };

const defaults: Record<"pt-BR" | "en", SeedEntry[]> = {
  "pt-BR": [
    ...["Alimentação", "Higiene", "Limpeza"].map((name) => ({ kind: "category" as const, name })),
    ...["Essencial", "Recorrente", "Ocasional"].map((name) => ({ kind: "tag" as const, name })),
    ...["unidade", "kg", "g", "litro", "ml", "caixa"].map((name) => ({ kind: "unit" as const, name })),
    ...["Despensa", "Geladeira", "Freezer"].map((name) => ({ kind: "location" as const, name })),
    { kind: "payment_method", name: "Crédito", paymentMode: "invoice" },
    { kind: "payment_method", name: "Débito", paymentMode: "direct" },
    { kind: "payment_method", name: "Dinheiro", paymentMode: "direct" },
  ],
  en: [
    ...["Food", "Personal care", "Cleaning"].map((name) => ({ kind: "category" as const, name })),
    ...["Essential", "Recurring", "Occasional"].map((name) => ({ kind: "tag" as const, name })),
    ...["unit", "kg", "g", "liter", "ml", "box"].map((name) => ({ kind: "unit" as const, name })),
    ...["Pantry", "Refrigerator", "Freezer"].map((name) => ({ kind: "location" as const, name })),
    { kind: "payment_method", name: "Credit", paymentMode: "invoice" },
    { kind: "payment_method", name: "Debit", paymentMode: "direct" },
    { kind: "payment_method", name: "Cash", paymentMode: "direct" },
  ],
};

/** Seed only wholly empty types. Existing and archived entries are preserved; reruns never restore deleted defaults. */
export function seedHouseholdCatalog(db: Database.Database, householdId: string, locale: string = "pt-BR"): void {
  const entries = defaults[locale.toLowerCase().startsWith("en") ? "en" : "pt-BR"];
  const kinds = [...new Set(entries.map(({ kind }) => kind))];
  const hasAny = db.prepare("SELECT 1 FROM catalog_entries WHERE household_id=? AND kind=? LIMIT 1");
  const insert = db.prepare("INSERT INTO catalog_entries(id,household_id,kind,name,payment_mode,created_at) VALUES(?,?,?,?,?,?)");
  const createdAt = new Date().toISOString();
  for (const kind of kinds) {
    if (hasAny.get(householdId, kind)) continue;
    for (const entry of entries.filter((candidate) => candidate.kind === kind)) {
      insert.run(randomUUID(), householdId, entry.kind, entry.name, entry.paymentMode ?? null, createdAt);
    }
  }
}
