"""Store recent Rakuten conversion-event counts without personal transaction fields."""
from __future__ import annotations

import json
import os
from datetime import datetime, timezone
from pathlib import Path

from rakuten_client import RakutenClient
from sync_affiliates import atomic_json


def main() -> None:
    credentials = json.loads(Path(os.environ.get("RAKUTEN_CREDENTIALS_PATH",
        "/home/cheetahcloud/config/mariselas-rakuten-credentials.json")).read_text())
    if credentials.get("publisher_sid") != "4790810":
        raise ValueError("Publisher SID does not match")
    client = RakutenClient(credentials["client_id"], credentials["client_secret"], credentials["publisher_sid"])
    events = []
    for page in range(1, 11):
        batch = client.transactions(page=page, limit=100)
        events.extend(batch)
        if len(batch) < 100:
            break
    ids = {str(row.get("etransaction_id")) for row in events
           if str(row.get("sid")) == credentials["publisher_sid"] and row.get("is_event") == "Y"
           and row.get("etransaction_id")}
    path = Path(os.environ["MARKET_AFFILIATE_REPORT"])
    try:
        report = json.loads(path.read_text())
    except (OSError, ValueError):
        report = {}
    report.update({"conversions": len(ids), "eventsAsOf": datetime.now(timezone.utc).isoformat(),
                   "eventsSource": "Rakuten Events API, recent directional events"})
    atomic_json(path, report)
    print(json.dumps({"event_rows_checked": len(events), "distinct_events": len(ids)}))


if __name__ == "__main__":
    main()
