import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import { Plus, ShoppingBasket } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { Field, Input, Select } from "../../components/ui/Field";
import { api } from "../../lib/api";
import { formatDate, formatQuantity, todayInTimezone } from "../../lib/format";
import { useCatalog, useMembers, useLocalContext } from "../local-context/hooks";
import { pantryKey, usePantry } from "./hooks";
import {
  EmptyState,
  ErrorMessage,
  PageFrame,
  PantryNav,
  QuickCatalogLinks,
  StateMessage,
} from "./common";
import type { Shopping, Shortage } from "./types";
import { ShortageCountSummary } from "./ShortageCountSummary";
import { CatalogOptionField } from "./CatalogOptionField";

export function ShortagesPage() {
  const { t } = useTranslation("pantry");
  const [params, setParams] = useSearchParams();
  const query = usePantry();
  const { data } = query;
  const client = useQueryClient();
  const { data: members = [] } = useMembers();
  const { data: catalog = [] } = useCatalog();
  const { data: localContext } = useLocalContext();
  const [notice, setNotice] = useState("");
  const [shortageFormOpen, setShortageFormOpen] = useState(false);
  const [adding, setAdding] = useState<Shortage | null>(null);
  const [shortageItemId, setShortageItemId] = useState("");
  const [shortageDescription, setShortageDescription] = useState("");
  useEffect(() => {
    if (params.get("action") !== "registrar") return;
    openShortageForm();
    setParams((current) => { current.delete("action"); return current; }, { replace: true });
  }, [params, setParams]);
  const [addingUnitId, setAddingUnitId] = useState("");
  const [suggestionQuantities, setSuggestionQuantities] = useState<
    Record<string, string>
  >({});
  const shortageHistory = useQuery({
    queryKey: ["pantry-shortage-history"],
    queryFn: () => api<Shortage[]>("/api/pantry/shortages/history"),
  });
  const historyView = params.get("view") === "historico";
  const resolvedShortages = (shortageHistory.data ?? []).filter((row) => row.resolvedAt);
  useEffect(() => {
    const id = params.get("id");
    if (id && data?.shortages.some((x) => x.id === id)) {
      document
        .getElementById(`shortage-${id}`)
        ?.scrollIntoView({ block: "center" });
    }
  }, [params, data?.shortages]);
  const units = catalog.filter((row) => row.kind === "unit" && !row.archivedAt);
  const shortageItem = data?.items.find((item) => item.id === adding?.itemId);
  const availableUnits = shortageItem
    ? units.filter((unit) =>
        [
          shortageItem.unitId,
          ...shortageItem.conversions.map((conversion) => conversion.unitId),
        ].includes(unit.id),
      )
    : units;
  const create = useMutation({
    mutationFn: (body: unknown) =>
      api<Shortage>("/api/pantry/shortages", { body }),
    onSuccess: async () => {
      setShortageFormOpen(false);
      setNotice(t("Falta registrada."));
      await client.invalidateQueries({ queryKey: pantryKey });
    },
  });
  const add = useMutation({
    mutationFn: (body: unknown) =>
      api<Shopping>("/api/pantry/shopping", { body }),
    onSuccess: async () => {
      setAdding(null);
      setAddingUnitId("");
      setNotice(t("Item incluído na lista de compras."));
      await client.invalidateQueries({ queryKey: pantryKey });
    },
  });
  const suggest = useMutation({
    mutationFn: (body: unknown) =>
      api<Shopping>("/api/pantry/shopping", { body }),
    onSuccess: async () => {
      setNotice(t("Sugestão incluída na lista de compras."));
      await client.invalidateQueries({ queryKey: pantryKey });
    },
  });
  const resolve = useMutation({
    mutationFn: (id: string) =>
      api(`/api/pantry/shortages/${id}/resolve`, { body: {} }),
    onSuccess: async () => {
      setNotice(t("Falta marcada como resolvida."));
      await client.invalidateQueries({ queryKey: pantryKey });
    },
  });
  function submitShortage(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    create.mutate({
      itemId: shortageItemId || null,
      description: shortageItemId ? undefined : shortageDescription.trim(),
      occurredOn: String(form.get("occurredOn")),
      memberId: String(form.get("memberId")) || null,
      notes: String(form.get("notes")) || null,
    });
  }
  function submitAdd(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    add.mutate({
      itemId: adding?.itemId ?? null,
      description: adding?.itemId ? undefined : adding?.description,
      shortageId: adding?.id,
      quantity: String(form.get("quantity")) || null,
      unitId: addingUnitId || null,
      priority: String(form.get("priority")),
      assignedMemberId: String(form.get("assignedMemberId")) || null,
      notes: String(form.get("notes")) || null,
    });
  }
  function openShortageForm() {
    setShortageItemId("");
    setShortageDescription("");
    setShortageFormOpen(true);
  }
  function beginAdd(row: Shortage) {
    setAdding(row);
    setAddingUnitId(row.itemId ? data?.items.find((item) => item.id === row.itemId)?.unitId ?? "" : "");
  }
  return (
    <PageFrame
      title={t("Faltas")}
      actions={<Button onClick={openShortageForm}><Plus size={15} />{t("Registrar falta")}</Button>}
      description={t("Registre o que está faltando, vincule ao catálogo quando possível e encaminhe para a lista de compras.")}
    >
      <PantryNav current="faltas" />
      {notice && <StateMessage>{notice}</StateMessage>}
      <ErrorMessage error={query.error ?? shortageHistory.error} />
      <ErrorMessage
        error={create.error ?? add.error ?? resolve.error ?? suggest.error}
      />
      <QuickCatalogLinks />
      {shortageFormOpen && <form className="pantry-form" onSubmit={submitShortage}>
        <div className="pantry-form-title">
          <div>
            <h2>{t("Registrar falta")}</h2>
            <p>
              {t("Use o catálogo para relacionar saldo e reposições; descrições avulsas também são aceitas.")}
            </p>
          </div>
          <Button type="button" variant="quiet" onClick={() => setShortageFormOpen(false)}>{t("Fechar")}</Button>
        </div>
        <div className="pantry-form-grid shortage-form-primary">
          <Field label={t("shortage.form.catalogItem")}>
            <Select name="itemId" value={shortageItemId} onChange={(event) => setShortageItemId(event.target.value)}>
              <option value="">{t("shortage.form.standalone")}</option>
              {(data?.items ?? []).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </Select>
          </Field>
          {!shortageItemId && <Field label={t("shortage.form.description")} hint={t("shortage.form.descriptionHint")}>
            <Input name="description" value={shortageDescription} onChange={(event) => setShortageDescription(event.target.value)} placeholder={t("shortage.form.descriptionExample")} required />
          </Field>}
          <Field label={t("shortage.form.date")}>
            <Input name="occurredOn" type="date" defaultValue={todayInTimezone(localContext?.context?.timezone)} required />
          </Field>
        </div>
        <details className="pantry-advanced">
          <summary>{t("shortage.form.optionalDetails")}</summary>
          <div className="pantry-form-grid">
            <Field label={t("shortage.form.member")}>
              <Select name="memberId" defaultValue={localContext?.context?.memberId ?? ""}>
                <option value="">{t("shopping.form.noAssignee")}</option>
                {members.filter((member) => !member.archivedAt).map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
              </Select>
            </Field>
            <Field label={t("shortage.form.notes")}><Input name="notes" placeholder={t("shortage.form.notesHint")} /></Field>
          </div>
        </details>
        <Button type="submit" busy={create.isPending}>
          <Plus size={15} />
          {t("Registrar falta")}
        </Button>
      </form>}
      {adding && (
        <form className="pantry-form" onSubmit={submitAdd}>
          <div className="pantry-form-title">
            <div>
              <h2>{t("Adicionar à lista")}</h2>
              <p>
                {adding.itemId
                  ? data?.items.find((i) => i.id === adding.itemId)?.name
                  : adding.description}
              </p>
            </div>
            <Button variant="quiet" onClick={() => { setAdding(null); setAddingUnitId(""); }}>
              {t("Fechar")}
            </Button>
          </div>
          <div className="pantry-form-grid">
            <Field label={t("Quantidade (opcional)")}>
              <Input
                name="quantity"
                type="number"
                min="0.000001"
                step="0.000001"
              />
            </Field>
            <CatalogOptionField kind="unit" fieldName="unitId" label={t("shopping.form.unit")} value={addingUnitId} onChange={setAddingUnitId} emptyLabel={t("shopping.form.noUnit")} allowedIds={availableUnits.map((unit) => unit.id)} allowCreate={!adding?.itemId} />
            <Field label={t("Prioridade")}>
              <Select name="priority" defaultValue="normal">
                <option value="high">{t("Alta")}</option>
                <option value="normal">{t("Normal")}</option>
                <option value="low">{t("Baixa")}</option>
              </Select>
            </Field>
            <Field label={t("Responsável")}>
              <Select name="assignedMemberId" defaultValue="">
                <option value="">{t("Sem responsável")}</option>
                {members
                  .filter((m) => !m.archivedAt)
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
              </Select>
            </Field>
            <Field label={t("Observação")}>
              <Input name="notes" />
            </Field>
          </div>
          <Button type="submit" busy={add.isPending}>
            <ShoppingBasket size={15} />
            {t("Incluir na lista")}
          </Button>
        </form>
      )}
      <section className="pantry-list-section">
        <div className="pantry-toolbar">
          <Button
            variant={historyView ? "secondary" : "primary"}
            onClick={() =>
              setParams((p) => {
                p.delete("view");
                return p;
              })
            }
          >
            {t("Abertas e alertas")}
          </Button>
          <Button
            variant={historyView ? "primary" : "secondary"}
            onClick={() =>
              setParams((p) => {
                p.set("view", "historico");
                return p;
              })
            }
          >
            {t("Histórico")}
          </Button>
        </div>
        <div className="pantry-section-heading">
          <div>
            <h2>{t("Faltas e alertas")}</h2>
            <ShortageCountSummary
              shortageCount={data?.shortages.length ?? 0}
              alertCount={(data?.items ?? []).filter((item) => item.tracked && item.alert).length}
            />
          </div>
        </div>
        {historyView ? resolvedShortages.length ? (
          <div className="pantry-history-list">
            {resolvedShortages.map((row) => (
                <div id={`shortage-${row.id}`} key={row.id}>
                  <strong>
                    {row.itemId
                      ? data?.items.find((i) => i.id === row.itemId)?.name
                      : row.description}
                  </strong>
                  <span>
                    {t("shortage.history.on", {
                      date: formatDate(row.occurredOn),
                      member: members.find((m) => m.id === row.memberId)?.name ?? t("fallback.memberUnknown"),
                    })}
                  </span>
                  <span>
                    {t("shortage.history.resolved", {
                      createdDate: formatDate(row.createdAt.slice(0, 10)),
                      creator: members.find((m) => m.id === row.createdByMemberId)?.name ?? t("fallback.memberUnknown"),
                      resolvedDate: row.resolvedAt ? formatDate(row.resolvedAt.slice(0, 10)) : "—",
                      resolver: members.find((m) => m.id === row.resolvedByMemberId)?.name ?? "—",
                    })}
                  </span>
                </div>
            ))}
          </div>
        ) : (
          <EmptyState title={t("shortage.history.empty.title")} body={t("shortage.history.empty.body")} />
        ) : query.isLoading ? (
          <p className="empty-line">{t("summary.loading")}</p>
        ) : data &&
          (data.shortages.length || data.items.some((item) => item.tracked && item.alert)) ? (
          <div className="pantry-shortages">
            {data.items
              .filter(
                (item) =>
                  (item.tracked && item.alert) ||
                  data.shortages.some((row) => row.itemId === item.id),
              )
              .map((item) => {
                const shortages = data.shortages.filter(
                  (row) => row.itemId === item.id,
                );
                const pending = data.shopping.filter(
                  (row) => row.status === "open" && row.itemId === item.id,
                );
                return (
                  <article
                    key={item.id}
                    className="pantry-shortage pantry-shortage-group"
                  >
                    <div className="pantry-shortage-copy">
                      <h3>{item.name}</h3>
                      <p>
                        {item.tracked && item.balance != null ? (
                          <>{t("shortage.balance")}: {formatQuantity(item.balance)}{" "}
                            {catalog.find((row) => row.id === item.unitId)?.name ?? ""}</>
                        ) : (
                          t("shortage.balanceUntracked")
                        )}
                        {item.tracked && item.alert && (
                          <span className={`pantry-alert ${item.alert}`}>
                            {item.alert === "out"
                              ? t("shortage.outOfStock")
                              : t("shortage.lowStock")}
                          </span>
                        )}
                        {pending.length > 0 && (
                          <span className="pantry-tag">
                            {t("shortage.pendingCount", { count: pending.length })}
                          </span>
                        )}
                      </p>
                      {shortages.map((row) => {
                        const queued = data.shopping.some(
                          (s) => s.status === "open" && s.shortageId === row.id,
                        );
                        return (
                          <div
                            className="pantry-shortage-detail"
                            key={row.id}
                            id={`shortage-${row.id}`}
                          >
                            <span>
                              {t("{{date}} · noticed by {{member}}", {
                                date: formatDate(row.occurredOn),
                                member: members.find((m) => m.id === row.memberId)?.name ?? t("fallback.memberUnknown"),
                              })}{row.notes ? ` · ${row.notes}` : ""}
                            </span>
                            <div className="pantry-item-actions">
                              <Button
                                variant="secondary"
                                onClick={() => beginAdd(row)}
                                disabled={queued}
                              >
                                <ShoppingBasket size={14} />
                                {queued ? t("shortage.onList") : t("shortage.addToList")}
                              </Button>
                              {queued ? (
                                <span className="pantry-resolution-hint">
                                  {t("shortage.autoResolution")}
                                </span>
                              ) : (
                                <Button
                                  variant="quiet"
                                  onClick={() => resolve.mutate(row.id)}
                                  busy={resolve.isPending}
                                >
                                  {t("shortage.resolve")}
                                </Button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                      {item.tracked && item.alert && item.unitId && (
                        <div className="pantry-shortage-detail">
                          <span>
                            {t("shortage.suggestedRestock")}: {" "}
                            {item.essential
                              ? t("shortage.essential")
                              : t("shortage.occasional")}
                          </span>
                          {pending.length ? (
                            <span className="pantry-resolution-hint">
                              {t("shortage.duplicatePending")}
                            </span>
                          ) : (
                            <>
                              <Field
                                label={t("shortage.quantity")}
                                hint={t("shortage.quantityHint")}
                              >
                                <Input
                                  type="number"
                                  min="0.000001"
                                  step="0.000001"
                                  value={
                                    suggestionQuantities[item.id] ??
                                    item.suggestedQuantity ??
                                    "1"
                                  }
                                  onChange={(e) =>
                                    setSuggestionQuantities((v) => ({
                                      ...v,
                                      [item.id]: e.target.value,
                                    }))
                                  }
                                />
                              </Field>
                              <Button
                                variant="secondary"
                                onClick={() =>
                                  suggest.mutate({
                                    itemId: item.id,
                                    quantity:
                                      suggestionQuantities[item.id] ??
                                      item.suggestedQuantity ??
                                      "1",
                                    unitId: item.unitId,
                                    priority: item.essential
                                      ? "high"
                                      : "normal",
                                    assignedMemberId: null,
                                    notes: t("shortage.automaticNote"),
                                  })
                                }
                                busy={suggest.isPending}
                              >
                                <ShoppingBasket size={14} />
                                {t("shortage.addToList")}
                              </Button>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
            {data.shortages
              .filter((row) => !row.itemId)
              .map((row) => {
                const queued = data.shopping.some(
                  (s) => s.status === "open" && s.shortageId === row.id,
                );
                return (
                  <article key={row.id} className="pantry-shortage">
                    <div className="pantry-shortage-copy">
                      <h3>{row.description ?? t("shortage.unlisted")}</h3>
                      <p>
                        {t("{{date}} · noticed by {{member}}", {
                          date: formatDate(row.occurredOn),
                          member: members.find((m) => m.id === row.memberId)?.name ?? t("fallback.memberUnknown"),
                        })}
                        {row.notes ? ` · ${row.notes}` : ""}
                        {t(" · added {{date}} by {{member}}", { date: formatDate(row.createdAt.slice(0, 10)), member: members.find((m) => m.id === row.createdByMemberId)?.name ?? t("fallback.memberUnknown") })}
                      </p>
                      <span className="pantry-tag">{t("Standalone description")}</span>
                    </div>
                    <div className="pantry-item-actions">
                      <Button
                        variant="secondary"
                        onClick={() => beginAdd(row)}
                        disabled={queued}
                      >
                        <ShoppingBasket size={14} />
                        {queued ? t("shortage.onList") : t("shortage.addToList")}
                      </Button>
                      {queued ? (
                        <span className="pantry-resolution-hint">
                          {t("shortage.autoResolution")}
                        </span>
                      ) : (
                        <Button
                          variant="quiet"
                          onClick={() => resolve.mutate(row.id)}
                          busy={resolve.isPending}
                        >
                          {t("shortage.resolve")}
                        </Button>
                      )}
                    </div>
                  </article>
                );
              })}
          </div>
        ) : (
          <EmptyState
            title={t("shortage.empty.title")}
            body={t("shortage.empty.body")}
            action={<Button onClick={openShortageForm}><Plus size={14} />{t("Registrar falta")}</Button>}
          />
        )}
      </section>
    </PageFrame>
  );
}
