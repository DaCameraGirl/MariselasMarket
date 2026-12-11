"""One-use local form for Walgreens Affiliate ID and issued X.509 certificate."""

from __future__ import annotations

import json
import os
import secrets
import ssl
import subprocess
from html import escape
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs

from credential_entry import ssh


CONFIG = "/home/cheetahcloud/config/walgreens-cart-registration.json"
CERT = "/home/cheetahcloud/config/walgreens-cart-certificate.pem"


def store(affiliate_id: str, certificate: str, client_key: str) -> None:
    suffix = "." + secrets.token_hex(8) + ".tmp"
    cert_tmp = CERT + suffix
    config_tmp = CONFIG + suffix
    ssh(["tee", cert_tmp], data=certificate.encode("ascii"))
    ssh(["chmod", "600", cert_tmp])
    ssh(["openssl", "x509", "-in", cert_tmp, "-noout"])
    payload = json.dumps({"affiliate_id": affiliate_id, "client_key": client_key},
        separators=(",", ":")).encode("ascii")
    ssh(["tee", config_tmp], data=payload)
    ssh(["chmod", "600", config_tmp])
    ssh(["mv", cert_tmp, CERT])
    ssh(["mv", config_tmp, CONFIG])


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
            '<title>Walgreens cart registration</title><style>body{font:16px system-ui;'
            'max-width:40rem;margin:3rem auto;padding:1rem;color:#132c25}'
            'input,textarea{display:block;width:100%;box-sizing:border-box;padding:.7rem;margin:1rem 0}'
            'textarea{height:12rem}button{padding:.8rem 1.2rem;background:#153e32;'
            'color:white;border:0}</style><h1>Walgreens cart registration</h1>'
            '<p>Enter the Affiliate ID and the X.509 certificate <strong>issued by Walgreens</strong>. '
            'The client key is optional until Walgreens confirms whether it is separate from your API key. '
            'This form sends values over SSH to private CheetahCloud storage.</p>'
            '<form method="post" action="/save">'
            f'<input type="hidden" name="nonce" value="{Handler.nonce}">'
            '<label>Affiliate ID<input name="affiliate_id" required autocomplete="off" '
            'spellcheck="false"></label><label>Client key, if separately issued'
            '<input type="password" name="client_key" autocomplete="off" spellcheck="false"></label>'
            '<label>Walgreens X.509 certificate in PEM format'
            '<textarea name="certificate" required spellcheck="false" '
            'placeholder="-----BEGIN CERTIFICATE-----"></textarea></label>'
            '<button>Save securely</button></form></html>')

    def do_POST(self) -> None:
        if self.path != "/save" or Handler.used:
            return self.respond(404, "Unavailable")
        if self.headers.get("Host") not in (f"127.0.0.1:{self.server.server_port}",
                f"localhost:{self.server.server_port}"):
            return self.respond(403, "Wrong local address")
        length = int(self.headers.get("Content-Length", "0"))
        if not 1 <= length <= 32_768 or self.headers.get("Content-Type", "").split(";")[0] != "application/x-www-form-urlencoded":
            return self.respond(400, "Invalid form")
        try:
            parsed = parse_qs(self.rfile.read(length).decode("ascii"), strict_parsing=True,
                keep_blank_values=True)
            if set(parsed) != {"nonce", "affiliate_id", "client_key", "certificate"} or any(len(v) != 1 for v in parsed.values()):
                raise ValueError("Invalid form")
            if not secrets.compare_digest(parsed["nonce"][0], Handler.nonce):
                raise ValueError("Invalid form")
            affiliate_id = parsed["affiliate_id"][0].strip()
            client_key = parsed["client_key"][0].strip()
            certificate = parsed["certificate"][0].strip() + "\n"
            if not 1 <= len(affiliate_id) <= 256 or any(ord(c) < 33 or ord(c) > 126 for c in affiliate_id):
                raise ValueError("Enter a single-line Affiliate ID")
            if len(client_key) > 1024 or any(ord(c) < 33 or ord(c) > 126 for c in client_key):
                raise ValueError("Use a single-line client key")
            if certificate.count("-----BEGIN CERTIFICATE-----") != 1 or certificate.count("-----END CERTIFICATE-----") != 1:
                raise ValueError("Paste one X.509 PEM certificate")
            ssl.PEM_cert_to_DER_cert(certificate)
            store(affiliate_id, certificate, client_key)
        except (ValueError, UnicodeError, RuntimeError, ssl.SSLError, subprocess.TimeoutExpired) as exc:
            return self.respond(400, f"<p>{escape(str(exc))}</p><p>Return to the form and try again.</p>")
        Handler.used = True
        self.respond(200, "<h1>Saved on CheetahCloud</h1><p>You can close this tab.</p>")


if __name__ == "__main__":
    with HTTPServer(("127.0.0.1", int(os.environ.get("MARKET_CREDENTIAL_PORT", "0"))), Handler) as server:
        print(f"http://127.0.0.1:{server.server_port}/", flush=True)
        server.serve_forever()
