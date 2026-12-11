"""One-use local form that stores a Walgreens API key on CheetahCloud.

The key travels over SSH on stdin. It is never saved in this checkout or logged.
"""

from __future__ import annotations

import hmac
import os
import secrets
import subprocess
from html import escape
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs

from credential_entry import ssh


DESTINATION = "/home/cheetahcloud/config/walgreens-api-key"


def store(key: str) -> None:
    temporary = DESTINATION + "." + secrets.token_hex(8) + ".tmp"
    ssh(["tee", temporary], data=key.encode("ascii"))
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
            '<title>Walgreens key</title><style>body{font:16px system-ui;max-width:36rem;'
            'margin:3rem auto;padding:1rem;color:#132c25}input{display:block;width:100%;'
            'box-sizing:border-box;padding:.7rem;margin:1rem 0}button{padding:.8rem 1.2rem;'
            'background:#153e32;color:white;border:0}</style><h1>Walgreens API key</h1>'
            '<p>This page is available only on this computer. Save sends the key over SSH '
            'to CheetahCloud private storage. Do not paste it into chat.</p>'
            '<form method="post" action="/save">'
            f'<input type="hidden" name="nonce" value="{Handler.nonce}">'
            '<label>API key<input type="password" name="api_key" required '
            'autocomplete="off" spellcheck="false"></label><button>Save securely</button></form></html>')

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
            if set(parsed) != {"nonce", "api_key"} or any(len(value) != 1 for value in parsed.values()):
                raise ValueError("Invalid form")
            if not hmac.compare_digest(parsed["nonce"][0], Handler.nonce):
                raise ValueError("Invalid form")
            key = parsed["api_key"][0].strip()
            if not 1 <= len(key) <= 1024 or any(ord(c) < 33 or ord(c) > 126 for c in key):
                raise ValueError("Use a single-line printable API key")
            store(key)
        except (ValueError, UnicodeError, RuntimeError, subprocess.TimeoutExpired) as exc:
            return self.respond(400, f"<p>{escape(str(exc))}</p><p>Return to the form and try again.</p>")
        Handler.used = True
        self.respond(200, "<h1>Saved on CheetahCloud</h1><p>You can close this tab.</p>")


if __name__ == "__main__":
    with HTTPServer(("127.0.0.1", int(os.environ.get("MARKET_CREDENTIAL_PORT", "0"))), Handler) as server:
        print(f"http://127.0.0.1:{server.server_port}/", flush=True)
        server.serve_forever()
