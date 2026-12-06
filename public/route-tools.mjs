export function routeEstimate(stops, settings) {
  const pickups = stops.filter(stop => ['Pickup', 'Shelf'].includes(stop.method));
  const mileValues = pickups.map(stop => stop.store?.roadMiles ?? stop.store?.distance);
  const complete = mileValues.every(miles => typeof miles === 'number' && Number.isFinite(miles) && miles >= 0);
  const miles = complete ? mileValues.reduce((sum, value) => sum + 2 * value, 0) : null;
  const speed = settings.averageMph > 0 ? settings.averageMph : 25;
  const minutes = miles === null ? null : Math.ceil(miles / speed * 60 + pickups.length * (settings.stopMinutes ?? 0));
  return { miles, minutes, approximate: pickups.some(stop => stop.store?.roadMiles == null) };
}
export function directions(address) {
  return 'https://www.google.com/maps/dir/?' + new URLSearchParams({ api: '1', destination: address, travelmode: 'driving' });
}
export function storeChecklist(lines) {
  const shops = new Map();
  for (const row of lines) {
    const key = row.offer.storeKey + '/' + row.offer.method;
    const store = shops.get(key) ?? { offer: row.offer, items: [] };
    store.items.push(row);
    shops.set(key, store);
  }
  return [...shops.values()];
}
export function bulkCheck(need, options, constraints) {
  if (!need || !(need.qty > 0)) return [];
  return options.map(row => {
    const packageCapacity = constraints.maxPacks;
    const purchases = row.packs;
    const excess = row.excess;
    const weeks = constraints.weekly > 0 ? row.quantity / constraints.weekly : null;
    const overStorage = packageCapacity != null && purchases > packageCapacity
      || constraints.maxUnits != null && row.quantity > constraints.maxUnits;
    const eligible = !overStorage && (constraints.weeks == null || weeks !== null && weeks <= constraints.weeks);
    return { ...row, weeks, eligible, excess, overStorage };
  }).sort((a, b) => Number(b.eligible) - Number(a.eligible) || a.total - b.total || a.excess - b.excess);
}
export function breakEven(clubPrice, smallerPrice, fee, expectedBaskets) {
  if (clubPrice === null || smallerPrice === null || fee === null) return null;
  const savings = smallerPrice - clubPrice;
  if (!(savings > 0)) return { savings, purchases: null, annualNet: expectedBaskets ? savings * expectedBaskets - fee : null };
  return { savings, purchases: Math.ceil(fee / savings), annualNet: expectedBaskets ? savings * expectedBaskets - fee : null };
}
