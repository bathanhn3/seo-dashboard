from pathlib import Path

from sources.telegram import channel_of, fb_post, parse_page

FIX = Path(__file__).resolve().parent / "fixtures" / "feeds" / "nghienseo.html"


def test_parse_nghienseo_channel():
    res = parse_page(FIX.read_text(encoding="utf-8"), "nghienseoofficial")
    assert res.ok
    # bài chỉ có ảnh bị bỏ; mới nhất lên đầu
    assert [e["title"] for e in res.entries] == [
        "Bản tin SEO tuần 3 tháng 12/2026",
        "Bản tin SEO tuần 1 tháng 8/2026",
        "Cách dùng Google Search Console đúng chuẩn: Điều ít ai nói",
    ]
    newest, multi, tg_only = res.entries
    assert newest["link"] == "https://www.facebook.com/groups/nghienseo/posts/2045689582767701/"
    assert newest["published"] == "2026-12-14T02:10:02+00:00"
    assert "Spam Update đã rollout" in newest["summary"]
    assert "Link bài viết" not in newest["summary"] and "Link trên website" not in newest["summary"]
    assert multi["link"] == "https://www.facebook.com/groups/524057558264252/posts/1927014584635202/"
    assert tg_only["link"] == "https://t.me/nghienseoofficial/450"


def test_helpers():
    assert channel_of("https://t.me/s/nghienseoofficial") == "nghienseoofficial"
    assert channel_of("https://t.me/nghienseoofficial/12") == "nghienseoofficial"
    assert fb_post("https://www.facebook.com/groups/nghienseo/permalink/123/?comment_id=9") == \
        "https://www.facebook.com/groups/nghienseo/posts/123/"
    assert fb_post("https://www.facebook.com/somepage") is None


def test_not_public_channel():
    assert not parse_page("<html>Telegram: Contact @x</html>", "x").ok
