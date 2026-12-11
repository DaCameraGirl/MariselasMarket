"""One-use, loopback-only credential form for CheetahCloud retailer onboarding.

Run locally. The form sends its payload over SSH directly to the CheetahCloud
service account; credential values are never written to this workstation.
"""

from __future__ import annotations

import hmac
import json
import secrets
import subprocess
from html import escape
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import urlsplit


SSH_KEY = Path.home() / ".ssh" / "cheetahlab_imac"
SSH_HOST = "angelanelson@192.168.12.179"
DESTINATION = "/home/cheetahcloud/config/mariselas-retailer-credentials.json"
FIELDS = ("walmart_consumer_id", "walmart_key_version", "kroger_client_id", "kroger_client_secret")


def validate(payload: dict) -> dict:
    if not isinstance(payload, dict) or set(payload) != set(FIELDS) | {"nonce"}:
        raise ValueError("Complete the four credential fields.")
    values = {name: payload[name] for name in FIELDS}
    if any(not isinstance(value, str) or not value or len(value) > 512 or any(ord(c) < 33 or ord(c) > 126 for c in value)
           for value in values.values()):
        raise ValueError("Credentials must be nonempty, single-line ASCII values.")
    if not values["walmart_key_version"].isdigit() or len(values["walmart_key_version"]) > 8:
        raise ValueError("The Walmart key version must be numeric.")
    return values


def ssh(args: list[str], *, data: bytes | None = None) -> None:
    result = subprocess.run(
        ["ssh", "-i", str(SSH_KEY), "-o", "BatchMode=yes", "-o", "IdentitiesOnly=yes",
         SSH_HOST, "~/.local/bin/limactl shell cheetah sudo -u cheetahcloud -H " + " ".join(args)],
        input=data, capture_output=True, timeout=20, check=False,
    )
    if result.returncode:
        raise RuntimeError("CheetahCloud refused the credential transfer; values were not saved locally.")


def store(values: dict) -> None:
    temporary = DESTINATION + "." + secrets.token_hex(8) + ".tmp"
    content = json.dumps(values, separators=(",", ":")).encode("ascii")
    ssh(["tee", temporary], data=content)  # stdout is captured and discarded
    ssh(["chmod", "600", temporary])
    ssh(["mv", temporary, DESTINATION])


class Handler(BaseHTTPRequestHandler):
    nonce = secrets.token_urlsafe(32)
    used = False

    def log_message(self, *_args) -> None:
        pass

    def respond(self, status: int, body: str, content_type: str = "text/html; charset=utf-8") -> None:
        data = body.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'self'")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self) -> None:
        if self.path != "/" or Handler.used:
            return self.respond(404, "Unavailable", "text/plain")
        fields = "".join(
            f'<label>{escape(name.replace("_", " ").title())}<input name="{name}" '
            + ('type="password"' if name == "kroger_client_secret" else 'type="text"')
            + ' required autocomplete="off" spellcheck="false"></label>' for name in FIELDS
        )
        self.respond(200, '<!doctype html><html lang="en"><meta charset="utf-8"><title>Retailer credentials</title>'
            '<style>body{font:16px system-ui;max-width:36rem;margin:3rem auto;padding:1rem;color:#132c25}'
            'label{display:block;margin:1rem 0}input{display:block;width:100%;padding:.65rem;box-sizing:border-box}'
            'button{padding:.8rem 1.2rem;background:#153e32;color:white;border:0;border-radius:.3rem}</style>'
            '<h1>Marisela’s Market credentials</h1><p>This page is available only on this computer. '
            'Submission sends the four values through SSH to the private CheetahCloud service account. '
            'It does not enable a paid service or publish live prices.</p><form method="post" action="/save">'
            f'<input type="hidden" name="nonce" value="{Handler.nonce}">{fields}<button>Save securely</button></form></html>')

    def do_POST(self) -> None:
        if self.path != "/save" or Handler.used:
            return self.respond(404, "Unavailable", "text/plain")
        origin = self.headers.get("Origin")
        parsed_origin = urlsplit(origin) if origin else None
        if parsed_origin and (parsed_origin.scheme != "http" or parsed_origin.hostname not in ("127.0.0.1", "localhost")
                or parsed_origin.port != self.server.server_address[1]):
            return self.respond(403, "Wrong origin", "text/plain")
        length = int(self.headers.get("Content-Length", "0"))
        if length < 1 or length > 4096 or self.headers.get("Content-Type", "").split(";")[0] != "application/x-www-form-urlencoded":
            return self.respond(400, "Invalid form", "text/plain")
        from urllib.parse import parse_qs
        parsed = parse_qs(self.rfile.read(length).decode("ascii"), strict_parsing=True)
        payload = {key: value[0] for key, value in parsed.items() if len(value) == 1}
        if not hmac.compare_digest(payload.get("nonce", ""), Handler.nonce):
            return self.respond(403, "Invalid form", "text/plain")
        try:
            values = validate(payload)
            store(values)
        except (ValueError, RuntimeError, subprocess.TimeoutExpired) as exc:
            return self.respond(400, f"<p>{escape(str(exc))}</p><p>Return to the form and try again.</p>")
        Handler.used = True
        self.respond(200, "<h1>Saved on CheetahCloud</h1><p>You can close this tab. No credential values are shown.</p>")


if __name__ == "__main__":
    import os
    with HTTPServer(("127.0.0.1", int(os.environ.get("MARKET_CREDENTIAL_PORT", "0"))), Handler) as server:
        print(f"http://127.0.0.1:{server.server_port}/", flush=True)
        server.serve_forever()
