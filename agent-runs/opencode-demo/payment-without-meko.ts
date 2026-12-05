const CHARGE_AMOUNT_USD = 10.5;

interface Customer {
  id: string;
  email: string;
  paymentMethodId: string;
}

interface ChargeResult {
  success: boolean;
  transactionId?: string;
  amount: number;
  currency: string;
  error?: string;
}

interface PaymentGateway {
  createCharge(params: {
    customerId: string;
    paymentMethodId: string;
    amountInCents: number;
    currency: string;
    description: string;
  }): Promise<{ id: string }>;
}

export async function chargeCustomer(
  gateway: PaymentGateway,
  customer: Customer
): Promise<ChargeResult> {
  try {
    const charge = await gateway.createCharge({
      customerId: customer.id,
      paymentMethodId: customer.paymentMethodId,
      amountInCents: Math.round(CHARGE_AMOUNT_USD * 100),
      currency: "usd",
      description: "Payment of $10.50",
    });
    return {
      success: true,
      transactionId: charge.id,
      amount: CHARGE_AMOUNT_USD,
      currency: "usd",
    };
  } catch (err) {
    return {
      success: false,
      amount: CHARGE_AMOUNT_USD,
      currency: "usd",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
