"""Import actual Rakuten payment history into the private publisher report.

Pending and approved commission figures require a separately authorized transaction
report, so they remain unavailable here. Never copy the source CSV to Git.
"""
from __future__ import annotations

import json
import os
import sys
from datetime import datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from pathlib import Path

from rakuten_client import RakutenClient
from sync_affiliates import atomic_json


def payout_cents(rows: list[dict]) -> int | None:
    total = Decimal("0")
    if not rows:
        return 0
    for row in rows:
        raw = row.get("Total Commission Amount Paid")
        if raw is None:
            return None
        try:
            amount = Decimal(raw.replace("$", "").replace(",", ""))
        except (InvalidOperation, AttributeError):
            return None
        total += amount
    result = total * 100
    return int(result) if result == int(result) else None


def main() -> int:
    path = Path(os.environ.get("RAKUTEN_CREDENTIALS_PATH", "/home/cheetahcloud/config/mariselas-rakuten-credentials.json"))
    credentials = json.loads(path.read_text(encoding="utf-8"))
    if credentials.get("publisher_sid") != "4790810" or not credentials.get("web_security_token"):
        raise ValueError("Publisher SID or payment-report access is unavailable")
    client = RakutenClient(credentials["client_id"], credentials["client_secret"], credentials["publisher_sid"],
                           credentials["web_security_token"])
    today = datetime.now(timezone.utc).date()
    start = today - timedelta(days=90)
    rows = client.payment_summary(start.strftime("%Y%m%d"), today.strftime("%Y%m%d"))
    paid = payout_cents(rows)
    if paid is None:
        raise ValueError("Payment report columns or amounts were not recognized")
    report_path = Path(os.environ["MARKET_AFFILIATE_REPORT"])
    try:
        report = json.loads(report_path.read_text())
    except (OSError, ValueError):
        report = {}
    report.update({"source": "Rakuten payment history, trailing 90 days", "asOf": today.isoformat(),
                   "pendingCommissionsCents": None, "approvedCommissionsCents": None,
                   "payoutsCents": paid})
    atomic_json(report_path, report)
    print(json.dumps({"report_imported": True, "payment_rows": len(rows)}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
