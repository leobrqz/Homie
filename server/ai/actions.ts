import { z } from "zod";
import { catalogPatchSchema, catalogSchema, householdPatchSchema, memberCreateSchema, memberPatchSchema } from "../core/schemas.js";
import {
  movementCorrectionInput, movementInput,
  pantryItemInput, pantryItemPatchInput, pantryItemHistoryQuery,
  purchaseCancellationInput, purchaseCorrectionInput, purchaseInput,
  shoppingInput, shoppingPatchInput, shortageInput,
} from "../../shared/pantry.js";
import { activityInputSchema, routineInputSchema, taskInputSchema } from "../../shared/tasks.js";
import { chargeInput, chargePatchInput, chargeSeriesInput, invoiceLineInput, paymentInput, cashEntryInput } from "../../shared/finance.js";
import { fieldDefinitionInput, fieldPatchInput, fieldScopeSchema, fieldValueSchema } from "../../shared/fields.js";
import { historyQuerySchema, reportQuerySchema, viewInputSchema } from "../../shared/insights.js";
import { recordDetailResultSchema, recordGetParamsSchema, recordsSearchQuerySchema, recordsSearchResultSchema } from "../../shared/records.js";

export type ActionRequest = {
  method: "GET" | "POST" | "PATCH" | "DELETE";
  url: string;
  body?: unknown;
  headers?: Record<string, string>;
};

export type HomeAction = {
  name: string;
  group: string;
  description: string;
  writes: boolean;
  input: z.ZodType;
  outputSchema: unknown;
  annotations: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: boolean };
  request(value: Record<string, unknown>): ActionRequest[];
};

const id = z.string().trim().min(1).max(100);
const reason = z.string().trim().min(1).max(1000);
const empty = z.object({});
const withId = <T extends z.ZodType>(schema: T) => z.object({ id }).and(schema);
const jsonQuery = (value: Record<string, unknown>) => {
  const query = new URLSearchParams();
  for (const [key, item] of Object.entries(value)) {
    if (item === undefined || item === null || item === "") continue;
    if (Array.isArray(item)) for (const entry of item) query.append(key, String(entry));
    else if (typeof item === "object") query.set(key, JSON.stringify(item));
    else query.set(key, String(item));
  }
  const result = query.toString();
  return result ? `?${result}` : "";
};
const urlId = (value: Record<string, unknown>, key = "id") => encodeURIComponent(String(value[key]));
const omit = (value: Record<string, unknown>, ...keys: string[]) => Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)));
const genericOutputSchema = { type: "object", properties: { result: {} }, required: ["result"], additionalProperties: false };
const output = (schema?: z.ZodType) => schema ? { type: "object", properties: { result: z.toJSONSchema(schema, { target: "draft-7" }) }, required: ["result"], additionalProperties: false } : genericOutputSchema;
const action = (name: string, group: string, description: string, input: z.ZodType, request: HomeAction["request"], writes = true, resultSchema?: z.ZodType): HomeAction => ({ name, group, description, input, request, writes, outputSchema: output(resultSchema), annotations: { readOnlyHint: !writes, destructiveHint: false, idempotentHint: !writes, openWorldHint: false } });
const fixed = (name: string, group: string, description: string, method: ActionRequest["method"], url: string, input: z.ZodType = empty, body = true) => action(name, group, description, input, value => [{ method, url, ...(body ? { body: value } : {}) }], method !== "GET");
const query = (name: string, group: string, description: string, url: string, input: z.ZodType = empty, resultSchema?: z.ZodType) => action(name, group, description, input, value => [{ method: "GET", url: url + jsonQuery(value) }], false, resultSchema);
const byId = (name: string, group: string, description: string, method: ActionRequest["method"], base: string, input: z.ZodType, body: (value: Record<string, unknown>) => unknown = value => omit(value, "id")) => action(name, group, description, input, value => [{ method, url: `${base}/${urlId(value)}`, body: body(value) }], method !== "GET");

const movementCorrection = movementCorrectionInput;
const purchaseCorrection = purchaseCorrectionInput;
const itemHistoryInput = z.object({ itemId: id, ...pantryItemHistoryQuery.shape });
const historyInput = historyQuerySchema;
const reportInput = reportQuerySchema;
const completion = z.object({ id, performedByMemberId: id, occurredOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });
const simpleId = z.object({ id });
const historyRemove = z.object({ id });
const fieldValuesInput = z.object({ scope: fieldScopeSchema, recordId: id, values: z.record(z.string(), fieldValueSchema) });
const fieldValuesReadInput = z.object({ scope: fieldScopeSchema, recordId: id });
const receiptRecord = z.object({ scope: z.enum(["purchase", "payment"]), recordId: id });
const fieldOptionUpdate = z.object({ id, optionId: id, label: z.string().trim().min(1).max(120), archived: z.boolean().optional() });
const reconcilePurchase = z.object({
  chargeId: id,
  purchaseId: id,
  amountCents: z.number().int().nonnegative(),
  description: z.string().trim().min(1).max(500),
  installmentNumber: z.number().int().positive().nullable().optional(),
  installmentCount: z.number().int().positive().nullable().optional(),
  categoryId: id.nullable().optional(),
}).refine(v => (v.installmentNumber == null) === (v.installmentCount == null));
const materializeFinance = z.object({ through: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) });
const chargeSeriesPatch = z.object(chargeSeriesInput.shape).partial().refine(v => Object.keys(v).length > 0);
const paymentReplacement = z.object({ id, idempotencyKey: id, reason: z.string().trim().min(1).max(500), replacement: paymentInput });

const actions: HomeAction[] = [
  query("context.read", "consultas", "Lê a casa e o morador ativo; não altera dados.", "/api/local-context"),
  query("household.read", "cadastros", "Lê nome e fuso da casa; não altera dados.", "/api/local-context"),
  fixed("household.update", "cadastros", "Atualiza nome e/ou fuso da casa, validando o fuso IANA.", "PATCH", "/api/household", householdPatchSchema),
  query("members.list", "cadastros", "Lista moradores ativos e arquivados.", "/api/members"),
  fixed("members.create", "cadastros", "Cria morador ativo e registra o autor autenticado.", "POST", "/api/members", memberCreateSchema),
  action("members.update", "cadastros", "Renomeia ou arquiva um morador existente.", withId(memberPatchSchema), value => [{ method: "PATCH", url: `/api/members/${urlId(value)}`, body: omit(value, "id") }]),
  query("catalog.list", "cadastros", "Lista categorias, etiquetas, unidades, locais, lojas, meios de pagamento e instrumentos. Use kind opcional; inclui arquivados com archivedAt preenchido.", "/api/catalog", z.object({ kind: z.enum(["category", "tag", "unit", "location", "store", "payment_method", "payment_instrument"]).optional() })),
  fixed("catalog.create", "cadastros", "Cria categoria, etiqueta, unidade, local, loja, meio de pagamento ou instrumento/cartão. Envie kind e name; instrumentos aceitam holderMemberId e last4, meios aceitam paymentMode.", "POST", "/api/catalog", catalogSchema),
  action("catalog.update", "cadastros", "Edite com name e/ou campos do instrumento. archived:true arquiva e remove de novas seleções, preservando vínculos históricos; archived:false restaura. O ID permanece estável.", withId(catalogPatchSchema), value => [{ method: "PATCH", url: `/api/catalog/${urlId(value)}`, body: omit(value, "id") }]),
  fixed("stores.create", "cadastros", "Cria uma loja para uso imediato em compras.", "POST", "/api/stores", z.object({ name: z.string().trim().min(1).max(120) })),

  query("pantry.read", "estoque", "Lê saldo atual, movimentos, faltas, lista e compras recentes.", "/api/pantry"),
  fixed("pantry.items.create", "estoque", "Cria item de estoque; o backend valida cadastros e acompanhamento da unidade.", "POST", "/api/pantry/items", pantryItemInput),
  byId("pantry.items.update", "estoque", "Atualiza item existente sem quebrar o histórico de estoque.", "PATCH", "/api/pantry/items", withId(pantryItemPatchInput)),
  fixed("pantry.movements.create", "estoque", "Registra entrada, consumo, perda ou ajuste; quantidade decimal está na unidade informada.", "POST", "/api/pantry/movements", movementInput),
  action("pantry.movements.cancel", "estoque", "Cancela movimento com motivo e valida impactos sobre o saldo.", z.object({ id, reason }), value => [{ method: "POST", url: `/api/pantry/movements/${urlId(value)}/cancel`, body: { reason: value.reason } }]),
  action("pantry.movements.replace", "estoque", "Substitui movimento com justificativa e novo movimento tipado.", z.object({ id, ...movementCorrection.shape }), value => [{ method: "POST", url: `/api/pantry/movements/${urlId(value)}/replace`, body: omit(value, "id") }]),
  fixed("pantry.shortages.create", "faltas", "Registra falta para um item ou descrição livre; ocorrência usa data civil YYYY-MM-DD.", "POST", "/api/pantry/shortages", shortageInput),
  action("pantry.shortages.resolve", "faltas", "Resolve uma falta aberta; a API registra o morador autor e a data de resolução.", simpleId, value => [{ method: "POST", url: `/api/pantry/shortages/${urlId(value)}/resolve`, body: {} }]),
  query("pantry.shortages.history", "faltas", "Consulta faltas resolvidas, autores e compras relacionadas.", "/api/pantry/shortages/history"),
  fixed("pantry.shopping.create", "compras", "Cria pendência de compra por item ou descrição; quantidade decimal e unidade são opcionais.", "POST", "/api/pantry/shopping", shoppingInput),
  byId("pantry.shopping.update", "compras", "Atualiza quantidade, unidade, prioridade, responsável ou estado da pendência.", "PATCH", "/api/pantry/shopping", withId(shoppingPatchInput)),
  query("pantry.shopping.history", "compras", "Consulta lista concluída ou cancelada.", "/api/pantry/shopping/history"),
  fixed("pantry.purchases.create", "compras", "Registra compra em transação, atualiza estoque e lista conforme vínculos; idempotencyKey impede duplicação.", "POST", "/api/pantry/purchases", purchaseInput),
  action("pantry.purchases.cancel", "compras", "Cancela compra com motivo e reconciliação de saldo/lista.", z.object({ id, ...purchaseCancellationInput.shape }), value => [{ method: "POST", url: `/api/pantry/purchases/${urlId(value)}/cancel`, body: omit(value, "id") }]),
  action("pantry.purchases.replace", "compras", "Substitui compra mantendo trilha e reconciliação; a nova compra requer chave idempotente.", z.object({ id, ...purchaseCorrection.shape }), value => [{ method: "POST", url: `/api/pantry/purchases/${urlId(value)}/replace`, body: omit(value, "id") }]),
  action("pantry.items.history", "consultas", "Lê compras e preços do item no período e filtros escolhidos.", itemHistoryInput, value => [{ method: "GET", url: `/api/pantry/items/${urlId(value, "itemId")}/history${jsonQuery(Object.fromEntries(Object.entries(value).filter(([key]) => key !== "itemId")))}` }], false),

  query("records.search", "consultas", "Busca registros da casa por texto, tipo, etiqueta, pessoa, estado e período.", "/api/records/search", recordsSearchQuerySchema, recordsSearchResultSchema),
  action("records.get", "consultas", "Lê o detalhe de um registro específico da casa; compras incluem suas linhas.", recordGetParamsSchema, value => [{ method: "GET", url: `/api/records/${urlId(value, "kind")}/${urlId(value)}` }], false, recordDetailResultSchema),

  query("tasks.read", "tarefas", "Lê tarefas, rotinas e atividades; a API pode materializar ocorrências do dia.", "/api/tasks"),
  fixed("tasks.create", "tarefas", "Cria tarefa com prazo, responsável, prioridade e categoria.", "POST", "/api/tasks", taskInputSchema),
  byId("tasks.update", "tarefas", "Atualiza título, prazo, prioridade, responsável ou estado.", "PATCH", "/api/tasks", withId(taskInputSchema.partial())),
  action("tasks.complete", "tarefas", "Conclui tarefa e registra morador executor e data civil da conclusão.", completion, value => [{ method: "POST", url: `/api/tasks/${urlId(value)}/complete`, body: { performedByMemberId: value.performedByMemberId, occurredOn: value.occurredOn } }]),
  action("tasks.reopen", "tarefas", "Reabre tarefa concluída.", simpleId, value => [{ method: "POST", url: `/api/tasks/${urlId(value)}/reopen`, body: {} }]),
  action("tasks.cancel", "tarefas", "Cancela tarefa; motivo é opcional e limitado pela API.", z.object({ id, reason: z.string().trim().max(500).optional() }), value => [{ method: "POST", url: `/api/tasks/${urlId(value)}/cancel`, body: omit(value, "id") }]),
  fixed("tasks.routines.create", "tarefas", "Cria rotina diária, semanal ou mensal; ocorrências são derivadas pelo backend.", "POST", "/api/tasks/routines", routineInputSchema),
  byId("tasks.routines.update", "tarefas", "Atualiza ou arquiva rotina existente.", "PATCH", "/api/tasks/routines", withId(routineInputSchema.partial().extend({ archived: z.boolean().optional() }))),
  fixed("tasks.activities.create", "tarefas", "Registra atividade concluída com data e morador responsável.", "POST", "/api/tasks/activities", activityInputSchema),
  byId("tasks.activities.update", "tarefas", "Corrige ou invalida atividade registrada.", "PATCH", "/api/tasks/activities", withId(activityInputSchema.partial().extend({ invalidated: z.boolean().optional() }))),

  action("agenda.read", "agenda", "Lê tarefas, rotinas, atividades, cobranças e pagamentos para compor a agenda da casa.", empty, () => [{ method: "GET", url: "/api/tasks" }, { method: "GET", url: "/api/finance" }], false),
  query("finance.read", "contas", "Lê séries, cobranças, pagamentos e linhas de fatura.", "/api/finance"),
  query("finance.summary", "contas", "Resume saídas pagas e entradas recebidas no mês informado (YYYY-MM).", "/api/finance/summary", z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) })),
  action("finance.cash-entries.create", "despesas", "Registra entrada ou saída manual não vinculada a uma cobrança; a chave de idempotência evita duplicação.", z.object({ idempotencyKey:id, ...cashEntryInput.shape }), value => [{ method:"POST",url:"/api/finance/cash-entries",body:omit(value,"idempotencyKey"),headers:{"idempotency-key":String(value.idempotencyKey)} }]),
  action("finance.cash-entries.void", "despesas", "Invalida uma entrada ou saída manual com motivo e trilha de auditoria.", z.object({ id, reason: z.string().trim().min(1).max(500) }), value => [{ method: "POST", url: `/api/finance/cash-entries/${urlId(value)}/void`, body: { reason: value.reason } }]),
  query("finance.history", "contas", "Lista cobranças e pagamentos no histórico compartilhado.", "/api/history", historyInput),
  fixed("finance.series.create", "contas", "Cria série de conta ou fatura com recorrência e responsável.", "POST", "/api/finance/series", chargeSeriesInput),
  byId("finance.series.update", "contas", "Atualiza calendário ou valores previstos da série.", "PATCH", "/api/finance/series", withId(chargeSeriesPatch)),
  action("finance.charges.materialize", "contas", "Gera ocorrências de séries até a competência informada (YYYY-MM).", materializeFinance, value => [{ method: "POST", url: `/api/finance/charges/materialize${jsonQuery(value)}`, body: {} }]),
  fixed("finance.charges.create", "contas", "Cria conta, despesa ou fatura em centavos inteiros.", "POST", "/api/finance/charges", chargeInput),
  byId("finance.charges.update", "contas", "Atualiza cobrança; valores monetários são centavos inteiros.", "PATCH", "/api/finance/charges", withId(chargePatchInput)),
  action("finance.charges.waive", "contas", "Dispensa cobrança aberta com motivo; não aceita pagamentos existentes.", z.object({ id, reason: z.string().trim().min(1).max(500) }), value => [{ method: "POST", url: `/api/finance/charges/${urlId(value)}/waive`, body: { reason: value.reason } }]),
  action("finance.payments.create", "contas", "Registra pagamento em centavos com chave de idempotência e valida saldo devido.", z.object({ chargeId: id, idempotencyKey: id, ...paymentInput.shape }), value => [{ method: "POST", url: `/api/finance/charges/${urlId(value, "chargeId")}/payments`, body: omit(value, "chargeId", "idempotencyKey"), headers: { "idempotency-key": String(value.idempotencyKey) } }]),
  action("finance.payments.void", "contas", "Invalida pagamento com motivo e recalcula o saldo.", z.object({ id, reason: z.string().trim().min(1).max(500) }), value => [{ method: "POST", url: `/api/finance/payments/${urlId(value)}/void`, body: { reason: value.reason } }]),
  action("finance.payments.replace", "contas", "Corrige pagamento sem perder a trilha de auditoria; a substituição exige chave idempotente.", paymentReplacement, value => [{ method: "POST", url: `/api/finance/payments/${urlId(value)}/replace`, body: { reason: value.reason, replacement: value.replacement }, headers: { "idempotency-key": String(value.idempotencyKey) } }]),
  action("finance.invoice-lines.create", "contas", "Adiciona linha de ajuste à fatura; valores usam centavos inteiros.", z.object({ chargeId: id, ...invoiceLineInput.shape }), value => [{ method: "POST", url: `/api/finance/invoices/${urlId(value, "chargeId")}/lines`, body: omit(value, "chargeId") }]),
  action("finance.invoice-lines.reconcile-purchase", "contas", "Concilia compra no cartão com fatura e parcelas sem exceder o total da compra.", reconcilePurchase, value => [{ method: "POST", url: `/api/finance/invoices/${urlId(value, "chargeId")}/purchases`, body: omit(value, "chargeId") }]),
  action("finance.invoice-lines.void", "contas", "Invalida linha da fatura com motivo.", z.object({ id, reason: z.string().trim().min(1).max(500) }), value => [{ method: "POST", url: `/api/finance/invoice-lines/${urlId(value)}/void`, body: { reason: value.reason } }]),

  query("fields.read", "cadastros", "Lê definições de campos adicionais e opções por escopo.", "/api/fields", z.object({ scope: fieldScopeSchema })),
  fixed("fields.create", "cadastros", "Cria campo adicional tipado por escopo.", "POST", "/api/fields", fieldDefinitionInput),
  byId("fields.update", "cadastros", "Renomeia ou arquiva campo adicional.", "PATCH", "/api/fields", withId(fieldPatchInput)),
  action("fields.values.read", "consultas", "Lê campos extras de um registro existente.", fieldValuesReadInput, value => [{ method: "GET", url: `/api/fields/values/${urlId(value, "scope")}/${urlId(value, "recordId")}` }], false),
  action("fields.values.update", "cadastros", "Atualiza valores tipados de campos adicionais; o backend valida tipo e opção ativa.", fieldValuesInput, value => [{ method: "PATCH", url: `/api/fields/values/${urlId(value, "scope")}/${urlId(value, "recordId")}`, body: { values: value.values } }]),
  action("fields.options.create", "cadastros", "Cria opção de campo select.", z.object({ id, label: z.string().trim().min(1).max(120) }), value => [{ method: "POST", url: `/api/fields/${urlId(value)}/options`, body: { label: value.label } }]),
  action("fields.options.update", "cadastros", "Renomeia ou arquiva opção sem alterar vínculos históricos.", fieldOptionUpdate, value => [{ method: "PATCH", url: `/api/fields/${urlId(value)}/options/${urlId(value, "optionId")}`, body: { label: value.label, ...(value.archived === undefined ? {} : { archived: value.archived }) } }]),

  action("receipts.list", "consultas", "Lista comprovantes ativos ligados a uma compra ou pagamento.", receiptRecord, value => [{ method: "GET", url: `/api/receipts/${urlId(value, "scope")}/${urlId(value, "recordId")}` }], false),
  action("receipts.remove", "despesas", "Remove logicamente um comprovante ligado a uma compra ou pagamento; preserva auditoria.", z.object({ ...receiptRecord.shape, id }), value => [{ method: "DELETE", url: `/api/receipts/${urlId(value, "scope")}/${urlId(value, "recordId")}/${urlId(value)}` }]),

  query("history.read", "consultas", "Consulta histórico paginado com filtros tipados por data, entidade, pessoa e cadastros.", "/api/history", historyInput),
  query("history.export", "consultas", "Exporta o histórico filtrado em CSV com as mesmas regras de acesso da consulta.", "/api/history/export", historyInput),
  query("reports.read", "consultas", "Consulta agregações de despesas, fluxo, preço, consumo e atividades.", "/api/reports", reportInput),
  query("reports.export", "consultas", "Exporta a consulta de relatório filtrada em CSV.", "/api/reports/export", reportInput),
  query("views.list", "consultas", "Lista visões salvas do morador autenticado.", "/api/views"),
  fixed("views.create", "consultas", "Salva filtro ou relatório como visão do morador atual.", "POST", "/api/views", viewInputSchema),
  byId("views.update", "consultas", "Atualiza visão salva do morador atual.", "PATCH", "/api/views", withId(viewInputSchema)),
  action("views.delete", "consultas", "Remove visão salva do morador atual, sem apagar dados domésticos.", historyRemove, value => [{ method: "DELETE", url: `/api/views/${urlId(value)}` }]),
];

export const HOME_ACTIONS = actions;

export function listHomeTools() {
  return HOME_ACTIONS.map((entry) => ({
    name: entry.name,
    description: entry.description,
    inputSchema: hideGeneratedIdempotency(z.toJSONSchema(entry.input, { target: "draft-7" })),
    outputSchema: entry.outputSchema,
    annotations: entry.annotations,
  }));
}

function hideGeneratedIdempotency(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(hideGeneratedIdempotency);
  if (value === null || typeof value !== "object") return value;
  const input = value as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(input)) {
    if (key === "properties" && child && typeof child === "object" && !Array.isArray(child)) {
      const properties = { ...(child as Record<string, unknown>) };
      delete properties.idempotencyKey;
      result[key] = properties;
    } else if (key === "required" && Array.isArray(child)) {
      result[key] = child.filter((name) => name !== "idempotencyKey");
    } else {
      result[key] = hideGeneratedIdempotency(child);
    }
  }
  return result;
}

export function withActionIdempotency<T extends Record<string, unknown>>(
  actionName: string,
  input: T,
  key: string,
): T {
  const action = findHomeAction(actionName);
  return action?.writes ? { ...input, idempotencyKey: key } : input;
}

export function findHomeAction(name: string): HomeAction | undefined {
  return HOME_ACTIONS.find((entry) => entry.name === name);
}
