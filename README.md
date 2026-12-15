# Serpbeat (seo-dashboard)

Dashboard tổng hợp tin SEO mới nhất (tiếng Anh + tiếng Việt), tự cập nhật mỗi 2 giờ bằng GitHub Actions và chạy miễn phí trên GitHub Pages.

- Trang chủ `/seo-dashboard/`: dashboard tin SEO
- Blog cũ: `/seo-dashboard/blog/`

[![Update news & deploy](https://github.com/bathanhn3/seo-dashboard/actions/workflows/update-and-deploy.yml/badge.svg)](https://github.com/bathanhn3/seo-dashboard/actions/workflows/update-and-deploy.yml)

## Cách hoạt động

```
GitHub Actions (cron mỗi 2 giờ, phút 17 UTC)
  └─ scripts/fetch_news.py: lấy RSS -> chuẩn hoá -> khử trùng -> gắn chủ đề
       └─ ghi data/news.json + data/status.json
  └─ scripts/build_community.py: lọc thread diễn đàn -> gắn nhóm/nhãn -> đếm xu hướng -> data/community.json
       └─ commit data/ (nếu đổi)
            └─ bundle exec jekyll build (Jekyll 4.3) -> deploy GitHub Pages
Trình duyệt tải data/*.json rồi vẽ giao diện (assets/js/dashboard.js)
```

| Thư mục / file | Vai trò |
|---|---|
| `config/sources.yml` | Danh sách nguồn: bật/tắt, URL feed, ngôn ngữ, ưu tiên |
| `config/topics.yml` | Từ điển chủ đề và luật "Quan trọng" (không dùng AI) |
| `config/community.yml` | Nhóm từ khoá và nhãn (Vấn đề khách hàng, Ý tưởng content, Rao vặt) cho trang Cộng đồng |
| `cong-dong/index.html` | Trang Cộng đồng: xu hướng diễn đàn theo nhóm, lọc thread, lưu ý tưởng content (`assets/js/community.js`) |
| `data/community.json` | Thread diễn đàn đã gắn nhóm + số đếm theo tuần (Actions tạo) |
| `scripts/` | Bộ lấy tin Python |
| `data/news.json` | Tin trong 90 ngày gần nhất (Actions tạo) |
| `data/status.json` | Tình trạng từng nguồn (Actions tạo) |
| `data/kb.json` | Khu "Kiến thức SEO" (sửa tay) |
| `data/archive/YYYY-MM.json` | Tin cũ hơn 90 ngày |
| `.github/workflows/update-and-deploy.yml` | Lấy tin + build + deploy |
| `.github/workflows/ci.yml` | Chạy test khi mở pull request |

## Việc thường làm

**Thêm/tắt nguồn:** sửa `config/sources.yml` (`enabled: true/false`). Không cần sửa code.

**Sửa khu Kiến thức SEO:** sửa `data/kb.json` ngay trên GitHub. Mỗi bài là `["Tiêu đề", "Nguồn/ghi chú", "https://link"]`.

**Sửa từ khoá trang Cộng đồng:** sửa `config/community.yml` (thêm nhóm, thêm từ khoá, đổi nhãn). Lần chạy kế tiếp áp dụng. Nguồn được tính là mọi nguồn có `kind: forum` hoặc `community` trong `sources.yml`.

**Chạy cập nhật ngay:** tab Actions → *Update news & deploy* → *Run workflow*.

**Bật nguồn qua Google Sheet (Search Engine Land, BlackHatWorld 10 chuyên mục SEO):** publish từng tab IMPORTFEED dạng CSV, rồi thêm Repository variables `SHEET_CSV_SEL`, `SHEET_CSV_BHW` (Settings → Secrets and variables → Actions → Variables) với URL CSV, và đặt `enabled: true` cho `sel`/`bhw` trong `sources.yml`. CSV cần các cột `Title, Author, URL, Date Created, Summary`, múi giờ Sheet GMT+7.

**Reddit:** không dùng RSS của Reddit (đã ngừng, và Reddit chặn máy chủ Google). Tạo Google Alerts `site:reddit.com/r/SEO`, `site:reddit.com/r/bigseo`, `site:reddit.com/r/TechSEO` (Deliver to: RSS feed, As-it-happens, All results) trên cùng tài khoản với Sheet. Apps Script `fetchRedditAlerts()` gộp các feed này mỗi giờ, đổi link `google.com/url?...` thành link reddit thật và cộng dồn vào tab `reddit` (nguồn `reddit` trong `sources.yml`).

## Chạy trên máy

```bash
pip install -r requirements-dev.txt
python -m pytest                                   # test
python scripts/fetch_news.py --only sej,gsc        # lấy thử vài nguồn (ghi vào data/)
python scripts/fetch_news.py --dry-run             # lấy nhưng không ghi file
python scripts/fetch_news.py --offline tests/fixtures/feeds   # dùng feed mẫu

bundle install
bundle exec jekyll serve                           # http://localhost:4000/seo-dashboard/
```

## Cài đặt GitHub cần có

- Settings → Pages → Build and deployment → Source = **GitHub Actions**.
- Workflow tự khai báo quyền (`contents: write` để commit dữ liệu, `pages`, `id-token`).
- Repo public: phút Actions miễn phí. GitHub có thể tắt cron nếu repo không có hoạt động 60 ngày; commit dữ liệu tự động thường đủ để giữ hoạt động, nếu nhận email cảnh báo thì bấm *Enable* lại.

## Nguyên tắc

- Chi phí bằng 0: không server, không API trả phí.
- Không lách Cloudflare: nguồn chặn máy chủ thì đi qua Google Sheet IMPORTFEED.
- Chỉ hiện tiêu đề, đoạn trích ngắn và link về bài gốc.
