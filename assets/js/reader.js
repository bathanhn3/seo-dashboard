/* Serpbeat – khung đọc bài ngay trên trang.
   Bài chỉ được tải lúc người dùng bấm mở, không lưu lại ở đâu (không ghi vào repo, không cache).
   - Bài viết: trình duyệt nhờ web app Apps Script (data-reader-proxy) tải HTML trang gốc vì trình duyệt không được
     đọc thẳng trang khác (CORS), rồi Readability lọc phần nội dung chính, DOMPurify làm sạch trước khi chèn vào trang.
   - Reddit: tải thread + bình luận thẳng từ trình duyệt (reddit.com/....json). Bị chặn thì hiện khung nhúng chính thức.
   - Search Engine Land chặn máy chủ Google: hiện phần đầu bài từ RSS (Apps Script đọc tab "sel" của Sheet).
   - BHW chặn bằng Cloudflare và RSS không có nội dung bài: không vượt rào, chỉ hiện link gốc.
   Thư viện Readability và DOMPurify chỉ tải ở lần mở đầu tiên. */
(function () {
"use strict";
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const host = u => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch (e) { return ""; } };
const BLOCKED = ["blackhatworld.com"];
const isBlocked = u => BLOCKED.some(h => host(u) === h || host(u).endsWith("." + h));
const redditId = u => (String(u).match(/reddit\.com\/r\/[^/]+\/comments\/([a-z0-9]+)/i) || [])[1];
const TIMEOUT = 25000;
const BASE = (document.currentScript?.src || "").split("?")[0].replace(/[^/]*$/, "");

let cfg = {proxy: "", srcName: k => k, list: () => [], fmt: s => s};
let dlg, body, cur = null, seq = 0, lastFocus = null, pushed = false;
const loaded = {};

function loadScript(src) {
  return loaded[src] || (loaded[src] = new Promise((ok, bad) => {
    const s = document.createElement("script");
    s.src = src; s.onload = ok; s.onerror = () => { delete loaded[src]; bad(new Error("Không tải được thư viện đọc bài")); };
    document.head.appendChild(s);
  }));
}
const libs = () => Promise.all([loadScript(BASE + "lib/readability-0.6.0.js"), loadScript(BASE + "lib/purify-3.5.1.min.js")]);

function timed(url, opts = {}) {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), TIMEOUT);
  return fetch(url, {...opts, signal: ac.signal}).finally(() => clearTimeout(t));
}

/* Làm sạch HTML: bỏ script/style/form/iframe/thuộc tính style, mọi link mở tab mới, ảnh tải lười và không gửi referrer */
function clean(html, baseUrl) {
  const frag = DOMPurify.sanitize(html, {
    RETURN_DOM_FRAGMENT: true,
    FORBID_TAGS: ["style", "form", "input", "button", "textarea", "select", "iframe", "object", "embed", "video", "audio", "source", "svg", "math", "link", "meta"],
    FORBID_ATTR: ["style", "class", "id", "width", "height", "align", "bgcolor", "color", "face", "srcset", "sizes"]
  });
  frag.querySelectorAll("a[href]").forEach(a => {
    let h = a.getAttribute("href");
    try { h = new URL(h, baseUrl).href; } catch (e) { h = ""; }
    if (!/^https?:/i.test(h)) { a.removeAttribute("href"); return; }
    a.href = h; a.target = "_blank"; a.rel = "noopener noreferrer";
  });
  frag.querySelectorAll("img").forEach(img => {
    let s = img.getAttribute("src") || "";
    try { s = new URL(s, baseUrl).href; } catch (e) { s = ""; }
    if (!/^https:/i.test(s)) { img.remove(); return; }
    img.src = s; img.loading = "lazy"; img.decoding = "async"; img.referrerPolicy = "no-referrer";
    img.addEventListener("error", () => img.remove(), {once: true});
  });
  frag.querySelectorAll("table").forEach(t => { const w = document.createElement("div"); w.className = "rtable"; t.replaceWith(w); w.appendChild(t); });
  return frag;
}

/* Nhiều trang để ảnh thật trong data-src / data-lazy-src và src chỉ là ảnh giữ chỗ */
function fixLazy(doc) {
  doc.querySelectorAll("img").forEach(img => {
    const real = img.getAttribute("data-src") || img.getAttribute("data-lazy-src") || img.getAttribute("data-original");
    if (real && (!img.getAttribute("src") || /^data:|placeholder|blank|lazy/i.test(img.getAttribute("src")))) img.setAttribute("src", real);
    if (!img.getAttribute("src")) {
      const ss = img.getAttribute("data-srcset") || img.getAttribute("srcset");
      if (ss) img.setAttribute("src", ss.split(",").pop().trim().split(/\s+/)[0]);
    }
  });
}

async function readArticle(n, my) {
  if (!cfg.proxy) throw {kind: "noproxy"};
  await libs();
  let r;
  try { r = await timed(cfg.proxy + "?url=" + encodeURIComponent(n.url)); }
  catch (e) { throw {kind: e.name === "AbortError" ? "timeout" : "network"}; }
  if (!r.ok) throw {kind: "network"};
  const j = await r.json().catch(() => ({}));
  if (my !== seq) return;
  if (!j.ok) throw {kind: j.status === 403 || j.status === 429 || j.status === 503 ? "blocked" : "http", status: j.status, why: j.error};
  /* Trang chặn máy chủ Google (Search Engine Land): Apps Script trả phần đầu bài lấy từ RSS trong Sheet */
  if (j.kind === "feed") {
    const box = document.createElement("div");
    box.className = "rbody";
    const paras = String(j.text || "").split(/\n\s*\n/).map(t => t.trim()).filter(t => t && !/^\[image:[^\]]*\]$/i.test(t));
    box.innerHTML = paras.map(t => `<p>${esc(t.replace(/\[image:[^\]]*\]/gi, "").replace(/\s*\n\s*/g, " "))}</p>`).join("")
      + `<p class="rpart">Đây là phần đầu bài do ${esc(host(n.url))} đưa vào RSS. Trang này chặn tải tự động nên phần còn lại cần đọc trên trang gốc.</p>`;
    const words = paras.join(" ").split(/\s+/).length;
    return {node: box, byline: j.author || "", mins: Math.max(1, Math.round(words / 220))};
  }
  const doc = new DOMParser().parseFromString(j.html, "text/html");
  /* Không dùng <base> (CSP base-uri 'self' của trang chặn cả trong tài liệu DOMParser): tự đổi link tương đối thành tuyệt đối */
  fixLazy(doc);
  doc.querySelectorAll('nav,[class*="breadcrumb" i],[id*="breadcrumb" i],[aria-label*="breadcrumb" i],[class*="share" i][class*="social" i]').forEach(el => el.remove());
  const pageUrl = j.url || n.url;
  doc.querySelectorAll("[href],[src]").forEach(el => ["href", "src"].forEach(k => {
    const v = el.getAttribute(k);
    if (v == null || /^(#|data:|mailto:)/i.test(v)) return;
    try { el.setAttribute(k, new URL(v, pageUrl).href); } catch (e) { el.removeAttribute(k); }
  }));
  const og = doc.querySelector('meta[property="og:image"],meta[name="twitter:image"]')?.getAttribute("content") || "";
  const art = new Readability(doc, {charThreshold: 300, keepClasses: false}).parse();
  if (!art || !art.content || (art.length || 0) < 200) throw {kind: "empty"};
  const box = document.createElement("div");
  box.className = "rbody";
  box.appendChild(clean(art.content, j.url || n.url));
  /* Ảnh đại diện (og:image) thường nằm ngoài thân bài: thêm vào đầu nếu bài không có ảnh nào */
  if (og && !box.querySelector("img")) box.prepend(clean(`<img src="${esc(og)}" alt="">`, j.url || n.url));
  /* Bỏ tiêu đề lặp lại ở đầu bài (đã có tiêu đề trong khung) */
  const h = box.querySelector("h1,h2");
  if (h && h.textContent.trim().toLowerCase() === (n.title || "").trim().toLowerCase()) h.remove();
  const mins = Math.max(1, Math.round((art.textContent || "").split(/\s+/).length / 220));
  return {node: box, byline: art.byline || "", mins};
}

/* ---------- Reddit ---------- */
function rtime(sec) { return cfg.fmt(new Date(sec * 1000).toISOString()); }
function rcomment(c, depth) {
  if (!c || c.kind !== "t1") return "";
  const d = c.data, kids = d.replies?.data?.children?.filter(k => k.kind === "t1") || [];
  return `<li class="rc"><div class="rch"><b>${esc(d.author)}</b>${d.is_submitter ? '<span class="op">OP</span>' : ""}<span>${esc(d.score)} điểm · ${esc(rtime(d.created_utc))}</span></div>
<div class="rcb" data-html="${esc(d.body_html || "")}"></div>
${kids.length ? (depth >= 3 ? `<details><summary>${kids.length} trả lời nữa</summary><ul>${kids.map(k => rcomment(k, depth + 1)).join("")}</ul></details>` : `<ul>${kids.map(k => rcomment(k, depth + 1)).join("")}</ul>`) : ""}</li>`;
}
async function readReddit(n, my) {
  const id = redditId(n.url);
  await libs();
  let j;
  try {
    const r = await timed(`https://www.reddit.com/comments/${id}.json?raw_json=1&limit=150&depth=6&sort=top`, {credentials: "omit"});
    if (!r.ok) throw 0;
    j = await r.json();
  } catch (e) { throw {kind: "reddit", id}; }
  if (my !== seq) return;
  const p = j?.[0]?.data?.children?.[0]?.data;
  if (!p) throw {kind: "reddit", id};
  const comments = (j[1]?.data?.children || []).filter(c => c.kind === "t1");
  const box = document.createElement("div");
  box.className = "rbody reddit";
  const img = p.preview?.images?.[0]?.source?.url;
  box.innerHTML = `<p class="rsub"><b>r/${esc(p.subreddit)}</b> · u/${esc(p.author)} · ${esc(p.score)} điểm · ${esc(p.num_comments)} bình luận</p>
<div class="rpost" data-html="${esc(p.selftext_html || "")}"></div>
${!p.is_self && p.url ? `<p><a class="rlink" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">${esc(host(p.url))} ↗</a></p>` : ""}
${img && !p.is_self ? `<img src="${esc(img)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ""}
<h3 class="rch3">Bình luận (${comments.length}${p.num_comments > comments.length ? "/" + esc(p.num_comments) : ""})</h3>
${comments.length ? `<ul class="rcs">${comments.map(c => rcomment(c, 0)).join("")}</ul>` : "<p>Chưa có bình luận.</p>"}`;
  /* body_html của Reddit có lúc bị mã hoá thực thể (&lt;div…): giải mã một lần trước khi làm sạch */
  const unent = h => /^\s*&lt;/.test(h) ? new DOMParser().parseFromString(h, "text/html").documentElement.textContent : h;
  box.querySelectorAll("[data-html]").forEach(el => { el.appendChild(clean(unent(el.dataset.html), n.url)); el.removeAttribute("data-html"); });
  box.querySelectorAll("img").forEach(i => { if (!/^https:/.test(i.src)) i.remove(); });
  return {node: box, byline: "", mins: 0};
}
function redditEmbed(n) {
  const u = new URL(n.url);
  const theme = document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  const f = document.createElement("iframe");
  f.className = "rembed";
  f.title = "Bài đăng Reddit";
  f.loading = "lazy";
  f.referrerPolicy = "no-referrer";
  f.setAttribute("sandbox", "allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox");
  f.src = `https://embed.reddit.com${u.pathname.replace(/\/?$/, "/")}?embed=true&showmedia=true&theme=${theme}`;
  return f;
}

/* ---------- Khung ---------- */
function build() {
  dlg = document.createElement("dialog");
  dlg.id = "reader";
  dlg.className = "reader";
  dlg.setAttribute("aria-labelledby", "rtitle");
  dlg.setAttribute("data-nosnippet", "");
  dlg.innerHTML = `<div class="rbar">
  <button type="button" class="rbtn rclose" data-r="close" aria-label="Đóng khung đọc (Esc)"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
  <span class="rsrc mono" id="rsrc"></span>
  <span class="rnav"><button type="button" class="rbtn" data-r="prev" aria-label="Tin trước (phím K)"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg></button><button type="button" class="rbtn" data-r="next" aria-label="Tin sau (phím J)"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></button></span>
  <a class="rorig" id="rorig" target="_blank" rel="noopener noreferrer">Mở bài gốc <span aria-hidden="true">↗</span><span class="sr"> (tab mới)</span></a>
</div>
<div class="rscroll" id="rscroll"><article class="rart"><header class="rhead"><h2 id="rtitle"></h2><p class="rmeta" id="rmeta"></p></header><div id="rbody"></div>
<footer class="rfoot" id="rfoot"></footer></article></div>`;
  document.body.appendChild(dlg);
  body = $("rbody");
  dlg.addEventListener("click", e => {
    if (e.target === dlg) return close();
    const b = e.target.closest("[data-r]");
    if (!b) return;
    const a = b.dataset.r;
    if (a === "close") close();
    else if (a === "prev" || a === "next") step(a === "next" ? 1 : -1);
    else if (a === "retry" && cur) show(cur);
    else if (a === "embed" && cur) { body.replaceChildren(redditEmbed(cur)); }
  });
  dlg.addEventListener("cancel", e => { e.preventDefault(); close(); });
  dlg.addEventListener("keydown", e => {
    if (e.target.closest("input,textarea,select") || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "j" || e.key === "J") { e.preventDefault(); step(1); }
    if (e.key === "k" || e.key === "K") { e.preventDefault(); step(-1); }
  });
  addEventListener("popstate", () => { if (dlg.open) { pushed = false; close(true); } });
}

function step(d) {
  const L = cfg.list(), i = L.findIndex(x => x.id === cur?.id);
  const n = L[i + d];
  if (n) show(n);
}
function syncNav() {
  const L = cfg.list(), i = L.findIndex(x => x.id === cur?.id);
  dlg.querySelector('[data-r="prev"]').disabled = i <= 0;
  dlg.querySelector('[data-r="next"]').disabled = i < 0 || i >= L.length - 1;
}

function fallback(n, msg, extra = "") {
  return `<div class="rnote"><p>${msg}</p>${n.summary ? `<blockquote>${esc(n.summary)}</blockquote>` : ""}
<p class="racts"><a class="rbig" href="${esc(n.url)}" target="_blank" rel="noopener noreferrer">Đọc bài gốc trên ${esc(host(n.url))} <span aria-hidden="true">↗</span></a>${extra}</p></div>`;
}
const translate = u => `https://translate.google.com/translate?sl=auto&tl=vi&u=${encodeURIComponent(u)}`;

async function show(n) {
  cur = n;
  const my = ++seq;
  $("rsrc").textContent = cfg.srcName(n.source);
  $("rtitle").textContent = n.title;
  $("rmeta").textContent = [n.author, cfg.fmt(n.published)].filter(Boolean).join(" · ");
  $("rorig").href = n.url;
  $("rfoot").innerHTML = "";
  $("rscroll").scrollTop = 0;
  syncNav();
  body.setAttribute("aria-busy", "true");
  body.innerHTML = '<div class="rload" role="status"><i></i><i></i><i></i><i></i><span class="sr">Đang tải bài…</span></div>';
  try {
    const res = redditId(n.url) ? await readReddit(n, my)
      : isBlocked(n.url) ? (() => { throw {kind: "cf"}; })()
      : await readArticle(n, my);
    if (my !== seq || !res) return;
    body.replaceChildren(res.node);
    const extra = [res.byline && !n.author ? res.byline : "", res.mins ? `${res.mins} phút đọc` : ""].filter(Boolean);
    if (extra.length) $("rmeta").textContent += " · " + extra.join(" · ");
    $("rfoot").innerHTML = `<p>Nội dung được tải trực tiếp từ <b>${esc(host(n.url))}</b> lúc bạn mở và không được Serpbeat lưu lại. Bản quyền thuộc về tác giả và trang gốc.</p>
<p class="racts"><a class="rbig" href="${esc(n.url)}" target="_blank" rel="noopener noreferrer">Đọc trên trang gốc <span aria-hidden="true">↗</span></a>${n.lang !== "vi" ? `<a href="${esc(translate(n.url))}" target="_blank" rel="noopener noreferrer">Dịch sang tiếng Việt (Google Dịch) ↗</a>` : ""}</p>`;
  } catch (err) {
    if (my !== seq) return;
    const k = err?.kind;
    const tr = n.lang !== "vi" ? `<a href="${esc(translate(n.url))}" target="_blank" rel="noopener noreferrer">Đọc bản dịch tiếng Việt ↗</a>` : "";
    body.innerHTML =
      k === "cf" ? fallback(n, `${esc(host(n.url))} chặn mọi trình tải tự động bằng Cloudflare, nên Serpbeat không lấy được toàn bài để hiện ở đây.`)
      : k === "reddit" ? fallback(n, "Reddit không cho tải thread trực tiếp lúc này (có thể do giới hạn lượt truy cập).", `<button type="button" class="rbtn2" data-r="embed">Xem khung nhúng của Reddit</button>`)
      : k === "noproxy" ? fallback(n, "Chưa bật tính năng tải toàn bài.", tr)
      : k === "blocked" ? fallback(n, `${esc(host(n.url))} từ chối cho tải bài${err.status ? ` (mã ${esc(err.status)})` : ""}.`, tr)
      : k === "empty" ? fallback(n, "Không tách được nội dung chính của trang này (có thể là trang danh sách, video hoặc cần đăng nhập).", tr)
      : fallback(n, `Không tải được bài${k === "timeout" ? " (quá thời gian chờ)" : ""}.`, `<button type="button" class="rbtn2" data-r="retry">Thử lại</button>${tr}`);
  } finally {
    if (my === seq) body.setAttribute("aria-busy", "false");
  }
}

function open(n) {
  if (!dlg) build();
  if (!dlg.open) {
    lastFocus = document.activeElement;
    dlg.showModal();
    document.documentElement.classList.add("reading");
    try { history.pushState({serpReader: 1}, ""); pushed = true; } catch (e) {}
  }
  show(n);
  dlg.querySelector(".rclose").focus();
}
function close(fromPop) {
  if (!dlg?.open) return;
  seq++;
  dlg.close();
  document.documentElement.classList.remove("reading");
  if (!fromPop && pushed) { pushed = false; history.back(); }
  /* Trả focus về đúng tin đang đọc (có thể đã chuyển sang tin khác bằng J/K) */
  const sel = cur && `a[data-read="${CSS.escape(cur.id)}"]`, a = sel && (document.querySelector("#feed " + sel) || document.querySelector(".hero " + sel));
  (a || lastFocus)?.focus?.({preventScroll: !a});
  if (a) a.scrollIntoView({block: "nearest"});
}

window.SerpReader = {
  init(o) { cfg = {...cfg, ...o}; },
  open
};
})();
