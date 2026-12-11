"""Walmart I/O affiliate RSA client and separate OPD OAuth taxonomy probe.

Credentials are read from the environment; this module never enables an app feed.
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import subprocess
import sys
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

BASE = "https://developer.api.walmart.com/api-proxy/service"
AFFILIATE_SEARCH = "/affil/product/v2/search"
TAXONOMY = "/affil/catalog-api/v2/taxonomy"
TOKEN = "/identity/oauth/v1/token"


def signed_headers(consumer_id: str, key_version: str, private_key: Path, *, timestamp: str | None = None) -> dict[str, str]:
    """Create Walmart's RSA-SHA256 signature over ID, ms timestamp, version."""
    if not consumer_id or not key_version:
        raise ValueError("Consumer ID and key version are required")
    if not private_key.is_file():
        raise FileNotFoundError("Walmart private key is unavailable")
    timestamp = timestamp or str(int(time.time() * 1000))
    payload = f"{consumer_id}\n{timestamp}\n{key_version}\n".encode("ascii")
    signed = subprocess.run(
        ["openssl", "dgst", "-sha256", "-sign", str(private_key)],
        input=payload, capture_output=True, check=True,
    ).stdout
    return {
        "WM_CONSUMER.ID": consumer_id,
        "WM_CONSUMER.INTIMESTAMP": timestamp,
        "WM_SEC.KEY_VERSION": key_version,
        "WM_SEC.AUTH_SIGNATURE": base64.b64encode(signed).decode("ascii"),
    }


def request_json(path: str, *, headers: dict[str, str], data: bytes | None = None) -> dict:
    if path not in (AFFILIATE_SEARCH, TAXONOMY, TOKEN) and not path.startswith(AFFILIATE_SEARCH + "?"):
        raise ValueError("Unapproved Walmart endpoint")
    request = Request(BASE + path, data=data, headers=headers, method="POST" if data is not None else "GET")
    try:
        with urlopen(request, timeout=20) as response:
            return json.load(response)
    except HTTPError as exc:
        raise RuntimeError(f"Walmart returned HTTP {exc.code}; check access, scope and credentials") from exc
    except URLError as exc:
        raise RuntimeError(f"Walmart request failed: {exc.reason}") from exc


def affiliate_search(query: str, consumer_id: str, key_version: str, private_key: Path) -> dict:
    if not query.strip():
        raise ValueError("Search query is required")
    path = AFFILIATE_SEARCH + "?" + urlencode({"query": query.strip()})
    return request_json(path, headers={**signed_headers(consumer_id, key_version, private_key), "Accept": "application/json"})


def opd_taxonomy(consumer_id: str, client_id: str, client_secret: str) -> dict:
    """OPD taxonomy is OAuth based; an RSA key alone cannot call it."""
    if not all((consumer_id, client_id, client_secret)):
        raise ValueError("OPD taxonomy needs Consumer ID, OAuth client ID and client secret")
    body = urlencode({"grant_type": "client_credentials", "client_id": client_id, "client_secret": client_secret}).encode()
    token = request_json(TOKEN, data=body, headers={"WM_CONSUMER.ID": consumer_id,
        "Content-Type": "application/x-www-form-urlencoded", "Cache-Control": "no-cache"})["access_token"]
    return request_json(TAXONOMY, headers={"WM_CONSUMER.ID": consumer_id,
        "Authorization": "Bearer " + token, "Accept": "application/json"})


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("signed-search", "taxonomy"))
    parser.add_argument("--query", default="milk")
    args = parser.parse_args()
    consumer_id = os.environ.get("WALMART_CONSUMER_ID", "")
    try:
        if args.command == "signed-search":
            result = affiliate_search(args.query, consumer_id, os.environ.get("WALMART_KEY_VERSION", ""),
                Path(os.environ.get("WALMART_PRIVATE_KEY_PATH", "/home/cheetahcloud/config/walmart-io-private.pem")))
        else:
            result = opd_taxonomy(consumer_id, os.environ.get("WALMART_CLIENT_ID", ""),
                os.environ.get("WALMART_CLIENT_SECRET", ""))
    except (ValueError, FileNotFoundError, RuntimeError, KeyError, subprocess.CalledProcessError) as exc:
        print(f"Walmart check unavailable: {exc}", file=sys.stderr)
        return 1
    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
