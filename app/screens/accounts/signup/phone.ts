// Phone numbers as a person types and reads them. The shared contract checks them.

/** The ten digits after +1. Autofill often adds the 1 itself, and no area code starts with it. */
export function phoneDigits(typed: string): string {
  return typed.replace(/\D/g, "").replace(/^1/, "").slice(0, 10);
}

/** Shows digits like (307) 555-0100, as far as they have been typed. */
export function showPhone(digits: string): string {
  if (digits.length < 4) return digits;
  const start = `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}`;
  return digits.length < 7 ? start : `${start}-${digits.slice(6)}`;
}
