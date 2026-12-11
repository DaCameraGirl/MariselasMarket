"""Read-only Rakuten checks from CheetahCloud; prints no credentials or financial data."""

from __future__ import annotations

import json
import os
import sys
from datetime import date, timedelta
from pathlib import Path

from rakuten_client import RakutenClient, SAMS_CLUB_MID


DEFAULT_CREDENTIALS = Path("/home/cheetahcloud/config/mariselas-rakuten-credentials.json")


def main() -> int:
    path = Path(os.environ.get("RAKUTEN_CREDENTIALS_PATH", str(DEFAULT_CREDENTIALS)))
    data = json.loads(path.read_text(encoding="utf-8"))
    client = RakutenClient(data["client_id"], data["client_secret"], data["publisher_sid"],
                           data.get("web_security_token", ""))
    checks: dict[str, object] = {"sams_club_enabled": SAMS_CLUB_MID in client.approved_mids}
    try:
        client.token()
        checks["oauth"] = "ok"
    except (RuntimeError, ValueError, KeyError, json.JSONDecodeError) as exc:
        checks["oauth"] = str(exc)
        print(json.dumps(checks))
        return 1
    for name, action in (
        ("advertisers", lambda: client.advertisers(limit=1)),
        ("partnerships", lambda: client.partnerships(limit=200)),
        ("sams_club_partnership", lambda: client.partnership(SAMS_CLUB_MID)),
    ):
        try:
            result = action()
            checks[name] = (result.get("status", "unknown") if name == "sams_club_partnership"
                            else "ok")
            if name == "partnerships":
                rows = result.get("partnerships") or []
                checks["active_partnerships_on_page"] = sum(row.get("status") == "active" for row in rows)
        except (RuntimeError, ValueError, KeyError, json.JSONDecodeError) as exc:
            checks[name] = str(exc)
    try:
        client.product_search(SAMS_CLUB_MID, "milk")
        checks["sams_club_product_gate"] = "unexpectedly_open"
    except PermissionError:
        checks["sams_club_product_gate"] = "blocked"
    if client.web_security_token:
        end = date.today()
        begin = end - timedelta(days=7)
        try:
            rows = client.payment_summary(begin.strftime("%Y%m%d"), end.strftime("%Y%m%d"))
            checks["payment_report"] = "ok"
            checks["payment_rows"] = len(rows)
        except (RuntimeError, ValueError, KeyError, UnicodeError) as exc:
            checks["payment_report"] = str(exc)
    else:
        checks["payment_report"] = "requires_web_security_token"
    print(json.dumps(checks, sort_keys=True))
    return 0 if checks["oauth"] == "ok" else 1


if __name__ == "__main__":
    sys.exit(main())
