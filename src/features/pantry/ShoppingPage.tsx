import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router";
import { Check, Pencil, Plus, ShoppingCart, X } from "lucide-react";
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
import { pantryKey, usePantry } from "./hooks";
import {
  EmptyState,
  ErrorMessage,
  PageFrame,
  PantryNav,
  QuickCatalogLinks,
  StateMessage,
} from "./common";
import type { Purchase, PurchasePayload, Shopping } from "./types";
import { EntityFieldsPanel } from "../fields";
import { ReceiptPanel } from "../receipts";

type PurchaseLineDraft = {
  key: string;
  itemId: string;
  description: string;
  quantity: string;
  unitId: string;
  lineValue: string;
  shoppingId: string;
};
const blankLine = (): PurchaseLineDraft => ({
  key: crypto.randomUUID(),
  itemId: "",
  description: "",
  quantity: "1",
  unitId: "",
  lineValue: "",
  shoppingId: "",
});
const cents = (value: string) =>
  value.trim() === ""
    ? null
    : Math.round(Number(value.replace(",", ".")) * 100);
function idempotent(
  payload: Omit<PurchasePayload, "idempotencyKey">,
  ref: React.MutableRefObject<{ signature: string; key: string } | null>,
) {
  const signature = JSON.stringify(payload);
  if (!ref.current || ref.current.signature !== signature)
    ref.current = { signature, key: crypto.randomUUID() };
  return { ...payload, idempotencyKey: ref.current.key };
}

export function ShoppingPage() {
  const [params, setParams] = useSearchParams();
  const query = usePantry();
  const data = query.data;
  const client = useQueryClient();
  const { data: catalog = [] } = useCatalog();
  const { data: members = [] } = useMembers();
  const { data: localContext } = useLocalContext();
  const [notice, setNotice] = useState("");
  const [listForm, setListForm] = useState(false);
  const [editing, setEditing] = useState<Shopping | null>(null);
  const [purchaseOpen, setPurchaseOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [lines, setLines] = useState<PurchaseLineDraft[]>([blankLine()]);
  const [submitted, setSubmitted] = useState<PurchasePayload | null>(null);
  const [editingPurchase, setEditingPurchase] = useState<Purchase | null>(null);
  const [purchaseReason, setPurchaseReason] = useState("");
  const [cancelPurchaseTarget, setCancelPurchaseTarget] =
    useState<Purchase | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [reconciliations, setReconciliations] = useState<
    Record<string, string>
  >({});
  const [newStoreName, setNewStoreName] = useState("");
  const [storeError, setStoreError] = useState("");
  const [storeId, setStoreId] = useState("");
  const shoppingHistory = useQuery({
    queryKey: ["pantry-shopping-history"],
    queryFn: () => api<Shopping[]>("/api/pantry/shopping/history"),
  });
  const shortageHistory = useQuery({
    queryKey: ["pantry-shortage-history"],
    queryFn: () =>
      api<import("./types").Shortage[]>("/api/pantry/shortages/history"),
    enabled: Boolean(editingPurchase),
  });
  useEffect(() => {
    if (params.get("action") === "nova" && !purchaseOpen) {
      openDirectPurchase();
      setParams(
        (p) => {
          p.delete("action");
          return p;
        },
        { replace: true },
      );
    }
  }, [params, purchaseOpen, setParams]);
  useEffect(() => {
    const id = params.get("id");
    if (id && data?.purchases.some((p) => p.id === id)) {
      document
        .getElementById(`purchase-${id}`)
        ?.scrollIntoView({ block: "center" });
    }
  }, [params, data?.purchases]);
  const idem = useRef<{ signature: string; key: string } | null>(null);
  const items = data?.items ?? [];
  const openRows = data?.shopping ?? [];
  const stores = catalog.filter((x) => x.kind === "store" && !x.archivedAt);
  const units = catalog.filter((x) => x.kind === "unit" && !x.archivedAt);
  const methods = catalog.filter(
    (x) => x.kind === "payment_method" && !x.archivedAt,
  );
  const instruments = catalog.filter(
    (x) => x.kind === "payment_instrument" && !x.archivedAt,
  );
  const activeMembers = members.filter((x) => !x.archivedAt);
  const unitsForItem = (itemId: string) => {
    const item = items.find((row) => row.id === itemId);
    return item
      ? units.filter((unit) =>
          [item.unitId, ...item.conversions.map((row) => row.unitId)].includes(
            unit.id,
          ),
        )
      : units;
  };
  const refresh = async () => {
    await client.invalidateQueries({ queryKey: pantryKey });
  };
  const addShopping = useMutation({
    mutationFn: (body: unknown) => api("/api/pantry/shopping", { body }),
    onSuccess: async () => {
      setListForm(false);
      setEditing(null);
      setNotice(editing ? "Pendência atualizada." : "Item incluído na lista.");
      await refresh();
    },
  });
  const updateShopping = useMutation({
    mutationFn: ({ id, body }: { id: string; body: unknown }) =>
      api(`/api/pantry/shopping/${id}`, { method: "PATCH", body }),
    onSuccess: async () => {
      setEditing(null);
      setNotice("Pendência atualizada.");
      await refresh();
    },
  });
  const cancelShopping = useMutation({
    mutationFn: (id: string) =>
      api(`/api/pantry/shopping/${id}`, {
        method: "PATCH",
        body: { status: "cancelled" },
      }),
    onSuccess: async () => {
      setNotice("Pendência cancelada.");
      await refresh();
    },
  });
  const purchase = useMutation({
    mutationFn: (body: PurchasePayload) =>
      editingPurchase
        ? api<Purchase>(`/api/pantry/purchases/${editingPurchase.id}/replace`, {
            method: "POST",
            body: {
              replacement: body,
              reason: purchaseReason,
              reconciliations: Object.entries(reconciliations)
                .filter(([, v]) => v !== "")
                .map(([lineId, shoppingDeductedQuantity]) => ({
                  lineId,
                  shoppingDeductedQuantity,
                })),
            },
          })
        : api<Purchase>("/api/pantry/purchases", { body }),
    onSuccess: async (result) => {
      setNotice(
        result.replayed
          ? "A compra já havia sido registrada."
          : editingPurchase
            ? "Compra substituída; estoque, lista e contas foram atualizados."
            : "Compra registrada; estoque e lista foram atualizados.",
      );
      setSubmitted(null);
      setReconciliations({});
      idem.current = null;
      setPurchaseOpen(false);
      setEditingPurchase(null);
      setStoreId("");
      setLines([blankLine()]);
      setSelectedIds([]);
      await Promise.all([
        refresh(),
        client.invalidateQueries({ queryKey: ["finance"] }),
      ]);
    },
  });
  const cancelPurchase = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      api(`/api/pantry/purchases/${id}/cancel`, {
        method: "POST",
        body: {
          reason,
          reconciliations: Object.entries(reconciliations)
            .filter(([, v]) => v !== "")
            .map(([lineId, shoppingDeductedQuantity]) => ({
              lineId,
              shoppingDeductedQuantity,
            })),
        },
      }),
    onSuccess: async () => {
      setNotice("Compra cancelada; estoque e pendências foram atualizados.");
      setReconciliations({});
      setCancelPurchaseTarget(null);
      await Promise.all([
        refresh(),
        client.invalidateQueries({ queryKey: ["finance"] }),
      ]);
    },
  });
  const shortageById = useMemo(
    () => new Map((data?.shortages ?? []).map((row) => [row.id, row])),
    [data?.shortages],
  );
  function openSelectedPurchase() {
    const chosen = openRows.filter((row) => selectedIds.includes(row.id));
    setEditingPurchase(null);
    setStoreId("");
    setLines(
      chosen.map((row) => ({
        key: crypto.randomUUID(),
        itemId: row.itemId ?? "",
        description: row.description ?? "",
        quantity: row.remainingQuantity ?? row.quantity ?? "",
        unitId:
          row.unitId ??
          (row.itemId
            ? (items.find((item) => item.id === row.itemId)?.unitId ?? "")
            : ""),
        lineValue: "",
        shoppingId: row.id,
      })),
    );
    setPurchaseOpen(true);
    setListForm(false);
  }
  function openDirectPurchase() {
    setLines([blankLine()]);
    setEditingPurchase(null);
    setStoreId("");
    setPurchaseOpen(true);
    setListForm(false);
  }
  async function createStore() {
    setStoreError("");
    try {
      const created = await api<{ id: string; name: string }>("/api/stores", {
        body: { name: newStoreName.trim() },
      });
      await client.invalidateQueries({ queryKey: ["catalog"] });
      setNewStoreName("");
      setStoreId(created.id);
    } catch (error) {
      setStoreError(
        error instanceof Error
          ? error.message
          : "Não foi possível cadastrar a loja.",
      );
    }
  }
  function editPurchase(row: Purchase) {
    setEditingPurchase(row);
    setStoreId(row.storeId ?? "");
    setPurchaseReason("");
    setReconciliations({});
    setLines(
      row.lines.map((line) => ({
        key: crypto.randomUUID(),
        itemId: line.itemId ?? "",
        description: line.description ?? "",
        quantity: line.quantity,
        unitId: line.unitId ?? "",
        lineValue: line.lineCents == null ? "" : String(line.lineCents / 100),
        shoppingId: line.shoppingId ?? "",
      })),
    );
    setPurchaseOpen(true);
    setParams(
      (p) => {
        p.set("id", row.id);
        return p;
      },
      { replace: true },
    );
  }
  function updateLine(key: string, patch: Partial<PurchaseLineDraft>) {
    setLines((current) =>
      current.map((line) => (line.key === key ? { ...line, ...patch } : line)),
    );
  }
  function onItemChange(line: PurchaseLineDraft, itemId: string) {
    const item = items.find((row) => row.id === itemId);
    updateLine(line.key, {
      itemId,
      description: item?.name ?? "",
      unitId: item?.unitId ?? "",
      shoppingId: "",
    });
  }
  function submitPurchase(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const rows = lines.filter((row) => row.itemId || row.description.trim());
    if (!rows.length) return;
    const resolveShortageIds = Array.from(
      form.getAll("resolveShortageIds"),
    ).map(String);
    const payload = idempotent(
      {
        occurredOn: String(form.get("occurredOn")),
        buyerMemberId: String(form.get("buyerMemberId")) || null,
        payerMemberId: String(form.get("payerMemberId")) || null,
        storeId: storeId || String(form.get("storeId")) || null,
        totalCents: cents(String(form.get("totalValue"))),
        paidOn: String(form.get("paidOn")) || null,
        paymentMethodId: String(form.get("paymentMethodId")) || null,
        instrumentId: String(form.get("instrumentId")) || null,
        notes: String(form.get("notes")) || null,
        resolveShortageIds,
        lines: rows.map((row) => ({
          itemId: row.itemId || null,
          description: row.itemId ? null : row.description.trim(),
          quantity: row.quantity,
          unitId: row.unitId || null,
          lineCents: cents(row.lineValue),
          shoppingId: row.shoppingId || null,
        })),
      },
      idem,
    );
    setSubmitted(payload);
    purchase.mutate(payload);
  }
  function submitShopping(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const itemId = String(form.get("itemId") || "");
    const body = {
      itemId: itemId || null,
      description: itemId ? undefined : String(form.get("description")).trim(),
      shortageId: String(form.get("shortageId")) || null,
      quantity: String(form.get("quantity")) || null,
      unitId: String(form.get("unitId")) || null,
      priority: String(form.get("priority")),
      assignedMemberId: String(form.get("assignedMemberId")) || null,
      notes: String(form.get("notes")) || null,
    };
    if (editing) updateShopping.mutate({ id: editing.id, body });
    else addShopping.mutate(body);
  }
  function beginEdit(row: Shopping) {
    setEditing(row);
    setListForm(true);
  }
  return (
    <PageFrame title="Compras">
      <PantryNav current="compras" />
      {notice && <StateMessage>{notice}</StateMessage>}
      <ErrorMessage error={query.error ?? shoppingHistory.error} />
      <ErrorMessage
        error={
          addShopping.error ??
          updateShopping.error ??
          cancelShopping.error ??
          purchase.error
        }
      />
      {cancelPurchase.error && <ErrorMessage error={cancelPurchase.error} />}
      {cancelPurchaseTarget && (
        <section
          className="pantry-form"
          aria-labelledby="cancel-purchase-title"
        >
          <h2 id="cancel-purchase-title">Cancelar compra</h2>
          <p>
            O cancelamento reverte estoque, pendências e resoluções de faltas em
            conjunto. Confirme o motivo antes de continuar.
          </p>
          <Field label="Motivo do cancelamento">
            <Input
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              required
              autoFocus
            />
          </Field>
          {cancelPurchaseTarget.lines
            .filter(
              (line) =>
                line.shoppingId && line.shoppingDeductedQuantity == null,
            )
            .map((line) => (
              <Field
                key={line.id}
                label={`Quantidade abatida · ${line.description ?? items.find((i) => i.id === line.itemId)?.name ?? "Item"}`}
                hint="A compra antiga não guardou esse valor. Informe a quantidade da unidade original da pendência."
              >
                <Input
                  type="number"
                  min="0"
                  step="0.000001"
                  value={reconciliations[line.id] ?? ""}
                  onChange={(e) =>
                    setReconciliations((v) => ({
                      ...v,
                      [line.id]: e.target.value,
                    }))
                  }
                  required
                />
              </Field>
            ))}
          <div className="pantry-toolbar">
            <Button
              variant="secondary"
              disabled={!cancelReason.trim()}
              busy={cancelPurchase.isPending}
              onClick={() =>
                cancelPurchase.mutate({
                  id: cancelPurchaseTarget.id,
                  reason: cancelReason.trim(),
                })
              }
            >
              Confirmar cancelamento
            </Button>
            <Button
              variant="quiet"
              onClick={() => setCancelPurchaseTarget(null)}
            >
              Voltar
            </Button>
          </div>
        </section>
      )}
      <QuickCatalogLinks />
      <section className="pantry-list-section">
        <div className="pantry-section-heading">
          <div>
            <h2>Lista de compras</h2>
            <p>
              {openRows.length}{" "}
              {openRows.length === 1
                ? "pendência aberta"
                : "pendências abertas"}
              . Selecione uma ou mais para registrar a compra.
            </p>
          </div>
          <div className="pantry-toolbar">
            <Button
              variant="secondary"
              onClick={() => {
                setEditing(null);
                setListForm((value) => !value);
              }}
            >
              <Plus size={15} />
              Adicionar pendência
            </Button>
            <Button onClick={openDirectPurchase}>
              <ShoppingCart size={15} />
              Compra direta
            </Button>
          </div>
        </div>
        {openRows.length ? (
          <div className="pantry-shopping-list">
            {openRows.map((row) => {
              const item = items.find((x) => x.id === row.itemId);
              const unit =
                catalog.find((x) => x.id === row.unitId)?.name ??
                (item ? catalog.find((x) => x.id === item.unitId)?.name : "");
              const shortage = row.shortageId
                ? shortageById.get(row.shortageId)
                : null;
              return (
                <article key={row.id} className="pantry-shopping-row">
                  <label className="pantry-select-row">
                    <input
                      type="checkbox"
                      checked={selectedIds.includes(row.id)}
                      onChange={(event) =>
                        setSelectedIds((ids) =>
                          event.target.checked
                            ? [...ids, row.id]
                            : ids.filter((id) => id !== row.id),
                        )
                      }
                      aria-label={`Selecionar ${item?.name ?? row.description}`}
                    />
                    <span className="pantry-checkmark">
                      <Check size={13} />
                    </span>
                  </label>
                  <div className="pantry-shopping-main">
                    <h3>{item?.name ?? row.description ?? "Item sem nome"}</h3>
                    <p>
                      {row.remainingQuantity == null
                        ? "Quantidade não definida"
                        : `${formatQuantity(row.remainingQuantity)} ${unit}`}
                      {row.priority === "high" ? " · Prioridade alta" : ""}
                      {row.assignedMemberId
                        ? ` · ${members.find((m) => m.id === row.assignedMemberId)?.name ?? ""}`
                        : ""}
                      {shortage ? " · vinculada a uma falta" : ""}
                    </p>
                    {row.notes && <p>{row.notes}</p>}
                  </div>
                  <div className="pantry-item-actions">
                    <Button
                      variant="quiet"
                      onClick={() => beginEdit(row)}
                      aria-label={`Editar ${item?.name ?? row.description}`}
                    >
                      <Pencil size={14} />
                      Editar
                    </Button>
                    <Button
                      variant="quiet"
                      onClick={() => cancelShopping.mutate(row.id)}
                      aria-label={`Cancelar ${item?.name ?? row.description}`}
                    >
                      <X size={14} />
                      Cancelar
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <EmptyState
            title="Sua lista está vazia"
            body="Inclua uma pendência manual ou encaminhe uma falta para organizar a próxima reposição."
            action={
              <Button
                variant="secondary"
                onClick={() => {
                  setEditing(null);
                  setListForm(true);
                }}
              >
                <Plus size={14} />
                Adicionar pendência
              </Button>
            }
          />
        )}
        {selectedIds.length > 0 && (
          <div className="pantry-selection-bar">
            <span>
              {selectedIds.length}{" "}
              {selectedIds.length === 1
                ? "item selecionado"
                : "itens selecionados"}
            </span>
            <Button onClick={openSelectedPurchase}>
              <ShoppingCart size={15} />
              Registrar compra
            </Button>
          </div>
        )}
      </section>
      {listForm && (
        <form className="pantry-form" onSubmit={submitShopping}>
          <div className="pantry-form-title">
            <div>
              <h2>{editing ? "Editar pendência" : "Nova pendência"}</h2>
              <p>
                Informe quantidade e responsável quando já souber quem vai
                comprar.
              </p>
            </div>
            <Button
              variant="quiet"
              onClick={() => {
                setListForm(false);
                setEditing(null);
              }}
            >
              Fechar
            </Button>
          </div>
          <div className="pantry-form-grid">
            <Field label="Item do catálogo">
              <Select name="itemId" defaultValue={editing?.itemId ?? ""}>
                <option value="">Descrição livre</option>
                {items.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Descrição livre">
              <Input
                name="description"
                defaultValue={editing?.description ?? ""}
                placeholder="Use quando não houver item cadastrado"
              />
            </Field>
            <Field label="Quantidade">
              <Input
                name="quantity"
                type="number"
                min="0.000001"
                step="0.000001"
                defaultValue={editing?.quantity ?? ""}
              />
            </Field>
            <Field label="Unidade">
              <Select name="unitId" defaultValue={editing?.unitId ?? ""}>
                <option value="">Sem unidade</option>
                {unitsForItem(editing?.itemId ?? "").map((unit) => (
                  <option key={unit.id} value={unit.id}>
                    {unit.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Prioridade">
              <Select
                name="priority"
                defaultValue={editing?.priority ?? "normal"}
              >
                <option value="high">Alta</option>
                <option value="normal">Normal</option>
                <option value="low">Baixa</option>
              </Select>
            </Field>
            <Field label="Responsável">
              <Select
                name="assignedMemberId"
                defaultValue={editing?.assignedMemberId ?? ""}
              >
                <option value="">Sem responsável</option>
                {activeMembers.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Vincular falta">
              <Select
                name="shortageId"
                defaultValue={editing?.shortageId ?? ""}
              >
                <option value="">Sem vínculo</option>
                {(data?.shortages ?? []).map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.itemId
                      ? items.find((i) => i.id === row.itemId)?.name
                      : row.description}{" "}
                    · {formatDate(row.occurredOn)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Observação">
              <Input name="notes" defaultValue={editing?.notes ?? ""} />
            </Field>
          </div>
          <Button
            type="submit"
            busy={addShopping.isPending || updateShopping.isPending}
          >
            {editing ? "Salvar pendência" : "Adicionar à lista"}
          </Button>
        </form>
      )}
      {purchaseOpen && (
        <form
          className="pantry-form pantry-purchase-form"
          onSubmit={submitPurchase}
        >
          <div className="pantry-form-title">
            <div>
              <h2>
                {editingPurchase ? "Corrigir compra" : "Registrar compra"}
              </h2>
              <p>
                {editingPurchase
                  ? "Uma nova compra substituirá a anterior. Informe o motivo e concilie pendências antigas quando solicitado."
                  : "Compras parciais mantêm o restante em aberto. Preços e dados de pagamento são opcionais."}
              </p>
            </div>
            <Button variant="quiet" onClick={() => setPurchaseOpen(false)}>
              Fechar
            </Button>
          </div>
          <div className="pantry-form-grid">
            <Field label="Data da compra">
              <Input
                name="occurredOn"
                type="date"
                defaultValue={
                  editingPurchase?.occurredOn ??
                  todayInTimezone(localContext?.context?.timezone)
                }
                required
              />
            </Field>
            <Field label="Quem comprou">
              <Select
                name="buyerMemberId"
                defaultValue={
                  editingPurchase?.buyerMemberId ??
                  localContext?.context?.memberId ??
                  ""
                }
              >
                <option value="">Pessoa conectada</option>
                {activeMembers.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Quem pagou (opcional)">
              <Select
                name="payerMemberId"
                defaultValue={editingPurchase?.payerMemberId ?? ""}
              >
                <option value="">Não informado</option>
                {activeMembers.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Loja (opcional)">
              <Select
                name="storeId"
                value={storeId || editingPurchase?.storeId || ""}
                onChange={(event) => setStoreId(event.target.value)}
              >
                <option value="">Não informada</option>
                {stores.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="pantry-inline-store">
              <Field label="Nova loja">
                <Input
                  value={newStoreName}
                  onChange={(e) => setNewStoreName(e.target.value)}
                  placeholder="Nome da loja"
                />
              </Field>
              <Button
                type="button"
                variant="secondary"
                disabled={!newStoreName.trim()}
                onClick={() => void createStore()}
              >
                Criar loja
              </Button>
              {storeError && (
                <p role="alert">
                  {storeError}{" "}
                  <button type="button" onClick={() => void createStore()}>
                    Tentar novamente
                  </button>
                </p>
              )}
            </div>
            <Field label="Total pago (opcional)">
              <Input
                name="totalValue"
                type="number"
                min="0"
                step="0.01"
                placeholder="0,00"
                defaultValue={
                  editingPurchase?.totalCents == null
                    ? ""
                    : (editingPurchase.totalCents / 100).toFixed(2)
                }
              />
            </Field>
            <Field label="Pago em">
              <Input
                name="paidOn"
                type="date"
                defaultValue={editingPurchase?.paidOn ?? ""}
              />
            </Field>
            <Field label="Meio de pagamento">
              <Select
                name="paymentMethodId"
                defaultValue={editingPurchase?.paymentMethodId ?? ""}
              >
                <option value="">Não informado</option>
                {methods.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Cartão ou conta">
              <Select
                name="instrumentId"
                defaultValue={editingPurchase?.instrumentId ?? ""}
              >
                <option value="">Não informado</option>
                {instruments.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                    {row.last4 ? ` ···· ${row.last4}` : ""}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          {editingPurchase && (
            <>
              <Field label="Motivo da correção">
                <Input
                  value={purchaseReason}
                  onChange={(e) => setPurchaseReason(e.target.value)}
                  required
                />
              </Field>
              {editingPurchase.lines
                .filter(
                  (line) =>
                    line.shoppingId && line.shoppingDeductedQuantity == null,
                )
                .map((line) => (
                  <Field
                    key={line.id}
                    label={`Quantidade da pendência abatida · ${data?.shopping.find((s) => s.id === line.shoppingId)?.description ?? items.find((i) => i.id === line.itemId)?.name ?? "Item"}`}
                    hint="Compra antiga sem conciliação registrada. Informe quanto foi abatido na unidade original da pendência; não estimamos automaticamente."
                  >
                    <Input
                      type="number"
                      min="0"
                      step="0.000001"
                      value={reconciliations[line.id] ?? ""}
                      onChange={(e) =>
                        setReconciliations((v) => ({
                          ...v,
                          [line.id]: e.target.value,
                        }))
                      }
                      required
                    />
                  </Field>
                ))}
            </>
          )}
          <div className="pantry-section-heading">
            <div>
              <h3>Itens comprados</h3>
              <p>
                Vincule ao catálogo para atualizar o estoque automaticamente.
              </p>
            </div>
            <Button
              variant="secondary"
              onClick={() => setLines((rows) => [...rows, blankLine()])}
            >
              <Plus size={14} />
              Adicionar item
            </Button>
          </div>
          <div className="pantry-purchase-lines">
            {lines.map((line, index) => (
              <div className="pantry-purchase-line" key={line.key}>
                <span className="pantry-line-number">{index + 1}</span>
                <Field label="Item">
                  <Select
                    value={line.itemId}
                    onChange={(event) => onItemChange(line, event.target.value)}
                  >
                    <option value="">Descrição avulsa</option>
                    {items.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </Select>
                </Field>
                {!line.itemId && (
                  <Field label="Descrição">
                    <Input
                      value={line.description}
                      onChange={(e) =>
                        updateLine(line.key, { description: e.target.value })
                      }
                      placeholder="Ex.: pão francês"
                      required
                    />
                  </Field>
                )}
                <Field label="Quantidade">
                  <Input
                    type="number"
                    min="0.000001"
                    step="0.000001"
                    value={line.quantity}
                    onChange={(e) =>
                      updateLine(line.key, { quantity: e.target.value })
                    }
                    required
                  />
                </Field>
                <Field label="Unidade">
                  <Select
                    value={line.unitId}
                    onChange={(e) =>
                      updateLine(line.key, { unitId: e.target.value })
                    }
                  >
                    <option value="">Sem unidade</option>
                    {unitsForItem(line.itemId).map((unit) => (
                      <option key={unit.id} value={unit.id}>
                        {unit.name}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Valor do item">
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    value={line.lineValue}
                    onChange={(e) =>
                      updateLine(line.key, { lineValue: e.target.value })
                    }
                    placeholder="Opcional"
                  />
                </Field>
                {line.shoppingId && (
                  <span className="pantry-linked-label">
                    Abate da pendência selecionada
                  </span>
                )}
                <Button
                  variant="quiet"
                  onClick={() =>
                    setLines((rows) =>
                      rows.length > 1
                        ? rows.filter((row) => row.key !== line.key)
                        : [blankLine()],
                    )
                  }
                  aria-label="Remover linha"
                >
                  <X size={15} />
                </Button>
              </div>
            ))}
          </div>
          {!!data?.shortages.length && (
            <fieldset className="pantry-resolve-shortages">
              <legend>Faltas que esta compra resolveu</legend>
              {data.shortages.map((row) => (
                <label key={row.id}>
                  <input
                    type="checkbox"
                    name="resolveShortageIds"
                    value={row.id}
                  />
                  {row.itemId
                    ? items.find((i) => i.id === row.itemId)?.name
                    : row.description}{" "}
                  · {formatDate(row.occurredOn)}
                </label>
              ))}
            </fieldset>
          )}
          <Field label="Observação">
            <Textarea
              name="notes"
              placeholder="Detalhes úteis sobre esta compra"
            />
          </Field>
          <ErrorMessage error={purchase.error} />
          {purchase.error && submitted && (
            <Button
              variant="secondary"
              type="button"
              onClick={() => purchase.mutate(submitted)}
              busy={purchase.isPending}
            >
              Tentar novamente com os mesmos dados
            </Button>
          )}
          <Button
            type="submit"
            busy={purchase.isPending}
            disabled={Boolean(editingPurchase && !purchaseReason.trim())}
          >
            <Check size={15} />
            {editingPurchase ? "Confirmar substituição" : "Confirmar compra"}
          </Button>
        </form>
      )}
      {editingPurchase &&
        !!shortageHistory.data?.some(
          (row) => row.resolvedPurchaseId === editingPurchase.id,
        ) && (
          <fieldset className="pantry-resolve-shortages">
            <legend>Faltas resolvidas pela compra original</legend>
            {shortageHistory.data
              .filter((row) => row.resolvedPurchaseId === editingPurchase.id)
              .map((row) => (
                <label key={row.id}>
                  <input
                    type="checkbox"
                    name="resolveShortageIds"
                    value={row.id}
                    defaultChecked
                  />
                  {row.itemId
                    ? items.find((i) => i.id === row.itemId)?.name
                    : row.description}{" "}
                  · {formatDate(row.occurredOn)}
                </label>
              ))}
          </fieldset>
        )}
      <section className="pantry-list-section">
        <div className="pantry-section-heading">
          <div>
            <h2>Histórico de compras</h2>
          </div>
        </div>
        {query.isLoading ? (
          <p className="empty-line">Carregando histórico…</p>
        ) : data?.purchases.length ? (
          <div className="pantry-purchase-history">
            {data.purchases.map((p) => {
              const pricedLines = p.lines.filter(
                (line) => line.lineCents !== null,
              );
              const totalCents =
                p.totalCents ??
                (pricedLines.length
                  ? pricedLines.reduce(
                      (sum, line) => sum + (line.lineCents ?? 0),
                      0,
                    )
                  : null);
              const partialTotal =
                p.totalCents === null &&
                pricedLines.length > 0 &&
                pricedLines.length < p.lines.length;
              return (
                <details
                  id={`purchase-${p.id}`}
                  key={p.id}
                  className="pantry-purchase-record"
                  open={params.get("id") === p.id}
                >
                  <summary>
                    <span>
                      <strong>{formatDate(p.occurredOn)}</strong>
                      <small>
                        {p.lines.length}{" "}
                        {p.lines.length === 1 ? "item" : "itens"} ·{" "}
                        {members.find((m) => m.id === p.buyerMemberId)?.name ??
                          "Comprador não identificado"}
                      </small>
                    </span>
                    <b>
                      {totalCents === null
                        ? "Sem valor informado"
                        : `${formatCurrency(totalCents / 100)}${partialTotal ? " · parcial" : ""}`}
                    </b>
                  </summary>
                  <div className="pantry-purchase-detail">
                    <p>
                      {p.lines
                        .map(
                          (line) =>
                            `${formatQuantity(line.quantity)} ${catalog.find((x) => x.id === line.unitId)?.name ?? ""} ${line.itemId ? items.find((i) => i.id === line.itemId)?.name : line.description}${line.lineCents === null ? "" : ` · ${formatCurrency(line.lineCents / 100)}`}`,
                        )
                        .join(" · ")}
                    </p>
                    <p>
                      {p.storeId
                        ? catalog.find((x) => x.id === p.storeId)?.name
                        : "Loja não informada"}
                      {p.payerMemberId
                        ? ` · Pago por ${members.find((m) => m.id === p.payerMemberId)?.name ?? "Morador"}`
                        : ""}
                      {p.paymentMethodId
                        ? ` · ${catalog.find((x) => x.id === p.paymentMethodId)?.name ?? ""}`
                        : ""}
                      {p.instrumentId
                        ? ` · ${catalog.find((x) => x.id === p.instrumentId)?.name ?? ""}`
                        : ""}
                      {p.paidOn ? ` · Pago em ${formatDate(p.paidOn)}` : ""}
                    </p>
                    {p.notes && <p>{p.notes}</p>}
                    <p>
                      Cadastro em {formatDate(p.createdAt.slice(0, 10))} ·
                      autor:{" "}
                      {members.find((m) => m.id === p.createdByMemberId)
                        ?.name ?? "Morador não identificado"}{" "}
                      · comprador:{" "}
                      {members.find((m) => m.id === p.buyerMemberId)?.name ??
                        "Não informado"}
                      {p.payerMemberId
                        ? ` · pagador: ${members.find((m) => m.id === p.payerMemberId)?.name ?? "Não identificado"}`
                        : " · Pagador não informado"}
                    </p>
                    {p.cancelledAt && (
                      <p>
                        Cancelada em {formatDate(p.cancelledAt.slice(0, 10))} ·{" "}
                        {p.cancelReason}
                        {p.replacementPurchaseId
                          ? ` · Substituída pela compra ${p.replacementPurchaseId}`
                          : ""}
                      </p>
                    )}
                    {!p.cancelledAt && (
                      <div className="pantry-item-actions">
                        <Button
                          variant="secondary"
                          onClick={() => editPurchase(p)}
                        >
                          Corrigir compra
                        </Button>
                        <Button
                          variant="quiet"
                          onClick={() => {
                            setCancelPurchaseTarget(p);
                            setCancelReason("");
                            setReconciliations({});
                          }}
                        >
                          Cancelar compra
                        </Button>
                      </div>
                    )}
                    <EntityFieldsPanel scope="purchase" recordId={p.id} />
                    <ReceiptPanel scope="purchase" recordId={p.id} />
                  </div>
                </details>
              );
            })}
          </div>
        ) : (
          <EmptyState
            title="Nenhuma compra registrada"
            body="Confirme uma compra a partir da lista ou registre uma compra direta para começar o histórico."
          />
        )}
      </section>
      {shoppingHistory.data && (
        <section className="pantry-list-section">
          <div className="pantry-section-heading">
            <div>
              <h2>Histórico da lista</h2>
              <p>
                Resolvidas e arquivadas continuam disponíveis para consulta.
              </p>
            </div>
          </div>
          <div className="pantry-history-list">
            {shoppingHistory.data
              .filter((row) => row.status !== "open")
              .map((row) => (
                <div key={row.id}>
                  <strong>
                    {items.find((i) => i.id === row.itemId)?.name ??
                      row.description ??
                      "Item"}
                  </strong>
                  <span>
                    {row.status === "completed" ? "Concluída" : "Cancelada"} ·
                    criada em {formatDate(row.createdAt.slice(0, 10))}
                  </span>
                  <span>
                    Autor:{" "}
                    {members.find((m) => m.id === row.createdByMemberId)
                      ?.name ?? "Morador não identificado"}
                    {row.assignedMemberId
                      ? ` · responsável: ${members.find((m) => m.id === row.assignedMemberId)?.name ?? "Morador não identificado"}`
                      : ""}
                  </span>
                </div>
              ))}
          </div>
        </section>
      )}
    </PageFrame>
  );
}
