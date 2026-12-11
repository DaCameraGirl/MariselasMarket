"""Keep the dedicated Market tunnel on one local port across CheetahCloud deploys.

This is a byte-forwarding bridge, bound only to loopback. Each new connection asks
the CheetahCloud agent for Marisela's Market's current healthy container port.
"""
from __future__ import annotations

import os
import select
import socket
from socketserver import BaseRequestHandler, ThreadingTCPServer


APP_ID = 5
SOCKET = "/home/cheetahcloud/run/agent/agent.sock"


def market_port() -> int:
    from cheetahcloud.rpc import Client

    app = Client(SOCKET).call("apps.get", actor="market-origin-bridge", app_id=APP_ID)
    port = app.get("host_port")
    if app.get("name") != "mariselas-market" or app.get("health") != "healthy" or \
            not isinstance(port, int) or not 1024 <= port <= 65535:
        raise RuntimeError("The Market deployment is not ready")
    return port


def serve(listen_port: int = 18103, resolver=market_port) -> None:
    class Handler(BaseRequestHandler):
        def handle(self) -> None:
            try:
                destination = resolver()
                if destination == listen_port:
                    raise RuntimeError("Origin bridge would loop")
                with socket.create_connection(("127.0.0.1", destination), timeout=5) as upstream:
                    self.request.settimeout(30)
                    upstream.settimeout(30)
                    pair = (self.request, upstream)
                    while True:
                        readable, _, _ = select.select(pair, (), (), 60)
                        if not readable:
                            return
                        for source in readable:
                            chunk = source.recv(65536)
                            if not chunk:
                                return
                            (upstream if source is self.request else self.request).sendall(chunk)
            except (OSError, RuntimeError):
                try:
                    self.request.sendall(b"HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                except OSError:
                    pass

    class Server(ThreadingTCPServer):
        allow_reuse_address = True
        daemon_threads = True
        request_queue_size = 128

    with Server(("127.0.0.1", listen_port), Handler) as server:
        server.serve_forever(poll_interval=0.25)


if __name__ == "__main__":
    serve(int(os.environ.get("MARKET_BRIDGE_PORT", "18103")))
