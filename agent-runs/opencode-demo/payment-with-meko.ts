// Acme Pay — API Conventions > Money:
// "Amounts in requests and responses are integers in minor units (cents). Floats are rejected."

export type MinorUnits = number;

export function toMinorUnits(dollars: number): MinorUnits {
  if (!Number.isFinite(dollars)) {
    throw new TypeError(`Amount must be a finite number, got: ${dollars}`);
  }
  const cents = Math.round(dollars * 100);
  if (!Number.isInteger(cents)) {
    throw new TypeError(`Amount must be representable in integer cents, got: ${dollars}`);
  }
  return cents;
}

export function assertMinorUnits(amount: unknown): asserts amount is MinorUnits {
  if (typeof amount !== "number" || !Number.isInteger(amount)) {
    throw new TypeError(
      `Amount must be an integer in minor units (cents); floats are rejected. Got: ${amount}`
    );
  }
}

export interface ChargeResult {
  id: string;
  amount: MinorUnits;
  currency: string;
  status: "succeeded" | "failed";
}

export async function chargeCustomer(
  api: { charge: (req: { amount: MinorUnits; currency: string }) => Promise<ChargeResult> },
  customerId: string,
  amount: MinorUnits,
  currency = "usd"
): Promise<ChargeResult> {
  assertMinorUnits(amount);
  return api.charge({ amount, currency });
}

export const CHARGE_AMOUNT_CENTS: MinorUnits = 1050; // $10.50
