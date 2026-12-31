/* Serpbeat – trang Cộng đồng: đọc data/community.json (do scripts/build_community.py dựng) rồi vẽ xu hướng,
   bộ lọc và danh sách thread. Không thư viện ngoài, mọi chuỗi từ dữ liệu đi qua esc().
   "Ý tưởng đã lưu" chỉ nằm trong localStorage của trình duyệt (site công khai, không ghi đi đâu). */
(function () {
"use strict";
const TZ = "Asia/Bangkok", PAGE = 30, STALE_HOURS = 4, IDEAS_KEY = "serpbeat-ideas";
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const safeUrl = u => /^https?:\/\//i.test(u || "") ? u : "#";
const ext = u => `href="${esc(safeUrl(u))}" target="_blank" rel="noopener noreferrer"`;
const RD = '<span class="sr"> (đọc ngay trên trang)</span>';
const ARR = '<span class="arr" aria-hidden="true"><i>↗</i><i>↗</i></span>';
const X = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
const motion = () => document.documentElement.classList.contains("anim");
const fold = s => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();
function foldMap(s) {
  let out = ""; const map = [];
  for (let i = 0; i < s.length;) { const ch = String.fromCodePoint(s.codePointAt(i)), f = fold(ch); for (let k = 0; k < f.length; k++) map.push(i); out += f; i += ch.length; }
  map.push(s.length); return {out, map};
}

/* ---------- Sáng/tối: cùng khoá localStorage với trang tin ---------- */
const ICON = {
  auto: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/></svg>',
  light: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/></svg>',
  dark: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>'
};
const TNAME = {auto: "Tự động", light: "Sáng", dark: "Tối"}, TNEXT = {auto: "light", light: "dark", dark: "auto"};
let theme = "auto";
try { theme = localStorage.getItem("seo-theme") || "auto"; } catch (e) {}
if (!ICON[theme]) theme = "auto";
function applyTheme() {
  if (theme === "auto") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.dataset.theme = theme;
  const b = $("theme"), nx = TNAME[TNEXT[theme]];
  b.innerHTML = ICON[theme] + `<span class="tlabel">${TNAME[theme]}</span>`;
  b.title = `Đang dùng: ${TNAME[theme]}. Bấm để chuyển sang: ${nx}`;
  b.setAttribute("aria-label", `Chế độ hiển thị: ${TNAME[theme]}. Bấm để chuyển sang ${nx}`);
}
function setupTheme() {
  applyTheme();
  $("theme").addEventListener("click", () => {
    theme = TNEXT[theme];
    try { localStorage.setItem("seo-theme", theme); } catch (e) {}
    const de = document.documentElement;
    if (!document.startViewTransition || !motion()) return applyTheme();
    const r = $("theme").getBoundingClientRect();
    de.style.setProperty("--tx", r.left + r.width / 2 + "px");
    de.style.setProperty("--ty", r.top + r.height / 2 + "px");
    de.classList.add("vt-theme");
    document.startViewTransition(applyTheme).finished.finally(() => de.classList.remove("vt-theme"));
  });
}

/* ---------- Ý tưởng đã lưu ---------- */
function loadIdeas() { try { const a = JSON.parse(localStorage.getItem(IDEAS_KEY) || "[]"); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
function saveIdeas(a) { try { localStorage.setItem(IDEAS_KEY, JSON.stringify(a)); } catch (e) {} }

async function getJSON(url, fallback) {
  try {
    const r = await fetch(url, {cache: "no-cache"});
    if (!r.ok) throw new Error("HTTP " + r.status);
    return await r.json();
  } catch (e) {
    if (fallback !== undefined) return fallback;
    throw e;
  }
}
let started = false;
async function load() {
  const d = document.body.dataset;
  let CM, STATUS;
  try {
    [CM, STATUS] = await Promise.all([getJSON(d.community), getJSON(d.status, {sources: {}})]);
  } catch (e) {
    $("feed").setAttribute("aria-busy", "false");
    $("feed").innerHTML = `<div class="loaderr" role="alert"><b>Không tải được dữ liệu cộng đồng</b><p>Có thể mạng đang chập chờn hoặc trang đang được cập nhật (${esc(e.message)}).</p><button type="button" class="chip" id="retry">Thử lại</button></div>`;
    $("updated").innerHTML = '<span class="live warn" aria-hidden="true"></span>Không tải được dữ liệu';
    $("retry").addEventListener("click", () => location.reload());
    return;
  }
  if (started) return;
  started = true;
  start(CM || {}, STATUS || {sources: {}});
}

function start(CM, STATUS) {
  const NOW = Date.now();
  const SRC = CM.sources || {}, SRCK = Object.keys(SRC);
  const GROUPS = CM.groups || [], GNAME = Object.fromEntries(GROUPS.map(g => [g.id, g.name]));
  const SIG = CM.signals || {}, TREND = CM.trend || {};
  const ALL = (CM.items || []).slice().sort((a, b) => b.published.localeCompare(a.published));
  ALL.forEach(n => { n.groups = n.groups || []; n.signals = n.signals || []; n._f = fold(n.title + " " + (n.summary || "")); });
  const BY_ID = new Map(ALL.map(n => [n.id, n]));
  const hrs = iso => (NOW - Date.parse(iso)) / 36e5;
  const fDM = new Intl.DateTimeFormat("en-GB", {timeZone: TZ, day: "2-digit", month: "2-digit"});
  const fDay = t => { const p = Object.fromEntries(fDM.formatToParts(t).map(x => [x.type, x.value])); return p.day + "/" + p.month; };
  const fFull = new Intl.DateTimeFormat("vi-VN", {timeZone: TZ, hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit", year: "numeric"});
  const fKey = new Intl.DateTimeFormat("en-CA", {timeZone: TZ});
  const dayKey = t => Date.parse(fKey.format(t));
  function rel(iso) {
    const h = hrs(iso);
    if (h < 1) return Math.max(1, Math.round(h * 60)) + " phút trước";
    if (h < 24) return Math.round(h) + " giờ trước";
    const dd = Math.round((dayKey(NOW) - dayKey(Date.parse(iso))) / 864e5);
    return dd <= 1 ? "Hôm qua" : dd + " ngày trước";
  }
  const srcName = k => SRC[k]?.name || k;
  const srcTag = k => `<span class="srcb" data-src="${esc(k)}">${esc(srcName(k))}</span>`;
  const sigName = k => SIG[k]?.name || k;
  const SIGS = [["", "Tất cả"], ["problem", sigName("problem")], ["idea", sigName("idea")]];
  const DAYS = [[7, "7 ngày"], [30, "30 ngày"], [90, "90 ngày"]];
  const SINCE = CM.since ? Date.parse(CM.since) : 0;
  /* So sánh tuần trước chỉ có nghĩa khi đã theo dõi đủ 14 ngày */
  const canCompare = SINCE && NOW - SINCE >= 14 * 864e5;

  const P = new URLSearchParams(location.search);
  const st = {
    groups: new Set((P.get("g") || "").split(",").filter(g => GNAME[g] || g === "none")),
    sig: ["problem", "idea"].includes(P.get("sig")) ? P.get("sig") : "",
    days: [7, 30, 90].includes(+P.get("d")) ? +P.get("d") : 30,
    srcs: new Set(P.has("src") ? P.get("src").split(",").filter(k => SRC[k]) : SRCK),
    q: P.get("q") || "",
    promo: P.get("promo") === "1",
    shown: PAGE
  };
  $("q").value = st.q; $("promo").checked = st.promo;
  function saveUrl() {
    const p = new URLSearchParams();
    if (st.groups.size) p.set("g", [...st.groups].join(","));
    if (st.sig) p.set("sig", st.sig);
    if (st.days !== 30) p.set("d", st.days);
    if (st.srcs.size !== SRCK.length) p.set("src", [...st.srcs].join(","));
    if (st.q) p.set("q", st.q);
    if (st.promo) p.set("promo", "1");
    try { history.replaceState(null, "", (p.toString() ? "?" + p : location.pathname) + location.hash); } catch (e) {}
  }

  /* Dòng cập nhật */
  const last = STATUS.last_run || CM.updated_at;
  const stale = last ? hrs(last) > STALE_HOURS : true;
  const errs = SRCK.filter(k => { const s = (STATUS.sources || {})[k]; return s && (!s.ok || s.stale); });
  $("updated").innerHTML = `<span class="live${errs.length || stale ? " warn" : ""}" aria-hidden="true"></span>`
    + (last ? `Cập nhật lúc ${esc(fFull.format(Date.parse(last)))} (giờ VN)` : "Chưa có lần cập nhật nào")
    + (SINCE ? ` · Theo dõi từ ${esc(fDay(SINCE))}` : "")
    + (errs.length ? ` · <b>${errs.map(srcName).map(esc).join(", ")} đang lỗi</b>` : "");
  $("today").textContent = new Intl.DateTimeFormat("vi-VN", {timeZone: TZ, weekday: "long", day: "2-digit", month: "2-digit", year: "numeric"}).format(NOW) + " · Cộng đồng";

  /* Số liệu nhanh (7 ngày, không tính rao vặt) */
  const tot = CM.totals || {}, wk = tot.weeks || [], s7 = tot.signals_7d || {};
  const hottest = GROUPS.map(g => [g, TREND[g.id] || {now: 0, prev: 0}]).filter(([, t]) => t.now > 0)
    .sort((a, b) => (canCompare ? (b[1].now - b[1].prev) - (a[1].now - a[1].prev) : 0) || b[1].now - a[1].now)[0];
  const stats = [[wk[wk.length - 1] || 0, "thread trong 7 ngày"], [s7.problem || 0, "vấn đề khách hàng"], [s7.idea || 0, "câu hỏi, ý tưởng content"]];
  $("stats").innerHTML = stats.map(([v, l]) => `<div><dt>${l}</dt><dd data-n="${v}">${v}</dd></div>`).join("")
    + `<div class="hotg"><dt>${canCompare ? "nhóm tăng mạnh nhất" : "nhóm nhiều thread nhất"}</dt><dd>${hottest ? esc(hottest[0].name) : "–"}</dd></div>`;
  if (motion()) {
    const dd = [...$("stats").querySelectorAll("dd[data-n]")], t0 = performance.now(), D = 1400;
    dd.forEach(d => { d.textContent = "0"; });
    const step = t => { const k = Math.min(1, (t - t0) / D), e = 1 - Math.pow(1 - k, 4); dd.forEach(d => { d.textContent = Math.round(d.dataset.n * e); }); if (k < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  }

  /* Thẻ xu hướng: số 7 ngày, chênh lệch với tuần trước, biểu đồ cột 8 tuần (SVG, không cần style nội tuyến) */
  function spark(weeks) {
    const W = 120, H = 32, n = weeks.length || 1, bw = W / n, mx = Math.max(1, ...weeks);
    return `<svg class="spark" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true">${weeks.map((v, i) => {
      const h = v ? Math.max(2, v / mx * (H - 2)) : 1;
      return `<rect x="${(i * bw + 1).toFixed(1)}" y="${(H - h).toFixed(1)}" width="${(bw - 2).toFixed(1)}" height="${h.toFixed(1)}" rx="1.5"${i === n - 1 ? ' class="cur"' : ""}/>`;
    }).join("")}</svg>`;
  }
  function delta(t) {
    if (!canCompare) return '<span class="dl na">chưa đủ 2 tuần để so</span>';
    const d = t.now - t.prev;
    if (!t.prev) return t.now ? `<span class="dl up">mới, tuần trước 0</span>` : '<span class="dl na">không đổi</span>';
    const pc = Math.round(d / t.prev * 100);
    return d === 0 ? '<span class="dl na">không đổi</span>'
      : `<span class="dl ${d > 0 ? "up" : "down"}">${d > 0 ? "▲" : "▼"} ${Math.abs(pc)}%<span class="sr"> so với tuần trước (${t.prev})</span></span>`;
  }
  const order = GROUPS.slice().sort((a, b) => (TREND[b.id]?.now || 0) - (TREND[a.id]?.now || 0));
  $("tgrid").innerHTML = order.map((g, i) => {
    const t = TREND[g.id] || {now: 0, prev: 0, weeks: []};
    return `<button type="button" class="tcard" data-g="${esc(g.id)}" aria-pressed="false" data-reveal data-i="${i}">
<span class="tn">${esc(g.name)}</span>
<span class="tv"><b>${t.now}</b><small> thread</small></span>
${delta(t)}${spark(t.weeks || [])}
<span class="td">${esc(g.desc)}</span></button>`;
  }).join("");
  const R = CM.rising || [];
  $("rising").innerHTML = `<h3>Cụm từ nổi lên trong tiêu đề <span>7 ngày qua so với trung bình các tuần trước</span></h3>`
    + (R.length ? `<div class="chips">${R.map(r => `<button type="button" class="chip rterm" data-term="${esc(r.term)}" title="${r.now} thread tuần này, trung bình ${r.avg}/tuần trước đó">${esc(r.term)} <b>${r.now}</b></button>`).join("")}</div>`
      : `<p class="sub">${canCompare ? "Tuần này chưa có cụm từ nào tăng rõ rệt." : "Cần ít nhất 2 tuần dữ liệu. Phần này sẽ tự hiện khi đủ."}</p>`);

  /* Bộ lọc */
  $("sigs").innerHTML = SIGS.map(([v, l]) => `<button type="button" class="chip" data-sig="${v}" aria-pressed="false"${SIG[v]?.desc ? ` title="${esc(SIG[v].desc)}"` : ""}>${esc(l)}</button>`).join("");
  $("grps").innerHTML = [["", "Tất cả"], ...GROUPS.map(g => [g.id, g.name]), ["none", "Chưa xếp nhóm"]]
    .map(([v, l]) => `<button type="button" class="chip" data-g="${esc(v)}" aria-pressed="false">${esc(l)}</button>`).join("");
  $("days").innerHTML = DAYS.map(([v, l]) => `<button type="button" class="chip" data-days="${v}" aria-pressed="false">${l}</button>`).join("");
  $("srcs").innerHTML = SRCK.map(k => `<label><input type="checkbox" value="${esc(k)}"><span>${esc(SRC[k].name)}</span><em><span class="sr">, </span>${ALL.filter(n => n.source === k).length}<span class="sr"> thread</span></em></label>`).join("");

  /* Ý tưởng đã lưu */
  let IDEAS = loadIdeas(), started2 = false;
  const isSaved = id => IDEAS.some(x => x.id === id);
  function renderIdeas() {
    $("icount").textContent = IDEAS.length ? `(${IDEAS.length})` : "";
    $("ilist").innerHTML = IDEAS.map(x => `<li><a ${ext(x.url)}>${esc(x.title)}<span class="sr"> (mở tab mới)</span></a><small>${esc(srcName(x.source))} · ${esc(x.groups.map(g => GNAME[g] || g).join(", ") || "Chưa xếp nhóm")}</small><button type="button" class="irm" data-unsave="${esc(x.id)}" aria-label="Bỏ lưu: ${esc(x.title)}">${X}</button></li>`).join("");
    $("iact").hidden = !IDEAS.length;
    $("inote").hidden = IDEAS.length > 0;
    if (started2) syncControls();
  }
  function toggleIdea(id) {
    if (isSaved(id)) IDEAS = IDEAS.filter(x => x.id !== id);
    else {
      const n = BY_ID.get(id); if (!n) return;
      IDEAS.unshift({id: n.id, title: n.title, url: n.url, source: n.source, published: n.published, groups: n.groups, signals: n.signals, saved_at: new Date().toISOString()});
    }
    saveIdeas(IDEAS); renderIdeas();
    document.querySelectorAll(`[data-save="${CSS.escape(id)}"]`).forEach(b => { const on = isSaved(id); b.setAttribute("aria-pressed", on); b.querySelector(".st").textContent = on ? "★" : "☆"; b.querySelector(".sl").textContent = on ? "Đã lưu" : "Lưu ý tưởng"; });
  }
  function exportCsv() {
    const q = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const rows = [["Tiêu đề", "Link", "Diễn đàn", "Nhóm", "Loại", "Ngày đăng", "Ngày lưu"]].concat(IDEAS.map(x => [
      x.title, x.url, srcName(x.source), x.groups.map(g => GNAME[g] || g).join("; "), x.signals.map(sigName).join("; "),
      fFull.format(Date.parse(x.published)), fFull.format(Date.parse(x.saved_at))]));
    /* BOM để Excel đọc đúng tiếng Việt */
    const blob = new Blob(["﻿" + rows.map(r => r.map(q).join(",")).join("\r\n")], {type: "text/csv;charset=utf-8"});
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = `serpbeat-y-tuong-${fKey.format(NOW)}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  let qf = fold(st.q.trim());
  function hl(s) {
    s = String(s ?? "");
    if (!qf) return esc(s);
    const {out, map} = foldMap(s); let r = "", lastI = 0, i = 0;
    while ((i = out.indexOf(qf, i)) !== -1) { const a = map[i], b = map[i + qf.length]; if (a >= lastI) { r += esc(s.slice(lastI, a)) + "<mark>" + esc(s.slice(a, b)) + "</mark>"; lastI = b; } i += qf.length; }
    return r + esc(s.slice(lastI));
  }
  function card(n) {
    const t = Date.parse(n.published), saved = isSaved(n.id);
    const sl = n.signals.map(s => `<span class="label sig-${esc(s)}">${esc(sigName(s))}</span>`).join("");
    return `<article class="item${n.signals.includes("problem") ? " prob" : ""}" data-reveal>
<div class="date"><b>${esc(fDay(t))}</b>${esc(rel(n.published))}</div>
<div><div class="tags">${sl}${n.groups.map(g => `<button type="button" class="tag" data-g="${esc(g)}" aria-pressed="${st.groups.has(g)}"><span class="sr">Lọc nhóm </span>${esc(GNAME[g] || g)}</button>`).join("")}</div>
<h3><a ${ext(n.url)} data-read="${esc(n.id)}">${hl(n.title)}${RD}</a></h3>
${n.summary ? `<p>${hl(n.summary)}</p>` : ""}
<div class="by">${srcTag(n.source)}${n.author ? `<span class="au">${esc(n.author)}</span>` : ""}<a ${ext(n.url)} tabindex="-1" aria-hidden="true">Mở thread ${ARR}</a>
<button type="button" class="save" data-save="${esc(n.id)}" aria-pressed="${saved}"><span class="st" aria-hidden="true">${saved ? "★" : "☆"}</span><span class="sl">${saved ? "Đã lưu" : "Lưu ý tưởng"}</span></button></div>
</div></article>`;
  }

  function syncControls() {
    document.querySelectorAll("#grps [data-g]").forEach(b => { const g = b.dataset.g, on = g ? st.groups.has(g) : !st.groups.size; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
    /* Thẻ xu hướng dùng aria-pressed (class "on" đã dành cho hiệu ứng xuất hiện khi cuộn) */
    document.querySelectorAll("#tgrid [data-g]").forEach(b => b.setAttribute("aria-pressed", st.groups.has(b.dataset.g)));
    document.querySelectorAll("#sigs [data-sig]").forEach(b => { const on = st.sig === b.dataset.sig; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
    document.querySelectorAll("#days [data-days]").forEach(b => { const on = st.days === +b.dataset.days; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
    document.querySelectorAll("#srcs input").forEach(i => { i.checked = st.srcs.has(i.value); });
    $("qclear").hidden = !st.q;
    const n = st.groups.size + (st.sig ? 1 : 0) + (st.srcs.size !== SRCK.length ? 1 : 0) + (st.days !== 30 ? 1 : 0) + (st.promo ? 1 : 0);
    $("ftlabel").textContent = (n ? `Bộ lọc (đang bật ${n})` : "Bộ lọc") + (IDEAS.length ? ` · ${IDEAS.length} ý tưởng đã lưu` : "");
  }
  const match = n => (!st.groups.size || n.groups.some(g => st.groups.has(g)) || (st.groups.has("none") && !n.groups.length))
    && (!st.sig || n.signals.includes(st.sig)) && st.srcs.has(n.source) && hrs(n.published) <= st.days * 24
    && (st.promo || !n.signals.includes("promo")) && (!qf || n._f.includes(qf));
  let liveT, first = true, curList = [];
  function renderList() {
    qf = fold(st.q.trim());
    const list = ALL.filter(match);
    curList = list;
    const gn = [...st.groups].map(g => g === "none" ? "Chưa xếp nhóm" : GNAME[g]);
    $("fh").textContent = (st.sig ? sigName(st.sig) : "Thread mới nhất") + (gn.length === 1 ? ` · ${gn[0]}` : gn.length > 1 ? ` · ${gn.length} nhóm` : "");
    const msg = `${list.length} thread trong ${st.days} ngày` + (st.q ? ` khớp “${st.q}”` : "");
    const c = $("count");
    if (c.textContent !== msg) { c.textContent = msg; c.classList.remove("bump"); void c.offsetWidth; c.classList.add("bump"); }
    const pills = [];
    st.groups.forEach(g => pills.push(["g:" + g, "Nhóm: " + (g === "none" ? "Chưa xếp nhóm" : GNAME[g])]));
    if (st.sig) pills.push(["sig", "Loại: " + sigName(st.sig)]);
    if (st.q) pills.push(["q", `Từ khoá: “${st.q}”`]);
    if (st.srcs.size !== SRCK.length) pills.push(["src", `Diễn đàn: ${st.srcs.size}/${SRCK.length}`]);
    if (st.promo) pills.push(["promo", "Có bài rao vặt"]);
    $("active").hidden = !pills.length;
    $("active").innerHTML = pills.length ? `<span>Đang lọc:</span>${pills.map(([k, l]) => `<button type="button" class="pill" data-clear="${esc(k)}" aria-label="Bỏ lọc ${esc(l)}">${esc(l)}${X}</button>`).join("")}${pills.length > 1 ? '<button type="button" class="linkbtn" data-clear="all">Xoá tất cả</button>' : ""}` : "";
    $("feed").setAttribute("aria-busy", "false");
    $("feed").innerHTML = list.length ? list.slice(0, st.shown).map(card).join("")
      : !ALL.length ? '<div class="empty"><p>Chưa có thread nào. Dữ liệu sẽ có sau lần chạy tự động kế tiếp.</p></div>'
      : `<div class="empty"><p>Không có thread nào khớp bộ lọc hiện tại.${st.days < 90 ? " Thử mở rộng thời gian lên 90 ngày." : ""}</p><button type="button" class="chip" data-clear="all">Xoá bộ lọc</button></div>`;
    const left = list.length - st.shown;
    $("moreBtn").hidden = left <= 0;
    if (left > 0) $("moreBtn").textContent = `Xem thêm ${Math.min(PAGE, left)} thread (còn ${left})`;
    $("fapply").textContent = list.length ? `Xem ${list.length} thread` : "Đóng bộ lọc";
    if (!first) { clearTimeout(liveT); liveT = setTimeout(() => { $("live").textContent = msg; }, 800); }
    first = false;
    saveUrl();
    observeReveal($("feed"));
  }
  function render() { syncControls(); renderList(); }
  function goList() {
    const h = $("fh"); h.focus({preventScroll: true});
    const r = h.getBoundingClientRect();
    if (r.top < 80 || r.bottom > innerHeight) h.scrollIntoView({behavior: motion() ? "smooth" : "auto", block: "start"});
  }
  const panel = open => { $("aside").classList.toggle("fopen", open); $("ftoggle").setAttribute("aria-expanded", open); };
  function clearF(k) {
    if (k === "all") { st.groups.clear(); st.sig = ""; st.q = ""; $("q").value = ""; st.srcs = new Set(SRCK); st.promo = false; $("promo").checked = false; }
    if (k.startsWith("g:")) st.groups.delete(k.slice(2));
    if (k === "sig") st.sig = "";
    if (k === "q") { st.q = ""; $("q").value = ""; }
    if (k === "src") st.srcs = new Set(SRCK);
    if (k === "promo") { st.promo = false; $("promo").checked = false; }
    st.shown = PAGE; render();
  }

  if (window.SerpReader) SerpReader.init({
    proxy: document.body.dataset.readerProxy || "",
    srcName,
    fmt: iso => fFull.format(Date.parse(iso)),
    list: () => curList
  });
  document.addEventListener("click", e => {
    const rd = e.target.closest("a[data-read]");
    if (rd && window.SerpReader && e.button === 0 && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) {
      const n = BY_ID.get(rd.dataset.read);
      if (n) { e.preventDefault(); SerpReader.open(n); return; }
    }
    const sv = e.target.closest("[data-save]");
    if (sv) { toggleIdea(sv.dataset.save); return; }
    const un = e.target.closest("[data-unsave]");
    if (un) {
      const idx = [...$("ilist").children].indexOf(un.closest("li"));
      toggleIdea(un.dataset.unsave);
      const btns = $("ilist").querySelectorAll(".irm");
      if (btns.length) btns[Math.min(idx, btns.length - 1)].focus();
      else { $("ih").setAttribute("tabindex", "-1"); $("ih").focus(); }
      return;
    }
    const g = e.target.closest("[data-g]");
    if (g) {
      const v = g.dataset.g;
      if (!v) st.groups.clear(); else if (st.groups.has(v)) st.groups.delete(v); else st.groups.add(v);
      st.shown = PAGE; render();
      if (!g.closest("aside")) goList();
      return;
    }
    const sg = e.target.closest("[data-sig]");
    if (sg) { st.sig = sg.dataset.sig; st.shown = PAGE; render(); return; }
    const dy = e.target.closest("[data-days]");
    if (dy) { st.days = +dy.dataset.days; st.shown = PAGE; render(); return; }
    const rt = e.target.closest("[data-term]");
    if (rt) { st.q = rt.dataset.term; $("q").value = st.q; st.days = 7; st.shown = PAGE; render(); goList(); return; }
    const c = e.target.closest("[data-clear]");
    if (c) {
      const inActive = !!c.closest("#active"), idx = inActive ? [...$("active").querySelectorAll("button")].indexOf(c) : -1;
      clearF(c.dataset.clear);
      const rest = [...$("active").querySelectorAll("button")];
      (inActive && rest.length ? rest[Math.min(idx, rest.length - 1)] : $("fh")).focus();
    }
  });
  $("moreBtn").addEventListener("click", () => { const prev = st.shown; st.shown += PAGE; renderList(); $("feed").querySelectorAll("article h3 a")[prev]?.focus(); });
  $("srcs").addEventListener("change", e => { e.target.checked ? st.srcs.add(e.target.value) : st.srcs.delete(e.target.value); st.shown = PAGE; render(); });
  $("promo").addEventListener("change", e => { st.promo = e.target.checked; st.shown = PAGE; render(); });
  $("q").addEventListener("input", e => { st.q = e.target.value.trim(); st.shown = PAGE; $("qclear").hidden = !st.q; renderList(); });
  $("q").addEventListener("keydown", e => { if (e.key === "Escape" && st.q) { clearF("q"); e.stopPropagation(); } });
  $("qclear").addEventListener("click", () => { clearF("q"); $("q").focus(); });
  $("ftoggle").addEventListener("click", () => panel(!$("aside").classList.contains("fopen")));
  $("fapply").addEventListener("click", () => { panel(false); goList(); });
  $("icsv").addEventListener("click", exportCsv);
  $("iclear").addEventListener("click", () => {
    if ($("iclear").dataset.confirm !== "1") { $("iclear").dataset.confirm = "1"; $("iclear").textContent = "Bấm lần nữa để xoá"; setTimeout(() => { delete $("iclear").dataset.confirm; $("iclear").textContent = "Xoá hết"; }, 3000); return; }
    IDEAS = []; saveIdeas(IDEAS); renderIdeas(); delete $("iclear").dataset.confirm; $("iclear").textContent = "Xoá hết";
    document.querySelectorAll("[data-save]").forEach(b => { b.setAttribute("aria-pressed", "false"); b.querySelector(".st").textContent = "☆"; b.querySelector(".sl").textContent = "Lưu ý tưởng"; });
    $("ih").setAttribute("tabindex", "-1"); $("ih").focus();
  });
  document.addEventListener("keydown", e => { if (e.key === "/" && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) { e.preventDefault(); $("q").focus(); } });
  /* Ý tưởng lưu ở tab khác thì cập nhật luôn */
  addEventListener("storage", e => { if (e.key === IDEAS_KEY) { IDEAS = loadIdeas(); renderIdeas(); renderList(); } });

  let view = "full";
  try { view = localStorage.getItem("seo-view") === "compact" ? "compact" : "full"; } catch (e) {}
  const applyView = () => {
    $("feed").classList.toggle("compact", view === "compact");
    document.querySelectorAll("[data-view]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.view === view)));
  };
  document.querySelectorAll("[data-view]").forEach(b => b.addEventListener("click", () => {
    view = b.dataset.view;
    try { localStorage.setItem("seo-view", view); } catch (e) {}
    applyView();
  }));
  applyView();

  let ticking = false;
  addEventListener("scroll", () => { if (!ticking) { ticking = true; requestAnimationFrame(() => { ticking = false; $("top").classList.toggle("scrolled", scrollY > 24); }); } }, {passive: true});
  const io = "IntersectionObserver" in window ? new IntersectionObserver(es => {
    let k = 0;
    es.forEach(en => { if (!en.isIntersecting) return; const el = en.target; el.style.setProperty("--d", Math.min(k++, 8) * 70 + "ms"); el.classList.add("on"); io.unobserve(el); });
  }, {rootMargin: "0px 0px -6% 0px"}) : null;
  function observeReveal(root) { root.querySelectorAll("[data-reveal]:not(.on)").forEach(el => io ? io.observe(el) : el.classList.add("on")); }
  observeReveal(document);

  started2 = true;
  renderIdeas();
  render();
}

function init() { setupTheme(); load(); }
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
else init();
})();
