import test from 'node:test';
import assert from 'node:assert/strict';
import { recentPriceNotes } from '../public/price-notes.mjs';

test('recent entered prices keep the latest store observation and exclude stale or other-ZIP values', () => {
  const now = Date.parse('2026-12-11T12:00:00Z');
  const base = { lineId: 'milk', itemName: 'Milk', productName: 'Whole milk', size: '1 gal',
    retailer: 'walmart', store: 'Store 1', zip: '45202', method: 'Pickup' };
  const rows = [
    { ...base, id: 'old', priceCents: 100, observedAt: '2026-12-01T12:00:00Z' },
    { ...base, id: 'before', priceCents: 200, observedAt: '2026-12-10T12:00:00Z' },
    { ...base, id: 'latest', priceCents: 300, observedAt: '2026-12-11T11:00:00Z' },
    { ...base, id: 'other-zip', zip: '45203', priceCents: 50, observedAt: '2026-12-11T11:00:00Z' },
    { ...base, id: 'other-item', lineId: 'eggs', priceCents: 50, observedAt: '2026-12-11T11:00:00Z' },
    { ...base, id: 'publix', retailer: 'publix', priceCents: 400, observedAt: '2026-12-11T11:00:00Z' },
  ];
  assert.deepEqual(recentPriceNotes(rows, [{ id: 'milk' }], '45202', now).map(row => row.id), ['latest', 'publix']);
});
