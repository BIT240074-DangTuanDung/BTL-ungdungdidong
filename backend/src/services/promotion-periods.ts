export const maxDiscountPeriods = 12;

export function includesDiscountPeriod(firstPeriod: string | null, periods: number, period: string) {
  if (!firstPeriod) return false;
  const monthIndex = (value: string) => Number(value.slice(0, 4)) * 12 + Number(value.slice(5));
  const elapsed = monthIndex(period) - monthIndex(firstPeriod);
  return elapsed >= 0 && elapsed < periods;
}
