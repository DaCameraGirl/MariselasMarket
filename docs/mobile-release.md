# Mobile distribution handoff

Marisela’s Market is installable as a PWA at `https://mariselasmarket.com`. The existing receipt and barcode camera controls use the device camera through file capture, keep image processing on-device, and allow manual entry. The app supports invited account sign-in, guest planning, server synchronization, encrypted optional offline copies, export, and account deletion. Phone and desktop browser checks run with `npm.cmd run test:browser`; the marketplace layout check runs with `npm.cmd run test:marketplace`.

Run `npm.cmd run capture:mobile` to save current web-app screenshots for iPhone 13, iPad Pro 11, and Pixel 7 viewports in the ignored `artifacts/mobile-release/` folder. These are review evidence of the real web app, not signed native app screenshots.

Native iOS and Android store packages have **not** been built, signed, submitted, or tested on physical devices. This Windows checkout has no Android SDK/Studio, Java toolchain, Xcode, Apple signing identity, or Play signing configuration. Apple requires macOS and Xcode for iOS builds. A thin website wrapper alone risks failing Apple's minimum functionality guideline; native camera, barcode, notifications, deep linking, secure session handling, and offline sync require a tested native implementation before submission.

The publisher must confirm Apple Developer Program and Play Console enrollment, organization identity, bundle/package IDs, signing access, support contact, and permissions for mobile distribution from each retailer and affiliate merchant. Apple and Google require store privacy disclosures. Account deletion is available inside the app and explained at `/delete-account`. Physical goods and services can use merchant checkout handoffs under Apple's App Store rule 3.1.3(e); any future digital subscription needs a separate store-payment review. No subscription is implemented or advertised.

## Store listing draft

**Name:** Marisela’s Market

**Short description:** Plan family meals, organize groceries and pantry, and track household spending.

**Full description:** Make a seven-day meal plan, scale recipes for your household, and turn meals into an editable grocery list. Keep pantry inventory and receipt records, track a weekly or monthly budget, and share household plans with invited members. BasketScout shows local comparisons only when authorized, current store offers are available. Merchant offers in the separate marketplace carry clear affiliate disclosures. Features requiring a retailer connection may not be available in every area.

**Support/privacy:** `https://mariselasmarket.com/privacy` and `https://mariselasmarket.com/delete-account`. Replace the publisher contact placeholder in the policy before store submission.

This copy describes the current web app. Update it after native implementation and physical-device review. Do not submit the screenshots from automated browser checks as native screenshots unless they accurately match the final signed builds.

Sources: [Apple App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/), [Capacitor environment requirements](https://capacitorjs.com/docs/getting-started/environment-setup), [Google Play Data safety](https://support.google.com/googleplay/answer/11416267), [WebKit iOS Home Screen push support](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/).
