import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { CatalogEntryView, CatalogKind } from "../../../shared/core";
import { Button } from "../../components/ui/Button";
import { Field, Input, Select } from "../../components/ui/Field";
import { api } from "../../lib/api";
import { useCatalog } from "../local-context/hooks";
import { ErrorMessage } from "./common";

type Props = {
  kind: CatalogKind;
  fieldName?: string;
  required?: boolean;
  label: string;
  value: string;
  emptyLabel: string;
  onChange(value: string): void;
  allowedIds?: string[];
  includeArchived?: CatalogEntryView;
  allowCreate?: boolean;
};

export function CatalogOptionField({ kind, fieldName, required, label, value, emptyLabel, onChange, allowedIds, includeArchived, allowCreate = true }: Props) {
  const { t } = useTranslation("pantry");
  const { data: catalog = [] } = useCatalog();
  const client = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const create = useMutation({
    mutationFn: () => api<CatalogEntryView>("/api/catalog", { body: { kind, name: name.trim() } }),
    onSuccess: async (entry) => {
      client.setQueryData<CatalogEntryView[]>(["catalog"], (current = []) =>
        current.some((row) => row.id === entry.id) ? current : [...current, entry],
      );
      onChange(entry.id);
      setName("");
      setCreating(false);
      await client.invalidateQueries({ queryKey: ["catalog"] });
    },
  });
  const options = catalog.filter((entry) => entry.kind === kind && !entry.archivedAt && (!allowedIds || allowedIds.includes(entry.id)));
  return (
    <div className="pantry-catalog-field">
      <Field label={label}>
        <Select name={fieldName} required={required} value={value} onChange={(event) => onChange(event.target.value)}>
          <option value="">{emptyLabel}</option>
          {includeArchived && !options.some((entry) => entry.id === includeArchived.id) && (
            <option value={includeArchived.id} disabled={Boolean(includeArchived.archivedAt)}>{includeArchived.name} · {t("(arquivada)")}</option>
          )}
          {options.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
        </Select>
      </Field>
      {allowCreate && (creating ? (
        <div className="pantry-catalog-create">
          <Input
            aria-label={t("catalog.inline.name", { type: t(`catalog.kind.${kind}`) })}
            value={name}
            maxLength={120}
            placeholder={t("catalog.inline.name", { type: t(`catalog.kind.${kind}`) })}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }}
          />
          <Button type="button" variant="secondary" disabled={!name.trim()} busy={create.isPending} onClick={() => create.mutate()}>{t("catalog.inline.save")}</Button>
          <Button type="button" variant="quiet" onClick={() => { setCreating(false); setName(""); create.reset(); }}>{t("Fechar")}</Button>
          {create.error && <ErrorMessage error={create.error} />}
        </div>
      ) : (
        <Button type="button" variant="quiet" className="pantry-catalog-add" onClick={() => setCreating(true)}>
          <Plus size={14} /> {t("catalog.inline.add", { type: t(`catalog.kind.${kind}`) })}
        </Button>
      ))}
    </div>
  );
}
