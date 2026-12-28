/* Serpbeat – trang Biến động: đọc data/volatility.json (do scripts/fetch_volatility.py dựng) rồi vẽ
   biểu đồ SVG nhiều đường (đã quy về 0–100), thẻ từng công cụ và danh sách Google update.
   Không thư viện ngoài. CSP cấm style nội tuyến nên màu đi qua class, vị trí qua thuộc tính SVG hoặc CSSOM. */
(function () {
"use strict";
const TZ = "Asia/Bangkok", STALE_HOURS = 30, NS = "http://www.w3.org/2000/svg";
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const safeUrl = u => /^https?:\/\//i.test(u || "") ? u : "#";
const ext = u => `href="${esc(safeUrl(u))}" target="_blank" rel="noopener noreferrer"`;
const motion = () => document.documentElement.classList.contains("anim");
const LV = {low: "Thấp", normal: "Bình thường", high: "Cao", very_high: "Rất cao"};
const LVN = {low: 0, normal: 1, high: 2, very_high: 3};
const RANGES = [[30, "30 ngày"], [60, "60 ngày"], [90, "90 ngày"]];
const SERIES = 16; // số màu đường trong CSS (.s0 … .s15)
const fmtDay = (iso, o) => new Date(iso + "T12:00:00Z").toLocaleDateString("vi-VN", Object.assign({day: "numeric", month: "numeric", timeZone: "UTC"}, o));
const fmtNum = (v, max) => v == null ? "–" : v.toFixed(max <= 3 ? 2 : max <= 20 ? 1 : v % 1 ? 1 : 0).replace(".", ",");
const ago = iso => {
  const h = (Date.now() - Date.parse(iso)) / 36e5;
  return h < 1 ? "vừa xong" : h < 24 ? `${Math.round(h)} giờ trước` : `${Math.round(h / 24)} ngày trước`;
};

/* ---------- Sáng/tối: cùng khoá localStorage với các trang khác ---------- */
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
    applyTheme();
  });
}

/* ---------- Dữ liệu ---------- */
let COL = {}, D = null, tools = [], range = 30, hidden = new Set(), days = [], hover = -1;

function norm(t, v) { const lo = t.min || 0; return v == null || !t.max ? null : Math.max(0, Math.min(100, (v - lo) / (t.max - lo) * 100)); }
// Có số trong 7 ngày gần nhất: chỉ những công cụ này mới vẽ đường và có nút trong chú thích
function recent(t) { const l = latest(t); return !!l && (Date.parse(D.updated) - Date.parse(l.day + "T00:00:00Z")) / 864e5 <= 7; }
function lastDays(n) {
  const end = new Date(Date.parse(D.updated)), out = [];
  for (let i = n - 1; i >= 0; i--) out.push(new Date(end.getTime() - i * 864e5).toISOString().slice(0, 10));
  return out;
}
function latest(t) {
  const ks = Object.keys(t.history || {}).sort();
  return ks.length ? {day: ks[ks.length - 1], v: t.history[ks[ks.length - 1]]} : null;
}

// Số mới nhất cũ hơn 7 ngày: công cụ ngừng cập nhật, không tính vào "đang báo cao"
function old(t) { const l = latest(t); return !!l && (Date.parse(D.updated) - Date.parse(l.day + "T00:00:00Z")) / 864e5 > 7; }
function stats() {
  const withLv = tools.filter(t => t.label && t.ok !== false && !old(t));
  const hi = withLv.filter(t => LVN[t.label] >= 2).length;
  const agg = tools.find(t => t.aggregate && t.value != null);
  const now = new Date(Date.parse(D.updated)).toISOString().slice(0, 10);
  const run = D.google_updates.find(u => !u.end || u.end >= now);
  const last = run || D.google_updates[0];
  const cells = [];
  if (agg) cells.push(`<div class="lv-${esc(agg.label)}"><dt>${esc(agg.name)} (gộp ${agg.note ? "12" : "nhiều"} công cụ)</dt><dd>${fmtNum(agg.value, agg.max)}<small>/${agg.max}</small></dd></div>`);
  cells.push(`<div class="${hi * 2 >= withLv.length ? "lv-high" : ""}"><dt>công cụ đang báo biến động cao</dt><dd>${hi}<small>/${withLv.length}</small></dd></div>`);
  if (last) cells.push(`<div><dt>${run ? "đang chạy" : "update gần nhất"}, từ ${esc(fmtDay(last.start))}</dt><dd class="uname">${esc(last.title.replace(/\s*update$/i, ""))}</dd></div>`);
  $("stats").innerHTML = cells.join("");
  $("updated").textContent = `Cập nhật ${ago(D.updated)}`;
  $("updated").title = new Date(D.updated).toLocaleString("vi-VN", {timeZone: TZ});
}

/* ---------- Biểu đồ ---------- */
function el(tag, attrs, parent) {
  const n = document.createElementNS(NS, tag);
  for (const k in attrs) n.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(n);
  return n;
}
let geo = null;
function drawChart() {
  const svg = $("chart"), box = $("cbox");
  const W = Math.max(320, box.clientWidth), H = W < 600 ? 260 : 380;
  const P = {l: 34, r: 12, t: 40, b: 28};
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("width", W); svg.setAttribute("height", H);
  svg.textContent = "";
  days = lastDays(range);
  const iw = W - P.l - P.r, ih = H - P.t - P.b, n = days.length;
  const x = i => P.l + (n === 1 ? iw / 2 : i * iw / (n - 1)), y = v => P.t + ih - v / 100 * ih;
  geo = {x, y, P, W, H, n};
  // Nền theo mức
  [[0, 25, "b0"], [25, 50, "b1"], [50, 75, "b2"], [75, 100, "b3"]].forEach(([a, b, c]) =>
    el("rect", {x: P.l, y: y(b), width: iw, height: y(a) - y(b), class: "band " + c}, svg));
  [0, 25, 50, 75, 100].forEach(v => {
    el("line", {x1: P.l, x2: P.l + iw, y1: y(v), y2: y(v), class: "grid"}, svg);
    el("text", {x: P.l - 6, y: y(v) + 4, class: "ax", "text-anchor": "end"}, svg).textContent = v;
  });
  // Google update
  const first = days[0], lastD = days[n - 1], rowEnd = [-1e9, -1e9];
  D.google_updates.slice().reverse().filter(u => (u.end || lastD) >= first && u.start <= lastD).forEach((u, k) => {
    const i0 = Math.max(0, days.indexOf(u.start) < 0 ? 0 : days.indexOf(u.start));
    const e = u.end && u.end <= lastD ? u.end : lastD, i1 = days.indexOf(e) < 0 ? n - 1 : days.indexOf(e);
    const x0 = x(i0), x1 = Math.max(x(i1), x0 + 3);
    // Update chưa có ngày kết thúc (thường là thông báo trước) chỉ vẽ vạch mốc, không tô cả vùng
    if (u.end) el("rect", {x: x0, y: P.t, width: x1 - x0, height: ih, class: "upd" + (/spam/i.test(u.title) ? " spam" : "")}, svg);
    el("line", {x1: x0, x2: x0, y1: P.t, y2: P.t + ih, class: "updl"}, svg);
    // Nhãn: 2 hàng phía trên biểu đồ, nhãn sát nhau thì xuống hàng dưới; không vừa thì cắt bớt
    const row = x0 >= rowEnd[0] + 8 ? 0 : x0 >= rowEnd[1] + 8 ? 1 : (rowEnd[0] <= rowEnd[1] ? 0 : 1);
    const tx = el("text", {x: x0 + 4, y: row ? P.t - 6 : P.t - 22, class: "updt"}, svg);
    tx.textContent = u.title.replace(/\s*update$/i, "").replace(/^(\w+) (\d{4}) /, "$1 ") + (u.end ? "" : " (chưa xong)");
    const room = W - P.r - x0 - 4;
    while (tx.getComputedTextLength() > room && tx.textContent.length > 4) tx.textContent = tx.textContent.slice(0, -2) + "…";
    rowEnd[row] = x0 + 4 + tx.getComputedTextLength();
  });
  // Trục ngày
  const step = Math.ceil(n / (W < 600 ? 5 : 8));
  days.forEach((d, i) => { if ((n - 1 - i) % step === 0) el("text", {x: x(i), y: H - 8, class: "ax", "text-anchor": "middle"}, svg).textContent = fmtDay(d); });
  // Đường
  tools.forEach((t, si) => {
    if (!t.max || hidden.has(t.id) || !recent(t)) return;
    let d = "", pen = false;
    days.forEach((day, i) => {
      const v = norm(t, t.history[day]);
      if (v == null) { pen = false; return; }
      d += (pen ? "L" : "M") + x(i).toFixed(1) + " " + y(v).toFixed(1);
      pen = true;
    });
    if (!d) return;
    const p = el("path", {d, "data-t": t.id, class: `line s${COL[t.id] ?? si % SERIES}${t.aggregate ? " agg" : ""}`}, svg);
    if (motion()) { const L = p.getTotalLength(); p.setAttribute("stroke-dasharray", L); p.setAttribute("stroke-dashoffset", L); p.classList.add("draw"); requestAnimationFrame(() => requestAnimationFrame(() => p.setAttribute("stroke-dashoffset", 0))); }
    days.forEach((day, i) => {
      const v = norm(t, t.history[day]);
      if (v != null && (i === n - 1 || t.history[days[i + 1]] == null) && (i === 0 || t.history[days[i - 1]] == null || i === n - 1))
        el("circle", {cx: x(i), cy: y(v), r: t.aggregate ? 4 : 3, "data-t": t.id, class: `dot s${COL[t.id] ?? si % SERIES}`}, svg);
    });
  });
  el("line", {x1: 0, x2: 0, y1: P.t, y2: P.t + ih, class: "cursor", id: "cur", visibility: "hidden"}, svg);
  svg.setAttribute("aria-label", chartSummary());
  if (hover >= 0) showTip(Math.min(hover, n - 1), false);
  setFocus(focusId);
}
function chartSummary() {
  const parts = tools.filter(t => t.max && !hidden.has(t.id)).map(t => { const l = latest(t); return l ? `${t.name} ${fmtNum(l.v, t.max)} trên ${t.max}` : ""; }).filter(Boolean);
  return `Biểu đồ biến động ${range} ngày. Mới nhất: ${parts.join("; ")}.`;
}
function valuesOn(day) {
  return tools.filter(t => t.max && !hidden.has(t.id) && t.history[day] != null)
    .map(t => ({t, v: t.history[day], n: norm(t, t.history[day]), si: tools.indexOf(t)}))
    .sort((a, b) => b.n - a.n);
}
function showTip(i, announce) {
  hover = i;
  const day = days[i], rows = valuesOn(day), tip = $("tip"), cur = $("cur");
  cur.setAttribute("x1", geo.x(i)); cur.setAttribute("x2", geo.x(i)); cur.setAttribute("visibility", "visible");
  const ups = D.google_updates.filter(u => u.start <= day && (u.end || "9999") >= day);
  tip.innerHTML = `<b>${esc(fmtDay(day, {weekday: "short", year: "numeric"}))}</b>` +
    ups.map(u => `<span class="tu">${esc(u.title)}</span>`).join("") +
    (rows.length ? `<ul>${rows.map(r => `<li data-t="${esc(r.t.id)}"${r.t.id === focusId ? ' class="hl"' : ""}><i class="sw s${COL[r.t.id] ?? r.si % SERIES}"></i>${esc(r.t.name)}<span>${fmtNum(r.v, r.t.max)}<small>/${r.t.max}</small></span></li>`).join("")}</ul>` : `<p>Chưa có số ngày này</p>`);
  tip.hidden = false;
  const bw = $("cbox").clientWidth, px = geo.x(i) / geo.W * bw;
  tip.classList.toggle("left", px > bw * .6);
  tip.style.setProperty("--x", px + "px"); // CSSOM được phép dưới CSP, thuộc tính style="" thì không
  if (announce) $("live").textContent = `${fmtDay(day)}: ` + (rows.map(r => `${r.t.name} ${fmtNum(r.v, r.t.max)}`).join(", ") || "chưa có số");
}
/* Làm nổi 1 đường (rê chuột vào tên trong chú thích hoặc lại gần đường trên biểu đồ), các đường khác mờ đi */
let focusId = null;
function setFocus(id) {
  focusId = id && !hidden.has(id) ? id : null;
  const svg = $("chart");
  svg.classList.toggle("focus", !!focusId);
  svg.querySelectorAll("[data-t]").forEach(n => n.classList.toggle("hl", n.dataset.t === focusId));
  const top = svg.querySelector(`path.line[data-t="${focusId}"]`), cur = $("cur");
  if (top && cur) svg.insertBefore(top, cur); // vẽ đè lên các đường khác
  document.querySelectorAll("#legend .lg, #tip li[data-t]").forEach(n => n.classList.toggle("hl", n.dataset.t === focusId));
  $("legend").classList.toggle("focus", !!focusId);
}
function nearest(i, py) { // công cụ có điểm gần con trỏ nhất theo chiều dọc ở ngày i (trong 18px)
  let best = null, bd = 18;
  valuesOn(days[i]).forEach(r => { const d = Math.abs(geo.y(r.n) - py); if (d < bd) { bd = d; best = r.t.id; } });
  return best;
}
function hideTip() { hover = -1; $("tip").hidden = true; const c = $("cur"); if (c) c.setAttribute("visibility", "hidden"); }
function setupChart() {
  const svg = $("chart");
  const pick = e => {
    const r = svg.getBoundingClientRect(), sx = (e.clientX - r.left) / r.width * geo.W;
    const i = Math.max(0, Math.min(geo.n - 1, Math.round((sx - geo.P.l) / ((geo.W - geo.P.l - geo.P.r) / Math.max(1, geo.n - 1)))));
    setFocus(nearest(i, (e.clientY - r.top) / r.height * geo.H));
    showTip(i, false);
  };
  svg.addEventListener("pointermove", pick);
  svg.addEventListener("pointerdown", pick);
  svg.addEventListener("pointerleave", e => { if (e.pointerType === "mouse") { hideTip(); setFocus(null); } });
  svg.addEventListener("keydown", e => {
    const k = {ArrowLeft: -1, ArrowRight: 1, Home: -1e3, End: 1e3}[e.key];
    if (e.key === "Escape") return hideTip();
    if (k == null) return;
    e.preventDefault();
    showTip(Math.max(0, Math.min(geo.n - 1, (hover < 0 ? geo.n - 1 : hover + k))), true);
  });
  svg.addEventListener("blur", hideTip);
  let rt; addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(drawChart, 120); });
}
function controls() {
  $("ranges").innerHTML = RANGES.map(([n, l]) => `<button type="button" class="chip${n === range ? " on" : ""}" data-r="${n}" aria-pressed="${n === range}">${l}</button>`).join("");
  $("ranges").addEventListener("click", e => {
    const b = e.target.closest("[data-r]"); if (!b) return;
    range = +b.dataset.r;
    $("ranges").querySelectorAll("[data-r]").forEach(x => { const on = +x.dataset.r === range; x.classList.toggle("on", on); x.setAttribute("aria-pressed", on); });
    drawChart();
  });
  $("legend").innerHTML = tools.map((t, si) => t.max && recent(t) ? `<button type="button" class="lg" data-t="${esc(t.id)}" aria-pressed="true"><i class="sw s${COL[t.id] ?? si % SERIES}${t.aggregate ? " agg" : ""}"></i>${esc(t.name)}</button>` : "").join("");
  const lgFocus = e => { const b = e.target.closest("[data-t]"); setFocus(b ? b.dataset.t : null); };
  $("legend").addEventListener("pointerover", lgFocus);
  $("legend").addEventListener("focusin", lgFocus);
  $("legend").addEventListener("pointerleave", () => setFocus(null));
  $("legend").addEventListener("focusout", e => { if (!$("legend").contains(e.relatedTarget)) setFocus(null); });
  $("legend").addEventListener("click", e => {
    const b = e.target.closest("[data-t]"); if (!b) return;
    const id = b.dataset.t, off = !hidden.has(id);
    off ? hidden.add(id) : hidden.delete(id);
    b.setAttribute("aria-pressed", !off);
    focusId = off ? null : id;
    drawChart();
  });
}

/* ---------- Thẻ công cụ ---------- */
function spark(t, si) {
  const ds = lastDays(30), W = 120, H = 34, bw = W / ds.length;
  const bars = ds.map((d, i) => { const v = norm(t, t.history[d]); if (v == null) return ""; const h = Math.max(2, v / 100 * H); return `<rect x="${(i * bw).toFixed(1)}" y="${(H - h).toFixed(1)}" width="${(bw - 1).toFixed(1)}" height="${h.toFixed(1)}"${i === ds.length - 1 || t.history[ds[i + 1]] == null ? ' class="cur"' : ""}/>`; }).join("");
  return bars ? `<svg class="spark s${COL[t.id] ?? si % SERIES}" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true">${bars}</svg>` : "";
}
function cards() {
  const parsed = tools.filter(t => t.parsed);
  $("vgrid").innerHTML = parsed.map((t, i) => {
    const si = tools.indexOf(t), l = latest(t);
    const stale = !t.last_ok || (Date.now() - Date.parse(t.last_ok)) / 36e5 > STALE_HOURS;
    const val = t.value != null ? t.value : (l ? l.v : null);
    const big = val != null ? `${fmtNum(val, t.max)}<small>/${t.max}</small>` : (t.label ? LV[t.label] : "–");
    const when = l && l.day ? `số ngày ${fmtDay(l.day)}` : t.checked ? `kiểm tra ${ago(t.checked)}` : "";
    return `<a class="vcard lv-${esc(t.label || "none")}${t.aggregate ? " agg" : ""}" ${ext(t.url)} data-reveal data-i="${i % 8}">
      <span class="vn">${esc(t.name)}${t.aggregate ? ' <em>tổng hợp</em>' : ""}<span class="arr" aria-hidden="true">↗</span></span>
      <span class="vv">${big}</span>
      <span class="vl">${t.label ? `<b>${LV[t.label]}</b>` : ""}${when ? ` · ${esc(when)}` : ""}</span>
      ${spark(t, si)}
      ${old(t) ? `<span class="vx">Công cụ chưa cập nhật từ ${esc(fmtDay(l.day, {year: "numeric"}))}, không tính vào tổng</span>` : stale ? `<span class="vx">${t.error ? "Lần lấy gần nhất bị lỗi, đang hiện số cũ" : "Chưa lấy được số mới"}</span>` : ""}
      ${t.note ? `<span class="vnote">${esc(t.note)}</span>` : ""}
    </a>`;
  }).join("");
  $("olist").innerHTML = tools.filter(t => !t.parsed).map(t => `<li><a ${ext(t.url)}>${esc(t.name)} <span aria-hidden="true">↗</span></a></li>`).join("");
  $("ulist").innerHTML = D.google_updates.slice(0, 8).map(u => {
    const now = new Date(Date.parse(D.updated)).toISOString().slice(0, 10), on = !u.end || u.end >= now;
    const span = u.end ? `${fmtDay(u.start)} – ${fmtDay(u.end, {year: "numeric"})}` : `từ ${fmtDay(u.start, {year: "numeric"})}`;
    return `<li class="${/spam/i.test(u.title) ? "spam" : ""}${on ? " on" : ""}"><a ${ext(u.url)}>${esc(u.title)}</a><span>${esc(span)}${on ? " · <b>đang chạy</b>" : ""}</span></li>`;
  }).join("") || `<li>Chưa có dữ liệu</li>`;
}

/* ---------- Chạy ---------- */
async function load() {
  try {
    const r = await fetch(document.body.dataset.volatility, {cache: "no-cache"});
    if (!r.ok) throw new Error(r.status);
    D = await r.json();
  } catch (e) {
    $("updated").textContent = "Không tải được dữ liệu biến động. Thử tải lại trang.";
    return;
  }
  tools = Object.entries(D.tools).map(([id, t]) => Object.assign({id, history: {}}, t));
  D.google_updates = D.google_updates || [];
  // Mỗi công cụ có đường trên biểu đồ một màu riêng (đánh số theo thứ tự công cụ còn số)
  tools.filter(t => t.max && recent(t)).forEach((t, i) => { COL[t.id] = i % SERIES; });
  stats(); controls(); drawChart(); cards();
  const io = "IntersectionObserver" in window ? new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add("on"); io.unobserve(e.target); } }), {rootMargin: "0px 0px -8% 0px"}) : null;
  document.querySelectorAll("[data-i]").forEach(n => n.style.setProperty("--d", n.dataset.i * 60 + "ms"));
  document.querySelectorAll("[data-reveal]").forEach(n => io ? io.observe(n) : n.classList.add("on"));
}
setupTheme();
setupChart();
let ticking = false;
addEventListener("scroll", () => { if (!ticking) { ticking = true; requestAnimationFrame(() => { ticking = false; $("top").classList.toggle("scrolled", scrollY > 24); }); } }, {passive: true});
load();
})();
