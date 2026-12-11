"""Register the already tested private Market callback without printing its bearer URL."""
from __future__ import annotations

import json
from pathlib import Path

from rakuten_client import RakutenClient


def main() -> None:
    config = Path("/home/cheetahcloud/config")
    credentials = json.loads((config / "mariselas-rakuten-credentials.json").read_text())
    secret = (config / "mariselas-rakuten-postback-secret").read_text().strip()
    if credentials.get("publisher_sid") != "4790810" or len(secret) != 64:
        raise ValueError("Publisher or callback secret is invalid")
    client = RakutenClient(credentials["client_id"], credentials["client_secret"], credentials["publisher_sid"])
    try:
        existing = client.postback_status()
    except RuntimeError as exc:
        if "HTTP 404" not in str(exc):
            raise
    else:
        if existing.get("data"):
            raise RuntimeError("A publisher postback already exists; review privately before changing it")
    url = "https://mariselasmarket.com/api/rakuten/postback/" + secret
    body = json.dumps({"url": url, "sid": 4790810, "is_active": "Y"}).encode()
    result = json.loads(client._authorized("/v1/postback", method="POST", data=body))
    rows = result.get("data") or []
    if not any(row.get("sid") == 4790810 and row.get("is_active") == "Y" and row.get("url") == url
               for row in rows):
        raise RuntimeError("Rakuten did not confirm the callback settings")
    print(json.dumps({"publisher_sid": 4790810, "postback_active": True}))


if __name__ == "__main__":
    main()
