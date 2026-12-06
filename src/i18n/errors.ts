import i18n from "./index";

const codeKeys: Record<string, string> = {
  invalid_input: "errors.invalidInput",
  validation_error: "errors.validationError",
  request_failed: "errors.requestFailed",
  invalid_query: "errors.invalidInput",
  not_found: "errors.notFound",
  view_not_found: "errors.notFound",
  device_pairing_required: "errors.pairAgain",
  invalid_pairing: "errors.invalidPairing",
  pairing_failed: "errors.pairingFailed",
  pairing_unavailable: "errors.pairingUnavailable",
  network_unavailable: "errors.networkUnavailable",
  discovery_busy: "errors.discoveryBusy",
  discovery_failed: "errors.discoveryFailed",
  invalid_path: "errors.generic",
  update_network_or_integrity_error: "errors.updateNetwork",
  update_metadata_error: "errors.updateMetadata",
  update_not_ready: "errors.updateNotReady",
  cancelled: "errors.cancelled",
  origin_denied: "errors.generic",
  desktop_origin_denied: "errors.generic",
  invalid_member: "errors.invalidMember",
  invalid_actor: "errors.invalidMember",
  invalid_category: "errors.invalidReference",
  invalid_reference: "errors.invalidReference",
  invalid_method: "errors.invalidReference",
  cash_entry_requires_direct_method: "errors.cashEntryDirectMethod",
  invalid_installment: "errors.invalidInput",
  insufficient_stock: "errors.insufficientStock",
  invalid_shortage: "errors.invalidReference",
  invalid_reconciliation: "errors.invalidReference",
  reconciliation_conflict: "errors.reconciliationConflict",
  stock_reconciliation_required: "errors.stockReconciliationRequired",
  pending_reconciliation_required: "errors.pendingReconciliationRequired",
  purchase_already_replaced: "errors.alreadyChanged",
  already_voided: "errors.alreadyChanged",
  already_waived: "errors.alreadyChanged",
  movement_already_cancelled: "errors.alreadyChanged",
  idempotency_conflict: "errors.operationConflict",
  task_cancelled: "errors.taskCancelled",
  not_done: "errors.taskNotDone",
  use_cancel: "errors.useCancelAction",
};

export function localizedErrorMessage(error: unknown, fallbackKey = "errors.generic"): string {
  const candidate = error as { code?: unknown; message?: unknown } | null;
  const code = typeof candidate?.code === "string" ? candidate.code : undefined;
  const messageKey = code ? codeKeys[code] : undefined;
  return i18n.t(messageKey ?? fallbackKey, { ns: "errors" });
}

export function apiErrorMessage(code: string | undefined): string {
  return localizedErrorMessage({ code }, "errors.generic");
}
