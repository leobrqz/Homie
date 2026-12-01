import { useTranslation } from "react-i18next";
import { tr } from "../../i18n";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, Plus, RotateCcw } from "lucide-react";
import type { CustomFieldDefinition, FieldKind, FieldScope } from "../../../shared/fields";
import { api } from "../../lib/api";
import { Button } from "../../components/ui/Button";
import { Field, Input, Select } from "../../components/ui/Field";
import "./fields.css";

const scopes: { id: FieldScope; key: string }[] = [{ id: "item", key: "field.scope.item" }, { id: "purchase", key: "field.scope.purchase" }, { id: "task", key: "field.scope.task" }, { id: "charge", key: "field.scope.charge" }];
const kinds: { id: FieldKind; key: string }[] = [{ id: "text", key: "field.kind.text" }, { id: "number", key: "field.kind.number" }, { id: "date", key: "field.kind.date" }, { id: "select", key: "field.kind.select" }, { id: "boolean", key: "field.kind.boolean" }];

export function FieldsSettingsPanel() {
  useTranslation();
  const queryClient = useQueryClient();
  const [scope, setScope] = useState<FieldScope>("item");
  const [label, setLabel] = useState("");
  const [kind, setKind] = useState<FieldKind>("text");
  const [newOptions, setNewOptions] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState("");
  const query = useQuery({ queryKey: ["fields", scope], queryFn: () => api<CustomFieldDefinition[]>(`/api/fields?scope=${scope}`) });
  const refresh = async () => { await queryClient.invalidateQueries({ queryKey: ["fields"] }); };
  const mutation = useMutation({ mutationFn: ({ path, method, body }: { path: string; method: string; body: unknown }) => api(path, { method, body }), onSuccess: async () => { setFeedback(tr("field.changesSaved", "settings")); await refresh(); }, onError: (error: Error) => setFeedback(error.message) });
  const create = () => mutation.mutate({ path: "/api/fields", method: "POST", body: { scope, label, kind } });
  const change = (id: string, body: unknown) => mutation.mutate({ path: `/api/fields/${id}`, method: "PATCH", body });
  const optionChange = (id: string, optionId: string, body: unknown) => mutation.mutate({ path: `/api/fields/${id}/options/${optionId}`, method: "PATCH", body });
  const addOption = (id: string) => { const value = (newOptions[id] ?? "").trim(); if (!value) return; mutation.mutate({ path: `/api/fields/${id}/options`, method: "POST", body: { label: value } }); setNewOptions((previous) => ({ ...previous, [id]: "" })); };
  const fields = query.data ?? [];
  return <div className="fields-settings">
    <div className="section-heading"><div><h2>{tr("field.settingsTitle", "settings")}</h2><p>{tr("field.settingsDescription", "settings")}</p></div></div>
    <Field label={tr("field.scopeLabel", "settings")}><Select value={scope} onChange={(event) => setScope(event.target.value as FieldScope)}>{scopes.map((item) => <option key={item.id} value={item.id}>{tr(item.key, "settings")}</option>)}</Select></Field>
    <form className="field-create-row" onSubmit={(event) => { event.preventDefault(); create(); }}><Field label={tr("field.nameLabel", "settings")}><Input value={label} maxLength={120} onChange={(event) => setLabel(event.target.value)} required /></Field><Field label={tr("field.kindLabel", "settings")}><Select value={kind} onChange={(event) => setKind(event.target.value as FieldKind)}>{kinds.map((item) => <option key={item.id} value={item.id}>{tr(item.key, "settings")}</option>)}</Select></Field><Button type="submit" busy={mutation.isPending} disabled={!label.trim()}><Plus size={16} /> {tr("field.create", "settings")}</Button></form>
    {query.isLoading ? <p role="status">{tr("field.loading", "settings")}</p> : query.isError ? <p className="field-error" role="alert">{tr("field.loadError", "settings")}</p> : fields.length === 0 ? <p className="empty-state">{tr("field.empty", "settings")}</p> : <div className="field-definition-list">{fields.map((field) => <article className={`field-definition ${field.archivedAt ? "is-archived" : ""}`} key={field.id}>
      <div className="field-definition-main"><div><h3>{field.label}{field.archivedAt && <span className="field-status">{tr("field.archived", "settings")}</span>}</h3><p>{kinds.find((item) => item.id === field.kind) ? tr(kinds.find((item) => item.id === field.kind)!.key, "settings") : ""}</p></div><Button type="button" variant="quiet" aria-label={tr(field.archivedAt ? "field.restoreNamed" : "field.archiveNamed", "settings", { name: field.label })} onClick={() => change(field.id, { archived: !field.archivedAt })}>{field.archivedAt ? <RotateCcw size={16} /> : <Archive size={16} />}<span>{tr(field.archivedAt ? "field.restore" : "field.archive", "settings")}</span></Button></div>
      <form className="field-rename-row" onSubmit={(event) => { event.preventDefault(); const form = new FormData(event.currentTarget); const next = String(form.get("label") ?? "").trim(); if (next && next !== field.label) change(field.id, { label: next }); }}><Input aria-label={tr("field.renameNamed", "settings", { name: field.label })} name="label" key={`${field.id}:${field.label}`} defaultValue={field.label} maxLength={120} /><Button type="submit" variant="secondary">{tr("field.rename", "settings")}</Button></form>
      {field.kind === "select" && <div className="field-options"><h4>{tr("field.options", "settings")}</h4>{field.options.map((option) => <div className={`field-option ${option.archivedAt ? "is-archived" : ""}`} key={option.id}><form onSubmit={(event) => { event.preventDefault(); const form = new FormData(event.currentTarget); const next = String(form.get("label") ?? "").trim(); if (next && next !== option.label) optionChange(field.id, option.id, { label: next }); }}><Input aria-label={tr("field.optionNameNamed", "settings", { name: option.label })} name="label" key={`${option.id}:${option.label}`} defaultValue={option.label} maxLength={120} /><Button type="submit" variant="secondary">{tr("field.rename", "settings")}</Button></form><Button type="button" variant="quiet" aria-label={tr(option.archivedAt ? "field.restoreNamed" : "field.archiveNamed", "settings", { name: option.label })} onClick={() => optionChange(field.id, option.id, { archived: !option.archivedAt })}>{option.archivedAt ? <RotateCcw size={15} /> : <Archive size={15} />}</Button>{option.archivedAt && <span className="field-status">{tr("field.archived", "settings")}</span>}</div>)}{!field.archivedAt && <form className="field-option-add" onSubmit={(event) => { event.preventDefault(); addOption(field.id); }}><Input aria-label={tr("field.newOption", "settings")} placeholder={tr("field.newOptionPlaceholder", "settings")} value={newOptions[field.id] ?? ""} maxLength={120} onChange={(event) => setNewOptions((previous) => ({ ...previous, [field.id]: event.target.value }))} /><Button type="submit" variant="secondary" disabled={!(newOptions[field.id] ?? "").trim()}><Plus size={15} /> {tr("field.addOption", "settings")}</Button></form>}</div>}
    </article>)}</div>}
    {mutation.isPending && <p className="field-hint" role="status">{tr("field.saving", "settings")}</p>}{feedback && <p role={mutation.isError ? "alert" : "status"} className={mutation.isError ? "field-error" : "field-hint"}>{feedback}</p>}
  </div>;
}
