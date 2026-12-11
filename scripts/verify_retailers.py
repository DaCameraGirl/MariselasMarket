"""Read-only Walmart/Kroger onboarding checks; prints no tokens or raw prices."""

from __future__ import annotations

import argparse
import base64
import json
import sys
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from walmart_io_client import affiliate_search


KROGER = "https://api.kroger.com/v1"


def request_json(url: str, headers: dict[str, str], data: bytes | None = None) -> dict:
    try:
        with urlopen(Request(url, headers=headers, data=data), timeout=15) as response:
            return json.load(response)
    except HTTPError as exc:
        raise RuntimeError(f"HTTP {exc.code} from {url.split('?')[0]}") from exc
    except URLError as exc:
        raise RuntimeError(f"Network error: {exc.reason}") from exc


def kroger_checks(client_id: str, secret: str, zip_code: str, term: str) -> dict:
    basic = base64.b64encode(f"{client_id}:{secret}".encode()).decode()
    token = request_json(KROGER + "/connect/oauth2/token", {
        "Authorization": "Basic " + basic, "Content-Type": "application/x-www-form-urlencoded"},
        urlencode({"grant_type": "client_credentials", "scope": "product.compact"}).encode())["access_token"]
    headers = {"Authorization": "Bearer " + token, "Accept": "application/json"}
    locations = request_json(KROGER + "/locations?" + urlencode({"filter.zipCode.near": zip_code,
        "filter.limit": "20"}), headers).get("data", [])
    if not isinstance(locations, list):
        raise RuntimeError("Invalid Kroger locations response")
    location_ids = [row.get("locationId") for row in locations if isinstance(row, dict) and row.get("locationId")]
    products = []
    if location_ids:
        products = request_json(KROGER + "/products?" + urlencode({"filter.term": term,
            "filter.locationId": location_ids[0], "filter.limit": "20"}), headers).get("data", [])
    if not isinstance(products, list):
        raise RuntimeError("Invalid Kroger products response")
    priced = sum(any(isinstance(item.get("price"), dict) and isinstance(item["price"].get("regular"), (int, float))
        for item in row.get("items", [])) for row in products if isinstance(row, dict))
    return {"authentication": "passed", "stores_found": len(location_ids),
        "search_results": len(products), "results_with_store_price": priced,
        "cart": "requires shopper OAuth authorization and enabled Cart API"}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--credentials", type=Path,
        default=Path("/home/cheetahcloud/config/mariselas-retailer-credentials.json"))
    parser.add_argument("--walmart-credentials", type=Path,
        default=Path("/home/cheetahcloud/config/walmart-io-production-credentials.json"))
    parser.add_argument("--walmart-key", type=Path,
        default=Path("/home/cheetahcloud/config/walmart-io-production-private.pem"))
    parser.add_argument("--zip", default="45202")
    parser.add_argument("--term", default="milk")
    args = parser.parse_args()
    if not args.zip.isdigit() or len(args.zip) != 5 or not args.term.strip():
        parser.error("Use a five-digit ZIP and a nonempty search term")
    try:
        config = json.loads(args.credentials.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        print(f"Credential file unavailable: {exc}", file=sys.stderr)
        return 1
    failed = False
    try:
        walmart_config = json.loads(args.walmart_credentials.read_text(encoding="utf-8"))
        walmart = affiliate_search(args.term, walmart_config["walmart_consumer_id"],
            walmart_config["walmart_key_version"], args.walmart_key)
        print(json.dumps({"walmart": {"signed_search": "passed", "response_type": type(walmart).__name__,
            "localized_pricing": "requires separate OPD approval and OAuth credentials",
            "store_coverage": "requires separate OPD approval and OAuth credentials"}}))
    except (KeyError, ValueError, OSError, RuntimeError) as exc:
        print(f"Walmart verification incomplete: {exc}", file=sys.stderr)
        failed = True
    try:
        print(json.dumps({"kroger": kroger_checks(config["kroger_client_id"], config["kroger_client_secret"],
            args.zip, args.term)}))
    except (KeyError, ValueError, OSError, RuntimeError) as exc:
        print(f"Kroger verification incomplete: {exc}", file=sys.stderr)
        failed = True
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
