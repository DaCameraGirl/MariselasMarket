# Browser-first commercial launch

`https://mariselasmarket.com` is Marisela’s Market’s complete commercial product on phones, tablets and desktops. Shoppers do not need to download or install anything. Meal planning, pantry and grocery lists, household budgets, retailer connections, camera-based receipt and barcode capture, account privacy controls and shopping workflows must work directly in supported browsers.

The service worker and encrypted offline-copy feature improve browser reliability but do not gate any normal online feature behind installation. Camera controls provide distinct Take a photo and Choose a photo actions, process receipt and barcode images on the device, explain that images are not added to the household account, and retain manual entry as an accessible fallback. Signed-in households synchronize through the existing authenticated backend, including the selected Kroger store.

Run `npm.cmd run test:browser` for the desktop, tablet and phone household workflow, OCR, barcode, store synchronization and offline-recovery gate. Run `npm.cmd run test:marketplace` for responsive marketplace coverage. Run `npm.cmd run capture:mobile` to save current iPhone 13, iPad Pro 11 and Pixel 7 browser viewport evidence in the ignored `artifacts/mobile-release/` folder. Run `npm.cmd run capture:campaign` for owner-review footage from an isolated synthetic household.

Native Android and iOS packaging, app bundles, signing, TestFlight, Play Console and app-store submissions are paused by owner direction. Do not purchase enrollment, create wrapper packages, request signing credentials or describe an app-store download as required. Revisit native distribution only if the owner explicitly changes the browser-first strategy.

Public support and privacy routes remain `https://mariselasmarket.com/privacy` and `https://mariselasmarket.com/delete-account`. Keep browser permission explanations, account deletion and privacy disclosures accurate as camera, storage and retailer capabilities evolve.
