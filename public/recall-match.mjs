import { gtinKey, keyText } from './domain.mjs';

const tokens = text => keyText(text).split(' ').filter(word => word.length >= 3);
const normLot = value => typeof value === 'string' ? value.trim().toUpperCase() : '';
export function compareRecall(notice, item) {
  if (!notice || !item) return null;
  if (item.purchaseDate && (notice.purchaseFrom && item.purchaseDate < notice.purchaseFrom
    || notice.purchaseThrough && item.purchaseDate > notice.purchaseThrough)) return null;
  const bar = gtinKey(item.upc);
  const codes = (notice.upcs ?? []).map(gtinKey).filter(Boolean);
  if (bar && codes.length && !codes.includes(bar)) return null;
  const lot = normLot(item.lot);
  const lots = (notice.lots ?? []).map(normLot).filter(Boolean);
  if (lot && notice.completeLotList === true && lots.length && !lots.includes(lot)) return null;
  const barcodeMatch = bar && codes.includes(bar);
  const lotMatch = lot && lots.includes(lot);
  const dateMatches = !notice.purchaseFrom && !notice.purchaseThrough || Boolean(item.purchaseDate);
  const brand = tokens(item.brand);
  const description = new Set(tokens(notice.product + ' ' + notice.firm));
  const product = tokens(item.name);
  const nameMatch = product.length > 0 && product.every(word => description.has(word))
    && (product.length >= 2 || brand.length > 0 && brand.every(word => description.has(word)));
  // Unstructured agency summaries may omit qualifying package, location or date details.
  if (barcodeMatch && lotMatch && dateMatches && notice.scopeVerified === true) return 'Confirmed identifier match';
  if (barcodeMatch || lotMatch && nameMatch || nameMatch) return 'Possible match';
  return null;
}
export function matchNotices(sources, purchases) {
  return sources.flatMap(source => source.notices.map(notice => ({
    notice, source: source.state, matches: purchases.flatMap(item => {
      const label = compareRecall(notice, item);
      return label ? [{ item, label }] : [];
    }),
  }))).sort((a,b) => Number(Boolean(b.matches.length)) - Number(Boolean(a.matches.length))
    || b.notice.date.localeCompare(a.notice.date));
}
