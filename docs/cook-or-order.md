# Cook or Order

The local planner, order receipts and household spending work with providers disabled. Restaurant discovery, menu offers and checkout require an operator-recorded agreement and an authorized integration endpoint. The integration dashboard distinguishes disabled providers and last successful retrieval. No marketplace charges are enabled in this build.

**Compare your own prices** uses household-entered ingredient and restaurant checkout totals for the same number of servings. It shows the difference and per-serving costs and can start a planned restaurant meal. The comparison stays in the guest browser or syncs to the signed-in household. These amounts are separate from provider quotes and purchase history.

## Provider access

| Provider | Access and intended use |
| --- | --- |
| Uber Consumer Delivery | Early access, with approval for specific discovery, menu, cart, customer-linking and checkout scopes. The Uber Eats Merchant/Marketplace APIs and Uber Direct are separate programs. |
| Olo | Merchant or partner access tied to approved restaurant brands and the permitted ordering flow. Confirm comparison rights, costs and hosted checkout with the participating merchant and Olo. |
| DoorDash | Marketplace partner access is limited. Drive logistics access by itself does not authorize consumer menu or price discovery. Obtain credentials and comparison/use terms specific to the program. |
| Grubhub | Restaurant or marketplace partner onboarding. Confirm availability of customer-facing discovery, pricing and hosted checkout for this use case. |
| Direct restaurant partners | Obtain the merchant’s consent for store locations, menu data, promotion terms, comparison display and checkout links. A licensed direct adapter can aggregate independently operated locations. |

[Uber Consumer Delivery](https://developer.uber.com/docs/consumer-delivery/introduction) · [DoorDash Marketplace](https://developer.doordash.com/en-US/docs/marketplace/faq/order/) · [Olo Developer Portal](https://developer.olo.com/) · [Grubhub for Restaurants](https://get.grubhub.com/)

Copy `restaurant-approvals.example.json` to a private file and set `MARKET_RESTAURANT_CONFIG` to its path. Add the confirmed approval reference, the HTTPS adapter endpoint, allowed official menu/checkout hostnames, the bearer credential’s environment variable name, and the approved scopes. Discovery and comparison require `discovery`, `menu`, `quote`, and `comparison`. `checkout-handoff` explicitly adds an account-bound link to a provider-hosted order review. Sector-specific contracts, fees, production endpoints and upstream rights still need confirmation from each provider. The configured contract is a translation interface and does not stand in for a native, provider-issued API.

## Partner adapter contract

Requests are HTTPS POST with a server-side bearer credential. Money is integer USD cents. Use explicit zero when a charge is verified to be zero. Use null for unavailable charges.

- `/restaurants` takes `zip`, `radius`, `category`, `query`. Respond with `restaurants`: store ID, exact merchant name and address, service `zip`, distance in miles, eligible `methods` (Pickup/Delivery), `available: true`, category, official `sourceUrl`, ISO `retrievedAt` and `expiresAt`.
- `/menu` takes `zip`, `restaurantId`, `method`. Return the same identifiers and `packages` with a SKU, name, `category`, `serves`, available `max`, `available`, `membersOnly`, `priceCents`, applicable `terms`, provenance and expiry. Package-serving numbers must come from the merchant. Imprecise serving size does not qualify for household optimization.
- `/quote` takes `zip`, `restaurantId`, `method`, exact SKU counts `packs`, user-selected `tip`, optional `couponCode`, and the directly consented delivery `address` when supplied. Respond with the same restaurant, service ZIP, method and SKUs, `available`, `currency: "USD"`, `cost` (subtotal, tax, delivery, service, other, tip and discount), and independently supplied `totalCents`, `checkoutVerified`, `destinationVerified`, `discountTerms`, `sourceUrl`, and retrieval and expiry timestamps. Distinguish pickup/delivery, membership, eligibility, order minimums and account-specific fees. Optional `checkoutUrl` must be an approved hosted review page where the customer confirms items, final total and payment. It must not execute a purchase when opened.

The optimizer sends a bounded shortlist based on verified menu prices and serving quantities, then compares only returned cart quotes with complete verified charges. Rankings are scoped to returned offers. Address-dependent delivery totals stay unavailable until the provider verifies the destination. The home-cooked side compares whole grocery packages and optionally deducts pantry stock. Pantry-deducted cost represents new spending, and excludes the original cost of food already bought.

## Customer account linking

Set up OAuth only after confirming the native provider supports the selected Authorization Code flow with PKCE S256 and a confidential client authenticated by HTTP Basic. Account linking is optional. Matching approval includes `account-link`; customer-specific quotes separately require `linked-quotes` and a visible opt-in on that quote. A linked token may be forwarded only to a trusted adapter authorized to receive it.

Configure `oauth` in the provider entry with approved `authorization` and `token` HTTPS URLs, `allowedHosts`, `clientId`, `secretEnv`, and the explicitly authorized `scope`. Register `{MARKET_ORIGIN}/api/restaurants/oauth/{provider}` as the exact callback on the provider. The deployment needs HTTPS, secure cookies, private accounts and a persistent secret `MARKET_RESTAURANT_TOKEN_KEY` containing 32 random bytes encoded as base64url. Linked access tokens are encrypted, bound to the household member, kept server-side, and used only until expiry. Disconnect removes the app's stored token. Revoke the grant through the provider when needed. The app never receives a provider password or payment card.

Provider handoff uses an expiring single-use ticket and a separate explicit confirmation. It creates no order in Marisela’s Market. Actual spending and order history use receipts entered by the household. Provider order-history synchronization remains subject to separate permission and contract testing.
