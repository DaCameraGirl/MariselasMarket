"""Server-side Rakuten Advertising API client; no app feed is enabled by this module.

Load credentials from a private file on CheetahCloud. Publisher SID identifies the
OAuth scope. Advertiser-specific calls require both an active API partnership and
an explicit local allowlist entry. Product Search catalog prices are not localized
grocery quotes and must not be imported into BasketScout as live store prices.
"""

from __future__ import annotations

import base64
import csv
import io
import json
import time
from dataclasses import dataclass, field
from datetime import datetime
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, urlopen
from xml.etree import ElementTree


BASE = "https://api.linksynergy.com"
SAMS_CLUB_MID = 38733


def _date(value: str) -> str:
    try:
        datetime.strptime(value, "%Y%m%d")
    except ValueError as exc:
        raise ValueError("Use YYYYMMDD dates") from exc
    return value


def _child_text(element: ElementTree.Element, name: str) -> str:
    for child in element:
        if child.tag.rsplit("}", 1)[-1] == name:
            return (child.text or "").strip()
    return ""


@dataclass
class RakutenClient:
    client_id: str = field(repr=False)
    client_secret: str = field(repr=False)
    publisher_sid: str = field(repr=False)
    web_security_token: str = field(default="", repr=False)
    approved_mids: frozenset[int] = field(default_factory=frozenset)
    opener: object = field(default=urlopen, repr=False)
    _token: str = field(default="", init=False, repr=False)
    _expires_at: float = field(default=0.0, init=False, repr=False)

    def __post_init__(self) -> None:
        if not all((self.client_id, self.client_secret, self.publisher_sid)) or not self.publisher_sid.isdigit():
            raise ValueError("Rakuten Client ID, Client Secret and numeric Publisher SID are required")
        self.approved_mids = frozenset(int(mid) for mid in self.approved_mids)

    def _send(self, path: str, *, method: str = "GET", data: bytes | None = None,
              headers: dict[str, str] | None = None) -> bytes:
        if not path.startswith("/") or path.startswith("//"):
            raise ValueError("Invalid Rakuten API path")
        request = Request(BASE + path, data=data, headers=headers or {}, method=method)
        try:
            with self.opener(request, timeout=20) as response:
                return response.read()
        except HTTPError as exc:
            raise RuntimeError(f"Rakuten returned HTTP {exc.code}; check access and partnership") from None
        except URLError:
            raise RuntimeError("Rakuten request failed") from None

    def token(self) -> str:
        if self._token and time.monotonic() < self._expires_at:
            return self._token
        encoded = base64.b64encode(f"{self.client_id}:{self.client_secret}".encode()).decode("ascii")
        body = urlencode({"scope": self.publisher_sid}).encode()
        result = json.loads(self._send("/token", method="POST", data=body,
            headers={"Authorization": "Bearer " + encoded,
                     "Content-Type": "application/x-www-form-urlencoded"}))
        token = result.get("access_token")
        if not isinstance(token, str) or not token:
            raise RuntimeError("Rakuten did not return an access token")
        self._token = token
        self._expires_at = time.monotonic() + max(0, int(result.get("expires_in", 3600)) - 60)
        return token

    def _authorized(self, path: str, *, method: str = "GET", data: bytes | None = None,
                    accept: str = "application/json") -> bytes:
        headers = {"Authorization": "Bearer " + self.token(), "Accept": accept}
        if data is not None:
            headers["Content-Type"] = "application/json"
        return self._send(path, method=method, data=data, headers=headers)

    def advertisers(self, *, page: int = 1, limit: int = 50) -> dict:
        if not 1 <= page <= 1000 or not 1 <= limit <= 200:
            raise ValueError("Invalid page or limit")
        return json.loads(self._authorized("/v2/advertisers?" + urlencode({"page": page, "limit": limit})))

    def partnership(self, mid: int) -> dict:
        mid = int(mid)
        if mid < 1:
            raise ValueError("Invalid advertiser MID")
        result = json.loads(self._authorized(f"/v1/partnerships/{mid}"))
        partnership = result.get("partnerships", {})
        return partnership if isinstance(partnership, dict) else {}

    def partnerships(self, *, page: int = 1, limit: int = 50) -> dict:
        if not 1 <= page <= 1000 or not 1 <= limit <= 200:
            raise ValueError("Invalid page or limit")
        return json.loads(self._authorized("/v1/partnerships?" + urlencode({"page": page, "limit": limit})))

    def require_approved(self, mid: int) -> dict:
        mid = int(mid)
        if mid not in self.approved_mids:
            raise PermissionError("Advertiser is not enabled locally")
        partnership = self.partnership(mid)
        advertiser = partnership.get("advertiser") or {}
        if (partnership.get("status") != "active" or
                str(advertiser.get("status", "")).lower() != "active" or
                int(advertiser.get("id", 0)) != mid):
            raise PermissionError("Advertiser partnership is not active")
        return partnership

    def product_search(self, mid: int, keyword: str, *, maximum: int = 20) -> list[dict]:
        if not keyword.strip() or not 1 <= maximum <= 100:
            raise ValueError("Keyword and maximum 1-100 are required")
        self.require_approved(mid)
        path = "/productsearch/1.0?" + urlencode({"mid": int(mid), "keyword": keyword.strip(), "max": maximum})
        root = ElementTree.fromstring(self._authorized(path, accept="application/xml"))
        products = []
        for item in root.iter():
            if item.tag.rsplit("}", 1)[-1] != "item":
                continue
            products.append({name: _child_text(item, name) for name in
                             ("mid", "merchantname", "sku", "productname", "upccode", "price", "saleprice", "linkurl")})
        return products

    def deep_link(self, mid: int, product_url: str, *, name: str = "") -> str:
        parsed = urlsplit(product_url)
        if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
            raise ValueError("An HTTPS advertiser product URL is required")
        self.require_approved(mid)
        body = json.dumps({"url": product_url, "advertiser_id": int(mid), "name": name[:100]}).encode()
        result = json.loads(self._authorized("/v1/links/deep_links", method="POST", data=body))
        link = result.get("advertiser", {}).get("deep_link", {}).get("deep_link_url", "")
        if not isinstance(link, str) or urlsplit(link).scheme != "https":
            raise RuntimeError("Rakuten did not return an HTTPS deep link")
        return link

    def payment_summary(self, begin: str, end: str) -> list[dict]:
        if not self.web_security_token:
            raise ValueError("Rakuten Web Services Security Token is required for payment reports")
        begin, end = _date(begin), _date(end)
        if begin > end:
            raise ValueError("Begin date is after end date")
        path = "/advancedreports/1.0?" + urlencode({"reportid": 1, "bdate": begin, "edate": end,
                                                    "token": self.web_security_token})
        response = self._authorized(path, accept="text/csv")
        return list(csv.DictReader(io.StringIO(response.decode("utf-8-sig"))))
