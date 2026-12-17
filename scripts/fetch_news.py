#!/usr/bin/env python3
"""Lấy tin từ các nguồn trong config/sources.yml và ghi data/news.json + data/status.json.

Ví dụ:
  python scripts/fetch_news.py                    # chạy thật, ghi file
  python scripts/fetch_news.py --only sej,gsc     # chỉ vài nguồn
  python scripts/fetch_news.py --dry-run          # lấy tin nhưng không ghi file
  python scripts/fetch_news.py --offline tests/fixtures/feeds   # đọc feed từ thư mục (<id>.xml / <id>.csv)
"""
from __future__ import annotations

import argparse
import os
import sys
import warnings
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import yaml  # noqa: E402

import dedupe  # noqa: E402
import store  # noqa: E402
from classify import Classifier  # noqa: E402
from normalize import (clean_summary, clean_title, iso, make_id, normalize_url,  # noqa: E402
                       pick_published)
from sources import rss, sheet_csv, telegram  # noqa: E402
from sources.rss import FetchResult  # noqa: E402

# feedparser cảnh báo về ánh xạ updated->published; không ảnh hưởng kết quả
warnings.filterwarnings("ignore", category=DeprecationWarning, module="feedparser")

ROOT = Path(__file__).resolve().parent.parent
SCHEMA_VERSION = 1
SAFETY_RATIO = 0.3
SHEET_TZ = "Asia/Bangkok"


def load_config(root: Path):
    with open(root / "config" / "sources.yml", encoding="utf-8") as f:
        sources = yaml.safe_load(f) or []
    with open(root / "config" / "topics.yml", encoding="utf-8") as f:
        topics = yaml.safe_load(f) or {}
    ids = [s["id"] for s in sources]
    dup = {i for i in ids if ids.count(i) > 1}
    if dup:
        raise SystemExit(f"sources.yml có id trùng: {dup}")
    return sources, topics


def fetch_source(src: dict, prev: dict, offline: Path | None, have_items: bool) -> FetchResult:
    if offline is not None:
        for ext in ("xml", "csv", "html"):
            p = offline / f"{src['id']}.{ext}"
            if p.exists():
                data = p.read_bytes()
                if ext == "html":
                    res = telegram.parse_page(data.decode("utf-8"), telegram.channel_of(src["url"]))
                else:
                    res = sheet_csv.parse_csv(data.decode("utf-8")) if ext == "csv" else rss.parse_feed(data)
                res.http = 200
                return res
        return FetchResult(ok=False, error="offline: no fixture")
    if src["type"] == "rss":
        # Chỉ dùng ETag khi đã có tin của nguồn này (tránh 304 mãi khi dữ liệu bị xoá)
        return rss.fetch(src["url"], prev.get("etag") if have_items else None,
                         prev.get("last_modified") if have_items else None)
    if src["type"] == "sheet_csv":
        # URL CSV publish: biến môi trường (nếu có) ưu tiên hơn `url` trong sources.yml
        url = (os.environ.get(src.get("url_env", ""), "") if src.get("url_env") else "").strip() or src.get("url", "")
        if not url:
            return FetchResult(ok=False, error="missing_url: chưa có link CSV của Sheet")
        return sheet_csv.fetch(url)
    if src["type"] == "telegram":
        return telegram.fetch(src["url"])
    return FetchResult(ok=False, error=f"unknown_type: {src['type']}")


def to_item(entry, src: dict, clf: Classifier, now: datetime) -> dict | None:
    get = entry.get if hasattr(entry, "get") else (lambda k, d=None: getattr(entry, k, d))
    url = normalize_url(get("feedburner_origlink") or get("link"))
    title = clean_title(get("title"))
    if not url or not title:
        return None
    summary = clean_summary(get("summary") or get("description") or "")
    default_tz = SHEET_TZ if src["type"] == "sheet_csv" else "UTC"
    published, estimated = pick_published(
        [get("published_parsed"), get("updated_parsed"), get("published"), get("updated")], now, default_tz)
    hot, reason = clf.hot(title, summary, src)
    item = {
        "id": make_id(url),
        "title": title,
        "url": url,
        "source": src["id"],
        "lang": src.get("lang", "en"),
        "published": published,
        "fetched": iso(now),
        "summary": summary,
        "author": (clean_title(get("author")) or None) if get("author") else None,
        "tags": clf.tags(title, summary),
        "hot": hot,
    }
    if reason:
        item["hot_reason"] = reason
    if estimated:
        item["date_estimated"] = True
    return item


def run(root: Path, only: set[str] | None, offline: Path | None, dry_run: bool, now: datetime | None = None) -> int:
    now = now or datetime.now(timezone.utc)
    data_dir = root / "data"
    sources, topics_cfg = load_config(root)
    clf = Classifier(topics_cfg)
    old_news = store.load_json(data_dir / "news.json", {})
    old_status = store.load_json(data_dir / "status.json", {})
    old_items = old_news.get("items", [])
    prev_src_status = old_status.get("sources", {})

    active = [s for s in sources if s.get("enabled") and (not only or s["id"] in only)]
    have = {s["id"]: any(i["source"] == s["id"] for i in old_items) for s in active}

    with ThreadPoolExecutor(max_workers=4) as ex:
        results = list(ex.map(lambda s: fetch_source(s, prev_src_status.get(s["id"], {}), offline, have[s["id"]]), active))

    old_ids = {i["id"] for i in old_items}
    new_items, status_sources = [], dict(prev_src_status)
    for src, res in zip(active, results):
        prev = prev_src_status.get(src["id"], {})
        st = {
            "ok": res.ok, "http": res.http,
            "last_ok": iso(now) if res.ok else prev.get("last_ok"),
            "last_error": res.error,
            "consecutive_failures": 0 if res.ok else prev.get("consecutive_failures", 0) + 1,
            "etag": res.etag if res.ok else prev.get("etag"),
            "last_modified": res.last_modified if res.ok else prev.get("last_modified"),
            "items_in_feed": prev.get("items_in_feed") if res.not_modified else len(res.entries),
            "new_items": 0,
            "latest_item": prev.get("latest_item"),
        }
        if res.warning:
            st["warning"] = res.warning[:200]
        if res.ok and not res.not_modified:
            items = [to_item(e, src, clf, now) for e in res.entries[: src.get("max_items", 30)]]
            items = [i for i in items if i]
            if not items and have[src["id"]]:
                st["warning"] = "empty_feed: 0 bài dù trước đó có tin"
            st["new_items"] = sum(1 for i in items if i["id"] not in old_ids)
            if items:
                st["latest_item"] = max(i["published"] for i in items)
            new_items.extend(items)
        stale_h = src.get("stale_hours")
        if res.ok and stale_h and st["latest_item"]:
            age = (now - datetime.fromisoformat(st["latest_item"].replace("Z", "+00:00"))).total_seconds() / 3600
            if age > stale_h:
                st["stale"] = True
                st["last_error"] = f"stale: bài mới nhất đã {int(age)} giờ"
        status_sources[src["id"]] = st

    priorities = {s["id"]: s.get("priority", 0) for s in sources}
    src_meta = {s["id"]: s for s in sources}
    merged = dedupe.merge([dict(i) for i in old_items], new_items, priorities)
    merged.sort(key=lambda x: x["published"], reverse=True)
    keep, old = store.split_retention(merged, now)
    keep = dedupe.cluster(keep, src_meta)

    ok_count = sum(1 for r in results if r.ok)
    print_summary(active, results, status_sources, len(keep), len(old))

    if active and ok_count == 0:
        print("LỖI: tất cả nguồn đều hỏng, không ghi đè dữ liệu.", file=sys.stderr)
        if not dry_run:
            write_status(data_dir, now, status_sources)
        return 1
    if old_items and len(keep) < SAFETY_RATIO * len(old_items) and not old:
        print(f"LỖI: số bài giảm bất thường ({len(old_items)} -> {len(keep)}), không ghi đè.", file=sys.stderr)
        return 1
    if dry_run:
        print("(dry-run: không ghi file)")
        return 0

    used = {i["source"] for i in keep}
    meta = {s["id"]: {"name": s["name"], "home": s.get("home"), "lang": s.get("lang", "en"), "kind": s.get("kind", "blog")}
            for s in sources if s.get("enabled") or s["id"] in used}
    news = {"schema_version": SCHEMA_VERSION, "updated_at": old_news.get("updated_at"),
            "sources": meta, "topics": clf.topics, "items": keep}
    changed = {k: v for k, v in news.items() if k != "updated_at"} != \
              {k: v for k, v in old_news.items() if k != "updated_at"}
    if changed or not news["updated_at"]:
        news["updated_at"] = iso(now)
        store.write_json(data_dir / "news.json", news, compact=True)
    if old:
        store.archive(old, data_dir / "archive")
    write_status(data_dir, now, status_sources)
    return 0


def write_status(data_dir: Path, now: datetime, sources: dict) -> None:
    run_url = None
    if os.environ.get("GITHUB_RUN_ID"):
        run_url = f"{os.environ.get('GITHUB_SERVER_URL', 'https://github.com')}/{os.environ.get('GITHUB_REPOSITORY')}/actions/runs/{os.environ['GITHUB_RUN_ID']}"
    store.write_json(data_dir / "status.json", {"last_run": iso(now), "run_url": run_url, "sources": sources})


def print_summary(active, results, status, total, archived) -> None:
    lines = ["| Nguồn | Kết quả | HTTP | Bài trong feed | Bài mới | Ghi chú |", "|---|---|---|---|---|---|"]
    for src, res in zip(active, results):
        st = status[src["id"]]
        mark = "✅" if res.ok and not st.get("stale") else ("⚠️" if res.ok else "❌")
        note = st.get("last_error") or st.get("warning") or ("304 không đổi" if res.not_modified else "")
        lines.append(f"| {src['name']} | {mark} | {res.http or ''} | {st.get('items_in_feed') or 0} | {st['new_items']} | {note} |")
    lines.append(f"\nTổng số bài đang giữ: **{total}**" + (f" · chuyển vào archive: {archived}" if archived else ""))
    text = "\n".join(lines)
    print(text)
    path = os.environ.get("GITHUB_STEP_SUMMARY")
    if path:
        with open(path, "a", encoding="utf-8") as f:
            f.write("## Kết quả lấy tin\n\n" + text + "\n")


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--only", help="danh sách id nguồn, cách nhau bởi dấu phẩy")
    ap.add_argument("--offline", type=Path, help="đọc feed từ thư mục thay vì mạng")
    ap.add_argument("--dry-run", action="store_true", help="không ghi file")
    ap.add_argument("--root", type=Path, default=ROOT, help="thư mục gốc repo")
    a = ap.parse_args(argv)
    only = {x.strip() for x in a.only.split(",")} if a.only else None
    return run(a.root, only, a.offline, a.dry_run)


if __name__ == "__main__":
    sys.exit(main())
