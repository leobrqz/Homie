import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ArrowRight, CalendarDays, CircleAlert, LoaderCircle, Plus, ShoppingBasket, Sparkles } from "lucide-react";
import { Link } from "react-router";
import { useFinance } from "../finance/hooks";
import { pantryKey, usePantry } from "../pantry/hooks";
import { createQuickShopping } from "./quick-shopping-capture-contract";
import { useTasks } from "../tasks/hooks";
import "./home.css";

export function HomePage() {
  const { t } = useTranslation("home");
  const pantry = usePantry();
  const tasks = useTasks();
  const finance = useFinance();
  const openTasks = tasks.data?.tasks.filter((row) => ["todo", "doing"].includes(row.status)) ?? [];
  const overdueTasks = openTasks.filter((row) => row.overdue).length;
  const openCharges = finance.data?.charges.filter((row) => ["open", "partial"].includes(row.status)) ?? [];
  const overdueCharges = openCharges.filter((row) => row.overdue).length;
  const openShortages = pantry.data?.shortages.filter((row) => !row.resolvedAt).length ?? 0;
  const stockAlerts = pantry.data?.items.filter((row) => row.tracked && row.alert).length ?? 0;
  const openShopping = pantry.data?.shopping.filter((row) => row.status === "open").length ?? 0;
  const sections = [
    {
      title: t("summary.shortages.title"),
      value: pantry.isLoading ? t("status.loadingValue") : t("summary.shortages.value", { count: openShortages, alerts: stockAlerts }),
      detail: t("summary.shortages.detail"),
      to: "/faltas",
      icon: CircleAlert,
      error: pantry.isError,
    },
    {
      title: t("summary.shopping.title"),
      value: pantry.isLoading ? t("status.loadingValue") : t("summary.shopping.value", { count: openShopping }),
      detail: t("summary.shopping.detail"),
      to: "/compras",
      icon: ShoppingBasket,
      error: pantry.isError,
    },
    {
      title: t("summary.tasks.title"),
      value: tasks.isLoading ? t("status.loadingValue") : t("summary.tasks.value", { count: openTasks.length, overdue: overdueTasks }),
      detail: t("summary.tasks.detail"),
      to: "/tarefas?status=abertas",
      icon: Sparkles,
      error: tasks.isError,
    },
    {
      title: t("summary.charges.title"),
      value: finance.isLoading ? t("status.loadingValue") : t("summary.charges.value", { count: openCharges.length, overdue: overdueCharges }),
      detail: t("summary.charges.detail"),
      to: "/contas?status=abertas",
      icon: CalendarDays,
      error: finance.isError,
    },
  ];
  return <div className="content-wrap home-page">
    <header className="page-heading"><h1>{t("page.title")}</h1><p>{t("page.description")}</p></header>
    {(pantry.isError || tasks.isError || finance.isError) && <p className="home-error" role="alert">{t("error.load")}</p>}
    <QuickShoppingCapture />
    <section className="home-overview" aria-label={t("summary.ariaLabel")}>
      {sections.map(({ title, value, detail, to, icon: Icon, error }) => <Link className="home-overview-row" to={to} key={title}>
        <span className="home-overview-icon"><Icon size={17}/></span><span className="home-overview-copy"><strong>{title}</strong><small>{error ? t("status.unavailable") : detail}</small></span><span className="home-overview-value">{error ? t("status.noValue") : value}</span><ArrowRight size={15}/>
      </Link>)}
    </section>
    <section className="home-actions" aria-labelledby="home-actions-title">
      <div className="home-section-heading"><h2 id="home-actions-title">{t("actions.title")}</h2><Link to="/agenda">{t("actions.agenda")} <ArrowRight size={14}/></Link></div>
      <div className="home-action-list">
        <Link to="/faltas"><CircleAlert size={17}/><span><strong>{t("actions.shortage.title")}</strong><small>{t("actions.shortage.description")}</small></span><ArrowRight size={15}/></Link>
        <Link to="/compras?action=nova"><ShoppingBasket size={17}/><span><strong>{t("actions.purchase.title")}</strong><small>{t("actions.purchase.description")}</small></span><ArrowRight size={15}/></Link>
        <Link to="/tarefas?action=novo"><Plus size={17}/><span><strong>{t("actions.task.title")}</strong><small>{t("actions.task.description")}</small></span><ArrowRight size={15}/></Link>
        <Link to="/tarefas?tab=atividades&action=atividade"><Sparkles size={17}/><span><strong>{t("actions.activity.title")}</strong><small>{t("actions.activity.description")}</small></span><ArrowRight size={15}/></Link>
      </div>
    </section>
  </div>;
}

export function QuickShoppingCapture() {
  const { t } = useTranslation("home");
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
      setNotice(t("quickShopping.success"));
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : t("quickShopping.error"),
      );
    }
  }

  return (
    <section className="quick-shopping" aria-labelledby="quick-shopping-title">
      <div className="quick-shopping-heading">
        <h2 id="quick-shopping-title">{t("quickShopping.title")}</h2>
        <p>{t("quickShopping.description")}</p>
      </div>
      <form className="quick-shopping-form" onSubmit={submit}>
        <label className="sr-only" htmlFor="quick-shopping-name">{t("quickShopping.inputLabel")}</label>
        <input
          ref={inputRef}
          id="quick-shopping-name"
          className="input quick-shopping-input"
          autoComplete="off"
          maxLength={300}
          placeholder={t("quickShopping.placeholder")}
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
              {t("quickShopping.adding")}
            </>
          ) : (
            <>
              {t("quickShopping.addAction")} <ArrowRight size={16} aria-hidden="true" />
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
