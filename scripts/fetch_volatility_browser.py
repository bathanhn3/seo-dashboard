#!/usr/bin/env python3
"""Lấy số từ các công cụ biến động chỉ vẽ số bằng JavaScript (Semrush Sensor, MozCast, AccuRanker...).

Mở từng trang bằng Chromium chạy ngầm (Playwright) trên GitHub Actions, đợi trang vẽ xong, rồi đọc số
bằng regex `pattern` trong config/volatility.yml trên chữ hiển thị. Công cụ chưa có `pattern` thì chỉ
in ra log những gì trang hiện và các file JSON trang tải về, để viết cách đọc ở lần sau (--discover).
Công cụ có `json` thì đọc thẳng file JSON trang tải về (có sẵn lịch sử nhiều ngày), hỏng mới dùng pattern.

Chạy sau scripts/fetch_volatility.py, ghi chung vào data/volatility.json.

  pip install playwright && python -m playwright install --with-deps chromium
  python scripts/fetch_volatility_browser.py --discover
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import fetch_volatility as fv  # noqa: E402
import store  # noqa: E402

NUMLINE = re.compile(r"\d")
KEYWORDS = re.compile(r"volatil|sensor|temperature|grump|score|index|storm|tension|signal|°|/\s*10|/\s*100|high|low|normal", re.I)


# ---------- Đọc file JSON trang tải về. Nhận [(url, body)], trả {"value", "history"} ----------
def _series(points, today: date, days: int = 120) -> dict:
    cut = (today - timedelta(days=days)).isoformat()
    hist = {d: round(float(v), 2) for d, v in points if d and v is not None and d >= cut}
    if not hist:
        return {"value": None}
    last = max(hist)
    return {"value": hist[last], "date": last, "history": hist}


def _find(bodies, marker):
    for url, body in bodies:
        if marker in url:
            try:
                yield json.loads(body)
            except ValueError:
                continue


def json_semrush(bodies, today):
    for d in _find(bodies, "/sensor/api/ranks/?category=null"):
        return _series([(r.get("date"), r.get("rank")) for r in d], today)
    return {"value": None}


def json_accuranker(bodies, today):
    for d in _find(bodies, "/api/grump"):
        pts = [(datetime.fromtimestamp(r["x"] / 1000, timezone.utc).date().isoformat(), r.get("y")) for r in d.get("data", [])]
        return _series(pts, today)
    return {"value": None}


def json_dataforseo(bodies, today):
    for d in _find(bodies, "admin-ajax.php"):
        if isinstance(d, list) and d and "main_metric" in d[0]:
            return _series([((r.get("date") or "")[:10], (r.get("main_metric") or {}).get("volatility")) for r in d], today)
    return {"value": None}


def json_cognitiveseo(bodies, today):
    for d in _find(bodies, "/signals/files/data-prod/"):
        return _series([(r.get("date"), r.get("r")) for r in d.get("data", [])], today)
    return {"value": None}


def json_awr(bodies, today):
    """apiEndpoint trả {details, body: {ngày: {ALL: số}}} cho biểu đồ 30 ngày (thang 0-10, vạch medium 4, high 7).
    Không dùng todayVolatility: đó là mức tăng giảm so với hôm trước, có thể âm."""
    for d in _find(bodies, "api.advancedwebranking.com"):
        msg = d.get("message") if isinstance(d, dict) else None
        if isinstance(msg, dict) and isinstance(msg.get("body"), dict):
            pts = [(day, (v or {}).get("ALL")) for day, v in msg["body"].items()]
            res = _series(pts, today)
            if res.get("value") is not None:
                return res
    return {"value": None}


JSON_PARSERS = {n[5:]: f for n, f in globals().items() if n.startswith("json_")}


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


def usable(t: dict) -> bool:
    return bool(t.get("json") or t.get("pattern") or t.get("label_pattern"))


NOISE = re.compile(r"sentry|cookielaw|cookieyes|cookiebot|onetrust|intercom|mixpanel|statcounter|growthbook|openai\.com|"
                   r"hubspot|hscollected|aimtell|sppopups|claydar|liadm|alocdn|ip-api|userway|awswaf|locales/|framer|"
                   r"google|doubleclick|affiliatebase|instatus|search-bar", re.I)

# Dữ liệu biểu đồ đang nằm trong trang (Highcharts, Chart.js, ApexCharts, ECharts): tên series, số điểm, vài điểm cuối
CHART_JS = r"""() => {
  const out = [], pt = p => Array.isArray(p) ? p.slice(0, 2) : (p && typeof p === 'object') ? [p.x ?? p.date ?? p.category ?? null, p.y ?? p.value ?? null] : [null, p];
  try { (window.Highcharts?.charts || []).filter(Boolean).forEach((c, i) => c.series.forEach(s => out.push({lib: 'highcharts', chart: i, name: s.name, n: s.points?.length ?? s.data.length,
     cats: (c.xAxis?.[0]?.categories || []).slice(-3), first: (s.options.data || []).slice(0, 2).map(pt), last: (s.options.data || []).slice(-3).map(pt)}))); } catch (e) {}
  try { Object.values(window.Chart?.instances || {}).forEach((c, i) => (c.data?.datasets || []).forEach(d => out.push({lib: 'chartjs', chart: i, name: d.label, n: d.data.length,
     cats: (c.data.labels || []).slice(-3), first: d.data.slice(0, 2).map(pt), last: d.data.slice(-3).map(pt)}))); } catch (e) {}
  try { (window.Apex?._chartInstances || []).forEach((c, i) => (c.chart?.w?.config?.series || []).forEach(s => out.push({lib: 'apex', chart: i, name: s.name, n: (s.data || []).length,
     cats: (c.chart.w.config.xaxis?.categories || []).slice(-3), first: (s.data || []).slice(0, 2).map(pt), last: (s.data || []).slice(-3).map(pt)}))); } catch (e) {}
  try { document.querySelectorAll('[_echarts_instance_]').forEach((el, i) => { const o = window.echarts?.getInstanceByDom(el)?.getOption(); (o?.series || []).forEach(s => out.push({lib: 'echarts', chart: i, name: s.name, n: (s.data || []).length,
     cats: ((o.xAxis || [])[0]?.data || []).slice(-3), first: (s.data || []).slice(0, 2).map(pt), last: (s.data || []).slice(-3).map(pt)})); }); } catch (e) {}
  out.push({svgPaths: document.querySelectorAll('svg path').length, canvases: document.querySelectorAll('canvas').length,
    scripts: [...document.scripts].filter(x => !x.src && /\d{4}-\d\d-\d\d/.test(x.textContent)).map(x => x.textContent.length)});
  return out;
}"""


def discover(t: dict, text: str, jsons: list[tuple[str, int, str]], charts=None) -> None:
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
    for url, size, head in [j for j in jsons if not NOISE.search(j[0])][:12]:
        print(f"     JSON {size:>7}B {url[:200]}")
        print(f"          {head[:400]!r}")
    for c in charts or []:
        print(f"     CHART {json.dumps(c, ensure_ascii=False, default=str)[:400]}")


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--discover", action="store_true", help="in chữ và JSON của trang để viết pattern")
    ap.add_argument("--only", help="chỉ chạy các id này, cách nhau dấu phẩy")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args(argv)
    from playwright.sync_api import sync_playwright

    cfg = fv.load_config()
    only = set(args.only.split(",")) if args.only else None
    if args.discover and only:  # dò được cả công cụ HTML tĩnh; "all" = mọi công cụ
        tools = [t for t in cfg["tools"] if "all" in only or t["id"] in only]
    else:
        tools = [t for t in cfg["tools"] if t.get("render") == "browser" and (not only or t["id"] in only)]
    now = datetime.now(timezone.utc)
    results: dict[str, dict] = {}
    with sync_playwright() as p:
        browser = p.chromium.launch(args=["--disable-blink-features=AutomationControlled"])
        ctx = browser.new_context(user_agent=fv.UA.split(" Serpbeat")[0], locale="en-US",
                                  viewport={"width": 1366, "height": 900}, timezone_id="UTC")
        for t in tools:
            jsons: list[tuple[str, int, str]] = []
            bodies: list[tuple[str, str]] = []
            page = ctx.new_page()

            def on_response(r, jsons=jsons, bodies=bodies):
                try:
                    if "json" in (r.headers.get("content-type") or "") and r.request.resource_type in ("xhr", "fetch"):
                        body = r.text()
                        jsons.append((r.url, len(body), body[:400]))
                        if len(body) < 5_000_000:  # body đầy đủ để hàm json_* đọc
                            bodies.append((r.url, body))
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
                res = {"value": None}
                if t.get("json"):
                    try:
                        res = JSON_PARSERS[t["json"]](bodies, now.date())
                    except Exception as e:  # noqa: BLE001
                        print(f"  {t['id']}: đọc JSON lỗi {e}")
                if res.get("value") is None:  # JSON hỏng/đổi thì thử regex trên chữ
                    res = parse_pattern(t, text, now.date()) | {k: v for k, v in res.items() if k == "history" and v}
                if res.get("value") is None and res.get("label") is None:
                    res["error"] = f"HTTP {status}, không tìm thấy số" if usable(t) else "chưa có cách đọc số"
                print(f"  {t['id']:<12} HTTP {status} text={len(text)} json={len(jsons)} "
                      f"value={res.get('value')} label={res.get('label')} history={len(res.get('history') or {})} "
                      f"{res.get('error') or ''}")
                if args.discover:
                    try:
                        charts = page.evaluate(CHART_JS)
                    except Exception as e:  # noqa: BLE001
                        charts = [{"error": str(e)[:100]}]
                    discover(t, text, jsons, charts)
            except Exception as e:  # noqa: BLE001
                res = {"value": None, "error": f"{type(e).__name__}: {str(e)[:120]}"}
                print(f"  {t['id']:<12} lỗi {res['error']}")
            finally:
                page.close()
            if usable(t):
                results[t["id"]] = res
        browser.close()
    if results and not args.dry_run:
        prev = store.load_json(fv.OUT, {})
        data = fv.merge(prev, cfg, results, None, now)
        data["fetched"] = prev.get("fetched")  # giữ mốc của bước HTML tĩnh
        store.write_json(fv.OUT, data)
    ok = sum(1 for r in results.values() if not r.get("error"))
    print(f"{ok}/{len(results)} công cụ có cách đọc số đọc được (trên {len(tools)} công cụ chạy trình duyệt).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
