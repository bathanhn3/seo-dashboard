/**
 * Nhập bài Nghiện SEO vào Sheet AGrowth.
 * Nguồn: trang công khai của kênh Telegram "Nghiện SEO Announcement" (t.me/s/nghienseoofficial).
 * Ban quản trị nhóm Facebook facebook.com/groups/nghienseo chia sẻ bài lên kênh này, kèm link bài Facebook.
 * Tất cả ghi vào một tab 'Nghiện SEO'. Bài gốc = link bài trong group Facebook nếu có, không thì link Telegram.
 * Không cần đăng nhập Facebook hay Telegram.
 *
 * Chạy lần đầu: setupNghienSeo()  (tạo tab, khối Tổng hợp, lịch chạy mỗi ngày, rồi nhập lần đầu)
 * Chạy tay:     importNghienSeo()
 */
const NS = {
  SHEET_ID: '194NRG3Yem6mRu2-Bz81FRrGfpnsrdtRmdq7zQhXOJNU',  // AGrowth — Danh sách social & forum
  CHANNEL: 'nghienseoofficial',
  TAB: 'Nghiện SEO',
  OLD_TABS: ['Facebook – Nghiện SEO', 'Telegram – Nghiện SEO'],  // tên cũ, tự đổi/xoá khi setup
  SUMMARY_TAB: 'Tổng hợp',
  BLOCK_LABEL: 'Nghiện SEO',
  MAX_ROWS: 50,
  MAX_SUMMARY: 15,
  FIRST_RUN_PAGES: 3,                    // 3 trang x 20 bài
  TZ: 'Asia/Bangkok',
  STATUS: 'Nguồn: Nghiện SEO',
  HEADER: ['Tiêu đề', 'Ngày đăng', 'Bài gốc', 'Xem nhanh', 'Ngày nhập', 'Khóa bài', 'Trạng thái', 'Ghi chú'],
};

function setupNghienSeo() {
  const ss = SpreadsheetApp.openById(NS.SHEET_ID);
  // đổi tên tab cũ (giữ công thức Tổng hợp trỏ theo), xoá tab Telegram tách riêng trước đây
  const oldFb = ss.getSheetByName(NS.OLD_TABS[0]);
  if (oldFb && !ss.getSheetByName(NS.TAB)) oldFb.setName(NS.TAB);
  const oldTg = ss.getSheetByName(NS.OLD_TABS[1]);
  if (oldTg) ss.deleteSheet(oldTg);
  [NS.TAB].forEach(name => {
    let sh = ss.getSheetByName(name);
    if (!sh) sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, 8).setValues([NS.HEADER]).setFontWeight('bold').setBackground('#C9DAF8');
    sh.setFrozenRows(1);
    sh.getRange('A:D').setWrap(true);
    sh.setColumnWidth(1, 320); sh.setColumnWidth(2, 100); sh.setColumnWidth(3, 300); sh.setColumnWidth(4, 420);
    sh.getRange('A2:H').setNumberFormat('@');
    sh.hideColumns(5, 4);
  });
  ensureSummaryBlock_();
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'importNghienSeo')
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('importNghienSeo').timeBased().everyDays(1).atHour(7).inTimezone(NS.TZ).create();
  return importNghienSeo(NS.FIRST_RUN_PAGES);
}

function importNghienSeo(pages) {
  pages = typeof pages === 'number' ? pages : 1;  // trigger truyền event object
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const fetched = fetchPosts_(pages);
    if (!fetched.length) throw new Error('Không đọc được bài nào từ t.me/s/' + NS.CHANNEL + ', giữ nguyên dữ liệu cũ');
    const today = Utilities.formatDate(new Date(), NS.TZ, 'yyyy-MM-dd');
    const res = writeTab_(NS.TAB, fetched, today);
    updateSummaryLabel_(today);
    console.log(JSON.stringify(res));
    return res;
  } finally {
    lock.releaseLock();
  }
}

function writeTab_(tabName, posts, today) {
  const sh = SpreadsheetApp.openById(NS.SHEET_ID).getSheetByName(tabName);
  if (!sh) throw new Error('Chưa có tab ' + tabName + ', chạy setupNghienSeo() trước');
  const last = sh.getLastRow();
  const existing = last > 1 ? sh.getRange(2, 1, last - 1, 8).getDisplayValues() : [];
  const map = new Map();
  existing.forEach((r, i) => { if (r[5]) map.set(r[5], { row: r, order: i }); });

  let added = 0, dup = 0;
  posts.forEach(p => {
    const old = map.get(p.key);
    if (old) {
      dup++;
      const r = old.row;
      // gộp: không xoá dữ liệu đã có, giữ ngày nhập đầu và ghi chú biên tập
      r[0] = r[0] || p.title; r[1] = r[1] || p.date; r[2] = r[2] || p.url;
      r[3] = r[3] || p.summary; r[6] = p.status;
      if (!r[7] || /^(Telegram: |Link lấy qua|Website: |Bài chỉ đăng)/.test(r[7])) r[7] = p.notes;  // chỉ thay ghi chú tự sinh
      old.sortTs = p.ts;
    } else {
      added++;
      map.set(p.key, { row: [p.title, p.date, p.url, p.summary, today, p.key, p.status, p.notes], sortTs: p.ts, order: 1e6 });
    }
  });

  const all = [...map.values()].sort((a, b) => {
    const da = a.row[1] || '', db = b.row[1] || '';
    if (da !== db) return da ? (db ? (da < db ? 1 : -1) : -1) : 1;
    if (a.sortTs && b.sortTs) return b.sortTs - a.sortTs;
    return a.order - b.order;
  });
  const rows = all.slice(0, NS.MAX_ROWS).map(x => x.row.map(safeText_));

  sh.getRange(2, 1, Math.max(last - 1, 1), 8).clearContent();
  if (rows.length) sh.getRange(2, 1, rows.length, 8).setNumberFormat('@').setValues(rows);
  return {
    read: posts.length, added, duplicate: dup, rows: rows.length,
    needReview: rows.filter(r => r[6] === 'Cần xem lại').length, newest: rows[0] ? rows[0][1] : '',
  };
}

/* ---------- đọc trang Telegram công khai ---------- */
function fetchPosts_(pages) {
  const out = [], seen = new Set();
  let before = '';
  for (let i = 0; i < pages; i++) {
    const url = 'https://t.me/s/' + NS.CHANNEL + (before ? '?before=' + before : '');
    const res = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true });
    if (res.getResponseCode() !== 200) break;
    const posts = parsePage_(res.getContentText('UTF-8'));
    if (!posts.length) break;
    posts.forEach(p => { if (!seen.has(p.key)) { seen.add(p.key); out.push(p); } });
    before = Math.min.apply(null, posts.map(p => p.tgId));
  }
  return out;
}

function parsePage_(html) {
  const chunks = html.split('data-post="' + NS.CHANNEL + '/').slice(1);
  const posts = [];
  chunks.forEach(c => {
    const tgId = Number((c.match(/^(\d+)"/) || [])[1]);
    if (!tgId) return;
    const dt = (c.match(/<time datetime="([^"]+)"/) || [])[1] || '';
    const s = c.indexOf('tgme_widget_message_text');
    let body = '';
    if (s >= 0) {
      const from = c.indexOf('>', s) + 1;
      let end = c.indexOf('<div class="tgme_widget_message_footer', from);
      if (end < 0) end = c.length;
      body = c.slice(from, end).replace(/<\/div>\s*$/, '');
    }
    const links = [...body.matchAll(/href="([^"]+)"/g)].map(m => decode_(m[1]));
    const fb = links.map(fbPost_).find(Boolean);
    const site = links.find(h => /nghienseo\.com\/t\//.test(h));
    const text = decode_(body.replace(/<br\s*\/?>/g, '\n').replace(/<[^>]+>/g, ''));
    const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
    let title = (lines[0] || '').replace(/^[^\p{L}\p{N}]+/u, '').trim();
    let rest = lines.slice(1).filter(l => !/^Link (trên website|bài viết trên Facebook)/i.test(l.replace(/^[^\p{L}]+/u, ''))).join(' ');
    if (title.length > 140) { rest = title + ' ' + rest; title = cut_(title, 120); }
    const tgUrl = 'https://t.me/' + NS.CHANNEL + '/' + tgId;
    const dateOk = /^\d{4}-\d\d-\d\d/.test(dt);
    const notes = ['Telegram: ' + tgUrl, site ? 'Website: ' + site : '', fb ? '' : 'Không có link Facebook', 'Ngày đăng theo giờ đăng trên Telegram'];
    let status = NS.STATUS;
    if (!title) { status = 'Cần xem lại'; title = 'Bài Telegram #' + tgId + ' (chỉ có ảnh/video)'; }
    posts.push({
      tgId,
      fb: !!fb,
      key: fb ? 'fb_nghienseo:' + fb.id : 'tg_' + NS.CHANNEL + ':' + tgId,
      url: fb ? fb.url : tgUrl,
      title,
      summary: cut_(rest.replace(/\s+/g, ' ').trim(), 150),
      date: dateOk ? Utilities.formatDate(new Date(dt), NS.TZ, 'yyyy-MM-dd') : '',
      ts: dateOk ? new Date(dt).getTime() : 0,
      notes: notes.filter(Boolean).join(' · '),
      status,
    });
  });
  return posts.map(p => { if (p.status === 'Cần xem lại') p.notes += ' · Cần xem lại'; return p; });
}

function fbPost_(h) {
  if (!/facebook\.com\/groups\//.test(h)) return null;
  let m = h.match(/facebook\.com\/groups\/([^\/?#]+)\/(?:posts|permalink)\/(\d+)/);
  if (m) return { id: m[2], url: 'https://www.facebook.com/groups/' + m[1] + '/posts/' + m[2] + '/' };
  m = h.match(/facebook\.com\/groups\/([^\/?#]+)\/?\?[^#]*multi_permalinks=(\d+)/);
  if (m) return { id: m[2], url: 'https://www.facebook.com/groups/' + m[1] + '/posts/' + m[2] + '/' };
  return null;
}

function decode_(s) {
  return String(s)
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
}

function cut_(s, n) {
  if (s.length <= n) return s;
  const c = s.slice(0, n);
  const sp = c.lastIndexOf(' ');
  return (sp > n * 0.6 ? c.slice(0, sp) : c).replace(/[\s,.;:–-]+$/, '') + '…';
}

function safeText_(v) {
  v = v == null ? '' : String(v);
  return /^[=+\-@]/.test(v) ? "'" + v : v;
}

/* ---------- khối trong tab Tổng hợp ---------- */
function findBlockRow_(sh) {
  const last = sh.getLastRow();
  const col = sh.getRange(1, 1, last, 1).getDisplayValues();
  for (let i = 0; i < col.length; i++) if (String(col[i][0]).indexOf(NS.BLOCK_LABEL) === 0) return i + 1;
  return 0;
}

function ensureSummaryBlock_() {
  const sh = SpreadsheetApp.openById(NS.SHEET_ID).getSheetByName(NS.SUMMARY_TAB);
  if (findBlockRow_(sh)) return;
  const last = sh.getLastRow();
  const start = last + 3;                      // 2 dòng trống như các khối khác
  // lấy định dạng của khối liền trước (tên nguồn + tiêu đề cột + 15 dòng)
  const col = sh.getRange(1, 1, last, 1).getDisplayValues();
  let prev = 0;
  for (let i = col.length - 1; i >= 0; i--) if (col[i][0] === 'Tiêu đề') { prev = i; break; } // i = hàng tiêu đề (0-based) -> tên nguồn ở hàng i
  if (prev) sh.getRange(prev, 1, 17, 4).copyTo(sh.getRange(start, 1, 17, 4), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
  sh.getRange(start + 1, 1, 1, 4).setValues([['Tiêu đề', 'Ngày đăng', 'Bài gốc', 'Xem nhanh']]);
  const t = "'" + NS.TAB + "'!";
  const f = [];
  for (let k = 0; k < NS.MAX_SUMMARY; k++) {
    const r = k + 2;
    f.push([
      '=IF(' + t + 'A' + r + '="","",' + t + 'A' + r + ')',
      '=IF(' + t + 'B' + r + '="","",' + t + 'B' + r + ')',
      '=IF(' + t + 'C' + r + '="","",HYPERLINK(' + t + 'C' + r + ',' + t + 'C' + r + '))',
      '=IF(' + t + 'D' + r + '="","",' + t + 'D' + r + ')',
    ]);
  }
  sh.getRange(start + 2, 1, NS.MAX_SUMMARY, 4).setFormulas(f);
  sh.getRange(start, 1).setValue(NS.BLOCK_LABEL + ' · Nhập ngày');
}

function updateSummaryLabel_(today) {
  const sh = SpreadsheetApp.openById(NS.SHEET_ID).getSheetByName(NS.SUMMARY_TAB);
  const row = findBlockRow_(sh);
  if (!row) return;
  const d = today.split('-');
  sh.getRange(row, 1).setValue(NS.BLOCK_LABEL + ' · Nhập ngày ' + d[2] + '/' + d[1] + '/' + d[0]);
}
