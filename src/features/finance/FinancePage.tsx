import { useEffect, useMemo, useRef, useState } from "react";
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
import {
  buildFinanceFormRequest,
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

const money = (cents: number | null | undefined) =>
  cents == null
    ? "Sem valor informado"
    : new Intl.NumberFormat("pt-BR", {
        style: "currency",
        currency: "BRL",
      }).format(cents / 100);
const dateLabel = (value: string) =>
  new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(`${value.slice(0, 10)}T12:00:00Z`));
const today = () => new Date().toLocaleDateString("en-CA");
const currentCompetence = () => today().slice(0, 7);
const cents = (value: string) =>
  value.trim() === ""
    ? null
    : Math.round(Number(value.replace(",", ".")) * 100);
const moneyField = (value: number | null) =>
  value == null ? "" : (value / 100).toFixed(2).replace(".", ",");
const formatPeriodicity = (months: number) =>
  months === 1
    ? "Todo mês"
    : months === 12
      ? "Todo ano"
      : `A cada ${months} meses`;
const statusLabel: Record<ChargeDto["status"], string> = {
  open: "Em aberto",
  partial: "Parcial",
  paid: "Quitada",
  waived: "Dispensada",
};
type Filter = "todas" | "atrasadas" | "proximas" | "abertas";
type FinancePurchase = Purchase & {
  cancelledAt?: string | null;
  paymentMode?: "direct" | "invoice" | null;
};

function RequestError({ error }: { error: unknown }) {
  return error ? (
    <p className="finance-error" role="alert">
      {error instanceof Error
        ? error.message
        : "Não foi possível concluir esta ação."}
    </p>
  ) : null;
}

export function FinancePage() {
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
  const [notice, setNotice] = useState("");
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
    members.find((row) => row.id === id)?.name ?? "Morador não identificado";
  const catalogName = (id: string | null | undefined) =>
    catalog.find((row) => row.id === id)?.name ?? "Cadastro arquivado";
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
        <div className="finance-loading" aria-label="Carregando contas">
          <span />
        </div>
      </main>
    );
  if (query.error)
    return (
      <main className="content-wrap finance-page">
        <div className="page-heading">
          <h1>Contas e faturas</h1>
        </div>
        <RequestError error={query.error} />
        <Button onClick={() => query.refetch()}>Tentar novamente</Button>
      </main>
    );

  return (
    <main className="content-wrap finance-page">
      <header className="finance-heading">
        <div className="page-heading">
          <h1>Contas e faturas</h1>
          <p>
            Acompanhe vencimentos, pagamentos e o que ainda falta identificar em
            cada fatura.
          </p>
        </div>
        <Button
          onClick={() => {
            setActiveId(null);
            setEditor("expense");
          }}
        >
          <Plus size={15} /> Nova conta
        </Button>
      </header>
      <section className="finance-summary" aria-label="Resumo financeiro">
        <div>
          <span>Em aberto</span>
          <strong>{money(openCents)}</strong>
          <small>
            {
              allCharges.filter(
                (row) => row.status === "open" || row.status === "partial",
              ).length
            }{" "}
            cobranças
          </small>
        </div>
        <div className={overdueCount ? "summary-alert" : ""}>
          <span>Vencidas</span>
          <strong>{overdueCount}</strong>
          <small>
            {overdueCount ? "Precisam de atenção" : "Nenhuma cobrança vencida"}
          </small>
        </div>
        <div>
          <span>Próximos 14 dias</span>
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
          <small>Vencimentos próximos</small>
        </div>
      </section>
      <div className="finance-toolbar">
        <div
          className="finance-filters"
          role="group"
          aria-label="Filtrar cobranças"
        >
          {(
            [
              ["todas", "Todas"],
              [
                "atrasadas",
                `Atrasadas${overdueCount ? ` · ${overdueCount}` : ""}`,
              ],
              ["proximas", "Próximas"],
              ["abertas", "Em aberto"],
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
              {label}
            </button>
          ))}
        </div>
        <Button variant="secondary" onClick={() => setEditor("series")}>
          <CalendarDays size={15} /> Nova recorrência
        </Button>
      </div>
      <RequestError error={query.error} />
      {notice && (
        <p className="finance-notice" role="status">
          <Check size={15} />
          {notice}
          <button onClick={() => setNotice("")} aria-label="Fechar aviso">
            <X size={14} />
          </button>
        </p>
      )}
      <section className="finance-list" aria-label="Cobranças">
        <div className="finance-list-head">
          <h2>Cobranças</h2>
          <span>
            {visible.length} {visible.length === 1 ? "registro" : "registros"}
          </span>
        </div>
        {visible.length === 0 ? (
          <div className="finance-empty">
            <div className="finance-empty-icon">
              <ReceiptText size={19} />
            </div>
            <strong>
              {allCharges.length
                ? "Nenhuma cobrança neste filtro"
                : "Sua lista financeira começa aqui"}
            </strong>
            <p>
              {allCharges.length
                ? "Escolha outro período para ver as cobranças registradas."
                : "Crie uma conta recorrente ou registre uma despesa avulsa."}
            </p>
            {allCharges.length ? (
              <Button
                variant="secondary"
                onClick={() => {
                  setFilter("todas");
                  updateQuery("status", null);
                }}
              >
                Ver todas
              </Button>
            ) : (
              <Button onClick={() => setEditor("series")}>
                <Plus size={15} /> Criar conta recorrente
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
          <h2>Contas recorrentes</h2>
          <span>{data?.series.length ?? 0}</span>
          <button
            className="finance-text-button"
            onClick={() => setEditor("series")}
          >
            Gerenciar <ChevronRight size={14} />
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
            Ainda não há contas recorrentes. Cadastre água, energia, internet ou
            cartão para acompanhar cada competência.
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
            setNotice(message);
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
          onUpdated={(message) => setNotice(message)}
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
        setNotice(
          series.pausedAt
            ? `“${series.title}” retomada.`
            : `“${series.title}” pausada.`,
        );
      })
      .catch((error: unknown) =>
        setNotice(
          error instanceof Error
            ? error.message
            : "Não foi possível alterar a recorrência.",
        ),
      );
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
  const due =
    charge.status === "waived"
      ? "Dispensada"
      : charge.overdue
        ? `Venceu em ${dateLabel(charge.dueOn)}`
        : `Vence ${dateLabel(charge.dueOn)}`;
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
          {charge.competence.replace("-", "/")} ·{" "}
          {charge.categoryId ? catalogName(charge.categoryId) : "Sem categoria"}
        </span>
      </span>
      <span className={`finance-due ${charge.overdue ? "overdue" : ""}`}>
        <CalendarDays size={13} />
        {due}
      </span>
      <span className="finance-amount">
        <strong>{money(charge.billedCents ?? charge.expectedCents)}</strong>
        {charge.expectedCents != null &&
          charge.billedCents != null &&
          charge.expectedCents !== charge.billedCents && (
            <small>Previsto {money(charge.expectedCents)}</small>
          )}
        {outstanding != null && charge.paidCents > 0 && (
          <small>Falta {money(outstanding)}</small>
        )}
      </span>
      <span className={`finance-status status-${charge.status}`}>
        {charge.overdue ? <CircleAlert size={12} /> : null}
        {statusLabel[charge.status]}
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
          {formatPeriodicity(series.periodicityMonths)} · vence dia{" "}
          {series.dueDay} ·{" "}
          {series.categoryId ? catalogName(series.categoryId) : "Sem categoria"}
        </span>
      </div>
      <div className="finance-series-value">
        {money(series.expectedCents)}
        <small>
          {series.pausedAt ? "Pausada" : `Próxima: ${series.dueDay}º dia`}
        </small>
      </div>
      <button className="finance-text-button" onClick={onEdit}>
        Editar
      </button>
      <button className="finance-text-button" onClick={onToggle}>
        {series.pausedAt ? "Retomar" : "Pausar"}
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
  onSaved: (message: string) => void;
}) {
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
        throw new Error("Informe um valor previsto válido.");
      if (!title.trim()) throw new Error("Informe o nome da conta.");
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
        throw new Error("Informe um valor cobrado válido.");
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
            ? "Recorrência atualizada."
            : "Recorrência criada."
          : editing
            ? "Cobrança atualizada."
            : "Despesa registrada.",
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
                  ? "Editar recorrência"
                  : "Editar cobrança"
                : isSeries
                  ? "Nova conta recorrente"
                  : "Nova despesa"}
            </h2>
            <p>
              {isSeries
                ? "Defina como cada competência será prevista."
                : "Registre vencimento, valores e responsável."}
            </p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Fechar">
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
          <Field label="Nome">
            <Input
              required
              maxLength={160}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="Ex.: Internet, água ou energia"
            />
          </Field>
          <div className="finance-form-grid">
            <Field label="Tipo">
              <Select
                value={kind}
                onChange={(event) => setKind(event.target.value as FinanceKind)}
              >
                {financeKindsForMode(isSeries).map((value) => (
                  <option key={value} value={value}>
                    {value === "bill"
                      ? "Conta recorrente"
                      : value === "expense"
                        ? "Despesa avulsa"
                        : "Fatura de cartão"}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Categoria">
              <Select
                value={categoryId}
                onChange={(event) => setCategoryId(event.target.value)}
              >
                <option value="">Sem categoria</option>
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
                <Field label="Cartão ou instrumento">
                  <Select
                    value={instrumentId}
                    onChange={(event) => setInstrumentId(event.target.value)}
                  >
                    <option value="">Selecione o cartão</option>
                    {instruments.map((row) => (
                      <option key={row.id} value={row.id}>
                        {row.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              )}
              <div className="finance-form-grid">
                <Field label="Periodicidade">
                  <Select
                    value={periodicity}
                    onChange={(event) => setPeriodicity(event.target.value)}
                  >
                    {[
                      [1, "Todo mês"],
                      [2, "A cada 2 meses"],
                      [3, "A cada 3 meses"],
                      [6, "A cada 6 meses"],
                      [12, "Todo ano"],
                    ].map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Início">
                  <Input
                    required
                    type="date"
                    value={startsOn}
                    onChange={(event) => setStartsOn(event.target.value)}
                  />
                </Field>
              </div>
              <div className="finance-form-grid">
                <Field label="Dia do vencimento">
                  <Input
                    required
                    type="number"
                    min={1}
                    max={31}
                    value={dueDay}
                    onChange={(event) => setDueDay(event.target.value)}
                  />
                </Field>
                <Field label="Mês do vencimento">
                  <Input
                    type="number"
                    min={-24}
                    max={24}
                    value={offset}
                    onChange={(event) => setOffset(event.target.value)}
                  />
                  <span className="field-hint">
                    Deslocamento em relação à competência (meses).
                  </span>
                </Field>
              </div>
            </>
          ) : (
            <>
              <div className="finance-form-grid">
                <Field label="Competência">
                  <Input
                    required
                    type="month"
                    value={competence}
                    onChange={(event) => setCompetence(event.target.value)}
                  />
                </Field>
                <Field label="Vencimento">
                  <Input
                    required
                    type="date"
                    value={dueOn}
                    onChange={(event) => setDueOn(event.target.value)}
                  />
                </Field>
              </div>
              <div className="finance-form-grid">
                <Field label="Valor previsto">
                  <Input
                    inputMode="decimal"
                    value={expected}
                    onChange={(event) => setExpected(event.target.value)}
                    placeholder="0,00"
                  />
                </Field>
                <Field label="Valor cobrado">
                  <Input
                    inputMode="decimal"
                    value={billed}
                    onChange={(event) => setBilled(event.target.value)}
                    placeholder="Ainda não informado"
                  />
                </Field>
              </div>
            </>
          )}
          {isSeries && (
            <Field label="Valor previsto por competência">
              <Input
                inputMode="decimal"
                value={expected}
                onChange={(event) => setExpected(event.target.value)}
                placeholder="Opcional"
              />
            </Field>
          )}
          <div className="finance-form-grid">
            <Field label="Responsável">
              <Select
                value={assigned}
                onChange={(event) => setAssigned(event.target.value)}
              >
                <option value="">Sem responsável</option>
                {people.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Avisar com antecedência">
              <Select
                value={alertDays}
                onChange={(event) => setAlertDays(event.target.value)}
              >
                {[0, 1, 3, 5, 7, 14, 30].map((value) => (
                  <option key={value} value={value}>
                    {value === 0 ? "No dia" : `${value} dias`}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          {!isSeries && kind === "invoice" && (
            <Field label="Cartão da fatura">
              <Select
                value={instrumentId}
                onChange={(event) => setInstrumentId(event.target.value)}
              >
                <option value="">Selecione o cartão</option>
                {instruments.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {editing && !isSeries && (
            <Field label="Motivo da alteração">
              <Input
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                maxLength={500}
                placeholder="Opcional"
              />
            </Field>
          )}
          <RequestError error={error} />
          <footer className="finance-form-actions">
            <Button variant="secondary" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" busy={mutation.isPending}>
              {editing ? "Salvar alterações" : "Criar cobrança"}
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
  onUpdated: (message: string) => void;
}) {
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
  const refresh = async (text: string) => {
    await client.invalidateQueries({ queryKey: financeKey });
    setMessage(null);
    onUpdated(text);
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
        throw new Error("Informe um valor igual ou maior que zero.");
      if (
        payload.amountCents === 0 &&
        (charge.billedCents !== 0 || charge.paidCents !== 0)
      )
        throw new Error(
          "Só é possível confirmar pagamento de zero quando a cobrança estiver em zero.",
        );
      if (
        charge.billedCents != null &&
        payload.amountCents > Math.max(0, charge.billedCents - charge.paidCents)
      )
        throw new Error("O pagamento ultrapassa o saldo devido.");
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
          ? "Pagamento corrigido e preservado no histórico."
          : "Pagamento registrado.",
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
      await refresh("Alteração registrada.");
      setCancelId(null);
    },
    onError: setMessage,
  });
  const invoiceLineMutation = useMutation({
    mutationFn: () => {
      const amountCents = cents(lineAmount);
      if (!lineTitle.trim() || amountCents == null)
        throw new Error("Preencha a descrição e o valor.");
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
      return refresh("Linha da fatura adicionada.");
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
          "Selecione uma compra e informe a parcela que pertence a esta fatura.",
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
      return refresh("Compra vinculada à fatura.");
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
              {statusLabel[charge.status]}
            </span>
            <h2 id="finance-detail-title">{charge.title}</h2>
            <p>
              {charge.competence.replace("-", "/")} ·{" "}
              {charge.kind === "invoice"
                ? "Fatura"
                : charge.kind === "expense"
                  ? "Despesa avulsa"
                  : "Conta"}
            </p>
          </div>
          <button
            className="icon-button"
            onClick={onClose}
            aria-label="Fechar detalhe"
          >
            <X size={17} />
          </button>
        </header>
        <div className="finance-detail-scroll">
          <div className="finance-detail-due">
            <CalendarDays size={15} />
            <span>
              {charge.overdue
                ? `Vencida em ${dateLabel(charge.dueOn)}`
                : `Vencimento em ${dateLabel(charge.dueOn)}`}
            </span>
            <strong>{money(charge.billedCents ?? charge.expectedCents)}</strong>
          </div>
          <div className="finance-detail-metrics">
            <div>
              <span>Previsto</span>
              <strong>{money(charge.expectedCents)}</strong>
            </div>
            <div>
              <span>Cobrado</span>
              <strong>{money(charge.billedCents)}</strong>
            </div>
            {charge.billedCents != null && (
              <div>
                <span>Pago</span>
                <strong>{money(charge.paidCents)}</strong>
              </div>
            )}
          </div>
          <dl className="finance-detail-meta">
            <div>
              <dt>Categoria</dt>
              <dd>
                {charge.categoryId
                  ? catalogName(charge.categoryId)
                  : "Sem categoria"}
              </dd>
            </div>
            <div>
              <dt>Responsável</dt>
              <dd>{memberName(charge.assignedMemberId)}</dd>
            </div>
            {charge.instrumentId && (
              <div>
                <dt>Cartão ou instrumento</dt>
                <dd>{catalogName(charge.instrumentId)}</dd>
              </div>
            )}
            <div>
              <dt>Competência</dt>
              <dd>{charge.competence.replace("-", "/")}</dd>
            </div>
          </dl>
          <EntityFieldsPanel scope="charge" recordId={charge.id} />
          {charge.kind === "invoice" && (
            <section className="finance-reconcile">
              <div className="finance-section-title">
                <div>
                  <h3>Conciliação da fatura</h3>
                  <p>Compras vinculadas e valores ainda sem identificação.</p>
                </div>
              </div>
              <div className="finance-reconcile-grid">
                <div>
                  <span>Total da fatura</span>
                  <strong>
                    {money(charge.billedCents ?? charge.expectedCents)}
                  </strong>
                </div>
                <div>
                  <span>Valor conhecido</span>
                  <strong>{money(knownCents)}</strong>
                </div>
                <div>
                  <span>Diferença a identificar</span>
                  <strong
                    className={
                      difference != null && difference !== 0
                        ? "has-difference"
                        : ""
                    }
                  >
                    {difference == null ? "Informe o total" : money(difference)}
                  </strong>
                </div>
              </div>
              <div className="finance-detail-actions">
                <Button
                  variant="secondary"
                  onClick={() => setShowPurchase((show) => !show)}
                >
                  <CreditCard size={14} /> Vincular compra
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => setShowInvoiceLine((show) => !show)}
                >
                  <Plus size={14} /> Lançar encargo ou gasto
                </Button>
              </div>
              {showPurchase && (
                <div className="finance-inline-form">
                  <h4>Vincular compra do cartão</h4>
                  {loadingPurchases ? (
                    <p>Carregando compras…</p>
                  ) : purchasesByInstrument.length === 0 ? (
                    <p>
                      Não há compras deste cartão disponíveis para conciliação.
                    </p>
                  ) : (
                    <>
                      <Field label="Compra">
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
                                      line.description ?? "Item da compra",
                                  )
                                  .join(", ")
                                  .slice(0, 120),
                              );
                            }
                          }}
                        >
                          <option value="">
                            Selecione uma compra compatível
                          </option>
                          {purchasesByInstrument.map((row) => (
                            <option key={row.id} value={row.id}>
                              {dateLabel(row.occurredOn)} ·{" "}
                              {row.lines
                                .map((line) => line.description ?? "Item")
                                .join(", ")}{" "}
                              ·{" "}
                              {money(
                                row.totalCents ??
                                  row.lines.reduce(
                                    (sum, line) => sum + (line.lineCents ?? 0),
                                    0,
                                  ),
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
                      Cancelar
                    </Button>
                    <Button
                      busy={purchaseMutation.isPending}
                      disabled={!selectedPurchase}
                      onClick={() => purchaseMutation.mutate()}
                    >
                      Vincular à fatura
                    </Button>
                  </div>
                  <RequestError error={purchaseMutation.error} />
                </div>
              )}
              {showInvoiceLine && (
                <div className="finance-inline-form">
                  <h4>Lançar valor na fatura</h4>
                  <div className="finance-form-grid">
                    <Field label="Tipo">
                      <Select
                        value={lineKind}
                        onChange={(event) =>
                          setLineKind(
                            event.target.value as "charge" | "external",
                          )
                        }
                      >
                        <option value="charge">Encargo ou ajuste</option>
                        <option value="external">Gasto externo</option>
                      </Select>
                    </Field>
                    <Field label="Descrição">
                      <Input
                        value={lineTitle}
                        onChange={(event) => setLineTitle(event.target.value)}
                        placeholder="Ex.: Juros, anuidade"
                      />
                    </Field>
                  </div>
                  <div className="finance-form-grid">
                    <Field label="Valor">
                      <Input
                        inputMode="decimal"
                        value={lineAmount}
                        onChange={(event) => setLineAmount(event.target.value)}
                        placeholder="0,00"
                      />
                    </Field>
                    <Field label="Categoria">
                      <Select
                        value={lineCategory}
                        onChange={(event) =>
                          setLineCategory(event.target.value)
                        }
                      >
                        <option value="">Sem categoria</option>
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
                      Cancelar
                    </Button>
                    <Button
                      busy={invoiceLineMutation.isPending}
                      onClick={() => invoiceLineMutation.mutate()}
                    >
                      Adicionar linha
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
                  title="Cancelar linha da fatura"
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
                <h3>Pagamentos</h3>
                <p>Registros efetivos e correções preservadas no histórico.</p>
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
                  Registrar pagamento
                </Button>
              )}
            </div>
            {showPay && (
              <div className="finance-inline-form">
                <h4>
                  {paymentBeingEdited ? "Corrigir pagamento" : "Novo pagamento"}
                </h4>
                <div className="finance-form-grid">
                  <Field label="Valor pago">
                    <Input
                      inputMode="decimal"
                      value={paymentAmount}
                      onChange={(event) => setPaymentAmount(event.target.value)}
                      placeholder="0,00"
                    />
                  </Field>
                  <Field label="Data efetiva">
                    <Input
                      type="date"
                      value={paymentDate}
                      onChange={(event) => setPaymentDate(event.target.value)}
                    />
                  </Field>
                </div>
                {charge.billedCents === 0 && charge.paidCents === 0 && (
                  <p className="finance-muted">
                    Confirme o pagamento de R$ 0,00 para registrar a quitação
                    desta cobrança.
                  </p>
                )}
                <div className="finance-form-grid">
                  <Field label="Quem pagou">
                    <Select
                      value={payer}
                      onChange={(event) => setPayer(event.target.value)}
                    >
                      <option value="">Morador não informado</option>
                      {members.map((row) => (
                        <option key={row.id} value={row.id}>
                          {row.name}
                          {row.archivedAt ? " (arquivado)" : ""}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Meio de pagamento">
                    <Select
                      value={method}
                      onChange={(event) => setMethod(event.target.value)}
                    >
                      <option value="">Não informado</option>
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
                  <Field label="Cartão ou instrumento">
                    <Select
                      value={paymentInstrument}
                      onChange={(event) =>
                        setPaymentInstrument(event.target.value)
                      }
                    >
                      <option value="">Selecione o cartão</option>
                      {instruments.map((row) => (
                        <option key={row.id} value={row.id}>
                          {row.name}
                        </option>
                      ))}
                    </Select>
                  </Field>
                )}
                {paymentBeingEdited && (
                  <Field label="Motivo da correção">
                    <Textarea
                      required
                      value={reason}
                      onChange={(event) => setReason(event.target.value)}
                      maxLength={500}
                      placeholder="Explique o que foi corrigido"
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
                    Cancelar
                  </Button>
                  <Button
                    busy={paymentMutation.isPending}
                    onClick={() => paymentMutation.mutate()}
                  >
                    {paymentBeingEdited
                      ? "Salvar correção"
                      : charge.billedCents === 0
                        ? "Confirmar quitação"
                        : "Confirmar pagamento"}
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
                          <strong>{money(row.amountCents)}</strong>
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
                          Corrigir
                        </button>
                        <button
                          className="finance-text-button danger"
                          onClick={() => {
                            setCancelId(row.id);
                            setReason("");
                          }}
                        >
                          Cancelar
                        </button>
                      </div>
                      <ReceiptPanel scope="payment" recordId={row.id} />
                    </article>
                  ))}
              </div>
            ) : (
              <p className="finance-inline-empty">
                Nenhum pagamento registrado para esta cobrança.
              </p>
            )}
            {payments.some((row) => row.voidedAt) && (
              <details className="finance-history">
                <summary>Pagamentos cancelados</summary>
                {payments
                  .filter((row) => row.voidedAt)
                  .map((row) => (
                    <p key={row.id}>
                      {money(row.amountCents)} · {dateLabel(row.occurredOn)} ·
                      cancelado
                    </p>
                  ))}
              </details>
            )}
            {cancelId && payments.some((row) => row.id === cancelId) && (
              <ReasonConfirm
                title="Cancelar pagamento"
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
              Editar cobrança
            </Button>
            {charge.status !== "paid" && charge.status !== "waived" && (
              <Button
                variant="secondary"
                onClick={() => {
                  setCancelId("waive");
                  setReason("");
                }}
              >
                Dispensar cobrança
              </Button>
            )}
          </div>
          {cancelId === "waive" && (
            <ReasonConfirm
              title="Dispensar cobrança"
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
  return (
    <>
      <div className="finance-form-grid">
        <Field label="Descrição">
          <Input
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </Field>
        <Field label="Valor da compra ou parcela">
          <Input
            inputMode="decimal"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
          />
        </Field>
      </div>
      <div className="finance-form-grid">
        <Field label="Parcela">
          <Input
            type="number"
            min={1}
            value={installmentNumber}
            onChange={(event) => setInstallmentNumber(event.target.value)}
            placeholder="Compra integral"
          />
        </Field>
        <Field label="Total de parcelas">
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
            placeholder="Compra integral"
          />
        </Field>
      </div>
      <Field label="Categoria">
        <Select
          value={categoryId}
          onChange={(event) => setCategoryId(event.target.value)}
        >
          <option value="">Sem categoria</option>
          {categories.map((row) => (
            <option key={row.id} value={row.id}>
              {row.name}
            </option>
          ))}
        </Select>
        <span className="field-hint">
          Valor conhecido da compra: {money(totalCents)}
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
  if (!lines.length)
    return (
      <p className="finance-inline-empty">
        Nenhuma compra ou lançamento vinculado à fatura.
      </p>
    );
  return (
    <div className="finance-invoice-lines">
      <h4>Compras e lançamentos</h4>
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
                ? "Compra"
                : line.kind === "external"
                  ? "Gasto externo"
                  : "Encargo"}
              {line.installmentNumber && line.installmentCount
                ? ` · parcela ${line.installmentNumber}/${line.installmentCount}`
                : ""}
              {line.categoryId
                ? ` · ${catalogName(line.categoryId)}`
                : " · Sem categoria"}
            </span>
          </div>
          <strong>{money(line.amountCents)}</strong>
          {!line.voidedAt && (
            <button
              className="finance-text-button danger"
              onClick={() => onCancel(line.id)}
            >
              Cancelar
            </button>
          )}
          {line.voidedAt && <small>Cancelado</small>}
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
  return (
    <div className="finance-confirm">
      <strong>{title}</strong>
      <Field label="Motivo obrigatório">
        <Textarea
          required
          maxLength={500}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          placeholder="Descreva o motivo"
        />
      </Field>
      <div className="finance-form-actions">
        <Button variant="secondary" onClick={onCancel}>
          Voltar
        </Button>
        <Button disabled={!reason.trim()} busy={busy} onClick={onConfirm}>
          Confirmar
        </Button>
      </div>
    </div>
  );
}
