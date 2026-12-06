import { addDays, dateKey, monday } from './state.mjs';

export function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T12:00:00');
  return !Number.isNaN(date.valueOf()) && dateKey(date) === value;
}
export function budgetPeriods(day) {
  const week = monday(new Date(day + 'T12:00:00'));
  return { week: { begin: week, end: addDays(week, 7) },
    month: { begin: day.slice(0, 7) + '-01',
      end: dateKey(new Date(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 1)) },
    year: { begin: day.slice(0, 4) + '-01-01', end: String(Number(day.slice(0,4)) + 1) + '-01-01' } };
}
export function ledger(receipts, budgets, day) {
  const periods = budgetPeriods(day);
  return Object.fromEntries(Object.entries(periods).map(([name, { begin, end }]) => {
    const periodKey = name === 'month' ? begin.slice(0, 7) : name === 'year' ? begin.slice(0,4) : begin;
    const limit = budgets?.[name]?.[periodKey] ?? null;
    const purchases = receipts.filter(receipt => receipt.date >= begin && receipt.date < end);
    const spent = purchases.reduce((sum, receipt) => sum + receipt.total, 0);
    return [name, { begin, end, limit, spent, remaining: limit === null ? null : limit - spent, purchases, periodKey }];
  }));
}
export function centsFromField(value) {
  const raw = String(value ?? '').trim();
  if (raw === '') return null;
  if (!/^\d{1,6}(?:\.\d{1,2})?$/.test(raw)) throw new Error('Enter a dollar amount with up to two decimal places.');
  return Math.round(Number(raw) * 100);
}
