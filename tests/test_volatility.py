from datetime import date, datetime, timezone

import fetch_volatility as fv

TODAY = date(2026, 12, 16)


def test_html_text_drops_scripts():
    t = fv.html_text("<div>Score <b>7.0</b>/10</div><script>var x=99/10</script><p>High</p>")
    assert "99" not in t and "7.0 /10" in t and "High" in t


def test_wireboard():
    src = ("<h2>Live Google SERP Volatility</h2><div><span>7.0</span>/10</div><span>High</span>"
           "<ol><li>1. Dec 15 <b>7.0</b></li><li>2. Dec 14 <b>5.5</b></li><li>31. Nov 15 <b>7.9</b></li></ol>")
    r = fv.parse_wireboard(fv.html_text(src), TODAY)
    assert r["value"] == 7.0
    assert r["history"] == {"2026-12-15": 7.0, "2026-12-14": 5.5, "2026-11-15": 7.9}


def test_keyword():
    src = ("<div class=score>36<span>/100</span></div><p>Normal volatility</p>"
           "<ul><li>Mon, Dec 14: 40/100 (Normal)</li><li>Tue, Dec 15: 36/100 (Normal)</li></ul>")
    r = fv.parse_keyword(fv.html_text(src), TODAY)
    assert r["value"] == 36
    assert r["history"] == {"2026-12-14": 40, "2026-12-15": 36}


def test_zutrix_table():
    src = ("<div>5.5<small>/10</small> High</div><table><tr><td>Dec 16, 2026 (live)</td><td>5.5</td></tr>"
           "<tr><td>Dec 15, 2026</td><td>5.4</td></tr><tr><td>Nov 16, 2026</td><td>7.2</td><td>Very high</td></tr></table>")
    r = fv.parse_zutrix(fv.html_text(src), TODAY)
    assert r["value"] == 5.5
    assert r["history"]["2026-12-15"] == 5.4 and r["history"]["2026-11-16"] == 7.2


def test_year_rollover():
    assert fv.resolve_day("Dec", "30", None, date(2027, 1, 2)) == date(2026, 12, 30)


def test_small_parsers():
    assert fv.parse_algoroo(fv.html_text("<p>Organic</p><b>1.46×</b> High <span>13 Dec 2026</span>"), TODAY) == {"value": 1.46, "date": "2026-12-13"}
    assert fv.parse_seranking(fv.html_text("<p>Overall Volatility Score</p><b>34.3</b>"), TODAY)["value"] == 34.3
    src = "<h3>Volatility</h3><b>0.65</b><span>26 Dec 2026</span><h3>Volatility</h3><b>0.72</b><span>26 Dec 2026</span>"
    assert fv.parse_mangools(fv.html_text(src), TODAY) == {"value": 0.65, "date": "2026-12-26"}
    assert fv.parse_mangools(fv.html_text("<a>SERP volatility is 0.65. Everything is in a normal range.</a>"), TODAY)["value"] == 0.65
    assert fv.parse_label_only(fv.html_text("<h3>Current Volatility</h3><b>High</b>"), TODAY)["label"] == "high"


def test_band():
    assert fv.band(7.0, [3, 5, 7.5]) == "high"
    assert fv.band(2, [3, 5, 7.5]) == "low"
    assert fv.band(None, [3]) is None


def test_merge_keeps_old_value_on_failure():
    cfg = {"history_days": 120, "tools": [{"id": "a", "name": "A", "url": "https://a", "parse": "keyword", "max": 100, "bands": [15, 50, 75]}]}
    now = datetime(2026, 12, 16, 3, tzinfo=timezone.utc)
    first = fv.merge({}, cfg, {"a": {"value": 36, "history": {"2026-12-15": 40}}}, None, now)
    assert first["tools"]["a"]["history"] == {"2026-12-15": 40, "2026-12-16": 36}
    assert first["tools"]["a"]["label"] == "normal"
    second = fv.merge(first, cfg, {"a": {"value": None, "error": "x"}},
                      [{"id": "s", "title": "December 2026 spam update", "start": "2026-12-08", "end": "2026-12-09"}], now)
    a = second["tools"]["a"]
    assert a["ok"] is False and a["value"] == 36 and a["history"]["2026-12-16"] == 36
    assert second["google_updates"][0]["title"] == "December 2026 spam update"


def test_gss_atom_span():
    t = "Incident began at 2026-12-08 00:29 and ended at 2026-12-09 04:45 (all times are US/Pacific)."
    assert fv._pac(*fv._BEGAN.search(t).groups()) == "2026-12-08"
    assert fv._pac(*fv._ENDED.search(t).groups()) == "2026-12-09"


def test_config_loads():
    cfg = fv.load_config()
    assert len(cfg["tools"]) == 17


def test_browser_pattern():
    import fetch_volatility_browser as fb
    t = {"pattern": r"Sensor\s*([\d.]+)", "max": 10, "label_pattern": r"(High|Low|Normal) range"}
    assert fb.parse_pattern(t, "Semrush Sensor 7.4\nHigh range", None) == {"value": 7.4, "label": "high"}
    assert fb.parse_pattern({"pattern": r"(\d+)°", "max": 100}, "Temperature 999°", None)["value"] is None


def test_browser_json_parsers():
    import json as j

    import fetch_volatility_browser as fb
    b = [("https://www.semrush.com/sensor/api/ranks/?category=null&db=US",
          j.dumps([{"date": "2026-12-14", "rank": 6.3}, {"date": "2026-12-15", "rank": 5.8}]))]
    r = fb.json_semrush(b, TODAY)
    assert r["value"] == 5.8 and r["date"] == "2026-12-15" and len(r["history"]) == 2
    b = [("https://www.accuranker.com/api/grump?code=&device=", j.dumps({"data": [{"x": 1797292800000.0, "y": 12.5}]}))]
    assert fb.json_accuranker(b, TODAY)["value"] == 12.5
    b = [("https://dataforseo.com/wp-admin/admin-ajax.php",
          j.dumps([{"date": "2026-12-15T00:00:00", "main_metric": {"volatility": 5.123}}]))]
    assert fb.json_dataforseo(b, TODAY)["history"] == {"2026-12-15": 5.12}
    b = [("https://cognitiveseo.com/signals/files/data-prod/a_0_50_5-i.json", j.dumps({"data": [{"date": "2026-12-15", "r": 82}]}))]
    assert fb.json_cognitiveseo(b, TODAY)["value"] == 82
    b = [("https://api.advancedwebranking.com/apiEndpoint", j.dumps({"code": 0, "message": j.dumps({"todayVolatility": -7.8})})),
         ("https://api.advancedwebranking.com/apiEndpoint", j.dumps({"code": 0, "message": {"details": {}, "body": {
             "2026-12-26": {"ALL": 1.17}, "2026-12-27": {"ALL": 1}}}}))]
    assert fb.json_awr(b, TODAY) == {"value": 1.0, "date": "2026-12-27", "history": {"2026-12-26": 1.17, "2026-12-27": 1.0}}


def test_browser_text_patterns():
    import fetch_volatility_browser as fb
    tools = {t["id"]: t for t in fv.load_config()["tools"]}
    cases = {"mozcast": ("126°\nWeather for Tuesday, Dec 15", 126), "similarweb": ("SERP Seismometer volatility score today is 56 (Dec 16)", 56),
             "serprecon": ("Volatility 23/100 · Dec 15, 2026", 23), "sistrix": ("Today’s SERP dynamics: 5,24 (increased)", 5.24),
             "dataforseo": ("SERP volatility for the last 30 days\n5.1 /10", 5.1)}
    for tid, (text, want) in cases.items():
        assert fb.parse_pattern(tools[tid], text, TODAY)["value"] == want, tid


def test_wireboard_backfill_fills_gaps_only():
    cfg = {"history_days": 120, "tools": [{"id": "moz", "name": "MozCast", "url": "https://m", "pattern": "x", "min": 50, "max": 140}]}
    prev = {"tools": {"moz": {"history": {"2026-12-16": 127.0}}}}
    now = datetime(2026, 12, 28, 1, tzinfo=timezone.utc)
    d = fv.merge(prev, cfg, {}, None, now, {"moz": {"2026-12-15": 125.0, "2026-12-16": 999.0}})
    assert d["tools"]["moz"]["history"] == {"2026-12-15": 125.0, "2026-12-16": 127.0}
    assert d["tools"]["moz"]["min"] == 50
