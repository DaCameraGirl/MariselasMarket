import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from sync_affiliates import cents, sync  # noqa: E402
from sync_affiliate_report import payout_cents  # noqa: E402


class Client:
    def active_offers(self, page, limit):
        return {"_metadata": {"total": 1}, "offers": [{"advertiser": {"id": 53950}}]}

    def partnerships(self, page, limit):
        return {"_metadata": {"total": 3}, "partnerships": [
            {"advertiser": {"id": 53950, "name": "Synthetic"}, "status": "active"},
            {"advertiser": {"id": 54233, "name": "Synthetic pending"}, "status": "pending"},
            {"advertiser": {"id": 47453, "name": "Synthetic Dreame"}, "status": "pending"}]}

    def partnership(self, mid):
        if mid == 53950:
            return {"status": "active", "advertiser": {"id": mid, "status": "active", "name": "Synthetic"}}
        return {"status": "pending", "advertiser": {"id": mid, "status": "active"}}

    def product_search(self, mid, keyword, maximum):
        return [{"mid": str(mid), "sku": "A1", "productname": "Filter", "linkurl": "https://click.linksynergy.com/test",
                 "saleprice": "12.34", "merchantname": "Synthetic"}]

    def deep_link(self, mid, product_url, name=""):
        return "https://click.linksynergy.com/synthetic-offer"

    def coupon_links(self, mid, maximum):
        return [{"advertiserid": str(mid), "offerdescription": "Filter sale", "couponrestriction": "New customers only",
                 "couponcode": "SAVE", "offerstartdate": "2026-12-01T00:00:00Z",
                 "offerenddate": "2026-12-20T00:00:00Z", "clickurl": "https://click.linksynergy.com/coupon"}]


class SyncTests(unittest.TestCase):
    def test_ignores_product_from_another_advertiser(self):
        class WrongMidClient(Client):
            def product_search(self, mid, keyword, maximum):
                item = super().product_search(mid, keyword, maximum)[0]
                return [{**item, "mid": "54233"}]

        settings = {"partners": {"53950": {"enabled": True,
            "scopes": ["products", "links", "web", "mobile-web"],
            "productSearchApproved": True, "queries": {"Kitchen": ["filter"]}}}}
        _, data = sync(WrongMidClient(), settings, datetime.now(timezone.utc))
        self.assertEqual(data["products"], [])

    def test_disables_inactive_and_never_publishes_pending(self):
        settings = {"partners": {
            "53950": {"enabled": True, "scopes": ["products", "links", "web", "mobile-web"], "productSearchApproved": True,
                      "queries": {"Kitchen": ["filter"]}},
            "54233": {"enabled": True, "scopes": ["products", "links", "web", "mobile-web"], "productSearchApproved": True,
                      "queries": {"Household services": ["password"]}},
            "47453": {"enabled": True, "scopes": ["products", "links"], "productSearchApproved": True,
                      "queries": {"Appliances": ["vacuum"]}},
        }}
        updated, data = sync(Client(), settings, datetime.now(timezone.utc))
        self.assertEqual(len(data["products"]), 1)
        self.assertEqual(data["products"][0]["priceCents"], 1234)
        self.assertFalse(updated["partners"]["54233"]["enabled"])
        self.assertNotIn(47453, [row["mid"] for row in data["products"]])

    def test_rejects_ambiguous_prices(self):
        self.assertIsNone(cents("12.345"))
        self.assertIsNone(cents(""))
        self.assertEqual(cents("$4.99"), 499)
        self.assertEqual(payout_cents([{"Total Commission Amount Paid": "2.50"}]), 250)
        self.assertIsNone(payout_cents([{"Other": "2.50"}]))

    def test_curated_deal_requires_live_dates_and_explicit_permission(self):
        settings = {"partners": {"53950": {"enabled": True, "scopes": ["products", "links", "web", "mobile-web", "promotions"],
            "productSearchApproved": True, "queries": {}, "deepLinksApproved": True,
            "merchantHosts": ["waterdrop.example"], "curatedOffers": [{"name": "Synthetic offer", "category": "Kitchen",
                "productUrl": "https://waterdrop.example/filter", "startsAt": "2026-12-01T00:00:00Z",
                "expiresAt": "2026-12-20T00:00:00Z", "approvalReference": "private-reference"}]}}}
        _, data = sync(Client(), settings, datetime(2026, 12, 11, tzinfo=timezone.utc))
        self.assertEqual(len(data["products"]), 1)
        self.assertTrue(data["products"][0]["deal"])
        self.assertNotIn("approvalReference", data["products"][0])

    def test_coupon_feed_needs_active_partner_and_permission(self):
        settings = {"partners": {"53950": {"enabled": True, "scopes": ["links", "web", "mobile-web", "promotions"],
            "couponFeedApproved": True, "couponCategory": "Kitchen"}}}
        _, data = sync(Client(), settings, datetime(2026, 12, 11, tzinfo=timezone.utc))
        self.assertEqual(len(data["products"]), 1)
        self.assertTrue(data["products"][0]["deal"])
        self.assertIn("New customers only", data["products"][0]["description"])
        _, expired = sync(Client(), settings, datetime(2026, 12, 21, tzinfo=timezone.utc))
        self.assertEqual(expired["products"], [])


if __name__ == "__main__":
    unittest.main()
