"""Stage the free Marisela's Market Cloudflare zone and dedicated tunnel.

Run as the CheetahCloud service account. This does not change registrar nameservers
or any other Cloudflare zone/tunnel. The API token and tunnel token stay outside Git.
"""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen


API = "https://api.cloudflare.com/client/v4"
DOMAIN = "mariselasmarket.com"
TUNNEL_NAME = "mariselas-market-cheetahcloud"
CONFIG = Path("/home/cheetahcloud/config")


class Cloudflare:
    def __init__(self, token: str):
        self.token = token

    def call(self, path: str, *, method: str = "GET", body: dict | None = None):
        if not path.startswith("/") or path.startswith("//"):
            raise ValueError("Invalid Cloudflare API path")
        data = json.dumps(body).encode() if body is not None else None
        request = Request(API + path, data=data, method=method,
                          headers={"Authorization": "Bearer " + self.token,
                                   "Content-Type": "application/json"})
        try:
            with urlopen(request, timeout=25) as response:
                result = json.load(response)
        except HTTPError as exc:
            raise RuntimeError(f"Cloudflare returned HTTP {exc.code} for {method} {path.split('?')[0]}") from None
        except URLError:
            raise RuntimeError("Cloudflare API network request failed") from None
        if not result.get("success"):
            codes = [str(err.get("code", "unknown")) for err in result.get("errors", [])]
            raise RuntimeError(f"Cloudflare rejected {method} {path.split('?')[0]} (codes: {','.join(codes)})")
        return result["result"]


def save_secret(path: Path, content: str) -> None:
    if path.exists():
        raise RuntimeError(f"Existing secret file needs review: {path.name}")
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        with os.fdopen(descriptor, "w", encoding="ascii") as stream:
            stream.write(content)
    except BaseException:
        path.unlink(missing_ok=True)
        raise


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("account_id", help="Cloudflare account ID, not an API credential")
    args = parser.parse_args()
    if len(args.account_id) != 32 or any(char not in "0123456789abcdef" for char in args.account_id):
        parser.error("Account ID must be 32 lowercase hexadecimal characters")
    cloudflare = Cloudflare((CONFIG / "mariselas-cloudflare-api-token").read_text(encoding="ascii").strip())
    account = args.account_id

    zones = cloudflare.call("/zones?" + urlencode({"name": DOMAIN}))
    if len(zones) > 1:
        raise RuntimeError("Multiple matching zones need review")
    if zones:
        zone = zones[0]
        if zone.get("account", {}).get("id") != account:
            raise RuntimeError("Domain exists in another account")
    else:
        zone = cloudflare.call("/zones", method="POST", body={"name": DOMAIN,
            "account": {"id": account}, "jump_start": False, "type": "full"})
    plan = zone.get("plan") or {}
    if plan.get("legacy_id") != "free" and str(plan.get("name", "")).lower() != "free":
        raise RuntimeError("Zone is not on the free plan")
    zone_id = zone["id"]
    print(json.dumps({"zone": DOMAIN, "zone_id": zone_id, "status": zone.get("status"),
                      "plan": plan.get("name"), "nameservers": zone.get("name_servers", [])}))

    id_path = CONFIG / "mariselas-tunnel-id"
    if id_path.exists():
        tunnel_id = id_path.read_text(encoding="ascii").strip()
        tunnel = cloudflare.call(f"/accounts/{account}/cfd_tunnel/{tunnel_id}")
        if tunnel.get("name") != TUNNEL_NAME:
            raise RuntimeError("Saved tunnel ID is not the dedicated Market tunnel")
    else:
        existing = cloudflare.call(f"/accounts/{account}/cfd_tunnel?" +
                                   urlencode({"name": TUNNEL_NAME, "is_deleted": "false"}))
        if existing:
            raise RuntimeError("A similarly named tunnel exists; inspect before reuse")
        tunnel = cloudflare.call(f"/accounts/{account}/cfd_tunnel", method="POST",
                                 body={"name": TUNNEL_NAME, "config_src": "cloudflare"})
        tunnel_id = tunnel["id"]
        save_secret(id_path, tunnel_id)
    cloudflare.call(f"/accounts/{account}/cfd_tunnel/{tunnel_id}/configurations", method="PUT",
                    body={"config": {"ingress": [
                        {"hostname": DOMAIN, "service": "http://127.0.0.1:18101"},
                        {"service": "http_status:404"}]}})

    records = cloudflare.call(f"/zones/{zone_id}/dns_records?" +
                              urlencode({"name": DOMAIN, "per_page": 100}))
    target = f"{tunnel_id}.cfargotunnel.com"
    apex = [record for record in records if record.get("name") == DOMAIN and
            record.get("type") not in ("NS", "SOA")]
    if apex:
        if len(apex) != 1 or apex[0].get("type") != "CNAME" or apex[0].get("content", "").rstrip(".") != target:
            raise RuntimeError("Unexpected apex DNS records; inspect before changing them")
    else:
        cloudflare.call(f"/zones/{zone_id}/dns_records", method="POST", body={
            "type": "CNAME", "name": DOMAIN, "content": target, "proxied": True})

    token_path = CONFIG / "cloudflared.token"
    if not token_path.exists():
        tunnel_token = cloudflare.call(f"/accounts/{account}/cfd_tunnel/{tunnel_id}/token")
        save_secret(token_path, tunnel_token)
    print(json.dumps({"tunnel_id": tunnel_id, "tunnel_name": TUNNEL_NAME,
                      "hostname": DOMAIN, "origin": "http://127.0.0.1:18101",
                      "tunnel_token_stored": token_path.exists()}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
