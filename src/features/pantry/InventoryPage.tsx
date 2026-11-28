import { useEffect, useMemo, useState } from "react";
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

const messageFor = (kind: string) =>
  ({
    in: "Entrada registrada no estoque.",
    consume: "Consumo registrado.",
    loss: "Perda registrada.",
    adjustment: "Contagem física atualizada.",
  })[kind] ?? "Movimento registrado.";

export function PantryInventoryPage() {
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
      setNotice("Item salvo no estoque.");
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
      setNotice(messageFor(kind));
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
      setNotice("Movimento corrigido; o saldo foi recalculado.");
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
      title="Estoque"
      description="Acompanhe saldos, receba alertas e registre cada entrada, consumo ou contagem física."
      actions={
        <Button onClick={openNew}>
          <Plus size={15} />
          Novo item
        </Button>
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
              <h2>{editing ? "Editar item" : "Novo item"}</h2>
              <p>
                Cadastre pelo nome. Categoria é opcional; controle de saldo pode
                ser ativado quando você precisar acompanhar quantidades.
              </p>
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
              Fechar
            </Button>
          </div>
          <div className="pantry-form-grid">
            <Field label="Nome">
              <Input
                name="name"
                defaultValue={editing?.name}
                required
                autoFocus
                placeholder="Ex.: Arroz"
              />
            </Field>
            <Field label="Categoria">
              <Select
                name="categoryId"
                value={categoryId}
                onChange={(event) => setCategoryId(event.target.value)}
              >
                <option value="">Sem categoria</option>
                {editing?.categoryId &&
                  !categories.some((row) => row.id === editing.categoryId) && (
                    <option value={editing.categoryId} disabled>
                      {catalog.find((row) => row.id === editing.categoryId)?.name ?? "Categoria"} (arquivada)
                    </option>
                  )}
                {categories.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </Select>
            </Field>
            {tracked && (
              <Field label="Unidade de controle">
                <Select
                  name="unitId"
                  value={unitId}
                  onChange={(event) => setUnitId(event.target.value)}
                  required
                >
                  <option value="">Escolha uma unidade</option>
                  {editing?.unitId &&
                    !units.some((row) => row.id === editing.unitId) && (
                      <option value={editing.unitId} disabled>
                        {catalog.find((row) => row.id === editing.unitId)?.name ?? "Unidade"} (arquivada)
                      </option>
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
              <div className="pantry-archived-unit" role="group" aria-label="Unidade arquivada">
                <p>
                  A unidade “{currentUnit.name}” está arquivada. Reative a mesma
                  unidade para voltar a controlar o saldo sem alterar o histórico.
                </p>
                {reactivateUnit.error && <ErrorMessage error={reactivateUnit.error} />}
                <Button
                  variant="secondary"
                  busy={reactivateUnit.isPending}
                  onClick={() => reactivateUnit.mutate(currentUnit.id)}
                >
                  Reativar unidade “{currentUnit.name}”
                </Button>
              </div>
            )}
            <Field label="Local (opcional)">
              <Select
                name="locationId"
                defaultValue={editing?.locationId ?? ""}
              >
                <option value="">Sem local definido</option>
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
              label="Limite de estoque baixo"
              hint="Avise quando o saldo chegar a este valor."
            >
              <Input
                name="lowThreshold"
                type="number"
                min="0"
                step="0.000001"
                defaultValue={editing?.lowThreshold ?? ""}
              />
            </Field>
            <Field label="Saldo-alvo para reposição">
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
              Controlar saldo
            </label>
            {tracked && <label>
              <input
                name="essential"
                type="checkbox"
                defaultChecked={editing?.essential ?? false}
              />{" "}
              Essencial
            </label>}
            {tracked && <label>
              <input
                name="occasionalZeroAlert"
                type="checkbox"
                defaultChecked={editing?.occasionalZeroAlert ?? false}
              />{" "}
              Avisar se ocasional zerar
            </label>}
          </div>
          {!tracked && editingHasMovements && (
            <p className="pantry-message" role="status">
              O saldo ficará oculto. A unidade e as conversões serão mantidas
              para preservar o histórico e permitir reativar o controle depois.
            </p>
          )}
          {tracked && !editingHasMovements && (
            <div className="pantry-inline-unit">
              {createUnit.error && <ErrorMessage error={createUnit.error} />}
              <Field label="Criar unidade sem sair do formulário">
                <Input
                  value={unitName}
                  onChange={(event) => setUnitName(event.target.value)}
                  maxLength={120}
                  placeholder="Ex.: pacote, litro, unidade"
                />
              </Field>
              <Button
                variant="secondary"
                disabled={!unitName.trim() || createUnit.isPending}
                busy={createUnit.isPending}
                onClick={() => createUnit.mutate(unitName.trim())}
              >
                Criar unidade
              </Button>
            </div>
          )}
          <details className="pantry-advanced">
            <summary>Conversão de unidade e observações</summary>
            <div className="pantry-form-grid">
              {tracked && <>
              <Field label="Unidade alternativa">
                <Select
                  name="conversionUnitId"
                  defaultValue={editing?.conversions[0]?.unitId ?? ""}
                >
                  <option value="">Sem conversão</option>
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
                label="Equivalência na unidade de controle"
                hint="Ex.: pacote de 6 unidades = 6."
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
              <Field label="Observações">
                <Textarea
                  name="notes"
                  defaultValue={editing?.notes ?? ""}
                  placeholder="Detalhes úteis para a casa"
                />
              </Field>
            </div>
          </details>
          <Button type="submit" busy={save.isPending}>
            {editing ? "Salvar item" : tracked ? "Adicionar ao estoque" : "Cadastrar item"}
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
              <h2>Movimento · {movementItem.name}</h2>
              <p>
                Saldo atual: {movementItem.balance == null ? "—" : formatQuantity(movementItem.balance)}{" "}
                {catalog.find((row) => row.id === movementItem.unitId)?.name}
              </p>
            </div>
            <Button variant="quiet" onClick={() => setMovementItem(null)}>
              Fechar
            </Button>
          </div>
          <div className="pantry-form-grid">
            <Field label="Tipo de movimento">
              <Select
                name="kind"
                value={movementKind}
                onChange={(event) =>
                  setMovementKind(event.target.value as typeof movementKind)
                }
              >
                <option value="in">Entrada</option>
                <option value="consume">Consumo</option>
                <option value="loss">Perda</option>
                <option value="adjustment">Ajuste por contagem</option>
              </Select>
            </Field>
            <Field
              label={
                movementKind === "adjustment" ? "Saldo contado" : "Quantidade"
              }
              hint={
                movementKind === "adjustment"
                  ? "Informe o saldo físico; zero também é válido."
                  : "Informe quanto entrou ou saiu."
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
            <Field label="Unidade">
              <Select name="unitId" defaultValue={movementItem.unitId ?? ""}>
                {[
                  movementItem.unitId,
                  ...movementItem.conversions.map((x) => x.unitId),
                ].filter((id): id is string => id !== null).map((id) => (
                  <option key={id} value={id}>
                    {catalog.find((row) => row.id === id)?.name ?? "Unidade"}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Data efetiva">
              <Input
                name="occurredOn"
                type="date"
                defaultValue={todayInTimezone(localContext?.context?.timezone)}
                required
              />
            </Field>
            <Field label="Responsável">
              <Select
                name="memberId"
                defaultValue={localContext?.context?.memberId ?? ""}
              >
                <option value="">Pessoa conectada</option>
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
              label="Motivo ou observação"
              hint={
                movementKind === "adjustment"
                  ? "Obrigatório para ajuste."
                  : "Opcional."
              }
            >
              <Input name="notes" required={movementKind === "adjustment"} />
            </Field>
          </div>
          <Button type="submit" busy={move.isPending}>
            Registrar movimento
          </Button>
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
          <h2>Corrigir movimento</h2>
          <p>
            O movimento original será cancelado e outro será registrado junto
            com o motivo.
          </p>
          <div className="pantry-form-grid">
            <Field label="Tipo">
              <Select name="kind" defaultValue={correction.kind}>
                <option value="in">Entrada</option>
                <option value="consume">Consumo</option>
                <option value="loss">Perda</option>
                <option value="adjustment">Ajuste</option>
              </Select>
            </Field>
            <Field label="Quantidade ou saldo contado">
              <Input
                name="quantity"
                type="number"
                min="0"
                step="0.000001"
                defaultValue={correction.quantity}
                required
              />
            </Field>
            <Field label="Unidade">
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
            <Field label="Data efetiva">
              <Input
                name="occurredOn"
                type="date"
                defaultValue={correction.occurredOn}
                required
              />
            </Field>
            <Field label="Responsável">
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
            <Field label="Observação">
              <Input name="notes" defaultValue={correction.notes ?? ""} />
            </Field>
            <Field label="Motivo da correção">
              <Input
                value={correctionReason}
                onChange={(e) => setCorrectionReason(e.target.value)}
                required
              />
            </Field>
          </div>
          <Button type="submit" busy={replaceMovement.isPending}>
            Confirmar correção
          </Button>
          <Button
            type="button"
            variant="quiet"
            onClick={() => setCorrection(null)}
          >
            Voltar
          </Button>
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
                      ? "Saldo indisponível"
                      : `Saldo ${formatQuantity(selected.balance)}`}{" "}
                    {selected.balance != null
                      ? catalog.find((x) => x.id === selected.unitId)?.name
                      : ""} ·{" "}
                  </>
                ) : (
                  "Saldo não controlado · "
                )}
                {catalog.find((x) => x.id === selected.categoryId)?.name ??
                  "Sem categoria"}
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
              Fechar detalhe
            </Button>
          </div>
          <EntityFieldsPanel scope="item" recordId={selected.id} />
          <div
            className="pantry-form-grid"
            aria-label="Filtros das compras do item"
          >
            <Field label="De">
              <Input
                type="date"
                value={params.get("from") ?? ""}
                onChange={(e) => historyFilter("from", e.target.value)}
              />
            </Field>
            <Field label="Até">
              <Input
                type="date"
                value={params.get("to") ?? ""}
                onChange={(e) => historyFilter("to", e.target.value)}
              />
            </Field>
            <Field label="Comprador">
              <Select
                value={params.get("memberId") ?? ""}
                onChange={(e) => historyFilter("memberId", e.target.value)}
              >
                <option value="">Todas as pessoas</option>
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Categoria">
              <Select
                value={params.get("categoryId") ?? ""}
                onChange={(e) => historyFilter("categoryId", e.target.value)}
              >
                <option value="">Todas as categorias</option>
                {catalog
                  .filter((x) => x.kind === "category")
                  .map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
              </Select>
            </Field>
            <Field label="Loja">
              <Select
                value={params.get("storeId") ?? ""}
                onChange={(e) => historyFilter("storeId", e.target.value)}
              >
                <option value="">Todas as lojas</option>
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
              <h3>Compras vinculadas</h3>
              <p>
                Última compra efetiva e comparação de preço na unidade de
                controle.
              </p>
            </div>
          </div>
          {history.isLoading ? (
            <p>Carregando compras…</p>
          ) : history.isError ? (
            <p role="alert">
              Não foi possível carregar o histórico do item. Atualize para
              tentar novamente.
            </p>
          ) : (
            <>
              {history.data?.lastPurchase && (
                <p>
                  Última: {formatDate(history.data.lastPurchase.occurredOn)} ·{" "}
                  {history.data.lastPurchase.lineCents == null
                    ? "Sem valor informado"
                    : formatCurrency(history.data.lastPurchase.lineCents / 100)}
                  {history.data.lastPurchase.unitPriceCents == null
                    ? ""
                    : ` · ${formatCurrency(history.data.lastPurchase.unitPriceCents / 100)} por ${catalog.find((x) => x.id === history.data?.lastPurchase?.baseUnitId)?.name ?? "unidade de controle"}`}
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
                            {p.cancelledAt ? " · Cancelada" : ""}
                          </strong>
                          <span>
                            {formatQuantity(p.quantity)}{" "}
                            {catalog.find((x) => x.id === p.unitId)?.name ?? ""}{" "}
                            ·{" "}
                            {p.lineCents == null
                              ? "Sem valor"
                              : formatCurrency(p.lineCents / 100)}
                            {p.unitPriceCents == null
                              ? ""
                              : ` · ${formatCurrency(p.unitPriceCents / 100)} por ${catalog.find((x) => x.id === p.baseUnitId)?.name ?? "unidade de controle"}`}
                          </span>
                          <span>
                            {members.find((m) => m.id === p.buyerMemberId)
                              ?.name ?? "Comprador não identificado"}{" "}
                            · efetiva em {formatDate(p.occurredOn)} · Cadastro{" "}
                            {purchase?.createdAt
                              ? formatDate(purchase.createdAt.slice(0, 10))
                              : "não disponível"}{" "}
                            por{" "}
                            {members.find((m) => m.id === p.createdByMemberId)
                              ?.name ?? "Morador não identificado"}{" "}
                            {purchase?.payerMemberId
                              ? `· Pagador ${members.find((m) => m.id === purchase.payerMemberId)?.name ?? "Não identificado"} · `
                              : ""}
                            ·{" "}
                            {catalog.find((x) => x.id === p.storeId)?.name ??
                              "Loja não informada"}
                            {p.cancellationReason
                              ? ` · ${p.cancellationReason}`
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
            <h2>Itens cadastrados</h2>
            <p>
              {items.length} {items.length === 1 ? "item" : "itens"} ·
              essenciais e ocasionais mantêm alertas próprios
            </p>
          </div>
          <Field label="Buscar item">
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Nome do item"
            />
          </Field>
        </div>
        {query.isLoading ? (
          <p className="empty-line">Carregando estoque…</p>
        ) : items.length ? (
          <div className="pantry-items">
            {items.map((item) => {
              const unit =
                catalog.find((row) => row.id === item.unitId)?.name ??
                "unidade";
              const category =
                catalog.find((row) => row.id === item.categoryId)?.name ??
                "Sem categoria";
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
                            ? "Sem estoque"
                            : "Estoque baixo"}
                        </span>
                      )}
                    </div>
                    <p>
                      {category}
                      {item.locationId
                        ? ` · ${catalog.find((row) => row.id === item.locationId)?.name ?? "Local arquivado"}`
                        : ""}{" "}
                      {item.tracked
                        ? ` · ${item.essential ? "Essencial" : "Ocasional"}`
                        : ""}
                      {list.length ? ` · ${list.length} na lista` : ""}
                    </p>
                  </div>
                  <div className="pantry-balance">
                    <strong>
                      {!item.tracked
                        ? "Saldo não controlado"
                        : item.balance == null
                          ? "Saldo indisponível"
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
                      aria-label={`Detalhes de ${item.name}`}
                    >
                      Detalhes
                    </Button>
                    {item.tracked && item.unitId && (
                      <Button
                        variant="secondary"
                        onClick={() => {
                          setMovementKind("in");
                          setMovementItem(item);
                        }}
                        aria-label={`Registrar movimento para ${item.name}`}
                      >
                        <ArrowDownToLine size={14} />
                        Movimento
                      </Button>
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
                      aria-label={`Editar ${item.name}`}
                    >
                      <Pencil size={14} />
                      Editar
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <EmptyState
            title="Nenhum item encontrado"
            body={
              search
                ? "Tente outro nome ou limpe a busca."
                : "Cadastre os itens que a casa acompanha para começar a ver saldos e alertas."
            }
            action={
              !search && (
                <Button onClick={openNew}>
                  <Plus size={14} />
                  Cadastrar item
                </Button>
              )
            }
          />
        )}
      </section>
      {data?.movements.length ? (
        <details className="pantry-history">
          <summary>
            <History size={15} />
            Movimentos recentes ({data.movements.length})
          </summary>
          <div className="pantry-history-list">
            {data.movements.slice(0, 30).map((row) => (
              <div key={row.id} id={`movement-${row.id}`}>
                <strong>
                  {data.items.find((item) => item.id === row.itemId)?.name ??
                    "Item arquivado"}
                </strong>
                <span>
                  {row.kind === "in"
                    ? "Entrada"
                    : row.kind === "consume"
                      ? "Consumo"
                      : row.kind === "loss"
                        ? "Perda"
                        : "Ajuste"}{" "}
                  de {formatQuantity(row.quantity)}{" "}
                  {catalog.find((x) => x.id === row.unitId)?.name ?? ""}
                </span>
                <span>
                  {formatDate(row.occurredOn)} ·{" "}
                  {members.find((m) => m.id === row.memberId)?.name ??
                    "Morador não identificado"}
                  {row.notes ? ` · ${row.notes}` : ""}
                  {` · Cadastro ${formatDate(row.createdAt.slice(0, 10))} por ${members.find((m) => m.id === row.createdByMemberId)?.name ?? "Morador não identificado"}`}
                </span>
                <div className="pantry-item-actions">
                  {row.cancelledAt ? (
                    <span>Cancelado</span>
                  ) : row.purchaseId ? (
                    <span>Compra vinculada</span>
                  ) : (
                    <>
                      <Button
                        variant="quiet"
                        onClick={() => {
                          setCorrection(row);
                          setCorrectionReason("");
                        }}
                      >
                        Corrigir
                      </Button>
                      <Button
                        variant="quiet"
                        onClick={() => {
                          const reason = window.prompt(
                            "Motivo do cancelamento",
                          );
                          if (reason?.trim())
                            cancelMovement.mutate({
                              id: row.id,
                              reason: reason.trim(),
                            });
                        }}
                      >
                        Cancelar
                      </Button>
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
