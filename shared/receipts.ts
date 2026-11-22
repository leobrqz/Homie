export type ReceiptScope = "purchase" | "payment";

export interface ReceiptDto {
  id: string;
  scope: ReceiptScope;
  recordId: string;
  fileName: string;
  mimeType: "application/pdf" | "image/jpeg" | "image/png" | "image/webp";
  sizeBytes: number;
  createdAt: string;
  createdByMemberId: string;
}
