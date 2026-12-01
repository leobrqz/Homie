import { useTranslation } from "react-i18next";
import { tr } from "../../i18n";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CustomFieldDefinition, CustomFieldValue, FieldScope } from "../../../shared/fields";
import { api } from "../../lib/api";
import { Button } from "../../components/ui/Button";
import { Field, Input, Select } from "../../components/ui/Field";

type Values = Record<string, CustomFieldValue>;

export function EntityFieldsPanel({ scope, recordId }: { scope: FieldScope; recordId: string }) {
  useTranslation();
  const queryClient = useQueryClient();
  const fieldsQuery = useQuery({ queryKey:["fields",scope], queryFn:()=>api<CustomFieldDefinition[]>(`/api/fields?scope=${scope}`) });
  const valuesQuery = useQuery({ queryKey:["field-values",scope,recordId], queryFn:()=>api<Values>(`/api/fields/values/${scope}/${encodeURIComponent(recordId)}`), enabled:Boolean(recordId) });
  const [values,setValues] = useState<Values>({});
  const [dirty,setDirty] = useState<Values>({});
  const [feedback,setFeedback] = useState("");
  useEffect(()=>{ if(valuesQuery.data) setValues(valuesQuery.data); },[valuesQuery.data]);
  const save = useMutation({ mutationFn:()=>api(`/api/fields/values/${scope}/${encodeURIComponent(recordId)}`,{method:"PATCH",body:{values:dirty}}), onSuccess:async()=>{setFeedback(tr("field.changesSaved", "settings")); setDirty({}); await queryClient.invalidateQueries({queryKey:["field-values",scope,recordId]});}, onError:(error:Error)=>setFeedback(error.message) });
  if(fieldsQuery.isLoading||valuesQuery.isLoading) return <p className="field-hint" role="status">{tr("field.loading", "settings")}</p>;
  if(fieldsQuery.isError||valuesQuery.isError) return <p className="field-error" role="alert">{tr("field.loadError", "settings")}</p>;
  const fields=fieldsQuery.data??[];
  if(!fields.length) return null;
  const setValue=(id:string,value:CustomFieldValue)=>{setValues(previous=>({...previous,[id]:value}));setDirty(previous=>({...previous,[id]:value}));setFeedback("");};
  return <section className="entity-fields" aria-labelledby="entity-fields-title">
    <div className="section-heading"><div><h2 id="entity-fields-title">{tr("field.entityTitle", "settings")}</h2><p>{tr("field.entityDescription", "settings")}</p></div></div>
    {fields.map(field=><Field key={field.id} label={`${field.label}${field.archivedAt ? tr("field.archivedFieldSuffix", "settings") : ""}`} hint={field.archivedAt ? tr("field.archivedHint", "settings") : undefined}>
      {field.kind==="text"?<Input value={typeof values[field.id]==="string"?values[field.id] as string:""} disabled={Boolean(field.archivedAt)} maxLength={4000} onChange={event=>setValue(field.id,event.target.value||null)} />
       :field.kind==="number"?<Input type="number" step="any" value={typeof values[field.id]==="number"?String(values[field.id]):""} disabled={Boolean(field.archivedAt)} onChange={event=>setValue(field.id,event.target.value===""?null:Number(event.target.value))} />
       :field.kind==="date"?<Input type="date" value={typeof values[field.id]==="string"?values[field.id] as string:""} disabled={Boolean(field.archivedAt)} onChange={event=>setValue(field.id,event.target.value||null)} />
       :field.kind==="boolean"?<Select aria-label={field.label} value={typeof values[field.id]==="boolean"?String(values[field.id]):""} disabled={Boolean(field.archivedAt)} onChange={event=>setValue(field.id,event.target.value===""?null:event.target.value==="true")}><option value="">{tr("field.noResponse", "settings")}</option><option value="true">{tr("field.yes", "settings")}</option><option value="false">{tr("field.no", "settings")}</option></Select>
       :<Select aria-label={field.label} value={typeof values[field.id]==="string"?values[field.id] as string:""} disabled={Boolean(field.archivedAt)} onChange={event=>setValue(field.id,event.target.value||null)}><option value="">{tr("field.noResponse", "settings")}</option>{field.options.map(option=><option key={option.id} value={option.id}>{option.label}{option.archivedAt ? tr("field.archivedOptionSuffix", "settings") : ""}</option>)}</Select>}
    </Field>)}
    {!fields.every(field=>field.archivedAt)&&<div className="form-actions"><Button type="button" variant="secondary" busy={save.isPending} disabled={!Object.keys(dirty).length} onClick={()=>save.mutate()}>{tr("field.saveValues", "settings")}</Button>{feedback&&<span role={save.isError?"alert":"status"}>{feedback}</span>}</div>}
  </section>;
}
