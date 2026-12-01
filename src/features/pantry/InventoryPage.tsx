import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router";
import { ArrowDownToLine, History, Pencil, Plus } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { Field, Input, Select, Textarea } from "../../components/ui/Field";
import { api } from "../../lib/api";
import {
  formatCurrency,
  formatDate,
  formatQuantity,
  todayInTimezone,
} from "../../lib/format";
import { useCatalog, useMembers, useLocalContext } from "../local-context/hooks";
import { catalogEntries, pantryKey, usePantry } from "./hooks";
import {
  EmptyState,
  ErrorMessage,
  PageFrame,
  PantryNav,
  QuickCatalogLinks,
  StateMessage,
} from "./common";
import type { PantryItem } from "./types";
import type { PantryItemHistory } from "../../../shared/pantry";
import type { CatalogEntryView } from "../../../shared/core";
import { EntityFieldsPanel } from "../fields";
import "./pantry.css";

const messageFor = (kind: string, t: (key: string) => string) =>
  ({
    in: t("Entrada registrada no estoque."),
    consume: t("Consumo registrado."),
    loss: t("Perda registrada."),
    adjustment: t("Contagem física atualizada."),
  })[kind] ?? t("Movimento registrado.");

export function PantryInventoryPage() {
  const { t } = useTranslation("pantry");
  const query = usePantry();
  const { data } = query;
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const { data: catalog = [] } = useCatalog();
  const { data: members = [] } = useMembers();
  const { data: localContext } = useLocalContext();
  const active = catalog.filter((row) => !row.archivedAt);
  const categories = catalogEntries("category", active);
  const units = catalogEntries("unit", active);
  const locations = catalogEntries("location", active);
  const [editing, setEditing] = useState<PantryItem | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [tracked, setTracked] = useState(false);
  const [unitId, setUnitId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [unitName, setUnitName] = useState("");
  const currentUnit = editing?.unitId
    ? catalog.find((entry) => entry.id === editing.unitId)
    : undefined;
  const [movementItem, setMovementItem] = useState<PantryItem | null>(null);
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [correction, setCorrection] = useState<
    import("./types").Movement | null
  >(null);
  const [correctionReason, setCorrectionReason] = useState("");
  const createUnit = useMutation({
    mutationFn: (name: string) =>
      api<CatalogEntryView>("/api/catalog", { body: { kind: "unit", name } }),
    onSuccess: async (entry) => {
      setUnitId(entry.id);
      setUnitName("");
      await client.invalidateQueries({ queryKey: ["catalog"] });
    },
  });
  const reactivateUnit = useMutation({
    mutationFn: (id: string) =>
      api<CatalogEntryView>(`/api/catalog/${id}`, {
        method: "PATCH",
        body: { archived: false },
      }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["catalog"] });
    },
  });
  const [selectedItem, setSelectedItem] = useState<string | null>(
    params.get("id"),
  );
  const selected = data?.items.find((item) => item.id === selectedItem) ?? null;
  const editingHasMovements = Boolean(
    editing && data?.movements.some((movement) => movement.itemId === editing.id),
  );
  const historyFilter = (key: string, value: string) =>
    setParams(
      (p) => {
        if (value) p.set(key, value);
        else p.delete(key);
        return p;
      },
      { replace: true },
    );
  const historyQuery = new URLSearchParams();
  for (const key of ["from", "to", "memberId", "categoryId", "storeId"]) {
    const value = params.get(key);
    if (value) historyQuery.set(key, value);
  }
  const history = useQuery({
    queryKey: ["pantry-item-history", selectedItem, historyQuery.toString()],
    queryFn: () =>
      api<PantryItemHistory>(
        `/api/pantry/items/${selectedItem}/history${historyQuery.size ? `?${historyQuery}` : ""}`,
      ),
    enabled: Boolean(selectedItem),
  });
  useEffect(() => {
    const id = params.get("movement");
    if (id)
      document
        .getElementById(`movement-${id}`)
        ?.scrollIntoView({ block: "center" });
  }, [params, data?.movements]);
  const [movementKind, setMovementKind] = useState<
    "in" | "consume" | "loss" | "adjustment"
  >("in");
  const save = useMutation({
    mutationFn: ({ id, body }: { id?: string; body: unknown }) =>
      api<PantryItem>(id ? `/api/pantry/items/${id}` : "/api/pantry/items", {
        method: id ? "PATCH" : "POST",
        body,
      }),
    onSuccess: async () => {
      setShowForm(false);
      setEditing(null);
      setNotice(t("Item salvo no estoque."));
      await Promise.all([
        client.invalidateQueries({ queryKey: pantryKey }),
        client.invalidateQueries({ queryKey: ["catalog"] }),
      ]);
    },
  });
  const move = useMutation({
    mutationFn: (body: unknown) => api("/api/pantry/movements", { body }),
    onSuccess: async (_result, vars) => {
      const kind = (vars as { kind: string }).kind;
      setMovementItem(null);
      setNotice(messageFor(kind, t));
      await client.invalidateQueries({ queryKey: pantryKey });
    },
  });
  const cancelMovement = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      api(`/api/pantry/movements/${id}/cancel`, {
        method: "POST",
        body: { reason },
      }),
    onSuccess: async () => {
      setCorrection(null);
      await client.invalidateQueries({ queryKey: pantryKey });
    },
  });
  const replaceMovement = useMutation({
    mutationFn: ({
      id,
      reason,
      replacement,
    }: {
      id: string;
      reason: string;
      replacement: unknown;
    }) =>
      api(`/api/pantry/movements/${id}/replace`, {
        method: "POST",
        body: { reason, replacement },
      }),
    onSuccess: async () => {
      setCorrection(null);
      setNotice(t("Movimento corrigido; o saldo foi recalculado."));
      await client.invalidateQueries({ queryKey: pantryKey });
    },
  });
  const items = useMemo(
    () =>
      (data?.items ?? []).filter((item) =>
        item.name
          .toLocaleLowerCase("pt-BR")
          .includes(search.toLocaleLowerCase("pt-BR")),
      ),
    [data?.items, search],
  );
  const openNew = () => {
    setEditing(null);
    setTracked(false);
    setUnitId("");
    setCategoryId("");
    setUnitName("");
    setShowForm(true);
  };
  const submitItem = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const conversionUnitId = String(form.get("conversionUnitId") ?? "");
    const conversionFactor = String(form.get("conversionFactor") ?? "");
    const conversions =
      conversionUnitId && conversionFactor
        ? [{ unitId: conversionUnitId, factor: conversionFactor }]
        : (editing?.conversions ?? []);
    const preserveMovementLinks = Boolean(editing && editingHasMovements && !tracked);
    const body = {
      name: String(form.get("name")).trim(),
      categoryId: categoryId || null,
      locationId: String(form.get("locationId")) || null,
      notes: String(form.get("notes")) || null,
      tracked,
      essential: tracked
        ? form.get("essential") === "on"
        : editing?.essential ?? false,
      occasionalZeroAlert: tracked
        ? form.get("occasionalZeroAlert") === "on"
        : editing?.occasionalZeroAlert ?? false,
      lowThreshold: tracked
        ? String(form.get("lowThreshold")) || null
        : editing?.lowThreshold ?? null,
      targetQuantity: tracked
        ? String(form.get("targetQuantity")) || null
        : editing?.targetQuantity ?? null,
      ...(!preserveMovementLinks && {
        unitId: tracked ? unitId || null : editing?.unitId ?? null,
        conversions: tracked ? conversions : editing?.conversions ?? [],
      }),
    };
    save.mutate({ id: editing?.id, body });
  };
  const submitMovement = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const kind = String(form.get("kind")) as
      "in" | "consume" | "loss" | "adjustment";
    move.mutate({
      itemId: movementItem?.id,
      kind,
      quantity: String(form.get("quantity")),
      unitId: String(form.get("unitId")),
      occurredOn: String(form.get("occurredOn")),
      memberId: String(form.get("memberId")) || null,
      notes: String(form.get("notes")) || null,
    });
  };
  return (
    <PageFrame
      title={t("Estoque")}
      description="Acompanhe saldos, receba alertas e registre cada entrada, consumo ou contagem física."
      actions={
        <Button onClick={openNew}>
          <Plus size={15} />
          {t("Novo item")}</Button>
      }
    >
      <PantryNav current="estoque" />
      {notice && <StateMessage>{notice}</StateMessage>}
      <ErrorMessage error={query.error} />
      <ErrorMessage error={save.error} />
      <ErrorMessage error={move.error} />
      <ErrorMessage error={cancelMovement.error ?? replaceMovement.error} />
      <QuickCatalogLinks />
      {(showForm || editing) && (
        <form className="pantry-form pantry-item-form" onSubmit={submitItem}>
          <div className="pantry-form-title">
            <div>
                  <h2>{t(editing ? "inventory.title.edit" : "inventory.title.create")}</h2>
              <p>
                {t("Cadastre pelo nome. Categoria é opcional; controle de saldo pode ser ativado quando você precisar acompanhar quantidades.")}</p>
            </div>
            <Button
              variant="quiet"
              onClick={() => {
                setShowForm(false);
                setEditing(null);
                setTracked(false);
                setUnitId("");
                setCategoryId("");
                setUnitName("");
              }}
            >
              {t("Fechar")}</Button>
          </div>
          <div className="pantry-form-grid">
            <Field label={t("Nome")}>
              <Input
                name="name"
                defaultValue={editing?.name}
                required
                autoFocus
                placeholder={t("Ex.: Arroz")}
              />
            </Field>
            <Field label={t("Categoria")}>
              <Select
                name="categoryId"
                value={categoryId}
                onChange={(event) => setCategoryId(event.target.value)}
              >
                <option value="">{t("Sem categoria")}</option>
                {editing?.categoryId &&
                  !categories.some((row) => row.id === editing.categoryId) && (
                    <option value={editing.categoryId} disabled>
                      {catalog.find((row) => row.id === editing.categoryId)?.name ?? t("fallback.category")} {t("(arquivada)")}</option>
                  )}
                {categories.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </Select>
            </Field>
            {tracked && (
              <Field label={t("Unidade de controle")}>
                <Select
                  name="unitId"
                  value={unitId}
                  onChange={(event) => setUnitId(event.target.value)}
                  required
                >
                  <option value="">{t("Escolha uma unidade")}</option>
                  {editing?.unitId &&
                    !units.some((row) => row.id === editing.unitId) && (
                      <option value={editing.unitId} disabled>
                        {catalog.find((row) => row.id === editing.unitId)?.name ?? t("fallback.unit")} {t("(arquivada)")}</option>
                    )}
                  {units.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            {tracked && currentUnit?.archivedAt && (
              <div className="pantry-archived-unit" role="group" aria-label={t("Unidade arquivada")}>
                <p>
                  {t("inventory.archivedUnit.message", { unit: currentUnit.name })}</p>
                {reactivateUnit.error && <ErrorMessage error={reactivateUnit.error} />}
                <Button
                  variant="secondary"
                  busy={reactivateUnit.isPending}
                  onClick={() => reactivateUnit.mutate(currentUnit.id)}
                >
                  {t("inventory.archivedUnit.reactivate", { unit: currentUnit.name })}
                </Button>
              </div>
            )}
            <Field label={t("Local (opcional)")}>
              <Select
                name="locationId"
                defaultValue={editing?.locationId ?? ""}
              >
                <option value="">{t("Sem local definido")}</option>
                {locations.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </Select>
            </Field>
            {tracked && (
              <>
            <Field
              label={t("Limite de estoque baixo")}
              hint={t("Avise quando o saldo chegar a este valor.")}
            >
              <Input
                name="lowThreshold"
                type="number"
                min="0"
                step="0.000001"
                defaultValue={editing?.lowThreshold ?? ""}
              />
            </Field>
            <Field label={t("Saldo-alvo para reposição")}>
              <Input
                name="targetQuantity"
                type="number"
                min="0"
                step="0.000001"
                defaultValue={editing?.targetQuantity ?? ""}
              />
            </Field>
              </>
            )}
          </div>
          <div className="pantry-checks">
            <label>
              <input
                type="checkbox"
                checked={tracked}
                onChange={(event) => setTracked(event.target.checked)}
              />{" "}
              {t("Controlar saldo")}</label>
            {tracked && <label>
              <input
                name="essential"
                type="checkbox"
                defaultChecked={editing?.essential ?? false}
              />{" "}
              {t("Essencial")}</label>}
            {tracked && <label>
              <input
                name="occasionalZeroAlert"
                type="checkbox"
                defaultChecked={editing?.occasionalZeroAlert ?? false}
              />{" "}
              {t("Avisar se ocasional zerar")}</label>}
          </div>
          {!tracked && editingHasMovements && (
            <p className="pantry-message" role="status">
              {t("O saldo ficará oculto. A unidade e as conversões serão mantidas para preservar o histórico e permitir reativar o controle depois.")}</p>
          )}
          {tracked && !editingHasMovements && (
            <div className="pantry-inline-unit">
              {createUnit.error && <ErrorMessage error={createUnit.error} />}
              <Field label={t("Criar unidade sem sair do formulário")}>
                <Input
                  value={unitName}
                  onChange={(event) => setUnitName(event.target.value)}
                  maxLength={120}
                  placeholder={t("Ex.: pacote, litro, unidade")}
                />
              </Field>
              <Button
                variant="secondary"
                disabled={!unitName.trim() || createUnit.isPending}
                busy={createUnit.isPending}
                onClick={() => createUnit.mutate(unitName.trim())}
              >
                {t("Criar unidade")}</Button>
            </div>
          )}
          <details className="pantry-advanced">
            <summary>{t("Conversão de unidade e observações")}</summary>
            <div className="pantry-form-grid">
              {tracked && <>
              <Field label={t("Unidade alternativa")}>
                <Select
                  name="conversionUnitId"
                  defaultValue={editing?.conversions[0]?.unitId ?? ""}
                >
                  <option value="">{t("Sem conversão")}</option>
                  {units
                    .filter((x) => x.id !== editing?.unitId)
                    .map((row) => (
                      <option key={row.id} value={row.id}>
                        {row.name}
                      </option>
                    ))}
                </Select>
              </Field>
              <Field
                label={t("Equivalência na unidade de controle")}
                hint={t("Ex.: pacote de 6 unidades = 6.")}
              >
                <Input
                  name="conversionFactor"
                  type="number"
                  min="0.000001"
                  step="0.000001"
                  defaultValue={editing?.conversions[0]?.factor ?? ""}
                />
              </Field>
              </>}
              <Field label={t("Observações")}>
                <Textarea
                  name="notes"
                  defaultValue={editing?.notes ?? ""}
                  placeholder={t("Detalhes úteis para a casa")}
                />
              </Field>
            </div>
          </details>
          <Button type="submit" busy={save.isPending}>
            {t(editing ? "inventory.form.save" : tracked ? "inventory.form.addToStock" : "inventory.form.create")}
          </Button>
        </form>
      )}
      {movementItem && (
        <form
          className="pantry-form pantry-movement-form"
          onSubmit={submitMovement}
        >
          <div className="pantry-form-title">
            <div>
              <h2>{t("inventory.movement.title", { name: movementItem.name })}</h2>
              <p>
                {t("inventory.movement.currentBalance", { balance: movementItem.balance == null ? "—" : formatQuantity(movementItem.balance) })}{" "}
                {catalog.find((row) => row.id === movementItem.unitId)?.name}
              </p>
            </div>
            <Button variant="quiet" onClick={() => setMovementItem(null)}>
              {t("Fechar")}</Button>
          </div>
          <div className="pantry-form-grid">
            <Field label={t("Tipo de movimento")}>
              <Select
                name="kind"
                value={movementKind}
                onChange={(event) =>
                  setMovementKind(event.target.value as typeof movementKind)
                }
              >
                <option value="in">{t("Entrada")}</option>
                <option value="consume">{t("Consumo")}</option>
                <option value="loss">{t("Perda")}</option>
                <option value="adjustment">{t("Ajuste por contagem")}</option>
              </Select>
            </Field>
            <Field
              label={
                movementKind === "adjustment" ? t("inventory.movement.countedBalance") : t("Quantidade")
              }
              hint={
                movementKind === "adjustment"
                  ? t("inventory.movement.countedBalanceHint")
                  : t("inventory.movement.quantityHint")
              }
            >
              <Input
                name="quantity"
                type="number"
                min={movementKind === "adjustment" ? "0" : "0.000001"}
                step="0.000001"
                required
                autoFocus
              />
            </Field>
            <Field label={t("Unidade")}>
              <Select name="unitId" defaultValue={movementItem.unitId ?? ""}>
                {[
                  movementItem.unitId,
                  ...movementItem.conversions.map((x) => x.unitId),
                ].filter((id): id is string => id !== null).map((id) => (
                  <option key={id} value={id}>
                    {catalog.find((row) => row.id === id)?.name ?? t("fallback.unit")}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t("Data efetiva")}>
              <Input
                name="occurredOn"
                type="date"
                defaultValue={todayInTimezone(localContext?.context?.timezone)}
                required
              />
            </Field>
            <Field label={t("Responsável")}>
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
            <Field
              label={t("Motivo ou observação")}
              hint={
                movementKind === "adjustment"
                  ? t("inventory.movement.adjustmentRequired")
                  : t("inventory.movement.optionalHint")
              }
            >
              <Input name="notes" required={movementKind === "adjustment"} />
            </Field>
          </div>
          <Button type="submit" busy={move.isPending}>
            {t("Registrar movimento")}</Button>
        </form>
      )}
      {correction && (
        <form
          className="pantry-form"
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const reason = correctionReason.trim();
            if (!reason) return;
            const replacement = {
              itemId: correction.itemId,
              kind: String(form.get("kind")),
              quantity: String(form.get("quantity")),
              unitId: String(form.get("unitId")),
              occurredOn: String(form.get("occurredOn")),
              memberId: String(form.get("memberId")) || null,
              notes: String(form.get("notes")) || null,
            };
            replaceMovement.mutate({ id: correction.id, reason, replacement });
          }}
        >
          <h2>{t("Corrigir movimento")}</h2>
          <p>
            {t("O movimento original será cancelado e outro será registrado junto com o motivo.")}</p>
          <div className="pantry-form-grid">
            <Field label={t("Tipo")}>
              <Select name="kind" defaultValue={correction.kind}>
                <option value="in">{t("Entrada")}</option>
                <option value="consume">{t("Consumo")}</option>
                <option value="loss">{t("Perda")}</option>
                <option value="adjustment">{t("Ajuste")}</option>
              </Select>
            </Field>
            <Field label={t("Quantidade ou saldo contado")}>
              <Input
                name="quantity"
                type="number"
                min="0"
                step="0.000001"
                defaultValue={correction.quantity}
                required
              />
            </Field>
            <Field label={t("Unidade")}>
              <Select name="unitId" defaultValue={correction.unitId}>
                {[
                  ...new Set([
                    correction.unitId,
                    ...(data?.items
                      .find((i) => i.id === correction.itemId)
                      ?.conversions.map((c) => c.unitId) ?? []),
                  ]),
                ].map((id) => (
                  <option key={id} value={id}>
                    {catalog.find((x) => x.id === id)?.name ?? id}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t("Data efetiva")}>
              <Input
                name="occurredOn"
                type="date"
                defaultValue={correction.occurredOn}
                required
              />
            </Field>
            <Field label={t("Responsável")}>
              <Select name="memberId" defaultValue={correction.memberId}>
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
              <Input name="notes" defaultValue={correction.notes ?? ""} />
            </Field>
            <Field label={t("Motivo da correção")}>
              <Input
                value={correctionReason}
                onChange={(e) => setCorrectionReason(e.target.value)}
                required
              />
            </Field>
          </div>
          <Button type="submit" busy={replaceMovement.isPending}>
            {t("Confirmar correção")}</Button>
          <Button
            type="button"
            variant="quiet"
            onClick={() => setCorrection(null)}
          >
            {t("Voltar")}</Button>
        </form>
      )}
      {selected && (
        <section className="pantry-form" aria-labelledby="item-detail-title">
          <div className="pantry-form-title">
            <div>
              <h2 id="item-detail-title">{selected.name}</h2>
              <p>
                {selected.tracked ? (
                  <>
                    {selected.balance == null
                      ? t("inventory.balance.unavailable")
                      : t("inventory.balance.current", { balance: formatQuantity(selected.balance) })}{" "}
                    {selected.balance != null
                      ? catalog.find((x) => x.id === selected.unitId)?.name
                      : ""} ·{" "}
                  </>
                ) : (
                  t("inventory.balance.untracked")
                )}
                {catalog.find((x) => x.id === selected.categoryId)?.name ??
                  t("Sem categoria")}
              </p>
            </div>
            <Button
              variant="quiet"
              onClick={() => {
                setSelectedItem(null);
                setParams(
                  (p) => {
                    p.delete("id");
                    return p;
                  },
                  { replace: true },
                );
              }}
            >
              {t("Fechar detalhe")}</Button>
          </div>
          <EntityFieldsPanel scope="item" recordId={selected.id} />
          <div
            className="pantry-form-grid"
            role="group"
            aria-label={t("Filtros das compras do item")}
          >
            <Field label={t("De")}>
              <Input
                type="date"
                value={params.get("from") ?? ""}
                onChange={(e) => historyFilter("from", e.target.value)}
              />
            </Field>
            <Field label={t("Até")}>
              <Input
                type="date"
                value={params.get("to") ?? ""}
                onChange={(e) => historyFilter("to", e.target.value)}
              />
            </Field>
            <Field label={t("Comprador")}>
              <Select
                value={params.get("memberId") ?? ""}
                onChange={(e) => historyFilter("memberId", e.target.value)}
              >
                <option value="">{t("Todas as pessoas")}</option>
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t("Categoria")}>
              <Select
                value={params.get("categoryId") ?? ""}
                onChange={(e) => historyFilter("categoryId", e.target.value)}
              >
                <option value="">{t("Todas as categorias")}</option>
                {catalog
                  .filter((x) => x.kind === "category")
                  .map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
              </Select>
            </Field>
            <Field label={t("Loja")}>
              <Select
                value={params.get("storeId") ?? ""}
                onChange={(e) => historyFilter("storeId", e.target.value)}
              >
                <option value="">{t("Todas as lojas")}</option>
                {catalog
                  .filter((x) => x.kind === "store")
                  .map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
              </Select>
            </Field>
          </div>
          <div className="pantry-section-heading">
            <div>
              <h3>{t("Compras vinculadas")}</h3>
              <p>
                {t("Última compra efetiva e comparação de preço na unidade de controle.")}</p>
            </div>
          </div>
          {history.isLoading ? (
            <p>{t("Carregando compras…")}</p>
          ) : history.isError ? (
            <p role="alert">
              {t("Não foi possível carregar o histórico do item. Atualize para tentar novamente.")}</p>
          ) : (
            <>
              {history.data?.lastPurchase && (
                <p>
                  {t("Última:")}{formatDate(history.data.lastPurchase.occurredOn)} ·{" "}
                  {history.data.lastPurchase.lineCents == null
                    ? t("Sem valor informado")
                    : formatCurrency(history.data.lastPurchase.lineCents / 100)}
                  {history.data.lastPurchase.unitPriceCents == null
                    ? ""
                    : ` · ${t("inventory.unitPrice", { price: formatCurrency(history.data.lastPurchase.unitPriceCents / 100), unit: catalog.find((x) => x.id === history.data?.lastPurchase?.baseUnitId)?.name ?? t("fallback.unit") })}`}
                </p>
              )}
              <div className="pantry-history-list">
                {(history.data?.purchases ?? []).map((p) => (
                  <div key={p.lineId}>
                    {(() => {
                      const purchase = data?.purchases.find(
                        (x) => x.id === p.purchaseId,
                      );
                      return (
                        <>
                          <strong>
                            {formatDate(p.occurredOn)}
                            {p.cancelledAt ? ` · ${t("shopping.purchase.cancelled")}` : ""}
                          </strong>
                          <span>
                            {formatQuantity(p.quantity)}{" "}
                            {catalog.find((x) => x.id === p.unitId)?.name ?? ""}{" "}
                            ·{" "}
                            {p.lineCents == null
                              ? t("Sem valor")
                              : formatCurrency(p.lineCents / 100)}
                            {p.unitPriceCents == null
                              ? ""
                              : ` · ${t("inventory.unitPrice", { price: formatCurrency(p.unitPriceCents / 100), unit: catalog.find((x) => x.id === p.baseUnitId)?.name ?? t("fallback.unit") })}`}
                          </span>
                          <span>
                            {members.find((m) => m.id === p.buyerMemberId)
                              ?.name ?? t("shopping.purchase.buyerUnknown")}{" "}
                            {t("inventory.purchase.effectiveDate", { date: formatDate(p.occurredOn) })} ·{" "}
                            {t("inventory.purchase.createdBy", {
                              date: purchase?.createdAt
                                ? formatDate(purchase.createdAt.slice(0, 10))
                                : t("shopping.purchase.notProvided"),
                              name: members.find((m) => m.id === p.createdByMemberId)?.name ?? t("fallback.memberUnknown"),
                            })}{" "}
                            {purchase?.payerMemberId
                              ? `· ${t("shopping.purchase.payer", { name: members.find((m) => m.id === purchase.payerMemberId)?.name ?? t("shopping.purchase.payerUnknown") })} · `
                              : ""}
                            ·{" "}
                            {catalog.find((x) => x.id === p.storeId)?.name ??
                              t("shopping.purchase.storeUnknown")}
                            {p.cancellationReason
                              ? ` · ${t("shopping.purchase.cancelReason", { reason: p.cancellationReason })}`
                              : ""}
                          </span>
                        </>
                      );
                    })()}
                  </div>
                ))}
              </div>
            </>
          )}
        </section>
      )}
      <section className="pantry-list-section">
        <div className="pantry-section-heading">
          <div>
            <h2>{t("Itens cadastrados")}</h2>
            <p>
              {t("inventory.itemCount", { count: items.length })} {t("inventory.header.detail")}</p>
          </div>
          <Field label={t("Buscar item")}>
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("Nome do item")}
            />
          </Field>
        </div>
        {query.isLoading ? (
          <p className="empty-line">{t("Carregando estoque…")}</p>
        ) : items.length ? (
          <div className="pantry-items">
            {items.map((item) => {
              const unit =
                catalog.find((row) => row.id === item.unitId)?.name ??
                t("fallback.unit");
              const category =
                catalog.find((row) => row.id === item.categoryId)?.name ??
                t("Sem categoria");
              const list =
                data?.shopping.filter(
                  (row) => row.status === "open" && row.itemId === item.id,
                ) ?? [];
              return (
                <article
                  key={item.id}
                  className={`pantry-item ${item.tracked && item.alert ? "has-alert" : ""}`}
                >
                  <div className="pantry-item-main">
                    <div className="pantry-item-title">
                      <h3>{item.name}</h3>
                      {item.tracked && item.alert && (
                        <span className={`pantry-alert ${item.alert}`}>
                          {item.alert === "out"
                            ? t("Sem estoque")
                            : t("Estoque baixo")}
                        </span>
                      )}
                    </div>
                    <p>
                      {category}
                      {item.locationId
                        ? ` · ${catalog.find((row) => row.id === item.locationId)?.name ?? t("fallback.locationArchived")}`
                        : ""}{" "}
                      {item.tracked
                        ? ` · ${item.essential ? t("Essencial") : t("Ocasional")}`
                        : ""}
                      {list.length ? ` · ${t("inventory.shoppingCount", { count: list.length })}` : ""}
                    </p>
                  </div>
                  <div className="pantry-balance">
                    <strong>
                      {!item.tracked
                        ? t("inventory.balance.untracked")
                        : item.balance == null
                          ? t("inventory.balance.unavailable")
                          : formatQuantity(item.balance)}
                    </strong>
                    {item.tracked && item.balance != null && item.unitId && <span>{unit}</span>}
                  </div>
                  <div className="pantry-item-actions">
                    <Button
                      variant="quiet"
                      onClick={() => {
                        setSelectedItem(item.id);
                        setParams(
                          (p) => {
                            p.set("id", item.id);
                            return p;
                          },
                          { replace: true },
                        );
                      }}
                      aria-label={t("Details for {{name}}", { name: item.name })}
                    >
                      {t("Detalhes")}</Button>
                    {item.tracked && item.unitId && (
                      <Button
                        variant="secondary"
                        onClick={() => {
                          setMovementKind("in");
                          setMovementItem(item);
                        }}
                        aria-label={t("Record a stock movement for {{name}}", { name: item.name })}
                      >
                        <ArrowDownToLine size={14} />
                        {t("Movimento")}</Button>
                    )}
                    <Button
                      variant="quiet"
                      onClick={() => {
                        setEditing(item);
                        setTracked(item.tracked);
                        setUnitId(item.unitId ?? "");
                        setCategoryId(item.categoryId ?? "");
                        setUnitName("");
                        setShowForm(true);
                      }}
                      aria-label={t("Edit {{name}}", { name: item.name })}
                    >
                      <Pencil size={14} />
                      {t("Editar")}</Button>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <EmptyState
            title={t("Nenhum item encontrado")}
            body={
              search
                ? t("inventory.empty.search")
                : t("inventory.empty.body")
            }
            action={
              !search && (
                <Button onClick={openNew}>
                  <Plus size={14} />
                  {t("Cadastrar item")}</Button>
              )
            }
          />
        )}
      </section>
      {data?.movements.length ? (
        <details className="pantry-history">
          <summary>
            <History size={15} />
            {t("inventory.history.movements", { count: data.movements.length })}
          </summary>
          <div className="pantry-history-list">
            {data.movements.slice(0, 30).map((row) => (
              <div key={row.id} id={`movement-${row.id}`}>
                <strong>
                  {data.items.find((item) => item.id === row.itemId)?.name ??
                    t("Item arquivado")}
                </strong>
                <span>
                  {t("inventory.history.quantity", {
                    kind: row.kind === "in"
                      ? t("Entrada")
                      : row.kind === "consume"
                        ? t("Consumo")
                        : row.kind === "loss"
                          ? t("Perda")
                          : t("Ajuste"),
                    quantity: formatQuantity(row.quantity),
                    unit: catalog.find((x) => x.id === row.unitId)?.name ?? t("fallback.unit"),
                  })}
                </span>
                <span>
                  {t("inventory.history.occurredBy", { date: formatDate(row.occurredOn), member: members.find((m) => m.id === row.memberId)?.name ?? t("fallback.memberUnknown") })}
                  {row.notes ? ` · ${row.notes}` : ""}
                  {` · ${t("inventory.history.createdBy", { date: formatDate(row.createdAt.slice(0, 10)), member: members.find((m) => m.id === row.createdByMemberId)?.name ?? t("fallback.memberUnknown") })}`}
                </span>
                <div className="pantry-item-actions">
                  {row.cancelledAt ? (
                    <span>{t("Cancelado")}</span>
                  ) : row.purchaseId ? (
                    <span>{t("Compra vinculada")}</span>
                  ) : (
                    <>
                      <Button
                        variant="quiet"
                        onClick={() => {
                          setCorrection(row);
                          setCorrectionReason("");
                        }}
                      >
                        {t("Corrigir")}</Button>
                      <Button
                        variant="quiet"
                        onClick={() => {
                          const reason = window.prompt(t("inventory.history.cancelPrompt"));
                          if (reason?.trim())
                            cancelMovement.mutate({
                              id: row.id,
                              reason: reason.trim(),
                            });
                        }}
                      >
                        {t("Cancelar")}</Button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </details>
      ) : null}
    </PageFrame>
  );
}
