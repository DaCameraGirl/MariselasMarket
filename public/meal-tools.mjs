import { convert, days, keyText, slots, tidy } from './domain.mjs';
import { validDate } from './household.mjs';

export const isExpired = (item, today) => validDate(item.expiration) && item.expiration < today;
export const own = (item, stock, today) => stock
  .filter(row => !isExpired(row, today) && keyText(row.name) === keyText(item.name))
  .reduce((sum, row) => sum + (convert(row.qty, row.unit, item.unit) ?? 0), 0);

export function menuRequest(input, defaults) {
  const value = tidy(input);
  const size = value.match(/\b(?:for|feed)\s+(\d{1,2}|seven|six|five|four|three|two|one|eight|nine|ten)\s+(?:people|servings|persons|family members)\b/i)?.[1]?.toLowerCase();
  const words = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
  const price = value.match(/\$\s*(\d{1,5}(?:\.\d{1,2})?)\s*(?:grocery\s+)?(?:budget)?/);
  const patterns = { Breakfast: /\bbreakfasts?\b/i, Lunch: /(?<!school )\blunch(?:es)?\b/i,
    'School lunch': /\bschool lunch(?:es)?\b/i, Dinner: /\bdinners?\b/i, Snacks: /\bsnacks?\b/i };
  const submitted = slots.filter(slot => patterns[slot].test(value));
  const selected = [...new Set(['Dinner', ...submitted])];
  const maxMinutes = Number(value.match(/(?:under|within|at most)\s+(\d{1,3})\s*(?:minutes|min)\b/i)?.[1] ?? 0);
  return { servings: Math.max(1, Math.min(100, words[size] ?? (Number(size) || defaults.size))),
    budgetCents: price ? Math.round(Number(price[1]) * 100) : null, slots: selected, maxMinutes,
    pantryFirst: /pantry|already|on hand/i.test(value), batch: /batch|leftovers/i.test(value),
    occasion: value.match(/\b(?:for|on)\s+(Thanksgiving|Christmas|Easter|New Year(?:'s)?|birthday|holiday|celebration)\b/i)?.[1] ?? '',
  };
}

export function suggestMenu(library, stock, constraints, today, options = {}) {
  const uses = new Map(), ingredients = new Set(), result = [];
  const eligible = library.filter(recipe => recipe.ingredients?.length &&
    (!constraints.maxMinutes || recipe.minutes && recipe.minutes <= constraints.maxMinutes)
    && (!options.acceptable || options.acceptable(recipe)));
  for (const [day] of days.entries()) for (const slot of constraints.slots) {
    if (constraints.batch && slot === 'Dinner' && day % 3 === 2 && result.some(row => row.day === day - 1 && row.slot === 'Dinner')) {
      result.push({ day, slot, leftFromDay: day - 1, servings: constraints.servings, recipe: null });
      continue;
    }
    const candidates = eligible.filter(recipe => recipe.slot === slot);
    const score = recipe => {
      const demand = constraints.servings / recipe.baseServings;
      const coverage = recipe.ingredients.reduce((sum, item) => sum + Math.min(1, own(item, stock, today) / (item.qty * demand)), 0);
      const repeat = recipe.ingredients.filter(item => ingredients.has(keyText(item.name))).length;
      const deal = recipe.ingredients.filter(item => options.deals?.has(keyText(item.name))).length;
      const useFirst = recipe.ingredients.filter(item => options.priorityNames?.has(keyText(item.name))).length;
      const eventMatch = constraints.occasion && Array.isArray(recipe.occasions)
        && recipe.occasions.some(event=>keyText(constraints.occasion).includes(keyText(event)));
      return coverage * (constraints.pantryFirst ? 9 : constraints.budgetCents!==null ? 7 : 3)
        + repeat * (constraints.budgetCents!==null?1.6:0.8) + deal * 2 + useFirst * 12 + (eventMatch && day===5?24:0)
        - (uses.get(recipe.id) ?? 0) * 7
        - (recipe.minutes ?? 25) / 100;
    };
    const recipe = candidates.sort((a, b) => score(b) - score(a))[0];
    if (!recipe) continue;
    uses.set(recipe.id, (uses.get(recipe.id) ?? 0) + 1);
    for (const item of recipe.ingredients) ingredients.add(keyText(item.name));
    const batch = constraints.batch && slot === 'Dinner' && day % 3 === 1 && day + 1 < days.length;
    result.push({ day, slot, recipe, servings: Math.min(100, constraints.servings * (batch ? 2 : 1)) });
  }
  return result;
}

const quantities = { '½': ' 1/2', '¼': ' 1/4', '¾': ' 3/4', '⅓': ' 1/3', '⅔': ' 2/3', '⅛': ' 1/8' };
const unitMap = { teaspoon:'tsp', teaspoons:'tsp', tablespoon:'tbsp', tablespoons:'tbsp', tbs:'tbsp',
  cups:'cup', pounds:'lb', pound:'lb', lbs:'lb', ounces:'oz', ounce:'oz', 'fluid ounces':'fl oz',
  grams:'g', gram:'g', kilograms:'kg', kilogram:'kg', liters:'l', liter:'l', milliliters:'ml', milliliter:'ml',
  packages:'pack', package:'pack', cans:'each', can:'each', cloves:'each', clove:'each' };
const measures = 'fluid ounces|fl oz|tablespoons?|teaspoons?|tbsp|tsp|tbs|cups?|pounds?|lbs?|ounces?|oz|kilograms?|kg|grams?|g|milliliters?|ml|liters?|l|packages?|pack|each|cans?|cloves?';
const fraction = value => value.split(' ').reduce((sum, term) => {
  const [top, bottom] = term.split('/').map(Number);
  return sum + (bottom === undefined ? top : top / bottom);
}, 0);
export function parseIngredientText(line) {
  const source = tidy(line.replace(/^[\s•*\-]+/, '').replace(/[½¼¾⅓⅔⅛]/g, ch => quantities[ch]));
  const part = source.match(/^(\d+(?:\.\d+)?(?:\s+\d+\/\d+)?|\d+\/\d+)\s+(.+)$/);
  if (!part || /^\d+\s*[-–]\s*\d+/.test(source)) return null;
  const [number, tail] = [part[1], part[2]];
  const qty = fraction(number);
  if (!(qty > 0) || !Number.isFinite(qty)) return null;
  const measure = tail.match(new RegExp('^(' + measures + ')\\.?\\s+(?:of\\s+)?(.+)$', 'i'));
  const rawUnit = measure?.[1]?.toLowerCase() ?? 'each';
  const name = tidy(measure?.[2] ?? tail).slice(0, 100);
  return name ? { qty, name, unit: unitMap[rawUnit] ?? rawUnit, category: 'Other' } : null;
}
export function importRecipeText(raw) {
  const lines = String(raw).slice(0, 36_000).split(/\r?\n/).map(tidy).filter(Boolean);
  const name = (lines[0] ?? '').slice(0, 100);
  const serving = lines.find(line => /^(serves|servings?|yield)\b/i.test(line))?.match(/\d{1,3}/)?.[0];
  const baseServings = Math.min(100, Number(serving ?? 4)) || 4;
  const time = lines.find(line => /^(total|cook|prep)\s+time\b/i.test(line))?.match(/\d+/)?.[0];
  const ingredientStart = lines.findIndex(line => /^ingredients\b/i.test(line));
  const instructionStart = lines.findIndex(line => /^(?:steps|directions|instructions|method|preparation)\b/i.test(line));
  const content = lines.slice(ingredientStart < 0 ? 1 : ingredientStart + 1, instructionStart < 0 ? undefined : instructionStart)
    .filter(line => !/^(?:servings?|serves|yield|(?:total|cook|prep)\s+time)\b/i.test(line));
  return { name, baseServings, minutes: time ? Number(time) : null,
    ingredients: content.map(parseIngredientText).filter(Boolean),
    unresolved: content.filter(line => !parseIngredientText(line)),
    instructions: instructionStart < 0 ? '' : lines.slice(instructionStart + 1).join('\n') };
}
