# Rakuten Advertising operator guide

Status: **operator integration only**. No affiliate links, Rakuten catalog prices, or commission figures are published in the app. Sam's Club is not approved and remains disabled.

The one-use local form `scripts/rakuten_credential_entry.py` sends the Client ID and Client Secret over SSH to `/home/cheetahcloud/config/mariselas-rakuten-credentials.json` (mode 0600) outside GitHub. It can also accept the optional Web Services Security Token needed for payment reports. Publisher SID is supplied through `RAKUTEN_PUBLISHER_SID` when starting the form; never put account credentials in Pages, frontend code, logs, or this repository.

`scripts/rakuten_client.py` implements Rakuten's token exchange, advertiser discovery, partnership checks, partner product search, partner deep links, and payment summary reports. `scripts/verify_rakuten.py` reports only authentication and endpoint status, without tokens, prices, financial values, or account records. OAuth and read-only discovery do not enable any advertiser in the app. An advertiser-specific search or deep link requires both an explicit local MID allowlist entry and an active partnership returned by Rakuten. The allowlist defaults to empty. Verify each advertiser's offer terms and deep-link support before enabling it.

Product Search returns affiliate catalog entries, which may include UPC, price, and a product link. These are **not** verified store-specific, ZIP-specific, in-stock grocery quotes and must not be fed into BasketScout's live comparison. Keep attribution links and tracking parameters exactly as Rakuten supplies them. Commission reporting is private operator data, never a household-facing price or savings claim. The Advanced Reports payment endpoint also needs Rakuten's separate Web Services Security Token; Client ID and Client Secret alone cannot access it.

Before publishing the first approved affiliate link, show this disclosure visibly beside or immediately before that link on desktop and mobile:

> We may earn a commission if you buy through this link.

Keep the wording near each endorsement or shopping link, including links in a list or card. A footer-only notice or an unexplained “affiliate link” label is insufficient. Do not describe a link as approved until the advertiser partnership and applicable offer terms are confirmed. Do not buy ads, pay for API access, or make commission claims without actual reports.

Sources: [Rakuten access tokens](https://developers.rakutenadvertising.com/guides/access_tokens), [Advertisers API](https://developers.rakutenadvertising.com/guides/advertisers), [Partnerships API](https://developers.rakutenadvertising.com/guides/partnerships), [Product Search](https://developers.rakutenadvertising.com/guides/product_search), [Deep Links](https://developers.rakutenadvertising.com/guides/deep_link), [Advanced Reports](https://developers.rakutenadvertising.com/guides/advanced_reports), [Rakuten disclosure guidance](https://pubhelp.rakutenadvertising.com/hc/en-us/articles/360059978011-Material-Connection-Disclosure-Guidelines), [FTC endorsement guidance](https://www.ftc.gov/business-guidance/resources/ftcs-endorsement-guides-what-people-are-asking).
