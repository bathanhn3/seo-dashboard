#!/usr/bin/env python3
"""Dựng data/community.json cho trang "Cộng đồng" từ data/news.json và config/community.yml.

Chỉ lấy bài từ nguồn diễn đàn (kind forum/community). Không gọi mạng, không dùng AI:
gắn nhóm và nhãn tín hiệu bằng từ khoá, đếm số thread theo tuần, tìm cụm từ nổi lên trong tiêu đề.

  python scripts/build_community.py            # ghi data/community.json
  python scripts/build_community.py --dry-run  # chỉ in tóm tắt
"""
from __future__ import annotations

import argparse
import re
import sys
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import yaml  # noqa: E402

import store  # noqa: E402
from classify import _pattern  # noqa: E402
from normalize import fold, iso  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
SCHEMA_VERSION = 1
FORUM_KINDS = {"forum", "community"}
WEEKS = 8
TITLE_ONLY = {"idea", "promo"}
SUMMARY_MAX = 220
_TOKEN_RE = re.compile(r"[a-z0-9][a-z0-9+.#-]*[a-z0-9+#]|[a-z0-9]")


def load_config(root: Path) -> dict:
    with open(root / "config" / "community.yml", encoding="utf-8") as f:
        cfg = yaml.safe_load(f) or {}
    ids = [g["id"] for g in cfg.get("groups", [])]
    if len(ids) != len(set(ids)):
        raise SystemExit("community.yml có id nhóm trùng")
    return cfg


class Tagger:
    def __init__(self, cfg: dict):
        self.groups = [(g["id"], _pattern(g["keywords"])) for g in cfg.get("groups", []) if g.get("keywords")]
        sig = cfg.get("signals", {}) or {}
        self.signals = {k: _pattern(v["keywords"]) for k, v in sig.items() if v.get("keywords")}
        starts = (sig.get("idea", {}) or {}).get("question_starts", [])
        self._q_start = re.compile(r"^(?:" + "|".join(map(re.escape, starts)) + r")\b") if starts else None

    def tag(self, title: str, summary: str) -> tuple[list[str], list[str]]:
        t = fold(title or "")
        text = t + " \n " + fold(summary or "")
        groups = [gid for gid, rx in self.groups if rx.search(text)]
        sigs = [k for k, rx in self.signals.items() if rx.search(t if k in TITLE_ONLY else text)]
        if "idea" not in sigs and (t.rstrip().endswith("?") or (self._q_start and self._q_start.search(t))):
            sigs.append("idea")
        order = list(self.signals) + (["idea"] if "idea" not in self.signals else [])
        return groups, sorted(set(sigs), key=order.index)


def _parse(ts: str) -> datetime:
    return datetime.fromisoformat(ts.replace("Z", "+00:00"))


def week_index(published: str, now: datetime) -> int:
    """0 = 7 ngày gần nhất, 1 = tuần trước đó…; -1 nếu ở tương lai."""
    age = (now - _parse(published)).total_seconds()
    return -1 if age < -3600 else max(0, int(age // (7 * 86400)))


def terms(title: str, stop: set[str]) -> set[str]:
    toks = _TOKEN_RE.findall(fold(title))
    out = set()
    for i, w in enumerate(toks):
        if w not in stop and len(w) > 2 and not w.isdigit():
            out.add(w)
        if i + 1 < len(toks):
            a, b = w, toks[i + 1]
            if a not in stop and b not in stop and not (a.isdigit() and b.isdigit()):
                out.add(f"{a} {b}")
    return out


def full_weeks(since: str | None, now: datetime) -> int:
    """Số tuần trước (1..4) đã có dữ liệu trọn tuần, tính từ lúc bắt đầu theo dõi."""
    if not since:
        return 0
    days = (now - _parse(since)).total_seconds() / 86400
    return max(0, min(4, int(days // 7) - 1))


def rising_terms(items: list[dict], now: datetime, cfg: dict, base_weeks: int = 4) -> list[dict]:
    if base_weeks < 1:
        return []
    rc = cfg.get("rising", {}) or {}
    stop = {fold(str(s)) for s in rc.get("stopwords", [])}
    min_count, max_terms = int(rc.get("min_count", 3)), int(rc.get("max_terms", 12))
    cur, base = Counter(), Counter()
    for it in items:
        w = it["_week"]
        if w == 0:
            cur.update(terms(it["title"], stop))
        elif 1 <= w <= base_weeks:
            base.update(terms(it["title"], stop))
    scored = []
    for term, n in cur.items():
        avg = base[term] / base_weeks
        if n >= min_count and n >= 2 * avg + 1:
            scored.append((n - avg, n, term))
    scored.sort(key=lambda x: (-x[0], -x[1], x[2]))
    picked: list[tuple[str, int]] = []
    for _, n, term in scored:
        # Bỏ từ đơn nếu đã có cụm hai từ chứa nó với số lần gần bằng
        if " " not in term and any(term in p.split() and n - pn <= 1 for p, pn in picked):
            continue
        picked = [(p, pn) for p, pn in picked if not (" " not in p and p in term.split() and pn - n <= 1)]
        picked.append((term, n))
        if len(picked) >= max_terms:
            break
    return [{"term": t, "now": n, "avg": round(base[t] / base_weeks, 1)} for t, n in picked]


def build(news: dict, cfg: dict, now: datetime) -> dict:
    tagger = Tagger(cfg)
    srcs = {k: v for k, v in (news.get("sources") or {}).items() if v.get("kind") in FORUM_KINDS}
    items, fetched = [], []
    for n in news.get("items", []):
        if n.get("source") not in srcs or n.get("dup_of"):
            continue
        groups, sigs = tagger.tag(n["title"], n.get("summary") or "")
        summary = (n.get("summary") or "").strip()
        if len(summary) > SUMMARY_MAX:
            summary = summary[:SUMMARY_MAX].rsplit(" ", 1)[0] + "…"
        it = {"id": n["id"], "title": n["title"], "url": n["url"], "source": n["source"],
              "published": n["published"], "summary": summary, "author": n.get("author"),
              "groups": groups, "signals": sigs}
        it["_week"] = week_index(n["published"], now)
        if n.get("fetched"):
            fetched.append(n["fetched"])
        items.append(it)
    items.sort(key=lambda x: x["published"], reverse=True)

    counted = [i for i in items if "promo" not in i["signals"] and 0 <= i["_week"] < WEEKS]
    trend = {}
    for g in cfg.get("groups", []):
        weeks = [0] * WEEKS
        for i in counted:
            if g["id"] in i["groups"]:
                weeks[WEEKS - 1 - i["_week"]] += 1
        trend[g["id"]] = {"now": weeks[-1], "prev": weeks[-2], "weeks": weeks}
    totals = [0] * WEEKS
    for i in counted:
        totals[WEEKS - 1 - i["_week"]] += 1
    sig_counts = Counter(s for i in counted if i["_week"] == 0 for s in i["signals"])

    since = min(fetched) if fetched else None
    out = {
        "schema_version": SCHEMA_VERSION,
        "updated_at": iso(now),
        "since": since,
        "sources": {k: {"name": v["name"], "home": v.get("home"), "kind": v["kind"]} for k, v in srcs.items()},
        "groups": [{"id": g["id"], "name": g["name"], "desc": g.get("desc", "")} for g in cfg.get("groups", [])],
        "signals": {k: {"name": v["name"], "desc": v.get("desc", "")} for k, v in (cfg.get("signals") or {}).items()},
        "week_ends": [iso(now - timedelta(days=7 * (WEEKS - 1 - k))) for k in range(WEEKS)],
        "totals": {"weeks": totals, "signals_7d": dict(sig_counts)},
        "trend": trend,
        "rising": rising_terms(items, now, cfg, full_weeks(since, now)),
        "items": [{k: v for k, v in i.items() if not k.startswith("_")} for i in items],
    }
    return out


def run(root: Path, dry_run: bool, now: datetime | None = None) -> int:
    now = now or datetime.now(timezone.utc)
    news = store.load_json(root / "data" / "news.json", {})
    if not news.get("items"):
        print("news.json trống, bỏ qua.")
        return 0
    data = build(news, load_config(root), now)
    t = data["trend"]
    print(f"Cộng đồng: {len(data['items'])} thread · 7 ngày: {data['totals']['weeks'][-1]} (không tính rao vặt)")
    for g in data["groups"]:
        print(f"  {g['name']}: {t[g['id']]['now']} (tuần trước {t[g['id']]['prev']})")
    print("  Nổi lên: " + ", ".join(f"{r['term']} ({r['now']})" for r in data["rising"]))
    if dry_run:
        return 0
    path = root / "data" / "community.json"
    old = store.load_json(path, {})
    if {k: v for k, v in old.items() if k not in ("updated_at", "week_ends")} == \
       {k: v for k, v in data.items() if k not in ("updated_at", "week_ends")}:
        print("Không đổi.")
        return 0
    store.write_json(path, data, compact=True)
    return 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--root", type=Path, default=ROOT)
    a = ap.parse_args(argv)
    return run(a.root, a.dry_run)


if __name__ == "__main__":
    sys.exit(main())
