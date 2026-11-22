import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useFinance } from "../finance/hooks";
import { usePantry } from "../pantry/hooks";
import { useLocalContext } from "../local-context/hooks";
import { useTasks } from "../tasks/hooks";
import { addDays, todayInTimezone } from "../../../shared/dates";
import { formatDate } from "../../lib/format";
import "./agenda.css";

type Entry = { id: string; title: string; date: string; kind: "task" | "charge"; detail: string; href: string; overdue: boolean };
const dayLabel = (date: string) => new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`));

export function AgendaPage() {
  const [params, setParams] = useSearchParams();
  const [offset, setOffset] = useState(0);
  const currentTab = params.get("tab") === "avisos" ? "avisos" : "agenda";
  const localContext = useLocalContext();
  const timezone = localContext.data?.context?.timezone ?? "America/Sao_Paulo";
  const today = todayInTimezone(timezone);
  const pantry = usePantry();
  const tasks = useTasks();
  const finance = useFinance();
  const start = addDays(today, offset);
  const end = addDays(start, 13);
  const taskEntries: Entry[] = (tasks.data?.tasks ?? []).filter(row => row.dueOn && !["done", "cancelled"].includes(row.status) && row.dueOn >= start && row.dueOn <= end).map(row => ({ id: row.id, title: row.title, date: row.dueOn!, kind: "task", detail: row.overdue ? "Tarefa atrasada" : row.status === "doing" ? "Em andamento" : "A fazer", href: `/tarefas?id=${encodeURIComponent(row.id)}`, overdue: row.overdue }));
  const chargeEntries: Entry[] = (finance.data?.charges ?? []).filter(row => !["paid", "waived"].includes(row.status) && row.dueOn >= start && row.dueOn <= end).map(row => ({ id: row.id, title: row.title, date: row.dueOn, kind: "charge", detail: row.overdue ? "Conta atrasada" : row.status === "partial" ? "Pagamento parcial" : "Vencimento", href: `/contas?id=${encodeURIComponent(row.id)}`, overdue: row.overdue }));
  const entries = [...taskEntries, ...chargeEntries].sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title, "pt-BR"));
  const alerts = useMemo(() => {
    const result: { id: string; title: string; reason: string; href: string; severity: "urgent" | "normal" }[] = [];
    for (const row of pantry.data?.items ?? []) if (row.alert) result.push({ id: `stock-${row.id}`, title: row.name, reason: row.alert === "out" ? "Item essencial sem saldo" : `Saldo baixo: ${row.balance}`, href: `/estoque?id=${encodeURIComponent(row.id)}`, severity: row.alert === "out" ? "urgent" : "normal" });
    for (const row of pantry.data?.shortages ?? []) if (!row.resolvedAt) result.push({ id: `shortage-${row.id}`, title: row.description ?? (pantry.data?.items.find(item => item.id === row.itemId)?.name ?? "Falta registrada"), reason: "Falta ainda não resolvida", href: `/faltas?id=${encodeURIComponent(row.id)}`, severity: "urgent" });
    for (const row of tasks.data?.tasks ?? []) if (["todo", "doing"].includes(row.status) && row.dueOn && (row.overdue || row.dueOn <= addDays(today, row.alertDays))) result.push({ id: `task-${row.id}`, title: row.title, reason: row.overdue ? `Prazo vencido em ${formatDate(row.dueOn)}` : `Prazo em ${formatDate(row.dueOn)}`, href: `/tarefas?id=${encodeURIComponent(row.id)}`, severity: row.overdue ? "urgent" : "normal" });
    for (const row of finance.data?.charges ?? []) if (["open", "partial"].includes(row.status) && (row.overdue || row.dueOn <= addDays(today, row.alertDays))) result.push({ id: `charge-${row.id}`, title: row.title, reason: row.overdue ? `Vencida em ${formatDate(row.dueOn)}` : `Vence em ${formatDate(row.dueOn)}`, href: `/contas?id=${encodeURIComponent(row.id)}`, severity: row.overdue ? "urgent" : "normal" });
    return result.sort((a, b) => Number(b.severity === "urgent") - Number(a.severity === "urgent") || a.title.localeCompare(b.title, "pt-BR"));
  }, [pantry.data, tasks.data, finance.data, today]);
  const loading = pantry.isLoading || tasks.isLoading || finance.isLoading || localContext.isLoading;
  const failed = pantry.isError || tasks.isError || finance.isError;
  const chooseTab = (tab: string) => setParams(previous => { if (tab === "agenda") previous.delete("tab"); else previous.set("tab", tab); return previous; }, { replace: true });
  const grouped = entries.reduce<Record<string, Entry[]>>((map, item) => { (map[item.date] ??= []).push(item); return map; }, {});
  return <div className="content-wrap agenda-page">
    <header className="page-heading"><h1>Agenda e avisos</h1><p>Prazos, vencimentos e pendências que merecem atenção.</p></header>
    <nav className="agenda-tabs" aria-label="Agenda e avisos">
      <button aria-current={currentTab === "agenda" ? "page" : undefined} className={currentTab === "agenda" ? "is-current" : ""} onClick={() => chooseTab("agenda")}>Agenda</button>
      <button aria-current={currentTab === "avisos" ? "page" : undefined} className={currentTab === "avisos" ? "is-current" : ""} onClick={() => chooseTab("avisos")}>Avisos{alerts.length > 0 && <span>{alerts.length}</span>}</button>
    </nav>
    {failed && <p className="agenda-error" role="alert">Não foi possível carregar todos os registros. Atualize a página para tentar novamente.</p>}
    {loading ? <p role="status">Carregando agenda…</p> : currentTab === "agenda" ? <>
      <div className="agenda-range"><button onClick={() => setOffset(value => value - 14)} aria-label="Ver período anterior">Anterior</button><strong>{formatDate(start)} – {formatDate(end)}</strong><button onClick={() => setOffset(value => value + 14)}>Próximos dias</button>{offset !== 0 && <button className="agenda-today" onClick={() => setOffset(0)}>Hoje</button>}</div>
      {entries.length ? <div className="agenda-days">{Object.entries(grouped).map(([date, rows]) => <section className="agenda-day" key={date}><h2>{dayLabel(date)}</h2>{rows.map(row => <Link key={`${row.kind}-${row.id}`} to={row.href} className={`agenda-row ${row.overdue ? "is-overdue" : ""}`}><span className={`agenda-kind agenda-kind-${row.kind}`}>{row.kind === "task" ? "Tarefa" : "Conta"}</span><strong>{row.title}</strong><span>{row.detail}</span></Link>)}</section>)}</div> : <p className="agenda-empty">Nenhuma tarefa ou conta com prazo neste período.</p>}
    </> : alerts.length ? <div className="agenda-alert-list">{alerts.map(row => <Link key={row.id} to={row.href} className={`agenda-alert ${row.severity}`}><span><strong>{row.title}</strong><small>{row.reason}</small></span><span className="agenda-open">Abrir registro</span></Link>)}</div> : <p className="agenda-empty">Tudo em dia. Não há avisos ativos para a casa.</p>}
  </div>;
}
