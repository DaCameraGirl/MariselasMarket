# Marisela’s Market

**Feeding your family with love. Saving with intelligence.**

Marisela’s Market turns a seven-day meal plan into an editable, pantry-adjusted grocery list. BasketScout compares confirmed retailer offers. The personalized edition starts at seven people and household profiles can change their name, size, dietary preference, and allergy flags.

## Local use

Run with Node.js 24 or newer.

```powershell
npm ci
npm start
npm test
npm run test:browser
```

Open [Marisela’s Market](http://127.0.0.1:3000). The default local mode allows browser-only guest use. Create a household invitation with `npm run invite`, then redeem it on the Account screen. Existing guest households can be imported into a new, empty account. Invited accounts persist planner, pantry, lists, budgets and receipts in SQLite. Set `MARKET_EDITION=standard` for a generic new household starting at four people. An existing profile retains its configured size.

Authenticated households support owner, administrator, adult and restricted-member roles. Each person signs in separately, can keep a portion/diet/allergy profile, and sees synchronized shopping activity. Owners and administrators can revoke unused invitation codes; planners can assign individual grocery items through conflict-safe server updates. Read-only grocery-list links expire and can be revoked without exposing household email addresses.

## Planning, spending and shopping

- The weekly calendar supports meals, school lunches, snacks, leftovers, favorite recipes and duplication. Natural-language menus resolve against built-in and custom recipes and can combine known mains and sides. Unfamiliar dishes need ingredient review.
- Pantry stock subtracts from compatible grocery requirements. Add food, cleaning products, paper goods, toiletries and pet supplies. Grocery lists support recurring items, package/brand preferences, exact UPC/GTIN, checking off items, saving, sharing, printing and reuse.
- Enter actual receipt totals and optional purchased quantities. Weekly and monthly budgets use local calendar periods and actual receipts. Receipt lines can be added to pantry stock when first entered. Later receipt changes update purchasing history independently of inventory.
- Location uses the bundled U.S. postal dataset so it can resolve ZIP codes without a retailer account. GPS requires consent and suggests ZIP centroids for confirmation. Receipt and provider prices are separate.

## BasketScout

Quotes require a retailer, exact store, fulfillment method, package size, availability, approved HTTPS source URL, retrieval date, and the applicable service ZIP. Prices stay unavailable when these details or authorized access are missing. Exact barcode matches can be preselected after check-digit validation. Review other candidates before using them.

BasketScout compares individual merchandise prices and single- and multi-store plans over up to five orders or stops. It uses whole packages, compatible unit sizes, dated and bounded BOGO and quantity promotions, active memberships or an explicitly allowed verified membership fee, and known pickup/delivery fees. Travel uses separate round trips and the household’s cost per mile and extra-stop allowance. Incomplete baskets identify missing lines. Fees that are unknown keep the total unavailable. Checkout taxes and tips are excluded. Store-based comparison considers up to twenty store/method combinations with the broadest coverage for searches of up to three stops, or twelve combinations for four or five stops, and discloses the applicable limit. Favorites are prioritized when retrieving store quotes.

The [retailer integration guide](docs/retailers.md) covers operator configuration, the adapter contract, and Walmart Agent Gateway’s and OPD’s separate access programs. The dashboard tracks 24 retailers and programs, including the Flipp content partnership entry. Walmart OPD has a native adapter. Retailers without a provider-confirmed API contract are registered and disabled by default. Instacart is optional shopping handoff only, with its own approval gate. The application has no paid service dependencies.

The [Rakuten Advertising operator guide](docs/affiliate.md) documents the separate affiliate API client, partnership gates, private commission reporting, and the disclosure required before any approved affiliate links are published. No Rakuten product feed or Sam’s Club link is enabled in the app.

BasketScout also lets a household record its own observed prices for Walmart, Winn-Dixie, Publix, and Kroger. It keeps a dated history and compares recent entries for the same grocery item, service ZIP, and package size. These entries are labeled as household observations; they do not become verified live quotes or checkout totals. See the retailer guide for the separate, permission-gated Python page tracker.

## Cook or Order and household expansion

Cook or Order compares verified recipe ingredient checkout against authorized restaurant pickup and delivery quotes. Restaurant meals and leftovers can share a week with cooked meals. Restaurant receipts roll up into household spending. See [restaurant configuration and checkout](docs/cook-or-order.md) and the [feature and verification ledger](docs/expansion.md).

## Private review and browser experience

The review site marks live features awaiting a connection or approval as **Under construction**. Local meal planning, grocery lists, pantry tools, receipt entry and scanning, and manual Cook or Order comparisons stay available.

See the [private review package](docs/private-review.md) for HTTPS, invite-only review, the persistent volume and the container. The complete product runs at `mariselasmarket.com` in a supported browser and never requires a download or installation. Its service worker caches the browser shell, fonts and imagery. Account endpoints and retrieved prices are outside the offline cache. Account holders can save an optional encrypted offline copy of the current menu and shopping list. Signed-in changes require the server to persist; if sync fails, the app displays an unsaved state and provides a retry. Concurrent updates use an optimistic revision to prevent silent overwrites.

## Assets

- [GeoNames postal data](https://www.geonames.org/export/zip/) is available under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Its local dataset is used for postal suggestions, not retailer pricing. Precise GPS coordinates are sent only to the application for this lookup and are discarded.
- DM Sans and Playfair Display are self-hosted. Their open font licenses are in `data/`.
- The inherited `public/market.webp` was created with built-in image generation. Prompt: “Photorealistic natural editorial food photograph for a warm premium family grocery planner hero. Wide landscape composition. Overhead kitchen still life, an open woven market basket of vibrant heirloom tomatoes on the vine, a beautiful sourdough loaf, basil leaves, lemons, a cream linen napkin and broccoli on a warm cream stone table. Concentrate produce on the right and center, softly lit gentle daylight from the upper right, rich deep botanical greens, warm cream, subtle terracotta, realistic textures, artfully composed like a high-end food magazine, no lettering, no people, no watermark.”
