import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from rakuten_client import RakutenClient, SAMS_CLUB_MID  # noqa: E402


class Response:
    def __init__(self, content):
        self.content = content

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False

    def read(self):
        return self.content


class Transport:
    def __init__(self, responses):
        self.responses = list(responses)
        self.requests = []

    def __call__(self, request, timeout):
        self.requests.append(request)
        return Response(self.responses.pop(0))


TOKEN = json.dumps({"access_token": "synthetic-token", "expires_in": 3600}).encode()
ACTIVE = json.dumps({"partnerships": {"status": "active", "advertiser": {
    "id": 999, "status": "active", "name": "Synthetic advertiser"}}}).encode()


class RakutenTests(unittest.TestCase):
    def test_oauth_uses_sid_scope_and_caches_token(self):
        transport = Transport([TOKEN])
        client = RakutenClient("synthetic-id", "synthetic-secret", "12345", opener=transport)
        self.assertEqual(client.token(), "synthetic-token")
        self.assertEqual(client.token(), "synthetic-token")
        self.assertEqual(len(transport.requests), 1)
        request = transport.requests[0]
        self.assertEqual(request.full_url, "https://api.linksynergy.com/token")
        self.assertEqual(request.data, b"scope=12345")
        self.assertTrue(request.get_header("Authorization").startswith("Bearer "))

    def test_sams_club_is_disabled_before_any_api_call(self):
        transport = Transport([])
        client = RakutenClient("id", "secret", "12345", opener=transport)
        with self.assertRaises(PermissionError):
            client.product_search(SAMS_CLUB_MID, "milk")
        with self.assertRaises(PermissionError):
            client.deep_link(SAMS_CLUB_MID, "https://www.samsclub.com/product")
        self.assertEqual(transport.requests, [])

    def test_active_partnership_and_allowlist_gate_product_search(self):
        xml = b"<result><item><mid>999</mid><productname>Milk</productname><price currency='USD'>4.99</price><linkurl>https://example.com/milk</linkurl></item></result>"
        transport = Transport([TOKEN, ACTIVE, xml])
        client = RakutenClient("id", "secret", "12345", approved_mids=frozenset({999}), opener=transport)
        self.assertEqual(client.product_search(999, "milk")[0]["productname"], "Milk")
        self.assertIn("mid=999", transport.requests[-1].full_url)

    def test_non_active_partnership_blocks_deep_link(self):
        pending = json.dumps({"partnerships": {"status": "pending", "advertiser": {
            "id": 999, "status": "active"}}}).encode()
        transport = Transport([TOKEN, pending])
        client = RakutenClient("id", "secret", "12345", approved_mids=frozenset({999}), opener=transport)
        with self.assertRaises(PermissionError):
            client.deep_link(999, "https://example.com/product")
        self.assertEqual(len(transport.requests), 2)

    def test_deep_link_uses_rakuten_returned_https_url(self):
        linked = json.dumps({"advertiser": {"deep_link": {
            "deep_link_url": "https://click.linksynergy.com/deeplink?id=synthetic"}}}).encode()
        transport = Transport([TOKEN, ACTIVE, linked])
        client = RakutenClient("id", "secret", "12345", approved_mids=frozenset({999}), opener=transport)
        self.assertIn("click.linksynergy.com", client.deep_link(999, "https://example.com/product"))
        self.assertEqual(transport.requests[-1].get_method(), "POST")

    def test_payment_report_needs_security_token_and_parses_csv(self):
        client = RakutenClient("id", "secret", "12345")
        with self.assertRaisesRegex(ValueError, "Security Token"):
            client.payment_summary("20261201", "20261211")
        transport = Transport([TOKEN, b"Payment ID,Total Commission Amount Paid\n1,2.50\n"])
        client = RakutenClient("id", "secret", "12345", web_security_token="synthetic-security", opener=transport)
        self.assertEqual(client.payment_summary("20261201", "20261211")[0]["Total Commission Amount Paid"], "2.50")
        self.assertIn("reportid=1", transport.requests[-1].full_url)


if __name__ == "__main__":
    unittest.main()
