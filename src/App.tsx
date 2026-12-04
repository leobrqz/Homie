import { tr } from "./i18n";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link, Outlet, Route, Routes, useLocation } from "react-router";
import { createPortal } from "react-dom";
import {
  ArrowRight,
  Plus,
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
  MessageCircle,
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
import { useTranslation } from "react-i18next";
import { getAppLanguage, getAppLocale } from "./i18n";
import { LanguageSwitcher } from "./components/LanguageSwitcher";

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
const ActivityPage = lazy(() => import("./features/activity/ActivityPage").then(({ ActivityPage }) => ({ default: ActivityPage })));
const ReportsPage = lazy(() =>
  import("./features/insights").then((module) => ({
    default: module.ReportsPage,
  })),
);
const ChatPage = lazy(() =>
  import("./features/chat/ChatPage").then((module) => ({ default: module.ChatPage })),
);
const RegisterSheet = lazy(() => import("./features/register/RegisterSheet").then((m) => ({ default: m.RegisterSheet })));

function App() {
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const pageKey = ({
    "/": "navigation.overview",
    "/estoque": "navigation.inventory",
    "/faltas": "navigation.shortages",
    "/compras": "navigation.shopping",
    "/tarefas": "navigation.tasks",
    "/contas": "navigation.bills",
    "/agenda": "navigation.agenda",
    "/historico": "navigation.history",
    "/relatorios": "navigation.reports",
    "/assistente": "navigation.chat",
    "/configuracoes": "navigation.settings",
  } as Record<string, string>)[location.pathname];
  useEffect(() => {
    document.documentElement.lang = getAppLanguage();
    document.title = pageKey ? t("page.title", { page: t(pageKey) }) : "Homie";
  }, [i18n.language, pageKey, t]);
  const application = <ConnectedApp />;
  return <>
    {isNativeApp() ? <><AndroidUpdateMonitor /><MobileConnectionGate>{application}</MobileConnectionGate></> : application}
  </>;
}

export function ConnectedApp() {
  const { t } = useTranslation();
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
        <div className="boot-message" role="status">
          <span className="brand-mark">
            <House size={18} />
          </span>
          <span>{tr("common.ourhome", "common")}</span>
        </div>
        <LanguageSwitcher />
      </div>
    );

  if (error)
    return (
      <main className="setup-shell">
        <div className="setup-card">
          <Brand />
          <h1>{t("error.openHouse")}</h1>
          <p className="muted">
            {t("error.localAppUnavailable")}
          </p>
          <Button onClick={() => location.reload()}>{t("action.retry")}</Button>
          <LanguageSwitcher />
        </div>
      </main>
    );

  if (data?.context && !actorReady)
    return (
      <div className="boot">
        <div className="boot-message" role="status">
          <span className="brand-mark">
            <House size={18} />
          </span>
          <span>{tr("common.ourhome.402233", "common")}</span>
        </div>
        <LanguageSwitcher />
      </div>
    );

  return (
    <Suspense
      fallback={
        <div className="boot">
          <div className="boot-message" role="status" aria-live="polite">
            <span className="brand-mark">
              <House size={18} />
            </span>
            <span>{t("loadingPage")}</span>
          </div>
          <LanguageSwitcher />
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
            <Route path="historico" element={<ActivityPage />} />
            <Route path="historico/avancado" element={<HistoryPage />} />
            <Route path="relatorios" element={<ReportsPage />} />
            <Route path="assistente" element={<ChatPage />} />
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
  const { t } = useTranslation();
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
  const [registerOpen, setRegisterOpen] = useState(false);
  useEffect(() => {
    if (new URLSearchParams(location.search).get("registrar") !== "1") return;
    setRegisterOpen(true);
    const params = new URLSearchParams(location.search);
    params.delete("registrar");
    const next = `${location.pathname}${params.size ? `?${params}` : ""}${location.hash}`;
    window.history.replaceState(window.history.state, "", next);
  }, [location.pathname, location.search, location.hash]);
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  const mobileFooterMenuRef = useRef<HTMLButtonElement>(null);
  const menuReturnFocusRef = useRef<"header" | "footer">("header");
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

    const returnFocus = menuReturnFocusRef.current === "footer" ? mobileFooterMenuRef.current : menuTriggerRef.current;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    requestAnimationFrame(() => firstNavRef.current?.focus());
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      returnFocus?.focus();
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
    .toLocaleUpperCase(getAppLocale()) || "?";
  const compactDesktop = sidebarCollapsed && !isMobile;
  const toggleSidebar = () => {
    setSidebarCollapsed((collapsed) => !collapsed);
  };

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
            aria-label={sidebarCollapsed ? t("action.expandSidebar") : t("action.collapseSidebar")}
            aria-expanded={!sidebarCollapsed}
            aria-controls="primary-navigation"
            onClick={toggleSidebar}
          >
            {sidebarCollapsed ? <ChevronRight size={17} /> : <ChevronLeft size={17} />}
          </button>}
          <button
            className="icon-button mobile-close"
            aria-label={t("action.closeMenu")}
            onClick={() => setMobileOpen(false)}
          >
            <X size={18} />
          </button>
        </div>
        <div
          className="house-switch"
          role="group"
          aria-label={t("house.named", { name: context.householdName })}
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
          aria-label={t("navigation.label")}
        >
          <NavLink
            linkRef={firstNavRef}
            to="/"
            pathname={location.pathname}
            exact
            onClick={() => setMobileOpen(false)}
            icon={<Home size={17} />}
          >
            {t("navigation.overview")}
          </NavLink>
          <NavLink
            to="/assistente"
            pathname={location.pathname}
            onClick={() => setMobileOpen(false)}
            icon={<MessageCircle size={17} />}
          >
            {t("navigation.chat")}
          </NavLink>
          <NavLink
            to="/estoque"
            pathname={location.pathname}
            onClick={() => setMobileOpen(false)}
            icon={<Package size={17} />}
          >
            {t("navigation.inventory")}
          </NavLink>
          <NavLink
            to="/faltas"
            pathname={location.pathname}
            onClick={() => setMobileOpen(false)}
            icon={<CircleAlert size={17} />}
          >
            {t("navigation.shortages")}
          </NavLink>
          <NavLink
            to="/compras"
            pathname={location.pathname}
            onClick={() => setMobileOpen(false)}
            icon={<ShoppingBasket size={17} />}
          >
            {t("navigation.shopping")}
          </NavLink>
          <NavLink
            to="/tarefas"
            pathname={location.pathname}
            onClick={() => setMobileOpen(false)}
            icon={<ClipboardList size={17} />}
          >
            {t("navigation.tasks")}
          </NavLink>
          <NavLink
            to="/contas"
            pathname={location.pathname}
            onClick={() => setMobileOpen(false)}
            icon={<Wallet size={17} />}
          >
            {t("navigation.bills")}
          </NavLink>
          <NavLink
            to="/agenda"
            pathname={location.pathname}
            onClick={() => setMobileOpen(false)}
            icon={<CalendarDays size={17} />}
          >
            {t("navigation.agenda")}
          </NavLink>
          <NavLink
            to="/historico"
            pathname={location.pathname}
            onClick={() => setMobileOpen(false)}
            icon={<History size={17} />}
          >
            {t("navigation.history")}
          </NavLink>
          <NavLink
            to="/relatorios"
            pathname={location.pathname}
            onClick={() => setMobileOpen(false)}
            icon={<ChartNoAxesCombined size={17} />}
          >
            {t("navigation.reports")}
          </NavLink>
          <NavLink
            to="/configuracoes"
            pathname={location.pathname}
            exact
            onClick={() => setMobileOpen(false)}
            icon={<Settings2 size={17} />}
          >
            {t("navigation.settings")}
          </NavLink>
        </nav>
        {!isMobile && <button className="sidebar-register" onClick={() => setRegisterOpen(true)}><Plus size={18} />{t("register.title")}</button>}
        <div className="sidebar-bottom">
          {compactDesktop ? <div className="profile-line compact-profile-line">
            <button
              ref={compactMemberTriggerRef}
              type="button"
              className="compact-member-trigger"
              aria-label={t("member.namedResponsible", { name: activeName })}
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
              <span className="avatar">{activeName.slice(0, 1).toLocaleUpperCase(getAppLocale())}</span>
            </button>
          </div> : <div className="profile-line">
            <span className="avatar">
              {activeName.slice(0, 1).toLocaleUpperCase(getAppLocale())}
            </span>
            <label className="profile-member-picker">
              <span className="sr-only">{t("member.nextActions")}</span>
              <select
                aria-label={t("member.nextActions")}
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
          aria-label={t("member.responsible")}
          style={{ top: compactMemberPosition.top, left: compactMemberPosition.left }}
        >
          <label htmlFor="compact-member-select">{t("member.responsible")}</label>
          <select
            ref={compactMemberSelectRef}
            id="compact-member-select"
            aria-label={t("member.nextActions")}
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
          {t("member.namedResponsible", { name: activeName })}
        </span>,
        document.body,
      )}
      {mobileOpen && (
        <button
          className="scrim"
          onClick={() => setMobileOpen(false)}
          aria-label={t("action.closeMenu")}
        />
      )}
      <div className={`main-column${location.pathname === "/assistente" ? " main-column-chat" : ""}`}>
        <header className="mobile-header">
          <Brand />
        </header>
        <main className={`page${location.pathname === "/assistente" ? " page-chat" : ""}`}>
          <Outlet context={{ activeMemberId }} />
        </main>
      </div>
      <nav className="mobile-bottom-nav" aria-label={t("navigation.label")}>
        <Link to="/" aria-current={location.pathname === "/" ? "page" : undefined}><Home size={20}/><span>{t("navigation.homeShort")}</span></Link>
        <button className="mobile-register" onClick={() => setRegisterOpen(true)}><span><Plus size={20}/></span>{t("register.title")}</button>
        <button ref={mobileFooterMenuRef} onClick={() => { menuReturnFocusRef.current = "footer"; setMobileOpen(true); }} aria-expanded={mobileOpen}><Menu size={20}/><span>{t("navigation.menuShort")}</span></button>
      </nav>
      {registerOpen && <Suspense fallback={null}><RegisterSheet members={members.filter((m) => !m.archivedAt)} activeMemberId={activeMemberId} onClose={() => setRegisterOpen(false)} /></Suspense>}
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
  const { t } = useTranslation();
  return (
    <div className="content-wrap">
      <div className="page-heading">
        <h1>{t("page.notFound")}</h1>
        <p>{t("page.notFoundDescription")}</p>
      </div>
      <Link to="/" className="text-link">
        {t("page.backOverview")} <ArrowRight size={15} />
      </Link>
    </div>
  );
}

export default App;
