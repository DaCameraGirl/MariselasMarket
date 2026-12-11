import importlib.util
import threading
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen


SPEC = importlib.util.spec_from_file_location(
    "credential_entry", Path(__file__).resolve().parents[1] / "scripts" / "credential_entry.py"
)
entry = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(entry)


class CredentialEntryTests(unittest.TestCase):
    def test_local_browser_form_submits_and_foreign_post_fails(self):
        server = entry.HTTPServer(("127.0.0.1", 0), entry.Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            url = f"http://127.0.0.1:{server.server_address[1]}/save"
            request = Request(url, data=b"nonce=wrong", headers={"Origin": "null",
                "Content-Type": "application/x-www-form-urlencoded"})
            with self.assertRaises(HTTPError) as result:
                urlopen(request)
            self.assertEqual(result.exception.read(), b"Invalid form")
            request = Request(url, data=b"nonce=wrong", headers={"Host": "other.example",
                "Content-Type": "application/x-www-form-urlencoded"})
            with self.assertRaises(HTTPError) as result:
                urlopen(request)
            self.assertEqual(result.exception.read(), b"Wrong local address")
            values = {"walmart_consumer_id": "synthetic-consumer", "walmart_key_version": "1",
                "kroger_client_id": "synthetic-client", "kroger_client_secret": "synthetic-secret",
                "nonce": entry.Handler.nonce}
            request = Request(url, data=urlencode(values).encode(), headers={"Origin": "null",
                "Content-Type": "application/x-www-form-urlencoded"})
            with patch.object(entry, "store") as store:
                with urlopen(request) as response:
                    self.assertIn(b"Saved on CheetahCloud", response.read())
                store.assert_called_once()
        finally:
            entry.Handler.used = False
            server.shutdown()
            server.server_close()
            thread.join()

    def test_validates_four_fields_without_echoing_values(self):
        values = {"walmart_consumer_id": "consumer", "walmart_key_version": "1",
                  "kroger_client_id": "client", "kroger_client_secret": "secret", "nonce": "nonce"}
        self.assertEqual(entry.validate(values)["kroger_client_secret"], "secret")
        with self.assertRaises(ValueError):
            entry.validate({**values, "kroger_client_secret": "bad\nsecret"})
        with self.assertRaises(ValueError):
            entry.validate({**values, "walmart_key_version": "version-one"})
        with self.assertRaises(ValueError):
            entry.validate({**values, "unexpected": "value"})

    @patch.object(entry, "ssh")
    def test_transfers_over_ssh_then_restricts_permissions(self, ssh):
        values = {"walmart_consumer_id": "consumer", "walmart_key_version": "1",
                  "kroger_client_id": "client", "kroger_client_secret": "secret"}
        entry.store(values)
        self.assertEqual([call.args[0][0] for call in ssh.call_args_list], ["tee", "chmod", "mv"])
        self.assertEqual(ssh.call_args_list[1].args[0][1], "600")
        self.assertNotIn("secret", str(ssh.call_args_list[1:]))


if __name__ == "__main__":
    unittest.main()
