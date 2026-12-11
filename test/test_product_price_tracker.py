import importlib.util
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch


SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "product_price_tracker.py"
SPEC = importlib.util.spec_from_file_location("product_price_tracker", SCRIPT)
tracker = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(tracker)


class PriceTrackerTests(unittest.TestCase):
    def test_extracts_one_price_and_rejects_ambiguous_text(self):
        self.assertEqual(tracker.extract_price('<span class="price">$1,234.50</span>', '.price'), "1234.50")
        self.assertEqual(tracker.extract_price('<meta name="price" content="USD 4.5">', 'meta[name="price"]'), "4.50")
        with self.assertRaisesRegex(ValueError, "ambiguous"):
            tracker.extract_price('<span class="price">Was $6.00 Now $4.00</span>', '.price')

    def test_requires_recorded_permission_and_matching_host_before_fetch(self):
        product = {
            "retailer": "publix", "product_id": "p1", "product_name": "Rice", "store_id": "s1",
            "zip": "45202", "method": "Pickup", "url": "https://www.publix.com/p/rice",
            "price_selector": ".price", "authorized": False, "permission_reference": "",
        }
        with self.assertRaisesRegex(ValueError, "permission"):
            tracker.validate_product(product)
        product.update(authorized=True, permission_reference="written retailer approval")
        self.assertEqual(tracker.validate_product(product), product)
        product["url"] = "https://www.kroger.com/p/rice"
        with self.assertRaisesRegex(ValueError, "host"):
            tracker.validate_product(product)

    def test_no_network_or_output_when_config_is_not_authorized(self):
        with tempfile.TemporaryDirectory() as directory:
            config = Path(directory) / "config.json"
            output = Path(directory) / "prices.csv"
            config.write_text('''{"products":[{"retailer":"walmart","product_id":"p1",
              "product_name":"Rice","store_id":"s1","zip":"45202","method":"Pickup",
              "url":"https://www.walmart.com/ip/rice","price_selector":".price",
              "authorized":false,"permission_reference":""}]}''', encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "permission"):
                tracker.run(config, output)
            self.assertFalse(output.exists())

    def test_approved_html_price_appends_a_sourced_observation(self):
        class Response:
            def __init__(self, status, body, content_type="text/plain"):
                self.status_code = status
                self.content = body.encode()
                self.headers = {"content-type": content_type}
                self.encoding = "utf-8"
                self.text = body

            def __enter__(self):
                return self

            def __exit__(self, *_):
                return False

            def iter_content(self, _):
                yield self.content

        class Session:
            def __init__(self):
                self.headers = {}

            def __enter__(self):
                return self

            def __exit__(self, *_):
                return False

            def get(self, url, **_):
                if url.endswith("/robots.txt"):
                    return Response(200, "User-agent: *\nAllow: /")
                return Response(200, '<span class="price">$4.99</span>', "text/html")

        with tempfile.TemporaryDirectory() as directory:
            config = Path(directory) / "config.json"
            output = Path(directory) / "prices.csv"
            config.write_text('''{"products":[{"retailer":"walmart","product_id":"p1",
              "product_name":"Rice","store_id":"s1","zip":"45202","method":"Pickup",
              "url":"https://www.walmart.com/ip/rice","price_selector":".price",
              "authorized":true,"permission_reference":"written retailer approval"}]}''', encoding="utf-8")
            with patch.object(tracker.requests, "Session", Session):
                self.assertEqual(tracker.run(config, output), 0)
            rows = output.read_text(encoding="utf-8").splitlines()
            self.assertEqual(len(rows), 2)
            self.assertIn("walmart,p1,Rice,s1,45202,Pickup,USD,4.99,https://www.walmart.com/ip/rice", rows[1])


if __name__ == "__main__":
    unittest.main()
