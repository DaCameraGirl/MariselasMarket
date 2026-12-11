"""Check the local Walgreens registration form without transferring values."""

import importlib.util
import sys
import threading
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen


SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
SPEC = importlib.util.spec_from_file_location("walgreens_onboarding_entry", SCRIPTS / "walgreens_onboarding_entry.py")
entry = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(entry)


class WalgreensOnboardingTests(unittest.TestCase):
    def test_local_form_checks_certificate_and_nonce(self):
        server = entry.HTTPServer(("127.0.0.1", 0), entry.Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            url = f"http://127.0.0.1:{server.server_port}/save"
            values = {"nonce": "wrong", "affiliate_id": "synthetic-affiliate", "client_key": "",
                "certificate": "-----BEGIN CERTIFICATE-----\nTEST\n-----END CERTIFICATE-----"}
            def post():
                return Request(url, data=urlencode(values).encode(), headers={"Origin": "null",
                    "Content-Type": "application/x-www-form-urlencoded"})
            with self.assertRaises(HTTPError) as result:
                urlopen(post())
            self.assertEqual(result.exception.code, 400)
            values["nonce"] = entry.Handler.nonce
            with patch.object(entry.ssl, "PEM_cert_to_DER_cert", return_value=b"synthetic"), \
                    patch.object(entry, "store") as store:
                with urlopen(post()) as response:
                    self.assertIn(b"Saved on CheetahCloud", response.read())
                store.assert_called_once_with("synthetic-affiliate",
                    "-----BEGIN CERTIFICATE-----\nTEST\n-----END CERTIFICATE-----\n", "")
            with self.assertRaises(HTTPError) as result:
                urlopen(post())
            self.assertEqual(result.exception.code, 404)
        finally:
            entry.Handler.used = False
            server.shutdown()
            server.server_close()
            thread.join()
