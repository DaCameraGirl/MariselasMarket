"""Check the private CheetahCloud Market deployment without exposing household data."""

from __future__ import annotations

import json
import sys
from urllib.error import HTTPError
from urllib.request import urlopen

from cheetahcloud.rpc import Client


APP_ID = 5
BASE = "http://127.0.0.1:18101"
ORIGIN = "https://mariselasmarket.com"


def status(path: str) -> int:
    try:
        with urlopen(BASE + path, timeout=5) as response:
            return response.status
    except HTTPError as exc:
        return exc.code


def main() -> int:
    client = Client("/home/cheetahcloud/run/agent/agent.sock")
    app = client.call("apps.get", actor="market-domain-check", app_id=APP_ID)
    origin = client.call("env.reveal", actor="market-domain-check", app_id=APP_ID, key="MARKET_ORIGIN")
    result = {"app_name": app.get("name"), "current_deployment": app.get("current_deployment"),
              "origin_matches": origin.get("value") == ORIGIN,
              "home_http": status("/"), "account_http": status("/api/account"),
              "signed_out_family_http": status("/api/family/members")}
    if len(sys.argv) > 1:
        job = client.call("jobs.get", actor="market-domain-check", job_id=int(sys.argv[1]))
        result["restart_job_status"] = job.get("status")
    print(json.dumps(result, sort_keys=True))
    return 0 if (result["app_name"] == "mariselas-market" and result["origin_matches"] and
                 result["home_http"] == 200 and result["account_http"] == 200 and
                 result["signed_out_family_http"] == 401) else 1


if __name__ == "__main__":
    sys.exit(main())
