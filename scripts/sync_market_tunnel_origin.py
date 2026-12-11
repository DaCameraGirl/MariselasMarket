"""Point only the dedicated Market tunnel at the current CheetahCloud app port."""

from __future__ import annotations

import json

from cheetahcloud.rpc import Client
from stage_market_cloudflare import Cloudflare, CONFIG, DOMAIN, TUNNEL_NAME


def main() -> None:
    app = Client("/home/cheetahcloud/run/agent/agent.sock").call(
        "apps.get", actor="market-domain-deploy", app_id=5)
    if app.get("name") != "mariselas-market" or app.get("health") != "healthy":
        raise RuntimeError("The Market app is not healthy")
    port = app.get("host_port")
    if not isinstance(port, int) or not 1024 <= port <= 65535:
        raise RuntimeError("Market app port is invalid")

    cloudflare = Cloudflare((CONFIG / "mariselas-cloudflare-api-token").read_text().strip())
    zones = cloudflare.call(f"/zones?name={DOMAIN}")
    if len(zones) != 1 or zones[0].get("name") != DOMAIN:
        raise RuntimeError("Expected exactly one Market zone")
    tunnel_id = (CONFIG / "mariselas-tunnel-id").read_text().strip()
    account_id = zones[0]["account"]["id"]
    tunnel = cloudflare.call(f"/accounts/{account_id}/cfd_tunnel/{tunnel_id}")
    if tunnel.get("name") != TUNNEL_NAME or tunnel.get("deleted_at"):
        raise RuntimeError("Tunnel identity did not match")
    path = f"/accounts/{account_id}/cfd_tunnel/{tunnel_id}/configurations"
    current = cloudflare.call(path)
    ingress = current.get("config", {}).get("ingress", [])
    if len(ingress) != 2 or ingress[0].get("hostname") != DOMAIN or \
            not ingress[0].get("service", "").startswith("http://127.0.0.1:") or \
            ingress[1].get("service") != "http_status:404":
        raise RuntimeError("Unexpected tunnel configuration; inspect before changing")
    origin = f"http://127.0.0.1:{port}"
    ingress[0]["service"] = origin
    cloudflare.call(path, method="PUT", body={"config": {"ingress": ingress}})
    print(json.dumps({"hostname": DOMAIN, "deployment": app.get("current_deployment"),
                      "origin": origin}))


if __name__ == "__main__":
    main()
