"""Probe Rakuten endpoint access without printing credentials, offers, or transactions."""
from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit

from rakuten_client import RakutenClient


def main() -> None:
    credentials = json.loads(Path("/home/cheetahcloud/config/mariselas-rakuten-credentials.json").read_text())
    mids = (53950, 54233, 54014)
    client = RakutenClient(credentials["client_id"], credentials["client_secret"],
                           credentials["publisher_sid"], credentials.get("web_security_token", ""),
                           approved_mids=frozenset(mids))
    results: dict[str, object] = {}
    try:
        products = client.product_search(53950, "water filter", maximum=10)
        results["waterdrop_product_media"] = {"image_hosts": sorted({urlsplit(row.get("imageurl", "")).hostname
            for row in products if urlsplit(row.get("imageurl", "")).hostname}),
            "currencies": sorted({row.get("saleprice_currency") or row.get("price_currency") for row in products})}
    except (RuntimeError, ValueError, PermissionError) as exc:
        results["waterdrop_product_media"] = {"access": "unavailable", "reason": str(exc)}
    for name, operation in (("active_offers", lambda: client.active_offers().get("offers", [])),
                            ("transactions", client.transactions), ("postback_status", client.postback_status)):
        try:
            value = operation()
            results[name] = {"access": "ok", "count": len(value)} if isinstance(value, list) else {"access": "ok"}
            if name == "active_offers" and isinstance(value, list):
                results[name]["advertiser_ids"] = sorted({row.get("advertiser", {}).get("id") for row in value
                                                          if isinstance(row.get("advertiser", {}).get("id"), int)})
        except (RuntimeError, ValueError, KeyError) as exc:
            results[name] = {"access": "unavailable", "reason": str(exc).split(";", 1)[0]}
    for mid in mids:
        for name, operation in (("coupons", lambda: client.coupon_links(mid)),
                                ("text_creatives", lambda: client.text_links(mid)),
                                ("banner_creatives", lambda: client.banner_links(mid))):
            try:
                rows = operation()
                summary = {"access": "ok", "count": len(rows)}
                if name == "coupons":
                    summary["dated"] = sum(bool(row.get("offerstartdate") and row.get("offerenddate")) for row in rows)
                    summary["network_links"] = sum(urlsplit(row.get("clickurl", "")).hostname == "click.linksynergy.com" for row in rows)
                    summary["restricted"] = sum(bool(row.get("couponrestriction")) for row in rows)
                    current = 0
                    for row in rows:
                        try:
                            start = datetime.fromisoformat(row["offerstartdate"].replace("Z", "+00:00"))
                            end = datetime.fromisoformat(row["offerenddate"].replace("Z", "+00:00"))
                            current += start <= datetime.now(timezone.utc) < end
                        except (KeyError, ValueError):
                            pass
                    summary["current"] = current
                results[f"{mid}_{name}"] = summary
            except (RuntimeError, ValueError, PermissionError) as exc:
                results[f"{mid}_{name}"] = {"access": "unavailable", "reason": str(exc).split(";", 1)[0]}
    print(json.dumps(results, sort_keys=True))


if __name__ == "__main__":
    main()
