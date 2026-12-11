"""Verify Walmart I/O key material and signing without printing credentials."""

from __future__ import annotations

import argparse
import base64
import json
import subprocess
import tempfile
import time
from pathlib import Path

from walmart_io_client import signed_headers


def verify(credentials: Path | None, private_key: Path) -> dict:
    data = json.loads(credentials.read_text(encoding="utf-8")) if credentials else {
        "walmart_consumer_id": "synthetic-local-test", "walmart_key_version": "1"}
    consumer_id = data["walmart_consumer_id"]
    version = data["walmart_key_version"]
    if not isinstance(consumer_id, str) or not consumer_id or not isinstance(version, str):
        raise ValueError("Invalid credential fields")
    result = {"key_version_numeric": version.isascii() and version.isdigit() and 1 <= len(version) <= 128}
    if not result["key_version_numeric"]:
        return result
    key_check = subprocess.run(["openssl", "pkey", "-in", str(private_key), "-check", "-noout"],
        capture_output=True, check=False)
    result["private_key_valid"] = key_check.returncode == 0
    if not result["private_key_valid"]:
        return result
    public = subprocess.run(["openssl", "pkey", "-in", str(private_key), "-pubout"],
        capture_output=True, check=True).stdout
    headers = signed_headers(consumer_id, version, private_key)
    timestamp = headers["WM_CONSUMER.INTIMESTAMP"]
    result["timestamp_milliseconds"] = timestamp.isdigit() and len(timestamp) == 13
    result["timestamp_fresh"] = result["timestamp_milliseconds"] and abs(int(timestamp) - time.time() * 1000) < 5000
    message = f"{consumer_id}\n{timestamp}\n{version}\n".encode("ascii")
    with tempfile.TemporaryDirectory() as folder:
        pub_path = Path(folder) / "public.pem"
        sig_path = Path(folder) / "signature.bin"
        pub_path.write_bytes(public)
        sig_path.write_bytes(base64.b64decode(headers["WM_SEC.AUTH_SIGNATURE"], validate=True))
        checked = subprocess.run(["openssl", "dgst", "-sha256", "-verify", str(pub_path),
            "-signature", str(sig_path)], input=message, capture_output=True, check=False)
        result["signature_verifies"] = checked.returncode == 0
    result["registered_environment"] = "requires Walmart dashboard confirmation"
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--credentials", type=Path)
    parser.add_argument("--private-key", type=Path, required=True)
    args = parser.parse_args()
    print(json.dumps(verify(args.credentials, args.private_key)))
