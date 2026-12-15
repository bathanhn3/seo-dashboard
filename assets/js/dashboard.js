/* Serpbeat – đọc data/news.json, data/status.json, data/kb.json rồi vẽ giao diện.
   Không thư viện ngoài. Mọi chuỗi từ dữ liệu đều đi qua esc() trước khi chèn vào HTML.
   CSP không cho thuộc tính style nội tuyến, nên mọi giá trị động (độ rộng thanh, thứ tự animation)
   được đặt qua CSSOM bằng applyVars(). */
(function () {
"use strict";
const TZ = "Asia/Bangkok", PAGE = 30, HOT_HOURS = 72, STALE_HOURS = 4;
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const safeUrl = u => /^https?:\/\//i.test(u || "") ? u : "#";
const ext = u => `href="${esc(safeUrl(u))}" target="_blank" rel="noopener noreferrer"`;
const NT = '<span class="sr"> (mở tab mới)</span>';
const RD = '<span class="sr"> (đọc ngay trên trang)</span>';
const ARR = '<span class="arr" aria-hidden="true"><i>↗</i><i>↗</i></span>';
const X = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
const motion = () => document.documentElement.classList.contains("anim");
/* data-i → --i (thứ tự animation), data-w → width (%) */
function applyVars(root) {
  root.querySelectorAll("[data-i]").forEach(el => el.style.setProperty("--i", el.dataset.i));
  root.querySelectorAll("[data-w]").forEach(el => { el.style.width = el.dataset.w + "%"; });
}

/* Tìm kiếm không phân biệt dấu: "cap nhat" khớp "Cập nhật" */
const fold = s => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();
function foldMap(s) {
  let out = ""; const map = [];
  for (let i = 0; i < s.length;) { const ch = String.fromCodePoint(s.codePointAt(i)), f = fold(ch); for (let k = 0; k < f.length; k++) map.push(i); out += f; i += ch.length; }
  map.push(s.length); return {out, map};
}

/* Tên chủ đề hiển thị: thuật ngữ ngành giữ tiếng Anh, từ thông thường dùng tiếng Việt. Khoá trong dữ liệu và URL không đổi. */
const TLABEL = {"Technical": "Kỹ thuật", "Content": "Nội dung", "Local": "Local SEO", "Analytics": "Phân tích dữ liệu", "E-commerce": "Thương mại điện tử", "Tools": "Công cụ"};
const tl = t => TLABEL[t] || t;
const LANGS = [["", "Tất cả"], ["vi", "Tiếng Việt"], ["en", "Tiếng Anh"]];
const langName = v => (LANGS.find(l => l[0] === v) || [, v])[1];

/* ---------- Chế độ sáng/tối (nhớ trong localStorage; boot.js đã áp sớm để không nháy) ---------- */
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
    /* Màu mới lan ra theo hình tròn từ nút bấm */
    const r = $("theme").getBoundingClientRect();
    de.style.setProperty("--tx", r.left + r.width / 2 + "px");
    de.style.setProperty("--ty", r.top + r.height / 2 + "px");
    de.classList.add("vt-theme");
    document.startViewTransition(applyTheme).finished.finally(() => de.classList.remove("vt-theme"));
  });
}

/* ---------- Tải dữ liệu ---------- */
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
const SKEL = '<div class="skel" aria-hidden="true"><i></i><i></i><i></i></div>'.repeat(3) + '<p class="sr">Đang tải tin…</p>';
let started = false;
async function load() {
  const d = document.body.dataset;
  $("feed").setAttribute("aria-busy", "true");
  let NEWS, STATUS, KB;
  try {
    [NEWS, STATUS, KB] = await Promise.all([getJSON(d.news), getJSON(d.status, {sources: {}}), getJSON(d.kb, [])]);
  } catch (e) {
    $("feed").setAttribute("aria-busy", "false");
    $("feed").innerHTML = `<div class="loaderr" role="alert"><b>Không tải được dữ liệu tin</b><p>Có thể mạng đang chập chờn hoặc trang đang được cập nhật (${esc(e.message)}). Bạn thử lại sau vài giây nhé.</p><button type="button" class="chip" id="retry">Thử lại</button></div>`;
    $("lead").innerHTML = "<p>Chưa tải được tin nổi bật.</p>";
    $("updated").innerHTML = '<span class="live warn" aria-hidden="true"></span>Không tải được dữ liệu';
    $("retry").addEventListener("click", () => { $("feed").innerHTML = SKEL; $("updated").textContent = "Đang tải dữ liệu…"; load(); });
    $("retry").focus();
    return;
  }
  if (started) return;
  started = true;
  start(NEWS || {}, STATUS || {sources: {}}, Array.isArray(KB) ? KB : []);
}

function start(NEWS, STATUS, KB) {
  const NOW = Date.now();
  const SRC = NEWS.sources || {}, SRCK = Object.keys(SRC), TOPICS = NEWS.topics || [];
  const ALL = (NEWS.items || []).slice().sort((a, b) => b.published.localeCompare(a.published));
  ALL.forEach(n => { n.tags = n.tags || []; n._f = fold(n.title + " " + (n.summary || "")); });
  const BY_ID = new Map(ALL.map(n => [n.id, n]));
  const SRC_STATUS = STATUS.sources || {};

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
  const isHot = n => !!n.hot && hrs(n.published) <= HOT_HOURS;
  const srcName = k => SRC[k]?.name || k;
  const srcOk = k => { const s = SRC_STATUS[k]; return !s || (s.ok && !s.stale); };

  /* Trạng thái lọc, đọc từ URL để chia sẻ link. Chủ đề chọn được nhiều (?tag=a,b), hiện tin thuộc BẤT KỲ chủ đề nào đã chọn */
  const P = new URLSearchParams(location.search);
  const st = {
    tags: new Set((P.get("tag") || "").split(",").filter(t => TOPICS.includes(t))),
    q: P.get("q") || "",
    lang: ["vi", "en"].includes(P.get("lang")) ? P.get("lang") : "",
    srcs: new Set(P.has("src") ? P.get("src").split(",").filter(k => SRC[k]) : SRCK),
    sort: P.get("sort") === "hot" ? "hot" : "new",
    shown: PAGE
  };
  $("q").value = st.q; $("sort").value = st.sort;
  function saveUrl() {
    const p = new URLSearchParams();
    if (st.tags.size) p.set("tag", [...st.tags].join(","));
    if (st.q) p.set("q", st.q);
    if (st.lang) p.set("lang", st.lang);
    if (st.srcs.size !== SRCK.length) p.set("src", [...st.srcs].join(","));
    if (st.sort !== "new") p.set("sort", st.sort);
    try { history.replaceState(null, "", (p.toString() ? "?" + p : location.pathname) + location.hash); } catch (e) {}
  }

  /* Bài phụ trong cụm (dup_of) bị ẩn, trừ khi nguồn của bài đại diện đang bị bỏ chọn */
  const visible = n => {
    if (!n.dup_of) return true;
    const rep = BY_ID.get(n.dup_of);
    return !rep || !st.srcs.has(rep.source);
  };
  const MAIN = ALL.filter(n => !n.dup_of);

  /* Dòng cập nhật: chấm chuyển vàng khi có nguồn lỗi hoặc dữ liệu cũ, kèm chữ giải thích */
  const errs = SRCK.filter(k => !srcOk(k));
  const last = STATUS.last_run || NEWS.updated_at;
  const stale = last ? hrs(last) > STALE_HOURS : true;
  $("updated").innerHTML = `<span class="live${errs.length || stale ? " warn" : ""}" aria-hidden="true"></span>`
    + (last ? `Cập nhật lúc ${esc(fFull.format(Date.parse(last)))} (giờ VN)` : "Chưa có lần cập nhật nào")
    + (last && stale ? ` · <b>Dữ liệu đã cũ hơn ${STALE_HOURS} giờ</b>` : "")
    + (errs.length ? ` · <a href="#nguon">${errs.length} nguồn đang lỗi</a>` : " · Tất cả nguồn hoạt động bình thường");

  /* Tin nổi bật: bài hot mới nhất trong 72 giờ, nếu không có thì bài mới nhất từ nguồn chính thức trong 7 ngày.
     Tiêu đề là link chính; nút "Đọc bài gốc" là đích bấm phụ, không lặp lại trong thứ tự Tab. */
  const lead = MAIN.find(isHot) || MAIN.find(n => SRC[n.source]?.kind === "official" && hrs(n.published) < 168) || MAIN[0];
  if (lead) {
    const others = MAIN.filter(n => isHot(n) && n !== lead).slice(0, 2);
    const leadAlso = (lead.also || []).slice(0, 3);
    $("lead").innerHTML = `<span class="kicker rv" data-i="0"><span class="live" aria-hidden="true"></span>${isHot(lead) ? "Tin quan trọng" : "Tin mới"} · ${esc(lead.tags[0] ? tl(lead.tags[0]) : srcName(lead.source))}</span>
<h2 class="lead-h"><a ${ext(lead.url)} data-read="${esc(lead.id)}">${esc(lead.title)}${RD}</a></h2>
${lead.summary ? `<p class="rv" data-i="1">${esc(lead.summary)}</p>` : ""}
<div class="meta rv" data-i="2"><a class="btn" ${ext(lead.url)} tabindex="-1" aria-hidden="true">Đọc bài gốc ${ARR}</a><span>${esc(srcName(lead.source))} · ${esc(rel(lead.published))}</span></div>
${leadAlso.length ? `<div class="also rv" data-i="3"><b>Cùng tin này từ</b>${leadAlso.map(a => `<a ${ext(a.url)}>${esc(a.title)}<small>${esc(srcName(a.source))}</small>${NT}</a>`).join("")}</div>` : ""}
${others.length ? `<div class="also rv" data-i="4"><b>Tin quan trọng khác</b>${others.map(n => `<a ${ext(n.url)} data-read="${esc(n.id)}">${esc(n.title)}<small>${esc(srcName(n.source))}</small>${RD}</a>`).join("")}</div>` : ""}`;
  } else {
    $("lead").innerHTML = '<span class="kicker rv" data-i="0">Chưa có tin</span><h2 class="lead-h">Dữ liệu đang được lấy lần đầu</h2><p class="rv" data-i="1">Tin sẽ xuất hiện sau lần chạy tự động kế tiếp (mỗi 2 giờ).</p>';
  }
  applyVars($("lead"));

  /* Các nút điều khiển được dựng MỘT lần; khi lọc chỉ đổi class/aria-pressed để không mất focus bàn phím */
  const week = MAIN.filter(n => hrs(n.published) < 168);
  const cnt = t => week.filter(n => n.tags.includes(t)).length;
  const tallyTopics = TOPICS.filter(cnt).sort((a, b) => cnt(b) - cnt(a));
  const maxC = Math.max(1, ...tallyTopics.map(cnt));
  $("tally").innerHTML = tallyTopics.length
    ? tallyTopics.map((t, i) => `<button type="button" class="trow" data-i="${i}" data-tag="${esc(t)}" aria-pressed="false"><span>${esc(tl(t))}</span><i data-w="${Math.max(4, cnt(t) / maxC * 100)}" aria-hidden="true"></i><b><span class="sr">: </span>${cnt(t)}<span class="sr"> tin</span></b></button>`).join("")
    : '<p class="sub">Chưa có tin trong 7 ngày qua.</p>';
  applyVars($("tally"));
  $("chips").innerHTML = ["", ...TOPICS].map(t => `<button type="button" class="chip" data-tag="${esc(t)}" aria-pressed="false">${t ? esc(tl(t)) : "Tất cả"}</button>`).join("");
  $("langs").innerHTML = LANGS.map(([v, l]) => `<button type="button" class="chip" data-lang="${v}" aria-pressed="false">${l}</button>`).join("");
  $("srcs").innerHTML = SRCK.map(k => {
    const s = SRC_STATUS[k] || {}, ok = srcOk(k), c = ALL.filter(n => n.source === k).length;
    const why = s.last_error || (s.stale ? "Lâu rồi nguồn không có bài mới" : "Không rõ nguyên nhân");
    return `<label><input type="checkbox" value="${esc(k)}"><span><i class="sdot${ok ? "" : " err"}" aria-hidden="true"></i>${esc(SRC[k].name)}${ok ? "" : `<b class="errtag">Lỗi</b><small class="errmsg">${esc(why)}</small>`}</span><em><span class="sr">, </span>${c}<span class="sr"> tin</span></em></label>`;
  }).join("");
  $("kgrid").innerHTML = KB.map(c => `<div class="kcard" data-reveal><h3><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${esc(c.icon)}"/></svg>${esc(c.name)}</h3><p class="cnt">${(c.articles || []).length} bài</p><ol>${(c.articles || []).map(a => `<li><a ${ext(a[2])}>${esc(a[0])}${NT}<small>${esc(a[1])}</small></a></li>`).join("")}</ol></div>`).join("");

  let qf = fold(st.q.trim());
  function hl(s) {
    s = String(s ?? "");
    if (!qf) return esc(s);
    const {out, map} = foldMap(s); let r = "", last = 0, i = 0;
    while ((i = out.indexOf(qf, i)) !== -1) { const a = map[i], b = map[i + qf.length]; if (a >= last) { r += esc(s.slice(last, a)) + "<mark>" + esc(s.slice(a, b)) + "</mark>"; last = b; } i += qf.length; }
    return r + esc(s.slice(last));
  }
  let anim = true;
  function card(n) {
    const s = SRC[n.source] || {}, forum = s.kind === "forum" || s.kind === "community", hot = isHot(n), t = Date.parse(n.published);
    return `<article class="item${hot ? " hot" : ""}${anim ? "" : " on"}" data-reveal>
<div class="date"><b>${esc(fDay(t))}</b>${esc(rel(n.published))}</div>
<div><div class="tags">${hot ? '<span class="label flag"><span aria-hidden="true">★ </span>Quan trọng</span>' : ""}${forum ? '<span class="label forum">Diễn đàn</span>' : ""}${n.tags.map(x => `<button type="button" class="tag" data-tag="${esc(x)}" aria-pressed="${st.tags.has(x)}"><span class="sr">Lọc chủ đề </span>${esc(tl(x))}</button>`).join("")}</div>
<h3><a ${ext(n.url)} data-read="${esc(n.id)}">${hl(n.title)}${RD}</a></h3>
${n.summary ? `<p>${hl(n.summary)}</p>` : ""}
<div class="by"><strong>${esc(srcName(n.source))}</strong><span class="lang">${esc(langName(n.lang))}</span><a ${ext(n.url)} tabindex="-1" aria-hidden="true">Đọc bài gốc ${ARR}</a>${n.also?.length ? `<span class="alson">+${n.also.length} nguồn khác</span>` : ""}</div>
${n.also?.length ? `<details class="more-src"><summary>+${n.also.length} nguồn khác cùng đưa tin</summary><ul>${n.also.map(a => `<li><a ${ext(a.url)}>${esc(a.title)}${NT}</a><small>${esc(srcName(a.source))}</small></li>`).join("")}</ul></details>` : ""}
</div></article>`;
  }

  function syncControls() {
    document.querySelectorAll("#tally [data-tag],#chips [data-tag]").forEach(b => { const t = b.dataset.tag, on = t ? st.tags.has(t) : !st.tags.size; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
    document.querySelectorAll("#langs [data-lang]").forEach(b => { const on = st.lang === b.dataset.lang; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
    document.querySelectorAll("#srcs input").forEach(i => { i.checked = st.srcs.has(i.value); });
    $("srcwarn").hidden = st.srcs.size > 0;
    $("qclear").hidden = !st.q;
    const n = st.tags.size + (st.lang ? 1 : 0) + (st.srcs.size !== SRCK.length ? 1 : 0);
    $("ftlabel").textContent = n ? `Bộ lọc (đang bật ${n})` : "Bộ lọc";
  }
  let liveT, first = true, curList = [];
  function renderList(animate = true) {
    anim = animate;
    qf = fold(st.q.trim());
    const list = ALL.filter(n => visible(n) && (!st.tags.size || n.tags.some(t => st.tags.has(t))) && st.srcs.has(n.source) && (!st.lang || n.lang === st.lang) && (!qf || n._f.includes(qf)));
    if (st.sort === "hot") list.sort((a, b) => (isHot(b) - isHot(a)) || b.published.localeCompare(a.published));
    curList = list;
    const tg = [...st.tags].map(tl);
    $("fh").textContent = !tg.length ? "Tin mới nhất" : tg.length <= 2 ? `Tin về ${tg.join(" và ")}` : `Tin về ${tg.length} chủ đề`;
    const msg = `${list.length} tin` + (st.q ? ` khớp “${st.q}”` : "") + ` · từ ${st.srcs.size}/${SRCK.length} nguồn`;
    const c = $("count");
    if (c.textContent !== msg) { c.textContent = msg; c.classList.remove("bump"); void c.offsetWidth; c.classList.add("bump"); }
    /* Hàng "Đang lọc": thấy ngay bộ lọc nào đang bật, bấm × để bỏ từng cái */
    const pills = [];
    st.tags.forEach(t => pills.push(["tag:" + t, "Chủ đề: " + tl(t)]));
    if (st.lang) pills.push(["lang", "Ngôn ngữ: " + langName(st.lang)]);
    if (st.q) pills.push(["q", `Từ khoá: “${st.q}”`]);
    if (st.srcs.size !== SRCK.length) pills.push(["src", `Nguồn: ${st.srcs.size}/${SRCK.length}`]);
    $("active").hidden = !pills.length;
    $("active").innerHTML = pills.length ? `<span>Đang lọc:</span>${pills.map(([k, l]) => `<button type="button" class="pill" data-clear="${esc(k)}" aria-label="Bỏ lọc ${esc(l)}">${esc(l)}${X}</button>`).join("")}${pills.length > 1 ? '<button type="button" class="linkbtn" data-clear="all">Xoá tất cả</button>' : ""}` : "";
    $("feed").setAttribute("aria-busy", "false");
    $("feed").innerHTML = list.length ? list.slice(0, st.shown).map(card).join("")
      : !ALL.length ? '<div class="empty"><p>Chưa có tin nào. Tin sẽ xuất hiện sau lần chạy tự động kế tiếp.</p></div>'
      : st.srcs.size === 0 ? '<div class="empty"><p>Bạn đã bỏ chọn tất cả nguồn nên chưa có tin nào để hiện.</p><button type="button" class="chip" data-clear="src">Chọn lại tất cả nguồn</button></div>'
      : `<div class="empty"><p>Không có tin nào khớp bộ lọc hiện tại.${st.q ? " Thử từ khoá ngắn hơn hoặc bỏ bớt bộ lọc." : ""}</p><button type="button" class="chip" data-clear="all">Xoá bộ lọc</button></div>`;
    const left = list.length - st.shown;
    $("moreBtn").hidden = left <= 0;
    if (left > 0) $("moreBtn").textContent = `Xem thêm ${Math.min(PAGE, left)} tin (còn ${left})`;
    $("fapply").textContent = list.length ? `Xem ${list.length} tin` : "Đóng bộ lọc";
    /* Đọc số kết quả cho trình đọc màn hình sau khi người dùng ngừng gõ/bấm, không đọc theo từng ký tự */
    if (!first) { clearTimeout(liveT); liveT = setTimeout(() => { $("live").textContent = msg; }, 800); }
    first = false;
    saveUrl();
    observeReveal($("feed"));
  }
  function render() { syncControls(); renderList(); }

  /* Đưa người dùng tới đầu danh sách (khi lọc từ ngoài khung bộ lọc: biểu đồ, tag trong thẻ tin, hàng Đang lọc) */
  function goList() {
    const h = $("fh"); h.focus({preventScroll: true});
    const r = h.getBoundingClientRect();
    if (r.top < 80 || r.bottom > innerHeight) h.scrollIntoView({behavior: motion() ? "smooth" : "auto", block: "start"});
  }
  const panel = open => { $("aside").classList.toggle("fopen", open); $("ftoggle").setAttribute("aria-expanded", open); };
  const mobile = () => matchMedia("(max-width:900px)").matches;

  function clearF(k) {
    if (k === "tag" || k === "all") st.tags.clear();
    if (k.startsWith("tag:")) st.tags.delete(k.slice(4));
    if (k === "lang" || k === "all") st.lang = "";
    if (k === "q" || k === "all") { st.q = ""; $("q").value = ""; }
    if (k === "src" || k === "all") st.srcs = new Set(SRCK);
    st.shown = PAGE; render();
  }
  /* Bấm tiêu đề tin: mở khung đọc ngay trên trang. Ctrl/Cmd/Shift/chuột giữa vẫn mở bài gốc ở tab mới như link thường */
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
    const b = e.target.closest("[data-tag]");
    if (b) {
      const t = b.dataset.tag;
      if (!t) st.tags.clear(); else if (st.tags.has(t)) st.tags.delete(t); else st.tags.add(t);
      st.shown = PAGE; render();
      if (!b.closest("aside")) goList();
      return;
    }
    const l = e.target.closest("[data-lang]");
    if (l) { const v = l.dataset.lang; st.lang = st.lang === v ? "" : v; st.shown = PAGE; render(); return; }
    const c = e.target.closest("[data-clear]");
    if (c) {
      const inActive = !!c.closest("#active"), idx = inActive ? [...$("active").querySelectorAll("button")].indexOf(c) : -1;
      clearF(c.dataset.clear);
      const rest = [...$("active").querySelectorAll("button")];
      (inActive && rest.length ? rest[Math.min(idx, rest.length - 1)] : $("fh")).focus();
      return;
    }
    if (e.target.closest('a[href="#nguon"]') && mobile()) panel(true);
  });
  $("moreBtn").addEventListener("click", () => { const prev = st.shown; st.shown += PAGE; renderList(); $("feed").querySelectorAll("article h3 a")[prev]?.focus(); });
  $("srcAll").addEventListener("click", () => { st.srcs = new Set(SRCK); st.shown = PAGE; render(); });
  $("srcNone").addEventListener("click", () => { st.srcs = new Set(); st.shown = PAGE; render(); });
  $("srcs").addEventListener("change", e => { e.target.checked ? st.srcs.add(e.target.value) : st.srcs.delete(e.target.value); st.shown = PAGE; render(); });
  $("q").addEventListener("input", e => { st.q = e.target.value.trim(); st.shown = PAGE; $("qclear").hidden = !st.q; renderList(false); });
  $("q").addEventListener("keydown", e => { if (e.key === "Escape" && st.q) { clearF("q"); e.stopPropagation(); } });
  $("qclear").addEventListener("click", () => { clearF("q"); $("q").focus(); });
  $("sort").addEventListener("change", e => { st.sort = e.target.value; renderList(); });
  $("ftoggle").addEventListener("click", () => panel(!$("aside").classList.contains("fopen")));
  $("fapply").addEventListener("click", () => { panel(false); goList(); });
  /* Phím tắt "/" để nhảy vào ô tìm kiếm */
  document.addEventListener("keydown", e => { if (e.key === "/" && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) { e.preventDefault(); $("q").focus(); } });

  /* Kiểu hiển thị Gọn / Đầy đủ, nhớ trong localStorage */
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

  /* Tô sáng mục menu đang xem, kể cả "Nguồn tin" khi vừa bấm tới đó; thu gọn header khi cuộn */
  const navs = [...document.querySelectorAll("nav a[href^='#']")];
  let manual = "", manualT = 0;
  const setNav = id => navs.forEach(a => { const on = a.getAttribute("href") === "#" + id; a.classList.toggle("on", on); if (on) a.setAttribute("aria-current", "true"); else a.removeAttribute("aria-current"); });
  function spy() {
    $("top").classList.toggle("scrolled", scrollY > 24);
    if (Date.now() - manualT < 900) return;
    const ng = $("nguon").getBoundingClientRect();
    if (manual === "nguon" && ng.height && ng.bottom > 0 && ng.top < innerHeight) return setNav("nguon");
    manual = "";
    setNav($("kien-thuc").getBoundingClientRect().top < innerHeight * .4 ? "kien-thuc" : "tin-moi");
  }
  navs.forEach(a => a.addEventListener("click", () => { manual = a.getAttribute("href").slice(1); manualT = Date.now(); setNav(manual); }));
  let ticking = false;
  addEventListener("scroll", () => { if (!ticking) { ticking = true; requestAnimationFrame(() => { ticking = false; spy(); }); } }, {passive: true});

  /* ===== Phần trình diễn ===== */
  /* Dòng ngày kiểu báo in */
  $("today").textContent = new Intl.DateTimeFormat("vi-VN", {timeZone: TZ, weekday: "long", day: "2-digit", month: "2-digit", year: "numeric"}).format(NOW) + " · Tự động tổng hợp";
  /* Số liệu nhanh, đếm tăng dần khi tải xong */
  const stats = [[week.length, "tin trong 7 ngày"], [MAIN.filter(isHot).length, "tin quan trọng"], [SRCK.length, "nguồn đang theo dõi"], [errs.length, errs.length ? "nguồn đang lỗi" : "nguồn lỗi", errs.length ? "bad" : ""]];
  $("stats").innerHTML = stats.map(([v, l, cl]) => `<div class="${cl || ""}"><dt>${l}</dt><dd data-n="${v}">${v}</dd></div>`).join("");
  if (motion()) {
    const dd = [...$("stats").querySelectorAll("dd")], t0 = performance.now(), D = 1400;
    dd.forEach(d => { d.textContent = "0"; });
    const step = t => { const k = Math.min(1, (t - t0) / D), e = 1 - Math.pow(1 - k, 4); dd.forEach(d => { d.textContent = Math.round(d.dataset.n * e); }); if (k < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  }
  /* Chữ chạy: 8 tin mới nhất. Bản sao thứ hai chỉ để nối vòng liền mạch, ẩn với trình đọc màn hình và phím Tab */
  const tk = MAIN.slice(0, 8);
  if (tk.length) {
    const tkl = hide => `<ul class="tklist"${hide ? ' aria-hidden="true"' : ""}>${tk.map(n => `<li><a ${ext(n.url)} data-read="${esc(n.id)}"${hide ? ' tabindex="-1"' : ""}>${esc(n.title)}<small>${esc(srcName(n.source))}</small>${hide ? "" : RD}</a></li>`).join("")}</ul>`;
    $("tktrack").innerHTML = tkl(false) + tkl(true);
    $("tktrack").style.setProperty("--dur", Math.max(40, tk.reduce((a, n) => a + n.title.length, 0) * 0.16) + "s");
    $("ticker").hidden = false;
    const PAUSE = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="5" y="4" width="5" height="16" rx="1"/><rect x="14" y="4" width="5" height="16" rx="1"/></svg>',
          PLAY = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4v16l13-8z"/></svg>';
    $("tkpause").innerHTML = PAUSE;
    $("tkpause").addEventListener("click", () => {
      const p = $("ticker").classList.toggle("paused");
      $("tkpause").setAttribute("aria-pressed", p);
      $("tkpause").setAttribute("aria-label", p ? "Chạy lại chữ chạy" : "Tạm dừng chữ chạy");
      $("tkpause").innerHTML = p ? PLAY : PAUSE;
    });
  }
  /* Xuất hiện khi cuộn: phần tử nào vào màn hình cùng lúc thì lần lượt hiện cách nhau 70ms */
  const io = "IntersectionObserver" in window ? new IntersectionObserver(es => {
    let k = 0;
    es.forEach(en => { if (!en.isIntersecting) return; const el = en.target; el.style.setProperty("--d", Math.min(k++, 8) * 70 + "ms"); el.classList.add("on"); io.unobserve(el); });
  }, {rootMargin: "0px 0px -6% 0px"}) : null;
  function observeReveal(root) { root.querySelectorAll("[data-reveal]:not(.on)").forEach(el => io ? io.observe(el) : el.classList.add("on")); }
  observeReveal(document);
  requestAnimationFrame(() => $("hero").classList.add("play"));

  /* Favicon động: có tin mới kể từ lần ghé trước thì favicon hiện chấm đỏ và tiêu đề tab có số "(N)".
     Khi người dùng nhìn thấy tab vài giây thì trở lại bình thường. */
  const fav = document.querySelector('link[rel="icon"][type="image/svg+xml"]');
  const newest = MAIN[0]?.published;
  if (newest) {
    let seen = null;
    try { seen = localStorage.getItem("seo-last-seen"); localStorage.setItem("seo-last-seen", newest); } catch (e) {}
    const fresh = seen ? MAIN.filter(n => n.published > seen).length : 0;
    if (fresh && fav && fav.dataset.new) {
      const base = document.title, orig = fav.getAttribute("href");
      fav.setAttribute("href", fav.dataset.new);
      document.title = `(${fresh > 99 ? "99+" : fresh}) ${base}`;
      const clear = () => {
        if (document.visibilityState !== "visible") return;
        document.removeEventListener("visibilitychange", clear);
        setTimeout(() => { fav.setAttribute("href", orig); document.title = base; }, 5000);
      };
      clear(); document.addEventListener("visibilitychange", clear);
    }
  }

  render();
}

function init() { setupTheme(); load(); }
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
else init();
})();
