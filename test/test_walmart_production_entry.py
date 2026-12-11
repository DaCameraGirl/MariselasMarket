"""Check the one-use Walmart production form without real credentials."""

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
SPEC = importlib.util.spec_from_file_location("walmart_production_entry", SCRIPTS / "walmart_production_entry.py")
entry = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(entry)


class ProductionEntryTests(unittest.TestCase):
    def test_local_form_accepts_production_fields_once(self):
        server = entry.HTTPServer(("127.0.0.1", 0), entry.Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            url = f"http://127.0.0.1:{server.server_port}/save"
            values = {"nonce": entry.Handler.nonce, "consumer_id": "synthetic-production-id",
                "key_version": "123456789012"}
            request = Request(url, data=urlencode(values).encode(), headers={"Origin": "null",
                "Content-Type": "application/x-www-form-urlencoded"})
            with patch.object(entry, "store") as store:
                with urlopen(request) as response:
                    self.assertIn(b"Saved on CheetahCloud", response.read())
                store.assert_called_once_with("synthetic-production-id", "123456789012")
            with self.assertRaises(HTTPError) as result:
                urlopen(request)
            self.assertEqual(result.exception.code, 404)
        finally:
            entry.Handler.used = False
            server.shutdown()
            server.server_close()
            thread.join()
