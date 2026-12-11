"""Set only Marisela's Market origin in CheetahCloud and restart that app."""

from __future__ import annotations

import json

from cheetahcloud.rpc import Client


APP_ID = 5
ORIGIN = "https://mariselasmarket.com"
SOCKET = "/home/cheetahcloud/run/agent/agent.sock"


def main() -> None:
    client = Client(SOCKET)
    app = client.call("apps.get", actor="market-domain-deploy", app_id=APP_ID)
    if app.get("name") != "mariselas-market" or "MariselasMarket" not in app.get("repo", ""):
        raise RuntimeError("App identity did not match Marisela's Market")
    result = client.call("env.set", actor="market-domain-deploy", app_id=APP_ID,
                         key="MARKET_ORIGIN", value=ORIGIN, secret=False)
    job = client.call("lifecycle", actor="market-domain-deploy", app_id=APP_ID, action="restart")
    print(json.dumps({"app_id": APP_ID, "origin": ORIGIN, "env": result, "restart": job}))


if __name__ == "__main__":
    main()
