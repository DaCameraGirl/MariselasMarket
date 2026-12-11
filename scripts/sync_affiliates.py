"""Sync only explicitly authorized Rakuten Product Search content to a private app file.

The separate Rakuten SFTP Product Catalog program needs its own advertiser approvals.
No catalog or financial file belongs in Git. Run this on the private app host.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import sys
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from rakuten_client import RakutenClient

CATEGORIES = {"Kitchen", "Groceries", "Pets", "Cleaning", "Appliances",
              "Family essentials", "Household services"}
MONTHS = {name.lower(): month for month, names in enumerate((
    ("Jan", "January"), ("Feb", "February"), ("Mar", "March"), ("Apr", "April"),
    ("May",), ("Jun", "June"), ("Jul", "July"), ("Aug", "August"),
    ("Sep", "Sept", "September"), ("Oct", "October"), ("Nov", "November"),
    ("Dec", "December")), 1) for name in names}
SEASONS = {"spring": {2, 3, 4, 5, 6}, "summer": {5, 6, 7, 8, 9},
           "fall": {8, 9, 10, 11}, "autumn": {8, 9, 10, 11}, "winter": {11, 12, 1, 2, 3}}


def clean_title(value: str) -> str:
    return " ".join(re.sub(r"[\x00-\x1f\x7f]", " ", value).split())


def promotion_date_issue(title: str, starts: datetime, ends: datetime) -> str | None:
    if starts.tzinfo is None or ends.tzinfo is None or ends <= starts:
        return "ambiguous_api_dates"
    lower = title.lower()
    for year in re.findall(r"\b20\d{2}\b", lower):
        if not starts.year <= int(year) <= ends.year:
            return "title_year_conflict"
    for season, months in SEASONS.items():
        if re.search(r"\b" + season + r"\b", lower) and ends.month not in months:
            return "title_season_conflict"
    month_names = "|".join(sorted(MONTHS, key=len, reverse=True))
    for match in re.finditer(r"\b(" + month_names + r")\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(20\d{2}))?\b", lower):
        month, day = MONTHS[match.group(1)], int(match.group(2))
        years = [int(match.group(3))] if match.group(3) else range(starts.year, ends.year + 1)
        try:
            dates = [datetime(year, month, day, tzinfo=timezone.utc).date() for year in years]
        except ValueError:
            return "ambiguous_title_date"
        if not any(starts.date() <= value <= ends.date() for value in dates):
            return "title_date_conflict"
        if re.search(r"(?:ends?|expires?|through|until|thru)\s*$", lower[max(0, match.start()-22):match.start()]) \
                and not any(abs((ends.date() - value).days) <= 1 for value in dates):
            return "title_expiry_conflict"
    for match in re.finditer(r"\b(\d{1,2})/(\d{1,2})(?:/(\d{2}|20\d{2}))?\b", lower):
        month, day = int(match.group(1)), int(match.group(2))
        if month <= 12 and day <= 12:
            return "ambiguous_title_date"
        raw_year = match.group(3)
        years = [int(raw_year) + (2000 if len(raw_year) == 2 else 0)] if raw_year else range(starts.year, ends.year + 1)
        try:
            dates = [datetime(year, month, day, tzinfo=timezone.utc).date() for year in years]
        except ValueError:
            return "ambiguous_title_date"
        if not any(starts.date() <= value <= ends.date() for value in dates):
            return "title_date_conflict"
        if re.search(r"(?:ends?|expires?|through|until|thru)\s*$", lower[max(0, match.start()-22):match.start()]) \
                and not any(abs((ends.date() - value).days) <= 1 for value in dates):
            return "title_expiry_conflict"
    return None


def atomic_json(path: Path, value: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(json.dumps(value, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    os.chmod(temporary, 0o600)
    if path.exists() and hasattr(os, "chown"):
        current = path.stat()
        os.chown(temporary, current.st_uid, current.st_gid)
    elif hasattr(os, "chown") and os.environ.get("MARKET_AFFILIATE_FILE_UID"):
        uid = int(os.environ["MARKET_AFFILIATE_FILE_UID"])
        os.chown(temporary, uid, uid)
    temporary.replace(path)


def cents(value: str) -> int | None:
    try:
        amount = Decimal(value.replace("$", "").replace(",", "").strip())
        result = amount * 100
        return int(result) if result > 0 and result == int(result) else None
    except (InvalidOperation, AttributeError):
        return None


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, msg, headers, newurl):
        return None


def cache_image(url: str, hosts: set[str], slug: str) -> str | None:
    base = os.environ.get("MARKET_AFFILIATE_DATA")
    if not base or not hosts:
        return None
    parsed = urlsplit(url)
    if parsed.scheme != "https" or parsed.hostname not in hosts or parsed.username or parsed.password or parsed.port:
        return None
    directory = Path(base).parent / "affiliate-images"
    directory.mkdir(mode=0o755, exist_ok=True)
    for extension in ("jpg", "png", "webp"):
        cached = directory / f"{slug}.{extension}"
        if cached.exists() and datetime.now(timezone.utc).timestamp() - cached.stat().st_mtime < 24 * 60 * 60:
            return f"/affiliate-image/{cached.name}"
    try:
        request = Request(url, headers={"User-Agent": "MariselasMarket/1.0 (+https://mariselasmarket.com)"})
        with build_opener(NoRedirect).open(request, timeout=10) as response:
            content_type = response.headers.get_content_type().lower()
            data = response.read(2_000_001)
    except (OSError, ValueError):
        return None
    types = {"image/jpeg": ("jpg", b"\xff\xd8\xff"), "image/png": ("png", b"\x89PNG\r\n\x1a\n"),
             "image/webp": ("webp", b"RIFF")}
    if content_type not in types or len(data) > 2_000_000:
        return None
    extension, signature = types[content_type]
    if not data.startswith(signature) or content_type == "image/webp" and data[8:12] != b"WEBP":
        return None
    target = directory / f"{slug}.{extension}"
    temporary = directory / f"{slug}.{extension}.tmp"
    temporary.write_bytes(data)
    os.chmod(temporary, 0o644)
    if hasattr(os, "chown") and os.environ.get("MARKET_AFFILIATE_FILE_UID"):
        uid = int(os.environ["MARKET_AFFILIATE_FILE_UID"])
        os.chown(temporary, uid, uid)
    temporary.replace(target)
    return f"/affiliate-image/{target.name}"


def sync(client: RakutenClient, settings: dict, now: datetime) -> tuple[dict, dict]:
    stamp = now.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
    products = []
    quarantine = []
    partners = settings.setdefault("partners", {})
    eligible_mids = set()
    offer_page = 1
    while True:
        try:
            listing = client.active_offers(page=offer_page, limit=200)
        except RuntimeError:
            break
        offers = listing.get("offers") or []
        eligible_mids.update(row.get("advertiser", {}).get("id") for row in offers if isinstance(row, dict))
        total = listing.get("_metadata", {}).get("total", 0)
        if not isinstance(total, int) or offer_page * 200 >= total or offer_page >= 1000:
            break
        offer_page += 1
    page = 1
    while True:
        try:
            listing = client.partnerships(page=page, limit=200)
        except RuntimeError:
            break  # Per-partner checks below still fail closed if listing is unavailable.
        rows = listing.get("partnerships") or []
        for row in rows:
            advertiser = row.get("advertiser") or {}
            mid = advertiser.get("id")
            if not isinstance(mid, int) or mid < 1:
                continue
            entry = partners.setdefault(str(mid), {"name": str(advertiser.get("name", ""))[:80],
                                                    "enabled": False, "status": "unverified", "scopes": []})
            entry["name"] = str(advertiser.get("name", entry.get("name", "")))[:80]
        total = listing.get("_metadata", {}).get("total", 0)
        if not isinstance(total, int) or page * 200 >= total or page >= 1000:
            break
        page += 1
    for mid_text, partner in partners.items():
        mid = int(mid_text)
        try:
            partnership = client.partnership(mid)
            advertiser = partnership.get("advertiser") or {}
            active = partnership.get("status") == "active" and str(advertiser.get("status", "")).lower() == "active" \
                and int(advertiser.get("id", 0)) == mid
            partner["checkedAt"] = stamp
            partner["status"] = "active" if active else "inactive"
            partner["offerEligible"] = mid in eligible_mids
            if not active:
                partner["enabled"] = False
                continue
            if not partner.get("enabled") or not partner["offerEligible"] or mid == 47453:
                # Dreame remains pending until separately approved.
                continue
            scopes = set(partner.get("scopes", []))
            excluded = set(str(value) for value in partner.get("excludedSkus", []))
            blocked_terms = [str(value).lower() for value in partner.get("blockedKeywords", []) if str(value).strip()]
            queries = partner.get("queries", {}) if {"products", "links", "web", "mobile-web"}.issubset(scopes) \
                and partner.get("productSearchApproved") is True else {}
            for category, keywords in queries.items():
                if category not in CATEGORIES or not isinstance(keywords, list):
                    continue
                for keyword in keywords[:5]:
                    if not isinstance(keyword, str) or not 2 <= len(keyword.strip()) <= 80:
                        continue
                    for item in client.product_search(mid, keyword.strip(), maximum=20):
                        name = clean_title(item.get("productname", ""))
                        link = item.get("linkurl", "").strip()
                        sku = item.get("sku", "").strip()
                        parsed = urlsplit(link)
                        if str(item.get("mid")) != str(mid) or not name or not sku or sku in excluded \
                                or any(term in name.lower() for term in blocked_terms) \
                                or parsed.scheme != "https" or parsed.username or parsed.password \
                                or parsed.port or not (parsed.hostname == "click.linksynergy.com"
                                                       or (parsed.hostname or "").endswith(".linksynergy.com")):
                            continue
                        slug = "p-" + hashlib.sha256(f"{mid}:{sku}".encode()).hexdigest()[:24]
                        raw_price = item.get("saleprice") or item.get("price")
                        currency = item.get("saleprice_currency") if item.get("saleprice") else item.get("price_currency")
                        price = cents(raw_price) if currency == "USD" else None
                        image = cache_image(item.get("imageurl", ""), set(partner.get("imageHosts", [])), slug)
                        products.append({"slug": slug, "mid": mid,
                                         "merchant": clean_title(item.get("merchantname") or advertiser.get("name", ""))[:80],
                                         "name": name[:180], "category": category, "link": link, "kind": "product",
                                         "sku": sku, "upc": item.get("upccode", ""),
                                         "priceCents": price, "currency": "USD" if price else None, "image": image})
            category = partner.get("couponCategory")
            if partner.get("couponFeedApproved") is True and "promotions" in scopes and category in CATEGORIES:
                for coupon in client.coupon_links(mid, maximum=100):
                    if str(coupon.get("advertiserid")) != str(mid):
                        continue
                    name = clean_title(coupon.get("offerdescription", ""))
                    restriction = clean_title(coupon.get("couponrestriction", ""))
                    code = clean_title(coupon.get("couponcode", ""))
                    if not 2 <= len(name) <= 180 or any(term in name.lower() for term in blocked_terms):
                        continue
                    try:
                        starts = datetime.fromisoformat(coupon["offerstartdate"].replace("Z", "+00:00"))
                        ends = datetime.fromisoformat(coupon["offerenddate"].replace("Z", "+00:00"))
                    except (KeyError, ValueError):
                        quarantine.append({"mid": mid, "source": "coupon", "name": name, "reason": "ambiguous_api_dates"})
                        continue
                    issue = promotion_date_issue(name, starts, ends)
                    if issue:
                        quarantine.append({"mid": mid, "source": "coupon", "name": name, "reason": issue})
                        continue
                    if not starts <= now < ends:
                        continue
                    link = coupon.get("clickurl", "")
                    parsed = urlsplit(link)
                    if parsed.scheme != "https" or parsed.username or parsed.password or parsed.port \
                            or parsed.hostname != "click.linksynergy.com":
                        continue
                    description = ". ".join(part for part in (f"Code: {code}" if code else "", restriction) if part)
                    slug = "c-" + hashlib.sha256(f"{mid}:{name.casefold()}:{code.casefold()}".encode()).hexdigest()[:24]
                    products.append({"slug": slug, "mid": mid, "merchant": advertiser.get("name", ""),
                                     "name": name, "category": category, "description": description[:500],
                                     "link": link, "priceCents": None, "currency": None, "kind": "coupon", "deal": True,
                                     "expiresAt": ends.isoformat().replace("+00:00", "Z")})
            if partner.get("deepLinksApproved") is True and {"links", "web", "mobile-web"}.issubset(scopes):
                hosts = set(partner.get("merchantHosts", []))
                for offer in partner.get("curatedOffers", [])[:30]:
                    if not isinstance(offer, dict) or not offer.get("approvalReference"):
                        continue
                    sponsored = offer.get("sponsored") is True
                    if (sponsored and "sponsored" not in scopes) or (not sponsored and "promotions" not in scopes):
                        continue
                    category, name = offer.get("category"), clean_title(offer.get("name", ""))
                    start, end = offer.get("startsAt", ""), offer.get("expiresAt", "")
                    try:
                        starts = datetime.fromisoformat(start.replace("Z", "+00:00"))
                        ends = datetime.fromisoformat(end.replace("Z", "+00:00"))
                    except (ValueError, AttributeError):
                        quarantine.append({"mid": mid, "source": "curated", "name": name, "reason": "ambiguous_api_dates"})
                        continue
                    issue = promotion_date_issue(name, starts, ends)
                    if issue:
                        quarantine.append({"mid": mid, "source": "curated", "name": name, "reason": issue})
                        continue
                    if not starts <= now < ends or category not in CATEGORIES or not 2 <= len(name) <= 180:
                        continue
                    target = offer.get("productUrl", "")
                    parsed = urlsplit(target)
                    if parsed.scheme != "https" or parsed.hostname not in hosts or parsed.username or parsed.password or parsed.port:
                        continue
                    try:
                        link = client.deep_link(mid, target, name=name)
                    except (RuntimeError, PermissionError, ValueError):
                        continue
                    slug = "o-" + hashlib.sha256(f"{mid}:{target}".encode()).hexdigest()[:24]
                    products.append({"slug": slug, "mid": mid, "merchant": advertiser.get("name", ""),
                                     "name": name, "category": category, "link": link,
                                     "description": str(offer.get("description", ""))[:500], "priceCents": None,
                                     "currency": None, "kind": "campaign", "deal": not sponsored, "sponsored": sponsored,
                                     "expiresAt": end})
        except (RuntimeError, ValueError, KeyError):
            # A failed status check never leaves a previously published partner active.
            partner["status"] = "unknown"
            partner["enabled"] = False
            partner["offerEligible"] = False
            partner["checkedAt"] = stamp
    unique = {}
    for row in products:
        if row["kind"] == "product":
            key = (row["mid"], row["kind"], row["upc"] or row["sku"])
        else:
            key = (row["mid"], row["kind"], row["name"].casefold(), row.get("description", "").casefold())
        unique.setdefault(key, row)
    for row in unique.values():
        row.pop("sku", None)
        row.pop("upc", None)
    return settings, {"syncedAt": stamp, "products": list(unique.values()), "quarantine": quarantine}


def main() -> int:
    config_path = Path(os.environ["MARKET_AFFILIATE_CONFIG"])
    data_path = Path(os.environ["MARKET_AFFILIATE_DATA"])
    credentials_path = Path(os.environ.get("RAKUTEN_CREDENTIALS_PATH", "/home/cheetahcloud/config/mariselas-rakuten-credentials.json"))
    settings = json.loads(config_path.read_text(encoding="utf-8"))
    credentials = json.loads(credentials_path.read_text(encoding="utf-8"))
    if credentials.get("publisher_sid") != "4790810":
        raise ValueError("Publisher SID does not match this Market configuration")
    mids = frozenset(int(mid) for mid, partner in settings.get("partners", {}).items() if partner.get("enabled"))
    client = RakutenClient(credentials["client_id"], credentials["client_secret"], credentials["publisher_sid"],
                           credentials.get("web_security_token", ""), approved_mids=mids)
    settings, data = sync(client, settings, datetime.now(timezone.utc))
    atomic_json(data_path, data)
    atomic_json(config_path, settings)
    print(json.dumps({"partners_checked": len(settings.get("partners", {})), "products_published": len(data["products"])}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
