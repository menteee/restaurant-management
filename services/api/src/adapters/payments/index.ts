import type { Payment, PaymentProvider } from '@rms/shared';

export interface InitiatePaymentInput {
  billId: string;
  branchId: string;
  tableCode: string;
  amountMinor: number;
  currency: string;
  provider: PaymentProvider;
}

export interface PaymentAdapterResult {
  payment: Payment;
  autoConfirmed: boolean;
}

export interface PaymentAdapter {
  initiate(input: InitiatePaymentInput): Promise<PaymentAdapterResult>;
}

export function createPaymentAdapter(defaultProvider: PaymentProvider = 'MOCK'): PaymentAdapter {
  return {
    async initiate(input: InitiatePaymentInput): Promise<PaymentAdapterResult> {
      const provider = input.provider ?? defaultProvider;
      const now = new Date().toISOString();
      const id = `pay_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const amountRupees = (input.amountMinor / 100).toFixed(2);
      const upiIntentUrl =
        provider === 'UPI_QR'
          ? `upi://pay?pa=rasoiflow@upi&pn=Rasoi%20Flow&tn=Table-${encodeURIComponent(input.tableCode)}&am=${amountRupees}&cu=${input.currency}`
          : null;

      const autoConfirmed = provider === 'MOCK' || provider === 'CASH';
      return {
        autoConfirmed,
        payment: {
          id,
          branchId: input.branchId,
          billId: input.billId,
          provider,
          providerRef: `${provider.toLowerCase()}_${Date.now()}`,
          amountMinor: input.amountMinor,
          status: autoConfirmed ? 'SUCCEEDED' : 'INITIATED',
          upiIntentUrl,
          paidAt: autoConfirmed ? now : null,
          createdAt: now,
          updatedAt: now,
        },
      };
    },
  };
}
