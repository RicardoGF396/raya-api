/// BR-10: every concept adds to what a person is paid, except a shortage, which takes from it.
export type PayItemType = 'transport_allowance' | 'bonus' | 'back_pay' | 'shortage' | 'extra';

export function signedPayItemCents(type: PayItemType, amountCents: number): number {
  return type === 'shortage' ? -Math.abs(amountCents) : Math.abs(amountCents);
}
