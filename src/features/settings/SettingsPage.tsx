import { useTranslation } from "react-i18next";
import i18n, { getAppLocale, tr } from "../../i18n";
import { LanguageSwitcher } from "../../components/LanguageSwitcher";
import { useState } from "react";
import type { ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Archive, Check, Download, FileText, Globe2, House, Plus, Smartphone, Tag, Users } from "lucide-react";
import type {
  CatalogEntryView,
  CatalogKind,
  LocalContextResponse,
  MemberView,
} from "../../../shared/core";
import { api, isNativeApp } from "../../lib/api";
import { useCatalog, useLocalContext, useMembers } from "../local-context/hooks";
import { Button } from "../../components/ui/Button";
import { Field, Input, Select } from "../../components/ui/Field";
import { FieldsSettingsPanel } from "../fields/FieldsSettingsPanel";
import { MobileSharingPanel } from "../mobile/MobileSharingPanel";
import { AndroidUpdateCard } from "../updates/AndroidUpdateCard";
import { WindowsUpdateCard } from "../updates/WindowsUpdateCard";
import { getWindowsUpdateBridge } from "../updates/windows-update-contract";

const CATALOG_LABELS: Record<CatalogKind, string> = {
  category: "catalog.categories",
  tag: "catalog.tags",
  unit: "catalog.units",
  location: "catalog.locations",
  store: "catalog.stores",
  payment_method: "catalog.paymentMethods",
  payment_instrument: "catalog.instruments",
};
const KINDS = Object.keys(CATALOG_LABELS) as CatalogKind[];
const SUGGESTIONS: Partial<Record<CatalogKind, { id: string; key: string }[]>> = {
  category: [{ id: "food", key: "suggestion.food" }, { id: "hygiene", key: "suggestion.hygiene" }, { id: "cleaning", key: "suggestion.cleaning" }],
  unit: [{ id: "unit", key: "suggestion.unit" }, { id: "kilogram", key: "suggestion.kilogram" }, { id: "gram", key: "suggestion.gram" }, { id: "liter", key: "suggestion.liter" }, { id: "milliliter", key: "suggestion.milliliter" }, { id: "box", key: "suggestion.box" }],
  payment_method: [{ id: "credit", key: "suggestion.credit" }, { id: "debit", key: "suggestion.debit" }, { id: "cash", key: "suggestion.cash" }],
};
const TIMEZONE_OPTIONS = [
  { id: "America/Sao_Paulo", key: "timezone.saoPaulo" },
  { id: "America/Manaus", key: "timezone.manaus" },
  { id: "America/Rio_Branco", key: "timezone.rioBranco" },
  { id: "America/Noronha", key: "timezone.noronha" },
  { id: "America/Bahia", key: "timezone.bahia" },
  { id: "America/Fortaleza", key: "timezone.fortaleza" },
  { id: "America/Recife", key: "timezone.recife" },
  { id: "America/Belem", key: "timezone.belem" },
  { id: "America/Porto_Velho", key: "timezone.portoVelho" },
  { id: "America/Boa_Vista", key: "timezone.boaVista" },
  { id: "America/Cuiaba", key: "timezone.cuiaba" },
  { id: "America/Campo_Grande", key: "timezone.campoGrande" },
] as const;

export function SettingsPage() {
  useTranslation();
  const [section, setSection] = useState<"general" | "household" | "members" | "fields" | "mobile" | "updates" | "windows-updates" | CatalogKind>("general");
  const hasWindowsUpdater = !isNativeApp() && getWindowsUpdateBridge() !== null;

  return (
    <div className="content-wrap">
      <div className="page-heading">
        <h1>{tr("settings.settings", "settings")}</h1>
        <p>{tr("settings.organize.who.participates.in.the.household.and.the.profiles.used.in.th", "settings")}</p>
      </div>
      <div className="settings-layout">
        <nav className="settings-nav" aria-label={tr("settings.settings.sections", "settings")}>
          <div className="settings-nav-group"><div className="settings-nav-label">{tr("settings.preferences", "settings")}</div>
            <SettingsNavButton selected={section === "general"} onClick={() => setSection("general")} icon={<Globe2 />}>{tr("settings.general", "settings")}</SettingsNavButton>
          </div>
          <div className="settings-nav-group"><div className="settings-nav-label">{tr("settings.household.group", "settings")}</div>
            <SettingsNavButton selected={section === "household"} onClick={() => setSection("household")} icon={<House />}>{tr("settings.household", "settings")}</SettingsNavButton>
            <SettingsNavButton selected={section === "members"} onClick={() => setSection("members")} icon={<Users />}>{tr("settings.residents", "settings")}</SettingsNavButton>
          </div>
          <div className="settings-nav-group"><div className="settings-nav-label">{tr("settings.registrations", "settings")}</div>
            {KINDS.map((kind) => <SettingsNavButton key={kind} selected={section === kind} onClick={() => setSection(kind)} icon={<Tag />}>{tr(CATALOG_LABELS[kind], "settings")}</SettingsNavButton>)}
            <SettingsNavButton selected={section === "fields"} onClick={() => setSection("fields")} icon={<FileText />}>{tr("settings.additional.fields", "settings")}</SettingsNavButton>
          </div>
          <div className="settings-nav-group"><div className="settings-nav-label">{tr("settings.access.group", "settings")}</div>
            {isNativeApp() && <SettingsNavButton selected={section === "updates"} onClick={() => setSection("updates")} icon={<Download />}>{tr("settings.updates", "settings")}</SettingsNavButton>}
            {hasWindowsUpdater && <SettingsNavButton selected={section === "windows-updates"} onClick={() => setSection("windows-updates")} icon={<Download />}>{tr("settings.updates.cfeb11", "settings")}</SettingsNavButton>}
            {!isNativeApp() && <SettingsNavButton selected={section === "mobile"} onClick={() => setSection("mobile")} icon={<Smartphone />}>{tr("settings.mobile.access", "settings")}</SettingsNavButton>}
          </div>
        </nav>
        <section className="settings-content">
          {section === "general" ? <div className="settings-preferences"><div className="section-heading"><div><h2>{tr("settings.general", "settings")}</h2><p>{tr("settings.language.preference", "settings")}</p></div></div><LanguageSwitcher expanded /></div> : section === "household" ? <HouseholdPanel /> : section === "members" ? <MembersPanel /> : section === "fields" ? <FieldsSettingsPanel /> : section === "mobile" ? <MobileSharingPanel /> : section === "updates" ? <AndroidUpdateCard /> : section === "windows-updates" ? <WindowsUpdateCard /> : <CatalogPanel kind={section} />}
        </section>
      </div>
    </div>
  );
}

function SettingsNavButton({ selected, onClick, icon, children }: { selected: boolean; onClick: () => void; icon: ReactNode; children: ReactNode }) {
  return <button type="button" className={selected ? "selected" : ""} aria-current={selected ? "page" : undefined} onClick={onClick}>{icon}<span>{children}</span></button>;
}

function HouseholdPanel() {
  useTranslation();
  const { data } = useLocalContext();
  const queryClient = useQueryClient();
  const [name, setName] = useState(data?.context?.householdName ?? "");
  const [timezone, setTimezone] = useState<string | null>(null);
  const configuredTimezone = data?.context?.timezone ?? "America/Sao_Paulo";
  const selectedTimezone = timezone ?? configuredTimezone;
  const timezoneOptions = TIMEZONE_OPTIONS.some((option) => option.id === selectedTimezone)
    ? TIMEZONE_OPTIONS
    : [...TIMEZONE_OPTIONS, { id: selectedTimezone, key: "timezone.current" }];
  const [saved, setSaved] = useState(false);
  const save = useMutation({
    mutationFn: () => api<LocalContextResponse>("/api/household", { method: "PATCH", body: { name, timezone: selectedTimezone } }),
    onSuccess: async () => {
      setSaved(true);
      await queryClient.invalidateQueries({ queryKey: ["local-context"] });
    },
  });

  return (
    <>
      <div className="section-heading"><div><h2>{tr("settings.household.9ea949", "settings")}</h2><p>{tr("settings.the.time.zone.determines.how.dates.and.times.are.displayed.for.all.res", "settings")}</p></div></div>
      <form className="household-form" onSubmit={(event) => { event.preventDefault(); setSaved(false); save.mutate(); }}>
        <Field label={tr("household.nameLabel", "settings")}><Input value={name} onChange={(event) => setName(event.target.value)} required /></Field>
        <Field label={tr("household.timezoneLabel", "settings")} hint={tr("household.timezoneHint", "settings")}>
          <Select value={selectedTimezone} onChange={(event) => setTimezone(event.target.value)} required>
            {timezoneOptions.map((option) => <option key={option.id} value={option.id}>{tr(option.key, "settings", { timezone: selectedTimezone })}</option>)}
          </Select>
        </Field>
        {save.error && <p className="form-error" role="alert">{(save.error as Error).message}</p>}
        {saved && <p className="success-note"><Check size={15} />{tr("settings.household.preferences.updated", "settings")}</p>}
        <Button type="submit" busy={save.isPending}>{tr("settings.save.changes", "settings")}</Button>
      </form>
    </>
  );
}

function MembersPanel() {
  useTranslation();
  const queryClient = useQueryClient();
  const { data: members = [], isLoading, error } = useMembers();
  const { data: context } = useLocalContext();
  const [name, setName] = useState("");
  const create = useMutation({
    mutationFn: () => api<MemberView>("/api/members", { body: { name } }),
    onSuccess: () => { setName(""); void queryClient.invalidateQueries({ queryKey: ["members"] }); },
  });
  const update = useMutation({
    mutationFn: ({ id, body }: { id: string; body: object }) => api(`/api/members/${id}`, { method: "PATCH", body }),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ["members"] }); void queryClient.invalidateQueries({ queryKey: ["local-context"] }); },
  });

  return (
    <>
      <div className="section-heading"><div><h2>{tr("settings.residents.e75bc8", "settings")}</h2><p>{tr("settings.register.the.people.in.the.household.and.choose.who.will.be.responsibl", "settings")}</p></div></div>
      <form className="inline-create" onSubmit={(event) => { event.preventDefault(); create.mutate(); }}>
        <Field label={tr("resident.nameLabel", "settings")}><Input value={name} onChange={(event) => setName(event.target.value)} placeholder={tr("settings.name", "settings")} required /></Field>
        <Button type="submit" busy={create.isPending}><Plus size={16} />{tr("settings.add", "settings")}</Button>
      </form>
      {create.error && <p role="alert" className="form-error">{(create.error as Error).message}</p>}
      {update.error && <p role="alert" className="form-error">{tr("settings.unable.to.update.the.resident", "settings")} {(update.error as Error).message}</p>}
      {error && <p className="form-error">{tr("settings.unable.to.load.residents.refresh.the.page.to.try.again", "settings")}</p>}
      {isLoading ? <p className="muted">{tr("settings.loading.residents", "settings")}</p> : <div className="data-list">{members.map((member) => <MemberRow key={member.id} member={member} isActive={member.id === context?.context?.memberId} onArchive={() => update.mutate({ id: member.id, body: { archived: !member.archivedAt } })} onRename={(next) => update.mutate({ id: member.id, body: { name: next } })} />)}</div>}
    </>
  );
}

function MemberRow({ member, isActive, onArchive, onRename }: { member: MemberView; isActive: boolean; onArchive: () => void; onRename: (name: string) => void }) {
  useTranslation();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(member.name);
  return (
    <div className={`data-row ${member.archivedAt ? "is-archived" : ""}`}>
      <span className="row-avatar">{member.name.slice(0, 1).toLocaleUpperCase(getAppLocale())}</span>
      <div className="row-main">
        {editing ? <form className="rename-form" onSubmit={(event) => { event.preventDefault(); onRename(value); setEditing(false); }}><Input autoFocus value={value} onChange={(event) => setValue(event.target.value)} required /><Button variant="secondary" type="submit">{tr("settings.save", "settings")}</Button><Button variant="quiet" type="button" onClick={() => setEditing(false)}>{tr("settings.cancel", "settings")}</Button></form> : <><strong>{member.name}</strong><span className="row-caption">{member.archivedAt ? tr("member.archived", "settings") : isActive ? tr("member.current", "settings") : tr("member.homehold", "settings")}</span></>}
      </div>
      <div className="row-actions">
        <button className="text-action" onClick={() => { setValue(member.name); setEditing(true); }}>{tr("settings.rename", "settings")}</button>
        <button className="icon-button" title={isActive && !member.archivedAt ? tr("member.chooseAnother", "settings") : member.archivedAt ? tr("member.restore", "settings") : tr("member.archive", "settings")} aria-label={isActive && !member.archivedAt ? tr("member.chooseAnother", "settings") : member.archivedAt ? tr("member.restore", "settings") : tr("member.archive", "settings")} disabled={isActive && !member.archivedAt} onClick={onArchive}><Archive size={16} /></button>
      </div>
    </div>
  );
}

function CatalogPanel({ kind }: { kind: CatalogKind }) {
  useTranslation();
  const queryClient = useQueryClient();
  const { data: entries = [], isLoading, error } = useCatalog();
  const { data: members = [] } = useMembers();
  const active = entries.filter((entry) => entry.kind === kind && !entry.archivedAt);
  const archived = entries.filter((entry) => entry.kind === kind && !!entry.archivedAt);
  const suggestions = SUGGESTIONS[kind] ?? [];
  const visibleSuggestions = suggestions.filter((suggestion) => {
    const names = ["pt-BR", "en"].map((language) =>
      normalizeCatalogName(i18n.t(suggestion.key, { ns: "settings", lng: language })),
    );
    return !entries.some(
      (entry) =>
        entry.kind === kind && names.includes(normalizeCatalogName(entry.name)),
    );
  });
  const [name, setName] = useState("");
  const [selectedSuggestions, setSelectedSuggestions] = useState<string[]>([]);
  const [addingSuggestions, setAddingSuggestions] = useState(false);
  const [paymentMode, setPaymentMode] = useState<"direct" | "invoice">("direct");
  const [holderMemberId, setHolderMemberId] = useState("");
  const [last4, setLast4] = useState("");
  const create = useMutation({
    mutationFn: (body: object) => api<CatalogEntryView>("/api/catalog", { body }),
    onSuccess: () => { setName(""); setLast4(""); void queryClient.invalidateQueries({ queryKey: ["catalog"] }); },
  });
  const update = useMutation({
    mutationFn: ({ id, body }: { id: string; body: object }) => api(`/api/catalog/${id}`, { method: "PATCH", body }),
    onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ["catalog"] }); },
  });
  function createEntry(entryName: string, chosenPaymentMode?: "direct" | "invoice") {
    create.mutate({ kind, name: entryName, ...(kind === "payment_method" ? { paymentMode: chosenPaymentMode ?? paymentMode } : {}), ...(kind === "payment_instrument" ? { holderMemberId: holderMemberId || null, last4: last4 || null } : {}) });
  }
  async function addSuggestedEntries() {
    setAddingSuggestions(true);
    for (const selected of selectedSuggestions) {
      const suggestion = visibleSuggestions.find((item) => item.id === selected);
      if (!suggestion) {
        setSelectedSuggestions((current) => current.filter((value) => value !== selected));
        continue;
      }
      try {
        await create.mutateAsync({
          kind,
          name: i18n.t(suggestion.key, { ns: "settings" }),
          ...(kind === "payment_method"
            ? { paymentMode: selected === "credit" ? "invoice" : "direct" }
            : {}),
        });
        setSelectedSuggestions((current) => current.filter((value) => value !== selected));
      } catch {
        break;
      }
    }
    setAddingSuggestions(false);
  }

  return (
    <>
      <div className="section-heading"><div><h2>{tr(CATALOG_LABELS[kind], "settings")}</h2><p>{kind === "payment_method" ? tr("catalog.paymentMethodHelp", "settings") : kind === "payment_instrument" ? tr("catalog.instrumentHelp", "settings") : tr("catalog.generalHelp", "settings")}</p></div></div>
      <form className="catalog-create" onSubmit={(event) => { event.preventDefault(); createEntry(name.trim()); }}>
        <div className="catalog-form-grid">
          <Field label={kind === "payment_instrument" ? tr("field.nickname", "settings") : tr("field.name", "settings")}><Input value={name} onChange={(event) => setName(event.target.value)} placeholder={kind === "payment_instrument" ? tr("catalog.instrumentPlaceholder", "settings") : tr("catalog.newOptionPlaceholder", "settings", { kind: tr(CATALOG_LABELS[kind], "settings").toLocaleLowerCase(getAppLocale()) })} required /></Field>
          {kind === "payment_method" && <Field label={tr("payment.method.typeLabel", "settings")}><Select value={paymentMode} onChange={(event) => setPaymentMode(event.target.value as "direct" | "invoice")}><option value="direct">{tr("settings.direct", "settings")}</option><option value="invoice">{tr("settings.by.invoice", "settings")}</option></Select></Field>}
          {kind === "payment_instrument" && <><Field label={tr("instrument.holderLabel", "settings")}><Select value={holderMemberId} onChange={(event) => setHolderMemberId(event.target.value)}><option value="">{tr("settings.no.cardholder", "settings")}</option>{members.filter((member) => !member.archivedAt).map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}</Select></Field><Field label={tr("instrument.lastDigitsLabel", "settings")}><Input inputMode="numeric" maxLength={4} pattern="[0-9]{4}" value={last4} onChange={(event) => setLast4(event.target.value.replace(/\D/g, "").slice(0, 4))} placeholder={tr("settings.optional", "settings")} /></Field></>}
        </div>
        <Button type="submit" busy={create.isPending || addingSuggestions}><Plus size={16} />{tr("settings.add.option", "settings")}</Button>
      </form>
      {visibleSuggestions.length > 0 && !isLoading && !error && <div className="suggestion-area"><strong>{tr("settings.optional.suggestions", "settings")}</strong><p>{tr("settings.select.the.options.that.make.sense.for.your.home", "settings")}</p><div className="suggestion-list">{visibleSuggestions.map((suggestion) => <label key={suggestion.id} className="suggestion"><input type="checkbox" checked={selectedSuggestions.includes(suggestion.id)} disabled={addingSuggestions || create.isPending} onChange={(event) => setSelectedSuggestions((current) => event.target.checked ? [...current, suggestion.id] : current.filter((value) => value !== suggestion.id))} />{tr(suggestion.key, "settings")}</label>)}<Button variant="secondary" disabled={!selectedSuggestions.length || create.isPending} busy={addingSuggestions} onClick={() => void addSuggestedEntries()}>{tr("settings.add.selected.items", "settings")}</Button></div></div>}
      {create.error && <p className="form-error" role="alert">{(create.error as Error).message}</p>}
      {update.error && <p className="form-error" role="alert">{tr("settings.unable.to.update.this.option", "settings")} {(update.error as Error).message}</p>}
      {error && <p className="form-error">{tr("settings.unable.to.load.this.record", "settings")}</p>}
      {isLoading ? <p className="muted">{tr("settings.loading.options", "settings")}</p> : <>
        <div className="data-list">
          {active.map((entry) => <CatalogRow key={entry.id} entry={entry} members={members} saving={update.isPending} onArchive={() => update.mutate({ id: entry.id, body: { archived: true } })} onSave={async (body) => { await update.mutateAsync({ id: entry.id, body }); }} />)}
          {active.length === 0 && <p className="empty-line">{tr("settings.no.options.registered.yet", "settings")}</p>}
        </div>
        {archived.length > 0 && <details className="archived-section"><summary>{tr("settings.archived", "settings")}{archived.length}{tr("settings.message", "settings")}</summary><div className="data-list">{archived.map((entry) => <CatalogRow key={entry.id} entry={entry} members={members} saving={update.isPending} onArchive={() => update.mutate({ id: entry.id, body: { archived: false } })} onSave={async (body) => { await update.mutateAsync({ id: entry.id, body }); }} />)}</div></details>}
      </>}
    </>
  );
}

function normalizeCatalogName(name: string) {
  return name.trim().normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("pt-BR");
}

function CatalogRow({ entry, members, saving, onArchive, onSave }: { entry: CatalogEntryView; members: MemberView[]; saving: boolean; onArchive: () => void; onSave: (body: object) => Promise<void> }) {
  useTranslation();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(entry.name);
  const [paymentMode, setPaymentMode] = useState<"direct" | "invoice">(entry.paymentMode ?? "direct");
  const [holderMemberId, setHolderMemberId] = useState(entry.holderMemberId ?? "");
  const [last4, setLast4] = useState(entry.last4 ?? "");
  const holder = members.find((member) => member.id === entry.holderMemberId)?.name;
  function beginEditing() { setValue(entry.name); setPaymentMode(entry.paymentMode ?? "direct"); setHolderMemberId(entry.holderMemberId ?? ""); setLast4(entry.last4 ?? ""); setEditing(true); }
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      await onSave({ name: value, ...(entry.kind === "payment_method" ? { paymentMode } : {}), ...(entry.kind === "payment_instrument" ? { holderMemberId: holderMemberId || null, last4: last4 || null } : {}) });
      setEditing(false);
    } catch {
      // The editor stays open so the resident can correct or retry the draft.
    }
  }
  return (
    <div className={`data-row ${entry.archivedAt ? "is-archived" : ""}`}>
      <div className="row-main">
        {editing ? <form className="rename-form" onSubmit={(event) => void save(event)}>
          <Input aria-label={tr("settings.option.name", "settings")} autoFocus value={value} onChange={(event) => setValue(event.target.value)} required disabled={saving} />
          {entry.kind === "payment_method" && <Select aria-label={tr("settings.payment.type", "settings")} value={paymentMode} onChange={(event) => setPaymentMode(event.target.value as "direct" | "invoice")} disabled={saving}><option value="direct">{tr("settings.direct.ed31c7", "settings")}</option><option value="invoice">{tr("settings.by.invoice.b04526", "settings")}</option></Select>}
          {entry.kind === "payment_instrument" && <><Select aria-label={tr("settings.instrument.holder", "settings")} value={holderMemberId} onChange={(event) => setHolderMemberId(event.target.value)} disabled={saving}><option value="">{tr("settings.no.cardholder.5cf83b", "settings")}</option>{members.filter((member) => !member.archivedAt).map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}</Select><Input aria-label={tr("settings.card.ending.in", "settings")} inputMode="numeric" maxLength={4} pattern="[0-9]{4}" value={last4} onChange={(event) => setLast4(event.target.value.replace(/\D/g, "").slice(0, 4))} placeholder={tr("settings.optional.ending", "settings")} disabled={saving} /></>}
          <Button variant="secondary" type="submit" busy={saving}>{tr("settings.save.93bf2d", "settings")}</Button><Button variant="quiet" type="button" disabled={saving} onClick={() => setEditing(false)}>{tr("settings.cancel.c111e0", "settings")}</Button>
        </form> : <><strong>{entry.name}</strong><span className="row-caption">{entry.kind === "payment_method" ? entry.paymentMode === "invoice" ? tr("catalog.paymentInvoice", "settings") : tr("catalog.paymentDirect", "settings") : entry.kind === "payment_instrument" ? [holder, entry.last4 ? tr("catalog.instrumentLast4", "settings", { last4: entry.last4 }) : null].filter(Boolean).join(" · ") || tr("catalog.noHolderOrLast4", "settings") : entry.archivedAt ? tr("member.archived", "settings") : ""}</span></>}
      </div>
      <div className="row-actions"><button className="text-action" disabled={saving} onClick={beginEditing}>{tr("settings.edit", "settings")}</button><button className="icon-button" disabled={saving} title={entry.archivedAt ? tr("catalog.restore", "settings") : tr("catalog.archive", "settings")} aria-label={tr(entry.archivedAt ? "catalog.restoreNamed" : "catalog.archiveNamed", "settings", { name: entry.name })} onClick={onArchive}><Archive size={16} /></button></div>
    </div>
  );
}
