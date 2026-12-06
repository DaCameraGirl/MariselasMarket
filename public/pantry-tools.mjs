import { keyText, convert } from './domain.mjs';
import { addDays } from './state.mjs';
import { validDate } from './household.mjs';

export const storageAreas = ['Pantry', 'Refrigerator', 'Freezer', 'Other'];
export function pantryWarnings(items, usage, today) {
  const near = addDays(today, 5);
  const from = addDays(today, -55);
  return items.map(item => {
    const expiration = validDate(item.expiration) ? item.expiration : null;
    const matched = usage.filter(entry => entry.date >= from && entry.date <= today && keyText(entry.name) === keyText(item.name)
      && (entry.barcode ?? '') === (item.upc ?? ''));
    const rate = new Set(matched.map(row => row.date)).size >= 2 ? matched.reduce((sum, row) =>
      sum + (convert(row.qty, row.unit, item.unit) ?? 0), 0) / 56 : 0;
    const restock = rate > 0 && item.qty > 0 ? Math.min(365, Math.ceil(item.qty / rate)) : null;
    return { item, expired: Boolean(expiration && expiration < today), expiring: Boolean(expiration && expiration <= near && expiration >= today),
      low: Number.isFinite(item.lowStock) && item.qty <= item.lowStock, restock };
  });
}
