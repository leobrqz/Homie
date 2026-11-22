import { ArrowRight, CalendarDays, CircleAlert, Plus, ShoppingBasket, Sparkles } from "lucide-react";
import { Link } from "react-router";
import { useFinance } from "../finance/hooks";
import { usePantry } from "../pantry/hooks";
import { useTasks } from "../tasks/hooks";
import "./home.css";

export function HomePage() {
  const pantry = usePantry();
  const tasks = useTasks();
  const finance = useFinance();
  const openTasks = tasks.data?.tasks.filter(row => ["todo", "doing"].includes(row.status)) ?? [];
  const overdueTasks = openTasks.filter(row => row.overdue).length;
  const openCharges = finance.data?.charges.filter(row => ["open", "partial"].includes(row.status)) ?? [];
  const overdueCharges = openCharges.filter(row => row.overdue).length;
  const openShortages = pantry.data?.shortages.filter(row => !row.resolvedAt).length ?? 0;
  const stockAlerts = pantry.data?.items.filter(row => row.alert).length ?? 0;
  const openShopping = pantry.data?.shopping.filter(row => row.status === "open").length ?? 0;
  const sections = [
    { title: "Faltas e estoque", value: pantry.isLoading ? "…" : `${openShortages} faltas · ${stockAlerts} alertas`, detail: "Reponha o que está em falta ou com saldo baixo.", to: "/faltas", icon: CircleAlert, error: pantry.isError },
    { title: "Compras pendentes", value: pantry.isLoading ? "…" : `${openShopping} ${openShopping === 1 ? "item" : "itens"}`, detail: "Revise a lista ou registre uma compra.", to: "/compras", icon: ShoppingBasket, error: pantry.isError },
    { title: "Tarefas abertas", value: tasks.isLoading ? "…" : `${openTasks.length} abertas · ${overdueTasks} atrasadas`, detail: "Veja responsáveis e prazos da casa.", to: "/tarefas?status=abertas", icon: Sparkles, error: tasks.isError },
    { title: "Contas a pagar", value: finance.isLoading ? "…" : `${openCharges.length} abertas · ${overdueCharges} atrasadas`, detail: "Acompanhe vencimentos e pagamentos.", to: "/contas?status=abertas", icon: CalendarDays, error: finance.isError },
  ];
  return <div className="content-wrap home-page">
    <header className="page-heading"><h1>Visão geral</h1><p>O que precisa de atenção na casa hoje.</p></header>
    {(pantry.isError || tasks.isError || finance.isError) && <p className="home-error" role="alert">Alguns dados não carregaram. Atualize a página para tentar novamente.</p>}
    <section className="home-overview" aria-label="Pendências da casa">
      {sections.map(({ title, value, detail, to, icon: Icon, error }) => <Link className="home-overview-row" to={to} key={title}>
        <span className="home-overview-icon"><Icon size={17}/></span><span className="home-overview-copy"><strong>{title}</strong><small>{error ? "Indisponível" : detail}</small></span><span className="home-overview-value">{error ? "—" : value}</span><ArrowRight size={15}/>
      </Link>)}
    </section>
    <section className="home-actions" aria-labelledby="home-actions-title">
      <div className="home-section-heading"><h2 id="home-actions-title">Acesso rápido</h2><Link to="/agenda">Agenda e avisos <ArrowRight size={14}/></Link></div>
      <div className="home-action-list">
        <Link to="/faltas"><CircleAlert size={17}/><span><strong>Anotar falta</strong><small>Registre um item que acabou.</small></span><ArrowRight size={15}/></Link>
        <Link to="/compras?action=nova"><ShoppingBasket size={17}/><span><strong>Registrar compra</strong><small>Confirme os itens adquiridos.</small></span><ArrowRight size={15}/></Link>
        <Link to="/tarefas?action=novo"><Plus size={17}/><span><strong>Criar tarefa</strong><small>Adicione uma pendência para a casa.</small></span><ArrowRight size={15}/></Link>
        <Link to="/tarefas?tab=atividades&action=atividade"><Sparkles size={17}/><span><strong>Registrar atividade</strong><small>Anote algo que já foi realizado.</small></span><ArrowRight size={15}/></Link>
      </div>
    </section>
  </div>;
}
