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

export function useFirstIngredients(items,today,days=5) {
  const through=addDays(today,days);
  return items.filter(item=>validDate(item.expiration)&&item.expiration>=today&&item.expiration<=through&&item.qty>0)
    .sort((a,b)=>a.expiration.localeCompare(b.expiration)||a.name.localeCompare(b.name));
}

export function replenishmentSuggestions(items,usage,today) {
  return pantryWarnings(items,usage,today).filter(row=>row.low&&Number.isFinite(row.item.reorderQty)&&row.item.reorderQty>0)
    .map(row=>({item:row.item,qty:row.item.reorderQty,reason:'At or below '+row.item.lowStock+' '+row.item.unit}));
}
