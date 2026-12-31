#!/usr/bin/env python3
"""Dò màu thương hiệu của từng nguồn tin (chỉ in ra log, không ghi file).

Mở trang chủ mỗi nguồn bằng Chromium, gom các ứng viên màu: <meta name="theme-color">, msapplication-TileColor,
mask-icon, theme_color trong manifest, và các màu "đậm" (độ bão hòa cao) xuất hiện nhiều nhất trên logo,
header, nút, link (tính theo diện tích). Người viết config chọn màu rồi ghi vào config/sources.yml (color:).

  python scripts/brand_colors.py
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent.parent

JS = r"""async () => {
  const meta = n => document.querySelector(`meta[name="${n}"]`)?.content || null;
  const out = {theme: meta('theme-color'), tile: meta('msapplication-TileColor'),
    mask: document.querySelector('link[rel="mask-icon"]')?.getAttribute('color') || null, manifest: null, colors: {}, logo: {}};
  const man = document.querySelector('link[rel="manifest"]')?.href;
  if (man) { try { const j = await (await fetch(man)).json(); out.manifest = j.theme_color || null; } catch (e) {} }
  const parse = c => { const m = c && c.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?/); return m && (m[4] === undefined || +m[4] > .5) ? [+m[1], +m[2], +m[3]] : null; };
  const hex = a => '#' + a.map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
  const sat = ([r, g, b]) => { const mx = Math.max(r, g, b), mn = Math.min(r, g, b); return mx === 0 ? 0 : (mx - mn) / mx; };
  const add = (bag, c, w) => { const a = parse(c); if (!a || sat(a) < .35 || Math.max(...a) < 60) return; const h = hex(a); bag[h] = (bag[h] || 0) + w; };
  const vis = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.top < 1400 ? r : null; };
  document.querySelectorAll('header *, nav *, button, a, [class*="btn"], [class*="logo"], [class*="Logo"], h1, h2').forEach(el => {
    const r = vis(el); if (!r) return; const cs = getComputedStyle(el), area = Math.min(r.width * r.height, 40000);
    add(out.colors, cs.backgroundColor, area); add(out.colors, cs.color, Math.min(area, 4000) * .5); add(out.colors, cs.borderTopColor, r.width);
  });
  document.querySelectorAll('[class*="logo" i] svg *, header svg *, a[href="/"] svg *').forEach(el => {
    const r = vis(el); if (!r) return; const cs = getComputedStyle(el); add(out.logo, cs.fill, r.width * r.height + 1); add(out.logo, cs.stroke, r.width + 1);
  });
  const top = o => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => `${k}:${Math.round(v)}`);
  out.colors = top(out.colors); out.logo = top(out.logo);
  out.logoImg = [...document.querySelectorAll('header img, [class*="logo" i] img')].slice(0, 2).map(i => i.currentSrc || i.src);
  return out;
}"""


def main() -> int:
    from playwright.sync_api import sync_playwright
    sources = yaml.safe_load(open(ROOT / "config" / "sources.yml", encoding="utf-8"))
    sources = sources if isinstance(sources, list) else sources.get("sources", [])
    with sync_playwright() as p:
        b = p.chromium.launch(args=["--disable-blink-features=AutomationControlled"])
        ctx = b.new_context(locale="en-US", viewport={"width": 1366, "height": 900},
                            user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36")
        for s in sources:
            url = s.get("home")
            if not url:
                continue
            page = ctx.new_page()
            try:
                r = page.goto(url, wait_until="domcontentloaded", timeout=40000)
                page.wait_for_timeout(4000)
                res = page.evaluate(JS)
                print(f"{s['id']:<10} HTTP {r.status if r else 0} {url}\n    {json.dumps(res, ensure_ascii=False)[:700]}")
            except Exception as e:  # noqa: BLE001
                print(f"{s['id']:<10} lỗi {type(e).__name__}: {str(e)[:150]}")
            finally:
                page.close()
        b.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
