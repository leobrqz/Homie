import type { FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  addDays,
  addMonths,
  civilDateSchema,
  todayInTimezone,
} from "../../shared/dates.js";
import {
  activityInputSchema,
  routineInputSchema,
  taskInputSchema,
} from "../../shared/tasks.js";
import type { RouteContext } from "../core/context.js";
import { ApiError } from "../core/errors.js";
import { writeAudit } from "../core/audit.js";

const now = () => new Date().toISOString();
type RoutineRow = {
  id: string;
  frequency: string;
  starts_on: string;
  day_of_week: number | null;
  interval: number;
  due_day: number | null;
  title: string;
  description: string | null;
  category_id: string | null;
  priority: string;
  assigned_member_id: string | null;
  alert_days: number;
  created_by_member_id: string;
  archived_at: string | null;
};
type TaskRow = {
  id: string;
  status: string;
  title: string;
  description: string | null;
  category_id: string | null;
};
type ActivityRow = { task_id: string | null };
const parse = <T>(schema: z.ZodType<T>, value: unknown): T => {
  const result = schema.safeParse(value);
  if (!result.success)
    throw new ApiError(
      400,
      "invalid_input",
      result.error.issues[0]?.message ?? "Confira os campos informados.",
    );
  return result.data;
};
const member = (
  ctx: RouteContext,
  householdId: string,
  id: string | null | undefined,
) => {
  if (
    id &&
    !ctx.db
      .prepare("SELECT 1 FROM members WHERE id=? AND household_id=?")
      .get(id, householdId)
  )
    throw new ApiError(
      400,
      "invalid_member",
      "Morador não pertence a esta casa.",
    );
};
const category = (
  ctx: RouteContext,
  householdId: string,
  id: string | null | undefined,
) => {
  if (
    id &&
    !ctx.db
      .prepare(
        "SELECT 1 FROM catalog_entries WHERE id=? AND household_id=? AND kind='category'",
      )
      .get(id, householdId)
  )
    throw new ApiError(
      400,
      "invalid_category",
      "Categoria não pertence a esta casa.",
    );
};
const ownedTask = (ctx: RouteContext, householdId: string, id: string) => {
  const task = ctx.db
    .prepare("SELECT * FROM tasks WHERE id=? AND household_id=?")
    .get(id, householdId) as TaskRow | undefined;
  if (!task) throw new ApiError(404, "not_found", "Tarefa não encontrada.");
  return task;
};
const occurrenceDate = (routine: RoutineRow, period: string) => {
  if (routine.frequency === "daily") return period;
  if (routine.frequency === "weekly")
    return addDays(period, Math.min(6, Number(routine.day_of_week ?? 0)));
  return addMonths(period, 0, Number(routine.due_day ?? 1));
};
function materialize(ctx: RouteContext, householdId: string, timezone: string) {
  const today = todayInTimezone(timezone);
  const through = addDays(today, 30);
  const routines = ctx.db
    .prepare(
      "SELECT * FROM task_routines WHERE household_id=? AND archived_at IS NULL",
    )
    .all(householdId) as RoutineRow[];
  const insert = ctx.db
    .prepare(`INSERT OR IGNORE INTO tasks(id,household_id,routine_id,period_key,title,description,category_id,priority,status,due_on,assigned_member_id,alert_days,created_at,created_by_member_id)
    VALUES(?,?,?,?,?,?,?,?,'todo',?,?,?,?,?)`);
  for (const routine of routines) {
    let date = routine.starts_on as string;
    let guard = 0;
    while (date <= through && guard++ < 5000) {
      const days = Math.floor(
        (Date.parse(`${date}T00:00:00Z`) -
          Date.parse(`${routine.starts_on}T00:00:00Z`)) /
          86400000,
      );
      let due: string | null = null;
      if (routine.frequency === "daily" && days % routine.interval === 0)
        due = date;
      if (
        routine.frequency === "weekly" &&
        Math.floor(days / 7) % routine.interval === 0 &&
        new Date(`${date}T00:00:00Z`).getUTCDay() ===
          Number(routine.day_of_week ?? 0)
      )
        due = date;
      if (routine.frequency === "monthly") {
        const monthDiff =
          (Number(date.slice(0, 4)) - Number(routine.starts_on.slice(0, 4))) *
            12 +
          Number(date.slice(5, 7)) -
          Number(routine.starts_on.slice(5, 7));
        if (
          monthDiff % routine.interval === 0 &&
          date === occurrenceDate(routine, date.slice(0, 7) + "-01")
        )
          due = date;
      }
      if (due)
        insert.run(
          randomUUID(),
          householdId,
          routine.id,
          due,
          routine.title,
          routine.description,
          routine.category_id,
          routine.priority,
          due,
          routine.assigned_member_id,
          routine.alert_days,
          now(),
          routine.created_by_member_id,
        );
      date = addDays(date, 1);
    }
  }
}
const taskQuery = `SELECT t.id,t.title,t.description,t.category_id categoryId,c.name categoryName,t.priority,t.status,t.due_on dueOn,t.assigned_member_id assignedMemberId,a.name assignedMemberName,t.alert_days alertDays,t.created_at createdAt,t.created_by_member_id createdByMemberId,cr.name createdByMemberName,t.completed_on completedOn,t.completed_by_member_id completedByMemberId,cb.name completedByMemberName,t.routine_id routineId,t.period_key periodKey FROM tasks t LEFT JOIN catalog_entries c ON c.id=t.category_id LEFT JOIN members a ON a.id=t.assigned_member_id LEFT JOIN members cr ON cr.id=t.created_by_member_id LEFT JOIN members cb ON cb.id=t.completed_by_member_id`;
const routineQuery = `SELECT r.id,r.title,r.description,r.category_id categoryId,r.priority,r.frequency,r.starts_on startsOn,r.interval,r.day_of_week dayOfWeek,r.due_day dueDay,r.assigned_member_id assignedMemberId,m.name assignedMemberName,r.alert_days alertDays,r.archived_at archivedAt FROM task_routines r LEFT JOIN members m ON m.id=r.assigned_member_id`;
const activityQuery = `SELECT a.id,a.task_id taskId,t.title taskTitle,a.title,a.description,a.category_id categoryId,c.name categoryName,a.performed_by_member_id performedByMemberId,p.name performedByMemberName,a.occurred_on occurredOn,a.created_at createdAt,a.created_by_member_id createdByMemberId,cr.name createdByMemberName,a.invalidated_at invalidatedAt FROM task_activities a LEFT JOIN tasks t ON t.id=a.task_id LEFT JOIN catalog_entries c ON c.id=a.category_id LEFT JOIN members p ON p.id=a.performed_by_member_id LEFT JOIN members cr ON cr.id=a.created_by_member_id`;
export function registerTaskRoutes(
  app: FastifyInstance,
  context: RouteContext,
) {
  app.get("/api/tasks", async (request) => {
    const s = context.requireActor(request);
    materialize(context, s.householdId, s.timezone);
    const today = todayInTimezone(s.timezone);
    const tasks = (
      context.db
        .prepare(
          `${taskQuery} WHERE t.household_id=? ORDER BY CASE t.status WHEN 'todo' THEN 0 WHEN 'doing' THEN 1 WHEN 'done' THEN 2 ELSE 3 END, t.due_on IS NULL,t.due_on,t.created_at DESC`,
        )
        .all(s.householdId) as { status: string; dueOn: string | null }[]
    ).map((row) => ({
      ...row,
      overdue:
        row.status !== "done" &&
        row.status !== "cancelled" &&
        !!row.dueOn &&
        row.dueOn < today,
    }));
    const routines = context.db
      .prepare(
        `${routineQuery} WHERE r.household_id=? ORDER BY r.archived_at IS NOT NULL,r.title`,
      )
      .all(s.householdId);
    const activities = context.db
      .prepare(
        `${activityQuery} WHERE a.household_id=? ORDER BY a.occurred_on DESC,a.created_at DESC LIMIT 500`,
      )
      .all(s.householdId);
    return { tasks, routines, activities };
  });
  app.post("/api/tasks", async (request, reply) => {
    const s = context.requireActor(request),
      d = parse(taskInputSchema, request.body),
      id = randomUUID(),
      t = now();
    category(context, s.householdId, d.categoryId);
    member(context, s.householdId, d.assignedMemberId);
    if (d.status === "done")
      throw new ApiError(
        409,
        "use_complete",
        "Use a ação de conclusão para informar executor e data efetiva.",
      );
    if (d.status === "cancelled")
      throw new ApiError(
        409,
        "use_cancel",
        "Use a ação de cancelamento para registrar o motivo.",
      );
    context.db.transaction(() => {
      context.db
        .prepare(
          `INSERT INTO tasks(id,household_id,title,description,category_id,priority,status,due_on,assigned_member_id,alert_days,created_at,created_by_member_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
        )
        .run(
          id,
          s.householdId,
          d.title,
          d.description ?? null,
          d.categoryId ?? null,
          d.priority,
          d.status ?? "todo",
          d.dueOn ?? null,
          d.assignedMemberId ?? null,
          d.alertDays,
          t,
          s.memberId,
        );
      writeAudit(context.db, {
        householdId: s.householdId,
        targetKind: "task",
        targetId: id,
        action: "created",
        memberId: s.memberId,
      });
    })();
    reply.code(201);
    return context.db
      .prepare(`${taskQuery} WHERE t.id=? AND t.household_id=?`)
      .get(id, s.householdId);
  });
  app.patch("/api/tasks/:id", async (request) => {
    const s = context.requireActor(request),
      id = (request.params as { id: string }).id,
      d = parse(taskInputSchema.partial(), request.body);
    const result = context.db.transaction(() => {
      const current = ownedTask(context, s.householdId, id);
      category(context, s.householdId, d.categoryId);
      member(context, s.householdId, d.assignedMemberId);
      const status = d.status ?? current.status;
      if (status === "done")
        throw new ApiError(
          409,
          "use_complete",
          "Use a ação de conclusão para informar executor e data efetiva.",
        );
      if (d.status === "cancelled")
        throw new ApiError(
          409,
          "use_cancel",
          "Use a ação de cancelamento para registrar o motivo.",
        );
      const cols: Record<string, string> = {
        title: "title",
        description: "description",
        categoryId: "category_id",
        priority: "priority",
        dueOn: "due_on",
        assignedMemberId: "assigned_member_id",
        alertDays: "alert_days",
        status: "status",
      };
      const sets: string[] = [],
        args: unknown[] = [];
      const values = d as unknown as Record<string, unknown>;
      for (const [key, col] of Object.entries(cols))
        if (values[key] !== undefined) {
          sets.push(`${col}=?`);
          args.push(values[key] ?? null);
        }
      if (sets.length)
        context.db
          .prepare(
            `UPDATE tasks SET ${sets.join(",")} WHERE id=? AND household_id=?`,
          )
          .run(...args, id, s.householdId);
      writeAudit(context.db, {
        householdId: s.householdId,
        targetKind: "task",
        targetId: id,
        action: "updated",
        memberId: s.memberId,
        details: d,
      });
      return context.db
        .prepare(`${taskQuery} WHERE t.id=? AND t.household_id=?`)
        .get(id, s.householdId);
    });
    return result();
  });
  app.post("/api/tasks/:id/complete", async (request) => {
    const s = context.requireActor(request),
      id = (request.params as { id: string }).id;
    const d = parse(
      z.object({
        performedByMemberId: z.string().min(1),
        occurredOn: civilDateSchema,
      }),
      request.body,
    );
    return context.db.transaction(() => {
      const task = ownedTask(context, s.householdId, id);
      member(context, s.householdId, d.performedByMemberId);
      if (task.status === "cancelled")
        throw new ApiError(
          409,
          "task_cancelled",
          "Reative a tarefa antes de concluí-la.",
        );
      if (task.status === "done")
        throw new ApiError(
          409,
          "already_done",
          "Esta tarefa já foi concluída.",
        );
      const activityId = randomUUID(),
        t = now();
      context.db
        .prepare(
          "INSERT INTO task_activities(id,household_id,task_id,title,description,category_id,performed_by_member_id,occurred_on,created_at,created_by_member_id) VALUES(?,?,?,?,?,?,?,?,?,?)",
        )
        .run(
          activityId,
          s.householdId,
          id,
          task.title,
          task.description,
          task.category_id,
          d.performedByMemberId,
          d.occurredOn,
          t,
          s.memberId,
        );
      context.db
        .prepare(
          "UPDATE tasks SET status='done',completed_on=?,completed_by_member_id=? WHERE id=? AND household_id=?",
        )
        .run(d.occurredOn, d.performedByMemberId, id, s.householdId);
      writeAudit(context.db, {
        householdId: s.householdId,
        targetKind: "task",
        targetId: id,
        action: "completed",
        memberId: s.memberId,
        details: {
          activityId,
          performedByMemberId: d.performedByMemberId,
          occurredOn: d.occurredOn,
        },
      });
      return { id: activityId, taskId: id, occurredOn: d.occurredOn };
    })();
  });
  app.post("/api/tasks/:id/reopen", async (request) => {
    const s = context.requireActor(request),
      id = (request.params as { id: string }).id;
    return context.db.transaction(() => {
      const task = ownedTask(context, s.householdId, id);
      if (task.status !== "done")
        throw new ApiError(409, "not_done", "A tarefa não está concluída.");
      const activity = context.db
        .prepare(
          "SELECT id FROM task_activities WHERE task_id=? AND invalidated_at IS NULL ORDER BY created_at DESC LIMIT 1",
        )
        .get(id) as { id: string } | undefined;
      if (activity)
        context.db
          .prepare(
            "UPDATE task_activities SET invalidated_at=?,invalidated_by_member_id=? WHERE id=?",
          )
          .run(now(), s.memberId, activity.id);
      context.db
        .prepare(
          "UPDATE tasks SET status='todo',completed_on=NULL,completed_by_member_id=NULL WHERE id=?",
        )
        .run(id);
      writeAudit(context.db, {
        householdId: s.householdId,
        targetKind: "task",
        targetId: id,
        action: "reopened",
        memberId: s.memberId,
        details: { invalidatedActivityId: activity?.id ?? null },
      });
      return {
        id,
        status: "todo",
        invalidatedActivityId: activity?.id ?? null,
      };
    })();
  });
  app.post("/api/tasks/:id/cancel", async (request) => {
    const s = context.requireActor(request),
      id = (request.params as { id: string }).id,
      reason = parse(
        z.object({ reason: z.string().trim().min(1).max(500) }),
        request.body,
      );
    return context.db.transaction(() => {
      const task = ownedTask(context, s.householdId, id);
      if (task.status === "done")
        throw new ApiError(
          409,
          "task_done",
          "Reabra a tarefa antes de cancelá-la.",
        );
      context.db
        .prepare("UPDATE tasks SET status='cancelled' WHERE id=? AND household_id=?")
        .run(id, s.householdId);
      writeAudit(context.db, {
        householdId: s.householdId,
        targetKind: "task",
        targetId: id,
        action: "cancelled",
        memberId: s.memberId,
        reason: reason.reason,
      });
      return { id, status: "cancelled" };
    }).immediate();
  });
  app.post("/api/tasks/routines", async (request, reply) => {
    const s = context.requireActor(request),
      d = parse(routineInputSchema, request.body),
      id = randomUUID(),
      t = now();
    category(context, s.householdId, d.categoryId);
    member(context, s.householdId, d.assignedMemberId);
    context.db.transaction(() => {
      context.db
        .prepare(
          `INSERT INTO task_routines(id,household_id,title,description,category_id,priority,frequency,starts_on,interval,day_of_week,due_day,assigned_member_id,alert_days,created_at,created_by_member_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        )
        .run(
          id,
          s.householdId,
          d.title,
          d.description ?? null,
          d.categoryId ?? null,
          d.priority,
          d.frequency,
          d.startsOn,
          d.interval,
          d.dayOfWeek ?? null,
          d.dueDay ?? null,
          d.assignedMemberId ?? null,
          d.alertDays,
          t,
          s.memberId,
        );
      writeAudit(context.db, {
        householdId: s.householdId,
        targetKind: "routine",
        targetId: id,
        action: "created",
        memberId: s.memberId,
      });
    }).immediate();
    reply.code(201);
    return { id, ...d, archivedAt: null };
  });
  app.patch("/api/tasks/routines/:id", async (request) => {
    const s = context.requireActor(request),
      id = (request.params as { id: string }).id,
      d = parse(
        routineInputSchema
          .partial()
          .extend({ archived: z.boolean().optional() }),
        request.body,
      );
    return context.db.transaction(() => {
      const current = context.db
        .prepare("SELECT * FROM task_routines WHERE id=? AND household_id=?")
        .get(id, s.householdId) as RoutineRow | undefined;
    if (!current)
      throw new ApiError(404, "not_found", "Rotina não encontrada.");
    category(context, s.householdId, d.categoryId);
    member(context, s.householdId, d.assignedMemberId);
    const cols: Record<string, string> = {
      title: "title",
      description: "description",
      categoryId: "category_id",
      priority: "priority",
      frequency: "frequency",
      startsOn: "starts_on",
      interval: "interval",
      dayOfWeek: "day_of_week",
      dueDay: "due_day",
      assignedMemberId: "assigned_member_id",
      alertDays: "alert_days",
    };
    const sets: string[] = [],
      args: unknown[] = [];
    const values = d as unknown as Record<string, unknown>;
    for (const [key, col] of Object.entries(cols))
      if (values[key] !== undefined) {
        sets.push(`${col}=?`);
        args.push(values[key] ?? null);
      }
    if (d.archived !== undefined) {
      sets.push("archived_at=?");
      args.push(d.archived ? now() : null);
    }
    if (sets.length)
      context.db
        .prepare(`UPDATE task_routines SET ${sets.join(",")} WHERE id=?`)
        .run(...args, id);
    writeAudit(context.db, {
      householdId: s.householdId,
      targetKind: "routine",
      targetId: id,
      action: d.archived ? "archived" : "updated",
      memberId: s.memberId,
      details: d,
    });
    return context.db
      .prepare(`${routineQuery} WHERE r.id=? AND r.household_id=?`)
      .get(id, s.householdId);
    }).immediate();
  });
  app.post("/api/tasks/activities", async (request, reply) => {
    const s = context.requireActor(request),
      d = parse(activityInputSchema, request.body);
    category(context, s.householdId, d.categoryId);
    member(context, s.householdId, d.performedByMemberId);
    const id = randomUUID(),
      t = now();
    context.db.transaction(() => {
      context.db
        .prepare(
          "INSERT INTO task_activities(id,household_id,title,description,category_id,performed_by_member_id,occurred_on,created_at,created_by_member_id) VALUES(?,?,?,?,?,?,?,?,?)",
        )
        .run(
          id,
          s.householdId,
          d.title,
          d.description ?? null,
          d.categoryId ?? null,
          d.performedByMemberId,
          d.occurredOn,
          t,
          s.memberId,
        );
      writeAudit(context.db, {
        householdId: s.householdId,
        targetKind: "activity",
        targetId: id,
        action: "created",
        memberId: s.memberId,
      });
    }).immediate();
    reply.code(201);
    return {
      id,
      ...d,
      createdAt: t,
      createdByMemberId: s.memberId,
      invalidatedAt: null,
    };
  });
  app.patch("/api/tasks/activities/:id", async (request) => {
    const s = context.requireActor(request),
      id = (request.params as { id: string }).id,
      d = parse(activityInputSchema.partial(), request.body);
    return context.db.transaction(() => {
      const row = context.db
        .prepare("SELECT * FROM task_activities WHERE id=? AND household_id=?")
        .get(id, s.householdId) as ActivityRow | undefined;
    if (!row) throw new ApiError(404, "not_found", "Atividade não encontrada.");
    if (row.task_id)
      throw new ApiError(
        409,
        "linked_activity",
        "Edite a tarefa vinculada ou reabra sua conclusão.",
      );
    category(context, s.householdId, d.categoryId);
    member(context, s.householdId, d.performedByMemberId);
    const cols: Record<string, string> = {
        title: "title",
        description: "description",
        categoryId: "category_id",
        performedByMemberId: "performed_by_member_id",
        occurredOn: "occurred_on",
      },
      sets: string[] = [],
      args: unknown[] = [];
    const values = d as unknown as Record<string, unknown>;
    for (const [key, col] of Object.entries(cols))
      if (values[key] !== undefined) {
        sets.push(`${col}=?`);
        args.push(values[key] ?? null);
      }
    if (sets.length)
      context.db
        .prepare(
          `UPDATE task_activities SET ${sets.join(",")} WHERE id=? AND household_id=?`,
        )
        .run(...args, id, s.householdId);
    writeAudit(context.db, {
      householdId: s.householdId,
      targetKind: "activity",
      targetId: id,
      action: "updated",
      memberId: s.memberId,
      details: d,
    });
    return { id, ...row, ...d };
    }).immediate();
  });
}
