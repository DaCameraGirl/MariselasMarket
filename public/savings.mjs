import { isCents } from './pricing.mjs';

export function validWindow(terms, now) {
  const start = Date.parse(terms?.startsAt), end = Date.parse(terms?.endsAt);
  return Number.isFinite(start) && Number.isFinite(end) && now >= start && now < end;
}
export function applyCoupons(offer, priceCents, packs, promoApplied, context) {
  const candidates = (Array.isArray(offer.coupons) ? offer.coupons : []).filter(coupon => coupon?.id && !context.blocked?.has(coupon.id)
    && validWindow(coupon, context.now) && Number.isInteger(coupon.minPacks) && coupon.minPacks >= 1 && packs >= coupon.minPacks
    && Number.isInteger(coupon.maxUses) && coupon.maxUses >= 1 && isCents(coupon.discountCents) && coupon.discountCents > 0
    && Array.isArray(coupon.methods) && coupon.methods.includes(offer.method)
    && typeof coupon.membersOnly === 'boolean' && (!coupon.membersOnly || context.membership)
    && typeof coupon.requiresClip === 'boolean' && (!coupon.requiresClip || context.clipped.includes(coupon.id))
    && (!promoApplied || coupon.withPromotion === true)).slice(0, 8);
  let best = { discount: 0, ids: [] };
  const groupAllowed = (a, b) => a.id !== b.id && a.group && b.group && a.group !== b.group
    && a.stackableWith?.includes(b.id) && b.stackableWith?.includes(a.id);
  function collect(start, selected, discount) {
    for (let i = start; i < candidates.length; i++) {
      const coupon = candidates[i];
      if (!selected.every(other => groupAllowed(coupon, other))) continue;
      const picks = [...selected, coupon];
      const applied = Math.min(priceCents, discount + coupon.discountCents * Math.min(coupon.maxUses, Math.floor(packs / coupon.minPacks)));
      if (applied > best.discount) best = { discount: applied, ids: picks.map(row => row.id) };
      collect(i + 1, picks, applied);
    }
  }
  collect(0, [], 0);
  return best;
}
