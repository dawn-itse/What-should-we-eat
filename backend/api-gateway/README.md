# API Gateway

Thành viên 1 phụ trách. Cổng mặc định là `4000`.

API Gateway đóng vai trò điểm vào duy nhất (Single Entry Point) cho Frontend và Admin Portal khi hệ thống chạy theo mô hình phân tán SOA (`Port 4000` điều phối sang 7 microservice `4001`–`4007`):

1. **Chống giả mạo danh tính (Anti-Spoofing) & CSRF:** loại bỏ mọi header nội bộ do client tự gửi (`X-User-Id`, `X-User-Role`, `X-Account-Status`, `X-User-Display-Name`, `X-Internal-Token`) và kiểm tra `Origin` khớp `Host` với các thao tác ghi.
2. **Auth Guard tập trung:** xác thực cookie phiên (`mgd_user_session` / `mgd_admin_session`) qua `auth-service` (`4007`), chặn sớm Guest hoặc tài khoản sai vai trò / không `ACTIVE`, sau đó gắn header định danh đã xác thực sang các service nghiệp vụ.
3. **Bảo vệ API nội bộ (`/api/internal/v1/*`):** chặn truy cập công khai, chỉ mở cho phiên `ADMIN` hợp lệ và tự gắn `X-Internal-Token` ở tầng Gateway.
4. **BFF / Aggregator:** cung cấp endpoint tổng hợp trạng thái toàn hệ thống và dữ liệu khởi tạo ban đầu.
5. **Reverse Proxy & Phục vụ Frontend cùng Origin:** chuyển tiếp luồng HTTP tới đúng 7 service (`4001`–`4007`) kèm header phản hồi `X-Gateway: angiday-api-gateway` và `X-Routed-Service`.

### Khởi chạy toàn bộ hệ thống qua Docker

Từ thư mục gốc, chạy toàn bộ Gateway, 7 service, 7 database MySQL, Prometheus và Grafana bằng:

```powershell
.\start-all.ps1
```

- Giao diện người dùng qua Gateway: http://localhost:4000/
- Cổng kiểm duyệt Admin qua Gateway: http://localhost:4000/admin.html
- Grafana qua Gateway: http://localhost:4000/grafana/
- Prometheus qua Gateway: http://localhost:4000/prometheus/ *(yêu cầu phiên Admin khi truy cập qua ngrok)*

### Các endpoint riêng của API Gateway & bảng định tuyến

| Đường dẫn | Đích điều phối | Chính sách Auth Guard |
|---|---|---|
| `GET /api/v1/gateway/health` | Trực tiếp tại Gateway (probe 7 service) | Công khai |
| `GET /api/v1/gateway/bootstrap` | Gom `geo` (`4004`) + `preference` (`4006`) + `auth` (`4007`) | Công khai (kèm user nếu có phiên) |
| `/api/v1/context/*` | `context-weather-service` (`4001`) | Công khai |
| `/api/v1/nlp/*` | `nlp-conversation-service` (`4002`) | Công khai |
| `/api/v1/restaurants/*` *(trừ `.../reviews`)* | `restaurant-search-service` (`4003`) | Công khai |
| `/api/geo/*`, `/api/v1/geo/*` | `routing-geo-service` (`4004`) | Công khai |
| `/api/v1/feedback/*`, `GET` đánh giá | `feedback-review-service` (`4005`) | Công khai / Tùy chọn Admin |
| `POST` đánh giá, báo giá, đóng góp | `feedback-review-service` (`4005`) | Bắt buộc `USER` (`ACTIVE`) |
| `GET /api/v1/owner/reports` | `feedback-review-service` (`4005`) | `USER` (`ACTIVE`), chỉ xem quán đang sở hữu |
| `.../moderation`, `.../verify`, `.../approve`, `.../reject` của báo giá và đóng góp | `feedback-review-service` (`4005`) | `USER_OR_ADMIN` (`ACTIVE`); Feedback và Search kiểm tra phạm vi duyệt |
| `GET /api/v1/visit-intents/counts`, `GET /api/v1/visit-intents/count/:id` | `restaurant-search-service` (`4003`) | Công khai, trả số tổng hợp |
| Các tuyến lượt đến còn lại và `/api/v1/owner/*` | `restaurant-search-service` (`4003`) | `USER` (`ACTIVE`); Search xác thực phiên và quyền trên tài nguyên |
| `/api/v1/admin/owner-applications/*` | `restaurant-search-service` (`4003`) | `ADMIN` (`ACTIVE`); Search xác thực phiên quản trị |
| Hàng đợi kiểm duyệt & `audit-events` | `feedback-review-service` (`4005`) | Bắt buộc `ADMIN` (`ACTIVE`) |
| `/api/v1/preferences/*` | `user-preference-service` (`4006`) | Công khai |
| `/api/v1/user/*` | `user-preference-service` (`4006`) | Bắt buộc `USER` (`ACTIVE`) |
| `/api/v1/auth/*` | `auth-service` (`4007`) | Công khai |
| `/api/internal/v1/*` | `search` (`4003`) / `geo` (`4004`) | Bắt buộc `ADMIN` (`ACTIVE`) |
| `/api/v1/admin/restaurants/*`, `/api/v1/admin/menu-items/*`, `/api/v1/admin/geo/*` | Gateway chuyển tiếp sang endpoint nội bộ tương ứng | Bắt buộc `ADMIN` (`ACTIVE`) |

Gateway loại bỏ header định danh và token nội bộ nhận từ client. Tuyến cần quyền dùng cookie phiên USER hoặc ADMIN tương ứng với cổng giao diện. Gateway tự gắn header định danh đã xác thực khi chuyển tiếp tuyến Feedback và tự gắn token cho tuyến catalog quản trị.

Xem [bảng phân công](../../docs/TEAM_ASSIGNMENT.md) và [kiến trúc SOA](../../docs/SOA_ARCHITECTURE.md).

Ngrok công bố một URL HTTPS cho Gateway. Đăng nhập `/admin.html` trên URL này trước khi mở `/prometheus/`. Auth cấp cookie Admin ở `Path=/` và tự cập nhật cookie phiên cũ khi tải lại trang Admin. Gateway xác thực phiên trước khi gửi request vào Prometheus. `/metrics/ngrok` được scrape từ nội bộ và có hai gauge riêng cho trạng thái tunnel và khả năng truy cập Gateway qua HTTPS.
