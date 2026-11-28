import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, CalendarDays, CircleAlert, LoaderCircle, Plus, ShoppingBasket, Sparkles } from "lucide-react";
import { Link } from "react-router";
import { useFinance } from "../finance/hooks";
import { pantryKey, usePantry } from "../pantry/hooks";
import { createQuickShopping } from "./quick-shopping-capture-contract";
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
  const stockAlerts = pantry.data?.items.filter(row => row.tracked && row.alert).length ?? 0;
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
    <QuickShoppingCapture />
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

export function QuickShoppingCapture() {
  const [name, setName] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const client = useQueryClient();
  const add = useMutation({
    mutationFn: (description: string) => createQuickShopping(description),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: pantryKey });
    },
  });

  useEffect(() => {
    if ((notice || error) && !add.isPending) inputRef.current?.focus();
  }, [notice, error, add.isPending]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const description = name.trim();
    if (!description || add.isPending) return;
    setNotice("");
    setError("");
    try {
      await add.mutateAsync(description);
      setName("");
      setNotice("Adicionado à lista.");
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Não foi possível adicionar. Tente novamente.",
      );
    }
  }

  return (
    <section className="quick-shopping" aria-labelledby="quick-shopping-title">
      <div className="quick-shopping-heading">
        <h2 id="quick-shopping-title">Está faltando alguma coisa?</h2>
        <p>Adicione pelo nome. Você pode completar os detalhes depois.</p>
      </div>
      <form className="quick-shopping-form" onSubmit={submit}>
        <label className="sr-only" htmlFor="quick-shopping-name">
          Nome do item
        </label>
        <input
          ref={inputRef}
          id="quick-shopping-name"
          className="input quick-shopping-input"
          autoComplete="off"
          maxLength={300}
          placeholder="Ex.: detergente, arroz…"
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            setError("");
            setNotice("");
          }}
          disabled={add.isPending}
        />
        <button
          className="button button-primary quick-shopping-submit"
          type="submit"
          disabled={!name.trim() || add.isPending}
        >
          {add.isPending ? (
            <>
              <LoaderCircle size={16} className="spin" aria-hidden="true" />
              Adicionando…
            </>
          ) : (
            <>
              Adicionar à lista <ArrowRight size={16} aria-hidden="true" />
            </>
          )}
        </button>
      </form>
      <p
        className="quick-shopping-feedback"
        role={error ? "alert" : "status"}
        aria-live={error ? "assertive" : "polite"}
      >
        {error || notice}
      </p>
    </section>
  );
}
