import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from "fastify";
import { createHash } from "node:crypto";
import { z } from "zod";
import type { RouteContext } from "../core/context.js";
import { ApiError } from "../core/errors.js";
import { findHomeAction, listHomeTools } from "./actions.js";

const callInput = z.object({
  name: z.string().trim().min(1).max(120),
  input: z.record(z.string(), z.unknown()).default({}),
  idempotencyKey: z.string().trim().min(8).max(200),
});
const at = () => new Date().toISOString();
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

export function registerAiActionRoutes(app: FastifyInstance, context: RouteContext): void {
  app.get("/api/ai/tools", async () => ({ tools: listHomeTools() }));
  app.post("/api/ai/actions", async (request, reply) => {
    const actor = context.requireActor(request);
    const parsed = callInput.safeParse(request.body);
    if (!parsed.success) throw new ApiError(400, "invalid_tool_call", "A ferramenta recebeu argumentos ou chave de repetição inválidos.");
    const action = findHomeAction(parsed.data.name);
    if (!action) throw new ApiError(404, "unknown_tool", "A ferramenta OurHome solicitada não existe.");
    const validated = action.input.safeParse(parsed.data.input);
    if (!validated.success) throw new ApiError(400, "invalid_tool_arguments", "Confira os argumentos tipados da ferramenta.");

    const requests = action.request(validated.data as Record<string, unknown>);
    const requestHash = hash({ name: action.name, requests });
    const timestamp = at();
    const insert = context.db.prepare(
      "INSERT OR IGNORE INTO ai_tool_calls(household_id,idempotency_key,member_id,action_name,payload_hash,status,created_at,updated_at) VALUES(?,?,?,?,?,'running',?,?)",
    ).run(actor.householdId, parsed.data.idempotencyKey, actor.memberId, action.name, requestHash, timestamp, timestamp);
    if (insert.changes === 0) {
      const prior = context.db.prepare(
        "SELECT member_id memberId,action_name actionName,payload_hash payloadHash,status,status_code statusCode,response_json responseJson FROM ai_tool_calls WHERE household_id=? AND idempotency_key=?",
      ).get(actor.householdId, parsed.data.idempotencyKey) as {
        memberId: string; actionName: string; payloadHash: string; status: string;
        statusCode: number | null; responseJson: string | null;
      } | undefined;
      if (!prior) throw new ApiError(409, "tool_call_in_progress", "A chamada está sendo processada; consulte novamente em instantes.");
      if (prior.memberId !== actor.memberId || prior.actionName !== action.name || prior.payloadHash !== requestHash)
        throw new ApiError(409, "idempotency_conflict", "A chave de repetição já foi usada com outra ação ou argumentos.");
      if (prior.status !== "completed" || prior.responseJson === null)
        throw new ApiError(409, "tool_call_in_progress", "A chamada anterior ainda não tem resultado confirmado; não repita com outra chave.");
      const body = JSON.parse(prior.responseJson) as unknown;
      if (prior.statusCode && prior.statusCode >= 400) return reply.code(prior.statusCode).send(body);
      return { replayed: true, result: body };
    }

    const results: unknown[] = [];
    let statusCode = 200;
    for (const call of requests) {
      const injectOptions: InjectOptions = {
        method: call.method,
        url: call.url,
        headers: { "content-type": "application/json", "x-ourhome-member-id": actor.memberId, ...call.headers },
        ...(call.body === undefined ? {} : { payload: JSON.stringify(call.body) }),
      };
      const injected = await app.inject(injectOptions) as unknown as LightMyRequestResponse;
      statusCode = injected.statusCode;
      const contentType = injected.headers["content-type"];
      let result: unknown;
      try { result = injected.body ? JSON.parse(injected.body) as unknown : null; }
      catch { result = { contentType, body: injected.body }; }
      results.push(result);
      if (injected.statusCode >= 400) break;
    }
    const result = results.length === 1 ? results[0] : results;
    context.db.prepare(
      "UPDATE ai_tool_calls SET status='completed',status_code=?,response_json=?,updated_at=? WHERE household_id=? AND idempotency_key=? AND status='running'",
    ).run(statusCode, JSON.stringify(result), at(), actor.householdId, parsed.data.idempotencyKey);
    if (statusCode >= 400) return reply.code(statusCode).send(result);
    return { replayed: false, result };
  });
}
