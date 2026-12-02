import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router";
import { Check, CirclePlus, RotateCcw, X } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { Field, Input, Select, Textarea } from "../../components/ui/Field";
import { api } from "../../lib/api";
import { EntityFieldsPanel } from "../fields";
import { formatDate } from "../../lib/format";
import { useCatalog, useMembers, useLocalContext } from "../local-context/hooks";
import { tasksKey, useTasks } from "./hooks";
import type { ActivityDto, RoutineDto, TaskDto } from "../../../shared/tasks";
import { TaskCancelForm } from "./TaskCancelForm";
import "./tasks.css";

type Tab = "tarefas" | "rotinas" | "atividades";
const today = () => new Intl.DateTimeFormat("en-CA").format(new Date());
export function TasksPage() {
  const { t } = useTranslation("tasks");
  const query = useTasks(),
    data = query.data;
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState<Tab>(
    params.get("tab") === "atividades" || params.get("action") === "atividade"
      ? "atividades"
      : "tarefas",
  );
  const [form, setForm] = useState(
    params.get("action") === "novo" || params.get("action") === "atividade",
  );
  const [editing, setEditing] = useState<TaskDto | null>(null);
  const [editingActivity, setEditingActivity] = useState<ActivityDto | null>(
    null,
  );
  const [completingTask, setCompletingTask] = useState<TaskDto | null>(null);
  const [cancellingTask, setCancellingTask] = useState<TaskDto | null>(null);
  const [completionMemberId, setCompletionMemberId] = useState("");
  const [completionDate, setCompletionDate] = useState(today());
  const [noticeKey, setNoticeKey] = useState("");
  const client = useQueryClient();
  const { data: members = [] } = useMembers();
  const { data: catalog = [] } = useCatalog();
  const { data: localContext } = useLocalContext();
  const activeMembers = members.filter((x) => !x.archivedAt);
  const categories = catalog.filter(
    (x) => x.kind === "category" && !x.archivedAt,
  );
  const [draft, setDraft] = useState({
    title: "",
    description: "",
    categoryId: "",
    priority: "normal",
    dueOn: "",
    assignedMemberId: "",
    status: "todo",
    alertDays: "0",
    performedByMemberId: localContext?.context?.memberId ?? "",
    occurredOn: today(),
    frequency: "weekly",
    startsOn: today(),
    interval: "1",
    dayOfWeek: "0",
    dueDay: "1",
  });
  useEffect(() => {
    if (localContext?.context?.memberId)
      setDraft((d) => ({
        ...d,
        performedByMemberId: d.performedByMemberId || localContext.context!.memberId,
      }));
  }, [localContext]);
  useEffect(() => {
    const id = params.get("id");
    if (id && data) {
      const row = data.tasks.find((x) => x.id === id);
      if (row) {
        setEditing(row);
        setForm(true);
        setTab("tarefas");
      } else if (params.get("tab") === "atividades") {
        const activity = data.activities.find((x) => x.id === id);
        if (activity && !activity.taskId && !activity.invalidatedAt) {
          setEditingActivity(activity);
          setDraft((draft) => ({
            ...draft,
            title: activity.title,
            description: activity.description ?? "",
            categoryId: activity.categoryId ?? "",
            performedByMemberId: activity.performedByMemberId,
            occurredOn: activity.occurredOn,
          }));
          setForm(true);
        }
      }
    }
  }, [params, data]);
  const refresh = async () => {
    await client.invalidateQueries({ queryKey: tasksKey });
  };
  const saveTask = useMutation({
    mutationFn: (body: unknown) =>
      api(editing ? `/api/tasks/${editing.id}` : "/api/tasks", {
        method: editing ? "PATCH" : "POST",
        body,
      }),
    onSuccess: async () => {
      setNoticeKey(editing ? "notice.taskUpdated" : "notice.taskCreated");
      setForm(false);
      setEditing(null);
      await refresh();
    },
  });
  const saveRoutine = useMutation({
    mutationFn: (body: unknown) => api("/api/tasks/routines", { body }),
    onSuccess: async () => {
      setNoticeKey("notice.routineCreated");
      setForm(false);
      await refresh();
    },
  });
  const saveActivity = useMutation({
    mutationFn: (body: unknown) =>
      api(
        editingActivity
          ? `/api/tasks/activities/${editingActivity.id}`
          : "/api/tasks/activities",
        {
          method: editingActivity ? "PATCH" : "POST",
          body,
        },
      ),
    onSuccess: async () => {
      setNoticeKey("notice.activitySaved");
      setForm(false);
      setEditingActivity(null);
      await refresh();
    },
  });
  const changeTask = useMutation({
    mutationFn: ({
      id,
      action,
      body,
    }: {
      id: string;
      action: string;
      body?: unknown;
    }) =>
      api(`/api/tasks/${id}/${action}`, { method: "POST", body: body ?? {} }),
    onSuccess: async () => {
      setCompletingTask(null);
      setCancellingTask(null);
      await refresh();
    },
  });
  const switchTab = (next: Tab) => {
    setTab(next);
    setParams(
      (current) => {
        if (next === "atividades") current.set("tab", next);
        else current.delete("tab");
        return current;
      },
      { replace: true },
    );
  };
  const openForm = (kind: "task" | "activity" | "routine") => {
    setEditing(null);
    setEditingActivity(null);
    setDraft((d) => ({
      ...d,
      title: "",
      description: "",
      categoryId: "",
      priority: "normal",
      dueOn: "",
      assignedMemberId: "",
      status: "todo",
      alertDays: "0",
      performedByMemberId: localContext?.context?.memberId ?? "",
      occurredOn: today(),
      startsOn: today(),
    }));
    setForm(true);
    if (kind === "activity") switchTab("atividades");
    else if (kind === "routine") switchTab("rotinas");
  };
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const base = {
      title: draft.title,
      description: draft.description || null,
      categoryId: draft.categoryId || null,
      priority: draft.priority,
      alertDays: Number(draft.alertDays),
    };
    if (tab === "atividades") {
      saveActivity.mutate({
        ...base,
        performedByMemberId: draft.performedByMemberId,
        occurredOn: draft.occurredOn,
      });
      return;
    }
    if (tab === "rotinas") {
      saveRoutine.mutate({
        ...base,
        frequency: draft.frequency,
        startsOn: draft.startsOn,
        interval: Number(draft.interval),
        dayOfWeek:
          draft.frequency === "weekly" ? Number(draft.dayOfWeek) : null,
        dueDay: draft.frequency === "monthly" ? Number(draft.dueDay) : null,
        assignedMemberId: draft.assignedMemberId || null,
      });
      return;
    }
    saveTask.mutate({
      ...base,
      dueOn: draft.dueOn || null,
      assignedMemberId: draft.assignedMemberId || null,
      status: draft.status,
    });
  };
  const tasks = data?.tasks ?? [],
    activities = (data?.activities ?? []).filter((x) => !x.invalidatedAt);
  const shownTasks = tasks.filter((task) => {
    if (
      params.get("status") === "abertas" &&
      !["todo", "doing"].includes(task.status)
    )
      return false;
    if (params.get("atrasadas") === "1" && !task.overdue) return false;
    return true;
  });
  const actionError =
    saveTask.error ??
    saveRoutine.error ??
    saveActivity.error ??
    changeTask.error;
  if (query.isLoading)
    return (
      <div className="content-wrap">
        <p>{t("page.loading")}</p>
      </div>
    );
  if (query.error)
    return (
      <div className="content-wrap">
        <h1>{t("page.title")}</h1>
        <p role="alert">
          {t("page.loadError")}
        </p>
        <Button variant="secondary" busy={query.isFetching} onClick={() => void query.refetch()}>
          {query.isFetching ? t("page.loading") : t("page.retry")}
        </Button>
      </div>
    );
  return (
    <div className="content-wrap pantry-page">
      <div className="page-heading pantry-heading">
        <div>
          <h1>{t("page.title")}</h1>
          <p>{t("page.description")}</p>
        </div>
        <Button
          onClick={() =>
            openForm(
              tab === "atividades"
                ? "activity"
                : tab === "rotinas"
                  ? "routine"
                  : "task",
            )
          }
        >
          <CirclePlus size={16} />{" "}
          {tab === "atividades"
            ? t("action.logActivity")
            : tab === "rotinas"
              ? t("action.newRoutine")
              : t("action.newTask")}
        </Button>
      </div>
      <nav className="pantry-nav" aria-label={t("tabs.label")}>
        {(
          [
            ["tarefas", "tabs.tasks"],
            ["rotinas", "tabs.routines"],
            ["atividades", "tabs.activities"],
          ] as [Tab, string][]
        ).map(([key, label]) => (
          <button
            key={key}
            className={tab === key ? "is-current" : ""}
            onClick={() => switchTab(key)}
          >
            {t(label)}
          </button>
        ))}
      </nav>
      {noticeKey && (
        <p className="pantry-message" role="status">
          {t(noticeKey)}
        </p>
      )}
      {actionError && (
        <p className="pantry-message is-error" role="alert">
          {actionError instanceof Error
            ? actionError.message
            : t("error.actionFailed")}
        </p>
      )}
      {form && (
        <form className="pantry-form" onSubmit={submit}>
          <h2>
            {tab === "atividades"
              ? editingActivity
                ? t("form.editStandaloneActivity")
                : t("form.logCompletedActivity")
              : tab === "rotinas"
                ? t("form.scheduleRoutine")
                : editing
                  ? t("form.editTask")
                  : t("form.createTask")}
          </h2>
          <div className="form-grid">
            <Field label={tab === "atividades" ? t("field.activity") : t("field.title")}>
              <Input
                required
                autoFocus
                maxLength={180}
                value={draft.title}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                placeholder={t("placeholder.activity")}
              />
            </Field>
            <Field label={t("field.category")}>
              <Select
                value={draft.categoryId}
                onChange={(e) =>
                  setDraft({ ...draft, categoryId: e.target.value })
                }
              >
                <option value="">{t("option.noCategory")}</option>
                {categories.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </Select>
            </Field>
            {tab !== "atividades" && (
              <Field label={t("field.assignee")}>
                <Select
                  value={draft.assignedMemberId}
                  onChange={(e) =>
                    setDraft({ ...draft, assignedMemberId: e.target.value })
                  }
                >
                  <option value="">{t("option.noAssignee")}</option>
                  {activeMembers.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            {tab === "tarefas" && (
              <>
                <Field label={t("field.dueDate")}>
                  <Input
                    type="date"
                    value={draft.dueOn}
                    onChange={(e) =>
                      setDraft({ ...draft, dueOn: e.target.value })
                    }
                  />
                </Field>
                <Field label={t("field.priority")}>
                  <Select
                    value={draft.priority}
                    onChange={(e) =>
                      setDraft({ ...draft, priority: e.target.value })
                    }
                  >
                    <option value="low">{t("priority.low")}</option>
                    <option value="normal">{t("priority.normal")}</option>
                    <option value="high">{t("priority.high")}</option>
                  </Select>
                </Field>
                <Field label={t("field.status")}>
                  <Select
                    value={draft.status}
                    onChange={(e) =>
                      setDraft({ ...draft, status: e.target.value })
                    }
                  >
                    <option value="todo">{t("status.todo")}</option>
                    <option value="doing">{t("status.doing")}</option>
                  </Select>
                </Field>
              </>
            )}
            {tab === "rotinas" && (
              <>
                <Field label={t("field.frequency")}>
                  <Select
                    value={draft.frequency}
                    onChange={(e) =>
                      setDraft({ ...draft, frequency: e.target.value })
                    }
                  >
                    <option value="daily">{t("frequency.daily")}</option>
                    <option value="weekly">{t("frequency.weekly")}</option>
                    <option value="monthly">{t("frequency.monthly")}</option>
                  </Select>
                </Field>
                <Field label={t("field.startDate")}>
                  <Input
                    required
                    type="date"
                    value={draft.startsOn}
                    onChange={(e) =>
                      setDraft({ ...draft, startsOn: e.target.value })
                    }
                  />
                </Field>
              <Field label={t("field.interval")}>
                  <Input
                    type="number"
                    min="1"
                    max="365"
                    value={draft.interval}
                    onChange={(e) =>
                      setDraft({ ...draft, interval: e.target.value })
                    }
                  />
                </Field>
                {draft.frequency === "weekly" && (
                  <Field label={t("field.dayOfWeek")}>
                    <Select
                      value={draft.dayOfWeek}
                      onChange={(e) =>
                        setDraft({ ...draft, dayOfWeek: e.target.value })
                      }
                    >
                      {[
                        "weekdays.sunday",
                        "weekdays.monday",
                        "weekdays.tuesday",
                        "weekdays.wednesday",
                        "weekdays.thursday",
                        "weekdays.friday",
                        "weekdays.saturday",
                      ].map((key, i) => (
                        <option key={key} value={i}>
                          {t(key)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                )}
                {draft.frequency === "monthly" && (
                  <Field label={t("field.dayOfMonth")}>
                    <Input
                      type="number"
                      min="1"
                      max="31"
                      value={draft.dueDay}
                      onChange={(e) =>
                        setDraft({ ...draft, dueDay: e.target.value })
                      }
                    />
                  </Field>
                )}
              </>
            )}
            {tab === "atividades" && (
              <>
                <Field label={t("field.performedBy")}>
                  <Select
                    required
                    value={draft.performedByMemberId}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        performedByMemberId: e.target.value,
                      })
                    }
                  >
                    {activeMembers.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label={t("field.actualDate")}>
                  <Input
                    required
                    type="date"
                    value={draft.occurredOn}
                    onChange={(e) =>
                      setDraft({ ...draft, occurredOn: e.target.value })
                    }
                  />
                </Field>
              </>
            )}
            <Field label={t("field.description")}>
              <Textarea
                rows={3}
                maxLength={4000}
                value={draft.description}
                onChange={(e) =>
                  setDraft({ ...draft, description: e.target.value })
                }
                placeholder={t("placeholder.description")}
              />
            </Field>
            {tab !== "atividades" && (
              <Field label={t("field.alertDays")}>
                <Input
                  type="number"
                  min="0"
                  max="365"
                  value={draft.alertDays}
                  onChange={(e) =>
                    setDraft({ ...draft, alertDays: e.target.value })
                  }
                />
              </Field>
            )}
          </div>
          {editing ? <EntityFieldsPanel scope="task" recordId={editing.id} /> : <p className="field-hint">{t("form.additionalFieldsAfterSave")}</p>}
          <div className="form-actions">
            <Button
              type="submit"
              busy={
                saveTask.isPending ||
                saveRoutine.isPending ||
                saveActivity.isPending
              }
            >
              {editing || editingActivity ? t("action.saveChanges") : t("action.save")}
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                setForm(false);
                setEditing(null);
                setEditingActivity(null);
                setParams(
                  (current) => {
                    current.delete("action");
                    current.delete("id");
                    return current;
                  },
                  { replace: true },
                );
              }}
            >
              <X size={15} /> {t("action.close")}
            </Button>
          </div>
        </form>
      )}
      {completingTask && (
        <form
          className="pantry-form"
          onSubmit={(event) => {
            event.preventDefault();
            changeTask.mutate({
              id: completingTask.id,
              action: "complete",
              body: { performedByMemberId: completionMemberId, occurredOn: completionDate },
            });
          }}
        >
          <h2>{t("form.registerCompletion")}</h2>
          <p className="muted">{completingTask.title}</p>
          <div className="form-grid">
            <Field label={t("field.performedBy")}>
              <Select required value={completionMemberId} onChange={(event) => setCompletionMemberId(event.target.value)}>
                {activeMembers.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
              </Select>
            </Field>
            <Field label={t("field.actualDate")}>
              <Input required type="date" value={completionDate} onChange={(event) => setCompletionDate(event.target.value)} />
            </Field>
          </div>
          <div className="form-actions">
            <Button type="submit" busy={changeTask.isPending}>{t("action.confirmCompletion")}</Button>
            <Button variant="secondary" onClick={() => setCompletingTask(null)}>{t("action.back")}</Button>
          </div>
        </form>
      )}
      {cancellingTask && (
        <TaskCancelForm
          title={cancellingTask.title}
          busy={changeTask.isPending}
          onConfirm={(reason) => changeTask.mutate({
            id: cancellingTask.id,
            action: "cancel",
            body: reason ? { reason } : {},
          })}
          onBack={() => setCancellingTask(null)}
        />
      )}
      {tab === "tarefas" && (
        <div className="task-list">
          {shownTasks.length ? (
            shownTasks.map((task) => (
              <TaskRow
                key={task.id}
                task={task}
                onComplete={() => {
                  setCompletingTask(task);
                  setCompletionMemberId(localContext?.context?.memberId ?? activeMembers[0]?.id ?? "");
                  setCompletionDate(today());
                }}
                onReopen={() =>
                  changeTask.mutate({ id: task.id, action: "reopen" })
                }
                onCancel={() => {
                  setCancellingTask(task);
                }}
                onEdit={() => {
                  setEditing(task);
                  setDraft((d) => ({
                    ...d,
                    title: task.title,
                    description: task.description ?? "",
                    categoryId: task.categoryId ?? "",
                    priority: task.priority,
                    dueOn: task.dueOn ?? "",
                    assignedMemberId: task.assignedMemberId ?? "",
                    status: task.status,
                    alertDays: String(task.alertDays),
                  }));
                  setForm(true);
                }}
              />
            ))
          ) : (
            <p className="pantry-empty">
              <strong>
                {tasks.length
                  ? t("empty.tasksFilteredTitle")
                  : t("empty.tasksTitle")}
              </strong>
              <span>
                {tasks.length
                  ? t("empty.tasksFilteredDescription")
                  : t("empty.tasksDescription")}
              </span>
            </p>
          )}
        </div>
      )}
      {tab === "rotinas" && (
        <div className="task-list">
          {(data?.routines ?? []).map((routine: RoutineDto) => (
            <article className="task-row" key={routine.id}>
              <div>
                <h2>{routine.title}</h2>
                <p>
                  {routine.frequency === "daily"
                    ? t("routine.everyDay")
                    : routine.frequency === "weekly"
                    ? t("routine.everyWeek")
                      : t("routine.everyMonth")} {t("routine.since", { date: formatDate(routine.startsOn) })} ·{" "}
                  {routine.assignedMemberName ?? t("option.noAssignee")}
                </p>
              </div>
              <Button
                variant="secondary"
                onClick={() =>
                  api(`/api/tasks/routines/${routine.id}`, {
                    method: "PATCH",
                    body: { archived: !routine.archivedAt },
                  }).then(refresh)
                }
              >
                {routine.archivedAt ? t("action.restore") : t("action.archive")}
              </Button>
            </article>
          ))}
          {!data?.routines.length && (
            <p className="pantry-empty">
              <strong>{t("empty.routinesTitle")}</strong>
              <span>
                {t("empty.routinesDescription")}
              </span>
            </p>
          )}
        </div>
      )}
      {tab === "atividades" && (
        <div className="task-list">
          {activities.length ? (
            activities.map((activity) => (
              <article className="task-row" key={activity.id}>
                <div>
                  <h2>{activity.title}</h2>
                  <p>
                    {formatDate(activity.occurredOn)} · {t("activity.performedBy")}{" "}
                    {activity.performedByMemberName}
                    {activity.taskId
                      ? ` · ${t("activity.task")}: ${activity.taskTitle ?? t("status.done")}`
                      : ` · ${t("activity.standalone")}`}
                  </p>
                  {activity.description && <p>{activity.description}</p>}
                </div>
                {!activity.taskId && (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setEditingActivity(activity);
                      setDraft((draft) => ({
                        ...draft,
                        title: activity.title,
                        description: activity.description ?? "",
                        categoryId: activity.categoryId ?? "",
                        performedByMemberId: activity.performedByMemberId,
                        occurredOn: activity.occurredOn,
                      }));
                      setForm(true);
                    }}
                  >
                    {t("action.edit")}
                  </Button>
                )}
              </article>
            ))
          ) : (
            <p className="pantry-empty">
              <strong>{t("empty.activitiesTitle")}</strong>
              <span>
                {t("empty.activitiesDescription")}
              </span>
            </p>
          )}
        </div>
      )}
    </div>
  );
}
function TaskRow({
  task,
  onComplete,
  onReopen,
  onCancel,
  onEdit,
}: {
  task: TaskDto;
  onComplete: () => void;
  onReopen: () => void;
  onCancel: () => void;
  onEdit: () => void;
}) {
  const { t } = useTranslation("tasks");
  return (
    <article className={`task-row ${task.overdue ? "is-overdue" : ""}`}>
      <div className="task-copy">
        <h2>{task.title}</h2>
        <p>
          {task.status === "todo"
            ? t("status.todo")
            : task.status === "doing"
              ? t("status.doing")
              : task.status === "done"
                ? t("status.doneOn", { date: formatDate(task.completedOn ?? "") })
                : t("status.cancelled")}
          {task.dueOn ? ` · ${t("task.due", { date: formatDate(task.dueOn) })}` : ""}
          {task.assignedMemberName ? ` · ${task.assignedMemberName}` : ""}
          {task.categoryName ? ` · ${task.categoryName}` : ""}
        </p>
        {task.description && <p>{task.description}</p>}
      </div>
      <div className="task-actions">
        {task.status === "done" ? (
          <Button variant="secondary" onClick={onReopen}>
            <RotateCcw size={15} /> {t("action.reopen")}
          </Button>
        ) : task.status === "cancelled" ? null : (
          <>
            <Button variant="secondary" onClick={onEdit}>
              {t("action.edit")}
            </Button>
            <Button onClick={onComplete}>
              <Check size={15} /> {t("action.complete")}
            </Button>
            <Button
              variant="quiet"
              aria-label={t("action.cancelTask")}
              onClick={onCancel}
            >
              <X size={15} />
            </Button>
          </>
        )}
      </div>
    </article>
  );
}
