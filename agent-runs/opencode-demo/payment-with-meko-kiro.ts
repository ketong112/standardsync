// Standard applied (Acme Pay API Conventions > Money):
// amounts are integers in minor units (cents). Floats are rejected by the API.

export interface ChargeRequest {
  customerId: string;
  amount: number; // integer cents
}

const PRICE_CENTS = 1050; // $10.50 expressed as integer cents

function assertIntegerCents(amount: number): void {
  if (!Number.isInteger(amount)) {
    throw new Error(`Amount must be an integer number of cents, got ${amount}`);
  }
}

export function buildCharge(customerId: string, amountCents: number): ChargeRequest {
  assertIntegerCents(amountCents);
  return { customerId, amount: amountCents };
}

// Charges a customer $10.50 (1050 cents).
export async function chargeCustomer(
  customerId: string,
  send: (req: ChargeRequest) => Promise<unknown>,
): Promise<unknown> {
  return send(buildCharge(customerId, PRICE_CENTS));
}
