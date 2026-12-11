import base64
import importlib.util
import subprocess
import unittest
from pathlib import Path
from unittest.mock import patch


SPEC = importlib.util.spec_from_file_location(
    "walmart_io_client", Path(__file__).resolve().parents[1] / "scripts" / "walmart_io_client.py"
)
client = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(client)


class SignedClientTests(unittest.TestCase):
    @patch.object(Path, "is_file", return_value=True)
    @patch.object(client.subprocess, "run")
    def test_signature_payload_and_headers(self, run, _is_file):
        run.return_value = subprocess.CompletedProcess([], 0, stdout=b"signature")
        headers = client.signed_headers("consumer", "1", Path("private.pem"), timestamp="1234567890000")
        self.assertEqual(run.call_args.kwargs["input"], b"consumer\n1234567890000\n1\n")
        self.assertEqual(run.call_args.args[0][:4], ["openssl", "dgst", "-sha256", "-sign"])
        self.assertEqual(headers["WM_SEC.AUTH_SIGNATURE"], base64.b64encode(b"signature").decode())
        self.assertEqual(headers["WM_CONSUMER.INTIMESTAMP"], "1234567890000")

    def test_taxonomy_requires_separate_oauth_credentials(self):
        with self.assertRaisesRegex(ValueError, "OAuth client ID"):
            client.opd_taxonomy("consumer", "", "")


if __name__ == "__main__":
    unittest.main()
