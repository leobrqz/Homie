import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Archive, Check, Download, House, Plus, Smartphone, Tag, Users } from "lucide-react";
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
  category: "Categorias",
  tag: "Etiquetas",
  unit: "Unidades",
  location: "Locais de estoque",
  store: "Lojas",
  payment_method: "Meios de pagamento",
  payment_instrument: "Instrumentos",
};
const KINDS = Object.keys(CATALOG_LABELS) as CatalogKind[];
const SUGGESTIONS: Partial<Record<CatalogKind, string[]>> = {
  category: ["Alimentação", "Higiene", "Limpeza"],
  unit: ["unidade", "kg", "g", "litro", "ml", "caixa"],
  payment_method: ["Pix", "Crédito", "Débito", "Dinheiro"],
};
const TIMEZONE_OPTIONS = [
  { id: "America/Sao_Paulo", label: "Brasília e São Paulo" },
  { id: "America/Manaus", label: "Manaus" },
  { id: "America/Rio_Branco", label: "Rio Branco" },
  { id: "America/Noronha", label: "Fernando de Noronha" },
  { id: "America/Bahia", label: "Salvador e Bahia" },
  { id: "America/Fortaleza", label: "Fortaleza" },
  { id: "America/Recife", label: "Recife" },
  { id: "America/Belem", label: "Belém" },
  { id: "America/Porto_Velho", label: "Porto Velho" },
  { id: "America/Boa_Vista", label: "Boa Vista" },
  { id: "America/Cuiaba", label: "Cuiabá" },
  { id: "America/Campo_Grande", label: "Campo Grande" },
] as const;

export function SettingsPage() {
  const [section, setSection] = useState<"household" | "members" | "fields" | "mobile" | "updates" | "windows-updates" | CatalogKind>("household");
  const hasWindowsUpdater = !isNativeApp() && getWindowsUpdateBridge() !== null;

  return (
    <div className="content-wrap">
      <div className="page-heading">
        <h1>Configurações</h1>
        <p>Organize quem participa da casa e os cadastros usados nos registros.</p>
      </div>
      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Seções de configurações">
          <button className={section === "household" ? "selected" : ""} onClick={() => setSection("household")}><House size={16} />Casa</button>
          <button className={section === "members" ? "selected" : ""} onClick={() => setSection("members")}><Users size={16} />Moradores</button>
          <div className="settings-nav-label"><Tag size={14} />Cadastros</div>
          {KINDS.map((kind) => <button key={kind} className={section === kind ? "selected" : ""} onClick={() => setSection(kind)}>{CATALOG_LABELS[kind]}</button>)}
          <button className={section === "fields" ? "selected" : ""} onClick={() => setSection("fields")}>Campos adicionais</button>
          {isNativeApp() && <button className={section === "updates" ? "selected" : ""} onClick={() => setSection("updates")}><Download size={16} />Atualizações</button>}
          {hasWindowsUpdater && <button className={section === "windows-updates" ? "selected" : ""} onClick={() => setSection("windows-updates")}><Download size={16} />Atualizações</button>}
          {!isNativeApp() && <button className={section === "mobile" ? "selected" : ""} onClick={() => setSection("mobile")}><Smartphone size={16} />Acesso pelo celular</button>}
        </nav>
        <section className="settings-content">
          {section === "household" ? <HouseholdPanel /> : section === "members" ? <MembersPanel /> : section === "fields" ? <FieldsSettingsPanel /> : section === "mobile" ? <MobileSharingPanel /> : section === "updates" ? <AndroidUpdateCard /> : section === "windows-updates" ? <WindowsUpdateCard /> : <CatalogPanel kind={section} />}
        </section>
      </div>
    </div>
  );
}

function HouseholdPanel() {
  const { data } = useLocalContext();
  const queryClient = useQueryClient();
  const [name, setName] = useState(data?.context?.householdName ?? "");
  const [timezone, setTimezone] = useState<string | null>(null);
  const configuredTimezone = data?.context?.timezone ?? "America/Sao_Paulo";
  const selectedTimezone = timezone ?? configuredTimezone;
  const timezoneOptions = TIMEZONE_OPTIONS.some((option) => option.id === selectedTimezone)
    ? TIMEZONE_OPTIONS
    : [...TIMEZONE_OPTIONS, { id: selectedTimezone, label: `Fuso configurado atualmente (${selectedTimezone})` }];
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
      <div className="section-heading"><div><h2>Casa</h2><p>O fuso horário define como datas e horários são apresentados para todos os moradores.</p></div></div>
      <form className="household-form" onSubmit={(event) => { event.preventDefault(); setSaved(false); save.mutate(); }}>
        <Field label="Nome da casa"><Input value={name} onChange={(event) => setName(event.target.value)} required /></Field>
        <Field label="Fuso horário" hint="Escolha a cidade ou região que representa o horário da casa.">
          <Select value={selectedTimezone} onChange={(event) => setTimezone(event.target.value)} required>
            {timezoneOptions.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
          </Select>
        </Field>
        {save.error && <p className="form-error" role="alert">{(save.error as Error).message}</p>}
        {saved && <p className="success-note"><Check size={15} />Preferências da casa atualizadas.</p>}
        <Button type="submit" busy={save.isPending}>Salvar alterações</Button>
      </form>
    </>
  );
}

function MembersPanel() {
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
      <div className="section-heading"><div><h2>Moradores</h2><p>Cadastre as pessoas da casa e escolha quem será responsável pelas próximas ações.</p></div></div>
      <form className="inline-create" onSubmit={(event) => { event.preventDefault(); create.mutate(); }}>
        <Field label="Nome do morador"><Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Nome" required /></Field>
        <Button type="submit" busy={create.isPending}><Plus size={16} />Adicionar</Button>
      </form>
      {create.error && <p role="alert" className="form-error">{(create.error as Error).message}</p>}
      {update.error && <p role="alert" className="form-error">Não foi possível atualizar o morador: {(update.error as Error).message}</p>}
      {error && <p className="form-error">Não foi possível carregar moradores. Atualize a página para tentar novamente.</p>}
      {isLoading ? <p className="muted">Carregando moradores…</p> : <div className="data-list">{members.map((member) => <MemberRow key={member.id} member={member} isActive={member.id === context?.context?.memberId} onArchive={() => update.mutate({ id: member.id, body: { archived: !member.archivedAt } })} onRename={(next) => update.mutate({ id: member.id, body: { name: next } })} />)}</div>}
    </>
  );
}

function MemberRow({ member, isActive, onArchive, onRename }: { member: MemberView; isActive: boolean; onArchive: () => void; onRename: (name: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(member.name);
  return (
    <div className={`data-row ${member.archivedAt ? "is-archived" : ""}`}>
      <span className="row-avatar">{member.name.slice(0, 1).toLocaleUpperCase("pt-BR")}</span>
      <div className="row-main">
        {editing ? <form className="rename-form" onSubmit={(event) => { event.preventDefault(); onRename(value); setEditing(false); }}><Input autoFocus value={value} onChange={(event) => setValue(event.target.value)} required /><Button variant="secondary" type="submit">Salvar</Button><Button variant="quiet" type="button" onClick={() => setEditing(false)}>Cancelar</Button></form> : <><strong>{member.name}</strong><span className="row-caption">{member.archivedAt ? "Arquivado" : isActive ? "Responsável atual" : "Morador da casa"}</span></>}
      </div>
      <div className="row-actions">
        <button className="text-action" onClick={() => { setValue(member.name); setEditing(true); }}>Renomear</button>
        <button className="icon-button" title={isActive && !member.archivedAt ? "Selecione outro morador antes de arquivar" : member.archivedAt ? "Reativar morador" : "Arquivar morador"} aria-label={isActive && !member.archivedAt ? "Selecione outro morador antes de arquivar" : member.archivedAt ? "Reativar morador" : "Arquivar morador"} disabled={isActive && !member.archivedAt} onClick={onArchive}><Archive size={16} /></button>
      </div>
    </div>
  );
}

function CatalogPanel({ kind }: { kind: CatalogKind }) {
  const queryClient = useQueryClient();
  const { data: entries = [], isLoading, error } = useCatalog();
  const { data: members = [] } = useMembers();
  const active = entries.filter((entry) => entry.kind === kind && !entry.archivedAt);
  const archived = entries.filter((entry) => entry.kind === kind && !!entry.archivedAt);
  const suggestions = SUGGESTIONS[kind] ?? [];
  const [name, setName] = useState("");
  const [selectedSuggestions, setSelectedSuggestions] = useState<string[]>([]);
  const [paymentMode, setPaymentMode] = useState<"direct" | "invoice">("direct");
  const [holderMemberId, setHolderMemberId] = useState("");
  const [last4, setLast4] = useState("");
  const create = useMutation({
    mutationFn: (body: object) => api<CatalogEntryView>("/api/catalog", { body }),
    onSuccess: () => { setName(""); setLast4(""); void queryClient.invalidateQueries({ queryKey: ["catalog"] }); },
  });
  const update = useMutation({
    mutationFn: ({ id, body }: { id: string; body: object }) => api(`/api/catalog/${id}`, { method: "PATCH", body }),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ["catalog"] }); },
  });
  function createEntry(entryName: string, chosenPaymentMode?: "direct" | "invoice") {
    create.mutate({ kind, name: entryName, ...(kind === "payment_method" ? { paymentMode: chosenPaymentMode ?? paymentMode } : {}), ...(kind === "payment_instrument" ? { holderMemberId: holderMemberId || null, last4: last4 || null } : {}) });
  }

  return (
    <>
      <div className="section-heading"><div><h2>{CATALOG_LABELS[kind]}</h2><p>{kind === "payment_method" ? "Defina se cada meio é pago diretamente ou lançado em fatura." : kind === "payment_instrument" ? "Identifique cartões e contas pelo apelido e, quando fizer sentido, titular e final." : "Os nomes ficam vinculados aos registros mesmo depois de renomeados ou arquivados."}</p></div></div>
      <form className="catalog-create" onSubmit={(event) => { event.preventDefault(); createEntry(name.trim()); }}>
        <div className="catalog-form-grid">
          <Field label={kind === "payment_instrument" ? "Apelido" : "Nome"}><Input value={name} onChange={(event) => setName(event.target.value)} placeholder={kind === "payment_instrument" ? "Ex.: Cartão principal" : `Nova opção de ${CATALOG_LABELS[kind].toLocaleLowerCase("pt-BR")}`} required /></Field>
          {kind === "payment_method" && <Field label="Tipo"><Select value={paymentMode} onChange={(event) => setPaymentMode(event.target.value as "direct" | "invoice")}><option value="direct">Direto</option><option value="invoice">Por fatura</option></Select></Field>}
          {kind === "payment_instrument" && <><Field label="Titular"><Select value={holderMemberId} onChange={(event) => setHolderMemberId(event.target.value)}><option value="">Sem titular</option>{members.filter((member) => !member.archivedAt).map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}</Select></Field><Field label="Final do cartão"><Input inputMode="numeric" maxLength={4} pattern="[0-9]{4}" value={last4} onChange={(event) => setLast4(event.target.value.replace(/\D/g, "").slice(0, 4))} placeholder="Opcional" /></Field></>}
        </div>
        <Button type="submit" busy={create.isPending}><Plus size={16} />Adicionar opção</Button>
      </form>
      {suggestions.length > 0 && <div className="suggestion-area"><strong>Sugestões opcionais</strong><p>Escolha as opções que fazem sentido para sua casa.</p><div className="suggestion-list">{suggestions.map((suggestion) => <label key={suggestion} className="suggestion"><input type="checkbox" checked={selectedSuggestions.includes(suggestion)} onChange={(event) => setSelectedSuggestions((current) => event.target.checked ? [...current, suggestion] : current.filter((value) => value !== suggestion))} />{suggestion}</label>)}<Button variant="secondary" disabled={!selectedSuggestions.length} busy={create.isPending} onClick={() => { selectedSuggestions.forEach((suggestion) => createEntry(suggestion, kind === "payment_method" ? suggestion === "Crédito" ? "invoice" : "direct" : undefined)); setSelectedSuggestions([]); }}>Adicionar selecionadas</Button></div></div>}
      {create.error && <p className="form-error" role="alert">{(create.error as Error).message}</p>}
      {update.error && <p className="form-error" role="alert">Não foi possível atualizar esta opção: {(update.error as Error).message}</p>}
      {error && <p className="form-error">Não foi possível carregar este cadastro.</p>}
      {isLoading ? <p className="muted">Carregando opções…</p> : <>
        <div className="data-list">
          {active.map((entry) => <CatalogRow key={entry.id} entry={entry} members={members} onArchive={() => update.mutate({ id: entry.id, body: { archived: true } })} onSave={(body) => update.mutate({ id: entry.id, body })} />)}
          {active.length === 0 && <p className="empty-line">Nenhuma opção cadastrada ainda.</p>}
        </div>
        {archived.length > 0 && <details className="archived-section"><summary>Arquivadas ({archived.length})</summary><div className="data-list">{archived.map((entry) => <CatalogRow key={entry.id} entry={entry} members={members} onArchive={() => update.mutate({ id: entry.id, body: { archived: false } })} onSave={(body) => update.mutate({ id: entry.id, body })} />)}</div></details>}
      </>}
    </>
  );
}

function CatalogRow({ entry, members, onArchive, onSave }: { entry: CatalogEntryView; members: MemberView[]; onArchive: () => void; onSave: (body: object) => void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(entry.name);
  const [paymentMode, setPaymentMode] = useState<"direct" | "invoice">(entry.paymentMode ?? "direct");
  const [holderMemberId, setHolderMemberId] = useState(entry.holderMemberId ?? "");
  const [last4, setLast4] = useState(entry.last4 ?? "");
  const holder = members.find((member) => member.id === entry.holderMemberId)?.name;
  function beginEditing() { setValue(entry.name); setPaymentMode(entry.paymentMode ?? "direct"); setHolderMemberId(entry.holderMemberId ?? ""); setLast4(entry.last4 ?? ""); setEditing(true); }
  return (
    <div className={`data-row ${entry.archivedAt ? "is-archived" : ""}`}>
      <div className="row-main">
        {editing ? <form className="rename-form" onSubmit={(event) => { event.preventDefault(); onSave({ name: value, ...(entry.kind === "payment_method" ? { paymentMode } : {}), ...(entry.kind === "payment_instrument" ? { holderMemberId: holderMemberId || null, last4: last4 || null } : {}) }); setEditing(false); }}>
          <Input aria-label="Nome da opção" autoFocus value={value} onChange={(event) => setValue(event.target.value)} required />
          {entry.kind === "payment_method" && <Select aria-label="Tipo de pagamento" value={paymentMode} onChange={(event) => setPaymentMode(event.target.value as "direct" | "invoice")}><option value="direct">Direto</option><option value="invoice">Por fatura</option></Select>}
          {entry.kind === "payment_instrument" && <><Select aria-label="Titular do instrumento" value={holderMemberId} onChange={(event) => setHolderMemberId(event.target.value)}><option value="">Sem titular</option>{members.filter((member) => !member.archivedAt).map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}</Select><Input aria-label="Final do cartão" inputMode="numeric" maxLength={4} pattern="[0-9]{4}" value={last4} onChange={(event) => setLast4(event.target.value.replace(/\D/g, "").slice(0, 4))} placeholder="Final opcional" /></>}
          <Button variant="secondary" type="submit">Salvar</Button><Button variant="quiet" type="button" onClick={() => setEditing(false)}>Cancelar</Button>
        </form> : <><strong>{entry.name}</strong><span className="row-caption">{entry.kind === "payment_method" ? entry.paymentMode === "invoice" ? "Por fatura" : "Direto" : entry.kind === "payment_instrument" ? [holder, entry.last4 ? `final ${entry.last4}` : null].filter(Boolean).join(" · ") || "Sem titular ou final" : entry.archivedAt ? "Arquivado" : ""}</span></>}
      </div>
      <div className="row-actions"><button className="text-action" onClick={beginEditing}>Editar</button><button className="icon-button" title={entry.archivedAt ? "Reativar opção" : "Arquivar opção"} aria-label={entry.archivedAt ? "Reativar opção" : "Arquivar opção"} onClick={onArchive}><Archive size={16} /></button></div>
    </div>
  );
}
