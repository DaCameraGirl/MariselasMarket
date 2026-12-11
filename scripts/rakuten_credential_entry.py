"""One-use loopback form that saves Rakuten credentials on CheetahCloud."""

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


DESTINATION = "/home/cheetahcloud/config/mariselas-rakuten-credentials.json"
PUBLISHER_SID = os.environ.get("RAKUTEN_PUBLISHER_SID", "")


def store(client_id: str, client_secret: str, security_token: str = "") -> None:
    if not PUBLISHER_SID.isdigit():
        raise ValueError("Set RAKUTEN_PUBLISHER_SID before opening the form")
    temporary = DESTINATION + "." + secrets.token_hex(8) + ".tmp"
    content = json.dumps({"publisher_sid": PUBLISHER_SID, "client_id": client_id,
                          "client_secret": client_secret,
                          "web_security_token": security_token}, separators=(",", ":")).encode("ascii")
    ssh(["tee", temporary], data=content)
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
            '<title>Rakuten credentials</title><style>body{font:16px system-ui;max-width:36rem;'
            'margin:3rem auto;padding:1rem;color:#132c25}label{display:block;margin:1rem 0}'
            'input{display:block;width:100%;padding:.7rem;box-sizing:border-box}'
            'button{padding:.8rem 1.2rem;background:#153e32;color:white;border:0;border-radius:.3rem}</style>'
            '<h1>Rakuten Advertising credentials</h1><p>This one-use page is available only on this '
            'computer. It sends the values over SSH directly to CheetahCloud, outside GitHub. '
            'The Publisher SID is supplied by the operator. Sam’s Club remains disabled until partnership approval.</p>'
            '<form method="post" action="/save">'
            f'<input type="hidden" name="nonce" value="{Handler.nonce}">'
            '<label>Client ID<input name="client_id" required autocomplete="off" spellcheck="false"></label>'
            '<label>Client Secret<input name="client_secret" type="password" required autocomplete="off" spellcheck="false"></label>'
            '<label>Web Services Security Token (optional, needed for payment reports)'
            '<input name="security_token" type="password" autocomplete="off" spellcheck="false"></label>'
            '<button>Save securely</button></form></html>')

    def do_POST(self) -> None:
        if self.path != "/save" or Handler.used:
            return self.respond(404, "Unavailable")
        length = int(self.headers.get("Content-Length", "0"))
        if not 1 <= length <= 4096 or self.headers.get("Content-Type", "").split(";")[0] != "application/x-www-form-urlencoded":
            return self.respond(400, "Invalid form")
        try:
            parsed = parse_qs(self.rfile.read(length).decode("ascii"), keep_blank_values=True, strict_parsing=True)
            if set(parsed) != {"nonce", "client_id", "client_secret", "security_token"} or any(len(v) != 1 for v in parsed.values()):
                raise ValueError("Complete the credential fields.")
            if not hmac.compare_digest(parsed["nonce"][0], Handler.nonce):
                raise ValueError("Invalid form")
            values = [parsed[name][0].strip() for name in ("client_id", "client_secret", "security_token")]
            if any(len(value) > 1024 or any(ord(ch) < 33 or ord(ch) > 126 for ch in value) for value in values):
                raise ValueError("Use single-line credentials without spaces.")
            if not values[0] or not values[1]:
                raise ValueError("Client ID and Client Secret are required.")
            store(*values)
        except (ValueError, UnicodeError, RuntimeError, subprocess.TimeoutExpired) as exc:
            return self.respond(400, f"<p>{escape(str(exc))}</p><p>Return to the form and try again.</p>")
        Handler.used = True
        self.respond(200, "<h1>Saved on CheetahCloud</h1><p>You can close this tab. No credential values are shown.</p>")


if __name__ == "__main__":
    with HTTPServer(("127.0.0.1", int(os.environ.get("MARKET_CREDENTIAL_PORT", "0"))), Handler) as server:
        print(f"http://127.0.0.1:{server.server_port}/", flush=True)
        server.serve_forever()
