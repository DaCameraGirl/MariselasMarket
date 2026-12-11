"""Read-only Cloudflare zone/tunnel status; never prints tokens."""

from __future__ import annotations

import json
from stage_market_cloudflare import Cloudflare, CONFIG, DOMAIN


def main() -> None:
    client = Cloudflare((CONFIG / "mariselas-cloudflare-api-token").read_text().strip())
    zones = client.call(f"/zones?name={DOMAIN}")
    if len(zones) != 1:
        raise RuntimeError("Expected one Marisela's Market zone")
    zone = zones[0]
    tunnel_id = (CONFIG / "mariselas-tunnel-id").read_text().strip()
    account_id = zone["account"]["id"]
    tunnel = client.call(f"/accounts/{account_id}/cfd_tunnel/{tunnel_id}")
    records = client.call(f"/zones/{zone['id']}/dns_records?name={DOMAIN}")
    apex = [record for record in records if record.get("type") == "CNAME" and record.get("name") == DOMAIN]
    print(json.dumps({"zone_status": zone.get("status"), "plan": zone.get("plan", {}).get("name"),
                      "nameservers": zone.get("name_servers"), "tunnel_status": tunnel.get("status"),
                      "apex_target_valid": len(apex) == 1 and apex[0].get("content", "").rstrip(".") ==
                      f"{tunnel_id}.cfargotunnel.com", "apex_proxied": len(apex) == 1 and apex[0].get("proxied")}))


if __name__ == "__main__":
    main()
