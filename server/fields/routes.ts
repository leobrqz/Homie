import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { fieldDefinitionInput, fieldOptionInput, fieldPatchInput, fieldScopeSchema, fieldValueSchema, validateFieldValue, type FieldKind, type FieldScope } from "../../shared/fields.js";
import { writeAudit } from "../core/audit.js";
import type { RouteContext } from "../core/context.js";
import { ApiError } from "../core/errors.js";
import type { LocalActorContext } from "../../shared/core.js";

const fail = (status: number, code: string, message: string): never => { throw new ApiError(status, code, message); };
const now = () => new Date().toISOString();
const scopes: Record<FieldScope, string> = { item: "pantry_items", purchase: "pantry_purchases", task: "tasks", charge: "finance_charges" };
function parsed<T>(schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } }, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) return fail(400, "validation_error", "Confira os campos informados.");
  return result.data;
}
function actorFor(context: RouteContext, request: FastifyRequest): LocalActorContext {
  return context.requireActor(request);
}
function belongsToRecord(context: RouteContext, householdId: string, scope: FieldScope, recordId: string): boolean {
  const table = scopes[scope];
  return Boolean(context.db.prepare(`SELECT 1 FROM ${table} WHERE id=? AND household_id=?`).get(recordId, householdId));
}
function listFields(context: RouteContext, householdId: string, scope: FieldScope) {
  const fields = context.db.prepare("SELECT id,scope,label,kind,archived_at archivedAt FROM custom_fields WHERE household_id=? AND scope=? ORDER BY archived_at IS NOT NULL,label COLLATE NOCASE").all(householdId, scope) as Array<{ id:string; scope:FieldScope; label:string; kind:FieldKind; archivedAt:string|null }>;
  const options = context.db.prepare("SELECT id,field_id fieldId,label,archived_at archivedAt FROM custom_field_options WHERE household_id=? ORDER BY archived_at IS NOT NULL,label COLLATE NOCASE").all(householdId) as Array<{id:string;fieldId:string;label:string;archivedAt:string|null}>;
  return fields.map(field => ({ ...field, options: options.filter(option => option.fieldId === field.id).map(({ id,label,archivedAt }) => ({ id,label,archivedAt })) }));
}

export function registerFieldRoutes(app: FastifyInstance, context: RouteContext): void {
  app.get("/api/fields", async request => {
    const actor = context.requireActor(request);
    const scope = parsed(fieldScopeSchema, (request.query as { scope?: unknown }).scope);
    return listFields(context, actor.householdId, scope);
  });
  app.get("/api/fields/values/:scope/:recordId", async request => {
    const actor = context.requireActor(request);
    const params = request.params as { scope: unknown; recordId: string };
    const scope = parsed(fieldScopeSchema, params.scope);
    if (!belongsToRecord(context, actor.householdId, scope, params.recordId)) fail(404, "not_found", "Registro não encontrado.");
    const rows = context.db.prepare("SELECT field_id fieldId,value_json valueJson FROM custom_field_values WHERE household_id=? AND scope=? AND record_id=?").all(actor.householdId, scope, params.recordId) as Array<{fieldId:string;valueJson:string}>;
    return Object.fromEntries(rows.map(row => [row.fieldId, JSON.parse(row.valueJson) as unknown]));
  });
  app.patch("/api/fields/values/:scope/:recordId", async request => {
    const actor = context.requireActor(request);
    const params = request.params as { scope: unknown; recordId: string };
    const scope = parsed(fieldScopeSchema, params.scope);
    if (!belongsToRecord(context, actor.householdId, scope, params.recordId)) fail(404, "not_found", "Registro não encontrado.");
    const body = request.body as { values?: unknown };
    if (!body || !body.values || typeof body.values !== "object" || Array.isArray(body.values)) fail(400, "validation_error", "Informe os valores dos campos.");
    const input = body.values as Record<string, unknown>;
    const update = context.db.transaction(() => {
      const changes: Array<{fieldId:string;before:unknown;after:unknown}> = [];
      for (const [fieldId, value] of Object.entries(input)) {
        parsed(fieldValueSchema, value);
        const field = context.db.prepare("SELECT id,kind FROM custom_fields WHERE id=? AND household_id=? AND scope=? AND archived_at IS NULL").get(fieldId, actor.householdId, scope) as {id:string;kind:FieldKind}|undefined;
        if (!field) return fail(400, "field_invalid", "Um dos campos não está disponível para este registro.");
        const activeOptions = new Set((context.db.prepare("SELECT id FROM custom_field_options WHERE field_id=? AND household_id=? AND archived_at IS NULL").all(fieldId, actor.householdId) as Array<{id:string}>).map(row => row.id));
        if (!validateFieldValue(field.kind, value, activeOptions)) fail(400, "field_value_invalid", `O valor informado não corresponde ao campo ${fieldId}.`);
        const old = context.db.prepare("SELECT value_json valueJson FROM custom_field_values WHERE household_id=? AND field_id=? AND scope=? AND record_id=?").get(actor.householdId, fieldId, scope, params.recordId) as {valueJson:string}|undefined;
        const before = old ? JSON.parse(old.valueJson) as unknown : null;
        context.db.prepare(`INSERT INTO custom_field_values(household_id,field_id,scope,record_id,value_json,updated_at,updated_by_member_id)
          VALUES(?,?,?,?,?,?,?) ON CONFLICT(household_id,field_id,scope,record_id) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at,updated_by_member_id=excluded.updated_by_member_id`)
          .run(actor.householdId, fieldId, scope, params.recordId, JSON.stringify(value), now(), actor.memberId);
        changes.push({ fieldId, before, after: value });
      }
      if (changes.length) writeAudit(context.db, { householdId: actor.householdId, targetKind: `${scope}_custom_fields`, targetId: params.recordId, action: "values_updated", memberId: actor.memberId, details: { changes } });
      return Object.fromEntries(changes.map(change => [change.fieldId, change.after]));
    });
    update();
    return { ok: true };
  });
  app.post("/api/fields", async request => {
    const actor = actorFor(context, request);
    const input = parsed(fieldDefinitionInput, request.body);
    const id = randomUUID();
    try {
      context.db.prepare("INSERT INTO custom_fields(id,household_id,scope,label,kind,created_at,created_by_member_id) VALUES(?,?,?,?,?,?,?)").run(id, actor.householdId, input.scope, input.label, input.kind, now(), actor.memberId);
    } catch (error) { if (String(error).includes("UNIQUE")) fail(409,"field_label_taken","Já existe um campo com esse nome neste cadastro."); throw error; }
    writeAudit(context.db,{householdId:actor.householdId,targetKind:"custom_field",targetId:id,action:"created",memberId:actor.memberId,details:input});
    return listFields(context,actor.householdId,input.scope).find(field=>field.id===id);
  });
  app.patch("/api/fields/:id", async request => {
    const actor = actorFor(context, request);
    const input = parsed(fieldPatchInput, request.body);
    const id = (request.params as {id:string}).id;
    const current = context.db.prepare("SELECT scope,label,archived_at archivedAt FROM custom_fields WHERE id=? AND household_id=?").get(id,actor.householdId) as {scope:FieldScope;label:string;archivedAt:string|null}|undefined;
    if (!current) return fail(404,"not_found","Campo não encontrado.");
    const label = input.label ?? current.label;
    const archivedAt = input.archived === undefined ? current.archivedAt : input.archived ? current.archivedAt ?? now() : null;
    try { context.db.prepare("UPDATE custom_fields SET label=?,archived_at=? WHERE id=? AND household_id=?").run(label,archivedAt,id,actor.householdId); }
    catch (error) { if (String(error).includes("UNIQUE")) fail(409,"field_label_taken","Já existe um campo com esse nome neste cadastro."); throw error; }
    writeAudit(context.db,{householdId:actor.householdId,targetKind:"custom_field",targetId:id,action:input.archived===undefined?"renamed":input.archived?"archived":"restored",memberId:actor.memberId,details:{before:current,after:{label,archivedAt}}});
    return listFields(context,actor.householdId,current.scope).find(field=>field.id===id);
  });
  app.post("/api/fields/:id/options", async request => {
    const actor = actorFor(context, request);
    const input = parsed(fieldOptionInput, request.body);
    const fieldId = (request.params as {id:string}).id;
    const field = context.db.prepare("SELECT scope,kind,archived_at archivedAt FROM custom_fields WHERE id=? AND household_id=?").get(fieldId,actor.householdId) as {scope:FieldScope;kind:FieldKind;archivedAt:string|null}|undefined;
    if (!field) return fail(404,"not_found","Campo não encontrado.");
    if (field.kind!=="select" || field.archivedAt) fail(409,"field_not_editable","Reative um campo de seleção para editar suas opções.");
    const id = randomUUID();
    try { context.db.prepare("INSERT INTO custom_field_options(id,household_id,field_id,label,created_at) VALUES(?,?,?,?,?)").run(id,actor.householdId,fieldId,input.label,now()); }
    catch(error) { if(String(error).includes("UNIQUE")) fail(409,"field_option_taken","Essa opção já existe nesse campo."); throw error; }
    writeAudit(context.db,{householdId:actor.householdId,targetKind:"custom_field_option",targetId:id,action:"created",memberId:actor.memberId,details:{fieldId,...input}});
    return listFields(context,actor.householdId,field.scope).find(item=>item.id===fieldId)?.options.find(option=>option.id===id);
  });
  app.patch("/api/fields/:id/options/:optionId", async request => {
    const actor = actorFor(context, request);
    const input = parsed(fieldPatchInput, request.body);
    const params = request.params as {id:string;optionId:string};
    const current = context.db.prepare("SELECT o.label,o.archived_at archivedAt,f.scope,f.kind,f.archived_at fieldArchivedAt FROM custom_field_options o JOIN custom_fields f ON f.id=o.field_id AND f.household_id=o.household_id WHERE o.id=? AND o.field_id=? AND o.household_id=?").get(params.optionId,params.id,actor.householdId) as {label:string;archivedAt:string|null;scope:FieldScope;kind:FieldKind;fieldArchivedAt:string|null}|undefined;
    if (!current) return fail(404,"not_found","Opção não encontrada.");
    if (current.kind!=="select" || current.fieldArchivedAt) fail(409,"field_not_editable","Reative o campo para editar suas opções.");
    const label=input.label??current.label, archivedAt=input.archived===undefined?current.archivedAt:input.archived?current.archivedAt??now():null;
    try { context.db.prepare("UPDATE custom_field_options SET label=?,archived_at=? WHERE id=? AND field_id=? AND household_id=?").run(label,archivedAt,params.optionId,params.id,actor.householdId); }
    catch(error) { if(String(error).includes("UNIQUE")) fail(409,"field_option_taken","Essa opção já existe nesse campo."); throw error; }
    writeAudit(context.db,{householdId:actor.householdId,targetKind:"custom_field_option",targetId:params.optionId,action:input.archived===undefined?"renamed":input.archived?"archived":"restored",memberId:actor.memberId,details:{before:current,after:{label,archivedAt}}});
    return listFields(context,actor.householdId,current.scope).find(item=>item.id===params.id)?.options.find(option=>option.id===params.optionId);
  });
}
