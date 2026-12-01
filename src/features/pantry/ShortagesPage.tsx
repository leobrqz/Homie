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
  const [adding, setAdding] = useState<Shortage | null>(null);
  const [suggestionQuantities, setSuggestionQuantities] = useState<
    Record<string, string>
  >({});
  const shortageHistory = useQuery({
    queryKey: ["pantry-shortage-history"],
    queryFn: () => api<Shortage[]>("/api/pantry/shortages/history"),
  });
  const historyView = params.get("view") === "historico";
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
      setNotice(t("Falta registrada."));
      await client.invalidateQueries({ queryKey: pantryKey });
    },
  });
  const add = useMutation({
    mutationFn: (body: unknown) =>
      api<Shopping>("/api/pantry/shopping", { body }),
    onSuccess: async () => {
      setAdding(null);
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
    const itemId = String(form.get("itemId") ?? "");
    create.mutate({
      itemId: itemId || null,
      description: itemId ? undefined : String(form.get("description")).trim(),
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
      unitId: String(form.get("unitId")) || null,
      priority: String(form.get("priority")),
      assignedMemberId: String(form.get("assignedMemberId")) || null,
      notes: String(form.get("notes")) || null,
    });
  }
  return (
    <PageFrame
      title={t("Faltas")}
      description={t("Registre o que está faltando, vincule ao catálogo quando possível e encaminhe para a lista de compras.")}
    >
      <PantryNav current="faltas" />
      {notice && <StateMessage>{notice}</StateMessage>}
      <ErrorMessage error={query.error ?? shortageHistory.error} />
      <ErrorMessage
        error={create.error ?? add.error ?? resolve.error ?? suggest.error}
      />
      <QuickCatalogLinks />
      <form className="pantry-form" onSubmit={submitShortage}>
        <div className="pantry-form-title">
          <div>
            <h2>{t("Registrar falta")}</h2>
            <p>
              {t("Use o catálogo para relacionar saldo e reposições; descrições avulsas também são aceitas.")}
            </p>
          </div>
        </div>
        <div className="pantry-form-grid">
          <Field label={t("Item do catálogo")}>
            <Select name="itemId" defaultValue="">
              <option value="">{t("Falta avulsa")}</option>
              {(data?.items ?? []).map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label={t("Descrição avulsa")}
            hint={t("Preencha quando o item ainda não estiver cadastrado.")}
          >
            <Input name="description" placeholder={t("Ex.: detergente neutro")} />
          </Field>
          <Field label={t("Data da falta")}>
            <Input
              name="occurredOn"
              type="date"
              defaultValue={todayInTimezone(localContext?.context?.timezone)}
              required
            />
          </Field>
          <Field label={t("Quem percebeu")}>
            <Select
              name="memberId"
              defaultValue={localContext?.context?.memberId ?? ""}
            >
              <option value="">{t("Pessoa conectada")}</option>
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
            <Input name="notes" placeholder={t("Onde ou quando foi percebida")} />
          </Field>
        </div>
        <Button type="submit" busy={create.isPending}>
          <Plus size={15} />
          {t("Registrar falta")}
        </Button>
      </form>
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
            <Button variant="quiet" onClick={() => setAdding(null)}>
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
            <Field label={t("Unidade")}>
              <Select
                name="unitId"
                defaultValue={
                  adding.itemId
                    ? (data?.items.find((i) => i.id === adding.itemId)
                        ?.unitId ?? "")
                    : ""
                }
              >
                <option value="">{t("Sem unidade")}</option>
                {availableUnits.map((unit) => (
                  <option key={unit.id} value={unit.id}>
                    {unit.name}
                  </option>
                ))}
              </Select>
            </Field>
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
        {historyView ? (
          <div className="pantry-history-list">
            {(shortageHistory.data ?? [])
              .filter((row) => row.resolvedAt)
              .map((row) => (
                <div id={`shortage-${row.id}`} key={row.id}>
                  <strong>
                    {row.itemId
                      ? data?.items.find((i) => i.id === row.itemId)?.name
                      : row.description}
                  </strong>
                  <span>
                    {t("Shortage on {{date}} · noticed by {{member}}", {
                      date: formatDate(row.occurredOn),
                      member: members.find((m) => m.id === row.memberId)?.name ?? t("Unknown household member"),
                    })}
                  </span>
                  <span>
                    {t("Added {{createdDate}} by {{creator}} · resolved {{resolvedDate}} by {{resolver}}", {
                      createdDate: formatDate(row.createdAt.slice(0, 10)),
                      creator: members.find((m) => m.id === row.createdByMemberId)?.name ?? t("Unknown household member"),
                      resolvedDate: row.resolvedAt ? formatDate(row.resolvedAt.slice(0, 10)) : "—",
                      resolver: members.find((m) => m.id === row.resolvedByMemberId)?.name ?? "—",
                    })}
                  </span>
                </div>
              ))}
          </div>
        ) : query.isLoading ? (
          <p className="empty-line">{t("Loading shortages…")}</p>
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
                          <>{t("Balance")}: {formatQuantity(item.balance)}{" "}
                            {catalog.find((row) => row.id === item.unitId)?.name ?? ""}</>
                        ) : (
                          t("Balance is not tracked")
                        )}
                        {item.tracked && item.alert && (
                          <span className={`pantry-alert ${item.alert}`}>
                            {item.alert === "out"
                              ? t("Out of stock")
                              : t("Low stock")}
                          </span>
                        )}
                        {pending.length > 0 && (
                          <span className="pantry-tag">
                            {t("{{count}} pending on the shopping list", { count: pending.length })}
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
                                member: members.find((m) => m.id === row.memberId)?.name ?? t("Unknown household member"),
                              })}{row.notes ? ` · ${row.notes}` : ""}
                            </span>
                            <div className="pantry-item-actions">
                              <Button
                                variant="secondary"
                                onClick={() => setAdding(row)}
                                disabled={queued}
                              >
                                <ShoppingBasket size={14} />
                                {queued ? t("On the list") : t("Add to shopping list")}
                              </Button>
                              {queued ? (
                                <span className="pantry-resolution-hint">
                                  {t("This shortage will be resolved when the purchase is confirmed.")}
                                </span>
                              ) : (
                                <Button
                                  variant="quiet"
                                  onClick={() => resolve.mutate(row.id)}
                                  busy={resolve.isPending}
                                >
                                  {t("Mark as resolved")}
                                </Button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                      {item.tracked && item.alert && item.unitId && (
                        <div className="pantry-shortage-detail">
                          <span>
                            {t("Suggested restock")}: {" "}
                            {item.essential
                              ? t("Essential · high priority")
                              : t("Occasional item")}
                          </span>
                          {pending.length ? (
                            <span className="pantry-resolution-hint">
                              {t("An open shopping item already exists for this product; no duplicate was added.")}
                            </span>
                          ) : (
                            <>
                              <Field
                                label={t("Suggested quantity")}
                                hint={t("Target balance minus current balance. You can adjust it before adding.")}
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
                                    notes: t("Automatic restock suggestion"),
                                  })
                                }
                                busy={suggest.isPending}
                              >
                                <ShoppingBasket size={14} />
                                {t("Add to shopping list")}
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
                      <h3>{row.description ?? t("Unlisted shortage")}</h3>
                      <p>
                        {t("{{date}} · noticed by {{member}}", {
                          date: formatDate(row.occurredOn),
                          member: members.find((m) => m.id === row.memberId)?.name ?? t("Unknown household member"),
                        })}
                        {row.notes ? ` · ${row.notes}` : ""}
                        {t(" · added {{date}} by {{member}}", { date: formatDate(row.createdAt.slice(0, 10)), member: members.find((m) => m.id === row.createdByMemberId)?.name ?? t("Unknown household member") })}
                      </p>
                      <span className="pantry-tag">{t("Standalone description")}</span>
                    </div>
                    <div className="pantry-item-actions">
                      <Button
                        variant="secondary"
                        onClick={() => setAdding(row)}
                        disabled={queued}
                      >
                        <ShoppingBasket size={14} />
                        {queued ? t("On the list") : t("Add to shopping list")}
                      </Button>
                      {queued ? (
                        <span className="pantry-resolution-hint">
                          {t("This shortage will be resolved when the purchase is confirmed.")}
                        </span>
                      ) : (
                        <Button
                          variant="quiet"
                          onClick={() => resolve.mutate(row.id)}
                          busy={resolve.isPending}
                        >
                          {t("Mark as resolved")}
                        </Button>
                      )}
                    </div>
                  </article>
                );
              })}
          </div>
        ) : (
          <EmptyState
            title={t("No shortages or alerts")}
            body={t("Alerts appear here alongside shortages for the same item. Record a shortage when you notice something that needs restocking.")}
          />
        )}
      </section>
    </PageFrame>
  );
}
