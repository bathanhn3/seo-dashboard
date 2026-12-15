/**
 * Serpbeat – trạm tải bài cho khung đọc (dán vào project Apps Script "SEO Dashboard - Refresh feeds").
 * Triển khai: Deploy > New deployment > Web app, Execute as: Me, Who has access: Anyone.
 * Dashboard gọi: <WEB_APP_URL>?url=<link bài>  ->  JSON {ok, status, url, html}
 * - Chỉ nhận link từ các trang trong READER_HOSTS (để người lạ không dùng làm proxy tự do).
 * - Không lưu gì: tải lúc được gọi, trả HTML đã bỏ script/style, rồi thôi.
 * - BHW chặn máy chủ Google (Cloudflare) nên trả 403, dashboard tự hiện link gốc.
 * - Search Engine Land cũng chặn, nên lấy phần đầu bài từ RSS đã có trong tab "sel" của Sheet (kind: 'feed').
 */
const READER_HOSTS = [
  'developers.google.com', 'status.search.google.com', 'blog.google',
  'searchenginejournal.com', 'seroundtable.com', 'ahrefs.com', 'semrush.com',
  'seongon.com', 'moz.com', 'searchengineland.com', 'blackhatworld.com'
];
const READER_MAX = 1500000; // ký tự HTML tối đa trả về

function doGet(e) {
  let url = String((e && e.parameter && e.parameter.url) || '');
  if (!readerAllowed_(url)) return readerOut_({ ok: false, status: 400, error: 'host_not_allowed' });
  // Search Engine Land chặn máy chủ Google, nhưng RSS của họ (đã có trong tab "sel" nhờ IMPORTFEED) chứa phần đầu bài
  if (/^https:\/\/(www\.)?searchengineland\.com\//i.test(url)) return readerFromSheet_('sel', url);
  try {
    let res, code;
    // Tự đi theo tối đa 4 lần chuyển hướng, mỗi lần đều kiểm tra lại danh sách trang được phép
    for (let i = 0; i < 5; i++) {
      res = UrlFetchApp.fetch(url, {
        muteHttpExceptions: true, followRedirects: false, validateHttpsCertificates: true,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
          'Accept': 'text/html,application/xhtml+xml',
          'Accept-Language': 'en-US,en;q=0.9,vi;q=0.8'
        }
      });
      code = res.getResponseCode();
      if (code < 300 || code >= 400) break;
      const h = res.getAllHeaders(), loc = h.Location || h.location;
      if (!loc) break;
      url = readerAbs_(String(Array.isArray(loc) ? loc[0] : loc), url);
      if (!readerAllowed_(url)) return readerOut_({ ok: false, status: code, error: 'redirect_not_allowed' });
    }
    if (code !== 200) return readerOut_({ ok: false, status: code, url: url, error: 'http_' + code });
    let html = res.getContentText();
    html = html
      .replace(/<script\b[\s\S]*?<\/script>/gi, '')
      .replace(/<style\b[\s\S]*?<\/style>/gi, '')
      .replace(/<svg\b[\s\S]*?<\/svg>/gi, '')
      .replace(/<!--[\s\S]*?-->/g, '');
    if (html.length > READER_MAX) html = html.slice(0, READER_MAX);
    return readerOut_({ ok: true, status: 200, url: url, html: html });
  } catch (err) {
    return readerOut_({ ok: false, status: 0, error: String(err).slice(0, 200) });
  }
}

// Tìm bài trong tab của Sheet (cột: Title, Author, URL, Date Created, Summary) và trả phần tóm tắt dài từ RSS
function readerFromSheet_(tab, url) {
  const norm = function (u) { return String(u).replace(/[?#].*$/, '').replace(/\/+$/, '').toLowerCase(); };
  const rows = SpreadsheetApp.openById(SHEET_ID).getSheetByName(tab).getDataRange().getDisplayValues();
  const want = norm(url);
  for (let i = 1; i < rows.length; i++) {
    if (norm(rows[i][2]) === want && rows[i][4]) {
      return readerOut_({ ok: true, status: 200, url: url, kind: 'feed', title: rows[i][0], author: rows[i][1], text: rows[i][4] });
    }
  }
  return readerOut_({ ok: false, status: 404, error: 'not_in_sheet' });
}

function readerAllowed_(u) {
  const m = /^https:\/\/([^\/?#:@]+)(?:[\/?#]|$)/i.exec(u);
  if (!m) return false;
  const h = m[1].toLowerCase();
  return READER_HOSTS.some(function (d) { return h === d || h.slice(-(d.length + 1)) === '.' + d; });
}
function readerAbs_(loc, base) {
  if (/^https?:\/\//i.test(loc)) return loc;
  const m = /^(https?:\/\/[^\/]+)/i.exec(base);
  if (loc.slice(0, 2) === '//') return 'https:' + loc;
  return loc.charAt(0) === '/' ? m[1] + loc : base.replace(/[^\/]*$/, '') + loc;
}
function readerOut_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/* Chạy thử trong trình soạn thảo: chọn hàm này rồi bấm Run, xem Execution log */
function testReader() {
  ['https://moz.com/blog', 'https://www.searchenginejournal.com/', 'https://www.blackhatworld.com/', 'https://example.com/']
    .forEach(function (u) {
      const o = JSON.parse(doGet({ parameter: { url: u } }).getContent());
      Logger.log(u + ' -> ' + o.status + ' ' + (o.ok ? o.html.length + ' ký tự' : o.error));
    });
}
