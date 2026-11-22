export interface LocalActorContext {
  householdId: string;
  memberId: string;
  timezone: string;
}

export interface HouseholdContext {
  householdId: string;
  householdName: string;
  timezone: string;
  memberId: string;
  memberName: string;
}

export interface LocalContextResponse {
  setupRequired: boolean;
  context: HouseholdContext | null;
}

export type CatalogKind =
  | "category"
  | "tag"
  | "unit"
  | "location"
  | "store"
  | "payment_method"
  | "payment_instrument";
export type PaymentMode = "direct" | "invoice";

export interface MemberView {
  id: string;
  name: string;
  archivedAt: string | null;
}

export interface CatalogEntryView {
  id: string;
  kind: CatalogKind;
  name: string;
  archivedAt: string | null;
  holderMemberId?: string | null;
  last4?: string | null;
  paymentMode?: PaymentMode | null;
}

