"""One-use local form for Walmart I/O production Consumer ID and key version."""

from __future__ import annotations

import hmac
import json
import os
import secrets
import subprocess
from html import escape
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs

from credential_entry import ssh


DESTINATION = "/home/cheetahcloud/config/walmart-io-production-credentials.json"


def store(consumer_id: str, key_version: str) -> None:
    temporary = DESTINATION + "." + secrets.token_hex(8) + ".tmp"
    payload = json.dumps({"walmart_consumer_id": consumer_id,
        "walmart_key_version": key_version}, separators=(",", ":")).encode("ascii")
    ssh(["tee", temporary], data=payload)
    ssh(["chmod", "600", temporary])
    ssh(["mv", temporary, DESTINATION])


class Handler(BaseHTTPRequestHandler):
    nonce = secrets.token_urlsafe(32)
    used = False

    def log_message(self, *_args) -> None:
        pass

    def respond(self, status: int, body: str) -> None:
        data = body.encode()
        self.send_response(status)
        for name, value in (
            ("Content-Type", "text/html; charset=utf-8"), ("Content-Length", str(len(data))),
            ("Cache-Control", "no-store"), ("Referrer-Policy", "no-referrer"),
            ("X-Frame-Options", "DENY"),
            ("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'"),
        ):
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self) -> None:
        if self.path != "/" or Handler.used:
            return self.respond(404, "Unavailable")
        self.respond(200, '<!doctype html><html lang="en"><meta charset="utf-8">'
            '<title>Walmart production credentials</title><style>body{font:16px system-ui;'
            'max-width:36rem;margin:3rem auto;padding:1rem;color:#132c25}'
            'input{display:block;width:100%;box-sizing:border-box;padding:.7rem;margin:1rem 0}'
            'button{padding:.8rem 1.2rem;background:#153e32;color:white;border:0}</style>'
            '<h1>Walmart production credentials</h1><p>Register the production public key '
            'in Walmart I/O first. Enter the <strong>Production</strong> Consumer ID and its '
            'key version from that registration. This form sends them over SSH to CheetahCloud.</p>'
            '<form method="post" action="/save">'
            f'<input type="hidden" name="nonce" value="{Handler.nonce}">'
            '<label>Production Consumer ID<input name="consumer_id" required autocomplete="off" '
            'spellcheck="false"></label><label>Production key version'
            '<select name="key_version" required style="display:block;padding:.7rem;margin:1rem 0">'
            + ''.join(f'<option value="{number}">{number}</option>' for number in range(1, 21))
            + '</select></label>'
            '<button>Save securely</button></form></html>')

    def do_POST(self) -> None:
        if self.path != "/save" or Handler.used:
            return self.respond(404, "Unavailable")
        if self.headers.get("Host") not in (f"127.0.0.1:{self.server.server_port}",
                f"localhost:{self.server.server_port}"):
            return self.respond(403, "Wrong local address")
        length = int(self.headers.get("Content-Length", "0"))
        if not 1 <= length <= 2048 or self.headers.get("Content-Type", "").split(";")[0] != "application/x-www-form-urlencoded":
            return self.respond(400, "Invalid form")
        try:
            parsed = parse_qs(self.rfile.read(length).decode("ascii"), strict_parsing=True)
            if set(parsed) != {"nonce", "consumer_id", "key_version"} or any(len(v) != 1 for v in parsed.values()):
                raise ValueError("Invalid form")
            if not hmac.compare_digest(parsed["nonce"][0], Handler.nonce):
                raise ValueError("Invalid form")
            consumer_id, version = parsed["consumer_id"][0].strip(), parsed["key_version"][0].strip()
            if not 1 <= len(consumer_id) <= 256 or any(ord(c) < 33 or ord(c) > 126 for c in consumer_id):
                raise ValueError("Use the single-line Production Consumer ID")
            if not version.isascii() or not version.isdigit() or not 1 <= len(version) <= 128:
                raise ValueError("Enter only the digits shown for the Production key version")
            store(consumer_id, version)
        except (ValueError, UnicodeError, RuntimeError, subprocess.TimeoutExpired) as exc:
            return self.respond(400, f"<p>{escape(str(exc))}</p><p>Return to the form and try again.</p>")
        Handler.used = True
        self.respond(200, "<h1>Saved on CheetahCloud</h1><p>You can close this tab.</p>")


if __name__ == "__main__":
    with HTTPServer(("127.0.0.1", int(os.environ.get("MARKET_CREDENTIAL_PORT", "0"))), Handler) as server:
        print(f"http://127.0.0.1:{server.server_port}/", flush=True)
        server.serve_forever()
