"""Serve the repo for Playwright; allow bursts of parallel script downloads."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer


class TestServer(ThreadingHTTPServer):
    request_queue_size = 128


with TestServer(("127.0.0.1", 4173), SimpleHTTPRequestHandler) as server:
    server.serve_forever()
