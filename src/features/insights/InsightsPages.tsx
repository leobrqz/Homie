import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { getAppLocale } from "../../i18n";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  ArrowDownToLine,
  ChevronLeft,
  ChevronRight,
  Eye,
  Filter,
  Save,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import type { CatalogEntryView, MemberView } from "../../../shared/core";
import type { CustomFieldDefinition } from "../../../shared/fields";
import type {
  HistoryQuery,
  HistoryRow,
  HistoryType,
  ReportQuery,
  ReportResponse,
  SavedView,
} from "../../../shared/insights";
import { api, apiBinary } from "../../lib/api";
import { useCatalog, useMembers } from "../local-context/hooks";
import { usePantry } from "../pantry/hooks";
import { Button } from "../../components/ui/Button";
import { Field, Input, Select } from "../../components/ui/Field";
import { HistoryReason } from "./HistoryReason";
import {
  getHistoryStatusFilterLabels,
  historyStatusLabel,
  getHistoryTypeLabels,
  localizeHistoryCsv,
} from "./history-labels";
import "./insights.css";

const roleLabelKeys: Record<string, string> = {
  any: "role.any", author: "role.author", executor: "role.executor",
  buyer: "role.buyer", payer: "role.payer", assignee: "role.assignee", holder: "role.holder",
};
const columnLabelKeys: Record<string, string> = {
  occurredOn: "column.occurredOn", paidOn: "column.paidOn", createdAt: "column.createdAt",
  title: "column.title", type: "column.type", createdByName: "column.createdByName",
  personName: "column.personName", personRole: "column.personRole", payerName: "column.payerName",
  itemId: "column.itemId", quantity: "column.quantity", unitName: "column.unitName",
  categoryName: "column.categoryName", storeName: "column.storeName",
  paymentMethodName: "column.paymentMethodName", instrumentName: "column.instrumentName",
  amountCents: "column.amountCents", status: "column.status",
};
const allColumns = Object.keys(columnLabelKeys);
const dateLabel = (v: string | null | undefined, t: (key: string) => string) => v
  ? new Intl.DateTimeFormat(getAppLocale(), { dateStyle: "short", timeZone: "UTC" }).format(new Date(v.slice(0, 10) + "T12:00:00Z"))
  : t("common.emDash");
const currency = (value: number | null | undefined, t: (key: string) => string) => value == null
  ? t("value.unavailable")
  : new Intl.NumberFormat(getAppLocale(), { style: "currency", currency: "BRL" }).format(value / 100);
const reais = (value: number | null | undefined, t: (key: string) => string) => value == null
  ? t("value.unavailable")
  : new Intl.NumberFormat(getAppLocale(), { style: "currency", currency: "BRL" }).format(value);
const quantity = (value: string | null | undefined, t: (key: string) => string) => value == null
  ? t("common.emDash")
  : new Intl.NumberFormat(getAppLocale(), { maximumFractionDigits: 4 }).format(Number(value));
const escape = (v: string) => encodeURIComponent(v);
const baseHistory: HistoryQuery = {
  page: 1,
  pageSize: 50,
  sort: "occurredOn",
  direction: "desc",
  customFilters: [],
} as HistoryQuery;
type View = SavedView;
function useFields() {
  return useQuery({
    queryKey: ["fields"],
    queryFn: async () =>
      Promise.all(
        ["item", "purchase", "task", "charge"].map((s) =>
          api<CustomFieldDefinition[]>(`/api/fields?scope=${s}`),
        ),
      ).then((groups) => groups.flat()),
    staleTime: 0,
  });
}
function useViews(scope: "history" | "report") {
  return useQuery({
    queryKey: ["insight-views", scope],
    queryFn: () => api<View[]>(`/api/views?scope=${scope}`),
    staleTime: 0,
  });
}
function useLookups() {
  const catalog = useCatalog();
  const members = useMembers();
  const pantry = usePantry();
  const fields = useFields();
  return {
    catalog: catalog.data ?? [],
    members: members.data ?? [],
    items: pantry.data?.items ?? [],
    fields: fields.data ?? [],
    loading:
      catalog.isLoading ||
      members.isLoading ||
      pantry.isLoading ||
      fields.isLoading,
    error: catalog.error || members.error || pantry.error || fields.error,
  };
}
function catalogOptions(catalog: CatalogEntryView[], kind: string) {
  return catalog.filter((x) => x.kind === kind);
}
function fieldLabel(id: string, fields: CustomFieldDefinition[], t: (key: string, options?: Record<string, unknown>) => string) {
  const field = fields.find((item) => item.id === id);
  return field
    ? field.label + (field.archivedAt ? " " + t("field.archivedSuffix") : "")
    : t("field.archived", { id });
}
function formatFieldValue(value: unknown, field: CustomFieldDefinition | undefined, t: (key: string, options?: Record<string, unknown>) => string) {
  if (value == null || value === "") return t("value.empty");
  if (field?.kind === "select" && typeof value === "string")
    return field.options.find((option) => option.id === value)?.label ?? t("field.optionArchived", { value });
  if (field?.kind === "boolean" && typeof value === "boolean") return value ? t("common.yes") : t("common.no");
  if (field?.kind === "number" && typeof value === "number")
    return new Intl.NumberFormat(getAppLocale(), { maximumFractionDigits: 4 }).format(value);
  if (field?.kind === "date" && typeof value === "string") return dateLabel(value, t);
  return String(value);
}
function columnLabel(id: string, fields: CustomFieldDefinition[], t: (key: string, options?: Record<string, unknown>) => string) {
  const key = columnLabelKeys[id];
  return key ? t(key) : fieldLabel(id, fields, t);
}
function MultiSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string[];
  options: { id: string; name: string }[];
  onChange: (v: string[]) => void;
}) {
  return (
    <Field label={label}>
      <select
        className="input"
        multiple
        value={value}
        onChange={(e) =>
          onChange(Array.from(e.target.selectedOptions, (o) => o.value))
        }
      >
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    </Field>
  );
}
export function InsightsFilters({
  value,
  onChange,
  fields,
  catalog,
  members,
  items,
}: {
  value: HistoryQuery;
  onChange: (v: HistoryQuery) => void;
  fields: CustomFieldDefinition[];
  catalog: CatalogEntryView[];
  members: MemberView[];
  items: { id: string; name: string }[];
}) {
  const { t } = useTranslation("insights");
  const historyTypeLabels = getHistoryTypeLabels(t);
  const historyStatusFilterLabels = getHistoryStatusFilterLabels(t);
  const roleLabels = Object.fromEntries(Object.entries(roleLabelKeys).map(([id, key]) => [id, t(key)]));
  const change = (patch: Partial<HistoryQuery>) =>
    onChange({ ...value, ...patch, page: 1 });
  const custom = (
    fieldId: string,
    operator: string,
    raw: string,
    kind: string,
  ) => {
    const customFilters = (value.customFilters ?? []).filter(
      (x) => x.fieldId !== fieldId,
    );
    if (operator) {
      let val: string | number | boolean | null = raw;
      if (kind === "number" && raw) val = Number(raw);
      if (kind === "boolean" && raw) val = raw === "true";
      customFilters.push({
        fieldId,
        operator,
        ...(operator.includes("empty") ? {} : { value: val }),
      });
    }
    change({ customFilters });
  };
  return (
    <details className="insight-filters" open>
      <summary>
        <Filter size={16} />
        {t("Filtros")}<span>{t("Ocorrência e cadastro têm períodos independentes")}</span>
      </summary>
      <div className="insight-filter-grid">
        <Field label={t("Buscar")}>
          <Input
            value={value.q ?? ""}
            placeholder={t("Título, pessoa, categoria ou loja")}
            onChange={(e) => change({ q: e.target.value || undefined })}
          />
        </Field>
        <Field label={t("Ocorrência a partir de")}>
          <Input
            type="date"
            value={value.from ?? ""}
            onChange={(e) => change({ from: e.target.value || undefined })}
          />
        </Field>
        <Field label={t("Ocorrência até")}>
          <Input
            type="date"
            value={value.to ?? ""}
            onChange={(e) => change({ to: e.target.value || undefined })}
          />
        </Field>
        <Field label={t("Cadastro a partir de")}>
          <Input
            type="date"
            value={value.createdFrom ?? ""}
            onChange={(e) =>
              change({ createdFrom: e.target.value || undefined })
            }
          />
        </Field>
        <Field label={t("Cadastro até")}>
          <Input
            type="date"
            value={value.createdTo ?? ""}
            onChange={(e) => change({ createdTo: e.target.value || undefined })}
          />
        </Field>
        <MultiSelect
          label={t("Tipo de registro")}
          value={value.type ?? []}
          options={Object.entries(historyTypeLabels).map(([id, name]) => ({
            id,
            name,
          }))}
          onChange={(v) =>
            change({ type: v.length ? (v as HistoryType[]) : undefined })
          }
        />
        <Field label={t("Pessoa")}>
          <Select
            value={value.personId ?? ""}
            onChange={(e) => change({ personId: e.target.value || undefined })}
          >
            <option value="">{t("Todas as pessoas")}</option>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
                {m.archivedAt ? t("field.archivedSuffix.feminine") : ""}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t("Papel da pessoa")}>
          <Select
            value={value.personRole ?? "any"}
            onChange={(e) =>
              change({
                personRole: e.target.value as HistoryQuery["personRole"],
              })
            }
          >
            {Object.entries(roleLabels).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t("Categoria")}>
          <Select
            value={value.categoryId ?? ""}
            onChange={(e) =>
              change({ categoryId: e.target.value || undefined })
            }
          >
            <option value="">{t("Todas as categorias")}</option>
            {catalogOptions(catalog, "category").map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
                {x.archivedAt ? t("field.archivedSuffix.feminine") : ""}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t("Loja")}>
          <Select
            value={value.storeId ?? ""}
            onChange={(e) => change({ storeId: e.target.value || undefined })}
          >
            <option value="">{t("Todas as lojas")}</option>
            {catalogOptions(catalog, "store").map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
                {x.archivedAt ? t("field.archivedSuffix.feminine") : ""}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t("Meio de pagamento")}>
          <Select
            value={value.paymentMethodId ?? ""}
            onChange={(e) =>
              change({ paymentMethodId: e.target.value || undefined })
            }
          >
            <option value="">{t("Todos os meios")}</option>
            {catalogOptions(catalog, "payment_method").map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
                {x.archivedAt ? t("field.archivedSuffix") : ""}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t("Instrumento")}>
          <Select
            value={value.instrumentId ?? ""}
            onChange={(e) =>
              change({ instrumentId: e.target.value || undefined })
            }
          >
            <option value="">{t("Todos os instrumentos")}</option>
            {catalogOptions(catalog, "payment_instrument").map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
                {x.archivedAt ? t("field.archivedSuffix") : ""}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t("Item")}>
          <Select
            value={value.itemId ?? ""}
            onChange={(e) => change({ itemId: e.target.value || undefined })}
          >
            <option value="">{t("Todos os itens")}</option>
            {items.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </Select>
        </Field>
        <MultiSelect
          label={t("Situação")}
          value={value.status ?? []}
          options={Object.entries(historyStatusFilterLabels).map(
            ([id, name]) => ({ id, name }),
          )}
          onChange={(v) => change({ status: v.length ? v : undefined })}
        />
        {fields
          .filter((f) => !f.archivedAt)
          .map((f) => {
            const selected = value.customFilters?.find(
              (x) => x.fieldId === f.id,
            );
            const ops = {
              text: ["equals", "contains", "is_empty", "is_not_empty"],
              number: [
                "equals",
                "greater_than",
                "less_than",
                "is_empty",
                "is_not_empty",
              ],
              date: ["equals", "before", "after", "is_empty", "is_not_empty"],
              select: ["equals", "is_empty", "is_not_empty"],
              boolean: ["equals", "is_empty", "is_not_empty"],
            }[f.kind];
            const set = (op: string, raw: string) =>
              custom(f.id, op, raw, f.kind);
            return (
              <div className="custom-filter" key={f.id}>
                <Field label={f.label}>
                  <Select
                    value={selected?.operator ?? ""}
                    onChange={(e) => set(e.target.value, "")}
                  >
                    <option value="">{t("Sem filtro")}</option>
                    {ops.map((op) => (
                      <option key={op} value={op}>
                        {t(`operator.${op}`)}
                      </option>
                    ))}
                  </Select>
                </Field>
                {selected && !selected.operator.includes("empty") && (
                  <Field label={t("field.filterValue", { label: f.label })}>
                    {f.kind === "select" ? (
                      <Select
                        value={String(selected.value ?? "")}
                        onChange={(e) => set(selected.operator, e.target.value)}
                      >
                        <option value="">{t("Escolha")}</option>
                        {f.options.map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.label}
                            {o.archivedAt ? t("field.archivedSuffix.feminine") : ""}
                          </option>
                        ))}
                      </Select>
                    ) : f.kind === "boolean" ? (
                      <Select
                        value={String(selected.value ?? "")}
                        onChange={(e) => set(selected.operator, e.target.value)}
                      >
                        <option value="">{t("Escolha")}</option>
                        <option value="true">{t("Sim")}</option>
                        <option value="false">{t("Não")}</option>
                      </Select>
                    ) : (
                      <Input
                        type={
                          f.kind === "number"
                            ? "number"
                            : f.kind === "date"
                              ? "date"
                              : "text"
                        }
                        value={String(selected.value ?? "")}
                        onChange={(e) => set(selected.operator, e.target.value)}
                      />
                    )}
                  </Field>
                )}
              </div>
            );
          })}
      </div>
    </details>
  );
}
function ViewBar({
  scope,
  views,
  config,
  onLoad,
  onRefresh,
}: {
  scope: "history" | "report";
  views: View[];
  config: Record<string, unknown>;
  onLoad: (v: View) => void;
  onRefresh: () => void;
}) {
  const { t } = useTranslation("insights");
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [selected, setSelected] = useState("");
  const [notice, setNotice] = useState("");
  const current = views.find((v) => v.id === selected);
  const save = useMutation({
    mutationFn: () =>
      api<View>("/api/views", { body: { scope, name: name.trim(), config } }),
    onSuccess: async (v) => {
      setSelected(v.id);
      setName("");
      setNotice(t("view.saved"));
      await qc.invalidateQueries({ queryKey: ["insight-views", scope] });
    },
    onError: (e) => setNotice((e as Error).message),
  });
  const edit = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) =>
      api<View>(`/api/views/${id}`, { method: "PATCH", body }),
    onSuccess: async () => {
      setNotice(t("view.updated"));
      await qc.invalidateQueries({ queryKey: ["insight-views", scope] });
      onRefresh();
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/api/views/${id}`, { method: "DELETE" }),
    onSuccess: async () => {
      setSelected("");
      setNotice(t("view.removed"));
      await qc.invalidateQueries({ queryKey: ["insight-views", scope] });
    },
  });
  return (
    <div className="view-bar">
      <Field label={t("Visões salvas")}>
        <Select
          value={selected}
          onChange={(e) => {
            setSelected(e.target.value);
            const v = views.find((x) => x.id === e.target.value);
            if (v) onLoad(v);
          }}
        >
          <option value="">{t("Selecionar visão")}</option>
          {views.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
        </Select>
      </Field>
      {current && (
        <>
          <Button
            variant="secondary"
            onClick={() => edit.mutate({ id: current.id, body: { config } })}
          >
            <Save size={15} />
            {t("Atualizar visão")}</Button>
          <Field label={t("Renomear visão")}>
            <Input
              value={name}
              placeholder={current.name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Button
            variant="quiet"
            disabled={!name.trim()}
            onClick={() =>
              edit.mutate({ id: current.id, body: { name: name.trim() } })
            }
          >
            {t("Renomear")}</Button>
          <Button variant="quiet" onClick={() => remove.mutate(current.id)}>
            <Trash2 size={15} />
            {t("Excluir")}</Button>
        </>
      )}
      <Field label={t("Salvar configuração")}>
        <Input
          value={name}
          placeholder={t("Nome da nova visão")}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <Button
        disabled={!name.trim()}
        busy={save.isPending}
        onClick={() => save.mutate()}
      >
        <Save size={15} />
        {t("Salvar")}</Button>
      {notice && <span role="status">{notice}</span>}
    </div>
  );
}
function queryUrl(path: string, q: unknown) {
  return `${path}?q=${escape(JSON.stringify(q))}`;
}
async function downloadCsv(path: string, q: unknown, name: string, t: (key: string) => string) {
  const response = await apiBinary(queryUrl(path, q));
  const source = await response.text();
  const content =
    path === "/api/history/export" ? localizeHistoryCsv(source, t) : source;
  const blob = new Blob([content], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
export function HistoryPage() {
  const { t } = useTranslation("insights");
  const historyTypeLabels = getHistoryTypeLabels(t);
  const look = useLookups();
  const [filters, setFilters] = useState<HistoryQuery>(baseHistory);
  const [columns, setColumns] = useState<string[]>([
    "occurredOn",
    "title",
    "type",
    "personName",
    "payerName",
    "createdByName",
    "amountCents",
    "status",
  ]);
  const [groupBy, setGroupBy] = useState("");
  const [page, setPage] = useState(1);
  const [notice, setNotice] = useState("");
  const q = {
    ...filters,
    page,
    pageSize: 50,
    columns,
    groupBy: groupBy || undefined,
  };
  const query = useQuery({
    queryKey: ["history", q],
    queryFn: () =>
      api<{
        rows: HistoryRow[];
        total: number;
        page: number;
        pageSize: number;
      }>(queryUrl("/api/history", q)),
    staleTime: 0,
  });
  const views = useViews("history");
  const config = {
    filters,
    sort: filters.sort,
    direction: filters.direction,
    columns,
    groupBy: groupBy || null,
  };
  const totalPages = Math.max(1, Math.ceil((query.data?.total ?? 0) / 50));
  const rows = useMemo(() => query.data?.rows ?? [], [query.data?.rows]);
  const grouped = useMemo(() => {
    const map = new Map<string, HistoryRow[]>();
    for (const row of rows) {
      const val = groupBy
        ? (row.fields[groupBy] ??
          (row as unknown as Record<string, unknown>)[groupBy])
        : null;
      const field = look.fields.find((item) => item.id === groupBy);
      const key =
        groupBy && field
          ? formatFieldValue(val, field, t)
          : String(val ?? t("group.none"));
      map.set(key, [...(map.get(key) ?? []), row]);
    }
    return [...map.entries()];
  }, [rows, groupBy, look.fields, t]);
  const load = (v: View) => {
    const c = v.config as {
      filters?: HistoryQuery;
      columns?: string[];
      groupBy?: string | null;
      sort?: string;
      direction?: "asc" | "desc";
    };
    setFilters({ ...baseHistory, ...c.filters, page: 1 });
    setColumns(c.columns ?? columns);
    setGroupBy(c.groupBy ?? "");
    setPage(1);
  };
  if (look.error)
    return (
      <main className="content-wrap insights-page">
        <h1>{t("Histórico")}</h1>
        <p role="alert">
          {t("Não foi possível carregar os cadastros necessários:")}{" "}
          {(look.error as Error).message}
        </p>
      </main>
    );
  return (
    <main className="content-wrap insights-page">
      <header className="insights-heading">
        <div>
          <h1>{t("Histórico")}</h1>
          <p>
            {t("Pesquise lançamentos da casa e abra o registro que deu origem a cada linha.")}</p>
        </div>
        <Button
          variant="secondary"
          busy={false}
          onClick={() =>
            void downloadCsv(
              "/api/history/export",
              { ...q, page: 1, pageSize: 200 },
              "history.csv",
              t,
            ).catch((e) => setNotice(e.message))
          }
        >
          <ArrowDownToLine size={16} />
          {t("Exportar CSV")}</Button>
      </header>
      <ViewBar
        scope="history"
        views={views.data ?? []}
        config={config}
        onLoad={load}
        onRefresh={() => {}}
      />
      <InsightsFilters
        value={filters}
        onChange={setFilters}
        fields={look.fields}
        catalog={look.catalog}
        members={look.members}
        items={look.items}
      />
      <div className="insight-toolbar">
        <Field label={t("Ordenar por")}>
          <Select
            value={filters.sort ?? "occurredOn"}
            onChange={(e) =>
              setFilters({
                ...filters,
                sort: e.target.value as HistoryQuery["sort"],
              })
            }
          >
            {["occurredOn", "createdAt", "title", "amountCents"].map((k) => (
              <option key={k} value={k}>
                {
                  (
                    {
                      occurredOn: t("sort.occurredOn"),
                      createdAt: t("sort.createdAt"),
                      title: t("sort.title"),
                      amountCents: t("sort.amountCents"),
                    } as Record<string, string>
                  )[k]
                }
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t("Ordem")}>
          <Select
            value={filters.direction ?? "desc"}
            onChange={(e) =>
              setFilters({
                ...filters,
                direction: e.target.value as "asc" | "desc",
              })
            }
          >
            <option value="desc">{t("Mais recente primeiro")}</option>
            <option value="asc">{t("Mais antigo primeiro")}</option>
          </Select>
        </Field>
        <Field label={t("Agrupar por")}>
          <Select value={groupBy} onChange={(e) => setGroupBy(e.target.value)}>
            <option value="">{t("Sem agrupamento")}</option>
            {[
              ["type", t("group.type")],
              ["categoryName", t("group.category")],
              ["personName", t("group.person")],
              ["storeName", t("group.store")],
              ["status", t("group.status")],
              ...look.fields.map((f) => [f.id, fieldLabel(f.id, look.fields, t)]),
            ].map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        <details className="column-picker">
          <summary>
            <SlidersHorizontal size={15} />
            {t("Colunas")}</summary>
          {[
            ...new Set([
              ...allColumns,
              ...look.fields.map((field) => field.id),
              ...columns.filter((id) => !columnLabelKeys[id]),
            ]),
          ].map((col) => (
            <label key={col}>
              <input
                type="checkbox"
                checked={columns.includes(col)}
                onChange={(e) =>
                  setColumns(
                    e.target.checked
                      ? [...columns, col]
                      : columns.filter((c) => c !== col),
                  )
                }
              />
              {columnLabel(col, look.fields, t)}
            </label>
          ))}
        </details>
        <span className="result-count">{query.data?.total ?? 0} {t("registros")}</span>
      </div>
      {notice && (
        <p role="alert" className="insight-error">
          {notice}
        </p>
      )}
      {query.isError && (
        <div className="insight-state" role="alert">
          <p>{(query.error as Error).message}</p>
          <Button variant="secondary" onClick={() => void query.refetch()}>
            {t("Tentar novamente")}</Button>
        </div>
      )}
      {query.isLoading && <p role="status">{t("Carregando histórico…")}</p>}
      {!query.isLoading && !query.isError && rows.length === 0 && (
        <div className="insight-state">
          <h2>{t("Nenhum registro neste recorte")}</h2>
          <p>
            {t("Ajuste ou remova filtros para consultar outras datas e tipos de lançamento.")}</p>
        </div>
      )}
      {grouped.map(([group, groupRows]) => (
        <section className="history-group" key={group}>
          <h2>
            {groupBy === "type"
              ? (historyTypeLabels[group as HistoryType] ?? group)
              : groupBy === "status"
                ? (getHistoryStatusFilterLabels(t)[group] ?? group)
                : groupBy
                  ? group
                  : t("history.group.page", { page })}
          </h2>
          <div className="history-table-wrap">
            <table>
              <thead>
                <tr>
                  {columns.map((col) => (
                    <th key={col}>{columnLabel(col, look.fields, t)}</th>
                  ))}
                  <th>{t("Abrir")}</th>
                </tr>
              </thead>
              <tbody>
                {groupRows.map((row) => (
                  <tr key={`${row.type}:${row.id}`}>
                    {columns.map((col) => (
                      <td key={col}>
                        {col === "title" ? (
                          <>
                            {cell(row, col, look.fields, t)}
                            <HistoryReason reason={row.reason} />
                          </>
                        ) : (
                          cell(row, col, look.fields, t)
                        )}
                      </td>
                    ))}
                    <td>
                      <Link
                        className="insight-open"
                        to={row.source.path}
                        aria-label={t("history.openRecord", { title: row.title })}
                      >
                        <Eye size={15} />
                        {t("Detalhe")}</Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
      <nav className="insight-pagination" aria-label={t("Paginação do histórico")}>
        <Button
          variant="secondary"
          disabled={page <= 1}
          onClick={() => setPage(page - 1)}
        >
          <ChevronLeft size={16} />
          {t("Anterior")}</Button>
        <span>
          {t("history.pagination.label", { page, totalPages })}
        </span>
        <Button
          variant="secondary"
          disabled={page >= totalPages}
          onClick={() => setPage(page + 1)}
        >
          {t("Próxima")}<ChevronRight size={16} />
        </Button>
      </nav>
    </main>
  );
}
function cell(row: HistoryRow, col: string, fields: CustomFieldDefinition[], t: (key: string) => string) {
  const field = fields.find((item) => item.id === col);
  if (field) return formatFieldValue(row.fields[col], field, t);
  const value = (row as unknown as Record<string, unknown>)[col];
  if (col === "occurredOn" || col === "paidOn") return dateLabel(value as string | null, t);
  if (col === "createdAt") return dateLabel(String(value ?? "").slice(0, 10), t);
  if (col === "amountCents") return currency(value as number | null, t);
  if (col === "type") return getHistoryTypeLabels(t)[row.type];
  if (col === "status") return historyStatusLabel(row.type, row.status, t);
  if (col === "personRole") return t(roleLabelKeys[row.personRole ?? ""] ?? "common.emDash");
  if (col === "quantity") return [quantity(row.quantity, t), row.unitName].filter(Boolean).join(" ");
  return value == null || value === "" ? t("common.emDash") : String(value);
}
export function ReportsPage() {
  const { t } = useTranslation("insights");
  const metricNames: Record<ReportQuery["metric"], string> = {
    spending: t("metric.spending"), cashflow: t("metric.cashflow"),
    unit_price: t("metric.unitPrice"), consumption: t("metric.consumption"),
    activities: t("metric.activities"), expected_actual: t("metric.expectedActual"),
  };
  const look = useLookups();
  const [filters, setFilters] = useState<HistoryQuery>(baseHistory);
  const [metric, setMetric] = useState<ReportQuery["metric"]>("spending");
  const [groupBy, setGroupBy] = useState<ReportQuery["groupBy"]>("month");
  const [fieldId, setFieldId] = useState("");
  const [visualization, setVisualization] =
    useState<ReportQuery["visualization"]>("table");
  const [notice, setNotice] = useState("");
  const q = {
    ...filters,
    page: 1,
    pageSize: 200,
    metric,
    groupBy,
    visualization,
    ...(groupBy === "custom" ? { fieldId } : {}),
  } as ReportQuery;
  const query = useQuery({
    queryKey: ["reports", q],
    queryFn: () => api<ReportResponse>(queryUrl("/api/reports", q)),
    staleTime: 0,
  });
  const views = useViews("report");
  const config = { filters, metric, groupBy, fieldId, visualization };
  const result = query.data;
  const groups = result?.groups ?? [];
  const load = (v: View) => {
    const c = v.config as {
      filters?: HistoryQuery;
      metric?: ReportQuery["metric"];
      groupBy?: ReportQuery["groupBy"];
      fieldId?: string;
      visualization?: ReportQuery["visualization"];
    };
    setFilters({ ...baseHistory, ...c.filters, page: 1 });
    setMetric(c.metric ?? "spending");
    setGroupBy(c.groupBy ?? "month");
    setFieldId(c.fieldId ?? "");
    setVisualization(c.visualization ?? "table");
  };
  if (look.error)
    return (
      <main className="content-wrap insights-page">
        <h1>{t("Relatórios")}</h1>
        <p role="alert">
          {t("Não foi possível carregar os cadastros necessários:")}{" "}
          {(look.error as Error).message}
        </p>
      </main>
    );
  const decimalLabel = (value: number) =>
    new Intl.NumberFormat(getAppLocale(), { maximumFractionDigits: 4 }).format(value);
  const valueLabel = (g: ReportResponse["groups"][number]) =>
    g.value === null
      ? t("value.unavailable")
      : g.unit === "cents"
        ? currency(g.value, t)
        : g.unit === "unit_price"
          ? t("metric.unitPriceValue", { value: reais(g.value / 100, t), unit: g.unitName ?? t("unit.default") })
          : g.unit === "base_quantity"
            ? `${decimalLabel(g.value)} ${g.unitName ?? t("unit.plural")}`
            : g.unit === "count"
              ? t("metric.activityCount", { count: decimalLabel(g.value) })
              : decimalLabel(g.value);
  const chartGroups = groups.map((group) =>
    metric === "expected_actual"
      ? {
          ...group,
          expectedCents:
            group.expectedCents == null ? null : group.expectedCents / 100,
          actualCents:
            group.actualCents == null ? null : group.actualCents / 100,
        }
      : metric === "unit_price"
        ? { ...group, value: group.value == null ? null : group.value / 100 }
        : group,
  );
  const chartTick = (value: number) =>
    metric === "unit_price" || metric === "expected_actual"
      ? reais(value, t)
      : new Intl.NumberFormat(getAppLocale(), { maximumFractionDigits: 2 }).format(
          value,
        );
  const exportReport = () =>
    void downloadCsv("/api/reports/export", q, "report.csv", t).catch((e) =>
      setNotice(e.message),
    );
  return (
    <main className="content-wrap insights-page">
      <header className="insights-heading">
        <div>
          <h1>{t("Relatórios")}</h1>
          <p>
            {t("Compare despesas, pagamentos, consumo e atividades conforme a data escolhida.")}</p>
        </div>
        <Button variant="secondary" onClick={exportReport}>
          <ArrowDownToLine size={16} />
          {t("Exportar CSV")}</Button>
      </header>
      <ViewBar
        scope="report"
        views={views.data ?? []}
        config={config}
        onLoad={load}
        onRefresh={() => {}}
      />
      <section className="report-setup">
        <Field label={t("Métrica")}>
          <Select
            value={metric}
            onChange={(e) => setMetric(e.target.value as ReportQuery["metric"])}
          >
            {Object.entries(metricNames).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t("Agrupar por")}>
          <Select
            value={groupBy}
            onChange={(e) =>
              setGroupBy(e.target.value as ReportQuery["groupBy"])
            }
          >
            {[
              ["month", t("group.month")],
              ["category", t("group.category")],
              ["store", t("group.store")],
              ["item", t("group.item")],
              ["person", t("group.person")],
              ["unit", t("group.unit")],
              ["custom", t("group.custom")],
            ].map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        {groupBy === "custom" && (
          <Field label={t("Campo adicional")}>
            <Select
              value={fieldId}
              onChange={(e) => setFieldId(e.target.value)}
            >
              <option value="">{t("Escolha um campo")}</option>
              {look.fields
                .filter(
                  (f) =>
                    !f.archivedAt &&
                    ["text", "date", "select", "boolean"].includes(f.kind),
                )
                .map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.label}
                  </option>
                ))}
            </Select>
          </Field>
        )}
        <Field label={t("Visualização")}>
          <Select
            value={visualization}
            onChange={(e) =>
              setVisualization(e.target.value as ReportQuery["visualization"])
            }
          >
            <option value="table">{t("Tabela")}</option>
            <option value="bar">{t("Barras")}</option>
            <option value="line">{t("Linha")}</option>
          </Select>
        </Field>
      </section>
      <InsightsFilters
        value={filters}
        onChange={setFilters}
        fields={look.fields}
        catalog={look.catalog}
        members={look.members}
        items={look.items}
      />
      <p className="report-definition">
        {metricNames[metric]} ·{" "}
        {groupBy === "month"
          ? t("report.group.month")
          : groupBy === "custom"
            ? (look.fields.find((f) => f.id === fieldId)?.label ??
              t("group.custom"))
            : groupBy}
      </p>
      {notice && (
        <p role="alert" className="insight-error">
          {notice}
        </p>
      )}
      {query.isError && (
        <div className="insight-state" role="alert">
          <p>{(query.error as Error).message}</p>
          <Button variant="secondary" onClick={() => void query.refetch()}>
            {t("Tentar novamente")}</Button>
        </div>
      )}
      {query.isLoading && <p role="status">{t("Calculando relatório…")}</p>}
      {!query.isLoading && !query.isError && groups.length === 0 && (
        <div className="insight-state">
          <h2>{t("Sem dados para este relatório")}</h2>
          <p>
            {t("Amplie o período ou remova filtros para incluir registros compatíveis.")}</p>
        </div>
      )}
      {groups.length > 0 && visualization !== "table" && (
        <section
          className="report-chart"
          aria-label={t("chart.aria", { metric: metricNames[metric], visualization: visualization === "bar" ? t("visualization.bar") : t("visualization.line") })}
        >
          <ResponsiveContainer width="100%" height={300}>
            {visualization === "bar" ? (
              <BarChart data={chartGroups}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="label" />
                <YAxis tickFormatter={chartTick} />
                <Tooltip
                  formatter={(value, _name, item) => {
                    const amount = Number(value);
                    const unitName = (
                      item as { payload?: ReportResponse["groups"][number] }
                    ).payload?.unitName;
                    return metric === "unit_price"
                      ? t("metric.unitPriceValue", { value: reais(amount, t), unit: unitName ?? t("unit.default") })
                      : metric === "expected_actual"
                        ? reais(amount, t)
                        : metric === "consumption"
                          ? `${quantity(String(amount), t)}${unitName ? ` ${unitName}` : ` ${t("unit.plural")}`}`
                          : String(value);
                  }}
                />
                {metric === "expected_actual" ? (
                  <>
                    <Bar
                      dataKey="expectedCents"
                      name={t("metric.expected")}
                      fill="#a6b3aa"
                      radius={[4, 4, 0, 0]}
                    />
                    <Bar
                      dataKey="actualCents"
                      name={t("metric.actual")}
                      fill="#245a4e"
                      radius={[4, 4, 0, 0]}
                    />
                  </>
                ) : (
                  <Bar
                    dataKey="value"
                    name={metricNames[metric]}
                    fill="#245a4e"
                    radius={[4, 4, 0, 0]}
                  />
                )}
              </BarChart>
            ) : (
              <LineChart data={chartGroups}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="label" />
                <YAxis tickFormatter={chartTick} />
                <Tooltip
                  formatter={(value, _name, item) => {
                    const amount = Number(value);
                    const unitName = (
                      item as { payload?: ReportResponse["groups"][number] }
                    ).payload?.unitName;
                    return metric === "unit_price"
                      ? t("metric.unitPriceValue", { value: reais(amount, t), unit: unitName ?? t("unit.default") })
                      : metric === "expected_actual"
                        ? reais(amount, t)
                        : metric === "consumption"
                          ? `${quantity(String(amount), t)}${unitName ? ` ${unitName}` : t("unit.plural")}`
                          : String(value);
                  }}
                />
                {metric === "expected_actual" ? (
                  <>
                    <Line
                      type="monotone"
                      dataKey="expectedCents"
                      name={t("metric.expected")}
                      stroke="#7d8d82"
                      strokeWidth={2}
                      dot={{ r: 3 }}
                      connectNulls={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="actualCents"
                      name={t("metric.actual")}
                      stroke="#245a4e"
                      strokeWidth={2}
                      dot={{ r: 3 }}
                      connectNulls={false}
                    />
                  </>
                ) : (
                  <Line
                    type="monotone"
                    dataKey="value"
                    name={metricNames[metric]}
                    stroke="#245a4e"
                    strokeWidth={2}
                    dot={{ r: 3 }}
                    connectNulls={false}
                  />
                )}
              </LineChart>
            )}
          </ResponsiveContainer>
          {metric === "expected_actual" && (
            <p className="chart-note">
              {t("report.chart.currencyNote")}</p>
          )}
        </section>
      )}
      {groups.length > 0 && (
        <div className="history-table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t("Grupo")}</th>
                {metric === "expected_actual" ? (
                  <>
                    <th>{t("Previsto")}</th>
                    <th>{t("Realizado")}</th>
                  </>
                ) : (
                  <th>{metricNames[metric]}</th>
                )}
                <th>{t("Registros")}</th>
                <th>{t("Detalhes")}</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <tr key={g.key}>
                  <th scope="row">
                    {g.label}
                    {g.incomplete && (
                      <small className="incomplete-label">
                        {" "}
                        {t("· soma parcial ou dados incompletos")}</small>
                    )}
                  </th>
                  {metric === "expected_actual" ? (
                    <>
                      <td>
                        {g.expectedCents == null
                          ? t("value.unavailable")
                          : currency(g.expectedCents, t)}
                      </td>
                      <td>
                        {g.actualCents == null
                          ? t("value.unavailable")
                          : currency(g.actualCents, t)}
                      </td>
                    </>
                  ) : (
                    <td>{valueLabel(g)}</td>
                  )}
                  <td>{g.count}</td>
                  <td>
                    <details>
                      <summary>{t("drill.viewRecords", { count: g.recordIds.length })}</summary>
                      <ul className="drill-list">
                        {g.recordIds.map((id) => {
                          const row = result?.rows.find((r) => r.id === id);
                          return row ? (
                            <li key={id}>
                              <Link to={row.source.path}>
                                {row.title} ·{" "}
                                {dateLabel(row.occurredOn ?? row.paidOn, t)} ·{" "}
                                {row.amountCents === null
                                  ? t("value.unavailable")
                                  : currency(row.amountCents, t)}
                              </Link>
                            </li>
                          ) : (
                            <li key={id}>{id}</li>
                          );
                        })}
                      </ul>
                    </details>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
