import type { FastifyInstance } from "fastify";
import multipart from "@fastify/multipart";
import { createHash, randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import type { ReceiptDto, ReceiptScope } from "../../shared/receipts.js";
import { writeAudit } from "../core/audit.js";
import type { RouteContext } from "../core/context.js";
import { ApiError } from "../core/errors.js";

const MAX_BYTES = 10 * 1024 * 1024;
const now = () => new Date().toISOString();
type ReceiptRow = ReceiptDto & {
  household_id: string;
  sha256: string;
  content: Buffer;
  removed_at: string | null;
};

function scopeValue(raw: string): ReceiptScope {
  if (raw === "purchase" || raw === "payment") return raw;
  throw new ApiError(
    400,
    "invalid_receipt_scope",
    "Tipo de comprovante inválido.",
  );
}

function ensureRecord(
  db: Database.Database,
  householdId: string,
  scope: ReceiptScope,
  recordId: string,
) {
  const table = scope === "purchase" ? "pantry_purchases" : "finance_payments";
  const active =
    scope === "purchase" ? "cancelled_at IS NULL" : "voided_at IS NULL";
  if (
    !db
      .prepare(
        `SELECT 1 FROM ${table} WHERE id=? AND household_id=? AND ${active}`,
      )
      .get(recordId, householdId)
  )
    throw new ApiError(
      404,
      "receipt_record_not_found",
      "Registro não encontrado nesta casa.",
    );
}

function detectMime(bytes: Buffer): ReceiptDto["mimeType"] | null {
  if (
    bytes.length >= 8 &&
    bytes
      .subarray(0, 8)
      .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
    bytes.toString("ascii", 12, 16) === "IHDR"
  )
    return "image/png";
  if (
    bytes.length >= 12 &&
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP"
  )
    return "image/webp";
  if (
    bytes.length >= 4 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff &&
    bytes.at(-2) === 0xff &&
    bytes.at(-1) === 0xd9
  )
    return "image/jpeg";
  if (
    bytes.length >= 12 &&
    bytes.toString("ascii", 0, 5) === "%PDF-" &&
    bytes.lastIndexOf(Buffer.from("%%EOF")) >= 0
  )
    return "application/pdf";
  return null;
}

function cleanFileName(name: string): string {
  const leaf = name.replace(/\\/g, "/").split("/").at(-1) ?? "comprovante";
  const safe = Array.from(leaf.normalize("NFKC"))
    .filter((character) => {
      const code = character.codePointAt(0) ?? 0;
      return code >= 32 && code !== 127;
    })
    .join("")
    .trim()
    .slice(0, 180);
  return safe || "comprovante";
}

export function registerReceiptRoutes(
  app: FastifyInstance,
  context: RouteContext,
): void {
  void app.register(async (routes) => {
    await routes.register(multipart, {
      limits: { fileSize: MAX_BYTES, files: 1, fields: 0, parts: 1 },
    });
    routes.get("/api/receipts/:scope/:recordId", async (request) => {
      const actor = context.requireActor(request);
      const params = request.params as { scope: string; recordId: string };
      const scope = scopeValue(params.scope);
      ensureRecord(context.db, actor.householdId, scope, params.recordId);
      const rows = context.db
        .prepare(
          `SELECT id,scope,record_id recordId,file_name fileName,mime_type mimeType,size_bytes sizeBytes,created_at createdAt,created_by_member_id createdByMemberId FROM receipts WHERE household_id=? AND scope=? AND record_id=? AND removed_at IS NULL ORDER BY created_at DESC,id`,
        )
        .all(actor.householdId, scope, params.recordId);
      return rows as ReceiptDto[];
    });
    routes.post("/api/receipts/:scope/:recordId", async (request, reply) => {
      const actor = context.requireActor(request);
      const params = request.params as { scope: string; recordId: string };
      const scope = scopeValue(params.scope);
      ensureRecord(context.db, actor.householdId, scope, params.recordId);
      const part = await request.file({
        limits: { fileSize: MAX_BYTES, files: 1, fields: 0, parts: 1 },
      });
      if (!part)
        throw new ApiError(
          400,
          "receipt_required",
          "Escolha um arquivo PDF ou imagem.",
        );
      let bytes: Buffer;
      try {
        bytes = await part.toBuffer();
      } catch {
        throw new ApiError(
          413,
          "receipt_too_large",
          "O comprovante deve ter no máximo 10 MiB.",
        );
      }
      if (!bytes.length || bytes.length > MAX_BYTES)
        throw new ApiError(
          413,
          "receipt_too_large",
          "O comprovante deve ter no máximo 10 MiB.",
        );
      const detected = detectMime(bytes);
      if (!detected || part.mimetype.toLowerCase() !== detected)
        throw new ApiError(
          415,
          "receipt_type_invalid",
          "O conteúdo não corresponde a PDF, JPEG, PNG ou WebP válido.",
        );
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      const existing = context.db
        .prepare(
          "SELECT id,scope,record_id recordId,file_name fileName,mime_type mimeType,size_bytes sizeBytes,created_at createdAt,created_by_member_id createdByMemberId FROM receipts WHERE household_id=? AND scope=? AND record_id=? AND sha256=? AND removed_at IS NULL",
        )
        .get(actor.householdId, scope, params.recordId, sha256) as
        ReceiptDto | undefined;
      if (existing) return existing;
      const id = randomUUID(),
        at = now(),
        fileName = cleanFileName(part.filename);
      context.db.transaction(() => {
        context.db
          .prepare(
            "INSERT INTO receipts(id,household_id,scope,record_id,file_name,mime_type,size_bytes,sha256,content,created_at,created_by_member_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
          )
          .run(
            id,
            actor.householdId,
            scope,
            params.recordId,
            fileName,
            detected,
            bytes.length,
            sha256,
            bytes,
            at,
            actor.memberId,
          );
        writeAudit(context.db, {
          householdId: actor.householdId,
          targetKind: "receipt",
          targetId: id,
          action: "uploaded",
          memberId: actor.memberId,
          details: {
            scope,
            recordId: params.recordId,
            mimeType: detected,
            sizeBytes: bytes.length,
          },
        });
      })();
      reply.code(201);
      return {
        id,
        scope,
        recordId: params.recordId,
        fileName,
        mimeType: detected,
        sizeBytes: bytes.length,
        createdAt: at,
        createdByMemberId: actor.memberId,
      } satisfies ReceiptDto;
    });
    routes.get(
      "/api/receipts/:scope/:recordId/:id/download",
      async (request, reply) => {
        const actor = context.requireActor(request);
        const params = request.params as {
          scope: string;
          recordId: string;
          id: string;
        };
        const scope = scopeValue(params.scope);
        ensureRecord(context.db, actor.householdId, scope, params.recordId);
        const row = context.db
          .prepare(
            "SELECT id,scope,record_id recordId,file_name fileName,mime_type mimeType,size_bytes sizeBytes,created_at createdAt,created_by_member_id createdByMemberId,household_id,sha256,content,removed_at FROM receipts WHERE id=? AND household_id=? AND scope=? AND record_id=? AND removed_at IS NULL",
          )
          .get(params.id, actor.householdId, scope, params.recordId) as
          ReceiptRow | undefined;
        if (!row)
          throw new ApiError(
            404,
            "receipt_not_found",
            "Comprovante não encontrado.",
          );
        if (
          detectMime(row.content) !== row.mimeType ||
          row.content.length !== row.sizeBytes
        )
          throw new ApiError(
            500,
            "receipt_corrupt",
            "O comprovante não pôde ser validado.",
          );
        const fallback =
          row.fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\;]/g, "_") ||
          "comprovante";
        reply
          .header("Content-Type", row.mimeType)
          .header("Content-Length", String(row.sizeBytes))
          .header("X-Content-Type-Options", "nosniff")
          .header(
            "Content-Disposition",
            `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(row.fileName)}`,
          );
        return reply.send(row.content);
      },
    );
    routes.delete("/api/receipts/:scope/:recordId/:id", async (request) => {
      const actor = context.requireActor(request);
      const params = request.params as {
        scope: string;
        recordId: string;
        id: string;
      };
      const scope = scopeValue(params.scope);
      ensureRecord(context.db, actor.householdId, scope, params.recordId);
      const row = context.db
        .prepare(
          "SELECT id FROM receipts WHERE id=? AND household_id=? AND scope=? AND record_id=? AND removed_at IS NULL",
        )
        .get(params.id, actor.householdId, scope, params.recordId) as
        { id: string } | undefined;
      if (!row)
        throw new ApiError(
          404,
          "receipt_not_found",
          "Comprovante não encontrado.",
        );
      const at = now();
      context.db.transaction(() => {
        context.db
          .prepare(
            "UPDATE receipts SET removed_at=?,removed_by_member_id=? WHERE id=? AND household_id=? AND removed_at IS NULL",
          )
          .run(at, actor.memberId, row.id, actor.householdId);
        writeAudit(context.db, {
          householdId: actor.householdId,
          targetKind: "receipt",
          targetId: row.id,
          action: "removed",
          memberId: actor.memberId,
        });
      })();
      return { id: row.id, removedAt: at };
    });
  });
}
