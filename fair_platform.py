"""Serve the private, local exhibition dashboard or export its offline snapshot."""

import argparse
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
from threading import Lock

from fair_agent import CHINA_TIME, ROOT, build_report, write_report


WEB = ROOT / "platform"
VENDOR = WEB / "vendor"


def load_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def encode(data):
    return json.dumps(data, ensure_ascii=False).replace("<", "\\u003c").replace(">", "\\u003e")


def make_page(data, server_enabled):
    template = (WEB / "index.html").read_text(encoding="utf-8")
    style = (WEB / "style.css").read_text(encoding="utf-8")
    script = (WEB / "dashboard.js").read_text(encoding="utf-8")
    calendar = (VENDOR / "fullcalendar-6.1.22.js").read_text(encoding="utf-8")
    return (template.replace("/* DASHBOARD_STYLE */", style)
            .replace("/* DASHBOARD_SCRIPT */", script)
            .replace("{}<!-- DASHBOARD_DATA -->", encode({**data, "serverEnabled": server_enabled}))
            .replace("/* FULLCALENDAR */", calendar))


class Dashboard:
    def __init__(self):
        self.catalog = load_json(WEB / "source-library.json")
        self.catalog["lensmor"] = load_json(VENDOR / "lensmor-trade-shows.json")
        self.lock = Lock()
        self.cache = self.collect(online=False)

    def collect(self, online):
        config = load_json(ROOT / "sources.json")
        report = build_report(config, datetime.now(CHINA_TIME).date(), online)
        for fair, definition in zip(report["fairs"], config["fairs"], strict=True):
            fair["region"] = definition["region"]
            for result, rule in zip(fair["facts"], definition["facts"], strict=True):
                result["registration"] = rule.get("registration", False)
        return {"report": report, "catalog": self.catalog, "sourceCount": len(config["sources"])}


class DashboardServer(ThreadingHTTPServer):
    def __init__(self, port, dashboard):
        self.dashboard = dashboard
        super().__init__(("127.0.0.1", port), DashboardHandler)


class DashboardHandler(BaseHTTPRequestHandler):
    def valid_host(self):
        return self.headers.get("Host") == f"127.0.0.1:{self.server.server_port}"

    def send_content(self, status, content_type, content):
        body = content.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", content_type + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; "
                         "script-src 'unsafe-inline'; connect-src 'self' https://raw.githubusercontent.com"
                         "; frame-ancestors 'none'; base-uri 'none'")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if not self.valid_host() or self.path != "/":
            self.send_error(404)
            return
        page = make_page(self.server.dashboard.cache, server_enabled=True)
        self.send_content(200, "text/html", page)

    def do_POST(self):
        if not self.valid_host() or self.path != "/api/refresh":
            self.send_error(404)
            return
        origin = self.headers.get("Origin")
        if origin != f"http://{self.headers['Host']}" or self.headers.get("X-Fair-Platform") != "refresh":
            self.send_error(403)
            return
        dashboard = self.server.dashboard
        if not dashboard.lock.acquire(blocking=False):
            self.send_content(409, "application/json", encode({"error": "已有采集任务正在运行"}))
            return
        try:
            dashboard.cache = dashboard.collect(online=True)
            data = dashboard.cache
        except (OSError, ValueError, KeyError):
            self.send_content(500, "application/json", encode({"error": "无法读取采集配置"}))
            return
        finally:
            dashboard.lock.release()
        self.send_content(200, "application/json", encode(data))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--export", type=Path, help="导出可直接打开的离线 HTML")
    args = parser.parse_args()
    dashboard = Dashboard()
    if args.export:
        write_report(args.export, make_page(dashboard.cache, server_enabled=False))
        print(args.export.resolve())
        return
    with DashboardServer(args.port, dashboard) as server:
        print(f"Local http://127.0.0.1:{server.server_port}/", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
