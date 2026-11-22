import Fastify from "fastify";
import { randomUUID } from "node:crypto";
import type {
  LocalActorContext,
  CatalogKind,
} from "../shared/core.js";
import { ApiError } from "./core/errors.js";
import type { RouteContext } from "./core/context.js";
import { openDatabase } from "./core/db.js";
import {
  catalogPatchSchema,
  catalogSchema,
  householdPatchSchema,
  memberCreateSchema,
  memberPatchSchema,
  setupSchema,
  validate,
} from "./core/schemas.js";
import { registerPantryRoutes } from "./pantry/routes.js";
import { registerTaskRoutes } from "./tasks/routes.js";
import { registerFinanceRoutes } from "./finance/routes.js";
import { registerFieldRoutes } from "./fields/routes.js";
import { registerReceiptRoutes } from "./receipts/routes.js";
import { registerInsightRoutes } from "./insights/routes.js";

const now = () => new Date().toISOString();
function fail(status: number, code: string, message: string): never {
  throw new ApiError(status, code, message);
}
const id = () => randomUUID();
const unsafeMethods = new Set(["POST", "PATCH", "PUT", "DELETE"]);
const loopbackHost = (host: string) => {
  const normalized = host.toLowerCase().replace(/^\[|\]$/g, "");
  return normalized === "localhost" || normalized === "::1" || normalized.startsWith("127.");
};
const hostName = (authority: string) => {
  try {
    return new URL(`http://${authority}`).hostname.replace(/^\[|\]$/g, "");
  } catch {
    return "";
  }
};

export interface AppOptions {
  databasePath?: string;
  host?: string;
}

export function buildApp(options: AppOptions = {}) {
  const app = Fastify({ logger: true, bodyLimit: 64 * 1024 });
  const host = options.host ?? process.env.HOST ?? "127.0.0.1";
  if (!loopbackHost(host))
    throw new Error("OurHome deve escutar somente em uma interface local.");
  const db = openDatabase(
    options.databasePath ?? process.env.OURHOME_DB ?? "ourhome.sqlite",
  );
  const context: RouteContext = {
    db,
    requireActor(request) {
      const household = db
        .prepare("SELECT id householdId,timezone FROM households ORDER BY created_at,id LIMIT 1")
        .get() as { householdId: string; timezone: string } | undefined;
      if (!household)
        return fail(409, "setup_required", "Configure a casa antes de continuar.");
      const requestedMember = request.headers["x-ourhome-member-id"];
      if (
        typeof requestedMember !== "string" ||
        !requestedMember.trim() ||
        requestedMember.includes(",")
      )
        return fail(400, "invalid_actor", "Selecione um morador ativo.");
      const member = db.prepare(
        "SELECT id FROM members WHERE id=? AND household_id=? AND archived_at IS NULL",
      ).get(requestedMember.trim(), household.householdId) as { id: string } | undefined;
      if (!member)
        return fail(400, "invalid_actor", "Selecione um morador ativo da casa.");
      return {
        householdId: household.householdId,
        memberId: member.id,
        timezone: household.timezone,
      } satisfies LocalActorContext;
    },
  };
  app.addHook("onRequest", async (request) => {
    if (!unsafeMethods.has(request.method)) return;
    const origin = request.headers.origin;
    if (!origin) return; // Non-browser local clients do not carry Origin.
    let parsed: URL;
    try {
      parsed = new URL(origin);
    } catch {
      throw new ApiError(403, "origin_denied", "Origem n\u00e3o autorizada.");
    }
    const actualHost = request.headers.host;
    const forwardedHost = request.headers["x-forwarded-host"];
    const forwardedProto = request.headers["x-forwarded-proto"];
    const directSameOrigin = !!actualHost && parsed.host === actualHost;
    const proxiedSameOrigin =
      typeof forwardedHost === "string" &&
      typeof forwardedProto === "string" &&
      parsed.host === forwardedHost &&
      parsed.protocol === `${forwardedProto}:` &&
      !!actualHost &&
      loopbackHost(hostName(actualHost)) &&
      loopbackHost(parsed.hostname);
    if ((!directSameOrigin && !proxiedSameOrigin) || !loopbackHost(parsed.hostname))
      throw new ApiError(403, "origin_denied", "Origem n\u00e3o autorizada.");
  });
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ApiError)
      return reply.code(error.statusCode).send({ error: { code: error.code, message: error.message } });
    if ((error as { validation?: unknown }).validation)
      return reply.code(400).send({ error: { code: "validation_error", message: "Confira os campos informados." } });
    app.log.error(error);
    return reply.code(500).send({ error: { code: "internal_error", message: "N\u00e3o foi poss\u00edvel concluir a solicita\u00e7\u00e3o." } });
  });
  const localContext = (householdId: string, memberId: string) =>
    db.prepare("SELECT h.id householdId,h.name householdName,h.timezone,m.id memberId,m.name memberName FROM households h JOIN members m ON m.household_id=h.id WHERE h.id=? AND m.id=? AND m.archived_at IS NULL")
      .get(householdId, memberId) as {
        householdId: string; householdName: string; timezone: string; memberId: string; memberName: string;
      };
  const setupRequired = () =>
    ((db.prepare("SELECT count(*) n FROM households").get() as { n: number }).n === 0);

  app.get("/api/local-context", async (request) => {
    if (setupRequired()) return { setupRequired: true, context: null };
    const household = db.prepare("SELECT id FROM households ORDER BY created_at,id LIMIT 1")
      .get() as { id: string };
    const requestedMember = request.headers["x-ourhome-member-id"];
    const selected = typeof requestedMember === "string"
      ? db.prepare("SELECT id FROM members WHERE id=? AND household_id=? AND archived_at IS NULL")
          .get(requestedMember, household.id) as { id: string } | undefined
      : undefined;
    const member = selected ?? db.prepare(
      "SELECT id FROM members WHERE household_id=? AND archived_at IS NULL ORDER BY created_at,id LIMIT 1",
    ).get(household.id) as { id: string } | undefined;
    return {
      setupRequired: false,
      context: member ? localContext(household.id, member.id) : null,
    };
  });
  app.post("/api/setup", async (request) => {
    const input = validate(setupSchema, request.body);
    const householdId = id(), memberId = id(), created = now();
    db.transaction(() => {
      if (!setupRequired()) fail(409, "setup_complete", "A configura\u00e7\u00e3o inicial j\u00e1 foi conclu\u00edda.");
      db.prepare("INSERT INTO households(id,name,timezone,created_at) VALUES(?,?,?,?)")
        .run(householdId, input.householdName, input.timezone ?? "America/Sao_Paulo", created);
      db.prepare("INSERT INTO members(id,household_id,name,created_at) VALUES(?,?,?,?)")
        .run(memberId, householdId, input.memberName, created);
    })();
    return { setupRequired: false, context: localContext(householdId, memberId) };
  });

  app.patch("/api/household", async (request) => {
    const s = context.requireActor(request),
      input = validate(householdPatchSchema, request.body);
    const current = db
      .prepare("SELECT name,timezone FROM households WHERE id=?")
      .get(s.householdId) as { name: string; timezone: string };
    db.prepare("UPDATE households SET name=?,timezone=? WHERE id=?").run(
      input.name ?? current.name,
      input.timezone ?? current.timezone,
      s.householdId,
    );
    return { setupRequired: false, context: localContext(s.householdId, s.memberId) };
  });
  app.get("/api/members", async (request) => {
    const s = context.requireActor(request);
    return db.prepare(
      "SELECT id,name,archived_at archivedAt FROM members WHERE household_id=? ORDER BY archived_at IS NOT NULL,name COLLATE NOCASE",
    ).all(s.householdId);
  });
  app.post("/api/members", async (request) => {
    const s = context.requireActor(request);
    const input = validate(memberCreateSchema, request.body);
    const memberId = id();
    db.prepare("INSERT INTO members(id,household_id,name,created_at) VALUES(?,?,?,?)")
      .run(memberId, s.householdId, input.name, now());
    return { id: memberId, name: input.name, archivedAt: null };
  });
  app.patch("/api/members/:id", async (request) => {
    const s = context.requireActor(request);
    const input = validate(memberPatchSchema, request.body);
    const memberId = (request.params as { id: string }).id;
    if (memberId === s.memberId && input.archived === true)
      fail(409, "cannot_archive_selected", "Selecione outro morador antes de arquivar este morador.");
    const current = db.prepare(
      "SELECT id,name,archived_at archivedAt FROM members WHERE id=? AND household_id=?",
    ).get(memberId, s.householdId) as
      { id: string; name: string; archivedAt: string | null } | undefined;
    if (!current) fail(404, "not_found", "Morador n\u00e3o encontrado.");
    const archivedAt = input.archived === undefined
      ? current.archivedAt
      : input.archived ? (current.archivedAt ?? now()) : null;
    db.prepare("UPDATE members SET name=?,archived_at=? WHERE id=?")
      .run(input.name ?? current.name, archivedAt, memberId);
    return { id: memberId, name: input.name ?? current.name, archivedAt };
  });
  app.get("/api/catalog", async (request) => {
    const s = context.requireActor(request);
    const q = request.query as { kind?: string };
    if (
      q.kind &&
      ![
        "category",
        "tag",
        "unit",
        "location",
        "store",
        "payment_method",
        "payment_instrument",
      ].includes(q.kind)
    )
      fail(400, "validation_error", "Tipo de cadastro inválido.");
    const rows = q.kind
      ? db
          .prepare(
            "SELECT id,kind,name,archived_at archivedAt,holder_member_id holderMemberId,last4,payment_mode paymentMode FROM catalog_entries WHERE household_id=? AND kind=? ORDER BY archived_at IS NOT NULL,name COLLATE NOCASE",
          )
          .all(s.householdId, q.kind)
      : db
          .prepare(
            "SELECT id,kind,name,archived_at archivedAt,holder_member_id holderMemberId,last4,payment_mode paymentMode FROM catalog_entries WHERE household_id=? ORDER BY kind,archived_at IS NOT NULL,name COLLATE NOCASE",
          )
          .all(s.householdId);
    return (rows as Record<string, unknown>[]).map((row) => ({
      ...row,
      holderMemberId: row.holderMemberId ?? null,
      last4: row.last4 ?? null,
      paymentMode: row.paymentMode ?? null,
    }));
  });
  app.post("/api/catalog", async (request) => {
    const s = context.requireActor(request),
      input = validate(catalogSchema, request.body);
    const entryId = id();
    if (
      input.holderMemberId &&
      !db
        .prepare("SELECT 1 FROM members WHERE id=? AND household_id=?")
        .get(input.holderMemberId, s.householdId)
    )
      fail(400, "invalid_member", "Titular não pertence a esta casa.");
    if (
      input.kind !== "payment_instrument" &&
      (input.holderMemberId || input.last4)
    )
      fail(
        400,
        "invalid_catalog_fields",
        "Titular e últimos dígitos são válidos apenas para instrumentos de pagamento.",
      );
    if (input.kind !== "payment_method" && input.paymentMode)
      fail(
        400,
        "invalid_catalog_fields",
        "Modo de pagamento é válido apenas para meios de pagamento.",
      );
    try {
      db.prepare(
        "INSERT INTO catalog_entries(id,household_id,kind,name,holder_member_id,last4,payment_mode,created_at) VALUES(?,?,?,?,?,?,?,?)",
      ).run(
        entryId,
        s.householdId,
        input.kind,
        input.name,
        input.holderMemberId ?? null,
        input.last4 ?? null,
        input.paymentMode ?? null,
        now(),
      );
    } catch (error) {
      if (String(error).includes("UNIQUE"))
        fail(409, "catalog_name_taken", "Já existe um cadastro com esse nome.");
      throw error;
    }
    return {
      id: entryId,
      ...input,
      archivedAt: null,
      holderMemberId: input.holderMemberId ?? null,
      last4: input.last4 ?? null,
      paymentMode: input.paymentMode ?? null,
    };
  });
  app.patch("/api/catalog/:id", async (request) => {
    const s = context.requireActor(request),
      input = validate(catalogPatchSchema, request.body),
      entryId = (request.params as { id: string }).id;
    const current = db
      .prepare(
        "SELECT id,kind,name,archived_at archivedAt,holder_member_id holderMemberId,last4,payment_mode paymentMode FROM catalog_entries WHERE id=? AND household_id=?",
      )
      .get(entryId, s.householdId) as Record<string, unknown> | undefined;
    if (!current) fail(404, "not_found", "Cadastro não encontrado.");
    const holder =
      input.holderMemberId === undefined
        ? current.holderMemberId
        : input.holderMemberId;
    if (
      holder &&
      !db
        .prepare("SELECT 1 FROM members WHERE id=? AND household_id=?")
        .get(holder, s.householdId)
    )
      fail(400, "invalid_member", "Titular não pertence a esta casa.");
    if (
      current.kind !== "payment_instrument" &&
      (input.holderMemberId || input.last4)
    )
      fail(
        400,
        "invalid_catalog_fields",
        "Titular e últimos dígitos são válidos apenas para instrumentos de pagamento.",
      );
    if (current.kind !== "payment_method" && input.paymentMode)
      fail(
        400,
        "invalid_catalog_fields",
        "Modo de pagamento é válido apenas para meios de pagamento.",
      );
    const archivedAt =
      input.archived === undefined
        ? current.archivedAt
        : input.archived
          ? (current.archivedAt ?? now())
          : null;
    try {
      db.prepare(
        "UPDATE catalog_entries SET name=?,archived_at=?,holder_member_id=?,last4=?,payment_mode=? WHERE id=?",
      ).run(
        input.name ?? current.name,
        archivedAt,
        holder ?? null,
        input.last4 === undefined ? current.last4 : input.last4,
        input.paymentMode === undefined
          ? current.paymentMode
          : input.paymentMode,
        entryId,
      );
    } catch (error) {
      if (String(error).includes("UNIQUE"))
        fail(409, "catalog_name_taken", "Já existe um cadastro com esse nome.");
      throw error;
    }
    return {
      id: entryId,
      kind: current.kind as CatalogKind,
      name: input.name ?? current.name,
      archivedAt,
      holderMemberId: holder ?? null,
      last4: input.last4 === undefined ? (current.last4 ?? null) : input.last4,
      paymentMode:
        input.paymentMode === undefined
          ? (current.paymentMode ?? null)
          : input.paymentMode,
    };
  });

  // Residents can add catalog entries while recording household data.
  app.post("/api/stores", async (request) => {
    const s = context.requireActor(request);
    const input = validate(catalogSchema, { ...(request.body as object), kind: "store" });
    const entryId = id();
    try {
      db.prepare("INSERT INTO catalog_entries(id,household_id,kind,name,created_at) VALUES(?,?,'store',?,?)")
        .run(entryId, s.householdId, input.name, now());
    } catch (error) {
      if (String(error).includes("UNIQUE")) fail(409, "catalog_name_taken", "JÃ¡ existe uma loja com esse nome.");
      throw error;
    }
    return { id: entryId, kind: "store", name: input.name, archivedAt: null, holderMemberId: null, last4: null, paymentMode: null };
  });

  registerPantryRoutes(app, context);
  registerTaskRoutes(app, context);
  registerFinanceRoutes(app, context);
  registerFieldRoutes(app, context);
  registerReceiptRoutes(app, context);
  registerInsightRoutes(app, context);
  app.addHook("onClose", async () => {
    db.close();
  });
  return app;
}
