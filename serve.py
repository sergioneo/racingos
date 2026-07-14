#!/usr/bin/env python3
"""Simple HTTP server for the F1 Simulator"""

import http.server
import socketserver
import os

PORT = 3000


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        super().end_headers()


os.chdir(os.path.dirname(os.path.abspath(__file__)))

with socketserver.TCPServer(("", PORT), Handler) as httpd:
    print(f"F1 Simulator running at http://localhost:{PORT}")
    print("Press Ctrl+C to stop")
    httpd.serve_forever()
