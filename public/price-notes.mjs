import { keyText } from './domain.mjs';

export const noteRetailers = {
  walmart: 'Walmart', 'winn-dixie': 'Winn-Dixie', publix: 'Publix', kroger: 'Kroger',
};

export function recentPriceNotes(notes, items, zip, now = Date.now()) {
  const lines = new Set(items.map(item => item.id));
  const latest = new Map();
  for (const note of notes ?? []) {
    const time = Date.parse(note.observedAt);
    if (!lines.has(note.lineId) || note.zip !== zip || !noteRetailers[note.retailer]
      || !Number.isSafeInteger(note.priceCents) || note.priceCents <= 0
      || !Number.isFinite(time) || time > now + 30_000 || now - time > 7 * 86_400_000) continue;
    const key = JSON.stringify([note.lineId, keyText(note.productName), keyText(note.size), note.retailer,
      keyText(note.store), note.method]);
    const previous = latest.get(key);
    if (!previous || Date.parse(previous.observedAt) < time) latest.set(key, note);
  }
  return [...latest.values()].sort((a, b) => a.lineId.localeCompare(b.lineId)
    || a.priceCents - b.priceCents || a.retailer.localeCompare(b.retailer));
}
