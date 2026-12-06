import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  ArrowRight,
  CalendarDays,
  Info,
  Package,
  ShoppingBasket,
  Sparkles,
} from "lucide-react";
import { Link, useSearchParams } from "react-router";
import type { HistoryRow } from "../../../shared/insights";
import { addDays, todayInTimezone } from "../../../shared/dates";
import { getAppLocale } from "../../i18n";
import { api } from "../../lib/api";
import { formatCurrency } from "../../lib/format";
import { useLocalContext } from "../local-context/hooks";
import { useFinance } from "../finance/hooks";
import { usePantry } from "../pantry/hooks";
import { useTasks } from "../tasks/hooks";
import { QuickShoppingCapture } from "./QuickShoppingCapture";
import { financeSummaryKey } from "./data";
import {
  visibleActivityAmountCents,
  type ActivityScope,
} from "../activity/activity-query";
import {
  activityTitle,
  formatActivityRegistration,
} from "../activity/activity-display";
import { historyStatusLabel } from "../insights/history-labels";
import "./home.css";

type FinanceSummary = {
  month: string;
  paidCents: number;
  receivedCents: number;
};
type ActivityResponse = { rows: HistoryRow[]; total: number };
const formatMoney = (cents: number) => formatCurrency(cents / 100);
const monthOf = (date: string) => date.slice(0, 7);
const isMonthValue = (value: string | null): value is string =>
  Boolean(value && /^\d{4}-(0[1-9]|1[0-2])$/.test(value));
const formatMonth = (value: string, locale: string) =>
  new Intl.DateTimeFormat(locale, {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${value}-01T12:00:00Z`));

export function HomePage() {
  const { t } = useTranslation(["home", "insights", "agenda"]);
  const [params, setParams] = useSearchParams();
  const context = useLocalContext();
  const timezone = context.data?.context?.timezone ?? "America/Sao_Paulo";
  const today = todayInTimezone(timezone);
  const monthParam = params.get("month");
  const month = isMonthValue(monthParam) ? monthParam : monthOf(today);
  const rawScope = params.get("activity");
  const activityScope: ActivityScope =
    rawScope === "money" || rawScope === "food" || rawScope === "house"
      ? rawScope
      : "all";
  const [showPaymentHelp, setShowPaymentHelp] = useState(false);
  const paymentHelpRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!showPaymentHelp) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setShowPaymentHelp(false);
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!paymentHelpRef.current?.contains(event.target as Node | null)) {
        setShowPaymentHelp(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [showPaymentHelp]);
  useEffect(() => {
    if (!monthParam || isMonthValue(monthParam)) return;
    const next = new URLSearchParams(params);
    next.delete("month");
    setParams(next, { replace: true });
  }, [monthParam, params, setParams]);
  const finance = useFinance();
  const pantry = usePantry();
  const tasks = useTasks();
  const summary = useQuery({
    queryKey: financeSummaryKey(month),
    queryFn: () => api<FinanceSummary>(`/api/finance/summary?month=${month}`),
  });
  const activityQuery = {
    page: 1,
    pageSize: 8,
    sort: "occurredOn",
    direction: "desc",
    activityScope,
  };
  const activity = useQuery({
    queryKey: ["history", activityQuery],
    queryFn: () =>
      api<ActivityResponse>(
        `/api/history?q=${encodeURIComponent(JSON.stringify(activityQuery))}`,
      ),
  });
  const openCharges = (finance.data?.charges ?? []).filter((row) =>
    ["open", "partial"].includes(row.status),
  );
  const upcomingCharge = [...openCharges].sort((a, b) =>
    a.dueOn.localeCompare(b.dueOn),
  )[0];
  const dueCents = openCharges.reduce((sum, row) => {
    const known = row.expectedCents ?? row.billedCents;
    return sum + (known == null ? 0 : Math.max(0, known - row.paidCents));
  }, 0);
  const hasKnownDue = openCharges.some(
    (row) => row.expectedCents != null || row.billedCents != null,
  );
  const showIncome =
    summary.isLoading ||
    summary.isError ||
    (summary.data?.receivedCents ?? 0) > 0;
  const pendingShopping =
    pantry.data?.shopping.filter((row) => row.status === "open") ?? [];
  const openShortages =
    pantry.data?.shortages.filter((row) => !row.resolvedAt) ?? [];
  const retryUpcoming = () => {
    void tasks.refetch();
    void pantry.refetch();
  };
  const upcomingFeedback =
    tasks.isLoading || pantry.isLoading
      ? t("home:upcoming.loading")
      : tasks.isError || pantry.isError
        ? t("home:upcoming.error")
        : t("home:upcoming.empty");
  const nextDays = useMemo(() => {
    const tasksDue = (tasks.data?.tasks ?? [])
      .filter(
        (row) =>
          row.dueOn &&
          row.dueOn >= today &&
          row.dueOn <= addDays(today, 3) &&
          !["done", "cancelled"].includes(row.status),
      )
      .map((row) => ({
        id: row.id,
        title: row.title,
        detail:
          row.dueOn === today
            ? t("agenda:today")
            : formatDay(row.dueOn!, getAppLocale()),
        to: `/tarefas?id=${encodeURIComponent(row.id)}`,
        icon: Sparkles,
      }));
    const shopping = pendingShopping.length
      ? [
          {
            id: "shopping",
            title: t("home:upcoming.shopping"),
            detail: t("home:upcoming.shoppingCount", {
              count: pendingShopping.length,
            }),
            to: "/compras",
            icon: ShoppingBasket,
          },
        ]
      : [];
    return [...tasksDue, ...shopping].slice(0, 3);
  }, [tasks.data, today, pendingShopping.length, t]);
  function setActivityScope(value: ActivityScope) {
    const next = new URLSearchParams(params);
    if (value === "all") next.delete("activity");
    else next.set("activity", value);
    setParams(next, { replace: true });
  }
  return (
    <div className="content-wrap home-page home-extract">
      <header className="home-extract-heading">
        <h1>{context.data?.context?.householdName ?? t("home:page.title")}</h1>
        <label className="home-month">
          <span className="sr-only">{t("home:month")}</span>
          <span className="home-month-label" aria-hidden="true">
            {formatMonth(month, getAppLocale())}
          </span>
          <input
            type="month"
            value={month}
            onChange={(event) => {
              const next = new URLSearchParams(params);
              next.set("month", event.target.value);
              setParams(next);
            }}
          />
        </label>
      </header>
      <div className="home-layout">
        <div className="home-main-column">
          <section
            className="extract-card"
            aria-label={t("home:finance.title")}
          >
            <div className="extract-card-label">
              {t("home:finance.paid")}
              <button
                ref={paymentHelpRef}
                type="button"
                className="extract-help"
                aria-label={t("home:finance.helpLabel")}
                aria-expanded={showPaymentHelp}
                aria-controls="extract-payment-help"
                aria-describedby={
                  showPaymentHelp ? "extract-payment-help" : undefined
                }
                onPointerEnter={(event) => {
                  if (event.pointerType !== "touch") setShowPaymentHelp(true);
                }}
                onPointerLeave={(event) => {
                  if (
                    event.pointerType !== "touch" &&
                    !event.currentTarget.matches(":focus")
                  ) {
                    setShowPaymentHelp(false);
                  }
                }}
                onFocus={() => setShowPaymentHelp(true)}
                onBlur={() => setShowPaymentHelp(false)}
                onClick={() => setShowPaymentHelp(true)}
              >
                <Info size={18} aria-hidden="true" />
              </button>
            </div>
            {summary.isLoading ? (
              <div className="extract-paid" aria-busy="true">
                —
              </div>
            ) : summary.isError ? (
              <div className="extract-error" role="alert">
                {t("home:error.finance")}{" "}
                <button onClick={() => void summary.refetch()}>
                  {t("common:action.retry")}
                </button>
              </div>
            ) : (
              <div className="extract-paid">
                {formatMoney(summary.data?.paidCents ?? 0)}
              </div>
            )}
            {showPaymentHelp && (
              <p
                id="extract-payment-help"
                className="extract-help-copy"
                role="tooltip"
              >
                {t("home:finance.help")}
              </p>
            )}
            <div className="extract-card-stats">
              {showIncome && (
                <div>
                  <span>{t("home:finance.income")}</span>
                  <strong>
                    {summary.isLoading || summary.isError
                      ? "—"
                      : formatMoney(summary.data?.receivedCents ?? 0)}
                  </strong>
                </div>
              )}
              <div>
                <span>{t("home:finance.due")}</span>
                <strong>
                  {finance.isLoading || finance.isError || !hasKnownDue
                    ? "—"
                    : formatMoney(dueCents)}
                </strong>
              </div>
            </div>
          </section>
          {upcomingCharge && (
            <Link
              className="home-next-charge"
              to={`/contas?id=${encodeURIComponent(upcomingCharge.id)}`}
            >
              <span className="home-small-icon">
                <CalendarDays size={17} />
              </span>
              <span>
                <strong>{upcomingCharge.title}</strong>
                <small>
                  {upcomingCharge.expectedCents == null &&
                  upcomingCharge.billedCents == null
                    ? t("home:finance.dueOn", {
                        date: formatDay(upcomingCharge.dueOn, getAppLocale()),
                      })
                    : t("home:finance.nextDue", {
                        date: formatDay(upcomingCharge.dueOn, getAppLocale()),
                        amount: formatMoney(
                          Math.max(
                            0,
                            (upcomingCharge.expectedCents ??
                              upcomingCharge.billedCents!) -
                              upcomingCharge.paidCents,
                          ),
                        ),
                      })}
                </small>
              </span>
              <ArrowRight size={16} />
            </Link>
          )}
          <section
            className="home-activity"
            aria-labelledby="home-activity-title"
          >
            <div className="home-section-heading">
              <h2 id="home-activity-title">{t("insights:activity.title")}</h2>
              <Link
                to={`/historico?${new URLSearchParams({ ...(activityScope === "all" ? {} : { scope: activityScope }), month })}`}
              >
                {t("home:activity.all")} <ArrowRight size={14} />
              </Link>
            </div>
            <div
              className="home-activity-filters"
              role="group"
              aria-label={t("insights:activity.filters")}
            >
              {(["all", "money", "food", "house"] as ActivityScope[]).map(
                (value) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={activityScope === value}
                    className={activityScope === value ? "is-active" : ""}
                    onClick={() => setActivityScope(value)}
                  >
                    {t(`insights:activity.scope.${value}`)}
                  </button>
                ),
              )}
            </div>
            {activity.isLoading ? (
              <p role="status" className="home-activity-state">
                {t("home:activity.loading")}
              </p>
            ) : activity.isError ? (
              <p className="home-activity-state" role="alert">
                {t("home:activity.error")}{" "}
                <button onClick={() => void activity.refetch()}>
                  {t("common:action.retry")}
                </button>
              </p>
            ) : (
              <ActivityRows
                rows={(activity.data?.rows ?? []).slice(0, 5)}
                month={month}
                activityScope={activityScope}
                timezone={timezone}
              />
            )}
          </section>
          <section
            className="home-mobile-next"
            aria-labelledby="home-mobile-next-title"
          >
            <div className="home-section-heading">
              <h2 id="home-mobile-next-title">{t("home:upcoming.title")}</h2>
              <Link to="/agenda">
                {t("home:upcoming.agenda")} <ArrowRight size={14} />
              </Link>
            </div>
            <div className="home-next-links">
              <Link to="/faltas">
                <Package size={16} />
                {t("home:shortages", { count: openShortages.length })}
              </Link>
              <Link to="/compras">
                <ShoppingBasket size={16} />
                {t("home:shopping", { count: pendingShopping.length })}
              </Link>
            </div>
            <div className="home-next-list">
              {nextDays
                .slice(0, 1)
                .map(({ id, title, detail, to, icon: Icon }) => (
                  <Link key={id} to={to}>
                    <span className="home-small-icon">
                      <Icon size={16} />
                    </span>
                    <span>
                      <strong>{title}</strong>
                      <small>{detail}</small>
                    </span>
                    <ArrowRight size={15} />
                  </Link>
                ))}
              {!nextDays.length && (tasks.isLoading || pantry.isLoading) && (
                <p role="status">{upcomingFeedback}</p>
              )}
              {!nextDays.length && (tasks.isError || pantry.isError) && (
                <button className="home-upcoming-retry" onClick={retryUpcoming}>
                  {t("common:action.retry")}
                </button>
              )}
              {!nextDays.length &&
                !tasks.isLoading &&
                !pantry.isLoading &&
                !tasks.isError &&
                !pantry.isError && <p>{upcomingFeedback}</p>}
            </div>
          </section>
        </div>
        <aside className="home-next-column">
          <div className="home-section-heading">
            <h2>{t("home:upcoming.title")}</h2>
            <Link to="/agenda">
              {t("home:upcoming.agenda")} <ArrowRight size={14} />
            </Link>
          </div>
          <div className="home-next-list">
            {nextDays.map(({ id, title, detail, to, icon: Icon }) => (
              <Link key={id} to={to}>
                <span className="home-small-icon">
                  <Icon size={16} />
                </span>
                <span>
                  <strong>{title}</strong>
                  <small>{detail}</small>
                </span>
                <ArrowRight size={15} />
              </Link>
            ))}
            {!nextDays.length && (tasks.isLoading || pantry.isLoading) && (
              <p role="status">{upcomingFeedback}</p>
            )}
            {!nextDays.length && (tasks.isError || pantry.isError) && (
              <button className="home-upcoming-retry" onClick={retryUpcoming}>
                {t("common:action.retry")}
              </button>
            )}
            {!nextDays.length &&
              !tasks.isLoading &&
              !pantry.isLoading &&
              !tasks.isError &&
              !pantry.isError && <p>{upcomingFeedback}</p>}
          </div>
          <div className="home-next-links">
            <Link to="/faltas">
              <Package size={16} />
              {t("home:shortages", { count: openShortages.length })}
            </Link>
            <Link to="/compras">
              <ShoppingBasket size={16} />
              {t("home:shopping", { count: pendingShopping.length })}
            </Link>
          </div>
          <details className="home-quick-capture">
            <summary>{t("home:quickShopping.title")}</summary>
            <QuickShoppingCapture />
          </details>
        </aside>
      </div>
    </div>
  );
}

function ActivityRows({
  rows,
  month,
  activityScope,
  timezone,
}: {
  rows: HistoryRow[];
  month: string;
  activityScope: ActivityScope;
  timezone: string;
}) {
  const { t } = useTranslation("insights");
  const groups = new Map<string, HistoryRow[]>();
  rows.forEach((row) => {
    const date = row.occurredOn ?? "unknown";
    groups.set(date, [...(groups.get(date) ?? []), row]);
  });
  if (!rows.length)
    return <p className="home-activity-state">{t("activity.empty")}</p>;
  return (
    <div className="home-activity-groups">
      {[...groups].map(([day, entries]) => (
        <section className="home-activity-day" key={day}>
          <h3>
            {day === "unknown"
              ? t("activity.unknownDate")
              : formatDay(day, getAppLocale())}
          </h3>
          {entries.map((row) => {
            const amount = visibleActivityAmountCents(row);
            const title = activityTitle(
              row,
              t("history.type.purchase"),
              t("history.type.payment"),
            );
            const label = row.status
              ? historyStatusLabel(row.type, row.status, t)
              : t(`history.type.${row.type}`);
            const details = [
              label,
              row.personName,
              row.type === "movement" && row.quantity
                ? `${row.quantity} ${row.unitName ?? ""}`
                : "",
              row.occurredOn
                ? t("activity.registered", {
                    date: formatActivityRegistration(row, timezone),
                  })
                : "",
            ]
              .filter(Boolean)
              .join(" · ");
            const target = new URLSearchParams({
              registro: row.id,
              month,
              ...(activityScope === "all" ? {} : { scope: activityScope }),
            });
            return (
              <Link
                key={`${row.type}:${row.id}`}
                className="home-activity-row"
                to={`/historico?${target}`}
              >
                <span className="home-small-icon">
                  <ActivityIcon type={row.type} />
                </span>
                <span className="home-activity-copy">
                  <strong>{title}</strong>
                  <small>{details}</small>
                </span>
                {amount != null && (
                  <strong
                    className={
                      row.type === "cash" && row.status === "in"
                        ? "activity-in"
                        : "activity-out"
                    }
                  >
                    {row.type === "cash" && row.status === "in" ? "+" : "−"}
                    {formatMoney(amount)}
                  </strong>
                )}
              </Link>
            );
          })}
        </section>
      ))}
    </div>
  );
}
function ActivityIcon({ type }: { type: HistoryRow["type"] }) {
  if (type === "payment") return <CalendarDays size={16} />;
  if (type === "purchase") return <ShoppingBasket size={16} />;
  return <Sparkles size={16} />;
}
function formatDay(date: string, locale: string) {
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(`${date.slice(0, 10)}T12:00:00Z`));
}

export { QuickShoppingCapture };
