# Marisela's Market commercial launch checkpoint

As of 12 December 2026, `https://mariselasmarket.com` is healthy on CheetahCloud deployment 20 from commit `4b4f4f7`. The dedicated Cloudflare tunnel remains in place. A Market-only loopback origin bridge tracks the current CheetahCloud app port, so a temporary Cloudflare API token is no longer needed.

## Verified live

- `https://mariselasmarket.com/marketplace`: 18 distinct Waterdrop products, 17 first-party cached images, searchable catalog, departments, partner storefront, affiliate disclosure and catalog-price caveat. The top-level page also contains three featured deals; these are not product listings.
- `https://mariselasmarket.com/deals`: 13 current network coupons from Waterdrop and Keeper, with merchant restrictions and expiry on cards when supplied. The Groceries department has zero unrelated Kitchen offers and an explicit empty state.
- `https://mariselasmarket.com/privacy` and `https://mariselasmarket.com/delete-account`: live. Signed-out `/owner/revenue` and `/api/owner/revenue` return 403.
- The private hourly sync checks all nine Rakuten applications, three active partnerships, active opted-in offers, coupons, product links, dates, title date claims, and duplicate listings. Six pending partners remain unpublished. Contradictory dates are recorded in the private quarantine and not published. The Events API most recently returned zero recent events; this is not a commission or payout figure.
- Rakuten postback is active for SID 4790810. The receiver returned HTTP 204 on three live probes below the documented 400 ms timeout. Health probes created no transaction rows. The hourly Events API poll is a fallback because Rakuten does not retry failed postbacks.
- Walmart signed affiliate search passed. Kroger authentication, store discovery, product search and store-price presence are active; the live dashboard now reports those capabilities instead of treating Kroger developer access as an unconfigured comparison adapter. A shopper can carry an exact Kroger API product into the household grocery list with its UPC, package, store, source and retrieval time. A selected Kroger store can now match up to 30 unchecked grocery lines, normalize compatible packages, show unit prices and current provider availability, and run the existing whole-package and household-budget calculation as a Kroger-only basket. The production smoke returned 14 stores and three current-price matches in a synthetic Cincinnati check; Kroger returned zero physical stores for Jacksonville ZIP 32246, which remains an honest empty local result. Walmart localized OPD quotes, Kroger shopper cart and Walgreens product pricing remain gated by their specific additional capabilities.
- Local checks passed: 30 Node tests, 26 Python tests, marketplace phone/desktop browser checks, hosted marketplace checks, and desktop/phone browser checks for guest planning, account upgrade, OCR and offline use.
- The public product has no install control and suppresses browser install promotion. A production desktop and iPhone browser smoke passed with no horizontal overflow, and signed-out household routes remained denied.
- The selected Kroger store now belongs to the validated household document and survives guest reload, account upgrade and a separate authenticated browser context. Zero-store responses provide useful non-quote alternatives. The camera workflow now exposes separate rear-camera and device-photo choices, explains on-device processing and manual entry, and refreshes the offline shell at cache version 10. Desktop, 720-pixel tablet and phone widths passed.
- Browser-owned campaign footage is available locally under `artifacts/browser-campaign/`: a 720×1280 H.264 MP4 and WebM, screenshots and SHA-256 manifest made from the functioning app with an isolated synthetic household. The tracked review queue keeps publishing disabled.

## Active commercial providers

- Rakuten Advertising: active postback and Events API access; three active opted-in advertiser offers for Waterdrop Filter, Keeper Security and Taobao. Current checks returned 12 Waterdrop coupons and one Keeper coupon. Waterdrop Product Search returns authorized USD catalog content and first-party cached product images. Taobao currently has no publishable catalog entries from the approved searches.
- Walmart: signed production affiliate search is active and verified. This does not include Walmart OPD localized store quotes or Sam's Club.
- Kroger: developer authentication, nearby-store lookup, store product search and store-price presence are active and verified. Shopper cart writes remain disabled until the separately required shopper OAuth/cart capability is enabled.

Affiliate catalog prices remain separate from BasketScout's localized comparison rankings. Kroger-only prices remain identified as Kroger API results and are not retained as cross-retailer price history.

## Work still open

1. The production database has no registered household owner. Create a fresh one-time invitation after the account switch, register the intended publisher account, then test the owner dashboard while signed in. Do not store invitation tokens in Git or chat.
2. Rakuten's Web Services Security Token is needed to import actual payout reports. Pending and approved commissions require a separately authorized transaction report; they remain unavailable rather than estimated. Text and banner creative probes returned HTTP 400, so those formats are unpublished. Review advertiser-specific social and mobile promotion rights before use.
3. Native Android and iOS packaging is paused by owner direction. `mariselasmarket.com` is the complete commercial product; no download, installation, developer enrollment or app-store submission is required. Continue phone and desktop browser quality, camera workflows, offline recovery and responsive accessibility as release requirements.
4. A separate RepoRoulette Studio Market video series is requested. Merchant social permission has not been established, so no merchant-deal video or caption has been generated. Keep it outside game showcase queues, and retain owner review and disabled direct publishing.

No household data, retailer credentials, affiliate credentials, confidential commission terms, postback bearer path or private report is in this repository. The private operator handoff is in the ignored `artifacts/enterprise-handoff.md` on the shared workstation.
