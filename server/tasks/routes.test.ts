import Fastify from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../core/db.js";
import type { RouteContext } from "../core/context.js";
import { registerTaskRoutes } from "./routes.js";
import { todayInTimezone, addDays } from "../../shared/dates.js";

describe("task routes", () => {
  let app: ReturnType<typeof Fastify>;
  let db: ReturnType<typeof openDatabase>;
  const householdId = "home",
    creatorId = "member-1",
    otherId = "member-2";
  beforeEach(async () => {
    db = openDatabase(":memory:");
    db.prepare(
      "INSERT INTO households(id,name,timezone,created_at) VALUES(?,?,?,?)",
    ).run(householdId, "Casa", "America/Sao_Paulo", new Date().toISOString());
    for (const id of [creatorId, otherId])
      db.prepare(
        "INSERT INTO members(id,household_id,name,created_at) VALUES(?,?,?,?)",
      ).run(id, householdId, id, new Date().toISOString());
    const context: RouteContext = {
      db,
      requireActor: () => ({
        householdId,
        memberId: creatorId,
        timezone: "America/Sao_Paulo",
      }),
    };
    app = Fastify();
    registerTaskRoutes(app, context);
    await app.ready();
  });
  afterEach(async () => {
    await app.close();
    db.close();
  });

  it("materializes each routine period once across repeated reads", async () => {
    const startsOn = todayInTimezone("America/Sao_Paulo");
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks/routines",
      payload: {
        title: "Regar plantas",
        frequency: "daily",
        startsOn,
        interval: 1,
      },
    });
    expect(created.statusCode).toBe(201);
    await app.inject({ method: "GET", url: "/api/tasks" });
    await app.inject({ method: "GET", url: "/api/tasks" });
    const count = db
      .prepare("SELECT COUNT(*) value FROM tasks WHERE routine_id=?")
      .get(created.json().id) as { value: number };
    expect(count.value).toBeGreaterThan(0);
    expect(
      db
        .prepare(
          "SELECT COUNT(DISTINCT period_key) value FROM tasks WHERE routine_id=?",
        )
        .get(created.json().id),
    ).toEqual({ value: count.value });
  });

  it("records retroactive execution by another member and invalidates it on reopen", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: {
        title: "Limpar filtro",
        dueOn: addDays(todayInTimezone("America/Sao_Paulo"), -3),
      },
    });
    const id = created.json().id as string;
    const completed = await app.inject({
      method: "POST",
      url: `/api/tasks/${id}/complete`,
      payload: {
        performedByMemberId: otherId,
        occurredOn: addDays(todayInTimezone("America/Sao_Paulo"), -2),
      },
    });
    expect(completed.statusCode).toBe(200);
    const activity = db
      .prepare("SELECT * FROM task_activities WHERE task_id=?")
      .get(id) as Record<string, unknown>;
    expect(activity.performed_by_member_id).toBe(otherId);
    expect(activity.occurred_on).toBe(
      addDays(todayInTimezone("America/Sao_Paulo"), -2),
    );
    const reopened = await app.inject({
      method: "POST",
      url: `/api/tasks/${id}/reopen`,
    });
    expect(reopened.statusCode).toBe(200);
    expect(
      (
        db.prepare("SELECT status FROM tasks WHERE id=?").get(id) as {
          status: string;
        }
      ).status,
    ).toBe("todo");
    expect(
      (
        db
          .prepare("SELECT invalidated_at FROM task_activities WHERE task_id=?")
          .get(id) as { invalidated_at: string | null }
      ).invalidated_at,
    ).not.toBeNull();
    expect(
      (
        db
          .prepare(
            "SELECT COUNT(*) value FROM household_audit WHERE target_id=?",
          )
          .get(id) as { value: number }
      ).value,
    ).toBeGreaterThanOrEqual(3);
  });

  it("does not create completed tasks outside the completion flow", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { title: "Tarefa auditada", status: "done" },
    });
    expect(response.statusCode).toBe(409);
    expect(response.json().code).toBe("use_complete");
    expect(
      (db.prepare("SELECT COUNT(*) n FROM tasks").get() as { n: number }).n,
    ).toBe(0);
  });

  it("requires explicit terminal actions and accepts an optional cancellation reason", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { title: "Não cancelar por status" },
    });
    const id = created.json().id as string;
    const cancelledOnCreate = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { title: "Cancelamento direto", status: "cancelled" },
    });
    const cancelledOnPatch = await app.inject({
      method: "PATCH",
      url: `/api/tasks/${id}`,
      payload: { status: "cancelled" },
    });
    expect(cancelledOnCreate.statusCode).toBe(409);
    expect(cancelledOnCreate.json().code).toBe("use_cancel");
    expect(cancelledOnPatch.statusCode).toBe(409);
    expect(cancelledOnPatch.json().code).toBe("use_cancel");
    const cancelWithoutReason = await app.inject({
      method: "POST",
      url: `/api/tasks/${id}/cancel`,
      payload: {},
    });
    expect(cancelWithoutReason.statusCode).toBe(200);
    expect(
      (
        db.prepare("SELECT status FROM tasks WHERE id=?").get(id) as {
          status: string;
        }
      ).status,
    ).toBe("cancelled");
    expect(
      (
        db.prepare("SELECT reason FROM household_audit WHERE target_kind='task' AND target_id=? AND action='cancelled'").get(id) as { reason: string | null }
      ).reason,
    ).toBeNull();

    const blankReasonTask = await app.inject({ method: "POST", url: "/api/tasks", payload: { title: "Motivo vazio" } });
    const blankReasonId = blankReasonTask.json().id as string;
    const blankReasonCancelled = await app.inject({ method: "POST", url: `/api/tasks/${blankReasonId}/cancel`, payload: { reason: "   " } });
    expect(blankReasonCancelled.statusCode).toBe(200);
    expect(
      (db.prepare("SELECT reason FROM household_audit WHERE target_kind='task' AND target_id=? AND action='cancelled'").get(blankReasonId) as { reason: string | null }).reason,
    ).toBeNull();

    const reasonTask = await app.inject({ method: "POST", url: "/api/tasks", payload: { title: "Motivo informado" } });
    const reasonId = reasonTask.json().id as string;
    const cancelled = await app.inject({
      method: "POST",
      url: `/api/tasks/${reasonId}/cancel`,
      payload: { reason: "  Não será mais necessário  " },
    });
    expect(cancelled.statusCode).toBe(200);
    expect(
      (
        db
          .prepare(
            "SELECT reason FROM household_audit WHERE target_kind='task' AND target_id=? AND action='cancelled'",
          )
          .get(reasonId) as { reason: string }
      ).reason,
    ).toBe("Não será mais necessário");
  });

  it("rolls back routine and activity changes if audit insertion fails", async () => {
    db.exec(`CREATE TRIGGER reject_routine_audit BEFORE INSERT ON household_audit
      WHEN NEW.target_kind='routine' AND NEW.action='created'
      BEGIN SELECT RAISE(FAIL, 'audit unavailable'); END;`);
    const failedRoutine = await app.inject({
      method: "POST",
      url: "/api/tasks/routines",
      payload: {
        title: "Rotina sem auditoria",
        frequency: "weekly",
        startsOn: todayInTimezone("America/Sao_Paulo"),
      },
    });
    expect(failedRoutine.statusCode).toBe(500);
    expect(
      (db.prepare("SELECT COUNT(*) n FROM task_routines").get() as { n: number })
        .n,
    ).toBe(0);
    db.exec("DROP TRIGGER reject_routine_audit");

    const routine = await app.inject({
      method: "POST",
      url: "/api/tasks/routines",
      payload: {
        title: "Rotina alterável",
        frequency: "weekly",
        startsOn: todayInTimezone("America/Sao_Paulo"),
      },
    });
    db.exec(`CREATE TRIGGER reject_routine_update_audit BEFORE INSERT ON household_audit
      WHEN NEW.target_kind='routine' AND NEW.action='updated'
      BEGIN SELECT RAISE(FAIL, 'audit unavailable'); END;`);
    const failedRoutineUpdate = await app.inject({
      method: "PATCH",
      url: `/api/tasks/routines/${routine.json().id}`,
      payload: { title: "Título alterado" },
    });
    expect(failedRoutineUpdate.statusCode).toBe(500);
    expect(
      (
        db
          .prepare("SELECT title FROM task_routines WHERE id=?")
          .get(routine.json().id) as { title: string }
      ).title,
    ).toBe("Rotina alterável");
    db.exec("DROP TRIGGER reject_routine_update_audit");

    db.exec(`CREATE TRIGGER reject_activity_create_audit BEFORE INSERT ON household_audit
      WHEN NEW.target_kind='activity' AND NEW.action='created'
      BEGIN SELECT RAISE(FAIL, 'audit unavailable'); END;`);
    const failedActivity = await app.inject({
      method: "POST",
      url: "/api/tasks/activities",
      payload: {
        title: "Atividade sem auditoria",
        performedByMemberId: creatorId,
        occurredOn: todayInTimezone("America/Sao_Paulo"),
      },
    });
    expect(failedActivity.statusCode).toBe(500);
    expect(
      (db.prepare("SELECT COUNT(*) n FROM task_activities").get() as { n: number })
        .n,
    ).toBe(0);
    db.exec("DROP TRIGGER reject_activity_create_audit");

    const activity = await app.inject({
      method: "POST",
      url: "/api/tasks/activities",
      payload: {
        title: "Atividade existente",
        performedByMemberId: creatorId,
        occurredOn: todayInTimezone("America/Sao_Paulo"),
      },
    });
    const activityId = activity.json().id as string;
    db.exec(`CREATE TRIGGER reject_activity_update_audit BEFORE INSERT ON household_audit
      WHEN NEW.target_kind='activity' AND NEW.action='updated'
      BEGIN SELECT RAISE(FAIL, 'audit unavailable'); END;`);
    const failedUpdate = await app.inject({
      method: "PATCH",
      url: `/api/tasks/activities/${activityId}`,
      payload: { title: "Título alterado" },
    });
    expect(failedUpdate.statusCode).toBe(500);
    expect(
      (
        db
          .prepare("SELECT title FROM task_activities WHERE id=?")
          .get(activityId) as { title: string }
      ).title,
    ).toBe("Atividade existente");
  });

  it("rolls back cancellation when its audit entry cannot be written", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks",
      payload: { title: "Não cancelar sem auditoria" },
    });
    const id = created.json().id as string;
    db.exec(`CREATE TRIGGER reject_task_cancel_audit BEFORE INSERT ON household_audit
      WHEN NEW.target_kind='task' AND NEW.action='cancelled'
      BEGIN SELECT RAISE(FAIL, 'audit unavailable'); END;`);
    const cancelled = await app.inject({
      method: "POST",
      url: `/api/tasks/${id}/cancel`,
      payload: { reason: "Teste de atomicidade" },
    });
    expect(cancelled.statusCode).toBe(500);
    expect(
      (
        db.prepare("SELECT status FROM tasks WHERE id=?").get(id) as {
          status: string;
        }
      ).status,
    ).toBe("todo");
  });

  it("archives a routine without deleting its generated history", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/tasks/routines",
      payload: {
        title: "Revisar despensa",
        frequency: "daily",
        startsOn: todayInTimezone("America/Sao_Paulo"),
        interval: 1,
      },
    });
    const id = created.json().id as string;
    await app.inject({ method: "GET", url: "/api/tasks" });
    const before = db
      .prepare("SELECT COUNT(*) value FROM tasks WHERE routine_id=?")
      .get(id) as { value: number };
    await app.inject({
      method: "PATCH",
      url: `/api/tasks/routines/${id}`,
      payload: { archived: true },
    });
    await app.inject({ method: "GET", url: "/api/tasks" });
    const after = db
      .prepare("SELECT COUNT(*) value FROM tasks WHERE routine_id=?")
      .get(id) as { value: number };
    expect(after.value).toBe(before.value);
    expect(
      (
        db
          .prepare("SELECT archived_at FROM task_routines WHERE id=?")
          .get(id) as { archived_at: string | null }
      ).archived_at,
    ).not.toBeNull();
  });
});
