import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, Plus, RotateCcw } from "lucide-react";
import type { CustomFieldDefinition, FieldKind, FieldScope } from "../../../shared/fields";
import { api } from "../../lib/api";
import { Button } from "../../components/ui/Button";
import { Field, Input, Select } from "../../components/ui/Field";
import "./fields.css";

const scopes: { id: FieldScope; label: string }[] = [{ id: "item", label: "Itens" }, { id: "purchase", label: "Compras" }, { id: "task", label: "Tarefas" }, { id: "charge", label: "Contas" }];
const kinds: { id: FieldKind; label: string }[] = [{ id: "text", label: "Texto" }, { id: "number", label: "Número" }, { id: "date", label: "Data" }, { id: "select", label: "Seleção" }, { id: "boolean", label: "Sim ou não" }];

export function FieldsSettingsPanel() {
  const queryClient = useQueryClient();
  const [scope, setScope] = useState<FieldScope>("item");
  const [label, setLabel] = useState("");
  const [kind, setKind] = useState<FieldKind>("text");
  const [newOptions, setNewOptions] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState("");
  const query = useQuery({ queryKey: ["fields", scope], queryFn: () => api<CustomFieldDefinition[]>(`/api/fields?scope=${scope}`) });
  const refresh = async () => { await queryClient.invalidateQueries({ queryKey: ["fields"] }); };
  const mutation = useMutation({ mutationFn: ({ path, method, body }: { path: string; method: string; body: unknown }) => api(path, { method, body }), onSuccess: async () => { setFeedback("Alteração salva."); await refresh(); }, onError: (error: Error) => setFeedback(error.message) });
  const create = () => mutation.mutate({ path: "/api/fields", method: "POST", body: { scope, label, kind } });
  const change = (id: string, body: unknown) => mutation.mutate({ path: `/api/fields/${id}`, method: "PATCH", body });
  const optionChange = (id: string, optionId: string, body: unknown) => mutation.mutate({ path: `/api/fields/${id}/options/${optionId}`, method: "PATCH", body });
  const addOption = (id: string) => { const value = (newOptions[id] ?? "").trim(); if (!value) return; mutation.mutate({ path: `/api/fields/${id}/options`, method: "POST", body: { label: value } }); setNewOptions((previous) => ({ ...previous, [id]: "" })); };
  const fields = query.data ?? [];
  return <div className="fields-settings">
    <div className="section-heading"><div><h2>Campos adicionais</h2><p>Crie informações próprias para itens, compras, tarefas e contas. Os valores existentes permanecem associados ao mesmo campo ao renomear ou arquivar.</p></div></div>
    <Field label="Cadastro"><Select value={scope} onChange={(event) => setScope(event.target.value as FieldScope)}>{scopes.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</Select></Field>
    <form className="field-create-row" onSubmit={(event) => { event.preventDefault(); create(); }}><Field label="Nome do campo"><Input value={label} maxLength={120} onChange={(event) => setLabel(event.target.value)} required /></Field><Field label="Tipo"><Select value={kind} onChange={(event) => setKind(event.target.value as FieldKind)}>{kinds.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</Select></Field><Button type="submit" busy={mutation.isPending} disabled={!label.trim()}><Plus size={16} /> Criar campo</Button></form>
    {query.isLoading ? <p role="status">Carregando campos…</p> : query.isError ? <p className="field-error" role="alert">Não foi possível carregar os campos.</p> : fields.length === 0 ? <p className="empty-state">Nenhum campo neste cadastro. Crie um campo para registrar informações específicas da casa.</p> : <div className="field-definition-list">{fields.map((field) => <article className={`field-definition ${field.archivedAt ? "is-archived" : ""}`} key={field.id}>
      <div className="field-definition-main"><div><h3>{field.label}{field.archivedAt && <span className="field-status">Arquivado</span>}</h3><p>{kinds.find((item) => item.id === field.kind)?.label}</p></div><Button type="button" variant="quiet" aria-label={field.archivedAt ? `Reativar ${field.label}` : `Arquivar ${field.label}`} onClick={() => change(field.id, { archived: !field.archivedAt })}>{field.archivedAt ? <RotateCcw size={16} /> : <Archive size={16} />}<span>{field.archivedAt ? "Reativar" : "Arquivar"}</span></Button></div>
      <form className="field-rename-row" onSubmit={(event) => { event.preventDefault(); const form = new FormData(event.currentTarget); const next = String(form.get("label") ?? "").trim(); if (next && next !== field.label) change(field.id, { label: next }); }}><Input aria-label={`Nome de ${field.label}`} name="label" key={`${field.id}:${field.label}`} defaultValue={field.label} maxLength={120} /><Button type="submit" variant="secondary">Renomear</Button></form>
      {field.kind === "select" && <div className="field-options"><h4>Opções</h4>{field.options.map((option) => <div className={`field-option ${option.archivedAt ? "is-archived" : ""}`} key={option.id}><form onSubmit={(event) => { event.preventDefault(); const form = new FormData(event.currentTarget); const next = String(form.get("label") ?? "").trim(); if (next && next !== option.label) optionChange(field.id, option.id, { label: next }); }}><Input aria-label={`Nome da opção ${option.label}`} name="label" key={`${option.id}:${option.label}`} defaultValue={option.label} maxLength={120} /><Button type="submit" variant="secondary">Renomear</Button></form><Button type="button" variant="quiet" aria-label={option.archivedAt ? `Reativar ${option.label}` : `Arquivar ${option.label}`} onClick={() => optionChange(field.id, option.id, { archived: !option.archivedAt })}>{option.archivedAt ? <RotateCcw size={15} /> : <Archive size={15} />}</Button>{option.archivedAt && <span className="field-status">Arquivada</span>}</div>)}{!field.archivedAt && <form className="field-option-add" onSubmit={(event) => { event.preventDefault(); addOption(field.id); }}><Input aria-label="Nova opção" placeholder="Nova opção" value={newOptions[field.id] ?? ""} maxLength={120} onChange={(event) => setNewOptions((previous) => ({ ...previous, [field.id]: event.target.value }))} /><Button type="submit" variant="secondary" disabled={!(newOptions[field.id] ?? "").trim()}><Plus size={15} /> Adicionar opção</Button></form>}</div>}
    </article>)}</div>}
    {mutation.isPending && <p className="field-hint" role="status">Salvando alteração…</p>}{feedback && <p role={mutation.isError ? "alert" : "status"} className={mutation.isError ? "field-error" : "field-hint"}>{feedback}</p>}
  </div>;
}
