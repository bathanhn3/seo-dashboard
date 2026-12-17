"""Đọc trang web công khai của kênh Telegram (t.me/s/<kênh>), không cần đăng nhập.

Dùng cho Nghiện SEO: ban quản trị group Facebook facebook.com/groups/nghienseo chia sẻ bài lên
kênh "Nghiện SEO Announcement" (t.me/s/nghienseoofficial), kèm dòng "Link bài viết trên Facebook".
Mỗi bài thành một mục: link = bài trong group Facebook nếu có, không thì link bài Telegram.
Cùng cách tách bài với Apps Script ghi vào Sheet AGrowth (scripts/apps-script/NghienSeo.gs).
"""
from __future__ import annotations

import html as htmllib
import re

import requests

from sources.rss import TIMEOUT, USER_AGENT, FetchResult, looks_like_challenge

_FB_POST = re.compile(r"facebook\.com/groups/([^/?#]+)/(?:posts|permalink)/(\d+)")
_FB_MULTI = re.compile(r"facebook\.com/groups/([^/?#]+)/?\?[^#]*multi_permalinks=(\d+)")
_LINK_LINE = re.compile(r"^Link (trên website|bài viết trên Facebook)", re.I)


def channel_of(url: str) -> str:
    m = re.search(r"t\.me/(?:s/)?([A-Za-z0-9_]+)", url)
    return m.group(1) if m else ""


def fb_post(href: str) -> str | None:
    m = _FB_POST.search(href) or _FB_MULTI.search(href)
    return f"https://www.facebook.com/groups/{m.group(1)}/posts/{m.group(2)}/" if m else None


def _strip_lead(s: str) -> str:
    """Bỏ emoji/ký hiệu ở đầu dòng (💢💢, 🔥, 🔗...)."""
    i = 0
    while i < len(s) and not (s[i].isalnum()):
        i += 1
    return s[i:]


def parse_page(text: str, channel: str) -> FetchResult:
    if looks_like_challenge(text.encode("utf-8", "replace")):
        return FetchResult(ok=False, error="blocked: challenge page")
    chunks = text.split(f'data-post="{channel}/')[1:]
    if not chunks:
        return FetchResult(ok=False, error="telegram_no_posts: kênh không công khai hoặc đổi giao diện")
    entries = []
    for c in chunks:
        m = re.match(r"(\d+)\"", c)
        if not m:
            continue
        tg_url = f"https://t.me/{channel}/{m.group(1)}"
        dt = re.search(r'<time datetime="([^"]+)"', c)
        body = ""
        s = c.find("tgme_widget_message_text")
        if s >= 0:
            start = c.find(">", s) + 1
            end = c.find('<div class="tgme_widget_message_footer', start)
            body = c[start:end if end >= 0 else len(c)]
        hrefs = [htmllib.unescape(h) for h in re.findall(r'href="([^"]+)"', body)]
        fb = next((u for u in map(fb_post, hrefs) if u), None)
        plain = htmllib.unescape(re.sub(r"<[^>]+>", "", re.sub(r"<br\s*/?>", "\n", body)))
        lines = [ln.strip() for ln in plain.split("\n") if ln.strip()]
        title = _strip_lead(lines[0]).strip() if lines else ""
        rest = " ".join(ln for ln in lines[1:] if not _LINK_LINE.match(_strip_lead(ln)))
        if not title:
            continue  # bài chỉ có ảnh/video, không có chữ
        if len(title) > 140:
            rest, title = title + " " + rest, title[:120].rsplit(" ", 1)[0] + "…"
        entries.append({
            "title": title,
            "link": fb or tg_url,
            "published": dt.group(1) if dt else None,
            "summary": re.sub(r"\s+", " ", rest).strip(),
            "author": None,
        })
    entries.reverse()  # trang t.me xếp cũ -> mới; đưa bài mới lên trước như RSS
    if not entries:
        return FetchResult(ok=False, error="telegram_no_text_posts")
    return FetchResult(ok=True, entries=entries)


def fetch(url: str, session=None) -> FetchResult:
    channel = channel_of(url)
    if not channel:
        return FetchResult(ok=False, error=f"bad_telegram_url: {url}")
    s = session or requests
    try:
        r = s.get(f"https://t.me/s/{channel}", headers={"User-Agent": USER_AGENT}, timeout=TIMEOUT,
                  allow_redirects=False)
    except requests.RequestException as e:
        return FetchResult(ok=False, error=f"network: {type(e).__name__}"[:300])
    if r.status_code in (301, 302):
        return FetchResult(ok=False, http=r.status_code, error="telegram_not_public: t.me/s chuyển hướng (kênh không bật xem trước)")
    if r.status_code != 200:
        return FetchResult(ok=False, http=r.status_code, error=f"http_{r.status_code}")
    r.encoding = "utf-8"
    res = parse_page(r.text, channel)
    res.http = 200
    return res
