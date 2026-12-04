from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import struct
import sys
import zlib


def chunk(kind, data):
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))


IMAGE = b"\x89PNG\r\n\x1a\n" + b"".join([
    chunk(b"IHDR", struct.pack(">IIBBBBB", 300, 180, 8, 2, 0, 0, 0)),
    chunk(b"IDAT", zlib.compress((b"\0" + bytes([67, 130, 169]) * 300) * 180)),
    chunk(b"IEND", b""),
])


class Fixture(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/":
            kind = "text/html"
            data = b'<!doctype html><title>Shomer fixture</title><img id="fixture" src="/fixture.png" width="300" height="180">'
        elif self.path == "/fixture.png":
            kind, data = "image/png", IMAGE
        else:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), Fixture).serve_forever()
