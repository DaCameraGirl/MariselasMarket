"""Operator-run price observations from explicitly approved product pages.

This is intentionally separate from BasketScout's verified live quote pipeline.
"""

import argparse
import csv
import json
import re
import sys
import time
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from pathlib import Path
from urllib.parse import urlsplit
from urllib.robotparser import RobotFileParser

import requests
from bs4 import BeautifulSoup


USER_AGENT = "MariselasMarketPriceTracker/1.0"
FIELDS = (
    "observed_at", "retailer", "product_id", "product_name", "store_id",
    "zip", "method", "currency", "price", "source_url",
)
RETAILERS = {"walmart", "winn-dixie", "publix", "kroger"}
HOSTS = {
    "walmart": {"walmart.com", "www.walmart.com"},
    "winn-dixie": {"winndixie.com", "www.winndixie.com"},
    "publix": {"publix.com", "www.publix.com"},
    "kroger": {"kroger.com", "www.kroger.com"},
}
PRICE = re.compile(r"^(?:USD\s*)?\$?\s*(\d+(?:,\d{3})*(?:\.\d{1,2})?)\s*(?:USD)?$", re.I)
MAX_HTML_BYTES = 2_000_000


def validate_product(product):
    if not isinstance(product, dict):
        raise ValueError("Each product must be an object")
    if product.get("retailer") not in RETAILERS:
        raise ValueError("Retailer must be Walmart, Winn-Dixie, Publix, or Kroger")
    for key in ("product_id", "product_name", "store_id", "price_selector"):
        if not isinstance(product.get(key), str) or not product[key].strip():
            raise ValueError(f"Missing {key}")
    if not re.fullmatch(r"\d{5}", str(product.get("zip", ""))):
        raise ValueError("A five-digit service ZIP is required")
    if product.get("method") not in ("Shelf", "Online", "Pickup", "Delivery"):
        raise ValueError("Invalid fulfillment method")
    url = urlsplit(product.get("url", ""))
    if url.scheme != "https" or not url.hostname or url.username or url.password or url.port or url.fragment:
        raise ValueError("Product URL must be HTTPS without credentials, port, or fragment")
    if url.hostname not in HOSTS[product["retailer"]]:
        raise ValueError("Product URL host does not match the retailer")
    reference = product.get("permission_reference")
    if product.get("authorized") is not True or not isinstance(reference, str) or not reference.strip():
        raise ValueError("Recorded permission is required before collecting a product price")
    return product


def extract_price(html, selector):
    try:
        element = BeautifulSoup(html, "html.parser").select_one(selector)
    except (ValueError, IndexError, SyntaxError) as error:
        raise ValueError("Invalid price selector") from error
    if element is None:
        raise ValueError("Price selector did not match")
    raw = element.get("content") if element.name == "meta" else element.get_text(" ", strip=True)
    match = PRICE.fullmatch(str(raw).strip())
    if not match:
        raise ValueError("Price text is ambiguous or unavailable")
    try:
        amount = Decimal(match.group(1).replace(",", ""))
    except InvalidOperation as error:
        raise ValueError("Invalid price") from error
    if amount <= 0 or amount > 1_000_000:
        raise ValueError("Price outside supported range")
    return f"{amount:.2f}"


def get_page(session, url):
    with session.get(url, timeout=10, allow_redirects=False, stream=True) as response:
        if response.status_code != 200:
            raise ValueError(f"HTTP {response.status_code}; redirects and failed requests are not followed")
        if "text/html" not in response.headers.get("content-type", "").lower():
            raise ValueError("Expected an HTML product page")
        chunks = []
        size = 0
        for chunk in response.iter_content(64 * 1024):
            size += len(chunk)
            if size > MAX_HTML_BYTES:
                raise ValueError("Product page exceeds size limit")
            chunks.append(chunk)
        return b"".join(chunks).decode(response.encoding or "utf-8", errors="replace")


def robots_allowed(session, url, cache):
    origin = f"https://{urlsplit(url).hostname}"
    if origin not in cache:
        with session.get(origin + "/robots.txt", timeout=10, allow_redirects=False) as response:
            if response.status_code == 404:
                rules = []
            elif response.status_code == 200:
                rules = response.text.splitlines()
            else:
                raise ValueError("Could not confirm robots.txt permission")
        parser = RobotFileParser()
        parser.parse(rules)
        cache[origin] = parser
    return cache[origin].can_fetch(USER_AGENT, url)


def append_observation(path, product, price):
    path.parent.mkdir(parents=True, exist_ok=True)
    new_file = not path.exists() or path.stat().st_size == 0
    with path.open("a", newline="", encoding="utf-8") as output:
        writer = csv.DictWriter(output, fieldnames=FIELDS)
        if new_file:
            writer.writeheader()
        writer.writerow({
            "observed_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "retailer": product["retailer"],
            "product_id": product["product_id"],
            "product_name": product["product_name"],
            "store_id": product["store_id"],
            "zip": product["zip"],
            "method": product["method"],
            "currency": "USD",
            "price": price,
            "source_url": product["url"],
        })


def run(config_path, output_path):
    config = json.loads(config_path.read_text(encoding="utf-8"))
    products = config.get("products")
    if not isinstance(products, list) or not products:
        raise ValueError("Configuration needs a nonempty products list")
    # Validate the whole list before making any network request or writing a row.
    products = [validate_product(product) for product in products]
    failures = 0
    last_request = {}
    robots = {}
    with requests.Session() as session:
        session.headers.update({"User-Agent": USER_AGENT, "Accept": "text/html"})
        for product in products:
            try:
                host = urlsplit(product["url"]).hostname
                wait = 3 - (time.monotonic() - last_request.get(host, -100))
                if wait > 0:
                    time.sleep(wait)
                last_request[host] = time.monotonic()
                if not robots_allowed(session, product["url"], robots):
                    raise ValueError("robots.txt disallows this product page")
                html = get_page(session, product["url"])
                price = extract_price(html, product["price_selector"])
                append_observation(output_path, product, price)
                print(f"{product['retailer']} {product['product_id']}: ${price} recorded")
            except (requests.RequestException, ValueError) as error:
                failures += 1
                print(f"{product['retailer']} {product['product_id']}: {error}", file=sys.stderr)
    return 1 if failures else 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path, default=Path("price-tracker.json"))
    parser.add_argument("--output", type=Path, default=Path("data/price-history.csv"))
    args = parser.parse_args()
    try:
        return run(args.config, args.output)
    except (OSError, ValueError, json.JSONDecodeError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    raise SystemExit(main())
