# Marisela’s Market browser-first campaign

Status: prepared for owner review. Direct publishing, scheduling and paid promotion are disabled.

All footage must come from the functioning browser product with an isolated synthetic household. Do not show merchant logos, affiliate products, retailer deal claims, customer records, invitation codes or private owner screens. The call to action is `mariselasmarket.com`—no download language.

## Launch short: The grocery app you do not download

Opening hook: “What if your family grocery system was already waiting in your browser?”

Voiceover:

> Open Marisela’s Market. Set your household size, build the week, and let the recipes become one grocery list. Scan a receipt or barcode with your phone camera, keep the pantry current, and pick the list back up on another signed-in device. No download. Just go to mariselasmarket.com.

Shot list:

1. Open the live browser home and change the synthetic household from four to seven.
2. Request a week with dinners, school lunches and pantry staples.
3. Add the suggestions and open the consolidated grocery list.
4. Open the receipt capture tray and process the synthetic fixture receipt.
5. Open a pantry item, scan the synthetic barcode and review the populated UPC.
6. Finish on the browser URL and the words “Plan it. Shop it. Keep it together.”

Platform caption:

> Meal plans, pantry, grocery lists, receipts and household budgets—directly at mariselasmarket.com. Demonstration uses a synthetic household. Retailer availability varies by area.

## Family-of-seven short

Opening hook: “Seven people. One week. One grocery list.”

Show the real household-size control, serving-aware plan and consolidated list. Do not state that a price or savings is verified unless the recording includes a current provider result and its source timestamp.

Caption: “See how a family-sized plan turns into one editable grocery list. No download required.”

## Camera workflow short

Opening hook: “Your receipt can do more than live in the bottom of a bag.”

Show the real Take a photo and Choose a photo controls, the on-device privacy explanation, OCR review screen and manual correction fields. Do not imply perfect recognition; keep the review step visible.

Caption: “Scan, review, and organize. Receipt and barcode images are read on the device, with manual entry always available.”

## Household coordination short

Opening hook: “Two shoppers. One list. No double-buying.”

Show the functioning browser creating a restricted synthetic household member, assigning one grocery item, and recording the assignment in household activity. Keep both synthetic addresses visible enough to establish that separate accounts are in use. Do not show the one-time invitation code.

Caption: “Give each household member their own sign-in, assign the list, and keep shopping progress together at mariselasmarket.com.”

## Production command

Run `node scripts/capture-browser-campaign.mjs`. It records a 720×1280 WebM plus review screenshots and a SHA-256 manifest under ignored `artifacts/browser-campaign/`. Set `FFMPEG_BIN` to an approved local FFmpeg executable to add an H.264 MP4 to the same manifest. The script starts an isolated temporary database and does not touch production accounts or retailer data.
