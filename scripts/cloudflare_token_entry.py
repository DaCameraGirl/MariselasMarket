"""One-use loopback form for a temporary Cloudflare deployment token."""

from __future__ import annotations

import hmac
import os
import secrets
import subprocess
from html import escape
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs

from credential_entry import ssh


DESTINATION = "/home/cheetahcloud/config/mariselas-cloudflare-api-token"


def store(token: str) -> None:
    temporary = DESTINATION + "." + secrets.token_hex(8) + ".tmp"
    ssh(["tee", temporary], data=token.encode("ascii"))
    ssh(["chmod", "600", temporary])
    ssh(["mv", temporary, DESTINATION])


class Handler(BaseHTTPRequestHandler):
    nonce = secrets.token_urlsafe(32)
    used = False

    def log_message(self, *_args) -> None:
        pass

    def respond(self, status: int, body: str) -> None:
        data = body.encode("utf-8")
        self.send_response(status)
        for key, value in (
            ("Content-Type", "text/html; charset=utf-8"), ("Content-Length", str(len(data))),
            ("Cache-Control", "no-store"), ("Referrer-Policy", "no-referrer"),
            ("X-Frame-Options", "DENY"),
            ("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'"),
        ):
            self.send_header(key, value)
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self) -> None:
        if self.path != "/" or Handler.used:
            return self.respond(404, "Unavailable")
        self.respond(200, '<!doctype html><html lang="en"><meta charset="utf-8">'
            '<title>Cloudflare deployment token</title><style>body{font:16px system-ui;max-width:36rem;'
            'margin:3rem auto;padding:1rem;color:#132c25}input{display:block;width:100%;'
            'padding:.7rem;box-sizing:border-box;margin:1rem 0}button{padding:.8rem 1.2rem;'
            'background:#153e32;color:white;border:0;border-radius:.3rem}</style>'
            '<h1>Temporary Cloudflare token</h1><p>Create a custom API token with '
            '<strong>Zone → Zone → Edit</strong>, <strong>Zone → DNS → Edit</strong>, and '
            '<strong>Account → Cloudflare Tunnel → Edit</strong>. Scope it to your account; '
            'the zone permissions must include all zones because mariselasmarket.com does not exist '
            'in Cloudflare yet. This form sends the token over SSH to CheetahCloud, outside GitHub. '
            'It will be removed from CheetahCloud after deployment. Revoke the temporary token '
            'on Cloudflare’s API Tokens page once verification is complete. No billing permission is needed.</p>'
            '<form method="post" action="/save">'
            f'<input type="hidden" name="nonce" value="{Handler.nonce}">'
            '<label>Cloudflare API token<input name="token" type="password" required '
            'autocomplete="off" spellcheck="false"></label><button>Save securely</button></form></html>')

    def do_POST(self) -> None:
        if self.path != "/save" or Handler.used:
            return self.respond(404, "Unavailable")
        length = int(self.headers.get("Content-Length", "0"))
        if not 1 <= length <= 4096 or self.headers.get("Content-Type", "").split(";")[0] != "application/x-www-form-urlencoded":
            return self.respond(400, "Invalid form")
        try:
            parsed = parse_qs(self.rfile.read(length).decode("ascii"), strict_parsing=True)
            if set(parsed) != {"nonce", "token"} or any(len(v) != 1 for v in parsed.values()):
                raise ValueError("Invalid form")
            if not hmac.compare_digest(parsed["nonce"][0], Handler.nonce):
                raise ValueError("Invalid form")
            token = parsed["token"][0].strip()
            if not 10 <= len(token) <= 1024 or any(ord(ch) < 33 or ord(ch) > 126 for ch in token):
                raise ValueError("Enter the single-line API token")
            store(token)
        except (ValueError, UnicodeError, RuntimeError, subprocess.TimeoutExpired) as exc:
            return self.respond(400, f"<p>{escape(str(exc))}</p><p>Return to the form and try again.</p>")
        Handler.used = True
        self.respond(200, "<h1>Saved on CheetahCloud</h1><p>You can close this tab. No token is shown.</p>")


if __name__ == "__main__":
    with HTTPServer(("127.0.0.1", int(os.environ.get("MARKET_CREDENTIAL_PORT", "0"))), Handler) as server:
        print(f"http://127.0.0.1:{server.server_port}/", flush=True)
        server.serve_forever()
