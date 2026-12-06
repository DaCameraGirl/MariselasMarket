# Feature and verification ledger

| Area | Working in this build | External or coverage limit |
| --- | --- | --- |
| Grocery comparison | Arbitrary grocery searches, reviewed equivalent matches, exact UPC/GTIN, up to five stores, unit sizes, dated promos, stacking with explicit permission, costed routes, store lists and maps | Checkout totals require known fees and taxes. Shared coupon limits across different grocery items require retailer confirmation. Live cross-retailer comparison stays unverified until two independent, authorized retailer sources return genuine quotes. |
| Savings | Authorization-gated weekly ads, BOGO, loyalty, clearance and coupons; current-source links; watch list and in-app alerts | Flipp’s publisher partnership is a separate commercial and rights discussion. Automatic checks are opt-in and run in a visible app session only, and only where approved. Historical observations require licensed retention. |
| Meal planning | Menus, portions, pasted recipe/photo import, approved structured recipe links, pantry-first suggestions, budget preview, batch leftovers and occasion recipes | A plan with incomplete verified checkout remains unverified against the specified budget. |
| Pantry and warehouse | Barcode reading, pantry, refrigerator and freezer inventory, label dates, stock thresholds, consumption-based suggestions, package comparison and warehouse break-even | Club results require current authorized club quotes. Storage and use figures are supplied by the household. |
| Household | Invites, owner/editor/shopper/viewer roles, shared shopping and assignments, meal requests, export, deletion, guest mode | Active app views poll for authorized updates. Offline copies contain selected menu and list snapshots. |
| Receipt and spending | On-device photo OCR, correctable receipt fields, receipt-to-pantry, purchase history, weekly/monthly/annual budgeting and retailer summaries | OCR must be reviewed before saving. Reported discounts come from entered receipts. |
| Food safety | FDA and FSIS connectors, official links, date/source and coverage disclosure, household-local identifier matching | FDA publishes enforcement data weekly. Unstructured summaries may support possible matches only. The live FSIS endpoint returned HTTP 403 from this environment; the app shows its official site and feed status. |
| Cook or Order | Local planning and receipts, provider-gated restaurant discovery, bundle selection, cook/order checkout comparison, favorites, secure optional account linking and provider-hosted checkout review | All restaurant providers await authorized credentials and native contract verification. |

## Flipp content rights

Flipp advertises NativeX for qualified media partners. The owner can discuss authorized ZIP-targeted content, branding, coupon terms, storage/redisplay, comparison use, and commercial terms through Flipp’s Media Partners channel. Keep the connector disabled until those rights and any costs are approved. [Flipp for media partners](https://corp.flipp.com/platforms-media/) · [Flipp partnership contact](https://corp.flipp.com/contact-us/)

## Checks

Run `npm ci` and `npm test`. For browser verification, use `npm run test:browser` with a supported Chrome binary. Set `MARKET_BROWSER_PATH` if needed, or install Playwright’s Chromium with `npx playwright install chromium`. Browser tests use isolated data and explicitly labeled test fixtures for receipt text, barcode images and upstream provider responses. These are verification fixtures, never published prices.

[openFDA enforcement API](https://open.fda.gov/apis/food/enforcement/) · [USDA FSIS Recall API](https://catalog.data.gov/dataset/recall-api) · [Current USDA notices](https://www.fsis.usda.gov/recalls) · [FoodKeeper](https://www.foodsafety.gov/keep-food-safe/foodkeeper-app)
