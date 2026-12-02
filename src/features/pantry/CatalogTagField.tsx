import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { CatalogEntryView } from "../../../shared/core";
import { Button } from "../../components/ui/Button";
import { Input } from "../../components/ui/Field";
import { api } from "../../lib/api";
import { useCatalog } from "../local-context/hooks";
import { ErrorMessage } from "./common";

export function CatalogTagField({ value, onChange }: { value: string[]; onChange(value: string[]): void }) {
  const { t } = useTranslation("pantry");
  const { data: catalog = [] } = useCatalog();
  const client = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const create = useMutation({
    mutationFn: () => api<CatalogEntryView>("/api/catalog", { body: { kind: "tag", name: name.trim() } }),
    onSuccess: async (entry) => {
      client.setQueryData<CatalogEntryView[]>(["catalog"], (current = []) => current.some((row) => row.id === entry.id) ? current : [...current, entry]);
      onChange([...value, entry.id]);
      setCreating(false);
      setName("");
      await client.invalidateQueries({ queryKey: ["catalog"] });
    },
  });
  const active = catalog.filter((entry) => entry.kind === "tag" && (!entry.archivedAt || value.includes(entry.id)));
  return (
    <fieldset className="pantry-tag-field">
      <legend>{t("Etiquetas")}</legend>
      <div className="pantry-tag-options">
        {active.length ? active.map((entry) => (
          <label key={entry.id}>
            <input type="checkbox" checked={value.includes(entry.id)} onChange={(event) => onChange(event.target.checked ? [...value, entry.id] : value.filter((id) => id !== entry.id))} />
            {entry.name}{entry.archivedAt ? ` · ${t("(arquivada)")}` : ""}
          </label>
        )) : <span>{t("catalog.inline.none", { type: t("catalog.kind.tag") })}</span>}
      </div>
      {creating ? (
        <div className="pantry-catalog-create">
          <Input aria-label={t("catalog.inline.name", { type: t("catalog.kind.tag") })} value={name} maxLength={120} placeholder={t("catalog.inline.name", { type: t("catalog.kind.tag") })} onChange={(event) => setName(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }} />
          <Button type="button" variant="secondary" disabled={!name.trim()} busy={create.isPending} onClick={() => create.mutate()}>{t("catalog.inline.save")}</Button>
          <Button type="button" variant="quiet" onClick={() => { setCreating(false); setName(""); create.reset(); }}>{t("Fechar")}</Button>
          {create.error && <ErrorMessage error={create.error} />}
        </div>
      ) : <Button type="button" variant="quiet" className="pantry-catalog-add" onClick={() => setCreating(true)}>{t("catalog.inline.add", { type: t("catalog.kind.tag") })}</Button>}
    </fieldset>
  );
}
