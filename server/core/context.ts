import type { FastifyRequest } from "fastify";
import type Database from "better-sqlite3";
import type { LocalActorContext } from "../../shared/core.js";

export interface RouteContext {
  db: Database.Database;
  requireActor(request: FastifyRequest): LocalActorContext;
}
