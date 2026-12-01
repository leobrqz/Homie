import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpRight,
  CalendarDays,
  Check,
  ChevronRight,
  CircleAlert,
  CreditCard,
  FileText,
  Plus,
  ReceiptText,
  RotateCcw,
  X,
} from "lucide-react";
import { useSearchParams } from "react-router";
import { Button } from "../../components/ui/Button";
import { Field, Input, Select, Textarea } from "../../components/ui/Field";
import { useCatalog, useMembers, useLocalContext } from "../local-context/hooks";
import { usePantry } from "../pantry/hooks";
import type { Purchase } from "../pantry/types";
import type { CatalogEntryView, MemberView } from "../../../shared/core";
import { EntityFieldsPanel } from "../fields";
import { ReceiptPanel } from "../receipts";
import { api } from "../../lib/api";
import { financeKey, useFinance } from "./hooks";
import { formatCurrency, formatDate } from "../../lib/format";
import { getAppLocale } from "../../i18n";
import {
  buildFinanceFormRequest,
  FinanceFormError,
  financeKindsForMode,
  type FinanceEditorMode,
  type FinanceKind,
} from "./form-model";
import type {
  ChargeDto,
  ChargeSeriesDto,
  FinanceData,
  InvoiceLineDto,
  PaymentDto,
} from "./types";
import "./finance.css";

const money = (cents: number | null | undefined, t: TFunction) =>
  cents == null
    ? t("value.missing")
    : formatCurrency(cents / 100);
const dateLabel = (value: string) => formatDate(value);
const formatCompetence = (value: string) => {
  const [year, month] = value.split("-").map(Number);
  return new Intl.DateTimeFormat(getAppLocale(), {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, 1)));
};
const today = () => new Date().toLocaleDateString("en-CA");
const currentCompetence = () => today().slice(0, 7);
const cents = (value: string) =>
  value.trim() === ""
    ? null
    : Math.round(Number(value.replace(",", ".")) * 100);
const moneyField = (value: number | null) =>
  value == null
    ? ""
    : new Intl.NumberFormat(getAppLocale(), {
        useGrouping: false,
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(value / 100);
type Filter = "todas" | "atrasadas" | "proximas" | "abertas";
type FinancePurchase = Purchase & {
  cancelledAt?: string | null;
  paymentMode?: "direct" | "invoice" | null;
};

function RequestError({ error }: { error: unknown }) {
  const { t } = useTranslation("finance");
  return error ? (
    <p className="finance-error" role="alert">
      {error instanceof FinanceFormError
        ? t(error.key)
        : error instanceof Error
          ? error.message
          : t("error.actionFailed")}
    </p>
  ) : null;
}

export function FinancePage() {
  const { t } = useTranslation("finance");
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const query = useFinance();
  const pantry = usePantry();
  const { data: catalog = [] } = useCatalog();
  const { data: members = [] } = useMembers();
  const { data: localContext } = useLocalContext();
  const [filter, setFilter] = useState<Filter>(() =>
    ["atrasadas", "proximas", "abertas"].includes(params.get("status") ?? "")
      ? (params.get("status") as Filter)
      : "todas",
  );
  const [editor, setEditor] = useState<
    "series" | "expense" | "series-edit" | "charge-edit" | null
  >(null);
  const [activeId, setActiveId] = useState<string | null>(params.get("id"));
  const [noticeKey, setNoticeKey] = useState("");
  const data = query.data;
  const charge = data?.charges.find((row) => row.id === activeId) ?? null;
  const activeCatalog = catalog.filter((row) => !row.archivedAt);
  const categories = activeCatalog.filter((row) => row.kind === "category");
  const methods = activeCatalog.filter((row) => row.kind === "payment_method");
  const instruments = activeCatalog.filter(
    (row) => row.kind === "payment_instrument",
  );
  const activeMembers = members.filter((row) => !row.archivedAt);
  const memberName = (id: string | null | undefined) =>
    members.find((row) => row.id === id)?.name ?? t("value.unknownMember");
  const catalogName = (id: string | null | undefined) =>
    catalog.find((row) => row.id === id)?.name ?? t("value.archivedCatalog");
  const updateQuery = (key: string, value: string | null) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  useEffect(() => {
    const id = params.get("id");
    setActiveId(id);
    const requestedFilter = params.get("status");
    setFilter(
      ["atrasadas", "proximas", "abertas"].includes(requestedFilter ?? "")
        ? (requestedFilter as Filter)
        : "todas",
    );
    if (params.get("action") === "nova") {
      setEditor("series");
      updateQuery("action", null);
    }
    // Keep the URL as the source of truth for deep links.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);
  const allCharges = useMemo(() => data?.charges ?? [], [data?.charges]);
  const visible = useMemo(() => {
    return allCharges.filter((row) => {
      if (filter === "atrasadas") return row.overdue;
      if (filter === "proximas")
        return (
          !row.overdue &&
          row.status !== "paid" &&
          row.status !== "waived" &&
          row.dueOn >= today() &&
          row.dueOn <=
            new Date(Date.now() + 14 * 86400000).toLocaleDateString("en-CA")
        );
      if (filter === "abertas")
        return row.status === "open" || row.status === "partial";
      return true;
    });
  }, [allCharges, filter]);
  const overdueCount = allCharges.filter((row) => row.overdue).length;
  const openCents = allCharges
    .filter((row) => row.status === "open" || row.status === "partial")
    .reduce(
      (sum, row) =>
        sum +
        Math.max(
          0,
          (row.billedCents ?? row.expectedCents ?? 0) - row.paidCents,
        ),
      0,
    );
  const openDetail = (id: string) => {
    setActiveId(id);
    setEditor(null);
    updateQuery("id", id);
  };
  const closeDetail = () => {
    setActiveId(null);
    setEditor(null);
    updateQuery("id", null);
  };
  const closeEditor = () => setEditor(null);

  if (query.isLoading)
    return (
      <main className="content-wrap finance-page">
        <div className="finance-loading" aria-label={t("page.loading")}>
          <span />
        </div>
      </main>
    );
  if (query.error)
    return (
      <main className="content-wrap finance-page">
        <div className="page-heading">
          <h1>{t("page.title")}</h1>
        </div>
        <RequestError error={query.error} />
        <Button onClick={() => query.refetch()}>{t("action.retry")}</Button>
      </main>
    );

  return (
    <main className="content-wrap finance-page">
      <header className="finance-heading">
        <div className="page-heading">
          <h1>{t("page.title")}</h1>
          <p>{t("page.description")}</p>
        </div>
        <Button
          onClick={() => {
            setActiveId(null);
            setEditor("expense");
          }}
        >
          <Plus size={15} /> {t("action.newExpense")}
        </Button>
      </header>
      <section className="finance-summary" aria-label={t("summary.label")}>
        <div>
          <span>{t("status.open")}</span>
          <strong>{money(openCents, t)}</strong>
          <small>
            {
              allCharges.filter(
                (row) => row.status === "open" || row.status === "partial",
              ).length
            }{" "}
            {t("summary.chargeCount", { count: allCharges.filter((row) => row.status === "open" || row.status === "partial").length })}
          </small>
        </div>
        <div className={overdueCount ? "summary-alert" : ""}>
          <span>{t("summary.overdue")}</span>
          <strong>{overdueCount}</strong>
          <small>
            {overdueCount ? t("summary.attentionNeeded") : t("summary.noOverdue")}
          </small>
        </div>
        <div>
          <span>{t("summary.nextDays", { count: 14 })}</span>
          <strong>
            {
              allCharges.filter(
                (row) =>
                  row.status !== "paid" &&
                  row.status !== "waived" &&
                  row.dueOn >= today() &&
                  row.dueOn <=
                    new Date(Date.now() + 14 * 86400000).toLocaleDateString(
                      "en-CA",
                    ),
              ).length
            }
          </strong>
          <small>{t("summary.upcomingDueDates")}</small>
        </div>
      </section>
      <div className="finance-toolbar">
        <div
          className="finance-filters"
          role="group"
          aria-label={t("filter.label")}
        >
          {(
            [
              ["todas", "filter.all"],
              ["atrasadas", "filter.overdue"],
              ["proximas", "filter.upcoming"],
              ["abertas", "filter.open"],
            ] as [Filter, string][]
          ).map(([value, label]) => (
            <button
              key={value}
              className={filter === value ? "selected" : ""}
              onClick={() => {
                setFilter(value);
                updateQuery("status", value === "todas" ? null : value);
              }}
            >
              {value === "atrasadas" && overdueCount > 0
                ? t(label, { count: overdueCount })
                : t(label)}
            </button>
          ))}
        </div>
        <Button variant="secondary" onClick={() => setEditor("series")}>
          <CalendarDays size={15} /> {t("action.newRecurring")}
        </Button>
      </div>
      <RequestError error={query.error} />
      {noticeKey && (
        <p className="finance-notice" role="status">
          <Check size={15} />
          {t(noticeKey)}
          <button onClick={() => setNoticeKey("")} aria-label={t("action.dismissNotice")}>
            <X size={14} />
          </button>
        </p>
      )}
      <section className="finance-list" aria-label={t("charge.listLabel")}>
        <div className="finance-list-head">
          <h2>{t("charge.title")}</h2>
          <span>
            {t("charge.recordCount", { count: visible.length })}
          </span>
        </div>
        {visible.length === 0 ? (
          <div className="finance-empty">
            <div className="finance-empty-icon">
              <ReceiptText size={19} />
            </div>
            <strong>
              {allCharges.length
                ? t("empty.filteredTitle")
                : t("empty.startTitle")}
            </strong>
            <p>
              {allCharges.length
                ? t("empty.filteredDescription")
                : t("empty.startDescription")}
            </p>
            {allCharges.length ? (
              <Button
                variant="secondary"
                onClick={() => {
                  setFilter("todas");
                  updateQuery("status", null);
                }}
              >
                {t("action.showAll")}
              </Button>
            ) : (
              <Button onClick={() => setEditor("series")}>
                <Plus size={15} /> {t("action.createRecurring")}
              </Button>
            )}
          </div>
        ) : (
          visible.map((row) => (
            <ChargeRow
              key={row.id}
              charge={row}
              catalogName={catalogName}
              onOpen={() => openDetail(row.id)}
            />
          ))
        )}
      </section>
      <section className="finance-series">
        <div className="finance-list-head">
          <h2>{t("series.title")}</h2>
          <span>{data?.series.length ?? 0}</span>
          <button
            className="finance-text-button"
            onClick={() => setEditor("series")}
          >
            {t("action.manage")} <ChevronRight size={14} />
          </button>
        </div>
        {(data?.series ?? []).length ? (
          (data?.series ?? []).map((series) => (
            <SeriesRow
              key={series.id}
              series={series}
              catalogName={catalogName}
              onEdit={() => {
                setActiveId(series.id);
                setEditor("series-edit");
              }}
              onToggle={() => toggleSeries(series)}
            />
          ))
        ) : (
          <p className="finance-inline-empty">
            {t("empty.seriesDescription")}
          </p>
        )}
      </section>
      {editor && (
        <EditorPanel
          mode={editor}
          series={
            editor === "series-edit"
              ? (data?.series.find((row) => row.id === activeId) ?? null)
              : null
          }
          charge={editor === "charge-edit" ? charge : null}
          onClose={closeEditor}
          onSaved={(message) => {
            setEditor(null);
            setActiveId(null);
            updateQuery("id", null);
            setNoticeKey(message);
          }}
        />
      )}
      {charge && !editor && (
        <ChargeDetail
          charge={charge}
          data={data!}
          purchases={pantry.data?.purchases ?? []}
          loadingPurchases={pantry.isLoading}
          methods={methods}
          instruments={instruments}
          categories={categories}
          members={activeMembers}
          currentMemberId={localContext?.context?.memberId ?? ""}
          catalogName={catalogName}
          memberName={memberName}
          onClose={closeDetail}
          onEdit={() => setEditor("charge-edit")}
          onUpdated={(message) => setNoticeKey(message)}
        />
      )}
    </main>
  );

  function toggleSeries(series: ChargeSeriesDto) {
    const pausedAt = series.pausedAt ? null : today();
    void api(`/api/finance/series/${series.id}`, {
      method: "PATCH",
      body: { pausedAt },
    })
      .then(async () => {
        await queryClient.invalidateQueries({ queryKey: financeKey });
        setNoticeKey(
          series.pausedAt ? "notice.seriesResumed" : "notice.seriesPaused",
        );
      })
      .catch(() => setNoticeKey("error.seriesUpdate"));
  }
}

function ChargeRow({
  charge,
  catalogName,
  onOpen,
}: {
  charge: ChargeDto;
  catalogName: (id: string | null | undefined) => string;
  onOpen: () => void;
}) {
  const { t } = useTranslation("finance");
  const due =
    charge.status === "waived"
      ? t("status.waived")
      : charge.overdue
        ? t("charge.overdueOn", { date: dateLabel(charge.dueOn) })
        : t("charge.dueOn", { date: dateLabel(charge.dueOn) });
  const outstanding =
    charge.billedCents == null
      ? null
      : Math.max(0, charge.billedCents - charge.paidCents);
  return (
    <button
      className={`finance-charge-row ${charge.overdue ? "is-overdue" : ""}`}
      onClick={onOpen}
    >
      <span className={`finance-kind-icon kind-${charge.kind}`}>
        {charge.kind === "invoice" ? (
          <CreditCard size={17} />
        ) : charge.kind === "expense" ? (
          <ArrowUpRight size={17} />
        ) : (
          <ReceiptText size={17} />
        )}
      </span>
      <span className="finance-charge-main">
        <strong>{charge.title}</strong>
        <span>
          {formatCompetence(charge.competence)} ·{" "}
          {charge.categoryId ? catalogName(charge.categoryId) : t("value.noCategory")}
        </span>
      </span>
      <span className={`finance-due ${charge.overdue ? "overdue" : ""}`}>
        <CalendarDays size={13} />
        {due}
      </span>
      <span className="finance-amount">
        <strong>{money(charge.billedCents ?? charge.expectedCents, t)}</strong>
        {charge.expectedCents != null &&
          charge.billedCents != null &&
          charge.expectedCents !== charge.billedCents && (
            <small>{t("charge.expectedAmount", { amount: money(charge.expectedCents, t) })}</small>
          )}
        {outstanding != null && charge.paidCents > 0 && (
          <small>{t("charge.outstandingAmount", { amount: money(outstanding, t) })}</small>
        )}
      </span>
      <span className={`finance-status status-${charge.status}`}>
        {charge.overdue ? <CircleAlert size={12} /> : null}
        {t(`status.${charge.status}`)}
      </span>
      <ChevronRight className="finance-row-chevron" size={16} />
    </button>
  );
}

function SeriesRow({
  series,
  catalogName,
  onEdit,
  onToggle,
}: {
  series: ChargeSeriesDto;
  catalogName: (id: string | null | undefined) => string;
  onEdit: () => void;
  onToggle: () => void;
}) {
  const { t } = useTranslation("finance");
  return (
    <article
      className={`finance-series-row ${series.pausedAt ? "is-paused" : ""}`}
    >
      <span className="finance-series-mark">
        <RotateCcw size={15} />
      </span>
      <div className="finance-series-main">
        <strong>{series.title}</strong>
        <span>
          {(series.periodicityMonths === 1
            ? t("periodicity.monthly")
            : series.periodicityMonths === 12
              ? t("periodicity.yearly")
              : t("periodicity.months", { count: series.periodicityMonths }))} · {t("series.dueDay", { day: series.dueDay })}{" "}
          ·{" "}
          {series.categoryId ? catalogName(series.categoryId) : t("value.noCategory")}
        </span>
      </div>
      <div className="finance-series-value">
        {money(series.expectedCents, t)}
        <small>
          {series.pausedAt ? t("series.paused") : t("series.nextDay", { day: series.dueDay })}
        </small>
      </div>
      <button className="finance-text-button" onClick={onEdit}>
        {t("action.edit")}
      </button>
      <button className="finance-text-button" onClick={onToggle}>
        {series.pausedAt ? t("action.resume") : t("action.pause")}
      </button>
    </article>
  );
}

function EditorPanel({
  mode,
  series,
  charge,
  onClose,
  onSaved,
}: {
  mode: FinanceEditorMode;
  series: ChargeSeriesDto | null;
  charge: ChargeDto | null;
  onClose: () => void;
  onSaved: (messageKey: string) => void;
}) {
  const { t } = useTranslation("finance");
  const client = useQueryClient();
  const { data: catalog = [] } = useCatalog();
  const { data: members = [] } = useMembers();
  const active = catalog.filter((row) => !row.archivedAt);
  const categories = active.filter((row) => row.kind === "category");
  const instruments = active.filter((row) => row.kind === "payment_instrument");
  const people = members.filter((row) => !row.archivedAt);
  const isSeries = mode === "series" || mode === "series-edit";
  const editing = mode === "series-edit" || mode === "charge-edit";
  const defaults = series ?? charge;
  const [title, setTitle] = useState(defaults?.title ?? "");
  const [kind, setKind] = useState<FinanceKind>(
    defaults?.kind ?? (isSeries ? "bill" : "expense"),
  );
  const [categoryId, setCategoryId] = useState(defaults?.categoryId ?? "");
  const [expected, setExpected] = useState(
    moneyField(defaults?.expectedCents ?? null),
  );
  const [billed, setBilled] = useState(moneyField(charge?.billedCents ?? null));
  const [competence, setCompetence] = useState(
    charge?.competence ?? currentCompetence(),
  );
  const [dueOn, setDueOn] = useState(charge?.dueOn ?? today());
  const [dueDay, setDueDay] = useState(
    String(series?.dueDay ?? new Date().getDate()),
  );
  const [periodicity, setPeriodicity] = useState(
    String(series?.periodicityMonths ?? 1),
  );
  const [startsOn, setStartsOn] = useState(series?.startsOn ?? today());
  const [offset, setOffset] = useState(String(series?.dueOffsetMonths ?? 0));
  const [alertDays, setAlertDays] = useState(String(defaults?.alertDays ?? 3));
  const [assigned, setAssigned] = useState(defaults?.assignedMemberId ?? "");
  const [instrumentId, setInstrumentId] = useState(
    defaults?.instrumentId ?? "",
  );
  const [reason, setReason] = useState("");
  const [error, setError] = useState<unknown>(null);
  const mutation = useMutation({
    mutationFn: async () => {
      const expectedCents = cents(expected);
      if (
        expectedCents != null &&
        (!Number.isFinite(expectedCents) || expectedCents < 0)
      )
        throw new Error(t("error.invalidExpectedAmount"));
      if (!title.trim()) throw new Error(t("error.accountNameRequired"));
      if (isSeries) {
        const payload = {
          title: title.trim(),
          categoryId: categoryId || null,
          periodicityMonths: Number(periodicity),
          startsOn,
          endsOn: series?.endsOn ?? null,
          pausedAt: series?.pausedAt ?? null,
          dueDay: Number(dueDay),
          dueOffsetMonths: Number(offset),
          expectedCents,
          alertDays: Number(alertDays),
          assignedMemberId: assigned || null,
          instrumentId: instrumentId || null,
        };
        const request = buildFinanceFormRequest(
          mode,
          kind,
          series?.id ?? null,
          payload,
        );
        return api(request.path, {
          method: request.method,
          body: request.body,
        });
      }
      const billedCents = cents(billed);
      if (
        billedCents != null &&
        (!Number.isFinite(billedCents) || billedCents < 0)
      )
        throw new Error(t("error.invalidBilledAmount"));
      const payload = {
        title: title.trim(),
        kind,
        seriesId: charge?.seriesId ?? null,
        competence,
        dueOn,
        expectedCents,
        billedCents,
        alertDays: Number(alertDays),
        categoryId: categoryId || null,
        assignedMemberId: assigned || null,
        instrumentId: instrumentId || null,
        ...(editing ? { reason: reason.trim() || undefined } : {}),
      };
      const request = buildFinanceFormRequest(
        mode,
        kind,
        charge?.id ?? null,
        payload,
      );
      return api(request.path, {
        method: request.method,
        body: request.body,
      });
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: financeKey });
      onSaved(
        isSeries
          ? editing
            ? "notice.seriesUpdated"
            : "notice.seriesCreated"
          : editing
            ? "notice.chargeUpdated"
            : "notice.expenseSaved",
      );
    },
    onError: setError,
  });
  return (
    <div
      className="finance-scrim"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="finance-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="finance-editor-title"
      >
        <header className="finance-panel-head">
          <div>
            <h2 id="finance-editor-title">
              {editing
                ? isSeries
                  ? t("form.editSeries")
                  : t("form.editCharge")
                : isSeries
                  ? t("form.newSeries")
                  : t("form.newExpense")}
            </h2>
            <p>
              {isSeries
                ? t("form.seriesDescription")
                : t("form.chargeDescription")}
            </p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label={t("action.close")}>
            <X size={17} />
          </button>
        </header>
        <form
          className="finance-form"
          onSubmit={(event) => {
            event.preventDefault();
            setError(null);
            mutation.mutate();
          }}
        >
          <Field label={t("field.name")}>
            <Input
              required
              maxLength={160}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder={t("placeholder.accountName")}
            />
          </Field>
          <div className="finance-form-grid">
            <Field label={t("field.type")}>
              <Select
                value={kind}
                onChange={(event) => setKind(event.target.value as FinanceKind)}
              >
                {financeKindsForMode(isSeries).map((value) => (
                  <option key={value} value={value}>
                    {value === "bill"
                      ? t("kind.bill")
                      : value === "expense"
                        ? t("kind.expense")
                        : t("kind.invoice")}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t("field.category")}>
              <Select
                value={categoryId}
                onChange={(event) => setCategoryId(event.target.value)}
              >
                <option value="">{t("value.noCategory")}</option>
                {categories.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          {isSeries ? (
            <>
              {kind === "invoice" && (
                <Field label={t("field.cardOrInstrument")}>
                  <Select
                    value={instrumentId}
                    onChange={(event) => setInstrumentId(event.target.value)}
                  >
                    <option value="">{t("value.selectCard")}</option>
                    {instruments.map((row) => (
                      <option key={row.id} value={row.id}>
                        {row.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              )}
              <div className="finance-form-grid">
                <Field label={t("field.frequency")}>
                  <Select
                    value={periodicity}
                    onChange={(event) => setPeriodicity(event.target.value)}
                  >
                    {[
                      [1, t("periodicity.monthly")],
                      [2, t("periodicity.everyTwoMonths")],
                      [3, t("periodicity.everyThreeMonths")],
                      [6, t("periodicity.everySixMonths")],
                      [12, t("periodicity.yearly")],
                    ].map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label={t("field.startDate")}>
                  <Input
                    required
                    type="date"
                    value={startsOn}
                    onChange={(event) => setStartsOn(event.target.value)}
                  />
                </Field>
              </div>
              <div className="finance-form-grid">
                <Field label={t("field.dueDay")}>
                  <Input
                    required
                    type="number"
                    min={1}
                    max={31}
                    value={dueDay}
                    onChange={(event) => setDueDay(event.target.value)}
                  />
                </Field>
                <Field label={t("field.dueMonthOffset")}>
                  <Input
                    type="number"
                    min={-24}
                    max={24}
                    value={offset}
                    onChange={(event) => setOffset(event.target.value)}
                  />
                  <span className="field-hint">
                    {t("help.dueMonthOffset")}
                  </span>
                </Field>
              </div>
            </>
          ) : (
            <>
              <div className="finance-form-grid">
                <Field label={t("field.competence")}>
                  <Input
                    required
                    type="month"
                    value={competence}
                    onChange={(event) => setCompetence(event.target.value)}
                  />
                </Field>
                <Field label={t("field.dueDate")}>
                  <Input
                    required
                    type="date"
                    value={dueOn}
                    onChange={(event) => setDueOn(event.target.value)}
                  />
                </Field>
              </div>
              <div className="finance-form-grid">
                <Field label={t("field.expectedAmount")}>
                  <Input
                    inputMode="decimal"
                    value={expected}
                    onChange={(event) => setExpected(event.target.value)}
                    placeholder={t("placeholder.amount")}
                  />
                </Field>
                <Field label={t("field.billedAmount")}>
                  <Input
                    inputMode="decimal"
                    value={billed}
                    onChange={(event) => setBilled(event.target.value)}
                    placeholder={t("placeholder.notProvided")}
                  />
                </Field>
              </div>
            </>
          )}
          {isSeries && (
            <Field label={t("field.expectedPerPeriod")}>
              <Input
                inputMode="decimal"
                value={expected}
                onChange={(event) => setExpected(event.target.value)}
                placeholder={t("placeholder.optional")}
              />
            </Field>
          )}
          <div className="finance-form-grid">
            <Field label={t("field.assignee")}>
              <Select
                value={assigned}
                onChange={(event) => setAssigned(event.target.value)}
              >
                <option value="">{t("value.noAssignee")}</option>
                {people.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t("field.reminder")}>
              <Select
                value={alertDays}
                onChange={(event) => setAlertDays(event.target.value)}
              >
                {[0, 1, 3, 5, 7, 14, 30].map((value) => (
                  <option key={value} value={value}>
                    {value === 0 ? t("reminder.sameDay") : t("reminder.days", { count: value })}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          {!isSeries && kind === "invoice" && (
            <Field label={t("field.invoiceCard")}>
              <Select
                value={instrumentId}
                onChange={(event) => setInstrumentId(event.target.value)}
              >
                <option value="">{t("value.selectCard")}</option>
                {instruments.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {editing && !isSeries && (
            <Field label={t("field.changeReason")}>
              <Input
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                maxLength={500}
                placeholder={t("placeholder.optional")}
              />
            </Field>
          )}
          <RequestError error={error} />
          <footer className="finance-form-actions">
            <Button variant="secondary" onClick={onClose}>
              {t("action.cancel")}
            </Button>
            <Button type="submit" busy={mutation.isPending}>
              {editing ? t("action.saveChanges") : t("action.createCharge")}
            </Button>
          </footer>
        </form>
      </section>
    </div>
  );
}

function ChargeDetail({
  charge,
  data,
  purchases,
  loadingPurchases,
  methods,
  instruments,
  categories,
  members,
  currentMemberId,
  catalogName,
  memberName,
  onClose,
  onEdit,
  onUpdated,
}: {
  charge: ChargeDto;
  data: FinanceData;
  purchases: FinancePurchase[];
  loadingPurchases: boolean;
  methods: CatalogEntryView[];
  instruments: CatalogEntryView[];
  categories: CatalogEntryView[];
  members: MemberView[];
  currentMemberId: string;
  catalogName: (id: string | null | undefined) => string;
  memberName: (id: string | null | undefined) => string;
  onClose: () => void;
  onEdit: () => void;
  onUpdated: (messageKey: string) => void;
}) {
  const { t } = useTranslation("finance");
  const client = useQueryClient();
  const lines = data.invoiceLines.filter((row) => row.chargeId === charge.id);
  const payments = data.payments.filter((row) => row.chargeId === charge.id);
  const activeLines = lines.filter((row) => !row.voidedAt);
  const knownCents = activeLines.reduce((sum, row) => sum + row.amountCents, 0);
  const difference =
    charge.billedCents == null ? null : charge.billedCents - knownCents;
  const [showPay, setShowPay] = useState(false);
  const [showInvoiceLine, setShowInvoiceLine] = useState(false);
  const [showPurchase, setShowPurchase] = useState(false);
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [message, setMessage] = useState<unknown>(null);
  const [reason, setReason] = useState("");
  const [paymentAmount, setPaymentAmount] = useState("");
  const [paymentDate, setPaymentDate] = useState(today());
  const [payer, setPayer] = useState(currentMemberId);
  const [method, setMethod] = useState("");
  const [paymentInstrument, setPaymentInstrument] = useState(
    charge.instrumentId ?? "",
  );
  const [lineKind, setLineKind] = useState<"charge" | "external">("charge");
  const [lineTitle, setLineTitle] = useState("");
  const [lineAmount, setLineAmount] = useState("");
  const [lineCategory, setLineCategory] = useState("");
  const [purchaseId, setPurchaseId] = useState("");
  const [purchaseAmount, setPurchaseAmount] = useState("");
  const [purchaseDescription, setPurchaseDescription] = useState("");
  const [installmentNumber, setInstallmentNumber] = useState("");
  const [installmentCount, setInstallmentCount] = useState("");
  const [paymentBeingEdited, setPaymentBeingEdited] =
    useState<PaymentDto | null>(null);
  const idempotency = useRef<{ payload: string; key: string } | null>(null);
  const purchasesByInstrument = purchases.filter(
    (row) =>
      !row.cancelledAt &&
      row.instrumentId === charge.instrumentId &&
      row.paymentMode === "invoice" &&
      !data.invoiceLines.some(
        (line) =>
          line.purchaseId === row.id &&
          !line.voidedAt &&
          line.installmentNumber == null,
      ),
  );
  const refresh = async (messageKey: string) => {
    await client.invalidateQueries({ queryKey: financeKey });
    setMessage(null);
    onUpdated(messageKey);
  };
  const paymentPayload = () => ({
    amountCents: cents(paymentAmount) ?? 0,
    occurredOn: paymentDate,
    payerMemberId: payer || null,
    paymentMethodId: method || null,
    instrumentId: paymentInstrument || null,
    paymentMode: methods.find((row) => row.id === method)?.paymentMode ?? null,
  });
  const paymentMutation = useMutation({
    mutationFn: async () => {
      const payload = paymentPayload();
      if (payload.amountCents < 0)
        throw new Error(t("error.amountMustBeNonNegative"));
      if (
        payload.amountCents === 0 &&
        (charge.billedCents !== 0 || charge.paidCents !== 0)
      )
        throw new Error(
          t("error.zeroPaymentRequiresZeroCharge"),
        );
      if (
        charge.billedCents != null &&
        payload.amountCents > Math.max(0, charge.billedCents - charge.paidCents)
      )
        throw new Error(t("error.paymentExceedsBalance"));
      const fingerprint = JSON.stringify({
        chargeId: charge.id,
        payload,
        replace: paymentBeingEdited?.id,
      });
      if (!idempotency.current || idempotency.current.payload !== fingerprint)
        idempotency.current = {
          payload: fingerprint,
          key: crypto.randomUUID(),
        };
      const key = idempotency.current.key;
      const result = paymentBeingEdited
        ? await api(`/api/finance/payments/${paymentBeingEdited.id}/replace`, {
            method: "POST",
            headers: { "Idempotency-Key": key },
            body: {
              reason: reason.trim(),
              replacement: { ...payload, reason: reason.trim() },
            },
          })
        : await api(`/api/finance/charges/${charge.id}/payments`, {
            method: "POST",
            headers: { "Idempotency-Key": key },
            body: { ...payload, reason: reason.trim() || undefined },
          });
      return result;
    },
    onSuccess: async () => {
      idempotency.current = null;
      await refresh(
        paymentBeingEdited
          ? "notice.paymentCorrected"
          : "notice.paymentRecorded",
      );
      setShowPay(false);
      setPaymentBeingEdited(null);
      setPaymentAmount("");
      setReason("");
    },
    onError: setMessage,
  });
  const simpleMutation = useMutation({
    mutationFn: (input: { path: string; body?: unknown }) =>
      api(input.path, { method: "POST", body: input.body ?? {} }),
    onSuccess: async () => {
      await refresh("notice.changeRecorded");
      setCancelId(null);
    },
    onError: setMessage,
  });
  const invoiceLineMutation = useMutation({
    mutationFn: () => {
      const amountCents = cents(lineAmount);
      if (!lineTitle.trim() || amountCents == null)
        throw new Error(t("error.descriptionAndAmountRequired"));
      return api(`/api/finance/invoices/${charge.id}/lines`, {
        body: {
          kind: lineKind,
          description: lineTitle.trim(),
          amountCents,
          categoryId: lineCategory || null,
        },
      });
    },
    onSuccess: () => {
      setShowInvoiceLine(false);
      setLineTitle("");
      setLineAmount("");
      return refresh("notice.invoiceLineAdded");
    },
    onError: setMessage,
  });
  const purchaseMutation = useMutation({
    mutationFn: () => {
      const purchase = purchases.find((row) => row.id === purchaseId);
      const amountCents = cents(purchaseAmount);
      if (
        !purchase ||
        amountCents == null ||
        amountCents < 0 ||
        !purchaseDescription.trim()
      )
        throw new Error(
          t("error.purchaseAndInstallmentRequired"),
        );
      const installment = installmentNumber.trim()
        ? Number(installmentNumber)
        : null;
      const count = installmentCount.trim() ? Number(installmentCount) : null;
      return api(`/api/finance/invoices/${charge.id}/purchases`, {
        body: {
          purchaseId,
          amountCents,
          description: purchaseDescription.trim(),
          installmentNumber: installment,
          installmentCount: count,
          categoryId: lineCategory || null,
        },
      });
    },
    onSuccess: () => {
      setShowPurchase(false);
      setPurchaseId("");
      setPurchaseAmount("");
      return refresh("notice.purchaseLinked");
    },
    onError: setMessage,
  });
  const selectedPurchase = purchases.find((row) => row.id === purchaseId);
  const startPaymentEdit = (payment: PaymentDto) => {
    setPaymentBeingEdited(payment);
    setPaymentAmount(moneyField(payment.amountCents));
    setPaymentDate(payment.occurredOn);
    setPayer(payment.payerMemberId ?? "");
    setMethod(payment.paymentMethodId ?? "");
    setPaymentInstrument(payment.instrumentId ?? "");
    setReason("");
    setShowPay(true);
  };
  return (
    <div
      className="finance-scrim"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside
        className="finance-panel finance-detail"
        role="dialog"
        aria-modal="true"
        aria-labelledby="finance-detail-title"
      >
        <header className="finance-panel-head">
          <div>
            <span className={`finance-status status-${charge.status}`}>
              {t(`status.${charge.status}`)}
            </span>
            <h2 id="finance-detail-title">{charge.title}</h2>
            <p>
              {formatCompetence(charge.competence)} ·{" "}
              {charge.kind === "invoice"
                ? t("kind.invoice")
                : charge.kind === "expense"
                  ? t("kind.expense")
                  : t("kind.bill")}
            </p>
          </div>
          <button
            className="icon-button"
            onClick={onClose}
            aria-label={t("action.closeDetail")}
          >
            <X size={17} />
          </button>
        </header>
        <div className="finance-detail-scroll">
          <div className="finance-detail-due">
            <CalendarDays size={15} />
            <span>
              {charge.overdue
                ? t("charge.overdueOn", { date: dateLabel(charge.dueOn) })
                : t("charge.dueOn", { date: dateLabel(charge.dueOn) })}
            </span>
            <strong>{money(charge.billedCents ?? charge.expectedCents, t)}</strong>
          </div>
          <div className="finance-detail-metrics">
            <div>
              <span>{t("charge.expected")}</span>
              <strong>{money(charge.expectedCents, t)}</strong>
            </div>
            <div>
              <span>{t("charge.billed")}</span>
              <strong>{money(charge.billedCents, t)}</strong>
            </div>
            {charge.billedCents != null && (
              <div>
                <span>{t("charge.paid")}</span>
                <strong>{money(charge.paidCents, t)}</strong>
              </div>
            )}
          </div>
          <dl className="finance-detail-meta">
            <div>
              <dt>{t("field.category")}</dt>
              <dd>
                {charge.categoryId
                  ? catalogName(charge.categoryId)
                  : t("value.noCategory")}
              </dd>
            </div>
            <div>
              <dt>{t("field.assignee")}</dt>
              <dd>{memberName(charge.assignedMemberId)}</dd>
            </div>
            {charge.instrumentId && (
              <div>
                <dt>{t("field.cardOrInstrument")}</dt>
                <dd>{catalogName(charge.instrumentId)}</dd>
              </div>
            )}
            <div>
              <dt>{t("field.competence")}</dt>
              <dd>{charge.competence.replace("-", "/")}</dd>
            </div>
          </dl>
          <EntityFieldsPanel scope="charge" recordId={charge.id} />
          {charge.kind === "invoice" && (
            <section className="finance-reconcile">
              <div className="finance-section-title">
                <div>
                  <h3>{t("invoice.reconciliation")}</h3>
                  <p>{t("invoice.reconciliationDescription")}</p>
                </div>
              </div>
              <div className="finance-reconcile-grid">
                <div>
                  <span>{t("invoice.total")}</span>
                  <strong>
                    {money(charge.billedCents ?? charge.expectedCents, t)}
                  </strong>
                </div>
                <div>
                  <span>{t("invoice.knownAmount")}</span>
                  <strong>{money(knownCents, t)}</strong>
                </div>
                <div>
                  <span>{t("invoice.amountToIdentify")}</span>
                  <strong
                    className={
                      difference != null && difference !== 0
                        ? "has-difference"
                        : ""
                    }
                  >
                    {difference == null ? t("invoice.enterTotal") : money(difference, t)}
                  </strong>
                </div>
              </div>
              <div className="finance-detail-actions">
                <Button
                  variant="secondary"
                  onClick={() => setShowPurchase((show) => !show)}
                >
                  <CreditCard size={14} /> {t("action.linkPurchase")}
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => setShowInvoiceLine((show) => !show)}
                >
                  <Plus size={14} /> {t("action.addInvoiceCharge")}
                </Button>
              </div>
              {showPurchase && (
                <div className="finance-inline-form">
                  <h4>{t("invoice.linkCardPurchase")}</h4>
                  {loadingPurchases ? (
                    <p>{t("invoice.loadingPurchases")}</p>
                  ) : purchasesByInstrument.length === 0 ? (
                    <p>
                      {t("invoice.noPurchasesAvailable")}
                    </p>
                  ) : (
                    <>
                      <Field label={t("field.purchase")}>
                        <Select
                          value={purchaseId}
                          onChange={(event) => {
                            setPurchaseId(event.target.value);
                            const selected = purchases.find(
                              (row) => row.id === event.target.value,
                            );
                            if (selected) {
                              const value =
                                selected.totalCents ??
                                selected.lines.reduce(
                                  (sum, line) => sum + (line.lineCents ?? 0),
                                  0,
                                );
                              const priorLines = data.invoiceLines.filter(
                                (line) =>
                                  line.purchaseId === selected.id &&
                                  !line.voidedAt,
                              );
                              const priorInstallments = priorLines.filter(
                                (line) => line.installmentNumber != null,
                              );
                              if (priorInstallments.length) {
                                const count =
                                  priorInstallments[0]?.installmentCount ?? 1;
                                const used = new Set(
                                  priorInstallments.map(
                                    (line) => line.installmentNumber,
                                  ),
                                );
                                const nextNumber =
                                  Array.from(
                                    { length: count },
                                    (_, index) => index + 1,
                                  ).find((number) => !used.has(number)) ??
                                  count;
                                const remaining =
                                  value -
                                  priorInstallments.reduce(
                                    (sum, line) => sum + line.amountCents,
                                    0,
                                  );
                                const remainingParts = Math.max(
                                  1,
                                  count - priorInstallments.length,
                                );
                                setInstallmentCount(String(count));
                                setInstallmentNumber(String(nextNumber));
                                setPurchaseAmount(
                                  moneyField(
                                    nextNumber === count
                                      ? remaining
                                      : Math.round(remaining / remainingParts),
                                  ),
                                );
                              } else {
                                setInstallmentCount("");
                                setInstallmentNumber("");
                                setPurchaseAmount(moneyField(value));
                              }
                              setPurchaseDescription(
                                selected.lines
                                  .map(
                                    (line) =>
                                      line.description ?? t("invoice.purchaseItem"),
                                  )
                                  .join(", ")
                                  .slice(0, 120),
                              );
                            }
                          }}
                        >
                          <option value="">
                            {t("invoice.selectCompatiblePurchase")}
                          </option>
                          {purchasesByInstrument.map((row) => (
                            <option key={row.id} value={row.id}>
                              {dateLabel(row.occurredOn)} ·{" "}
                              {row.lines
                                .map((line) => line.description ?? t("invoice.item"))
                                .join(", ")}{" "}
                              ·{" "}
                              {money(
                                row.totalCents ??
                                  row.lines.reduce(
                                    (sum, line) => sum + (line.lineCents ?? 0),
                                    0,
                                  ),
                                t,
                              )}
                            </option>
                          ))}
                        </Select>
                      </Field>
                      {selectedPurchase && (
                        <PurchaseLinkFields
                          description={purchaseDescription}
                          setDescription={setPurchaseDescription}
                          amount={purchaseAmount}
                          setAmount={setPurchaseAmount}
                          installmentNumber={installmentNumber}
                          setInstallmentNumber={setInstallmentNumber}
                          installmentCount={installmentCount}
                          setInstallmentCount={setInstallmentCount}
                          categoryId={lineCategory}
                          setCategoryId={setLineCategory}
                          categories={categories}
                          totalCents={
                            selectedPurchase.totalCents ??
                            selectedPurchase.lines.reduce(
                              (sum, line) => sum + (line.lineCents ?? 0),
                              0,
                            )
                          }
                        />
                      )}
                    </>
                  )}
                  <div className="finance-form-actions">
                    <Button
                      variant="secondary"
                      onClick={() => setShowPurchase(false)}
                    >
                      {t("action.cancel")}
                    </Button>
                    <Button
                      busy={purchaseMutation.isPending}
                      disabled={!selectedPurchase}
                      onClick={() => purchaseMutation.mutate()}
                    >
                      {t("action.linkToInvoice")}
                    </Button>
                  </div>
                  <RequestError error={purchaseMutation.error} />
                </div>
              )}
              {showInvoiceLine && (
                <div className="finance-inline-form">
                  <h4>{t("invoice.addValueTitle")}</h4>
                  <div className="finance-form-grid">
                    <Field label={t("field.type")}>
                      <Select
                        value={lineKind}
                        onChange={(event) =>
                          setLineKind(
                            event.target.value as "charge" | "external",
                          )
                        }
                      >
                        <option value="charge">{t("invoiceLine.charge")}</option>
                        <option value="external">{t("invoiceLine.external")}</option>
                      </Select>
                    </Field>
                    <Field label={t("field.description")}>
                      <Input
                        value={lineTitle}
                        onChange={(event) => setLineTitle(event.target.value)}
                        placeholder={t("placeholder.invoiceLine")}
                      />
                    </Field>
                  </div>
                  <div className="finance-form-grid">
                    <Field label={t("field.amount")}>
                      <Input
                        inputMode="decimal"
                        value={lineAmount}
                        onChange={(event) => setLineAmount(event.target.value)}
                        placeholder={t("placeholder.amount")}
                      />
                    </Field>
                    <Field label={t("field.category")}>
                      <Select
                        value={lineCategory}
                        onChange={(event) =>
                          setLineCategory(event.target.value)
                        }
                      >
                        <option value="">{t("value.noCategory")}</option>
                        {categories.map((row) => (
                          <option key={row.id} value={row.id}>
                            {row.name}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  </div>
                  <RequestError error={invoiceLineMutation.error} />
                  <div className="finance-form-actions">
                    <Button
                      variant="secondary"
                      onClick={() => setShowInvoiceLine(false)}
                    >
                      {t("action.cancel")}
                    </Button>
                    <Button
                      busy={invoiceLineMutation.isPending}
                      onClick={() => invoiceLineMutation.mutate()}
                    >
                      {t("action.addLine")}
                    </Button>
                  </div>
                </div>
              )}
              <InvoiceLines
                lines={lines}
                catalogName={catalogName}
                onCancel={(id) => {
                  setCancelId(id);
                  setReason("");
                }}
              />
              {cancelId && lines.some((row) => row.id === cancelId) && (
                <ReasonConfirm
                  title={t("invoiceLine.cancelTitle")}
                  reason={reason}
                  setReason={setReason}
                  busy={simpleMutation.isPending}
                  onCancel={() => setCancelId(null)}
                  onConfirm={() =>
                    simpleMutation.mutate({
                      path: `/api/finance/invoice-lines/${cancelId}/void`,
                      body: { reason: reason.trim() },
                    })
                  }
                />
              )}
            </section>
          )}
          <section className="finance-payments">
            <div className="finance-section-title">
              <div>
                <h3>{t("payment.title")}</h3>
                <p>{t("payment.description")}</p>
              </div>
              {charge.status !== "paid" && charge.status !== "waived" && (
                <Button
                  onClick={() => {
                    setPaymentBeingEdited(null);
                    setPaymentAmount(
                      moneyField(
                        charge.billedCents == null
                          ? null
                          : Math.max(0, charge.billedCents - charge.paidCents),
                      ),
                    );
                    setPaymentDate(today());
                    setPayer(currentMemberId);
                    setMethod("");
                    setPaymentInstrument(charge.instrumentId ?? "");
                    setReason("");
                    setShowPay((show) => !show);
                  }}
                >
                  {t("action.recordPayment")}
                </Button>
              )}
            </div>
            {showPay && (
              <div className="finance-inline-form">
                <h4>
                  {paymentBeingEdited ? t("form.correctPayment") : t("form.newPayment")}
                </h4>
                <div className="finance-form-grid">
                  <Field label={t("field.paidAmount")}>
                    <Input
                      inputMode="decimal"
                      value={paymentAmount}
                      onChange={(event) => setPaymentAmount(event.target.value)}
                      placeholder={t("placeholder.amount")}
                    />
                  </Field>
                  <Field label={t("field.actualDate")}>
                    <Input
                      type="date"
                      value={paymentDate}
                      onChange={(event) => setPaymentDate(event.target.value)}
                    />
                  </Field>
                </div>
                {charge.billedCents === 0 && charge.paidCents === 0 && (
                  <p className="finance-muted">
                    {t("payment.zeroAmountInstruction")}
                  </p>
                )}
                <div className="finance-form-grid">
                  <Field label={t("field.paidBy")}>
                    <Select
                      value={payer}
                      onChange={(event) => setPayer(event.target.value)}
                    >
                      <option value="">{t("value.memberNotProvided")}</option>
                      {members.map((row) => (
                        <option key={row.id} value={row.id}>
                          {row.name}
                          {row.archivedAt ? ` (${t("value.archived")})` : ""}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label={t("field.paymentMethod")}>
                    <Select
                      value={method}
                      onChange={(event) => setMethod(event.target.value)}
                    >
                      <option value="">{t("value.notProvided")}</option>
                      {methods.map((row) => (
                        <option key={row.id} value={row.id}>
                          {row.name}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
                {methods.find((row) => row.id === method)?.paymentMode ===
                  "invoice" && (
                  <Field label={t("field.cardOrInstrument")}>
                    <Select
                      value={paymentInstrument}
                      onChange={(event) =>
                        setPaymentInstrument(event.target.value)
                      }
                    >
                      <option value="">{t("value.selectCard")}</option>
                      {instruments.map((row) => (
                        <option key={row.id} value={row.id}>
                          {row.name}
                        </option>
                      ))}
                    </Select>
                  </Field>
                )}
                {paymentBeingEdited && (
                  <Field label={t("field.correctionReason")}>
                    <Textarea
                      required
                      value={reason}
                      onChange={(event) => setReason(event.target.value)}
                      maxLength={500}
                      placeholder={t("placeholder.correctionReason")}
                    />
                  </Field>
                )}
                <RequestError error={paymentMutation.error} />
                <div className="finance-form-actions">
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setShowPay(false);
                      setPaymentBeingEdited(null);
                    }}
                  >
                    {t("action.cancel")}
                  </Button>
                  <Button
                    busy={paymentMutation.isPending}
                    onClick={() => paymentMutation.mutate()}
                  >
                    {paymentBeingEdited
                      ? t("action.saveCorrection")
                      : charge.billedCents === 0
                        ? t("action.confirmSettlement")
                        : t("action.confirmPayment")}
                  </Button>
                </div>
              </div>
            )}
            {payments.filter((row) => !row.voidedAt).length ? (
              <div className="finance-payment-list">
                {payments
                  .filter((row) => !row.voidedAt)
                  .map((row) => (
                    <article className="finance-payment-record" key={row.id}>
                      <div className="finance-payment-row">
                        <span className="payment-check">
                          <Check size={14} />
                        </span>
                        <div>
                          <strong>{money(row.amountCents, t)}</strong>
                          <span>
                            {dateLabel(row.occurredOn)} ·{" "}
                            {memberName(row.payerMemberId)}
                            {row.paymentMethodId
                              ? ` · ${catalogName(row.paymentMethodId)}`
                              : ""}
                            {row.instrumentId
                              ? ` · ${catalogName(row.instrumentId)}`
                              : ""}
                          </span>
                        </div>
                        <button
                          className="finance-text-button"
                          onClick={() => startPaymentEdit(row)}
                        >
                          {t("action.correct")}
                        </button>
                        <button
                          className="finance-text-button danger"
                          onClick={() => {
                            setCancelId(row.id);
                            setReason("");
                          }}
                        >
                          {t("action.cancel")}
                        </button>
                      </div>
                      <ReceiptPanel scope="payment" recordId={row.id} />
                    </article>
                  ))}
              </div>
            ) : (
              <p className="finance-inline-empty">
                {t("empty.noPayments")}
              </p>
            )}
            {payments.some((row) => row.voidedAt) && (
              <details className="finance-history">
                <summary>{t("payment.cancelledPayments")}</summary>
                {payments
                  .filter((row) => row.voidedAt)
                  .map((row) => (
                    <p key={row.id}>
                      {money(row.amountCents, t)} · {dateLabel(row.occurredOn)} · {t("status.cancelled")}
                    </p>
                  ))}
              </details>
            )}
            {cancelId && payments.some((row) => row.id === cancelId) && (
              <ReasonConfirm
                title={t("payment.cancelTitle")}
                reason={reason}
                setReason={setReason}
                busy={simpleMutation.isPending}
                onCancel={() => setCancelId(null)}
                onConfirm={() =>
                  simpleMutation.mutate({
                    path: `/api/finance/payments/${cancelId}/void`,
                    body: { reason: reason.trim() },
                  })
                }
              />
            )}
          </section>
          <div className="finance-detail-actions finance-detail-footer">
            <Button variant="secondary" onClick={onEdit}>
              {t("action.editCharge")}
            </Button>
            {charge.status !== "paid" && charge.status !== "waived" && (
              <Button
                variant="secondary"
                onClick={() => {
                  setCancelId("waive");
                  setReason("");
                }}
              >
                {t("action.waiveCharge")}
              </Button>
            )}
          </div>
          {cancelId === "waive" && (
            <ReasonConfirm
              title={t("action.waiveCharge")}
              reason={reason}
              setReason={setReason}
              busy={simpleMutation.isPending}
              onCancel={() => setCancelId(null)}
              onConfirm={() =>
                simpleMutation.mutate({
                  path: `/api/finance/charges/${charge.id}/waive`,
                  body: { reason: reason.trim() },
                })
              }
            />
          )}
          <RequestError error={message} />
        </div>
      </aside>
    </div>
  );
}

function PurchaseLinkFields({
  description,
  setDescription,
  amount,
  setAmount,
  installmentNumber,
  setInstallmentNumber,
  installmentCount,
  setInstallmentCount,
  categoryId,
  setCategoryId,
  categories,
  totalCents,
}: {
  description: string;
  setDescription: (value: string) => void;
  amount: string;
  setAmount: (value: string) => void;
  installmentNumber: string;
  setInstallmentNumber: (value: string) => void;
  installmentCount: string;
  setInstallmentCount: (value: string) => void;
  categoryId: string;
  setCategoryId: (value: string) => void;
  categories: CatalogEntryView[];
  totalCents: number;
}) {
  const { t } = useTranslation("finance");
  return (
    <>
      <div className="finance-form-grid">
        <Field label={t("field.description")}>
          <Input
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </Field>
        <Field label={t("field.purchaseOrInstallmentAmount")}>
          <Input
            inputMode="decimal"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
          />
        </Field>
      </div>
      <div className="finance-form-grid">
        <Field label={t("field.installment")}>
          <Input
            type="number"
            min={1}
            value={installmentNumber}
            onChange={(event) => setInstallmentNumber(event.target.value)}
            placeholder={t("placeholder.fullPurchase")}
          />
        </Field>
        <Field label={t("field.installmentCount")}>
          <Input
            type="number"
            min={1}
            value={installmentCount}
            onChange={(event) => {
              const value = event.target.value;
              setInstallmentCount(value);
              const count = Number(value);
              if (value && Number.isInteger(count) && count > 0) {
                if (!installmentNumber) setInstallmentNumber("1");
                setAmount(moneyField(Math.round(totalCents / count)));
              } else {
                setInstallmentNumber("");
                setAmount(moneyField(totalCents));
              }
            }}
            placeholder={t("placeholder.fullPurchase")}
          />
        </Field>
      </div>
      <Field label={t("field.category")}>
        <Select
          value={categoryId}
          onChange={(event) => setCategoryId(event.target.value)}
        >
          <option value="">{t("value.noCategory")}</option>
          {categories.map((row) => (
            <option key={row.id} value={row.id}>
              {row.name}
            </option>
          ))}
        </Select>
        <span className="field-hint">
          {t("invoice.knownPurchaseAmount", { amount: money(totalCents, t) })}
        </span>
      </Field>
    </>
  );
}

function InvoiceLines({
  lines,
  catalogName,
  onCancel,
}: {
  lines: InvoiceLineDto[];
  catalogName: (id: string | null | undefined) => string;
  onCancel: (id: string) => void;
}) {
  const { t } = useTranslation("finance");
  if (!lines.length)
    return (
      <p className="finance-inline-empty">
        {t("invoice.noLines")}
      </p>
    );
  return (
    <div className="finance-invoice-lines">
      <h4>{t("invoice.linesTitle")}</h4>
      {lines.map((line) => (
        <article
          key={line.id}
          className={`finance-invoice-line ${line.voidedAt ? "is-voided" : ""}`}
        >
          <span className="line-type-icon">
            {line.kind === "purchase" ? (
              <CreditCard size={14} />
            ) : (
              <FileText size={14} />
            )}
          </span>
          <div>
            <strong>{line.description}</strong>
            <span>
              {line.kind === "purchase"
                ? t("kind.purchase")
                : line.kind === "external"
                  ? t("invoiceLine.external")
                  : t("invoiceLine.charge")}
              {line.installmentNumber && line.installmentCount
                ? ` · ${t("invoice.installmentOf", { current: line.installmentNumber, total: line.installmentCount })}`
                : ""}
              {line.categoryId
                ? ` · ${catalogName(line.categoryId)}`
                : ` · ${t("value.noCategory")}`}
            </span>
          </div>
          <strong>{money(line.amountCents, t)}</strong>
          {!line.voidedAt && (
            <button
              className="finance-text-button danger"
              onClick={() => onCancel(line.id)}
            >
              {t("action.cancel")}
            </button>
          )}
          {line.voidedAt && <small>{t("status.cancelled")}</small>}
        </article>
      ))}
    </div>
  );
}

function ReasonConfirm({
  title,
  reason,
  setReason,
  busy,
  onCancel,
  onConfirm,
}: {
  title: string;
  reason: string;
  setReason: (value: string) => void;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation("finance");
  return (
    <div className="finance-confirm">
      <strong>{title}</strong>
      <Field label={t("field.reasonRequired")}>
        <Textarea
          required
          maxLength={500}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          placeholder={t("placeholder.reason")}
        />
      </Field>
      <div className="finance-form-actions">
        <Button variant="secondary" onClick={onCancel}>
          {t("action.back")}
        </Button>
        <Button disabled={!reason.trim()} busy={busy} onClick={onConfirm}>
          {t("action.confirm")}
        </Button>
      </div>
    </div>
  );
}
