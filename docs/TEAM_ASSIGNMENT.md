# Bảng Phân Công Nhiệm Vụ Đồ Án SOA (Nhóm 3 Thành Viên)

Dự án: **Ăn Gì Đây — Hệ thống gợi ý món ăn sáng theo ngân sách, vị trí & feedback (Kiến trúc Microservices / SOA)**

Toàn bộ hệ thống chạy hoàn chỉnh qua **Docker Compose** (`.\start-all.ps1` với lựa chọn localhost/ngrok), tách biệt **7 database MySQL 8.4 độc lập**, giám sát bằng **Prometheus + Grafana** và đồng bộ 100% với [kiến trúc SOA](SOA_ARCHITECTURE.md), [ERD MySQL](ERD.md) và [đặc tả Use Case](USE_CASE_SPECIFICATION.md).

---

## 1. Nguyên Tắc Chia Việc Cho 3 Thành Viên

1. **Ranh giới rõ ràng theo Bounded Context:** Mỗi thành viên sở hữu riêng các thư mục service, schema/seed database, API client frontend và phần bảo vệ của mình.
2. **Đầy đủ chiều sâu kỹ thuật cho mỗi thành viên:** Mỗi người đều phụ trách ít nhất **2 Microservices + Database MySQL riêng + Giao diện Frontend + Kịch bản Demo/Vấn đáp**.
3. **Khối lượng cân bằng (33% – 33% – 34%).**

---

## 2. Bảng Phân Công Tổng Quan

| Thành Viên | Vai Trò Chính | Microservices Phụ Trách (`backend/`) | Database MySQL Sở Hữu | Frontend & Hạ Tầng Phụ Trách |
| :--- | :--- | :--- | :--- | :--- |
| **Thành viên 1**<br>*(Nhóm trưởng / System Architect & DevOps)* | API Gateway, Auth, Thời tiết, NLP, Docker, ngrok & Giám sát | `api-gateway/` (`4000`)<br>`context-weather-service/` (`4001`)<br>`nlp-conversation-service/` (`4002`)<br>`auth-service/` (`4007`) | `angiday_auth` (`app_user`, `auth_session`)<br>`angiday_weather` (`weather_cache`)<br>`angiday_nlp` (`nlp_dish_alias`) | `frontend/js/api/` (`auth.js`, `weather.js`, `nlp.js`, `http.js`)<br>Docker Compose, `db-init`, ngrok, Prometheus & Grafana Dashboard |
| **Thành viên 2**<br>*(Core Search & Geo Engineer)* | Tìm kiếm Catalog theo giá/bán kính, Goong V2 & Khu vực | `restaurant-search-service/` (`4003`)<br>`routing-geo-service/` (`4004`) | `angiday_search` (7 bảng catalog & giá)<br>`angiday_geo` (`search_area`) | `frontend/js/api/` (`search.js`, `catalog.js`, `geo.js`)<br>`frontend/js/components/mapView.js`, `addressLookup.js`<br>Bộ 124 test tự động (`test/*.test.js`) |
| **Thành viên 3**<br>*(Feedback, Moderation & Personalization Engineer)* | Đánh giá, Báo cáo giá, Kiểm duyệt Admin, Audit & Cá nhân hóa | `feedback-review-service/` (`4005`)<br>`user-preference-service/` (`4006`) | `angiday_feedback` (`review`, `price_report`, `contribution`, `audit_event`)<br>`angiday_preference` (6 bảng sở thích & yêu thích) | `frontend/js/api/` (`feedback.js`, `preferences.js`)<br>`frontend/js/components/renderers.js`, `frontend/js/admin.js`, `frontend/js/state.js` |

---

## 3. Chi Tiết Trách Nhiệm & Phần Demo Khi Bảo Vệ

### Thành Viên 1: Gateway, Auth, Thời tiết, NLP & Hạ tầng Triển khai / Giám sát
- **Backend & Database:**
  - Xây dựng **API Gateway (`4000`)**: Reverse Proxy tới 7 service, BFF (`/gateway/health`, `/gateway/bootstrap`), Auth Guard, lọc header giả mạo (`SPOOFABLE_HEADERS`), chống CSRF Same-Origin, proxy `/grafana` và `/prometheus` (bảo vệ `/prometheus` bằng phiên Admin khi qua ngrok).
  - Xây dựng **Auth Service (`4007`)** (`angiday_auth`): Đăng ký/đăng nhập `scrypt`, cookie `HttpOnly` tách biệt User/Admin, API nội bộ `/api/internal/v1/auth/users/lookup`.
  - Xây dựng **Context & Weather Service (`4001`)** (`angiday_weather`): Tích hợp Meteosource API + cache 10 phút trong MySQL.
  - Xây dựng **NLP Conversation Service (`4002`)** (`angiday_nlp`): Chuẩn hóa tên món tiếng Việt và ánh xạ từ đồng nghĩa `nlp_dish_alias`.
  - Đóng gói **Docker Compose** (`compose.yaml`, `Dockerfile`, `start-all.ps1`, `shut-down.ps1`, `create-admin.ps1`), cấu hình **ngrok** và tích hợp **Prometheus + Grafana** (`backend/lib/metrics.js`, `monitoring/`).
- **Demo & Vấn đáp:** Trình bày sơ đồ kiến trúc Microservices, cơ chế tách 7 database MySQL, Auth Guard, bật hệ thống qua Docker + ngrok và demo giám sát realtime (kể cả tắt/bật 1 container trên Grafana & Prometheus).

### Thành Viên 2: Tìm kiếm Catalog, Lịch sử giá & Định vị Goong V2
- **Backend & Database:**
  - Xây dựng **Restaurant Search Service (`4003`)** (`angiday_search`): Lọc quán `PUBLISHED` theo món + ngân sách + bán kính (`ST_Distance_Sphere`), chọn chi nhánh gần nhất, tính tiền dư (`leftover`), tự động bù gợi ý Goong (`restaurant_discovery`), hỗ trợ 4 tiêu chí sắp xếp và cung cấp API nội bộ `/api/internal/v1/*` (giao dịch `READ COMMITTED`, khóa dòng quán/món, bảo toàn lịch sử `price_assertion`).
  - Xây dựng **Routing & Geo Service (`4004`)** (`angiday_geo`): Quản lý mốc `search_area` (luôn giữ ít nhất 1 khu vực hoạt động), proxy và chuẩn hóa Goong V2 (`autocomplete`, `place-detail`, `reverse`, `distance-matrix`, `directions`, `map-config`).
  - Viết và duy trì bộ **124 kiểm thử tự động** (`npm --prefix backend test`).
- **Demo & Vấn đáp:** Demo tìm món theo mốc khu vực và GPS, giải thích thuật toán chọn chi nhánh gần nhất + `ST_Distance_Sphere` + luồng quét bù Goong, demo bản đồ chỉ đường và chạy `npm --prefix backend test` (124/124 pass).

### Thành Viên 3: Đánh giá, Báo cáo giá, Kiểm duyệt Admin & Cá nhân hóa
- **Backend & Database:**
  - Xây dựng **Feedback & Review Service (`4005`)** (`angiday_feedback`): Quản lý đánh giá (tối đa 1 review/user/quán), chọn Featured Review Quote, tiếp nhận báo cáo giá (`WRONG_PRICE`/`MISSING_PRICE`) và đề xuất quán (`NEW_RESTAURANT`, `RESTAURANT_CORRECTION`, `MENU_CORRECTION`, `CLOSED_REPORT`) ở trạng thái `PENDING`, xử lý duyệt/từ chối gọi API nội bộ sang Catalog (`4003`) và ghi `audit_event` append-only.
  - Xây dựng **User Preference Service (`4006`)** (`angiday_preference`): Quản lý danh mục kiêng ăn, nhóm món yêu thích (tối đa 3), đồng bộ sở thích từ Guest (`localStorage`) khi đăng nhập và danh sách quán yêu thích (`favorite_restaurant`).
- **Demo & Vấn đáp:** Demo cá nhân hóa Guest $\rightarrow$ đăng nhập đồng bộ User, gửi đánh giá & báo sai giá (giá công khai chưa đổi), đăng nhập `/admin.html` duyệt báo giá (vd 49k $\rightarrow$ 48k, giá mới hiển thị ngay, giá cũ còn trong lịch sử), duyệt đề xuất quán mới và kiểm tra nhật ký `audit_event`.
