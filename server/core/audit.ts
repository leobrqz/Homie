import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";

export interface AuditInput {
  householdId: string;
  targetKind: string;
  targetId: string;
  action: string;
  memberId: string;
  reason?: string;
  details?: unknown;
  occurredAt?: string;
}

export function writeAudit(db: Database.Database, input: AuditInput): string {
  const id = randomUUID();
  db.prepare(
    `INSERT INTO household_audit
    (id, household_id, target_kind, target_id, action, member_id, occurred_at, reason, details_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.householdId,
    input.targetKind,
    input.targetId,
    input.action,
    input.memberId,
    input.occurredAt ?? new Date().toISOString(),
    input.reason ?? null,
    input.details === undefined ? null : JSON.stringify(input.details),
  );
  return id;
}
