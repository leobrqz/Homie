-- Fill only catalog types that are completely empty for each existing household.
-- This migration runs once; archived entries count as existing and are preserved.
WITH defaults(kind,name,payment_mode) AS (
  VALUES
    ('category','Alimentação',NULL),('category','Higiene',NULL),('category','Limpeza',NULL),
    ('tag','Essencial',NULL),('tag','Recorrente',NULL),('tag','Ocasional',NULL),
    ('unit','unidade',NULL),('unit','kg',NULL),('unit','g',NULL),('unit','litro',NULL),('unit','ml',NULL),('unit','caixa',NULL),
    ('location','Despensa',NULL),('location','Geladeira',NULL),('location','Freezer',NULL),
    ('payment_method','Crédito','invoice'),('payment_method','Débito','direct'),('payment_method','Dinheiro','direct')
)
INSERT INTO catalog_entries(id,household_id,kind,name,payment_mode,created_at)
SELECT lower(hex(randomblob(16))), h.id, d.kind, d.name, d.payment_mode, strftime('%Y-%m-%dT%H:%M:%fZ','now')
FROM households h CROSS JOIN defaults d
WHERE NOT EXISTS (
  SELECT 1 FROM catalog_entries c WHERE c.household_id=h.id AND c.kind=d.kind
);
