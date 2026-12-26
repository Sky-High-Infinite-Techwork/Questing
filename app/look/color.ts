// Mixing colors for the scenery, so a season, an hour and the weather can all shade one color.
export type Rgb = readonly [red: number, green: number, blue: number];

export function rgb(hex: string): Rgb {
  if (!/^#[0-9A-F]{6}$/i.test(hex)) throw new Error(`"${hex}" is not a six-digit hex color.`);
  const channel = (start: number) => Number.parseInt(hex.slice(start, start + 2), 16);
  return [channel(1), channel(3), channel(5)];
}

/** From one color (0) to another (1). */
export function mix(from: Rgb | string, to: Rgb | string, amount: number): Rgb {
  const [a, b] = [
    typeof from === "string" ? rgb(from) : from,
    typeof to === "string" ? rgb(to) : to,
  ];
  const channel = (index: 0 | 1 | 2) => a[index] + (b[index] - a[index]) * clamp(amount);
  return [channel(0), channel(1), channel(2)];
}

export function hex(color: Rgb): string {
  return `#${color.map((channel) => Math.round(channel).toString(16).padStart(2, "0")).join("")}`;
}

export function clamp(value: number): number {
  return Math.max(0, Math.min(1, value));
}

/** Rises softly from 0 to 1 as the value goes from start to end. */
export function ease(start: number, end: number, value: number): number {
  const share = clamp((value - start) / (end - start));
  return share * share * (3 - 2 * share);
}
