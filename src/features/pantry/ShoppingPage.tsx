import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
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
import { CatalogOptionField } from "./CatalogOptionField";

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
  const { t } = useTranslation("pantry");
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
  const [shoppingItemId, setShoppingItemId] = useState("");
  const [shoppingUnitId, setShoppingUnitId] = useState("");
  const [shoppingDescription, setShoppingDescription] = useState("");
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
  const [storeId, setStoreId] = useState("");
  const [paymentMethodId, setPaymentMethodId] = useState("");
  const [instrumentId, setInstrumentId] = useState("");
  const purchaseFormRef = useRef<HTMLFormElement>(null);
  const purchaseTitleRef = useRef<HTMLHeadingElement>(null);
  const purchaseTriggerRef = useRef<HTMLElement | null>(null);
  const purchaseWasOpen = useRef(false);
  const [focusLineKey, setFocusLineKey] = useState<string | null>(null);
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
    const wasOpen = purchaseWasOpen.current;
    purchaseWasOpen.current = purchaseOpen;
    if (!wasOpen && purchaseOpen) {
      const isMobile =
        window.matchMedia?.("(max-width: 720px)").matches ??
        window.innerWidth <= 720;
      if (isMobile) purchaseFormRef.current?.scrollIntoView?.({ block: "start" });
      purchaseTitleRef.current?.focus({ preventScroll: true });
    }
    if (wasOpen && !purchaseOpen) {
      const trigger = purchaseTriggerRef.current;
      if (trigger?.isConnected) {
        trigger.focus({ preventScroll: true });
        trigger.scrollIntoView?.({ block: "nearest" });
      } else {
        document
          .querySelector<HTMLButtonElement>(".pantry-toolbar > .button-primary")
          ?.focus({ preventScroll: true });
      }
    }
  }, [purchaseOpen]);
  useEffect(() => {
    if (!focusLineKey) return;
    const selector = '.pantry-purchase-line[data-purchase-line="' + focusLineKey + '"] select';
    const select = document.querySelector<HTMLSelectElement>(selector);
    select?.focus({ preventScroll: true });
    select?.scrollIntoView?.({ block: "nearest" });
    setFocusLineKey(null);
  }, [focusLineKey, lines]);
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
    if (purchaseOpen) return;
    const id = params.get("id");
    if (id && data?.purchases.some((p) => p.id === id)) {
      document
        .getElementById(`purchase-${id}`)
        ?.scrollIntoView({ block: "center" });
    }
  }, [params, data?.purchases, purchaseOpen]);
  const idem = useRef<{ signature: string; key: string } | null>(null);
  const items = data?.items ?? [];
  const openRows = data?.shopping ?? [];
  const units = catalog.filter((x) => x.kind === "unit" && !x.archivedAt);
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
      setNotice(t(editing ? "shopping.notice.updated" : "shopping.notice.added"));
      await refresh();
    },
  });
  const updateShopping = useMutation({
    mutationFn: ({ id, body }: { id: string; body: unknown }) =>
      api(`/api/pantry/shopping/${id}`, { method: "PATCH", body }),
    onSuccess: async () => {
      setEditing(null);
      setNotice(t("shopping.notice.updated"));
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
      setNotice(t("shopping.notice.cancelled"));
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
          ? t("shopping.notice.purchaseReplayed")
          : editingPurchase
            ? t("shopping.notice.purchaseReplaced")
            : t("Compra registrada; estoque e lista foram atualizados."),
      );
      setSubmitted(null);
      setReconciliations({});
      idem.current = null;
      setPurchaseOpen(false);
      setEditingPurchase(null);
      setStoreId("");
      setPaymentMethodId("");
      setInstrumentId("");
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
      setNotice(t("shopping.notice.purchaseCancelled"));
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
    purchaseTriggerRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const chosen = openRows.filter((row) => selectedIds.includes(row.id));
    setEditingPurchase(null);
    setStoreId("");
    setPaymentMethodId("");
    setInstrumentId("");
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
    purchaseTriggerRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setLines([blankLine()]);
    setEditingPurchase(null);
    setStoreId("");
    setPaymentMethodId("");
    setInstrumentId("");
    setPurchaseOpen(true);
    setListForm(false);
  }
  function editPurchase(row: Purchase) {
    purchaseTriggerRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setEditingPurchase(row);
    setStoreId(row.storeId ?? "");
    setPaymentMethodId(row.paymentMethodId ?? "");
    setInstrumentId(row.instrumentId ?? "");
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
        paymentMethodId: paymentMethodId || null,
        instrumentId: instrumentId || null,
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
    const itemId = shoppingItemId;
    const body = {
      itemId: itemId || null,
      description: itemId ? undefined : shoppingDescription.trim(),
      shortageId: String(form.get("shortageId")) || null,
      quantity: String(form.get("quantity")) || null,
      unitId: shoppingUnitId || null,
      priority: String(form.get("priority")),
      assignedMemberId: String(form.get("assignedMemberId")) || null,
      notes: String(form.get("notes")) || null,
    };
    if (editing) updateShopping.mutate({ id: editing.id, body });
    else addShopping.mutate(body);
  }
  function beginEdit(row: Shopping) {
    setEditing(row);
    setShoppingItemId(row.itemId ?? "");
    setShoppingUnitId(row.unitId ?? (row.itemId ? items.find((item) => item.id === row.itemId)?.unitId ?? "" : ""));
    setShoppingDescription(row.description ?? "");
    setListForm(true);
  }
  function beginCreateShopping() {
    setEditing(null);
    setShoppingItemId("");
    setShoppingUnitId("");
    setShoppingDescription("");
    setListForm(true);
  }
  function changeShoppingItem(itemId: string) {
    setShoppingItemId(itemId);
    setShoppingUnitId(items.find((item) => item.id === itemId)?.unitId ?? "");
  }
  return (
    <PageFrame title={t("Compras")}>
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
          <h2 id="cancel-purchase-title">{t("Cancelar compra")}</h2>
          <p>
            {t("O cancelamento reverte estoque, pendências e resoluções de faltas em conjunto. Confirme o motivo antes de continuar.")}</p>
          <Field label={t("Motivo do cancelamento")}>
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
                label={t("shopping.purchase.reconcileLabel", {
                  item: line.description ?? items.find((i) => i.id === line.itemId)?.name ?? t("fallback.itemUnnamed"),
                })}
                hint={t("A compra antiga não guardou esse valor. Informe a quantidade da unidade original da pendência.")}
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
              {t("Confirmar cancelamento")}</Button>
            <Button
              variant="quiet"
              onClick={() => setCancelPurchaseTarget(null)}
            >
              {t("Voltar")}</Button>
          </div>
        </section>
      )}
      <QuickCatalogLinks />
      <section className="pantry-list-section">
        <div className="pantry-section-heading">
          <div>
            <h2>{t("Lista de compras")}</h2>
            <p>
              {t("shopping.pendingCount", { count: openRows.length })} · {t("shopping.list.instruction")}
            </p>
          </div>
          <div className="pantry-toolbar">
            <Button
              variant="secondary"
              onClick={() => {
                if (listForm) { setListForm(false); setEditing(null); }
                else beginCreateShopping();
              }}
            >
              <Plus size={15} />
              {t("Adicionar pendência")}</Button>
            <Button onClick={openDirectPurchase}>
              <ShoppingCart size={15} />
              {t("Compra direta")}</Button>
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
              const displayName = item?.name ?? row.description ?? t("shopping.item.unnamed");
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
                      aria-label={t("shopping.action.select", { name: displayName })}
                    />
                    <span className="pantry-checkmark">
                      <Check size={13} />
                    </span>
                  </label>
                  <div className="pantry-shopping-main">
                    <h3>{displayName}</h3>
                    <p>
                      {row.remainingQuantity == null
                        ? t("shopping.item.quantityUndefined")
                        : `${formatQuantity(row.remainingQuantity)} ${unit}`}
                      {row.priority === "high" && (
                        <span className="pantry-row-status"> · {t("shopping.item.highPriority")}</span>
                      )}
                      {row.assignedMemberId
                        ? ` · ${members.find((m) => m.id === row.assignedMemberId)?.name ?? ""}`
                        : ""}
                      {shortage && (
                        <span className="pantry-row-status"> · {t("shopping.item.linkedShortage")}</span>
                      )}
                    </p>
                    {row.notes && <p>{row.notes}</p>}
                  </div>
                  <div className="pantry-item-actions">
                    <Button
                      variant="quiet"
                      onClick={() => beginEdit(row)}
                      aria-label={t("Edit {{name}}", { name: displayName })}
                    >
                      <Pencil size={14} />
                      {t("Editar")}</Button>
                    <Button
                      variant="quiet"
                      onClick={() => cancelShopping.mutate(row.id)}
                      aria-label={t("shopping.action.cancel", { name: displayName })}
                    >
                      <X size={14} />
                      {t("Cancelar")}</Button>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <EmptyState
            title={t("Sua lista está vazia")}
            body="Inclua uma pendência manual ou encaminhe uma falta para organizar a próxima reposição."
            action={
              <Button
                variant="secondary"
                onClick={beginCreateShopping}
              >
                <Plus size={14} />
                {t("Adicionar pendência")}</Button>
            }
          />
        )}
        {selectedIds.length > 0 && (
          <div className="pantry-selection-bar">
            <span>
              {t("shopping.selectionCount", { count: selectedIds.length })}
            </span>
            <Button onClick={openSelectedPurchase}>
              <ShoppingCart size={15} />
              {t("Registrar compra")}</Button>
          </div>
        )}
      </section>
      {listForm && (
        <form className="pantry-form" onSubmit={submitShopping}>
          <div className="pantry-form-title">
            <div>
              <h2>{t(editing ? "shopping.form.title.edit" : "shopping.form.title.create")}</h2>
              <p>
                {t("shopping.form.details")}</p>
            </div>
            <Button
              variant="quiet"
              onClick={() => {
                setListForm(false);
                setEditing(null);
              }}
            >
              {t("Fechar")}</Button>
          </div>
          <div className="pantry-form-grid">
            <Field label={t("shopping.form.item")}>
              <Select name="itemId" value={shoppingItemId} onChange={(event) => changeShoppingItem(event.target.value)}>
                <option value="">{t("shopping.form.freeDescription")}</option>
                {items.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </Select>
            </Field>
            {!shoppingItemId && <Field label={t("shopping.form.freeDescription")}>
              <Input name="description" value={shoppingDescription} onChange={(event) => setShoppingDescription(event.target.value)} placeholder={t("shopping.form.freeDescriptionHint")} />
            </Field>}
            <Field label={t("shopping.form.quantity")}>
              <Input name="quantity" type="number" min="0.000001" step="0.000001" defaultValue={editing?.quantity ?? ""} />
            </Field>
            <CatalogOptionField kind="unit" fieldName="unitId" label={t("shopping.form.unit")} value={shoppingUnitId} onChange={setShoppingUnitId} emptyLabel={t("shopping.form.noUnit")} allowedIds={unitsForItem(shoppingItemId).map((unit) => unit.id)} allowCreate={!shoppingItemId} />
          </div>
          <details className="pantry-advanced">
            <summary>{t("shopping.form.optionalDetails")}</summary>
            <div className="pantry-form-grid">
              <Field label={t("shopping.form.priority")}>
                <Select name="priority" defaultValue={editing?.priority ?? "normal"}>
                  <option value="high">{t("shopping.form.high")}</option>
                  <option value="normal">{t("shopping.form.normal")}</option>
                  <option value="low">{t("shopping.form.low")}</option>
                </Select>
              </Field>
              <Field label={t("shopping.form.assignee")}>
                <Select name="assignedMemberId" defaultValue={editing?.assignedMemberId ?? ""}>
                  <option value="">{t("shopping.form.noAssignee")}</option>
                  {activeMembers.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
                </Select>
              </Field>
              <Field label={t("shopping.form.shortageLink")}>
                <Select name="shortageId" defaultValue={editing?.shortageId ?? ""}>
                  <option value="">{t("shopping.form.noLink")}</option>
                  {(data?.shortages ?? []).map((row) => <option key={row.id} value={row.id}>{row.itemId ? items.find((item) => item.id === row.itemId)?.name : row.description} ? {formatDate(row.occurredOn)}</option>)}
                </Select>
              </Field>
              <Field label={t("shopping.form.notes")}><Input name="notes" defaultValue={editing?.notes ?? ""} /></Field>
            </div>
          </details>
          <Button
            type="submit"
            busy={addShopping.isPending || updateShopping.isPending}
          >
            {t(editing ? "shopping.form.update" : "shopping.form.save")}
          </Button>
        </form>
      )}
      {purchaseOpen && (
        <form
          ref={purchaseFormRef}
          className="pantry-form pantry-purchase-form"
          onSubmit={submitPurchase}
        >
          <div className="pantry-form-title">
            <div>
              <h2 ref={purchaseTitleRef} tabIndex={-1}>
                {t(editingPurchase ? "shopping.purchase.title.edit" : "shopping.purchase.title.create")}
              </h2>
              <p>
                {editingPurchase
                  ? t("shopping.purchase.replacementHint")
                  : t("shopping.purchase.description.create")}
              </p>
            </div>
            <Button type="button" variant="quiet" onClick={() => setPurchaseOpen(false)}>
              {t("Fechar")}</Button>
          </div>
          <div className="pantry-form-grid">
            <Field label={t("Data da compra")}><Input name="occurredOn" type="date" defaultValue={editingPurchase?.occurredOn ?? todayInTimezone(localContext?.context?.timezone)} required /></Field>
            <Field label={t("Quem comprou")}>
              <Select name="buyerMemberId" defaultValue={editingPurchase?.buyerMemberId ?? localContext?.context?.memberId ?? ""}>
                <option value="">{t("Pessoa conectada")}</option>
                {activeMembers.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
              </Select>
            </Field>
            <CatalogOptionField kind="store" fieldName="storeId" label={t("shopping.purchase.store")} value={storeId} onChange={setStoreId} emptyLabel={t("shopping.purchase.storeUnknown")} />
          </div>
          <details className="pantry-advanced">
            <summary>{t("shopping.purchase.optionalDetails")}</summary>
            <div className="pantry-form-grid">
              <Field label={t("Quem pagou (opcional)")}>
                <Select name="payerMemberId" defaultValue={editingPurchase?.payerMemberId ?? ""}>
                  <option value="">{t("shopping.purchase.notProvided")}</option>
                  {activeMembers.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
                </Select>
              </Field>
              <Field label={t("Total pago (opcional)")}><Input name="totalValue" type="number" min="0" step="0.01" placeholder={t("0.00")} defaultValue={editingPurchase?.totalCents == null ? "" : (editingPurchase.totalCents / 100).toFixed(2)} /></Field>
              <Field label={t("Pago em")}><Input name="paidOn" type="date" defaultValue={editingPurchase?.paidOn ?? ""} /></Field>
              <CatalogOptionField kind="payment_method" fieldName="paymentMethodId" label={t("shopping.purchase.paymentMethod")} value={paymentMethodId} onChange={setPaymentMethodId} emptyLabel={t("shopping.purchase.notProvided")} />
              <CatalogOptionField kind="payment_instrument" fieldName="instrumentId" label={t("shopping.purchase.instrument")} value={instrumentId} onChange={setInstrumentId} emptyLabel={t("shopping.purchase.notProvided")} />
            </div>
          </details>
          {editingPurchase && (
            <>
              <Field label={t("Motivo da correção")}>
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
                    label={t("shopping.purchase.reconcileLabel", { item: data?.shopping.find((s) => s.id === line.shoppingId)?.description ?? items.find((i) => i.id === line.itemId)?.name ?? t("fallback.itemUnnamed") })}
                    hint={t("Compra antiga sem conciliação registrada. Informe quanto foi abatido na unidade original da pendência; não estimamos automaticamente.")}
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
              <h3>{t("Itens comprados")}</h3>
              <p>
                {t("Vincule ao catálogo para atualizar o estoque automaticamente.")}</p>
            </div>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                const line = blankLine();
                setLines((rows) => [...rows, line]);
                setFocusLineKey(line.key);
              }}
            >
              <Plus size={14} />
              {t("Adicionar item")}</Button>
          </div>
          <div className="pantry-purchase-lines">
            {lines.map((line, index) => (
              <div
                className="pantry-purchase-line"
                data-purchase-line={line.key}
                key={line.key}
              >
                <span className="pantry-line-number">{index + 1}</span>
                <div className="pantry-purchase-line-fields">
                  <div className="pantry-purchase-line-item">
                    <Field label={t("Item")}>
                      <Select
                        value={line.itemId}
                        onChange={(event) => onItemChange(line, event.target.value)}
                      >
                        <option value="">{t("Descrição avulsa")}</option>
                        {items.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.name}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  </div>
                  {!line.itemId && (
                    <div className="pantry-purchase-line-description">
                      <Field label={t("Descrição")}>
                        <Input
                          value={line.description}
                          onChange={(e) =>
                            updateLine(line.key, { description: e.target.value })
                          }
                          placeholder={t("Ex.: pão francês")}
                          required
                        />
                      </Field>
                    </div>
                  )}
                  <div className="pantry-purchase-line-quantity">
                    <Field label={t("Quantidade")}>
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
                  </div>
                  <div className="pantry-purchase-line-unit">
                    <CatalogOptionField kind="unit" label={t("shopping.form.unit")} value={line.unitId} onChange={(unitId) => updateLine(line.key, { unitId })} emptyLabel={t("shopping.form.noUnit")} allowedIds={unitsForItem(line.itemId).map((unit) => unit.id)} allowCreate={!line.itemId} />
                  </div>
                  <div className="pantry-purchase-line-value">
                    <Field label={t("Valor do item")}>
                      <Input
                        type="number"
                        min="0"
                        step="0.01"
                        value={line.lineValue}
                        onChange={(e) =>
                          updateLine(line.key, { lineValue: e.target.value })
                        }
                        placeholder={t("Opcional")}
                      />
                    </Field>
                  </div>
                  {line.shoppingId && (
                    <span className="pantry-linked-label">
                      {t("Abate da pendência selecionada")}
                    </span>
                  )}
                </div>
                <Button
                  type="button"
                  variant="quiet"
                  onClick={() =>
                    setLines((rows) =>
                      rows.length > 1
                        ? rows.filter((row) => row.key !== line.key)
                        : [blankLine()],
                    )
                  }
                  aria-label={t("Remover linha")}
                >
                  <X size={15} />
                </Button>
              </div>
            ))}
          </div>
          {!!data?.shortages.length && (
            <fieldset className="pantry-resolve-shortages">
              <legend>{t("Faltas que esta compra resolveu")}</legend>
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
          <Field label={t("Observação")}>
            <Textarea
              name="notes"
              placeholder={t("Detalhes úteis sobre esta compra")}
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
              {t("Tentar novamente com os mesmos dados")}</Button>
          )}
          <Button
            type="submit"
            busy={purchase.isPending}
            disabled={Boolean(editingPurchase && !purchaseReason.trim())}
          >
            <Check size={15} />
            {t(editingPurchase ? "shopping.purchase.confirmReplacement" : "shopping.purchase.confirm")}
          </Button>
        </form>
      )}
      {editingPurchase &&
        !!shortageHistory.data?.some(
          (row) => row.resolvedPurchaseId === editingPurchase.id,
        ) && (
          <fieldset className="pantry-resolve-shortages">
            <legend>{t("Faltas resolvidas pela compra original")}</legend>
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
            <h2>{t("Histórico de compras")}</h2>
          </div>
        </div>
        {query.isLoading ? (
          <p className="empty-line">{t("Carregando histórico…")}</p>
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
                        {t("shopping.purchase.lineCount", { count: p.lines.length })} ·{" "}
                        {members.find((m) => m.id === p.buyerMemberId)?.name ??
                          t("shopping.purchase.buyerUnknown")}
                      </small>
                    </span>
                    <b>
                      {totalCents === null
                        ? t("Sem valor informado")
                        : `${formatCurrency(totalCents / 100)}${partialTotal ? ` · ${t("shopping.purchase.partial")}` : ""}`}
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
                        : t("shopping.purchase.storeUnknown")}
                      {p.payerMemberId
                        ? ` · ${t("shopping.purchase.paidBy", { name: members.find((m) => m.id === p.payerMemberId)?.name ?? t("shopping.purchase.payerUnknown") })}`
                        : ""}
                      {p.paymentMethodId
                        ? ` · ${catalog.find((x) => x.id === p.paymentMethodId)?.name ?? ""}`
                        : ""}
                      {p.instrumentId
                        ? ` · ${catalog.find((x) => x.id === p.instrumentId)?.name ?? ""}`
                        : ""}
                      {p.paidOn ? ` · ${t("shopping.purchase.paidOn", { date: formatDate(p.paidOn) })}` : ""}
                    </p>
                    {p.notes && <p>{p.notes}</p>}
                    <p>
                      {t("shopping.purchase.createdBy", {
                        date: formatDate(p.createdAt.slice(0, 10)),
                        name: members.find((m) => m.id === p.createdByMemberId)?.name ?? t("fallback.memberUnknown"),
                      })} ·{" "}
                      {t("shopping.purchase.buyer", {
                        name: members.find((m) => m.id === p.buyerMemberId)?.name ?? t("shopping.purchase.notProvided"),
                      })}
                      {p.payerMemberId
                        ? ` · ${t("shopping.purchase.payer", { name: members.find((m) => m.id === p.payerMemberId)?.name ?? t("shopping.purchase.payerUnknown") })}`
                        : ` · ${t("shopping.purchase.payerNotProvided")}`}
                    </p>
                    {p.cancelledAt && (
                      <p>
                        {t("shopping.purchase.cancelledOn", { date: formatDate(p.cancelledAt.slice(0, 10)) })} ·{" "}
                        {p.cancelReason ? t("shopping.purchase.cancelReason", { reason: p.cancelReason }) : ""}
                        {p.replacementPurchaseId
                          ? ` · ${t("shopping.purchase.replaced", { id: p.replacementPurchaseId })}`
                          : ""}
                      </p>
                    )}
                    {!p.cancelledAt && (
                      <div className="pantry-item-actions">
                        <Button
                          variant="secondary"
                          onClick={() => editPurchase(p)}
                        >
                          {t("Corrigir compra")}</Button>
                        <Button
                          variant="quiet"
                          onClick={() => {
                            setCancelPurchaseTarget(p);
                            setCancelReason("");
                            setReconciliations({});
                          }}
                        >
                          {t("Cancelar compra")}</Button>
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
            title={t("Nenhuma compra registrada")}
            body={t("shopping.purchase.empty.body")}
          />
        )}
      </section>
      {shoppingHistory.data && (
        <section className="pantry-list-section">
          <div className="pantry-section-heading">
            <div>
              <h2>{t("Histórico da lista")}</h2>
              <p>
                {t("Resolvidas e arquivadas continuam disponíveis para consulta.")}</p>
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
                      t("fallback.itemUnnamed")}
                  </strong>
                  <span>
                    {row.status === "completed"
                      ? t("shopping.history.completedOn", { date: formatDate(row.createdAt.slice(0, 10)) })
                      : t("shopping.purchase.cancelledOn", { date: formatDate(row.createdAt.slice(0, 10)) })}
                  </span>
                  <span>
                    {t("shopping.history.createdBy", {
                      date: formatDate(row.createdAt.slice(0, 10)),
                      name: members.find((m) => m.id === row.createdByMemberId)?.name ?? t("fallback.memberUnknown"),
                    })}
                    {row.assignedMemberId
                      ? ` · ${t("shopping.history.assignedTo", { name: members.find((m) => m.id === row.assignedMemberId)?.name ?? t("fallback.memberUnknown") })}`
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
