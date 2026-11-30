import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link, Outlet, Route, Routes, useLocation } from "react-router";
import { createPortal } from "react-dom";
import {
  ArrowRight,
  CalendarDays,
  ChartNoAxesCombined,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  ClipboardList,
  History,
  Home,
  House,
  Menu,
  Package,
  Settings2,
  ShoppingBasket,
  Wallet,
  X,
} from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import type { HouseholdContext } from "../shared/core";
import { getActiveMemberId, isNativeApp, setActiveMemberId } from "./lib/api";
import { useLocalContext, useMembers } from "./features/local-context/hooks";
import { MobileConnectionGate } from "./features/mobile/MobileConnectionGate";
import { AndroidUpdateMonitor } from "./features/updates/AndroidUpdateMonitor";
import { Button } from "./components/ui/Button";
import { Brand, LocalSetup } from "./features/local-context/LocalSetup";

const SettingsPage = lazy(() =>
  import("./features/settings/SettingsPage").then(({ SettingsPage }) => ({
    default: SettingsPage,
  })),
);
const PantryInventoryPage = lazy(() =>
  import("./features/pantry").then((module) => ({
    default: module.PantryInventoryPage,
  })),
);
const ShortagesPage = lazy(() =>
  import("./features/pantry").then((module) => ({ default: module.ShortagesPage })),
);
const ShoppingPage = lazy(() =>
  import("./features/pantry").then((module) => ({ default: module.ShoppingPage })),
);
const HomePage = lazy(() =>
  import("./features/home/HomePage").then(({ HomePage }) => ({
    default: HomePage,
  })),
);
const AgendaPage = lazy(() =>
  import("./features/agenda/AgendaPage").then(({ AgendaPage }) => ({
    default: AgendaPage,
  })),
);
const TasksPage = lazy(() =>
  import("./features/tasks").then((module) => ({ default: module.TasksPage })),
);
const FinancePage = lazy(() =>
  import("./features/finance").then((module) => ({ default: module.FinancePage })),
);
const HistoryPage = lazy(() =>
  import("./features/insights").then((module) => ({
    default: module.HistoryPage,
  })),
);
const ReportsPage = lazy(() =>
  import("./features/insights").then((module) => ({
    default: module.ReportsPage,
  })),
);

function App() {
  const application = <ConnectedApp />;
  return isNativeApp() ? <><AndroidUpdateMonitor /><MobileConnectionGate>{application}</MobileConnectionGate></> : application;
}

function ConnectedApp() {
  const { data, isLoading, error } = useLocalContext();
  const [actorReady, setActorReady] = useState(false);

  useEffect(() => {
    const context = data?.context;
    if (!context) return;

    if (getActiveMemberId() !== context.memberId)
      setActiveMemberId(context.memberId);
    setActorReady(true);
  }, [data?.context]);

  if (isLoading)
    return (
      <div className="boot">
        <span className="brand-mark">
          <House size={18} />
        </span>
        <span>OurHome</span>
      </div>
    );

  if (error)
    return (
      <main className="setup-shell">
        <div className="setup-card">
          <Brand />
          <h1>Não foi possível abrir a casa</h1>
          <p className="muted">
            Confira se o aplicativo local está acessível e tente novamente.
          </p>
          <Button onClick={() => location.reload()}>Tentar novamente</Button>
        </div>
      </main>
    );

  if (data?.context && !actorReady)
    return (
      <div className="boot">
        <span className="brand-mark">
          <House size={18} />
        </span>
        <span>OurHome</span>
      </div>
    );

  return (
    <Suspense
      fallback={
        <div className="boot" role="status" aria-live="polite">
          <span className="brand-mark">
            <House size={18} />
          </span>
          <span>Carregando página…</span>
        </div>
      }
    >
      <Routes>
        {data?.setupRequired || !data?.context ? (
          <Route path="*" element={<LocalSetup />} />
        ) : (
          <Route element={<LocalAppLayout context={data.context} />}>
            <Route index element={<HomePage />} />
            <Route path="estoque" element={<PantryInventoryPage />} />
            <Route path="faltas" element={<ShortagesPage />} />
            <Route path="compras" element={<ShoppingPage />} />
            <Route path="tarefas" element={<TasksPage />} />
            <Route path="contas" element={<FinancePage />} />
            <Route path="historico" element={<HistoryPage />} />
            <Route path="relatorios" element={<ReportsPage />} />
            <Route path="agenda" element={<AgendaPage />} />
            <Route path="configuracoes" element={<SettingsPage />} />
            <Route path="*" element={<NotFound />} />
          </Route>
        )}
      </Routes>
    </Suspense>
  );
}

export function LocalAppLayout({
  context,
}: {
  context: HouseholdContext;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [compactMemberOpen, setCompactMemberOpen] = useState(false);
  const [compactMemberPosition, setCompactMemberPosition] = useState<{ top: number; left: number } | null>(null);
  const [memberTooltipPosition, setMemberTooltipPosition] = useState<{ top: number; left: number } | null>(null);
  const queryClient = useQueryClient();
  const { data: members = [] } = useMembers();
  const [activeMemberId, setActiveMember] = useState(
    () => getActiveMemberId() ?? context.memberId,
  );
  const location = useLocation();
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  const firstNavRef = useRef<HTMLAnchorElement>(null);
  const compactMemberTriggerRef = useRef<HTMLButtonElement>(null);
  const compactMemberSelectRef = useRef<HTMLSelectElement>(null);
  const compactMemberPopoverRef = useRef<HTMLDivElement>(null);
  const memberTriggerHovered = useRef(false);
  const memberTriggerFocused = useRef(false);
  const [isMobile, setIsMobile] = useState(() =>
    window.matchMedia("(max-width: 650px)").matches,
  );

  useEffect(() => {
    const media = window.matchMedia("(max-width: 650px)");
    const update = () => setIsMobile(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (!mobileOpen) return;

    const trigger = menuTriggerRef.current;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    requestAnimationFrame(() => firstNavRef.current?.focus());
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      trigger?.focus();
    };
  }, [mobileOpen]);

  useEffect(() => {
    const syncMember = () =>
      setActiveMember(getActiveMemberId() ?? context.memberId);
    window.addEventListener("storage", syncMember);
    return () => window.removeEventListener("storage", syncMember);
  }, [context.memberId]);

  const activeName =
    members.find((member) => member.id === activeMemberId)?.name ??
    context.memberName;
  const householdAbbreviation = context.householdName
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toLocaleUpperCase("pt-BR") || "?";
  const compactDesktop = sidebarCollapsed && !isMobile;

  const showMemberTooltip = (element: HTMLButtonElement) => {
    if (!compactDesktop) return;
    const rect = element.getBoundingClientRect();
    setMemberTooltipPosition({
      top: Math.max(16, Math.min(rect.top + rect.height / 2, window.innerHeight - 16)),
      left: Math.min(rect.right + 8, Math.max(8, window.innerWidth - 240)),
    });
  };
  const hideMemberTooltipIfInactive = () => {
    if (!memberTriggerHovered.current && !memberTriggerFocused.current) setMemberTooltipPosition(null);
  };

  useEffect(() => {
    if (!compactMemberOpen) return;
    compactMemberSelectRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setCompactMemberOpen(false);
        compactMemberTriggerRef.current?.focus();
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (compactMemberTriggerRef.current?.contains(target) || compactMemberPopoverRef.current?.contains(target)) return;
      setCompactMemberOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [compactMemberOpen]);

  useEffect(() => {
    if (isMobile) setCompactMemberOpen(false);
  }, [isMobile]);

  const selectActiveMember = (memberId: string) => {
    setActiveMemberId(memberId);
    setActiveMember(memberId);
    void queryClient.invalidateQueries();
    setCompactMemberOpen(false);
    compactMemberTriggerRef.current?.focus();
  };

  const toggleCompactMemberPicker = () => {
    memberTriggerHovered.current = false;
    memberTriggerFocused.current = false;
    setMemberTooltipPosition(null);
    if (compactMemberOpen) {
      setCompactMemberOpen(false);
      return;
    }
    const rect = compactMemberTriggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const panelWidth = 220;
    const panelHeight = 112;
    setCompactMemberPosition({
      top: Math.max(8, Math.min(rect.top - 8, window.innerHeight - panelHeight - 8)),
      left: Math.max(8, Math.min(rect.right + 8, window.innerWidth - panelWidth - 8)),
    });
    setCompactMemberOpen(true);
  };

  return (
    <div className="app-shell">
      <aside
        className={`sidebar ${mobileOpen ? "sidebar-open" : ""} ${sidebarCollapsed && !isMobile ? "sidebar-collapsed" : ""}`}
        inert={isMobile && !mobileOpen}
      >
        <div className="side-top">
          <Brand />
          {!isMobile && <button
            className="icon-button desktop-sidebar-toggle"
            aria-label={sidebarCollapsed ? "Expandir menu lateral" : "Recolher menu lateral"}
            aria-expanded={!sidebarCollapsed}
            aria-controls="primary-navigation"
            onClick={() => setSidebarCollapsed((collapsed) => !collapsed)}
          >
            {sidebarCollapsed ? <ChevronRight size={17} /> : <ChevronLeft size={17} />}
          </button>}
          <button
            className="icon-button mobile-close"
            aria-label="Fechar menu"
            onClick={() => setMobileOpen(false)}
          >
            <X size={18} />
          </button>
        </div>
        <div
          className="house-switch"
          role="group"
          aria-label={`Casa: ${context.householdName}`}
          title={compactDesktop ? context.householdName : undefined}
        >
          <span className="house-avatar">
            <House size={16} />
            <span className="house-abbreviation" aria-hidden="true">{householdAbbreviation}</span>
          </span>
          <span className="house-name" aria-hidden="true">{context.householdName}</span>
        </div>
        <nav
          id="primary-navigation"
          className="nav-list"
          aria-label="Navegação principal"
        >
          <NavLink
            linkRef={firstNavRef}
            to="/"
            pathname={location.pathname}
            exact
            onClick={() => setMobileOpen(false)}
            icon={<Home size={17} />}
          >
            Visão geral
          </NavLink>
          <NavLink
            to="/estoque"
            pathname={location.pathname}
            onClick={() => setMobileOpen(false)}
            icon={<Package size={17} />}
          >
            Estoque
          </NavLink>
          <NavLink
            to="/faltas"
            pathname={location.pathname}
            onClick={() => setMobileOpen(false)}
            icon={<CircleAlert size={17} />}
          >
            Faltas
          </NavLink>
          <NavLink
            to="/compras"
            pathname={location.pathname}
            onClick={() => setMobileOpen(false)}
            icon={<ShoppingBasket size={17} />}
          >
            Compras
          </NavLink>
          <NavLink
            to="/tarefas"
            pathname={location.pathname}
            onClick={() => setMobileOpen(false)}
            icon={<ClipboardList size={17} />}
          >
            Tarefas
          </NavLink>
          <NavLink
            to="/contas"
            pathname={location.pathname}
            onClick={() => setMobileOpen(false)}
            icon={<Wallet size={17} />}
          >
            Contas
          </NavLink>
          <NavLink
            to="/agenda"
            pathname={location.pathname}
            onClick={() => setMobileOpen(false)}
            icon={<CalendarDays size={17} />}
          >
            Agenda e avisos
          </NavLink>
          <NavLink
            to="/historico"
            pathname={location.pathname}
            onClick={() => setMobileOpen(false)}
            icon={<History size={17} />}
          >
            Histórico
          </NavLink>
          <NavLink
            to="/relatorios"
            pathname={location.pathname}
            onClick={() => setMobileOpen(false)}
            icon={<ChartNoAxesCombined size={17} />}
          >
            Relatórios
          </NavLink>
          <NavLink
            to="/configuracoes"
            pathname={location.pathname}
            exact
            onClick={() => setMobileOpen(false)}
            icon={<Settings2 size={17} />}
          >
            Configurações
          </NavLink>
        </nav>
        <div className="sidebar-bottom">
          {compactDesktop ? <div className="profile-line compact-profile-line">
            <button
              ref={compactMemberTriggerRef}
              type="button"
              className="compact-member-trigger"
              aria-label={`Morador responsável: ${activeName}`}
              aria-haspopup="dialog"
              aria-expanded={compactMemberOpen}
              aria-controls="compact-member-picker"
              onClick={toggleCompactMemberPicker}
              onPointerEnter={(event) => {
                memberTriggerHovered.current = true;
                showMemberTooltip(event.currentTarget);
              }}
              onPointerLeave={() => {
                memberTriggerHovered.current = false;
                hideMemberTooltipIfInactive();
              }}
              onFocus={(event) => {
                memberTriggerFocused.current = true;
                showMemberTooltip(event.currentTarget);
              }}
              onBlur={() => {
                memberTriggerFocused.current = false;
                hideMemberTooltipIfInactive();
              }}
            >
              <span className="avatar">{activeName.slice(0, 1).toLocaleUpperCase("pt-BR")}</span>
            </button>
          </div> : <div className="profile-line">
            <span className="avatar">
              {activeName.slice(0, 1).toLocaleUpperCase("pt-BR")}
            </span>
            <label className="profile-member-picker">
              <span className="sr-only">Morador responsável pelas próximas ações</span>
              <select
                aria-label="Morador responsável pelas próximas ações"
                value={
                  members.some((member) => member.id === activeMemberId)
                    ? activeMemberId
                    : context.memberId
                }
                onChange={(event) => selectActiveMember(event.target.value)}
              >
                {members
                  .filter((member) => !member.archivedAt)
                  .map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.name}
                    </option>
                  ))}
              </select>
            </label>
          </div>}
        </div>
      </aside>
      {compactDesktop && compactMemberOpen && compactMemberPosition && createPortal(
        <div
          ref={compactMemberPopoverRef}
          id="compact-member-picker"
          className="compact-member-popover"
          role="dialog"
          aria-label="Morador responsável"
          style={{ top: compactMemberPosition.top, left: compactMemberPosition.left }}
        >
          <label htmlFor="compact-member-select">Morador responsável</label>
          <select
            ref={compactMemberSelectRef}
            id="compact-member-select"
            aria-label="Morador responsável pelas próximas ações"
            value={
              members.some((member) => member.id === activeMemberId)
                ? activeMemberId
                : context.memberId
            }
            onChange={(event) => selectActiveMember(event.target.value)}
          >
            {members
              .filter((member) => !member.archivedAt)
              .map((member) => (
                <option key={member.id} value={member.id}>
                  {member.name}
                </option>
              ))}
          </select>
        </div>,
        document.body,
      )}
      {compactDesktop && memberTooltipPosition && createPortal(
        <span
          className="sidebar-tooltip"
          aria-hidden="true"
          style={{ top: memberTooltipPosition.top, left: memberTooltipPosition.left }}
        >
          Morador responsável: {activeName}
        </span>,
        document.body,
      )}
      {mobileOpen && (
        <button
          className="scrim"
          onClick={() => setMobileOpen(false)}
          aria-label="Fechar menu"
        />
      )}
      <div className="main-column">
        <header className="mobile-header">
          <button
            ref={menuTriggerRef}
            className="icon-button"
            aria-label="Abrir menu"
            aria-expanded={mobileOpen}
            aria-controls="primary-navigation"
            onClick={() => setMobileOpen(true)}
          >
            <Menu size={20} />
          </button>
          <Brand />
        </header>
        <main className="page">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

function NavLink({
  linkRef,
  to,
  pathname,
  onClick,
  icon,
  exact = false,
  children,
}: {
  linkRef?: React.Ref<HTMLAnchorElement>;
  to: string;
  pathname: string;
  onClick: () => void;
  icon: React.ReactNode;
  exact?: boolean;
  children: React.ReactNode;
}) {
  const active = exact ? pathname === to : pathname.startsWith(to);
  const [tooltipPosition, setTooltipPosition] = useState<{ top: number; left: number } | null>(null);
  const hovered = useRef(false);
  const focused = useRef(false);
  const label = typeof children === "string" ? children : "Navegação";

  const showTooltip = (element: HTMLAnchorElement) => {
    if (!element.closest(".sidebar")?.classList.contains("sidebar-collapsed")) return;
    const rect = element.getBoundingClientRect();
    setTooltipPosition({
      top: Math.max(16, Math.min(rect.top + rect.height / 2, window.innerHeight - 16)),
      left: Math.min(rect.right + 8, Math.max(8, window.innerWidth - 180)),
    });
  };
  const hideTooltipIfInactive = () => {
    if (!hovered.current && !focused.current) setTooltipPosition(null);
  };

  return (
    <>
      <Link
        ref={linkRef}
        aria-current={active ? "page" : undefined}
        onClick={onClick}
        onPointerEnter={(event) => {
          hovered.current = true;
          showTooltip(event.currentTarget);
        }}
        onPointerLeave={() => {
          hovered.current = false;
          hideTooltipIfInactive();
        }}
        onFocus={(event) => {
          focused.current = true;
          showTooltip(event.currentTarget);
        }}
        onBlur={() => {
          focused.current = false;
          hideTooltipIfInactive();
        }}
        className={`nav-item ${active ? "active" : ""}`}
        to={to}
      >
        {icon}
        <span className="nav-label">{children}</span>
      </Link>
      {tooltipPosition && createPortal(
        <span
          aria-hidden="true"
          className="sidebar-tooltip"
          style={{ top: tooltipPosition.top, left: tooltipPosition.left }}
        >
          {label}
        </span>,
        document.body,
      )}
    </>
  );
}

function NotFound() {
  return (
    <div className="content-wrap">
      <div className="page-heading">
        <h1>Página não encontrada</h1>
        <p>O endereço pode não estar disponível.</p>
      </div>
      <Link to="/" className="text-link">
        Voltar à visão geral <ArrowRight size={15} />
      </Link>
    </div>
  );
}

export default App;
