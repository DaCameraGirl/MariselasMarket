"""Sync only explicitly authorized Rakuten Product Search content to a private app file.

The separate Rakuten SFTP Product Catalog program needs its own advertiser approvals.
No catalog or financial file belongs in Git. Run this on the private app host.
"""
from __future__ import annotations

import hashlib
import json
import os
import sys
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from pathlib import Path
from urllib.parse import urlsplit

from rakuten_client import RakutenClient

CATEGORIES = {"Kitchen", "Groceries", "Pets", "Cleaning", "Appliances",
              "Family essentials", "Household services"}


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


def sync(client: RakutenClient, settings: dict, now: datetime) -> tuple[dict, dict]:
    stamp = now.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
    products = []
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
                        name = item.get("productname", "").strip()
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
                        price = cents(item.get("saleprice") or item.get("price"))
                        products.append({"slug": slug, "mid": mid, "merchant": item.get("merchantname") or advertiser.get("name", ""),
                                         "name": name[:180], "category": category, "link": link,
                                         "priceCents": price, "currency": "USD" if price else None})
            category = partner.get("couponCategory")
            if partner.get("couponFeedApproved") is True and "promotions" in scopes and category in CATEGORIES:
                for coupon in client.coupon_links(mid, maximum=100):
                    if str(coupon.get("advertiserid")) != str(mid):
                        continue
                    name = " ".join(coupon.get("offerdescription", "").split())
                    restriction = " ".join(coupon.get("couponrestriction", "").split())
                    code = " ".join(coupon.get("couponcode", "").split())
                    if not 2 <= len(name) <= 180 or any(term in name.lower() for term in blocked_terms):
                        continue
                    try:
                        starts = datetime.fromisoformat(coupon["offerstartdate"].replace("Z", "+00:00"))
                        ends = datetime.fromisoformat(coupon["offerenddate"].replace("Z", "+00:00"))
                    except (KeyError, ValueError):
                        continue
                    if not starts <= now < ends:
                        continue
                    link = coupon.get("clickurl", "")
                    parsed = urlsplit(link)
                    if parsed.scheme != "https" or parsed.username or parsed.password or parsed.port \
                            or parsed.hostname != "click.linksynergy.com":
                        continue
                    description = ". ".join(part for part in (f"Code: {code}" if code else "", restriction) if part)
                    slug = "c-" + hashlib.sha256(f"{mid}:{link}:{name}".encode()).hexdigest()[:24]
                    products.append({"slug": slug, "mid": mid, "merchant": advertiser.get("name", ""),
                                     "name": name, "category": category, "description": description[:500],
                                     "link": link, "priceCents": None, "currency": None, "deal": True,
                                     "expiresAt": ends.isoformat().replace("+00:00", "Z")})
            if partner.get("deepLinksApproved") is True and {"links", "web", "mobile-web"}.issubset(scopes):
                hosts = set(partner.get("merchantHosts", []))
                for offer in partner.get("curatedOffers", [])[:30]:
                    if not isinstance(offer, dict) or not offer.get("approvalReference"):
                        continue
                    sponsored = offer.get("sponsored") is True
                    if (sponsored and "sponsored" not in scopes) or (not sponsored and "promotions" not in scopes):
                        continue
                    category, name = offer.get("category"), offer.get("name", "")
                    start, end = offer.get("startsAt", ""), offer.get("expiresAt", "")
                    try:
                        starts = datetime.fromisoformat(start.replace("Z", "+00:00"))
                        ends = datetime.fromisoformat(end.replace("Z", "+00:00"))
                    except (ValueError, AttributeError):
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
                                     "currency": None, "deal": not sponsored, "sponsored": sponsored,
                                     "expiresAt": end})
        except (RuntimeError, ValueError, KeyError):
            # A failed status check never leaves a previously published partner active.
            partner["status"] = "unknown"
            partner["enabled"] = False
            partner["offerEligible"] = False
            partner["checkedAt"] = stamp
    unique = {row["slug"]: row for row in products}
    return settings, {"syncedAt": stamp, "products": list(unique.values())}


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
