"""Classify a Walmart affiliate auth response without logging credentials."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from walmart_io_client import BASE, AFFILIATE_SEARCH, signed_headers


def probe(credentials: Path, private_key: Path) -> dict:
    data = json.loads(credentials.read_text(encoding="utf-8"))
    headers = signed_headers(data["walmart_consumer_id"], data["walmart_key_version"], private_key)
    url = BASE + AFFILIATE_SEARCH + "?" + urlencode({"query": "milk"})
    try:
        with urlopen(Request(url, headers=headers), timeout=20) as response:
            return {"status": response.status, "category": "authorized"}
    except HTTPError as exc:
        body = exc.read(4096).decode("utf-8", "replace").lower()
        categories = {
            "signature verification": "signature_verification_failed",
            "timestamp expired": "timestamp_expired",
            "key version": "key_version_rejected",
            "consumer id": "consumer_id_rejected",
            "consumerid": "consumer_id_rejected",
            "not authorized": "access_not_authorized",
            "unauthorized": "access_not_authorized",
        }
        category = next((label for phrase, label in categories.items() if phrase in body), "unspecified_http_error")
        return {"status": exc.code, "category": category,
            "mentions_prod_environment": "env: prod" in body or "production" in body,
            "mentions_stage_environment": "env: stage" in body or "staging" in body}
    except URLError:
        return {"status": None, "category": "network_error"}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--credentials", type=Path, required=True)
    parser.add_argument("--private-key", type=Path, required=True)
    args = parser.parse_args()
    print(json.dumps(probe(args.credentials, args.private_key)))
