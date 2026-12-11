"""Create a private postback bearer path and pass it to the Market app environment."""
from __future__ import annotations

import os
import secrets
from pathlib import Path

from cheetahcloud.rpc import Client


PATH = Path("/home/cheetahcloud/config/mariselas-rakuten-postback-secret")


def main() -> None:
    if not PATH.exists():
        descriptor = os.open(PATH, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(descriptor, "w") as target:
            target.write(secrets.token_hex(32))
    secret = PATH.read_text().strip()
    if len(secret) != 64 or any(ch not in "0123456789abcdef" for ch in secret):
        raise ValueError("Invalid private postback secret")
    os.chmod(PATH, 0o600)
    Client("/home/cheetahcloud/run/agent/agent.sock").call(
        "env.set", actor="market-postback-setup", app_id=5,
        key="MARKET_RAKUTEN_POSTBACK_SECRET", value=secret, secret=True)
    print("Private postback secret configured for next Market deployment")


if __name__ == "__main__":
    main()
