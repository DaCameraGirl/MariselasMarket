import { tidy } from './domain.mjs';
import { validDate } from './household.mjs';

const money = /(-?\$?\s?\d{1,6}(?:,\d{3})*\.\d{2})-?\s*$/;
const amount = text => {
  const found = text.match(money);
  if (!found) return null;
  const cents = Math.round(Number(found[1].replace(/[$,\s-]/g, '')) * 100);
  return { cents, index: found.index, negative: found[1].includes('-') || found[0].trim().endsWith('-') };
};
const checkout = /^(?:grand total|total(?: sale| paid| amount)?|amount due|balance due|sale total)\b/i;
const taxLabel = /\b(?:sales\s*tax|state\s*tax|tax(?:\s+\d+(?:\.\d+)?\s*%)?)\b/i;
const discountLabel = /\b(?:coupon|discount|savings|loyalty reduction|promo(?:tion)?)\b/i;
const nonItem = /^(?:subtotal|sub total|tax|change|balance|card|debit|credit|cash|tender|approval|transaction|register|visa|mastercard|store #|items sold)\b/i;
function extractDate(lines) {
  for (const line of lines) {
    const iso = line.match(/\b(20\d{2})[-./](\d{1,2})[-./](\d{1,2})\b/);
    const us = line.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](20\d{2}|\d{2})\b/);
    const [, year, month, day] = iso ?? (us ? [null, us[3].length === 2 ? '20' + us[3] : us[3], us[1], us[2]] : []);
    if (!year) continue;
    const candidate = year + '-' + month.padStart(2, '0') + '-' + day.padStart(2, '0');
    if (validDate(candidate)) return candidate;
  }
  return null;
}
export function extractReceipt(text) {
  const lines = String(text).slice(0, 100_000).split(/\r?\n/).map(tidy).filter(Boolean);
  const store = lines.find(line => /^[A-Za-z][A-Za-z0-9 .&'’-]{2,65}$/.test(line)
    && !/^(receipt|sales receipt|thank|welcome|customer copy|official receipt|a copy)/i.test(line)) ?? '';
  const totals = [], taxes = [], discounts = [], items = [];
  let summaryStarted = false;
  for (const line of lines) {
    const value = amount(line);
    if (!value) continue;
    const label = line.slice(0, value.index).replace(/[$:\s]+$/g, '').trim();
    if (checkout.test(label) && !/\b(tax|discount|saving)\b/i.test(label) && !value.negative) {
      totals.push(value.cents);
      summaryStarted = true;
      continue;
    }
    if (taxLabel.test(label) && !value.negative) {
      taxes.push({ total: /^total\s+tax/i.test(label), cents: value.cents });
      continue;
    }
    if (discountLabel.test(label)) {
      discounts.push({ total: /^(?:total |you saved|savings total)/i.test(label), cents: value.cents });
      continue;
    }
    if (summaryStarted || nonItem.test(label) || value.negative || !/[a-z]{2}/i.test(label)) continue;
    const count = label.match(/^(\d{1,4})\s*(?:[x×]|@)\s*/i);
    const name = tidy(count ? label.slice(count[0].length) : label);
    if (!name || name.length > 100) continue;
    items.push({ name, qty: count ? Number(count[1]) : 1, unit: 'each', category: 'Other', paidCents: value.cents });
  }
  const aggregate = values => values.findLast(row => row.total)?.cents
    ?? (values.length ? values.reduce((sum, row) => sum + row.cents, 0) : null);
  return {
    store, date: extractDate(lines), total: totals.at(-1) ?? null,
    tax: aggregate(taxes), discounts: aggregate(discounts), items,
  };
}
