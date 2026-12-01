"""Collect verifiable exhibitor deadlines and requirements from a source list."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from html.parser import HTMLParser
from io import BytesIO
import json
from pathlib import Path
import re
import shutil
import subprocess
from tempfile import NamedTemporaryFile
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from xml.etree import ElementTree
from zipfile import ZipFile


ROOT = Path(__file__).resolve().parent
CHINA_TIME = timezone(timedelta(hours=8))
MAX_BYTES = 8 * 1024 * 1024
MONTHS = ("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec")


class PageText(HTMLParser):
    HIDDEN = {"script", "style", "noscript", "template", "svg"}
    BLOCKS = {"br", "div", "h1", "h2", "h3", "h4", "li", "p", "section", "td", "th", "tr"}

    def __init__(self):
        super().__init__()
        self.parts = []
        self.hidden = []

    def handle_starttag(self, tag, attrs):
        if tag in self.HIDDEN:
            self.hidden.append(tag)
        if tag in self.BLOCKS and not self.hidden:
            self.parts.append(" ")

    def handle_startendtag(self, tag, attrs):
        if tag in self.BLOCKS and not self.hidden:
            self.parts.append(" ")

    def handle_endtag(self, tag):
        if self.hidden and self.hidden[-1] == tag:
            self.hidden.pop()
        if tag in self.BLOCKS and not self.hidden:
            self.parts.append(" ")

    def handle_data(self, data):
        if not self.hidden:
            self.parts.append(data)


def read_url(url):
    if not url.startswith("https://"):
        raise ValueError("来源链接须为 HTTPS")
    try:
        with urlopen(Request(url), timeout=10) as response:
            if not response.url.startswith("https://"):
                raise ValueError("来源重定向到非 HTTPS 地址")
            payload = response.read(MAX_BYTES + 1)
            encoding = response.headers.get_content_charset()
    except HTTPError:
        raise
    except (URLError, TimeoutError):
        # Windows curl uses the system TLS stack, which some sources require.
        curl = shutil.which("curl.exe")
        if not curl:
            raise
        result = subprocess.run(
            [curl, "--fail", "--silent", "--show-error", "--location",
             "--max-redirs", "4", "--max-time", "12", "--max-filesize", str(MAX_BYTES),
             "--proto", "=https", "--proto-redir", "=https", url],
            capture_output=True, timeout=15,
        )
        if result.returncode:
            raise OSError(result.stderr.decode("utf-8", errors="replace").strip())
        payload, encoding = result.stdout, None
    if len(payload) > MAX_BYTES:
        raise ValueError("来源文件过大")
    return payload, encoding


def normalize(text):
    return re.sub(r"\s+", " ", text).strip()


def source_text(source):
    payload, encoding = read_url(source["url"])
    source_format = source.get("format", "html")
    if source_format == "pdf":
        from pypdf import PdfReader

        pdf = PdfReader(BytesIO(payload))
        return {
            str(page): normalize(pdf.pages[page - 1].extract_text())
            for page in source["pages"]
        }
    if source_format == "docx":
        with ZipFile(BytesIO(payload)) as document:
            if document.getinfo("word/document.xml").file_size > MAX_BYTES:
                raise ValueError("Word 正文过大")
            root = ElementTree.fromstring(document.read("word/document.xml"))
        ns = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
        return {"body": normalize(" ".join(
            "".join(node.text or "" for node in paragraph.iter(ns + "t"))
            for paragraph in root.iter(ns + "p")
        ))}
    page = PageText()
    page.feed(payload.decode(encoding or "utf-8-sig", errors="replace"))
    page.close()
    return {"body": normalize("".join(page.parts))}


def collect_source(source_id, source):
    try:
        return source_id, source_text(source), None
    except Exception as error:
        # A source error must not hide results from the other sites.
        return source_id, {}, normalize(str(error)) or type(error).__name__


def check_edition(source, pages):
    guard = source.get("edition")
    return not guard or any(re.search(guard, content, re.I) for content in pages.values())


def parse_date(groups, suffix=""):
    def part(key):
        return groups.get(key + suffix) or groups.get(key)

    month = part("m")
    month = int(month) if month else MONTHS.index(part("mon")[:3].lower()) + 1
    return date(int(part("y")), month, int(part("d"))).isoformat()


def read_fact(rule, source, pages, error, online):
    snapshot = rule.get("snapshot")
    if rule["kind"] == "说明" and snapshot is True:
        snapshot = rule["value"]
    if not online:
        return snapshot, "已核对快照" if snapshot is not None else "待核实"
    status = "暂未识别"
    if error:
        status = "来源暂不可读"
    elif check_edition(source, pages):
        content = pages.get(str(rule.get("page", "body")), "")
        matches = list(re.finditer(rule["pattern"], content, re.I))
        if matches:
            if rule["kind"] == "说明":
                return rule["value"], "本次抓取"
            try:
                dates = set()
                for match in matches:
                    groups = match.groupdict()
                    start = parse_date(groups)
                    if rule["kind"] == "展期":
                        end = parse_date(groups, "2")
                        if end < start:
                            raise ValueError("展期结束早于开始")
                        dates.add((start, end))
                    else:
                        dates.add(start)
                if len(dates) == 1:
                    return dates.pop(), "本次抓取"
                status = "发现多个日期，待复核"
            except ValueError:
                status = "日期格式待复核"
    else:
        status = "届次或年份待复核"
    if snapshot is not None:
        status += " · 显示快照"
    return snapshot, status


def display_value(kind, value, today):
    if value is None:
        return "待核实"
    if kind == "展期":
        return " 至 ".join(value)
    if kind == "截止":
        end = date.fromisoformat(value)
        if end < today:
            return f"{value}（日期已过）"
        if end == today:
            return f"{value}（今天）"
    return value


def table_text(text):
    text = str(text).replace("\\", "\\\\").replace("|", "\\|")
    return text.replace("\n", " ")


def render_markdown(report):
    mode = "联网采集" if report["online"] else "公开来源核对快照"
    lines = [
        "# 强流明照明展会跟踪",
        "",
        f"报告日期 {report['date']}（北京时间）｜{mode}｜快照核对日期 {report['snapshot_date']}",
        "",
        report["scope"],
        "",
    ]
    if report["online"]:
        lines.extend([
            "标为「显示快照」的项目沿用原核对结果，当前页面或文件尚待复核。",
            "",
        ])
    for fair in report["fairs"]:
        lines.extend([
            f"## {fair['name']}", "", fair["fit"], "",
            "| 项目 | 时间或资料 | 核对状态 | 抓取依据 |",
            "| --- | --- | --- | --- |",
        ])
        for fact in fair["facts"]:
            evidence = f"[{fact['issuer']}]({fact['url']}) · {fact['locator']}"
            row = [fact["label"], fact["display"], fact["status"], evidence]
            lines.append("| " + " | ".join(table_text(cell) for cell in row) + " |")
        lines.extend(["", fair["review"], ""])
    lines.extend(["## 抓取依据", ""])
    lines.extend(f"- {item}" for item in report["method"])
    if report["errors"]:
        lines.extend(["", "## 本次需要复核的来源", ""])
        for item in report["errors"]:
            lines.append(f"- [{item['issuer']}]({item['url']}) · {item['error']}")
    return "\n".join(lines) + "\n"


def build_report(config, today, online):
    sources = config["sources"]
    fetched = {}
    if online:
        with ThreadPoolExecutor(max_workers=4) as pool:
            for source_id, pages, error in pool.map(collect_source, sources, sources.values()):
                fetched[source_id] = (pages, error)
    fairs = []
    for fair in config["fairs"]:
        facts = []
        for rule in fair["facts"]:
            source_id = rule["source"]
            source = sources[source_id]
            pages, source_error = fetched.get(source_id, ({}, None))
            value, status = read_fact(rule, source, pages, source_error, online)
            page = rule.get("page")
            url = source["url"] + (f"#page={page}" if page else "")
            facts.append({
                "label": rule["label"], "kind": rule["kind"], "value": value,
                "display": display_value(rule["kind"], value, today),
                "status": status, "issuer": source["issuer"], "url": url,
                "locator": rule["locator"],
            })
        fairs.append({**fair, "facts": facts})
    errors = [
        {"issuer": sources[source_id]["issuer"], "url": sources[source_id]["url"], "error": error}
        for source_id, (_, error) in fetched.items() if error
    ]
    return {
        "date": today.isoformat(), "online": online, "snapshot_date": config["snapshot_date"],
        "scope": config["scope"], "method": config["method"], "fairs": fairs, "errors": errors,
    }


def write_report(path, content):
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as temporary:
        temporary_path = Path(temporary.name)
        temporary.write(content)
    try:
        temporary_path.replace(path)
    finally:
        temporary_path.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--offline", action="store_true", help="使用已核对的公开来源快照")
    parser.add_argument("--as-of", type=date.fromisoformat, help="指定展示截止状态的日期")
    parser.add_argument("--output", type=Path, help="Markdown 报告输出位置")
    parser.add_argument("--json", type=Path, help="同时导出包含逐项来源的 JSON")
    args = parser.parse_args()
    config = json.loads((ROOT / "sources.json").read_text(encoding="utf-8"))
    today = args.as_of or datetime.now(CHINA_TIME).date()
    output = args.output or ROOT / ("展会跟踪快照.md" if args.offline else "展会跟踪.md")
    report = build_report(config, today, online=not args.offline)
    write_report(output, render_markdown(report))
    if args.json:
        write_report(args.json, json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    facts = [fact for fair in report["fairs"] for fact in fair["facts"]]
    live = sum(fact["status"] == "本次抓取" for fact in facts)
    print(f"{output} · {len(report['fairs'])} 场展会 · {live}/{len(facts)} 项本次抓取")
    return 1 if report["online"] and not live else 0


if __name__ == "__main__":
    raise SystemExit(main())
