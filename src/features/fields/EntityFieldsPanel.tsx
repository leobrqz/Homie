import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CustomFieldDefinition, CustomFieldValue, FieldScope } from "../../../shared/fields";
import { api } from "../../lib/api";
import { Button } from "../../components/ui/Button";
import { Field, Input, Select } from "../../components/ui/Field";

type Values = Record<string, CustomFieldValue>;

export function EntityFieldsPanel({ scope, recordId }: { scope: FieldScope; recordId: string }) {
  const queryClient = useQueryClient();
  const fieldsQuery = useQuery({ queryKey:["fields",scope], queryFn:()=>api<CustomFieldDefinition[]>(`/api/fields?scope=${scope}`) });
  const valuesQuery = useQuery({ queryKey:["field-values",scope,recordId], queryFn:()=>api<Values>(`/api/fields/values/${scope}/${encodeURIComponent(recordId)}`), enabled:Boolean(recordId) });
  const [values,setValues] = useState<Values>({});
  const [dirty,setDirty] = useState<Values>({});
  const [feedback,setFeedback] = useState("");
  useEffect(()=>{ if(valuesQuery.data) setValues(valuesQuery.data); },[valuesQuery.data]);
  const save = useMutation({ mutationFn:()=>api(`/api/fields/values/${scope}/${encodeURIComponent(recordId)}`,{method:"PATCH",body:{values:dirty}}), onSuccess:async()=>{setFeedback("Campos salvos."); setDirty({}); await queryClient.invalidateQueries({queryKey:["field-values",scope,recordId]});}, onError:(error:Error)=>setFeedback(error.message) });
  if(fieldsQuery.isLoading||valuesQuery.isLoading) return <p className="field-hint" role="status">Carregando campos…</p>;
  if(fieldsQuery.isError||valuesQuery.isError) return <p className="field-error" role="alert">Não foi possível carregar os campos. Atualize a tela para tentar novamente.</p>;
  const fields=fieldsQuery.data??[];
  if(!fields.length) return null;
  const setValue=(id:string,value:CustomFieldValue)=>{setValues(previous=>({...previous,[id]:value}));setDirty(previous=>({...previous,[id]:value}));setFeedback("");};
  return <section className="entity-fields" aria-labelledby="entity-fields-title">
    <div className="section-heading"><div><h2 id="entity-fields-title">Campos adicionais</h2><p>Informações específicas deste registro.</p></div></div>
    {fields.map(field=><Field key={field.id} label={`${field.label}${field.archivedAt?" (arquivado)":""}`} hint={field.archivedAt?"Valor preservado para consulta.":undefined}>
      {field.kind==="text"?<Input value={typeof values[field.id]==="string"?values[field.id] as string:""} disabled={Boolean(field.archivedAt)} maxLength={4000} onChange={event=>setValue(field.id,event.target.value||null)} />
       :field.kind==="number"?<Input type="number" step="any" value={typeof values[field.id]==="number"?String(values[field.id]):""} disabled={Boolean(field.archivedAt)} onChange={event=>setValue(field.id,event.target.value===""?null:Number(event.target.value))} />
       :field.kind==="date"?<Input type="date" value={typeof values[field.id]==="string"?values[field.id] as string:""} disabled={Boolean(field.archivedAt)} onChange={event=>setValue(field.id,event.target.value||null)} />
       :field.kind==="boolean"?<Select aria-label={field.label} value={typeof values[field.id]==="boolean"?String(values[field.id]):""} disabled={Boolean(field.archivedAt)} onChange={event=>setValue(field.id,event.target.value===""?null:event.target.value==="true")}><option value="">Sem resposta</option><option value="true">Sim</option><option value="false">Não</option></Select>
       :<Select aria-label={field.label} value={typeof values[field.id]==="string"?values[field.id] as string:""} disabled={Boolean(field.archivedAt)} onChange={event=>setValue(field.id,event.target.value||null)}><option value="">Sem resposta</option>{field.options.map(option=><option key={option.id} value={option.id}>{option.label}{option.archivedAt?" (arquivada)":""}</option>)}</Select>}
    </Field>)}
    {!fields.every(field=>field.archivedAt)&&<div className="form-actions"><Button type="button" variant="secondary" busy={save.isPending} disabled={!Object.keys(dirty).length} onClick={()=>save.mutate()}>Salvar campos</Button>{feedback&&<span role={save.isError?"alert":"status"}>{feedback}</span>}</div>}
  </section>;
}
