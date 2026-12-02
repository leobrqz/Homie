import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router";
import { addDays, todayInTimezone } from "../../../shared/dates";
import { getAppLocale } from "../../i18n";
import { formatDate } from "../../lib/format";
import { useFinance } from "../finance/hooks";
import { useLocalContext } from "../local-context/hooks";
import { usePantry } from "../pantry/hooks";
import { useTasks } from "../tasks/hooks";
import "./agenda.css";

type AgendaEntry = {
  id: string;
  title: string;
  date: string;
  kind: "task" | "charge";
  detail: string;
  href: string;
  overdue: boolean;
};

type AgendaAlert = {
  id: string;
  title: string;
  reason: string;
  href: string;
  severity: "urgent" | "normal";
};

function dayLabel(date: string, locale: string) {
  return new Intl.DateTimeFormat(locale, {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(new Date(`${date}T12:00:00Z`));
}

function monthDate(date: string, offset: number): string {
  const [year, month] = date.split("-").map(Number);
  const value = new Date(Date.UTC(year, month - 1 + offset, 1, 12));
  return `${value.getUTCFullYear()}-${String(value.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

function monthCalendarDays(month: string): string[] {
  const [year, monthNumber] = month.split("-").map(Number);
  const first = new Date(Date.UTC(year, monthNumber - 1, 1, 12));
  const mondayOffset = (first.getUTCDay() + 6) % 7;
  const count = new Date(Date.UTC(year, monthNumber, 0, 12)).getUTCDate();
  return Array.from({ length: Math.ceil((mondayOffset + count) / 7) * 7 }, (_, index) => {
    const date = new Date(Date.UTC(year, monthNumber - 1, 1 + index - mondayOffset, 12));
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
  });
}

export function AgendaPage() {
  const { t } = useTranslation("agenda");
  const [params, setParams] = useSearchParams();
  const [offset, setOffset] = useState(0);
  const [view, setView] = useState<"list" | "calendar">("list");
  const [monthOffset, setMonthOffset] = useState(0);
  const [selectedDate, setSelectedDate] = useState("");
  const currentTab = params.get("tab") === "avisos" ? "avisos" : "agenda";
  const localContext = useLocalContext();
  const timezone = localContext.data?.context?.timezone ?? "America/Sao_Paulo";
  const locale = getAppLocale();
  const today = todayInTimezone(timezone);
  const pantry = usePantry();
  const tasks = useTasks();
  const finance = useFinance();
  const start = addDays(today, offset);
  const end = addDays(start, 13);
  const month = monthDate(today, monthOffset);
  const calendarDays = monthCalendarDays(month);

  const allEntries: AgendaEntry[] = [
    ...(tasks.data?.tasks ?? [])
      .filter(
        (row) =>
          row.dueOn && !["done", "cancelled"].includes(row.status),
      )
      .map((row) => ({
        id: row.id,
        title: row.title,
        date: row.dueOn!,
        kind: "task" as const,
        detail: row.overdue
          ? t("entry.task.overdue")
          : row.status === "doing"
            ? t("entry.task.inProgress")
            : t("entry.task.todo"),
        href: `/tarefas?id=${encodeURIComponent(row.id)}`,
        overdue: row.overdue,
      })),
    ...(finance.data?.charges ?? [])
      .filter(
        (row) =>
          !["paid", "waived"].includes(row.status),
      )
      .map((row) => ({
        id: row.id,
        title: row.title,
        date: row.dueOn,
        kind: "charge" as const,
        detail: row.overdue
          ? t("entry.charge.overdue")
          : row.status === "partial"
            ? t("entry.charge.partial")
            : t("entry.charge.due"),
        href: `/contas?id=${encodeURIComponent(row.id)}`,
        overdue: row.overdue,
      })),
  ].sort(
    (a, b) =>
      a.date.localeCompare(b.date) || a.title.localeCompare(b.title, locale),
  );
  const entries = allEntries.filter((row) => row.date >= start && row.date <= end);
  const selectedDay = selectedDate || today;
  const selectedEntries = allEntries.filter((row) => row.date === selectedDay);
  const markedDates = new Set(allEntries.map((row) => row.date));
  const monthLabel = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(`${month}T12:00:00Z`));
  const weekdayLabels = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(Date.UTC(2024, 0, 1 + index, 12));
    return new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }).format(date);
  });

  const alerts = useMemo(() => {
    const result: AgendaAlert[] = [];
    for (const row of pantry.data?.items ?? []) {
      if (!row.alert) continue;
      result.push({
        id: `stock-${row.id}`,
        title: row.name,
        reason:
          row.alert === "out"
            ? t("alert.stock.out")
            : t("alert.stock.low", { balance: row.balance }),
        href: `/estoque?id=${encodeURIComponent(row.id)}`,
        severity: row.alert === "out" ? "urgent" : "normal",
      });
    }
    for (const row of pantry.data?.shortages ?? []) {
      if (row.resolvedAt) continue;
      result.push({
        id: `shortage-${row.id}`,
        title:
          row.description ??
          pantry.data?.items.find((item) => item.id === row.itemId)?.name ??
          t("alert.shortage.title"),
        reason: t("alert.shortage.open"),
        href: `/faltas?id=${encodeURIComponent(row.id)}`,
        severity: "urgent",
      });
    }
    for (const row of tasks.data?.tasks ?? []) {
      if (
        !["todo", "doing"].includes(row.status) ||
        !row.dueOn ||
        (!row.overdue && row.dueOn > addDays(today, row.alertDays))
      ) {
        continue;
      }
      result.push({
        id: `task-${row.id}`,
        title: row.title,
        reason: t(row.overdue ? "alert.task.overdue" : "alert.task.upcoming", {
          date: formatDate(row.dueOn),
        }),
        href: `/tarefas?id=${encodeURIComponent(row.id)}`,
        severity: row.overdue ? "urgent" : "normal",
      });
    }
    for (const row of finance.data?.charges ?? []) {
      if (
        !["open", "partial"].includes(row.status) ||
        (!row.overdue && row.dueOn > addDays(today, row.alertDays))
      ) {
        continue;
      }
      result.push({
        id: `charge-${row.id}`,
        title: row.title,
        reason: t(
          row.overdue ? "alert.charge.overdue" : "alert.charge.upcoming",
          { date: formatDate(row.dueOn) },
        ),
        href: `/contas?id=${encodeURIComponent(row.id)}`,
        severity: row.overdue ? "urgent" : "normal",
      });
    }
    return result.sort(
      (a, b) =>
        Number(b.severity === "urgent") - Number(a.severity === "urgent") ||
        a.title.localeCompare(b.title, locale),
    );
  }, [pantry.data, tasks.data, finance.data, today, t, locale]);

  const loading =
    pantry.isLoading ||
    tasks.isLoading ||
    finance.isLoading ||
    localContext.isLoading;
  const failed = pantry.isError || tasks.isError || finance.isError;
  const chooseTab = (tab: "agenda" | "avisos") =>
    setParams(
      (previous) => {
        if (tab === "agenda") previous.delete("tab");
        else previous.set("tab", tab);
        return previous;
      },
      { replace: true },
    );
  const grouped = entries.reduce<Record<string, AgendaEntry[]>>((map, item) => {
    (map[item.date] ??= []).push(item);
    return map;
  }, {});

  return (
    <div className="content-wrap agenda-page">
      <header className="page-heading">
        <h1>{t("page.title")}</h1>
        <p>{t("page.description")}</p>
      </header>
      <nav className="agenda-tabs" aria-label={t("tabs.label")}>
        <button
          aria-current={currentTab === "agenda" ? "page" : undefined}
          className={currentTab === "agenda" ? "is-current" : ""}
          onClick={() => chooseTab("agenda")}
        >
          {t("tabs.agenda")}
        </button>
        <button
          aria-current={currentTab === "avisos" ? "page" : undefined}
          className={currentTab === "avisos" ? "is-current" : ""}
          onClick={() => chooseTab("avisos")}
        >
          {t("tabs.alerts")}
          {alerts.length > 0 && <span>{alerts.length}</span>}
        </button>
      </nav>
      {failed && <p className="agenda-error" role="alert">{t("error.load")}</p>}
      {loading ? (
        <p role="status">{t("status.loading")}</p>
      ) : currentTab === "agenda" ? (
        <>
          <nav className="agenda-view-tabs" aria-label={t("view.label")}>
            <button type="button" aria-pressed={view === "calendar"} className={view === "calendar" ? "is-current" : ""} onClick={() => setView("calendar")}>{t("view.calendar")}</button>
            <button type="button" aria-pressed={view === "list"} className={view === "list" ? "is-current" : ""} onClick={() => setView("list")}>{t("view.list")}</button>
          </nav>
          {view === "calendar" ? <>
            <div className="agenda-range agenda-month-range">
              <button type="button" onClick={() => { setMonthOffset((value) => value - 1); setSelectedDate(monthDate(today, monthOffset - 1)); }} aria-label={t("month.previousAria")}>{t("month.previous")}</button>
              <strong>{monthLabel}</strong>
              <button type="button" onClick={() => { setMonthOffset((value) => value + 1); setSelectedDate(monthDate(today, monthOffset + 1)); }} aria-label={t("month.nextAria")}>{t("month.next")}</button>
              {(monthOffset !== 0 || selectedDay !== today) && <button type="button" className="agenda-today" onClick={() => { setMonthOffset(0); setSelectedDate(today); }}>{t("range.today")}</button>}
            </div>
            <section className="agenda-calendar" aria-label={monthLabel}>
              {weekdayLabels.map((label, index) => <span className="agenda-weekday" key={`${label}-${index}`}>{label}</span>)}
              {calendarDays.map((date) => {
                const inMonth = date.slice(0, 7) === month.slice(0, 7);
                const count = allEntries.filter((row) => row.date === date).length;
                return <button type="button" key={date} className={`agenda-calendar-day${inMonth ? "" : " is-outside"}${selectedDay === date ? " is-selected" : ""}${date === today ? " is-today" : ""}`} aria-pressed={selectedDay === date} aria-label={t("month.dayAria", { date: dayLabel(date, locale), items: count })} onClick={() => { setSelectedDate(date); if (!inMonth) setMonthOffset((value) => value + (date < month ? -1 : 1)); }}>
                  <span>{Number(date.slice(-2))}</span>{markedDates.has(date) && <i aria-hidden="true" />}{count > 0 && <small>{count}</small>}
                </button>;
              })}
            </section>
            <section className="agenda-day agenda-selected-day" aria-live="polite">
              <h2>{dayLabel(selectedDay, locale)}</h2>
              {selectedEntries.length ? selectedEntries.map((row) => <Link key={`${row.kind}-${row.id}`} to={row.href} className={`agenda-row ${row.overdue ? "is-overdue" : ""}`}>
                <span className={`agenda-kind agenda-kind-${row.kind}`}>{t(`entry.kind.${row.kind}`)}</span><strong>{row.title}</strong><span>{row.detail}</span>
              </Link>) : <p className="agenda-empty">{t("empty.day")}</p>}
            </section>
          </> : <>
          <div className="agenda-range">
            <button
              onClick={() => setOffset((value) => value - 14)}
              aria-label={t("range.previousAria")}
            >
              {t("range.previous")}
            </button>
            <strong>
              {formatDate(start)} – {formatDate(end)}
            </strong>
            <button onClick={() => setOffset((value) => value + 14)}>
              {t("range.next")}
            </button>
            {offset !== 0 && (
              <button className="agenda-today" onClick={() => setOffset(0)}>
                {t("range.today")}
              </button>
            )}
          </div>
          {entries.length ? (
            <div className="agenda-days">
              {Object.entries(grouped).map(([date, rows]) => (
                <section className="agenda-day" key={date}>
                  <h2>{dayLabel(date, locale)}</h2>
                  {rows.map((row) => (
                    <Link
                      key={`${row.kind}-${row.id}`}
                      to={row.href}
                      className={`agenda-row ${row.overdue ? "is-overdue" : ""}`}
                    >
                      <span className={`agenda-kind agenda-kind-${row.kind}`}>
                        {t(`entry.kind.${row.kind}`)}
                      </span>
                      <strong>{row.title}</strong>
                      <span>{row.detail}</span>
                    </Link>
                  ))}
                </section>
              ))}
            </div>
          ) : (
            <p className="agenda-empty">{t("empty.agenda")}</p>
          )}
          </>}
        </>
      ) : alerts.length ? (
        <div className="agenda-alert-list">
          {alerts.map((row) => (
            <Link
              key={row.id}
              to={row.href}
              className={`agenda-alert ${row.severity}`}
            >
              <span>
                <strong>{row.title}</strong>
                <small>{row.reason}</small>
              </span>
              <span className="agenda-open">{t("actions.openRecord")}</span>
            </Link>
          ))}
        </div>
      ) : (
        <p className="agenda-empty">{t("empty.alerts")}</p>
      )}
    </div>
  );
}
