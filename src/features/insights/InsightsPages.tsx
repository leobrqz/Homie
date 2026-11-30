import { useMemo, useState } from "react";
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
  historyStatusFilterLabels,
  historyStatusLabel,
  historyTypeLabels,
  localizeHistoryCsv,
} from "./history-labels";
import "./insights.css";

const roleLabels: Record<string, string> = {
  any: "Qualquer papel",
  author: "Quem cadastrou",
  executor: "Quem realizou",
  buyer: "Quem comprou",
  payer: "Quem pagou",
  assignee: "Responsável",
  holder: "Titular",
};
const columnLabels: Record<string, string> = {
  occurredOn: "Data da ocorrência",
  paidOn: "Data do pagamento",
  createdAt: "Data do cadastro",
  title: "Registro",
  type: "Tipo",
  createdByName: "Cadastrado por",
  personName: "Pessoa",
  personRole: "Papel",
  payerName: "Pagador",
  itemId: "Item",
  quantity: "Quantidade",
  unitName: "Unidade",
  categoryName: "Categoria",
  storeName: "Loja",
  paymentMethodName: "Meio de pagamento",
  instrumentName: "Instrumento",
  amountCents: "Valor",
  status: "Situação",
};
const allColumns = Object.keys(columnLabels);
const dateLabel = (v: string | null | undefined) =>
  v
    ? new Intl.DateTimeFormat("pt-BR", {
        dateStyle: "short",
        timeZone: "UTC",
      }).format(new Date(`${v.slice(0, 10)}T12:00:00Z`))
    : "—";
const currency = (c: number | null | undefined) =>
  c == null
    ? "Sem valor informado"
    : new Intl.NumberFormat("pt-BR", {
        style: "currency",
        currency: "BRL",
      }).format(c / 100);
const reais = (value: number | null | undefined) =>
  value == null
    ? "Sem valor informado"
    : new Intl.NumberFormat("pt-BR", {
        style: "currency",
        currency: "BRL",
      }).format(value);
const quantity = (v: string | null | undefined) =>
  v == null
    ? "—"
    : new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 4 }).format(
        Number(v),
      );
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
function fieldLabel(id: string, fields: CustomFieldDefinition[]) {
  const field = fields.find((item) => item.id === id);
  return field
    ? `${field.label}${field.archivedAt ? " · arquivado" : ""}`
    : `Campo arquivado · ${id}`;
}
function formatFieldValue(
  value: unknown,
  field: CustomFieldDefinition | undefined,
) {
  if (value == null || value === "") return "Sem valor";
  if (field?.kind === "select" && typeof value === "string")
    return (
      field.options.find((option) => option.id === value)?.label ??
      `Opção arquivada · ${value}`
    );
  if (field?.kind === "boolean" && typeof value === "boolean")
    return value ? "Sim" : "Não";
  if (field?.kind === "number" && typeof value === "number")
    return new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 4 }).format(
      value,
    );
  if (field?.kind === "date" && typeof value === "string")
    return dateLabel(value);
  return String(value);
}
function columnLabel(id: string, fields: CustomFieldDefinition[]) {
  return columnLabels[id] ?? fieldLabel(id, fields);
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
        Filtros<span>Ocorrência e cadastro têm períodos independentes</span>
      </summary>
      <div className="insight-filter-grid">
        <Field label="Buscar">
          <Input
            value={value.q ?? ""}
            placeholder="Título, pessoa, categoria ou loja"
            onChange={(e) => change({ q: e.target.value || undefined })}
          />
        </Field>
        <Field label="Ocorrência a partir de">
          <Input
            type="date"
            value={value.from ?? ""}
            onChange={(e) => change({ from: e.target.value || undefined })}
          />
        </Field>
        <Field label="Ocorrência até">
          <Input
            type="date"
            value={value.to ?? ""}
            onChange={(e) => change({ to: e.target.value || undefined })}
          />
        </Field>
        <Field label="Cadastro a partir de">
          <Input
            type="date"
            value={value.createdFrom ?? ""}
            onChange={(e) =>
              change({ createdFrom: e.target.value || undefined })
            }
          />
        </Field>
        <Field label="Cadastro até">
          <Input
            type="date"
            value={value.createdTo ?? ""}
            onChange={(e) => change({ createdTo: e.target.value || undefined })}
          />
        </Field>
        <MultiSelect
          label="Tipo de registro"
          value={value.type ?? []}
          options={Object.entries(historyTypeLabels).map(([id, name]) => ({
            id,
            name,
          }))}
          onChange={(v) =>
            change({ type: v.length ? (v as HistoryType[]) : undefined })
          }
        />
        <Field label="Pessoa">
          <Select
            value={value.personId ?? ""}
            onChange={(e) => change({ personId: e.target.value || undefined })}
          >
            <option value="">Todas as pessoas</option>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
                {m.archivedAt ? " · arquivada" : ""}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Papel da pessoa">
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
        <Field label="Categoria">
          <Select
            value={value.categoryId ?? ""}
            onChange={(e) =>
              change({ categoryId: e.target.value || undefined })
            }
          >
            <option value="">Todas as categorias</option>
            {catalogOptions(catalog, "category").map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
                {x.archivedAt ? " · arquivada" : ""}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Loja">
          <Select
            value={value.storeId ?? ""}
            onChange={(e) => change({ storeId: e.target.value || undefined })}
          >
            <option value="">Todas as lojas</option>
            {catalogOptions(catalog, "store").map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
                {x.archivedAt ? " · arquivada" : ""}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Meio de pagamento">
          <Select
            value={value.paymentMethodId ?? ""}
            onChange={(e) =>
              change({ paymentMethodId: e.target.value || undefined })
            }
          >
            <option value="">Todos os meios</option>
            {catalogOptions(catalog, "payment_method").map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
                {x.archivedAt ? " · arquivado" : ""}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Instrumento">
          <Select
            value={value.instrumentId ?? ""}
            onChange={(e) =>
              change({ instrumentId: e.target.value || undefined })
            }
          >
            <option value="">Todos os instrumentos</option>
            {catalogOptions(catalog, "payment_instrument").map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
                {x.archivedAt ? " · arquivado" : ""}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Item">
          <Select
            value={value.itemId ?? ""}
            onChange={(e) => change({ itemId: e.target.value || undefined })}
          >
            <option value="">Todos os itens</option>
            {items.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </Select>
        </Field>
        <MultiSelect
          label="Situação"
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
                    <option value="">Sem filtro</option>
                    {ops.map((op) => (
                      <option key={op} value={op}>
                        {op.replaceAll("_", " ")}
                      </option>
                    ))}
                  </Select>
                </Field>
                {selected && !selected.operator.includes("empty") && (
                  <Field label={`Valor: ${f.label}`}>
                    {f.kind === "select" ? (
                      <Select
                        value={String(selected.value ?? "")}
                        onChange={(e) => set(selected.operator, e.target.value)}
                      >
                        <option value="">Escolha</option>
                        {f.options.map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.label}
                            {o.archivedAt ? " · arquivada" : ""}
                          </option>
                        ))}
                      </Select>
                    ) : f.kind === "boolean" ? (
                      <Select
                        value={String(selected.value ?? "")}
                        onChange={(e) => set(selected.operator, e.target.value)}
                      >
                        <option value="">Escolha</option>
                        <option value="true">Sim</option>
                        <option value="false">Não</option>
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
      setNotice("Visão salva.");
      await qc.invalidateQueries({ queryKey: ["insight-views", scope] });
    },
    onError: (e) => setNotice((e as Error).message),
  });
  const edit = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) =>
      api<View>(`/api/views/${id}`, { method: "PATCH", body }),
    onSuccess: async () => {
      setNotice("Visão atualizada.");
      await qc.invalidateQueries({ queryKey: ["insight-views", scope] });
      onRefresh();
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/api/views/${id}`, { method: "DELETE" }),
    onSuccess: async () => {
      setSelected("");
      setNotice("Visão removida.");
      await qc.invalidateQueries({ queryKey: ["insight-views", scope] });
    },
  });
  return (
    <div className="view-bar">
      <Field label="Visões salvas">
        <Select
          value={selected}
          onChange={(e) => {
            setSelected(e.target.value);
            const v = views.find((x) => x.id === e.target.value);
            if (v) onLoad(v);
          }}
        >
          <option value="">Selecionar visão</option>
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
            Atualizar visão
          </Button>
          <Field label="Renomear visão">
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
            Renomear
          </Button>
          <Button variant="quiet" onClick={() => remove.mutate(current.id)}>
            <Trash2 size={15} />
            Excluir
          </Button>
        </>
      )}
      <Field label="Salvar configuração">
        <Input
          value={name}
          placeholder="Nome da nova visão"
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <Button
        disabled={!name.trim()}
        busy={save.isPending}
        onClick={() => save.mutate()}
      >
        <Save size={15} />
        Salvar
      </Button>
      {notice && <span role="status">{notice}</span>}
    </div>
  );
}
function queryUrl(path: string, q: unknown) {
  return `${path}?q=${escape(JSON.stringify(q))}`;
}
async function downloadCsv(path: string, q: unknown, name: string) {
  const response = await apiBinary(queryUrl(path, q));
  const source = await response.text();
  const content =
    path === "/api/history/export" ? localizeHistoryCsv(source) : source;
  const blob = new Blob([content], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
export function HistoryPage() {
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
          ? formatFieldValue(val, field)
          : String(val ?? "Sem agrupamento");
      map.set(key, [...(map.get(key) ?? []), row]);
    }
    return [...map.entries()];
  }, [rows, groupBy, look.fields]);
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
        <h1>Histórico</h1>
        <p role="alert">
          Não foi possível carregar os cadastros necessários:{" "}
          {(look.error as Error).message}
        </p>
      </main>
    );
  return (
    <main className="content-wrap insights-page">
      <header className="insights-heading">
        <div>
          <h1>Histórico</h1>
          <p>
            Pesquise lançamentos da casa e abra o registro que deu origem a cada
            linha.
          </p>
        </div>
        <Button
          variant="secondary"
          busy={false}
          onClick={() =>
            void downloadCsv(
              "/api/history/export",
              { ...q, page: 1, pageSize: 200 },
              "historico.csv",
            ).catch((e) => setNotice(e.message))
          }
        >
          <ArrowDownToLine size={16} />
          Exportar CSV
        </Button>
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
        <Field label="Ordenar por">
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
                      occurredOn: "Data da ocorrência",
                      createdAt: "Data do cadastro",
                      title: "Registro",
                      amountCents: "Valor",
                    } as Record<string, string>
                  )[k]
                }
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Ordem">
          <Select
            value={filters.direction ?? "desc"}
            onChange={(e) =>
              setFilters({
                ...filters,
                direction: e.target.value as "asc" | "desc",
              })
            }
          >
            <option value="desc">Mais recente primeiro</option>
            <option value="asc">Mais antigo primeiro</option>
          </Select>
        </Field>
        <Field label="Agrupar por">
          <Select value={groupBy} onChange={(e) => setGroupBy(e.target.value)}>
            <option value="">Sem agrupamento</option>
            {[
              ["type", "Tipo"],
              ["categoryName", "Categoria"],
              ["personName", "Pessoa"],
              ["storeName", "Loja"],
              ["status", "Situação"],
              ...look.fields.map((f) => [f.id, fieldLabel(f.id, look.fields)]),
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
            Colunas
          </summary>
          {[
            ...new Set([
              ...allColumns,
              ...look.fields.map((field) => field.id),
              ...columns.filter((id) => !columnLabels[id]),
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
              {columnLabel(col, look.fields)}
            </label>
          ))}
        </details>
        <span className="result-count">{query.data?.total ?? 0} registros</span>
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
            Tentar novamente
          </Button>
        </div>
      )}
      {query.isLoading && <p role="status">Carregando histórico…</p>}
      {!query.isLoading && !query.isError && rows.length === 0 && (
        <div className="insight-state">
          <h2>Nenhum registro neste recorte</h2>
          <p>
            Ajuste ou remova filtros para consultar outras datas e tipos de
            lançamento.
          </p>
        </div>
      )}
      {grouped.map(([group, groupRows]) => (
        <section className="history-group" key={group}>
          <h2>
            {groupBy === "type"
              ? (historyTypeLabels[group as HistoryType] ?? group)
              : groupBy === "status"
                ? (historyStatusFilterLabels[group] ?? group)
                : groupBy
                  ? group
                  : `Registros · página ${page}`}
          </h2>
          <div className="history-table-wrap">
            <table>
              <thead>
                <tr>
                  {columns.map((col) => (
                    <th key={col}>{columnLabel(col, look.fields)}</th>
                  ))}
                  <th>Abrir</th>
                </tr>
              </thead>
              <tbody>
                {groupRows.map((row) => (
                  <tr key={`${row.type}:${row.id}`}>
                    {columns.map((col) => (
                      <td key={col}>
                        {col === "title" ? (
                          <>
                            {cell(row, col, look.fields)}
                            <HistoryReason reason={row.reason} />
                          </>
                        ) : (
                          cell(row, col, look.fields)
                        )}
                      </td>
                    ))}
                    <td>
                      <Link
                        className="insight-open"
                        to={row.source.path}
                        aria-label={`Abrir ${row.title}`}
                      >
                        <Eye size={15} />
                        Detalhe
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
      <nav className="insight-pagination" aria-label="Paginação do histórico">
        <Button
          variant="secondary"
          disabled={page <= 1}
          onClick={() => setPage(page - 1)}
        >
          <ChevronLeft size={16} />
          Anterior
        </Button>
        <span>
          Página {page} de {totalPages}
        </span>
        <Button
          variant="secondary"
          disabled={page >= totalPages}
          onClick={() => setPage(page + 1)}
        >
          Próxima
          <ChevronRight size={16} />
        </Button>
      </nav>
    </main>
  );
}
function cell(row: HistoryRow, col: string, fields: CustomFieldDefinition[]) {
  const field = fields.find((item) => item.id === col);
  if (field) return formatFieldValue(row.fields[col], field);
  const value = (row as unknown as Record<string, unknown>)[col];
  if (col === "occurredOn" || col === "paidOn")
    return dateLabel(value as string | null);
  if (col === "createdAt") return dateLabel(String(value ?? "").slice(0, 10));
  if (col === "amountCents")
    return value === 0 ? currency(0) : currency(value as number | null);
  if (col === "type") return historyTypeLabels[row.type];
  if (col === "status") return historyStatusLabel(row.type, row.status);
  if (col === "personRole") return roleLabels[row.personRole ?? ""] ?? "—";
  if (col === "quantity")
    return `${quantity(row.quantity)} ${row.unitName ?? ""}`;
  return value == null || value === "" ? "—" : String(value);
}
const metricNames: Record<ReportQuery["metric"], string> = {
  spending: "Gastos",
  cashflow: "Fluxo de caixa",
  unit_price: "Preço por unidade",
  consumption: "Consumo",
  activities: "Atividades realizadas",
  expected_actual: "Previsto e realizado",
};
export function ReportsPage() {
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
        <h1>Relatórios</h1>
        <p role="alert">
          Não foi possível carregar os cadastros necessários:{" "}
          {(look.error as Error).message}
        </p>
      </main>
    );
  const decimalLabel = (value: number) =>
    new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 4 }).format(value);
  const valueLabel = (g: ReportResponse["groups"][number]) =>
    g.value === null
      ? "Sem valor informado"
      : g.unit === "cents"
        ? currency(g.value)
        : g.unit === "unit_price"
          ? `${reais(g.value / 100)} por ${g.unitName ?? "unidade"}`
          : g.unit === "base_quantity"
            ? `${decimalLabel(g.value)} ${g.unitName ?? "unidades"}`
            : g.unit === "count"
              ? `${decimalLabel(g.value)} atividades`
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
      ? reais(value)
      : new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 }).format(
          value,
        );
  const exportReport = () =>
    void downloadCsv("/api/reports/export", q, "relatorio.csv").catch((e) =>
      setNotice(e.message),
    );
  return (
    <main className="content-wrap insights-page">
      <header className="insights-heading">
        <div>
          <h1>Relatórios</h1>
          <p>
            Compare despesas, pagamentos, consumo e atividades conforme a data
            escolhida.
          </p>
        </div>
        <Button variant="secondary" onClick={exportReport}>
          <ArrowDownToLine size={16} />
          Exportar CSV
        </Button>
      </header>
      <ViewBar
        scope="report"
        views={views.data ?? []}
        config={config}
        onLoad={load}
        onRefresh={() => {}}
      />
      <section className="report-setup">
        <Field label="Métrica">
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
        <Field label="Agrupar por">
          <Select
            value={groupBy}
            onChange={(e) =>
              setGroupBy(e.target.value as ReportQuery["groupBy"])
            }
          >
            {[
              ["month", "Mês"],
              ["category", "Categoria"],
              ["store", "Loja"],
              ["item", "Item e unidade"],
              ["person", "Pessoa"],
              ["unit", "Unidade"],
              ["custom", "Campo adicional"],
            ].map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        {groupBy === "custom" && (
          <Field label="Campo adicional">
            <Select
              value={fieldId}
              onChange={(e) => setFieldId(e.target.value)}
            >
              <option value="">Escolha um campo</option>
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
        <Field label="Visualização">
          <Select
            value={visualization}
            onChange={(e) =>
              setVisualization(e.target.value as ReportQuery["visualization"])
            }
          >
            <option value="table">Tabela</option>
            <option value="bar">Barras</option>
            <option value="line">Linha</option>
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
          ? "por mês"
          : groupBy === "custom"
            ? (look.fields.find((f) => f.id === fieldId)?.label ??
              "campo adicional")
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
            Tentar novamente
          </Button>
        </div>
      )}
      {query.isLoading && <p role="status">Calculando relatório…</p>}
      {!query.isLoading && !query.isError && groups.length === 0 && (
        <div className="insight-state">
          <h2>Sem dados para este relatório</h2>
          <p>
            Amplie o período ou remova filtros para incluir registros
            compatíveis.
          </p>
        </div>
      )}
      {groups.length > 0 && visualization !== "table" && (
        <section
          className="report-chart"
          aria-label={`${metricNames[metric]} em ${visualization === "bar" ? "barras" : "linha"}`}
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
                      ? `${reais(amount)} por ${unitName ?? "unidade"}`
                      : metric === "expected_actual"
                        ? reais(amount)
                        : metric === "consumption"
                          ? `${quantity(String(amount))}${unitName ? ` ${unitName}` : " unidades"}`
                          : String(value);
                  }}
                />
                {metric === "expected_actual" ? (
                  <>
                    <Bar
                      dataKey="expectedCents"
                      name="Previsto"
                      fill="#a6b3aa"
                      radius={[4, 4, 0, 0]}
                    />
                    <Bar
                      dataKey="actualCents"
                      name="Realizado"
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
                      ? `${reais(amount)} por ${unitName ?? "unidade"}`
                      : metric === "expected_actual"
                        ? reais(amount)
                        : metric === "consumption"
                          ? `${quantity(String(amount))}${unitName ? ` ${unitName}` : " unidades"}`
                          : String(value);
                  }}
                />
                {metric === "expected_actual" ? (
                  <>
                    <Line
                      type="monotone"
                      dataKey="expectedCents"
                      name="Previsto"
                      stroke="#7d8d82"
                      strokeWidth={2}
                      dot={{ r: 3 }}
                      connectNulls={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="actualCents"
                      name="Realizado"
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
              Valores em reais; a tabela abaixo também usa reais.
            </p>
          )}
        </section>
      )}
      {groups.length > 0 && (
        <div className="history-table-wrap">
          <table>
            <thead>
              <tr>
                <th>Grupo</th>
                {metric === "expected_actual" ? (
                  <>
                    <th>Previsto</th>
                    <th>Realizado</th>
                  </>
                ) : (
                  <th>{metricNames[metric]}</th>
                )}
                <th>Registros</th>
                <th>Detalhes</th>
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
                        · soma parcial ou dados incompletos
                      </small>
                    )}
                  </th>
                  {metric === "expected_actual" ? (
                    <>
                      <td>
                        {g.expectedCents == null
                          ? "Sem valor informado"
                          : currency(g.expectedCents)}
                      </td>
                      <td>
                        {g.actualCents == null
                          ? "Sem valor informado"
                          : currency(g.actualCents)}
                      </td>
                    </>
                  ) : (
                    <td>{valueLabel(g)}</td>
                  )}
                  <td>{g.count}</td>
                  <td>
                    <details>
                      <summary>Ver {g.recordIds.length} registros</summary>
                      <ul className="drill-list">
                        {g.recordIds.map((id) => {
                          const row = result?.rows.find((r) => r.id === id);
                          return row ? (
                            <li key={id}>
                              <Link to={row.source.path}>
                                {row.title} ·{" "}
                                {dateLabel(row.occurredOn ?? row.paidOn)} ·{" "}
                                {row.amountCents === null
                                  ? "Sem valor informado"
                                  : currency(row.amountCents)}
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
