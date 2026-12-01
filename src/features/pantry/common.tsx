import type { ReactNode } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import {
  ArrowRight,
  Check,
  CircleAlert,
  Package,
  ShoppingBasket,
} from "lucide-react";
import { usePantry } from "./hooks";

export function PageFrame({
  title,
  description,
  children,
  actions,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="content-wrap pantry-page">
      <div className="page-heading pantry-heading">
        <div>
          <h1>{title}</h1>
          {description && <p>{description}</p>}
        </div>
        {actions}
      </div>
      {children}
    </div>
  );
}

export function PantryNav({
  current,
}: {
  current: "estoque" | "faltas" | "compras";
}) {
  const { t } = useTranslation("pantry");
  return (
    <nav className="pantry-nav" aria-label={t("navigation.sections")}>
      {[
        ["estoque", t("navigation.stock")],
        ["faltas", t("navigation.shortages")],
        ["compras", t("navigation.shopping")],
      ].map(([to, label]) => (
        <Link
          key={to}
          to={`/${to}`}
          aria-current={current === to ? "page" : undefined}
          className={current === to ? "is-current" : ""}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}

export function StateMessage({
  children,
  error = false,
}: {
  children: ReactNode;
  error?: boolean;
}) {
  return (
    <p
      className={error ? "pantry-message is-error" : "pantry-message"}
      role={error ? "alert" : "status"}
    >
      {error ? <CircleAlert size={15} /> : <Check size={15} />}
      {children}
    </p>
  );
}
export function ErrorMessage({ error }: { error: unknown }) {
  const { t } = useTranslation("pantry");
  return error ? (
    <StateMessage error>
      {error instanceof Error
        ? error.message
        : t("error.generic")}
    </StateMessage>
  ) : null;
}
export function EmptyState({
  title,
  body,
  action,
}: {
  title: string;
  body: string;
  action?: ReactNode;
}) {
  return (
    <div className="pantry-empty">
      <Package size={22} />
      <strong>{title}</strong>
      <p>{body}</p>
      {action}
    </div>
  );
}
export function QuickCatalogLinks() {
  const { t } = useTranslation("pantry");
  return (
    <p className="pantry-catalog-links">
      {t("catalog.links.prefix")}:{" "}
      <Link to="/configuracoes">
        {t("catalog.links.entries")} <ArrowRight size={13} />
      </Link>
    </p>
  );
}

export function PantryHomeSummary() {
  const { t } = useTranslation("pantry");
  const { data, isLoading, error } = usePantry();
  if (isLoading)
    return (
      <section className="home-summary">
        <div>
          <span className="summary-label">{t("summary.title")}</span>
          <strong>{t("summary.loading")}</strong>
        </div>
      </section>
    );
  if (error || !data)
    return (
      <section className="home-summary">
        <div>
          <span className="summary-label">{t("summary.title")}</span>
          <strong>{t("summary.unavailable")}</strong>
          <Link className="text-link" to="/estoque">
            {t("summary.openStock")} <ArrowRight size={14} />
          </Link>
        </div>
      </section>
    );
  const alerts = data.items.filter((item) => item.tracked && item.alert).length;
  const shortages = data.shortages.filter((row) => !row.resolvedAt).length;
  const open = data.shopping.filter((row) => row.status === "open").length;
  return (
    <section className="pantry-summary" aria-label={t("summary.ariaLabel")}>
      <Link to="/estoque">
        <Package size={17} />
        <span>{t("summary.itemsWithAlerts")}</span>
        <strong>{alerts}</strong>
      </Link>
      <Link to="/faltas">
        <CircleAlert size={17} />
        <span>{t("summary.openShortages")}</span>
        <strong>{shortages}</strong>
      </Link>
      <Link to="/compras">
        <ShoppingBasket size={17} />
        <span>{t("summary.onShoppingList")}</span>
        <strong>{open}</strong>
      </Link>
    </section>
  );
}
