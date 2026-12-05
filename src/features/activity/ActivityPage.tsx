import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  CircleAlert,
  Clock3,
  Package,
  Search,
  ShoppingBasket,
  Sparkles,
  X,
} from "lucide-react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import type { HistoryRow, HistoryType } from "../../../shared/insights";
import { todayInTimezone } from "../../../shared/dates";
import { getAppLocale } from "../../i18n";
import { api } from "../../lib/api";
import { formatCurrency, formatDate } from "../../lib/format";
import { HistoryReason } from "../insights/HistoryReason";
import { historyStatusLabel } from "../insights/history-labels";
import { financeSummaryKey } from "../home/data";
import { useLocalContext } from "../local-context/hooks";
import {
  activityRequestQuery,
  type ActivityScope,
  visibleActivityAmountCents,
} from "./activity-query";
import { activityTitle, formatActivityRegistration } from "./activity-display";
import "./activity.css";

type ActivityRow = Omit<HistoryRow, "type"> & { type: HistoryType | "cash" };
type ActivityResponse = {
  rows: ActivityRow[];
  total: number;
  page?: number;
  pageSize?: number;
};
type Summary = { month: string; paidCents: number; receivedCents: number };
type ActivityLocationState = {
  savedRegistration?: unknown;
  activityDetail?: boolean;
};
type ActivityScrollPosition = {
  locationKey: string;
  recordId: string;
  windowTop: number;
  containerTop: number;
  dialogTop: number;
};
const moneyValue = (cents: number) => formatCurrency(cents / 100);
let originScrollPosition: ActivityScrollPosition | null = null;

export function ActivityPage() {
  const { t } = useTranslation(["insights", "home", "common"]);
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const [savedNotice, setSavedNotice] = useState("");
  const scope: ActivityScope = (
    ["all", "money", "food", "house"].includes(params.get("scope") ?? "")
      ? params.get("scope")
      : "all"
  ) as ActivityScope;
  const rawDirection = params.get("direction");
  const direction =
    rawDirection === "in" || rawDirection === "out" ? rawDirection : undefined;
  const search = params.get("q") ?? "";
  const page = Math.max(1, Number(params.get("page") || 1));
  const [isMobile, setIsMobile] = useState(
    () => window.matchMedia("(max-width: 650px)").matches,
  );
  const localContext = useLocalContext();
  const returnFocus = useRef<HTMLElement | null>(null);
  const previousSelectedId = useRef<string | null>(null);
  const dialogCloseRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const selectedId = params.get("registro");
  const locationState = location.state as ActivityLocationState | null;
  const savedRegistration =
    typeof locationState?.savedRegistration === "string"
      ? locationState.savedRegistration
      : null;
  useEffect(() => {
    if (!savedRegistration) return;
    setSavedNotice(t("activity.saved"));
    const next = new URLSearchParams(params);
    next.set("registro", savedRegistration);
    navigate(`${location.pathname}?${next.toString()}`, {
      replace: true,
      state: null,
    });
  }, [savedRegistration, t, params, setParams, navigate, location.pathname]);
  useEffect(() => {
    const media = window.matchMedia("(max-width: 650px)");
    const update = () => setIsMobile(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const query = useMemo(
    () => activityRequestQuery(scope, direction, search, page),
    [scope, direction, search, page],
  );
  const feed = useQuery({
    queryKey: ["history", query],
    queryFn: () =>
      api<ActivityResponse>(
        `/api/history?q=${encodeURIComponent(JSON.stringify(query))}`,
      ),
    refetchOnMount: "always",
  });
  const selectedLookup = useQuery({
    queryKey: ["history", { recordId: selectedId, pageSize: 1 }],
    queryFn: () =>
      api<ActivityResponse>(
        `/api/history?q=${encodeURIComponent(JSON.stringify({ recordId: selectedId, pageSize: 1 }))}`,
      ),
    enabled: Boolean(
      selectedId && !feed.data?.rows.some((row) => row.id === selectedId),
    ),
    retry: false,
  });
  const timezone =
    localContext.data?.context?.timezone ?? "America/Sao_Paulo";
  const dateToday = todayInTimezone(timezone);
  const monthParam = params.get("month");
  const month =
    monthParam && /^\d{4}-(0[1-9]|1[0-2])$/.test(monthParam)
      ? monthParam
      : dateToday.slice(0, 7);
  const summary = useQuery({
    queryKey: financeSummaryKey(month),
    queryFn: () => api<Summary>(`/api/finance/summary?month=${month}`),
    refetchOnMount: "always",
  });
  const selected =
    feed.data?.rows.find((row) => row.id === selectedId) ??
    selectedLookup.data?.rows[0] ??
    null;
  const groups = useMemo(() => {
    const map = new Map<string, ActivityRow[]>();
    (feed.data?.rows ?? []).forEach((row) => {
      const day = row.occurredOn ?? "unknown";
      map.set(day, [...(map.get(day) ?? []), row]);
    });
    return [...map];
  }, [feed.data?.rows]);
  useEffect(() => {
    if (!feed.data || !selected) return;
    const position = originScrollPosition;
    if (
      position?.locationKey !== location.key ||
      position.recordId !== selected.id
    ) {
      return;
    }
    const frame = requestAnimationFrame(() => {
      if (originScrollPosition !== position) return;
      window.scrollTo(0, position.windowTop);
      const container = document.querySelector<HTMLElement>(".main-column");
      if (container) container.scrollTop = position.containerTop;
      const dialog = document.querySelector<HTMLElement>(".activity-dialog");
      if (dialog) dialog.scrollTop = position.dialogTop;
      const origin = Array.from(
        document.querySelectorAll<HTMLElement>("[data-activity-origin]"),
      ).find((item) => item.dataset.activityOrigin === position.recordId);
      origin?.focus({ preventScroll: true });
      originScrollPosition = null;
    });
    return () => cancelAnimationFrame(frame);
  }, [feed.data, location.key, selected]);
  function rememberOriginPosition() {
    if (!selectedId) return;
    originScrollPosition = {
      locationKey: location.key,
      recordId: selectedId,
      windowTop: window.scrollY,
      containerTop:
        document.querySelector<HTMLElement>(".main-column")?.scrollTop ?? 0,
      dialogTop:
        document.querySelector<HTMLElement>(".activity-dialog")?.scrollTop ?? 0,
    };
  }
  function changeFilter(patch: {
    scope?: ActivityScope;
    direction?: "in" | "out" | null;
    search?: string;
  }) {
    const next = new URLSearchParams(params);
    next.delete("page");
    if (patch.scope) next.set("scope", patch.scope);
    if (patch.direction === null || (patch.scope && patch.scope !== "money"))
      next.delete("direction");
    else if (patch.direction) next.set("direction", patch.direction);
    if (patch.search !== undefined) {
      if (patch.search) next.set("q", patch.search);
      else next.delete("q");
    }
    setParams(next, { replace: patch.search !== undefined });
  }
  function clearFilters() {
    const next = new URLSearchParams(params);
    next.delete("q");
    next.delete("scope");
    next.delete("direction");
    next.delete("page");
    setParams(next);
  }
  function changePage(value: number) {
    const next = new URLSearchParams(params);
    if (value <= 1) next.delete("page");
    else next.set("page", String(value));
    setParams(next);
  }
  function choose(row: ActivityRow, target: HTMLElement) {
    returnFocus.current = target;
    const next = new URLSearchParams(params);
    next.set("registro", row.id);
    setParams(next, {
      replace: Boolean(selectedId),
      state: selectedId
        ? locationState
        : { ...locationState, activityDetail: true },
    });
  }
  const closeDetail = useCallback(() => {
    if (locationState?.activityDetail) {
      navigate(-1);
      return;
    }
    const next = new URLSearchParams(params);
    next.delete("registro");
    setParams(next, { replace: true, state: null });
  }, [locationState, navigate, params, setParams]);
  useEffect(() => {
    const closedId = previousSelectedId.current;
    previousSelectedId.current = selectedId;
    if (!closedId || selectedId) return;
    const frame = requestAnimationFrame(() => {
      const remembered = returnFocus.current;
      const row = Array.from(
        document.querySelectorAll<HTMLElement>("[data-activity-id]"),
      ).find((item) => item.dataset.activityId === closedId);
      const target = remembered?.isConnected
        ? remembered
        : (row ?? searchRef.current);
      target?.focus();
      returnFocus.current = null;
    });
    return () => cancelAnimationFrame(frame);
  }, [selectedId]);
  useEffect(() => {
    if (!selectedId) return;
    const returningToOrigin =
      originScrollPosition?.locationKey === location.key &&
      originScrollPosition.recordId === selectedId;
    if (isMobile && !returningToOrigin) {
      requestAnimationFrame(() => dialogCloseRef.current?.focus());
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeDetail();
      if (event.key === "Tab" && isMobile) {
        const dialog = dialogCloseRef.current?.closest("[role=dialog]");
        const controls = dialog
          ? Array.from(
              dialog.querySelectorAll<HTMLElement>(
                "button:not([disabled]),a[href],input:not([disabled])",
              ),
            )
          : [];
        if (!controls.length) return;
        if (event.shiftKey && document.activeElement === controls[0]) {
          event.preventDefault();
          controls.at(-1)?.focus();
        } else if (
          !event.shiftKey &&
          document.activeElement === controls.at(-1)
        ) {
          event.preventDefault();
          controls[0]?.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedId, closeDetail, isMobile, location.key]);
  const header = (
    <header className="activity-heading">
      <h1>{t("activity.title")}</h1>
      <Link className="activity-advanced" to="/historico/avancado">
        {t("activity.advanced")} <ArrowRight size={15} />
      </Link>
    </header>
  );
  const summaryBar = (
    <div className="activity-summary" aria-label={t("home:finance.title")}>
      <div>
        <span>{t("home:finance.paid")}</span>
        <strong>
          {summary.isLoading || summary.isError
            ? "—"
            : moneyValue(summary.data?.paidCents ?? 0)}
        </strong>
      </div>
      <div>
        <span>{t("home:finance.income")}</span>
        <strong>
          {summary.isLoading || summary.isError
            ? "—"
            : moneyValue(summary.data?.receivedCents ?? 0)}
        </strong>
      </div>
      <Link to="/contas?status=abertas">
        {t("activity.upcomingBills")} <ArrowRight size={14} />
      </Link>
    </div>
  );
  const filters = (
    <>
      <label className="activity-search">
        <Search size={18} />
        <span className="sr-only">{t("activity.search")}</span>
        <input
          ref={searchRef}
          type="search"
          value={search}
          placeholder={t("activity.search")}
          onChange={(event) => changeFilter({ search: event.target.value })}
        />
        {search && (
          <button
            type="button"
            aria-label={t("activity.clearSearch")}
            onClick={() => changeFilter({ search: "" })}
          >
            <X size={16} />
          </button>
        )}
      </label>
      <div
        className="activity-filter-row"
        role="group"
        aria-label={t("activity.filters")}
      >
        {(["all", "money", "food", "house"] as ActivityScope[]).map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={scope === value}
            className={scope === value ? "is-active" : ""}
            onClick={() => changeFilter({ scope: value })}
          >
            {t(`activity.scope.${value}`)}
          </button>
        ))}
      </div>
      {scope === "money" && (
        <div
          className="activity-direction"
          role="group"
          aria-label={t("activity.direction")}
        >
          <button
            type="button"
            aria-pressed={direction === undefined}
            onClick={() => changeFilter({ direction: null })}
          >
            {t("activity.scope.all")}
          </button>
          <button
            type="button"
            aria-pressed={direction === "in"}
            onClick={() => changeFilter({ direction: "in" })}
          >
            {t("activity.income")}
          </button>
          <button
            type="button"
            aria-pressed={direction === "out"}
            onClick={() => changeFilter({ direction: "out" })}
          >
            {t("activity.expenses")}
          </button>
        </div>
      )}
    </>
  );
  const hasActiveFilters = Boolean(
    search || scope !== "all" || direction || page > 1,
  );
  const detailStatus = selected
    ? null
    : selectedLookup.isError
      ? "error"
      : selectedLookup.isSuccess
        ? "missing"
        : "loading";
  const totalPages = Math.max(1, Math.ceil((feed.data?.total ?? 0) / 100));
  const list = (
    <div className="activity-list-column">
      {savedNotice && !(isMobile && selectedId) && (
        <p className="activity-saved" role="status">
          {savedNotice}
        </p>
      )}
      {filters}
      {feed.isLoading ? (
        <div className="activity-state" role="status" aria-busy="true">
          {t("activity.loading")}
        </div>
      ) : feed.isError ? (
        <div className="activity-state" role="alert">
          <CircleAlert size={19} />
          <p>{t("activity.error")}</p>
          <button onClick={() => void feed.refetch()}>
            {t("common:action.retry")}
          </button>
        </div>
      ) : !feed.data?.rows.length ? (
        <div className="activity-state">
          <Search size={20} />
          <strong>{t("activity.empty")}</strong>
          <p>
            {hasActiveFilters
              ? t("activity.emptyFiltered")
              : t("activity.emptyHelp")}
          </p>
          {hasActiveFilters && (
            <button type="button" onClick={clearFilters}>
              {t("activity.clearFilters")}
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="activity-groups">
            {groups.map(([day, rows]) => (
              <section key={day} className="activity-day">
                <h2>
                  {day === "unknown"
                    ? t("activity.unknownDate")
                    : dateLabel(day)}
                </h2>
                {rows.map((row) => (
                  <ActivityLine
                    key={`${row.type}:${row.id}`}
                    row={row}
                    selected={row.id === selectedId}
                    timezone={timezone}
                    onSelect={(event) => choose(row, event.currentTarget)}
                  />
                ))}
              </section>
            ))}
          </div>
          {totalPages > 1 && (
            <nav
              className="activity-pagination"
              aria-label={t("activity.pagination")}
            >
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => changePage(page - 1)}
              >
                {t("activity.previous")}
              </button>
              <span>{t("activity.page", { page, total: totalPages })}</span>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => changePage(page + 1)}
              >
                {t("activity.next")}
              </button>
            </nav>
          )}
        </>
      )}
    </div>
  );
  return (
    <div
      className={`content-wrap activity-page${selectedId ? " has-detail" : ""}`}
    >
      {header}
      {summaryBar}
      <div className="activity-content">
        {list}
        {selectedId && !isMobile &&
          (selected ? (
            <ActivityDetail
              row={selected}
              close={closeDetail}
              onOrigin={rememberOriginPosition}
              timezone={timezone}
            />
          ) : (
            <ActivityDetailState
              status={detailStatus ?? "loading"}
              close={closeDetail}
              retry={() => void selectedLookup.refetch()}
              retryBusy={selectedLookup.isFetching}
            />
          ))}
      </div>
      {selectedId && isMobile && (
        <div
          className="activity-dialog-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeDetail();
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="activity-dialog-title"
            className="activity-dialog"
          >
            <button
              ref={dialogCloseRef}
              className="activity-close"
              type="button"
              aria-label={t("activity.back")}
              onClick={closeDetail}
            >
              <ArrowLeft size={18} />
              {t("activity.back")}
            </button>
            {savedNotice && (
              <p className="activity-saved" role="status">
                {savedNotice}
              </p>
            )}
            {selected ? (
              <ActivityDetail
                row={selected}
                close={closeDetail}
                onOrigin={rememberOriginPosition}
                timezone={timezone}
                dialog
              />
            ) : (
              <ActivityDetailState
                status={detailStatus ?? "loading"}
                close={closeDetail}
                retry={() => void selectedLookup.refetch()}
                retryBusy={selectedLookup.isFetching}
                dialog
              />
            )}
          </section>
        </div>
      )}
    </div>
  );
  function dateLabel(value: string) {
    return new Intl.DateTimeFormat(getAppLocale(), {
      weekday: "long",
      day: "numeric",
      month: "short",
      timeZone: "UTC",
    }).format(new Date(`${value.slice(0, 10)}T12:00:00Z`));
  }
}

function ActivityLine({
  row,
  selected,
  timezone,
  onSelect,
}: {
  row: ActivityRow;
  selected: boolean;
  timezone: string;
  onSelect: (event: React.MouseEvent<HTMLButtonElement>) => void;
}) {
  const { t } = useTranslation("insights");
  const label = row.status
    ? historyStatusLabel(row.type, row.status, t)
    : t(`history.type.${row.type}`);
  const amount = visibleActivityAmountCents(row);
  const person = row.personName ?? row.payerName ?? row.createdByName;
  return (
    <button
      type="button"
      data-activity-id={row.id}
      className={`activity-row${selected ? " is-selected" : ""}`}
      aria-current={selected ? "true" : undefined}
      onClick={onSelect}
    >
      <span className="activity-row-icon">
        <RowIcon type={row.type} />
      </span>
      <span className="activity-row-text">
        <strong>
          {activityTitle(
            row,
            t("history.type.purchase"),
            t("history.type.payment"),
          )}
        </strong>
        <small>
          {label}
          {person ? ` · ${person}` : ""}
          {row.type === "movement" && row.quantity
            ? ` · ${row.quantity} ${row.unitName ?? ""}`
            : ""}
          {row.occurredOn
            ? ` · ${t("activity.registered", { date: formatActivityRegistration(row, timezone) })}`
            : ""}
        </small>
      </span>
      {amount != null ? (
        <strong
          className={
            row.type === "cash" && row.status === "in"
              ? "activity-in"
              : "activity-out"
          }
        >
          {row.type === "cash" && row.status === "in" ? "+" : "−"}
          {moneyValue(amount)}
        </strong>
      ) : null}
    </button>
  );
}

function ActivityDetail({
  row,
  close,
  onOrigin,
  timezone,
  dialog = false,
}: {
  row: ActivityRow;
  close: () => void;
  onOrigin: () => void;
  timezone: string;
  dialog?: boolean;
}) {
  const { t } = useTranslation("insights");
  const amount = visibleActivityAmountCents(row);
  return (
    <aside
      className={`activity-detail${dialog ? " activity-detail-dialog" : ""}`}
      aria-labelledby={
        dialog ? "activity-dialog-title" : "activity-detail-title"
      }
    >
      {!dialog && (
        <button
          type="button"
          className="activity-close"
          onClick={close}
          aria-label={t("activity.close")}
        >
          <X size={17} />
        </button>
      )}
      <span className="activity-detail-icon">
        <RowIcon type={row.type} />
      </span>
      <span className="activity-detail-type">
        {row.status
          ? historyStatusLabel(row.type, row.status, t)
          : t(`history.type.${row.type}`)}
      </span>
      <h2 id={dialog ? "activity-dialog-title" : "activity-detail-title"}>
        {activityTitle(
          row,
          t("history.type.purchase"),
          t("history.type.payment"),
        )}
      </h2>
      {amount != null && (
        <strong
          className={`activity-detail-amount ${row.type === "cash" && row.status === "in" ? "activity-in" : "activity-out"}`}
        >
          {row.type === "cash" && row.status === "in" ? "+" : "−"}
          {moneyValue(amount)}
        </strong>
      )}
      <dl className="activity-detail-meta">
        <div>
          <dt>
            <CalendarDays size={15} />
            {t("activity.occurred")}
          </dt>
          <dd>
            {row.occurredOn
              ? new Intl.DateTimeFormat(getAppLocale(), {
                  dateStyle: "long",
                  timeZone: "UTC",
                }).format(new Date(`${row.occurredOn.slice(0, 10)}T12:00:00Z`))
              : t("common.emDash")}
          </dd>
        </div>
        <div>
          <dt>
            <Clock3 size={15} />
            {t("activity.recorded")}
          </dt>
          <dd>
            {formatDate(
              row.createdAt,
              { dateStyle: "medium", timeStyle: "short" },
              timezone,
            )}
          </dd>
        </div>
        {(row.personName ?? row.payerName ?? row.createdByName) && (
          <div>
            <dt>
              <Sparkles size={15} />
              {t("activity.person")}
            </dt>
            <dd>{row.personName ?? row.payerName ?? row.createdByName}</dd>
          </div>
        )}
        {row.quantity && (
          <div>
            <dt>
              <Package size={15} />
              {t("activity.quantity")}
            </dt>
            <dd>
              {row.quantity} {row.unitName}
            </dd>
          </div>
        )}
      </dl>
      {row.reason && (
        <p className="activity-detail-reason">
          <HistoryReason reason={row.reason} />
        </p>
      )}
      {row.type === "cash" ? (
        <span className="activity-origin activity-origin-text">
          {t("activity.cashOrigin")}
        </span>
      ) : (
        <Link
          className="activity-origin"
          data-activity-origin={row.id}
          to={row.source.path}
          onClick={onOrigin}
        >
          {t("activity.openOrigin")} <ArrowRight size={15} />
        </Link>
      )}
    </aside>
  );
}

function ActivityDetailState({
  status,
  close,
  retry,
  retryBusy,
  dialog = false,
}: {
  status: "loading" | "error" | "missing";
  close: () => void;
  retry: () => void;
  retryBusy: boolean;
  dialog?: boolean;
}) {
  const { t } = useTranslation(["insights", "common"]);
  const titleId = dialog ? "activity-dialog-title" : "activity-detail-title";
  return (
    <aside
      className={`activity-detail${dialog ? " activity-detail-dialog" : ""}`}
      aria-labelledby={titleId}
    >
      {!dialog && (
        <button
          type="button"
          className="activity-close"
          onClick={close}
          aria-label={t("activity.close")}
        >
          <X size={17} />
        </button>
      )}
      <div
        className="activity-detail-status"
        role={status === "error" ? "alert" : "status"}
        aria-busy={status === "loading" || retryBusy}
      >
        {status !== "loading" && <CircleAlert size={20} />}
        <h2 id={titleId}>
          {status === "loading"
            ? t("activity.detailLoading")
            : status === "error"
              ? t("activity.detailError")
              : t("activity.detailNotFound")}
        </h2>
        {status !== "loading" && (
          <p>
            {status === "error"
              ? t("activity.detailErrorHelp")
              : t("activity.detailNotFoundHelp")}
          </p>
        )}
        {status === "error" && (
          <button type="button" disabled={retryBusy} onClick={retry}>
            {t("common:action.retry")}
          </button>
        )}
      </div>
    </aside>
  );
}

function RowIcon({ type }: { type: ActivityRow["type"] }) {
  if (["purchase", "shortage", "movement"].includes(type))
    return <ShoppingBasket size={17} />;
  if (["payment", "charge", "cash"].includes(type))
    return <CalendarDays size={17} />;
  return <Sparkles size={17} />;
}
