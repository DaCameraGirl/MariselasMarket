import { days, keyText, slots } from './domain.mjs';

const [produce, meat, dairy, bakery, dry, frozen] = ['Produce', 'Meat & seafood', 'Dairy & eggs', 'Bakery', 'Dry goods', 'Frozen'];
const p = (name, qty, unit = 'each') => [name, qty, unit, produce];
const m = (name, qty, unit = 'lb') => [name, qty, unit, meat];
const d = (name, qty, unit = 'oz') => [name, qty, unit, dairy];
const b = (name, qty, unit = 'each') => [name, qty, unit, bakery];
const s = (name, qty, unit = 'oz') => [name, qty, unit, dry];
const f = (name, qty, unit = 'oz') => [name, qty, unit, frozen];

function recipe(id, name, slot, minutes, ingredients, instructions, allergens = [], dietary = [], aliases = []) {
  return { id, name, slot, minutes, baseServings: 4, instructions, allergens, dietary, aliases,
    ingredients: ingredients.map(([name, qty, unit, category]) => ({ name, qty, unit, category })) };
}
export const recipes = [
  recipe('spaghetti', 'Spaghetti and garlic bread', 'Dinner', 30, [s('Spaghetti', 16), m('Ground beef', 1), s('Marinara sauce', 24), b('Garlic bread', 1), d('Parmesan', 2)], 'Brown the beef and cook it to 160°F, then stir in marinara and simmer. Cook spaghetti according to the package. Toast the garlic bread and serve with Parmesan.', ['wheat','milk'], [], ['spaghetti','spaghetti with garlic bread','spaghetti bolognese']),
  recipe('tacos', 'Chicken tacos', 'Dinner', 25, [m('Chicken breast', 1.25), b('Corn tortillas', 8), p('Romaine lettuce', 1), p('Tomatoes', 2), d('Cheddar cheese', 4), s('Salsa', 8)], 'Season and sauté the sliced chicken to 165°F. Warm the tortillas and set out the chopped vegetables, cheese, and salsa.', ['milk']),
  recipe('burgers', 'Hamburgers and fries', 'Dinner', 35, [m('Ground beef', 1.5), b('Hamburger buns', 4), p('Russet potatoes', 1.5, 'lb'), p('Tomatoes', 1), p('Romaine lettuce', 1)], 'Cut potatoes into fries and roast until crisp. Shape beef patties and cook them to 160°F, toast the buns, and top with lettuce and tomato.', ['wheat'], [], ['burgers and fries','hamburgers','burgers']),
  recipe('chicken', 'Baked chicken, rice and vegetables', 'Dinner', 45, [m('Chicken thighs', 2), s('Rice', 1.25, 'cup'), p('Broccoli', 1), p('Carrots', 1, 'lb'), s('Olive oil', 2, 'tbsp')], 'Season and roast the chicken to 165°F. Cook rice according to the package and roast the chopped vegetables with oil.', [], [], ['baked chicken rice and veggies','baked chicken']),
  recipe('pizza', 'Homemade pizza', 'Dinner', 40, [b('Pizza dough', 1, 'lb'), s('Pizza sauce', 8), d('Mozzarella', 8), p('Bell peppers', 1)], 'Stretch the dough, spread the sauce, and top with mozzarella and sliced peppers. Bake in a hot oven until the crust is golden.', ['wheat','milk'], ['vegetarian'], ['pizza','cheese pizza']),
  recipe('chili', 'Three-bean chili', 'Dinner', 35, [s('Black beans', 15), s('Kidney beans', 15), s('Pinto beans', 15), s('Diced tomatoes', 28), p('Yellow onion', 1), s('Chili powder', 2, 'tbsp')], 'Soften chopped onion, then stir in chili powder, tomatoes, and drained beans. Simmer until thickened.', [], ['vegan','vegetarian']),
  recipe('salmon', 'Lemon salmon and potatoes', 'Dinner', 35, [m('Salmon fillets', 1.5), p('Lemons', 1), p('Baby potatoes', 1.5, 'lb'), p('Green beans', 1, 'lb')], 'Roast the potatoes first, then add the green beans and salmon with sliced lemon. Roast until the fish reaches 145°F and the vegetables are tender.', ['fish']),
  recipe('stirfry', 'Chicken and broccoli stir-fry', 'Dinner', 25, [m('Chicken breast', 1.25), p('Broccoli', 1), s('Rice', 1.25, 'cup'), s('Soy sauce', 3, 'tbsp'), p('Garlic', 3)], 'Start the rice. Stir-fry bite-size chicken pieces, then add broccoli, minced garlic and soy sauce. Cook the chicken to 165°F. Serve over rice.', ['soy','wheat'], [], ['chicken stir fry']),
  recipe('oats', 'Berry oatmeal', 'Breakfast', 15, [s('Rolled oats', 2, 'cup'), f('Frozen blueberries', 8), d('Milk', 4, 'cup')], 'Simmer the oats in milk, stirring occasionally. Top with warmed blueberries.', ['milk'], ['vegetarian'], ['oatmeal','blueberry oatmeal']),
  recipe('eggs', 'Scrambled eggs and toast', 'Breakfast', 15, [d('Eggs', 8, 'each'), b('Sandwich bread', 8, 'oz'), d('Butter', 2, 'tbsp')], 'Whisk eggs and scramble gently in butter. Toast the bread and serve warm.', ['egg','wheat','milk'], ['vegetarian'], ['scrambled eggs','eggs and toast']),
  recipe('pancakes', 'Banana pancakes', 'Breakfast', 20, [p('Bananas', 2), s('All-purpose flour', 1.5, 'cup'), d('Milk', 1, 'cup'), d('Eggs', 2, 'each'), s('Baking powder', 2, 'tsp')], 'Mash bananas and stir together the batter. Cook small portions on a lightly greased skillet, flipping when bubbles appear.', ['egg','milk','wheat'], ['vegetarian'], ['pancakes']),
  recipe('yogurt', 'Yogurt and berry bowls', 'Breakfast', 10, [d('Greek yogurt', 24), p('Strawberries', 1, 'lb'), s('Granola', 8)], 'Divide yogurt between bowls and top with chopped strawberries and granola.', ['milk'], ['vegetarian'], ['yogurt parfait','yogurt bowls']),
  recipe('turkey', 'Turkey sandwich lunchbox', 'School lunch', 15, [m('Deli turkey', 12, 'oz'), b('Sandwich bread', 12, 'oz'), d('Cheddar cheese', 4), p('Apples', 4), p('Baby carrots', 8, 'oz')], 'Assemble turkey and cheddar sandwiches. Pack with apples and carrots in a lunchbox with an ice pack.', ['wheat','milk'], [], ['turkey sandwich','turkey sandwiches']),
  recipe('hummus', 'Hummus and veggie wraps', 'School lunch', 15, [b('Flour tortillas', 4), s('Hummus', 8), p('Cucumber', 1), p('Carrots', 8, 'oz'), p('Romaine lettuce', 1)], 'Spread hummus on tortillas, add sliced vegetables, and roll snugly. Keep chilled until lunch.', ['wheat','sesame'], ['vegan','vegetarian'], ['veggie wraps','hummus wraps']),
  recipe('quesadilla', 'Black bean quesadillas', 'Lunch', 20, [b('Flour tortillas', 8), s('Black beans', 15), d('Cheddar cheese', 8), s('Salsa', 8)], 'Fill tortillas with drained beans and cheese, then toast in a skillet until golden. Serve with salsa.', ['wheat','milk'], ['vegetarian'], ['quesadillas']),
  recipe('salad', 'Chickpea cucumber salad', 'Lunch', 15, [s('Chickpeas', 30), p('Cucumber', 1), p('Tomatoes', 3), p('Lemons', 1), s('Olive oil', 2, 'tbsp')], 'Toss drained chickpeas with diced cucumber and tomatoes. Dress with lemon juice and olive oil.', [], ['vegan','vegetarian'], ['chickpea salad']),
  recipe('soup', 'Tomato soup and grilled cheese', 'Lunch', 25, [s('Tomato soup', 32), b('Sandwich bread', 12, 'oz'), d('Cheddar cheese', 8), d('Butter', 2, 'tbsp')], 'Warm the soup and grill buttered cheddar sandwiches until crisp on both sides.', ['wheat','milk'], ['vegetarian'], ['grilled cheese']),
  recipe('fruit', 'Apple slices and cheddar', 'Snacks', 10, [p('Apples', 4), d('Cheddar cheese', 8)], 'Slice apples and cheddar just before serving.', ['milk'], ['vegetarian'], ['apples and cheese']),
  recipe('popcorn', 'Stovetop popcorn', 'Snacks', 10, [s('Popcorn kernels', .5, 'cup'), s('Olive oil', 2, 'tbsp')], 'Heat oil and kernels in a covered pot. Shake occasionally and remove from heat when popping slows.', [], ['vegan','vegetarian'], ['popcorn']),
  recipe('smoothie', 'Banana berry smoothie', 'Snacks', 10, [p('Bananas', 2), f('Frozen blueberries', 12), d('Milk', 3, 'cup'), d('Greek yogurt', 6)], 'Blend the milk, fruit, and yogurt until smooth. Serve immediately.', ['milk'], ['vegetarian'], ['smoothie']),
  { ...recipe('holiday-turkey','Holiday turkey and herbed potatoes','Dinner',105,[m('Turkey breast',3),p('Baby potatoes',2,'lb'),p('Green beans',1,'lb'),s('Olive oil',2,'tbsp'),p('Lemons',1)],
    'Roast the seasoned turkey breast to an internal temperature of 165°F. Roast the potatoes until tender, and serve with steamed green beans.'),
    occasions:['Thanksgiving','Christmas','holiday'] },
  { ...recipe('celebration-pasta','Celebration baked pasta','Dinner',50,[s('Penne',16),s('Marinara sauce',24),d('Mozzarella',12),p('Zucchini',2)],
    'Cook the pasta and sauté the zucchini. Combine with marinara, top with mozzarella, and bake until bubbling.', ['wheat','milk'],['vegetarian']),
    occasions:['birthday','Easter','celebration','New Year'] },
];

const sides = [
  recipe('side-garlic', 'Garlic bread', 'Dinner', 10, [b('Garlic bread', 1)], 'Toast the garlic bread according to its package directions.', ['wheat','milk'], ['vegetarian']),
  recipe('side-rice', 'Steamed rice', 'Dinner', 20, [s('Rice', 1.25, 'cup')], 'Rinse and cook the rice according to its package.', [], ['vegan','vegetarian'], ['rice','white rice']),
  recipe('side-broccoli', 'Steamed broccoli', 'Dinner', 10, [p('Broccoli', 1)], 'Cut into florets and steam until tender.', [], ['vegan','vegetarian'], ['broccoli']),
  recipe('side-fries', 'Oven fries', 'Dinner', 35, [p('Russet potatoes', 1.5, 'lb'), s('Olive oil', 2, 'tbsp')], 'Cut the potatoes into fries, toss with oil, and roast until crisp.', [], ['vegan','vegetarian'], ['fries','french fries']),
  recipe('side-vegetables', 'Roasted vegetables', 'Dinner', 30, [p('Broccoli', 1), p('Carrots', 1, 'lb'), s('Olive oil', 2, 'tbsp')], 'Chop the vegetables, toss with oil, and roast until browned and tender.', [], ['vegan','vegetarian']),
  recipe('side-salad', 'Garden salad', 'Dinner', 10, [p('Romaine lettuce', 1), p('Tomatoes', 2), p('Cucumber', 1), s('Olive oil', 2, 'tbsp')], 'Chop the vegetables and dress them with olive oil.', [], ['vegan','vegetarian'], ['green salad']),
  recipe('roast-chicken', 'Roast chicken', 'Dinner', 45, [m('Chicken thighs', 2), s('Olive oil', 1, 'tbsp')], 'Season and roast the chicken to 165°F.', [], [], ['roasted chicken']),
];
const separator = /\s*(?:,\s*(?:and\s+)?|\+|\band\b|\bwith\b)\s*/g;
function matchMeal(name, namedRecipes) {
  const direct = namedRecipes.get(name) ?? namedRecipes.get(name.replace(/ with /g, ' and '));
  if (direct) return direct;
  const matches = [...name.matchAll(separator)];
  if (!matches.length || matches.length > 10) return null;
  function components(start) {
    const tail = namedRecipes.get(name.slice(start).trim());
    if (tail) return [tail];
    for (const match of matches) {
      if (match.index <= start) continue;
      const first = namedRecipes.get(name.slice(start, match.index).trim());
      if (!first) continue;
      const rest = components(match.index + match[0].length);
      if (rest) return [first, ...rest];
    }
    return null;
  }
  const parts = components(0);
  if (!parts) return null;
  return {
    name: parts.map(part => part.name).join(' + '),
    slot: parts[0].slot,
    baseServings: 4,
    ingredients: parts.flatMap(part => part.ingredients.map(item => ({ ...item, qty: item.qty * 4 / part.baseServings }))),
    instructions: parts.map(part => part.name + ': ' + part.instructions).join('\n'),
    allergens: [...new Set(parts.flatMap(part => part.allergens))],
    dietary: parts[0].dietary.filter(diet => parts.every(part => part.dietary.includes(diet))),
  };
}

const weekday = /^(mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs(?:day)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\b[\s,:–—-]*/i;
const slotPrefix = /^(breakfast|school lunch|lunch|dinner|snacks?)\s*[:–—-]\s*/i;
export function interpretMenu(value, library = recipes, defaultDay = 0) {
  const names = new Map([...sides, ...library].flatMap(recipe =>
    [recipe.name, ...(recipe.aliases ?? [])].map(name => [keyText(name), recipe])));
  let activeDay = defaultDay;
  return value.split(/\r?\n|;/).map(line => line.trim().replace(/^[-•*]\s*/, '')).filter(Boolean).flatMap(line => {
    const day = line.match(weekday);
    if (day) activeDay = days.findIndex(value => value.toLowerCase().startsWith(day[1].slice(0, 3).toLowerCase()));
    const rest = day ? line.slice(day[0].length) : line;
    const slot = rest.match(slotPrefix);
    const name = slot ? rest.slice(slot[0].length).trim() : rest.trim();
    if (!name) return [];
    const requested = keyText(name.replace(/[,+]/g, ' and ')).replace(/^(make|cook|have|serve) /, '')
      .replace(/ for (breakfast|lunch|dinner|the family|\d+(?: people| servings)?)$/, '').replace(/ and and /g, ' and ');
    const recipe = names.get(keyText(name)) ?? matchMeal(requested, names);
    const fallbackSlot = name.match(/ for (breakfast|lunch|dinner)\W*$/i)?.[1].toLowerCase();
    return [{ day: activeDay, slot: slots.find(value => value.toLowerCase() === slot?.[1].toLowerCase())
      ?? (slot?.[1].toLowerCase() === 'snack' ? 'Snacks' : null)
      ?? slots.find(value => value.toLowerCase() === fallbackSlot) ?? recipe?.slot ?? 'Dinner',
      name, recipe, leftover: /\bleftovers?\b/i.test(name) }];
  });
}
