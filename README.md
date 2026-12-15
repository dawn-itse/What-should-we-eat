# Ăn Gì Đây — Hệ Thống Gợi Ý Món Ăn Theo Ngân Sách, Vị Trí & Feedback (SOA Architecture)

Dự án xây dựng ứng dụng **Ăn Gì Đây** theo kiến trúc **Service-Oriented Architecture (SOA) / Microservices** chạy hoàn toàn bằng **Docker Compose** (đã loại bỏ chế độ chạy rời bằng `npm`), tách riêng **7 database MySQL 8.4 độc lập theo từng service**, tích hợp giám sát **Prometheus + Grafana** và hỗ trợ truy cập Internet qua **ngrok (HTTPS)**.

---

## 1. Cấu trúc dự án

```text
Finally_SOA/
├── start-all.bat / start-all.ps1    # Cấu hình, khởi chạy stack (Localhost hoặc ngrok) & chạy 6 bài test API
├── shut-down.bat / shut-down.ps1    # Dừng stack, tùy chọn xóa volume dữ liệu và file .env
├── create-admin.ps1                 # Tạo thêm tài khoản Quản trị viên (Admin) trong container Auth
├── frontend/                        # Giao diện người dùng (index.html) và cổng quản trị (admin.html)
├── backend/
│   ├── Dockerfile                   # Image Node.js dùng chung cho API Gateway và 7 Microservices
│   ├── compose.yaml                 # Stack: MySQL 8.4, db-init, 7 services, Gateway, Prometheus, Grafana, ngrok
│   ├── .env.example                 # Mẫu biến môi trường Docker, Goong, Meteosource, Grafana & ngrok
│   ├── database/                    # Khởi tạo & phân quyền tách biệt 7 database MySQL
│   ├── lib/                         # HTTP helpers, Auth client, Prometheus metrics (prom-client)
│   ├── api-gateway/                 # API Gateway (4000): Reverse Proxy, Auth Guard, BFF, Proxy Grafana/Prometheus & ngrok HTTPS probe
│   └── services/                    # 7 Microservices nghiệp vụ độc lập (4001–4007)
├── monitoring/
│   ├── prometheus/                  # prometheus.yml (scrape 8 services + probe HTTPS ngrok) & alerts.yml
│   ├── grafana/                     # Datasource và dashboard 14 ô được nạp tự động
│   └── ngrok/                       # ngrok.yml (tunnel mặc định angiday-app -> gateway:4000)
├── shared/                          # Quy tắc chuẩn hóa tên món dùng chung Frontend & Backend
└── docs/                            # Kiến trúc SOA, ERD, Use Case & Bảng phân công
```

---

## 2. Kiến trúc tách Database theo từng Service (Database-per-Service)

Container `db-init` tự động khởi tạo **7 database MySQL 8.4 riêng biệt** kèm **7 tài khoản & mật khẩu độc lập** (mỗi tài khoản chỉ được cấp quyền CRUD trên đúng các bảng thuộc service của mình):

| Service                     | Container & Cổng nội bộ | Database MySQL riêng                 | Endpoint Metrics                                           |
| --------------------------- | -------------------------- | ------------------------------------- | ---------------------------------------------------------- |
| **API Gateway**       | `gateway:4000`           | *(Không truy cập DB trực tiếp)* | `/metrics` & `/metrics/ngrok` *(chặn qua Internet)* |
| **Context & Weather** | `weather:4001`           | `angiday_weather`                   | `/metrics`                                               |
| **NLP Conversation**  | `nlp:4002`               | `angiday_nlp`                       | `/metrics`                                               |
| **Restaurant Search** | `search:4003`            | `angiday_search`                    | `/metrics`                                               |
| **Routing & Geo**     | `geo:4004`               | `angiday_geo`                       | `/metrics`                                               |
| **Feedback & Review** | `feedback:4005`          | `angiday_feedback`                  | `/metrics`                                               |
| **User Preference**   | `preference:4006`        | `angiday_preference`                | `/metrics`                                               |
| **Auth**              | `auth:4007`              | `angiday_auth`                      | `/metrics`                                               |

---

## 3. Tài khoản & Mật khẩu test mặc định

Dữ liệu seed tạo sẵn đầy đủ tài khoản để demo ngay không cần thiết lập thủ công:

| Vai trò / Hệ thống               | Đường dẫn Localhost                                                           | Đường dẫn qua ngrok (HTTPS)     | Tài khoản / Email                | Mật khẩu                                                                  |
| ----------------------------------- | --------------------------------------------------------------------------------- | ----------------------------------- | ---------------------------------- | --------------------------------------------------------------------------- |
| **Người dùng mẫu (User)** | `http://localhost:4000/`                                                        | `https://<ngrok-url>/`            | `minh.quan@angiday.vn`           | `User12345`                                                               |
| **Quản trị viên (Admin)**  | `http://localhost:4000/admin.html`                                              | `https://<ngrok-url>/admin.html`  | `admin.moderator@angiday.vn`     | `Admin12345`                                                              |
| **Grafana Dashboard**         | `http://localhost:4000/grafana/` *(hoặc `http://localhost:3001/grafana/`)* | `https://<ngrok-url>/grafana/`    | `admin`                          | `admin123` *(theo `GRAFANA_ADMIN_PASSWORD` trong `backend/.env`)*   |
| **Prometheus UI**             | `http://localhost:9090/prometheus/`                                             | `https://<ngrok-url>/prometheus/` | *(Mở trực tiếp ở localhost)* | *(Qua Internet: đăng nhập **Admin** ở `/admin.html` trước)* |
| **Ngrok Inspector**           | `http://localhost:4040/`                                                        | *(Chỉ xem trên máy chủ)*      | *(Không cần mật khẩu)*       | —                                                                          |

> **Tạo thêm tài khoản Admin khác (tùy chọn):** điền `AUTH_ADMIN_EMAIL` và `AUTH_ADMIN_PASSWORD` trong `backend/.env` rồi chạy `.\create-admin.ps1`.

---

## 4. Khởi chạy & Dừng hệ thống bằng Docker

### Khởi chạy (`start-all.bat`)

Mở **Docker Desktop**, sau đó nháy đúp `start-all.bat` (hoặc chạy `.\start-all.bat` trong PowerShell tại thư mục gốc):

1. Nếu chưa có `backend/.env`, script tự tạo từ [backend/.env.example](backend/.env.example).
2. Nhập `GOONG_API_KEY`, `GOONG_MAPTILES_KEY` và `METEOSOURCE_API_KEY` (nhấn **Enter** để giữ nguyên giá trị đang có).
3. Chọn chế độ khởi chạy:
   - **`1` — Localhost (mặc định):** Chạy trên máy cục bộ (`http://localhost:4000/`), cookie HTTP hoạt động trực tiếp trên `localhost`.
   - **`2` — ngrok (Internet HTTPS):** Nhập `NGROK_AUTHTOKEN` lấy từ [ngrok Dashboard](https://dashboard.ngrok.com/get-started/your-authtoken). Script tự bật `AUTH_COOKIE_SECURE=1` và in ra link công khai `https://xxxx.ngrok-free.app`.
   - API=3Mk5ivQe8uM0wwsOyrmktPpw9YT_3gfUsWs2Hk1Znmhit3T9N
4. Chọn **`y`** nếu muốn chạy luôn bộ **6 bài test API & cô lập lỗi** sau khi stack khởi động xong.

### Dừng hệ thống (`shut-down.bat`)

Nháy đúp `shut-down.bat` hoặc chạy `.\shut-down.bat`:

- Nhấn **Enter** ở cả 2 câu hỏi để **chỉ dừng container và giữ nguyên dữ liệu MySQL/Grafana**.
- Chỉ chọn **`y`** khi muốn xóa sạch volume (`docker compose down -v`) để reset lại dữ liệu seed ban đầu.

---

## 5. Tài liệu kỹ thuật bổ sung

- [Kiến trúc SOA và sơ đồ tuần tự](docs/SOA_ARCHITECTURE.md)
- [Thiết kế cơ sở dữ liệu ERD (27 bảng / 7 DB)](docs/ERD.md)
- [Đặc tả &amp; Sơ đồ Use Case](docs/USE_CASE_SPECIFICATION.md)
- [Bảng phân công nhóm 3 thành viên](docs/TEAM_ASSIGNMENT.md)

Các bài kiểm thử tự động, gồm hợp đồng HTTP qua Gateway và ma trận quyền, chạy bằng `npm test --prefix backend`.

## 6. Kiểm soát lượt gọi Goong và Meteosource

Đặt `GOONG_DAILY_LIMIT` và `METEOSOURCE_DAILY_LIMIT` trong `backend/.env`. Đặt số dương để chặn khi hết lượt, hoặc `0` để tiếp tục đo với hạn mức tắt. Mẫu cấu hình dùng 1.000 lượt Goong REST/ngày và Meteosource ở chế độ đo. Các lượt đã đi ra ngoài, kể cả lượt lỗi, được ghi theo ngày giờ Việt Nam trong MySQL và giữ qua lần khởi động lại Docker. Dữ liệu vốn có của Meteosource vẫn cache 10 phút. Goong cache chi tiết và geocode 7 ngày, các endpoint REST còn lại 10 phút. Cache hợp lệ vẫn phục vụ khi hết hạn mức. `GOONG_CACHE_ENABLED=false` tắt cache Goong.

Trong **Prometheus → Query**, dùng các truy vấn sau.

| Cần xem | PromQL |
|---|---|
| Số lượt thật kể từ 0 giờ Việt Nam | `external_api_calls_today` |
| Hạn mức cấu hình | `external_api_daily_limit` |
| Lấy mốc thời gian (thay đổi thời gian muốn lấy mốc ở 2026-12-01T00:00:00+07:00) | `[DateTimeOffset]::Parse('2026-12-01T00:00:00+07:00').ToUnixTimeSeconds()` |
| Endpoint gọi trong 1 khoảng thời gian (6d12h là khoảng thời gian, 1796619600 là mốc thời gian) | `sum by (provider) (increase(external_api_requests_tot {outcome=~"upstream_ok\|upstream_error"}[6d12h] @ 1796619600))` |
| Lượt cache và lượt bị chặn trong 1 giờ | `sum by (provider, outcome) (increase(external_api_requests_total{outcome=~"cache_hit\|quota_blocked"}[1h]))` |
| Chi phí ước tính từ 0 giờ Việt Nam | `external_api_calls_today * external_api_cost_per_call` |

`GOONG_COST_PER_CALL` và `METEOSOURCE_COST_PER_CALL` nhận đơn giá ước tính theo cùng đơn vị tiền bạn dùng. Đối chiếu hóa đơn nhà cung cấp cho đơn giá theo endpoint, lượt tải Goong Map Tiles từ trình duyệt và lượt dùng cùng API key ở ứng dụng khác. Hạn mức trong ứng dụng tính theo HTTP request đi từ backend. Trên **Prometheus → Alerts** có cảnh báo khi dùng 80% hạn mức, bắt đầu chặn request, vượt 30 lượt/phút hoặc tỉ lệ lỗi trên 30%.
"# -n-G-y" 
