#!/usr/bin/env python3
"""Lấy số từ các công cụ biến động chỉ vẽ số bằng JavaScript (Semrush Sensor, MozCast, AccuRanker...).

Mở từng trang bằng Chromium chạy ngầm (Playwright) trên GitHub Actions, đợi trang vẽ xong, rồi đọc số
bằng regex `pattern` trong config/volatility.yml trên chữ hiển thị. Công cụ chưa có `pattern` thì chỉ
in ra log những gì trang hiện và các file JSON trang tải về, để viết pattern ở lần sau (--discover).

Chạy sau scripts/fetch_volatility.py, ghi chung vào data/volatility.json.

  pip install playwright && python -m playwright install --with-deps chromium
  python scripts/fetch_volatility_browser.py --discover
"""
from __future__ import annotations

import argparse
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import fetch_volatility as fv  # noqa: E402
import store  # noqa: E402

NUMLINE = re.compile(r"\d")
KEYWORDS = re.compile(r"volatil|sensor|temperature|grump|score|index|storm|tension|signal|°|/\s*10|/\s*100|high|low|normal", re.I)


def parse_pattern(t: dict, text: str, today) -> dict:
    """pattern: regex có 1 nhóm số; label_pattern (tuỳ chọn): regex có 1 nhóm chữ mức độ."""
    f = fv.flat(text)
    out: dict = {"value": None}
    if t.get("pattern"):
        m = re.search(t["pattern"], f, re.I)
        if m:
            v = fv.num(m.group(1))
            if 0 <= v <= t.get("max", 1e9) * 1.5:
                out["value"] = v
    if t.get("label_pattern"):
        m = re.search(t["label_pattern"], f, re.I)
        if m:
            word = m.group(1).strip().lower()
            for k, v in fv.LABELS + [(k.lower(), v) for k, v in (t.get("label_map") or {}).items()]:
                if word.startswith(k):
                    out["label"] = v
                    break
    return out


def discover(t: dict, text: str, jsons: list[tuple[str, int, str]]) -> None:
    print(f"  ---- {t['id']} chữ hiển thị (dòng có số/từ khoá):")
    shown = 0
    for ln in text.split("\n"):
        ln = ln.strip()
        if ln and len(ln) < 160 and NUMLINE.search(ln) and KEYWORDS.search(ln):
            print("     |", ln)
            shown += 1
            if shown >= 40:
                break
    print(f"  ---- {t['id']} 25 dòng đầu có số:")
    for ln in [x.strip() for x in text.split("\n") if NUMLINE.search(x) and len(x.strip()) < 120][:25]:
        print("     :", ln)
    for url, size, head in jsons[:15]:
        print(f"     JSON {size:>7}B {url[:160]}")
        print(f"          {head[:240]!r}")


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--discover", action="store_true", help="in chữ và JSON của trang để viết pattern")
    ap.add_argument("--only", help="chỉ chạy các id này, cách nhau dấu phẩy")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args(argv)
    from playwright.sync_api import sync_playwright

    cfg = fv.load_config()
    only = set(args.only.split(",")) if args.only else None
    tools = [t for t in cfg["tools"] if t.get("render") == "browser" and (not only or t["id"] in only)]
    now = datetime.now(timezone.utc)
    results: dict[str, dict] = {}
    with sync_playwright() as p:
        browser = p.chromium.launch(args=["--disable-blink-features=AutomationControlled"])
        ctx = browser.new_context(user_agent=fv.UA.split(" Serpbeat")[0], locale="en-US",
                                  viewport={"width": 1366, "height": 900}, timezone_id="UTC")
        for t in tools:
            jsons: list[tuple[str, int, str]] = []
            page = ctx.new_page()

            def on_response(r, jsons=jsons):
                try:
                    if "json" in (r.headers.get("content-type") or "") and r.request.resource_type in ("xhr", "fetch"):
                        body = r.text()
                        jsons.append((r.url, len(body), body[:400]))
                except Exception:  # noqa: BLE001
                    pass
            page.on("response", on_response)
            try:
                resp = page.goto(t["url"], wait_until="domcontentloaded", timeout=45000)
                try:
                    page.wait_for_load_state("networkidle", timeout=20000)
                except Exception:  # noqa: BLE001
                    pass
                page.wait_for_timeout(3000)
                text = page.inner_text("body")
                status = resp.status if resp else 0
                res = parse_pattern(t, text, now.date())
                if res.get("value") is None and res.get("label") is None:
                    res["error"] = f"HTTP {status}, không tìm thấy số" if t.get("pattern") or t.get("label_pattern") else "chưa có pattern"
                print(f"  {t['id']:<12} HTTP {status} text={len(text)} json={len(jsons)} "
                      f"value={res.get('value')} label={res.get('label')} {res.get('error') or ''}")
                if args.discover:
                    discover(t, text, jsons)
            except Exception as e:  # noqa: BLE001
                res = {"value": None, "error": f"{type(e).__name__}: {str(e)[:120]}"}
                print(f"  {t['id']:<12} lỗi {res['error']}")
            finally:
                page.close()
            if t.get("pattern") or t.get("label_pattern"):
                results[t["id"]] = res
        browser.close()
    if results and not args.dry_run:
        prev = store.load_json(fv.OUT, {})
        data = fv.merge(prev, cfg, results, None, now)
        data["fetched"] = prev.get("fetched")  # giữ mốc của bước HTML tĩnh
        store.write_json(fv.OUT, data)
    ok = sum(1 for r in results.values() if not r.get("error"))
    print(f"{ok}/{len(results)} công cụ có pattern đọc được (trên {len(tools)} công cụ chạy trình duyệt).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
