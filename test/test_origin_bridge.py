import socket
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.request import urlopen

from ops.market_origin_bridge import serve


class Origin(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Length", "2")
        self.end_headers()
        self.wfile.write(b"ok")

    def log_message(self, *args):
        pass


def test_origin_bridge_forwards_http_to_current_port():
    upstream = ThreadingHTTPServer(("127.0.0.1", 0), Origin)
    threading.Thread(target=upstream.serve_forever, daemon=True).start()
    with socket.socket() as temporary:
        temporary.bind(("127.0.0.1", 0))
        port = temporary.getsockname()[1]
    threading.Thread(target=serve, args=(port, lambda: upstream.server_port), daemon=True).start()
    try:
        for attempt in range(20):
            try:
                with urlopen(f"http://127.0.0.1:{port}/", timeout=2) as response:
                    assert response.status == 200
                    assert response.read() == b"ok"
                    break
            except OSError:
                if attempt == 19:
                    raise
                threading.Event().wait(0.05)
    finally:
        upstream.shutdown()
