import type {
  ChargeDto,
  ChargeSeriesDto,
  InvoiceLineDto,
  PaymentDto,
} from "../../../shared/finance";

export interface FinanceData {
  series: ChargeSeriesDto[];
  charges: ChargeDto[];
  payments: PaymentDto[];
  invoiceLines: InvoiceLineDto[];
}

export type { ChargeDto, ChargeSeriesDto, InvoiceLineDto, PaymentDto };
