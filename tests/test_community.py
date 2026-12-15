from datetime import datetime, timezone

import pytest

import build_community as bc

CFG = bc.load_config(bc.ROOT)
T = bc.Tagger(CFG)
NOW = datetime(2026, 12, 30, tzinfo=timezone.utc)


@pytest.mark.parametrize("title,summary,groups,signals", [
    ("My Google Ads account got suspended for circumventing systems", "", {"ads-account", "media-buying"}, {"problem"}),
    ("Traffic dropped 60% after the December core update", "", {"traffic-drop"}, {"problem"}),
    ("Is parasite SEO still worth it in 2027?", "", {"parasite"}, {"idea"}),
    ("Digital PR vs guest posts", "", {"links"}, {"idea"}),
    ("TG accounts for sale", "", set(), {"promo"}),
    ("Is AI SEO a scam or people selling it wrong?", "", set(), {"idea"}),
    ("Pages not indexed", "Search Console says crawled, currently not indexed", {"indexing"}, {"problem"}),
])
def test_tagging(title, summary, groups, signals):
    g, s = T.tag(title, summary)
    assert set(g) == groups
    assert set(s) == signals


def item(i, title, days_ago, source="bhw"):
    ts = NOW.timestamp() - days_ago * 86400
    p = datetime.fromtimestamp(ts, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    return {"id": f"id{i}", "title": title, "url": f"https://x/{i}", "source": source, "published": p,
            "fetched": "2026-11-01T00:00:00Z", "summary": "", "tags": []}


def test_build_trend_and_rising():
    items = [item(i, "Lost traffic after spam update, parasite pages hit", 1 + i * 0.1) for i in range(5)]
    items += [item(10, "Guest post prices", 9), item(11, "Old news", 2, source="sej"),
              item(12, "Cheap backlinks for sale", 1)]
    news = {"sources": {"bhw": {"name": "BHW", "kind": "forum"}, "sej": {"name": "SEJ", "kind": "news"}}, "items": items}
    d = bc.build(news, CFG, NOW)
    assert {i["source"] for i in d["items"]} == {"bhw"}
    assert d["trend"]["traffic-drop"]["now"] == 5
    assert d["trend"]["links"] == {"now": 0, "prev": 1, "weeks": [0] * 6 + [1, 0]}  # rao vặt không tính
    assert d["totals"]["weeks"][-1] == 5
    assert any("spam update" == r["term"] or "parasite pages" == r["term"] for r in d["rising"])


def test_rising_needs_history():
    assert bc.full_weeks("2026-12-25T00:00:00Z", NOW) == 0
    assert bc.full_weeks("2026-11-01T00:00:00Z", NOW) == 4
