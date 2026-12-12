import { groceryList } from './domain.mjs';
import { recipes } from './recipes.mjs';

const storageKey = 'mariselas-market.household.v1';
const defaultMarketProfile = { name: '', size: 4, diet: '', allergies: '' };
export const fresh = (profile = defaultMarketProfile) => ({
  household: { ...profile }, location: null, radius: 15,
  weeks: {}, pantry: [], recurring: [], favorites: [], saved: [], custom: [], preferred: [],
  retailerStores: {},
  maxStops: 2, stopCost: 0, allowMembership: false, bulk: true, memberships: [], joinMemberships: false,
  mileCents: 0, pickupFeeCents: null, deliveryFeeCents: null, averageMph: 25, stopMinutes: 8, minimumSavings: 0,
  receipts: [], budgets: { week: {}, month: {}, year: {} }, consumption: [], menuTemplates: [], mealRequests: [],
  watch: [], watchAuto:false, clipped: [], restaurantFavorites: [], mealCostComparison: null,
  priceNotes: [],
  bulkSettings: { line: '', weekly: null, weeks: null, maxPacks: null, annual: null },
});
let storageIssue = false;
export function guestState(profile) {
  const defaults = fresh(profile);
  try {
    const value = JSON.parse(localStorage.getItem(storageKey));
    return value && typeof value === 'object' && !Array.isArray(value)
      ? { ...defaults, ...value, budgets: { ...defaults.budgets, ...value.budgets } } : defaults;
  } catch {
    storageIssue = true;
    return defaults;
  }
}
export const state = guestState();
export function hasGuestData() {
  try { return localStorage.getItem(storageKey) !== null; } catch { return false; }
}
export function replaceState(value, profile) {
  const defaults = fresh(profile);
  for (const key of Object.keys(state)) if (!Object.hasOwn(defaults, key)) delete state[key];
  for (const key of Object.keys(defaults)) state[key] = value && Object.hasOwn(value, key) ? value[key] : defaults[key];
  state.budgets = { ...defaults.budgets, ...state.budgets };
}
export function persist() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(state));
    storageIssue = false;
  } catch {
    storageIssue = true;
  }
  return !storageIssue;
}
export const hasStorageIssue = () => storageIssue;
export function dateKey(date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(value => String(value).padStart(2, '0')).join('-');
}
export const parseDate = key => new Date(key + 'T12:00:00');
export function addDays(key, days) {
  const date = parseDate(key);
  date.setDate(date.getDate() + days);
  return dateKey(date);
}
export function monday(date = new Date()) {
  return addDays(dateKey(date), -((date.getDay() + 6) % 7));
}
export const library = () => [...state.custom, ...recipes];
export const emptyWeek = () => ({ meals: [], manual: [], checked: {}, overrides: {} });
export const getWeek = key => state.weeks[key] ??= emptyWeek();
export function pendingMeals(week) {
  return week.meals.filter(meal => !meal.restaurant && !meal.leftover && (!meal.ingredients.length || meal.review));
}
export function listFor(week, servings = state.household.size) {
  return groceryList(week.meals.filter(meal => !meal.review && !meal.restaurant)
    .map(meal => ({ ...meal, servings: meal.servings ?? servings })),
  state.pantry.filter(item => !item.expiration || item.expiration >= dateKey(new Date())), [...week.manual, ...state.recurring])
    .map(item => {
      const override = Object.hasOwn(week.overrides, item.id) ? week.overrides[item.id] : null;
      return override ? { ...item, ...override, id: item.id } : item;
    }).filter(item => item.qty > 0);
}
