"""Probe the live postback route without creating a transaction record or showing its URL."""
from __future__ import annotations

import json
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


def main() -> None:
    secret = Path("/home/cheetahcloud/config/mariselas-rakuten-postback-secret").read_text().strip()
    if len(secret) != 64:
        raise ValueError("Postback secret is unavailable")
    url = ("https://mariselasmarket.com/api/rakuten/postback/" + secret
           + "?sid=0&is_event=Y&etransaction_id=health-probe")
    samples = []
    for _ in range(3):
        start = time.perf_counter()
        try:
            with urlopen(Request(url, headers={"User-Agent": "RakutenAdvertisingPostback/1.0"}), timeout=5) as response:
                status = response.status
        except HTTPError as exc:
            status = exc.code
        except URLError:
            status = 0
        samples.append({"http": status, "elapsed_ms": round((time.perf_counter() - start) * 1000)})
    print(json.dumps(samples))
    if any(sample["http"] != 204 for sample in samples):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
