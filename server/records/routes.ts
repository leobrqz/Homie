import type { FastifyInstance } from "fastify";
import { recordGetParamsSchema, recordsSearchQuerySchema, type RecordKind } from "../../shared/records.js";
import type { RouteContext } from "../core/context.js";
import { ApiError } from "../core/errors.js";
import { itemDto } from "../pantry/dto.js";
import type { PantryItemRow } from "../pantry/db-types.js";

const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR");
type Source = { select: string; member: string; date: string; status: string; text: string };
const chargeStatus = "CASE WHEN c.waived_at IS NOT NULL THEN 'waived' WHEN EXISTS(SELECT 1 FROM finance_payments p WHERE p.household_id=c.household_id AND p.charge_id=c.id AND p.voided_at IS NULL AND p.amount_cents=0 AND c.billed_cents=0) OR (COALESCE((SELECT SUM(p.amount_cents) FROM finance_payments p WHERE p.household_id=c.household_id AND p.charge_id=c.id AND p.voided_at IS NULL),0)>0 AND c.billed_cents IS NOT NULL AND (SELECT SUM(p.amount_cents) FROM finance_payments p WHERE p.household_id=c.household_id AND p.charge_id=c.id AND p.voided_at IS NULL)>=c.billed_cents) THEN 'paid' WHEN COALESCE((SELECT SUM(p.amount_cents) FROM finance_payments p WHERE p.household_id=c.household_id AND p.charge_id=c.id AND p.voided_at IS NULL),0)>0 THEN 'partial' ELSE 'open' END";
const sources: Record<RecordKind, Source> = {
  item: { select: "i.id,i.name title,CASE WHEN i.archived_at IS NULL THEN 'active' ELSE 'archived' END status,substr(i.created_at,1,10) date,i.created_by_member_id memberId", member: "i.created_by_member_id", date: "substr(i.created_at,1,10)", status: "CASE WHEN i.archived_at IS NULL THEN 'active' ELSE 'archived' END", text: "i.name || ' ' || COALESCE(i.notes,'')" },
  shortage: { select: "s.id,COALESCE(NULLIF(i.name,''),s.description,'Falta') title,CASE WHEN s.resolved_at IS NULL THEN 'open' ELSE 'resolved' END status,s.occurred_on date,s.member_id memberId", member: "s.member_id", date: "s.occurred_on", status: "CASE WHEN s.resolved_at IS NULL THEN 'open' ELSE 'resolved' END", text: "COALESCE(i.name,'') || ' ' || COALESCE(s.description,'') || ' ' || COALESCE(s.notes,'')" },
  shopping: { select: "s.id,COALESCE(NULLIF(i.name,''),s.description,'Compra') title,s.status,substr(s.created_at,1,10) date,s.assigned_member_id memberId", member: "s.assigned_member_id", date: "substr(s.created_at,1,10)", status: "s.status", text: "COALESCE(i.name,'') || ' ' || COALESCE(s.description,'') || ' ' || COALESCE(s.notes,'')" },
  purchase: { select: "p.id,COALESCE(st.name,'Compra') title,CASE WHEN p.cancelled_at IS NULL THEN 'active' ELSE 'cancelled' END status,p.occurred_on date,p.buyer_member_id memberId", member: "p.buyer_member_id", date: "p.occurred_on", status: "CASE WHEN p.cancelled_at IS NULL THEN 'active' ELSE 'cancelled' END", text: "COALESCE(st.name,'') || ' ' || COALESCE(p.notes,'') || ' ' || COALESCE((SELECT group_concat(COALESCE(i.name,'') || ' ' || COALESCE(l.description,''),' ') FROM pantry_purchase_lines l LEFT JOIN pantry_items i ON i.id=l.item_id AND i.household_id=l.household_id WHERE l.purchase_id=p.id AND l.household_id=p.household_id),'')" },
  task: { select: "t.id,t.title,t.status,COALESCE(t.due_on,substr(t.created_at,1,10)) date,t.assigned_member_id memberId", member: "t.assigned_member_id", date: "COALESCE(t.due_on,substr(t.created_at,1,10))", status: "t.status", text: "t.title || ' ' || COALESCE(t.description,'')" },
  charge: { select: `c.id,c.title,${chargeStatus} status,c.due_on date,c.assigned_member_id memberId`, member: "c.assigned_member_id", date: "c.due_on", status: chargeStatus, text: "c.title" },
  payment: { select: "p.id,c.title title,CASE WHEN p.voided_at IS NULL THEN 'active' ELSE 'voided' END status,p.occurred_on date,p.payer_member_id memberId", member: "p.payer_member_id", date: "p.occurred_on", status: "CASE WHEN p.voided_at IS NULL THEN 'active' ELSE 'voided' END", text: "c.title || ' ' || CAST(p.amount_cents AS TEXT)" },
};
const fromClause: Record<RecordKind, string> = {
  item: "pantry_items i",
  shortage: "pantry_shortages s LEFT JOIN pantry_items i ON i.id=s.item_id AND i.household_id=s.household_id",
  shopping: "pantry_shopping s LEFT JOIN pantry_items i ON i.id=s.item_id AND i.household_id=s.household_id",
  purchase: "pantry_purchases p LEFT JOIN catalog_entries st ON st.id=p.store_id AND st.household_id=p.household_id",
  task: "tasks t",
  charge: "finance_charges c",
  payment: "finance_payments p JOIN finance_charges c ON c.id=p.charge_id AND c.household_id=p.household_id",
};
const alias: Record<RecordKind, string> = { item: "i", shortage: "s", shopping: "s", purchase: "p", task: "t", charge: "c", payment: "p" };

function searchSql(kind: RecordKind, householdId: string, filters: { memberId?: string; status?: string; from?: string; to?: string; tagId?: string; query?: string }) {
  const source = sources[kind];
  const conditions = [`${alias[kind]}.household_id=?`];
  const params: unknown[] = [householdId];
  if (filters.memberId) { conditions.push(`${source.member}=?`); params.push(filters.memberId); }
  if (filters.status) { conditions.push(`${source.status}=?`); params.push(filters.status); }
  if (filters.from) { conditions.push(`${source.date}>=?`); params.push(filters.from); }
  if (filters.to) { conditions.push(`${source.date}<=?`); params.push(filters.to); }
  if (filters.tagId && kind === "item") { conditions.push("EXISTS(SELECT 1 FROM pantry_item_tags it WHERE it.item_id=i.id AND it.tag_id=?)"); params.push(filters.tagId); }
  if (filters.query) { conditions.push("normalize_record_text(" + source.text + ") LIKE '%' || ? || '%' ESCAPE '!'"); params.push(normalize(filters.query).replaceAll("!", "!!").replaceAll("%", "!%").replaceAll("_", "!_")); }
  return { sql: `SELECT ${source.select},'${kind}' kind FROM ${fromClause[kind]} WHERE ${conditions.join(" AND ")}`, params };
}

export function registerRecordRoutes(app: FastifyInstance, context: RouteContext): void {
  context.db.function("normalize_record_text", { deterministic: true }, normalize);
  app.get("/api/records/search", async (request) => {
    const actor = context.requireActor(request);
    const parsed = recordsSearchQuerySchema.safeParse(request.query);
    if (!parsed.success) throw new ApiError(400, "invalid_record_search", "Confira os filtros da busca de registros.");
    const q = parsed.data;
    let tagId: string | undefined;
    let kinds: RecordKind[] = q.kind ? [q.kind] : Object.keys(sources) as RecordKind[];
    if (q.tag) {
      if (q.kind && q.kind !== "item") throw new ApiError(400, "invalid_record_filter", "Etiqueta só pode ser usada na busca de itens.");
      kinds = ["item"];
      const tag = context.db.prepare("SELECT id FROM catalog_entries WHERE household_id=? AND kind='tag' AND (id=? OR normalize_record_text(name)=normalize_record_text(?)) ORDER BY CASE WHEN id=? THEN 0 ELSE 1 END LIMIT 1").get(actor.householdId, q.tag, q.tag, q.tag) as { id: string } | undefined;
      if (!tag) return { records: [], total: 0, page: q.page, pageSize: q.pageSize };
      tagId = tag.id;
    }
    const filters = { memberId: q.memberId, status: q.status, from: q.from, to: q.to, tagId, query: q.query };
    const queries = kinds.map(kind => searchSql(kind, actor.householdId, filters));
    const unionSql = queries.map(value => value.sql).join(" UNION ALL ");
    const params = queries.flatMap(value => value.params);
    const count = context.db.prepare(`SELECT COUNT(*) total FROM (${unionSql})`).get(...params) as { total: number };
    const offset = (q.page - 1) * q.pageSize;
    const records = context.db.prepare(`SELECT id,kind,title,status,date,memberId FROM (${unionSql}) ORDER BY date DESC,id DESC LIMIT ? OFFSET ?`).all(...params, q.pageSize, offset);
    return { records, total: count.total, page: q.page, pageSize: q.pageSize };
  });

  app.get("/api/records/:kind/:id", async (request) => {
    const actor = context.requireActor(request);
    const parsed = recordGetParamsSchema.safeParse(request.params);
    if (!parsed.success) throw new ApiError(400, "invalid_record", "Tipo ou identificador de registro inválido.");
    const { kind, id } = parsed.data;
    const detailQueries: Record<RecordKind, string> = {
      item: "SELECT * FROM pantry_items WHERE household_id=? AND id=?",
      shortage: "SELECT * FROM pantry_shortages WHERE household_id=? AND id=?",
      shopping: "SELECT * FROM pantry_shopping WHERE household_id=? AND id=?",
      purchase: "SELECT * FROM pantry_purchases WHERE household_id=? AND id=?",
      task: "SELECT * FROM tasks WHERE household_id=? AND id=?",
      charge: "SELECT * FROM finance_charges WHERE household_id=? AND id=?",
      payment: "SELECT * FROM finance_payments WHERE household_id=? AND id=?",
    };
    const record = context.db.prepare(detailQueries[kind]).get(actor.householdId, id) as Record<string, unknown> | undefined;
    if (!record) throw new ApiError(404, "record_not_found", "Registro não encontrado.");
    if (kind === "item") {
      const item = itemDto(context, actor.householdId, record as unknown as PantryItemRow);
      const unit = item.unitId ? context.db.prepare("SELECT name FROM catalog_entries WHERE id=? AND household_id=? AND kind='unit'").get(item.unitId, actor.householdId) as { name: string } | undefined : undefined;
      return { record: { ...item, unitName: unit?.name ?? null } };
    }
    if (kind === "purchase") {
      const items = context.db.prepare("SELECT * FROM pantry_purchase_lines WHERE household_id=? AND purchase_id=? ORDER BY rowid").all(actor.householdId, id);
      return { record, items };
    }
    return { record };
  });
}
