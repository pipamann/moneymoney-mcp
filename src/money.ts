/** Round to cents; sums of many amounts otherwise end in float noise like 623.330000000002. */
export function roundCents(value: number): number {
  return Math.round(value * 100) / 100;
}
