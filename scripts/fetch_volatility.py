#!/usr/bin/env python3
"""Lấy chỉ số biến động thứ hạng Google từ các công cụ công khai -> data/volatility.json.

Mỗi công cụ có trang miễn phí hiện "nhiệt độ" SERP. Script tải HTML, bỏ thẻ, rồi đọc số bằng regex
trên chữ hiển thị (không phụ thuộc class CSS). Công cụ chỉ vẽ số bằng JavaScript thì bỏ qua, trang
chỉ hiện link. Mỗi lần chạy lưu thêm 1 điểm/ngày cho từng công cụ, nên lịch sử tự dài ra theo thời gian;
công cụ nào in sẵn 30 ngày trong trang thì lấy luôn để có biểu đồ ngay từ đầu.

Kèm danh sách Google update (core, spam...) từ Google Search Status Dashboard để vẽ mốc lên biểu đồ.

  python scripts/fetch_volatility.py             # tải và ghi data/volatility.json
  python scripts/fetch_volatility.py --force     # bỏ qua giới hạn min_interval_hours
  python scripts/fetch_volatility.py --dry-run   # chỉ in kết quả
"""
from __future__ import annotations

import argparse
import html
import os
import re
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parent))

import requests  # noqa: E402
import yaml  # noqa: E402

import store  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "volatility.json"
GSS_FEED = "https://status.search.google.com/en/feed.atom"
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) "
      "Chrome/131.0 Safari/537.36 Serpbeat/1.0 (+https://bathanhn3.github.io/seo-dashboard/)")
MONTHS = {m: i for i, m in enumerate(
    ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"], 1)}
MON = r"(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?"
NUM = r"(\d+(?:[.,]\d+)?)"


# ---------- HTML -> chữ ----------
_DROP = re.compile(r"<(script|style|noscript|svg|template)\b.*?</\1\s*>", re.S | re.I)
_BLOCK = re.compile(r"</?(?:p|div|li|tr|td|th|h[1-6]|br|section|article|span|dd|dt|tbody|table)\b[^>]*>", re.I)
_TAG = re.compile(r"<[^>]+>")


def html_text(src: str) -> str:
    """Chữ hiển thị, mỗi khối một dòng, khoảng trắng gọn."""
    t = _DROP.sub(" ", src)
    t = _BLOCK.sub("\n", t)
    t = html.unescape(_TAG.sub(" ", t)).replace("\xa0", " ")
    lines = (re.sub(r"[ \t\r\f\v]+", " ", ln).strip() for ln in t.split("\n"))
    return "\n".join(ln for ln in lines if ln)


def flat(text: str) -> str:
    return re.sub(r"\s+", " ", text)


def num(s: str) -> float:
    return float(s.replace(",", "."))


def resolve_day(mon: str, day: str, year: str | None, today: date) -> date | None:
    """Ngày không ghi năm: lấy năm sao cho không rơi vào tương lai (cuối năm nhìn lại tháng 12 năm trước)."""
    m = MONTHS.get(mon[:3].lower())
    if not m:
        return None
    try:
        if year:
            return date(int(year), m, int(day))
        d = date(today.year, m, int(day))
    except ValueError:
        return None
    return d.replace(year=d.year - 1) if d > today + timedelta(days=1) else d


def date_value_pairs(text: str, today: date, lo: float, hi: float, pattern: str | None = None) -> dict[str, float]:
    """Tìm các cặp "Dec 14 ... 5.5" (ngày rồi số) trong chữ, giữ số nằm trong [lo, hi]."""
    rx = re.compile(pattern or (r"\b" + MON + r"\s+(\d{1,2})(?:,?\s+(20\d\d))?\b[^0-9]{0,24}?" + NUM))
    out: dict[str, float] = {}
    for m in rx.finditer(text):
        d = resolve_day(m.group(1), m.group(2), m.group(3), today)
        v = num(m.group(4))
        if d and lo <= v <= hi and d.isoformat() not in out:
            out[d.isoformat()] = v
    return out


# ---------- Đọc từng công cụ. Trả về {"value", "label"?, "history"?: {ngày: số}} ----------
def parse_wireboard(text: str, today: date) -> dict:
    f = flat(text)
    m = re.search(NUM + r"\s*/\s*10\b", f)
    hist = date_value_pairs(text, today, 0, 10, r"\b\d{1,2}\.\s*" + MON + r"\s+(\d{1,2})()\s+" + NUM)
    if not hist:
        hist = date_value_pairs(text, today, 0, 10)
    return {"value": num(m.group(1)) if m else None, "history": hist}


def parse_keyword(text: str, today: date) -> dict:
    hist = date_value_pairs(text, today, 0, 100,
                            r"\b" + MON + r"\s+(\d{1,2})()\s*:\s*" + NUM + r"\s*/\s*100")
    m = re.search(r"\b(\d{1,3})\s*/\s*100\b", flat(text))
    return {"value": num(m.group(1)) if m else None, "history": hist}


def parse_zutrix(text: str, today: date) -> dict:
    f = flat(text)
    m = re.search(NUM + r"\s*/\s*10\b", f)
    hist = date_value_pairs(text, today, 0, 10, r"\b" + MON + r"\s+(\d{1,2}),?\s+(20\d\d)\b[^0-9]{0,24}?" + NUM)
    if not hist:
        hist = date_value_pairs(text, today, 0, 10)
    return {"value": num(m.group(1)) if m else None, "history": hist}


def date_after(f: str, pos: int, today: date) -> str | None:
    """Ngày dạng "13 Dec 2026" ngay sau con số (trang ghi số đó là của ngày nào)."""
    m = re.compile(r"(\d{1,2})\s+" + MON + r"\s+(20\d\d)").search(f, pos, pos + 80)
    d = resolve_day(m.group(2), m.group(1), m.group(3), today) if m else None
    return d.isoformat() if d else None


def parse_algoroo(text: str, today: date) -> dict:
    f = flat(text)
    m = re.search(r"(\d+[.,]\d+)\s*[×x](?![a-z])", f)
    return {"value": num(m.group(1)), "date": date_after(f, m.end(), today)} if m else {"value": None}


def parse_seranking(text: str, today: date) -> dict:
    m = re.search(r"Overall Volatility Score\s*:?\s*" + NUM, flat(text), re.I)
    return {"value": num(m.group(1)) if m else None}


def parse_mangools(text: str, today: date) -> dict:
    """Trang Mangools in 2 khối "Volatility 0.65 26 Dec 2026" (desktop rồi mobile): lấy khối đầu (desktop)."""
    f = flat(text)
    m = re.search(r"Volatility\s+(\d+[.,]\d+)\s+(\d{1,2})\s+" + MON + r"\s+(20\d\d)", f, re.I)
    if m:
        d = resolve_day(m.group(3), m.group(2), m.group(4), today)
        return {"value": num(m.group(1)), "date": d.isoformat() if d else None}
    m = re.search(r"SERP volatility is\s+(\d+[.,]\d+)", f, re.I)
    return {"value": num(m.group(1))} if m else {"value": None}


LABELS = [("very high", "very_high"), ("extreme", "very_high"), ("high", "high"), ("medium", "normal"),
          ("normal", "normal"), ("moderate", "normal"), ("low", "low")]


def parse_label_only(text: str, today: date) -> dict:
    m = re.search(r"Current Volatility\s*:?\s*([A-Za-z ]{3,12})", flat(text), re.I)
    if not m:
        return {"value": None}
    word = m.group(1).strip().lower()
    for k, v in LABELS:
        if word.startswith(k):
            return {"value": None, "label": v}
    return {"value": None}


PARSERS = {n[6:]: f for n, f in globals().items() if n.startswith("parse_")}


def band(value: float | None, bands: list | None) -> str | None:
    if value is None or not bands:
        return None
    names = ["normal", "high", "very_high"]
    lvl = "low"
    for name, cut in zip(names, bands):
        if value >= cut:
            lvl = name
    return lvl


# ---------- Wireboard: số gốc từng ngày của các công cụ nó gộp ----------
WB_PROVIDERS = "https://wireboard.io/api/serp/providers-range?start_date={start}&end_date={end}"


def fetch_wireboard_providers(session: requests.Session, today: date, days: int = 30) -> dict[str, dict[str, float]]:
    """{tên provider: {ngày: raw_score}}. raw_score là số theo thang gốc của công cụ (Moz 106°, Serpstat 52%...)."""
    url = WB_PROVIDERS.format(start=(today - timedelta(days=days)).isoformat(), end=today.isoformat())
    r = session.get(url, timeout=25, headers={"Accept": "application/json"})
    r.raise_for_status()
    out: dict[str, dict[str, float]] = {}
    for row in r.json():
        if row.get("raw_score") is None or not row.get("date"):
            continue
        out.setdefault(row["provider"], {})[row["date"][:10]] = round(float(row["raw_score"]), 2)
    return out


# ---------- Google update ----------
_BEGAN = re.compile(r"began at (\d{4}-\d\d-\d\d)[ T](\d\d:\d\d)")
_ENDED = re.compile(r"ended at (\d{4}-\d\d-\d\d)[ T](\d\d:\d\d)")
PACIFIC = ZoneInfo("America/Los_Angeles")


def _pac(d: str, t: str) -> str:
    dt = datetime.fromisoformat(f"{d}T{t}").replace(tzinfo=PACIFIC)
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%d")


def clean_title(t: str) -> str:
    return re.sub(r"^(RESOLVED|UPDATE|ONGOING)\s*:\s*", "", t or "", flags=re.I).strip()


def fetch_google_updates(session: requests.Session, url: str) -> list[dict]:
    """incidents.json của Google Search Status Dashboard; hỏng thì đọc feed Atom."""
    out = []
    try:
        r = session.get(url, timeout=25)
        r.raise_for_status()
        for inc in r.json():
            begin = (inc.get("begin") or "")[:10]
            if not begin:
                continue
            title = clean_title(inc.get("external_desc") or inc.get("title") or "")
            out.append({"id": str(inc.get("id") or begin + title), "title": title, "start": begin,
                        "end": (inc.get("end") or "")[:10] or None,
                        "url": "https://status.search.google.com/incidents/" + str(inc.get("id")) if inc.get("id") else None})
        return out
    except Exception as e:  # noqa: BLE001
        print(f"  google incidents.json lỗi ({e}), thử feed Atom", file=sys.stderr)
    import feedparser
    r = session.get(GSS_FEED, timeout=25)
    r.raise_for_status()
    for e in feedparser.parse(r.content).entries:
        summary = html_text(e.get("summary", ""))
        b, en = _BEGAN.search(summary), _ENDED.search(summary)
        if not b:
            continue
        link = e.get("link")
        out.append({"id": link.rsplit("/", 1)[-1] if link else e.get("id"), "title": clean_title(e.get("title")),
                    "start": _pac(*b.groups()), "end": _pac(*en.groups()) if en else None, "url": link})
    return out


def is_ranking_update(u: dict) -> bool:
    return bool(re.search(r"\b(core|spam|helpful|review|update)\b", u.get("title", ""), re.I))


# ---------- Chạy ----------
def load_config() -> dict:
    with open(ROOT / "config" / "volatility.yml", encoding="utf-8") as f:
        cfg = yaml.safe_load(f)
    ids = [t["id"] for t in cfg["tools"]]
    if len(ids) != len(set(ids)):
        raise SystemExit("volatility.yml có id trùng")
    for t in cfg["tools"]:
        if t.get("parse") and t["parse"] not in PARSERS:
            raise SystemExit(f"volatility.yml: không có parser '{t['parse']}' cho {t['id']}")
    return cfg


def merge(prev: dict, cfg: dict, results: dict, updates: list[dict] | None, now: datetime,
          backfill: dict[str, dict[str, float]] | None = None) -> dict:
    """backfill: {id: {ngày: số}} chỉ lấp ngày còn trống (số gốc của công cụ lưu ở Wireboard), không ghi đè."""
    today = now.date().isoformat()
    cutoff = (now.date() - timedelta(days=cfg.get("history_days", 120))).isoformat()
    prev_tools = prev.get("tools", {})
    tools = {}
    for t in cfg["tools"]:
        tid = t["id"]
        old = prev_tools.get(tid, {})
        hist = dict(old.get("history", {}))
        res = results.get(tid)
        entry = {k: t[k] for k in ("name", "url", "min", "max", "bands", "aggregate", "note") if k in t}
        entry["parsed"] = bool(t.get("parse") or t.get("json") or t.get("pattern") or t.get("label_pattern") or t.get("wireboard"))
        if res is None:  # không tải lần này (không có parser, hoặc chưa tới giờ)
            entry.update({k: old[k] for k in ("value", "label", "ok", "error", "last_ok", "checked") if k in old})
        else:
            # Số trang in sẵn ghi đè số cũ (trang đã chốt), trừ hôm nay vì giá trị "live" còn đổi trong ngày
            for d, v in (res.get("history") or {}).items():
                hist[d] = v
            if res.get("value") is not None:
                hist[res.get("date") or today] = res["value"]
            ok = res.get("value") is not None or res.get("label") is not None
            entry.update({"value": res.get("value"), "label": res.get("label") or band(res.get("value"), t.get("bands")),
                          "ok": ok, "error": res.get("error") if not ok else None, "checked": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
                          "last_ok": now.strftime("%Y-%m-%dT%H:%M:%SZ") if ok else old.get("last_ok")})
            if not ok:  # giữ số lần trước để trang vẫn có cái hiện, đánh dấu cũ
                entry.update({k: old[k] for k in ("value", "label") if k in old})
        for d, v in ((backfill or {}).get(tid) or {}).items():
            hist.setdefault(d, v)
        entry["history"] = {d: hist[d] for d in sorted(hist) if d >= cutoff}
        tools[tid] = entry
    ups = {u["id"]: u for u in prev.get("google_updates", [])}
    for u in updates or []:
        if is_ranking_update(u):
            ups[u["id"]] = u
    up_list = sorted((u for u in ups.values() if (u.get("end") or u["start"]) >= cutoff),
                     key=lambda u: u["start"], reverse=True)
    return {"schema_version": 1, "updated": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "fetched": prev.get("fetched") if not results else now.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "tools": tools, "google_updates": up_list}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args(argv)
    cfg = load_config()
    prev = store.load_json(OUT, {})
    now = datetime.now(timezone.utc)
    last = prev.get("fetched")
    if last and not args.force:
        age = now - datetime.strptime(last, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
        if age < timedelta(hours=cfg.get("min_interval_hours", 3)):
            print(f"Đã lấy {age.seconds // 60} phút trước, bỏ qua (dùng --force để lấy lại).")
            return 0
    s = requests.Session()
    s.headers.update({"User-Agent": UA, "Accept-Language": "en-US,en;q=0.9",
                      "Accept": "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8"})
    results: dict[str, dict] = {}
    for t in cfg["tools"]:
        if not t.get("parse"):
            continue
        try:
            r = s.get(t["url"], timeout=25)
            r.raise_for_status()
            res = PARSERS[t["parse"]](html_text(r.text), now.date())
            if res.get("value") is None and res.get("label") is None:
                res["error"] = "Không tìm thấy số trong trang (có thể trang đổi giao diện)"
        except Exception as e:  # noqa: BLE001
            res = {"value": None, "error": f"{type(e).__name__}: {str(e)[:120]}"}
        results[t["id"]] = res
        print(f"  {t['id']:<11} value={res.get('value')} label={res.get('label')} "
              f"history={len(res.get('history') or {})} {res.get('error') or ''}")
    backfill: dict[str, dict[str, float]] = {}
    try:
        wb = fetch_wireboard_providers(s, now.date())
        print(f"  wireboard providers: {', '.join(f'{k}={len(v)}' for k, v in wb.items())}")
        for t in cfg["tools"]:
            series = wb.get(t.get("wireboard") or "")
            if not series:
                continue
            last = max(series)
            only_wb = not (t.get("parse") or t.get("json") or t.get("pattern") or t.get("label_pattern"))
            if only_wb:  # công cụ chỉ đọc được qua Wireboard (Serpstat)
                results[t["id"]] = {"value": series[last], "date": last, "history": series}
            else:
                backfill[t["id"]] = series
                res = results.get(t["id"])
                if res is not None and res.get("value") is None:  # Wincher chỉ có nhãn: lấy số từ Wireboard
                    res.update({"value": series[last], "date": last})
                    res.pop("error", None)
    except Exception as e:  # noqa: BLE001
        print(f"  wireboard providers lỗi: {e}", file=sys.stderr)
    try:
        updates = fetch_google_updates(s, cfg["google_updates"]["url"])
        print(f"  google updates: {len(updates)}")
    except Exception as e:  # noqa: BLE001
        print(f"  google updates lỗi: {e}", file=sys.stderr)
        updates = None
    data = merge(prev, cfg, results, updates, now, backfill)
    if os.environ.get("GITHUB_OUTPUT"):  # báo cho bước trình duyệt chạy tiếp
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as f:
            f.write("due=true\n")
    ok = sum(1 for r in results.values() if not r.get("error"))
    print(f"{ok}/{len(results)} công cụ đọc được.")
    if not args.dry_run:
        store.write_json(OUT, data)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
