"""Get a public summary of selected organizer pages using changedetection.io."""

import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory

from fair_agent import ROOT, write_report


WATCHES = (
    "gile-apply",
    "gile-guide",
    "sz-notice",
    "hk-spring-apply",
    "hk-smart-apply",
    "frankfurt",
)


def sample(sources):
    with TemporaryDirectory(prefix="qlm-watch-") as directory:
        command = ["changedetection.io", "-d", directory, "-h", "127.0.0.1", "-p", "18580", "-b"]
        for source_id in WATCHES:
            command.extend(("-u", sources[source_id]["url"]))
        subprocess.run(command, check=True, timeout=140)
        watches = [json.loads(path.read_text(encoding="utf-8"))
                   for path in Path(directory).glob("*/watch.json")]
    if not watches:
        raise RuntimeError("changedetection.io did not persist any watches")
    return {watch["url"]: watch for watch in watches}


def summarize(sources, watches, previous, timestamp):
    old = {entry["id"]: entry for entry in previous.get("sources", [])}
    results = []
    for source_id in WATCHES:
        source = sources[source_id]
        watch = watches.get(source["url"], {})
        before = old.get(source_id, {})
        if before.get("url") != source["url"]:
            before = {}
        digest = watch.get("previous_md5")
        checked = watch.get("last_checked")
        previous_hash = before.get("digest")
        changed = before.get("changed_at")
        if watch.get("last_error") or not checked or not re.fullmatch(r"[0-9a-f]{32}", str(digest)):
            status = "unavailable"
            digest = previous_hash
        elif not previous_hash:
            status = "baseline"
        elif digest != previous_hash:
            status = "changed"
            changed = timestamp
        else:
            status = "unchanged"
        results.append({
            "id": source_id, "name": source["issuer"], "url": source["url"],
            "status": status, "digest": digest, "changed_at": changed,
        })
    return {"checked_at": timestamp, "sources": results}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--previous", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    sources = json.loads((ROOT / "sources.json").read_text(encoding="utf-8"))["sources"]
    previous = json.loads(args.previous.read_text(encoding="utf-8")) if args.previous.exists() else {}
    watches = sample(sources)
    timestamp = datetime.now(timezone.utc).isoformat(timespec="seconds")
    status = summarize(sources, watches, previous, timestamp)
    write_report(args.output, json.dumps(status, ensure_ascii=False, indent=2) + "\n")
    available = sum(item["status"] != "unavailable" for item in status["sources"])
    print(f"Verified {available}/{len(WATCHES)} organizer pages.")


if __name__ == "__main__":
    main()
