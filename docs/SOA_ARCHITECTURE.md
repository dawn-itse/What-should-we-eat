# Đặc Tả Kiến Trúc Dịch Vụ (SOA / Microservices Architecture) — Ăn Gì Đây

Tài liệu này mô tả kiến trúc Microservices hoàn chỉnh của hệ thống **Ăn Gì Đây**, bao gồm: sơ đồ kiến trúc tổng thể, trách nhiệm 7 dịch vụ nghiệp vụ và API Gateway, các sơ đồ tuần tự (Sequence Diagram) liên-service, phân vùng 7 database MySQL độc lập, tích hợp dịch vụ bên ngoài (Goong V2, Meteosource), triển khai Docker Compose + ngrok và hệ thống giám sát Prometheus + Grafana.

---

## 1. Sơ Đồ Kiến Trúc Microservices Tổng Thể

```mermaid
flowchart TB
    Browser["Trình duyệt Người dùng / Admin\n(index.html, admin.html)"]
    Internet["Truy cập Internet (HTTPS)"]

    Internet --> Ngrok["ngrok Tunnel\n(angiday-app :4040)"]
    Ngrok --> Gateway
    Browser --> Gateway["API Gateway / BFF\n(gateway:4000)\nAuth Guard · CSRF · Reverse Proxy"]

    subgraph Services ["7 Microservices Nghiệp Vụ (Node.js 22 + Express 5)"]
        Weather["1. Context & Weather\n(weather:4001)"]
        NLP["2. NLP Conversation\n(nlp:4002)"]
        Geo["4. Routing & Geo\n(geo:4004)"]
        Search["3. Restaurant Search & Catalog\n(search:4003)"]
        Feedback["5. Feedback & Moderation\n(feedback:4005)"]
        Auth["7. Auth & Identity\n(auth:4007)"]
        Pref["6. User Preference\n(preference:4006)"]
    end

    Gateway --> Weather
    Gateway --> NLP
    Gateway --> Geo
    Gateway --> Search
    Gateway --> Feedback
    Gateway --> Auth
    Gateway --> Pref

    Search -. "GET /api/v1/geo/areas/:id\nGET /api/geo/*" .-> Geo
    Search -. "POST /api/v1/reviews/stats" .-> Feedback
    Search -. "GET /api/v1/auth/session" .-> Auth
    Feedback -. "GET/POST/PATCH /api/internal/v1/*\n(X-Internal-Token)" .-> Search
    Feedback -. "GET /session & POST /users/lookup" .-> Auth
    Pref -. "GET /api/v1/auth/session" .-> Auth
    Pref -. "GET /api/internal/v1/restaurants/:id" .-> Search

    subgraph Databases ["MySQL 8.4 — Tách 7 Database & 7 Tài Khoản Độc Lập (Internal Network)"]
        DB_W[("angiday_weather")]
        DB_N[("angiday_nlp")]
        DB_G[("angiday_geo")]
        DB_S[("angiday_search")]
        DB_F[("angiday_feedback")]
        DB_A[("angiday_auth")]
        DB_P[("angiday_preference")]
    end

    Weather --> DB_W
    NLP --> DB_N
    Geo --> DB_G
    Search --> DB_S
    Feedback --> DB_F
    Auth --> DB_A
    Pref --> DB_P

    subgraph External ["Dịch Vụ Bên Thứ Ba (External APIs)"]
        Meteo["Meteosource API\n(Thời tiết thực)"]
        Goong["Goong REST API V2\n(Autocomplete, Detail, Matrix, Directions)"]
    end

    Weather --> Meteo
    Geo --> Goong

    subgraph Monitoring ["Giám Sát Hệ Thống (Observability)"]
        Prom["Prometheus\n(prometheus:9090)\nScrape /metrics mỗi 5s"]
        Graf["Grafana Dashboard\n(grafana:3000 / :3001)\n14 ô giám sát SOA, ngrok và nghiệp vụ"]
    end

    Prom -. "Scrape /metrics & /metrics/ngrok" .-> Gateway
    Prom -. "Scrape /metrics" .-> Services
    Gateway -. "GET :4040/api/tunnels & HTTPS Probe" .-> Ngrok
    Graf --> Prom
    Gateway -. "Proxy /grafana" .-> Graf
    Gateway -. "Proxy /prometheus (Admin Guard)" .-> Prom
```

---

## 2. Danh Sách 8 Container Ứng Dụng & Trách Nhiệm Từng Service

| STT         | Container & Thư mục                                  |  Cổng  | Database MySQL riêng  | Bảng sở hữu (27 bảng)                                                                                                                  | Trách nhiệm chính                                                                                                                                                                                                                                                                                 |
| :---------- | :----------------------------------------------------- | :------: | :--------------------- | :----------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **0** | `gateway` (`backend/api-gateway/`)                 | `4000` | *(Stateless)*        | *(Không truy cập DB)*                                                                                                                  | Điểm vào duy nhất (Single Entry Point): phục vụ Frontend, Auth Guard, chống CSRF Same-Origin, lọc header giả mạo, gắn `X-Internal-Token`, BFF (`/bootstrap`, `/health`), Reverse Proxy cho 7 service + `/grafana` + `/prometheus`.                                              |
| **1** | `weather` (`services/context-weather-service/`)    | `4001` | `angiday_weather`    | `weather_cache`, `external_api_usage`                                                                                                                          | Nhận tọa độ, gọi Meteosource API, cache 10 phút trong MySQL, gợi ý món ăn theo nhiệt độ, thời tiết và khung giờ Việt Nam.                                                                                                                                                          |
| **2** | `nlp` (`services/nlp-conversation-service/`)       | `4002` | `angiday_nlp`        | `nlp_dish_alias`                                                                                                                         | Chuẩn hóa tên món tiếng Việt (dùng chung `shared/dishText.mjs`), ánh xạ từ đồng nghĩa/lỗi gõ qua bảng alias, kiểm tra hợp lệ đầu vào.                                                                                                                                        |
| **3** | `search` (`services/restaurant-search-service/`)   | `4003` | `angiday_search`     | `restaurant`, `restaurant_location`, `restaurant_discovery`, `cuisine`, `restaurant_cuisine`, `menu_item`, `price_assertion`, `restaurant_hours`, `owner_application`, `visit_intent` | Quản lý hồ sơ chủ quán, vận hành, lượt ăn và catalog quán, chi nhánh, thực đơn và lịch sử giá. Tìm quán `PUBLISHED` theo tên món + ngân sách + bán kính (`ST_Distance_Sphere`), tự động bù gợi ý Goong (`PENDING`) khi catalog thiếu, cung cấp API nội bộ `/api/internal/v1/*` cho Admin & Feedback. |
| **4** | `geo` (`services/routing-geo-service/`)            | `4004` | `angiday_geo`        | `search_area`, `external_api_usage`                                                                                                                            | Quản lý các điểm mốc khu vực (`search_area`) và đóng gói toàn bộ tích hợp Goong V2 (Autocomplete, Place Detail, Reverse Geocode, Distance Matrix, Directions, Map Config).                                                                                                          |
| **5** | `feedback` (`services/feedback-review-service/`)   | `4005` | `angiday_feedback`   | `review`, `price_report`, `contribution`, `audit_event`                                                                            | Quản lý đánh giá (tối đa 1 review/user/quán), chọn Featured Review Quote, tiếp nhận báo cáo giá (`WRONG_PRICE` / `MISSING_PRICE`) và đóng góp quán (`CONTRIBUTION`), hàng đợi chủ quán và Admin, cùng nhật ký `audit_event` append-only.                              |
| **6** | `preference` (`services/user-preference-service/`) | `4006` | `angiday_preference` | `user_preference`, `dietary_restriction`, `user_restriction`, `dish_category`, `user_favorite_dish`, `favorite_restaurant`     | Cung cấp danh mục kiêng ăn & nhóm món, đồng bộ hồ sơ cá nhân hóa và danh sách quán yêu thích của User đã đăng nhập (Guest lưu cục bộ trên `localStorage`).                                                                                                            |
| **7** | `auth` (`services/auth-service/`)                  | `4007` | `angiday_auth`       | `app_user`, `auth_session`                                                                                                             | Đăng ký, đăng nhập (`scrypt` + salt), cấp/thu hồi cookie phiên `HttpOnly` tách riêng User (`mgd_user_session`) và Admin (`mgd_admin_session`), cung cấp API xác thực phiên & tra cứu tên hiển thị nội bộ.                                                              |

---

## 3. Các Sơ Đồ Tuần Tự (Sequence Diagrams) Liên-Service

### 3.1. Luồng Tìm Quán Theo Tên Món, Ngân Sách & Vị Trí (UC-04, UC-05)

```mermaid
sequenceDiagram
    autonumber
    actor User as Người dùng (Browser)
    participant GW as API Gateway (:4000)
    participant NLP as NLP Service (:4002)
    participant Search as Restaurant Search (:4003)
    participant Geo as Routing & Geo (:4004)
    participant FB as Feedback Service (:4005)
    participant Goong as Goong API V2

    User->>GW: POST /api/v1/nlp/parse { text: "phở bò", source: "input" }
    GW->>NLP: Forward POST /api/v1/nlp/parse
    NLP-->>GW: 200 { dish: "Phở bò", normalizedDish: "pho bo" }
    GW-->>User: 200 OK (Chuẩn hóa từ khóa)

    User->>GW: POST /api/v1/restaurants/search { dish, max_price, radius_km, anchor }
    GW->>Search: Forward POST /api/v1/restaurants/search
    alt anchor.source == "AREA"
        Search->>Geo: GET /api/v1/geo/areas/:areaId
        Geo-->>Search: 200 { latitude, longitude, is_active }
    end
    Search->>Search: Truy vấn MySQL angiday_search (PUBLISHED + ACTIVE + min_price <= max_price + bán kính)
    opt Tổng quán < 3 (bù gợi ý địa điểm)
        Search->>Geo: GET /api/geo/autocomplete & /api/geo/place-detail
        Geo->>Goong: REST V2 Autocomplete + Place Detail
        Goong-->>Geo: Danh sách địa điểm chuẩn hóa
        Geo-->>Search: Địa điểm trong bán kính
        Search->>Search: Lưu quán PENDING, chi nhánh và từ khóa gợi ý
    end
    Search->>FB: POST /api/v1/reviews/stats { restaurant_ids }
    FB-->>Search: 200 [{ restaurant_id, rating, review_count }]
    Search-->>GW: 200 { source, results, suggestions, meta }
    GW-->>User: 200 OK (Hiển thị danh sách & bản đồ)

    User->>GW: POST /api/v1/reviews/summaries { restaurant_ids }
    GW->>FB: Forward POST /api/v1/reviews/summaries
    FB-->>GW: 200 { featuredReview, rating, reviewCount }
    GW-->>User: 200 OK (Hiển thị trích dẫn đánh giá trên thẻ quán)
```

### 3.2. Luồng Đăng Nhập, Xác Thực Phiên & Đồng Bộ Cá Nhân Hóa (UC-01, UC-07)

```mermaid
sequenceDiagram
    autonumber
    actor User as Người dùng (Browser)
    participant GW as API Gateway (:4000)
    participant Auth as Auth Service (:4007)
    participant Pref as User Preference (:4006)
    participant Search as Restaurant Search (:4003)

    User->>GW: POST /api/v1/auth/session { email, password }
    GW->>Auth: Forward POST /api/v1/auth/session
    Auth->>Auth: Verify scrypt hash + tạo token SHA-256 trong auth_session
    Auth-->>GW: 200 + Set-Cookie: mgd_user_session (HttpOnly, SameSite=Lax)
    GW-->>User: 200 { user, expires_at }

    User->>GW: POST /api/v1/user/preferences/sync (Cookie: mgd_user_session)
    GW->>Auth: GET /api/v1/auth/session (Auth Guard kiểm tra phiên USER ACTIVE)
    Auth-->>GW: 200 { user_id, role: "USER", account_status: "ACTIVE" }
    GW->>Pref: Forward + gắn X-User-Id, X-User-Role, X-Account-Status
    Pref->>Auth: Xác thực lại cookie phiên qua auth-client
    Auth-->>Pref: 200 { user }
    Pref->>Pref: Transaction lưu user_preference, user_restriction, favorite_restaurant
    Pref->>Search: GET /api/internal/v1/restaurants/:id (X-Internal-Token)
    Search-->>Pref: 200 { name }
    Pref-->>GW: 200 { hồ sơ cá nhân hóa đầy đủ }
    GW-->>User: 200 OK (Đồng bộ sở thích & quán yêu thích)
```

### 3.3. Luồng Báo Cáo Giá & Kiểm Duyệt Theo Chủ Quán Xuyên Service (UC-08, UC-12)

```mermaid
sequenceDiagram
    autonumber
    actor User as Người dùng (USER)
    actor Reviewer as Chủ quán hoặc Admin
    participant GW as API Gateway (:4000)
    participant Auth as Auth Service (:4007)
    participant FB as Feedback Service (:4005)
    participant Search as Restaurant Search (:4003)

    Note over User,Search: Giai đoạn 1 — Người dùng gửi báo cáo giá (trạng thái PENDING)
    User->>GW: POST /api/v1/price-reports { menu_item_id, observed_price }
    GW->>Auth: Kiểm tra cookie mgd_user_session (USER ACTIVE)
    Auth-->>GW: 200 { user }
    GW->>FB: Forward POST /api/v1/price-reports
    FB->>Search: GET /api/internal/v1/menu-items/:id (X-Internal-Token)
    Search-->>FB: 200 { menu_item, current_price }
    FB->>FB: Lưu PRICE_REPORT (PENDING, WRONG_PRICE / MISSING_PRICE)
    FB-->>GW: 201 Created (Giá công khai & nhãn xác minh chưa đổi)
    GW-->>User: 201 Created

    Note over Reviewer,Search: Kiểm duyệt và cập nhật catalog
    Reviewer->>GW: POST /api/v1/price-reports/:id/verify { verified_price: 48000 }
    GW->>Auth: Kiểm tra có phiên USER hoặc ADMIN hợp lệ
    Auth-->>GW: 200 { user }
    GW->>FB: Forward POST /api/v1/price-reports/:id/verify
    FB->>Auth: Xác minh cookie của người duyệt
    FB->>Search: GET /api/internal/v1/restaurant-owners?id=… (nếu người duyệt là USER)
    FB->>Search: POST /api/internal/v1/menu-items/:id/prices (X-Internal-Token, acted_by)
    Search->>Search: Khóa quán và món, kiểm tra lại chủ nếu cần, chuyển giá cũ vào lịch sử và thêm giá hiện hành
    Search-->>FB: 201 { price, before, restaurant }
    FB->>FB: Cập nhật PRICE_REPORT=APPROVED + ghi AUDIT_EVENT (append-only)
    FB-->>GW: 200 { report, priceAssertion }
    GW-->>Reviewer: 200 OK
```

### 3.4. Luồng Giám Sát (Prometheus + Grafana) & Truy Cập Internet Qua ngrok

```mermaid
sequenceDiagram
    autonumber
    actor Client as Người dùng Internet (4G / Mobile)
    participant Ngrok as ngrok Tunnel (:4040)
    participant GW as API Gateway (:4000)
    participant Prom as Prometheus (:9090)
    participant Graf as Grafana (:3000)
    participant Svcs as 7 SOA Services (:4001–:4007)

    loop Mỗi 5 giây (Scrape Interval)
        Prom->>GW: GET http://gateway:4000/metrics
        GW-->>Prom: HTTP counters, P95 histogram, Node.js RSS/EventLoop
        Prom->>Svcs: GET http://<service>:<port>/metrics
        Svcs-->>Prom: Service metrics theo nhãn service="..."
        Prom->>GW: GET /metrics/ngrok
        GW->>Ngrok: GET /api/tunnels, kiểm tra HTTPS /api/v1/gateway/livez
        GW-->>Prom: Trạng thái tunnel và kết quả truy cập HTTPS
    end

    Client->>Ngrok: HTTPS GET https://<domain>.ngrok-free.app/
    Ngrok->>GW: HTTP GET http://gateway:4000/ (X-Forwarded-For, X-Forwarded-Proto: https)
    GW-->>Client: Giao diện Web Ăn Gì Đây

    Client->>Ngrok: HTTPS GET https://<domain>.ngrok-free.app/grafana/
    Ngrok->>GW: Proxy /grafana/* -> http://grafana:3000/grafana/*
    GW->>Graf: Forward HTTP
    Graf->>Prom: PromQL Query (http://prometheus:9090/prometheus)
    Prom-->>Graf: Time-series metrics
    Graf-->>Client: Dashboard 14 ô giám sát

    Client->>Ngrok: HTTPS GET https://<domain>.ngrok-free.app/metrics
    Ngrok->>GW: Forward kèm X-Forwarded-For
    GW-->>Client: 404 Not Found (Chặn lộ metrics nội bộ ra Internet)
```

---

### 3.5. Xác nhận sẽ ăn và theo dõi lượt đến

```mermaid
sequenceDiagram
    actor Diner as Người dùng
    actor Owner as Chủ quán
    participant Gateway
    participant Search
    participant Auth
    participant DB as angiday_search
    Diner->>Gateway: POST /api/v1/visit-intents
    Gateway->>Auth: Kiểm tra USER
    Gateway->>Search: Chuyển tiếp cookie
    Search->>Auth: Xác minh lại phiên
    Search->>DB: Khóa quán, tính giờ hết hạn, thay lượt ACTIVE
    Search-->>Diner: 201 cùng thời điểm đến và hết hạn
    Owner->>Gateway: GET /api/v1/owner/restaurants/:id/visit-activity
    Gateway->>Search: Chuyển tiếp phiên USER hợp lệ
    Search->>Auth: Xác minh lại phiên
    Search->>DB: Kiểm tra chủ và gom lượt còn hiệu lực theo mốc 15 phút
    Search-->>Owner: Số đang đi, ước tính tại quán và các khoảng đến
```

API đếm theo danh sách mã quán gom lượt trong một truy vấn `GROUP BY`. Với `least_busy`, nhánh đếm được nối vào tập ứng viên trước `LIMIT/OFFSET`, rồi xếp theo số lượt, khoảng cách và mã quán. Khung chỉ đường gọi lại số lượt mỗi 25 giây khi mở. Job dọn theo lô chạy khi Search khởi động và mỗi ngày, xóa lượt đã hết hạn hơn 7 ngày. Hai gauge `angiday_pending_owner_applications` và `angiday_active_visit_intents` cung cấp tổng số toàn hệ thống trên Prometheus và Grafana.

## 4. Quy Tắc Xác Minh, Kiểm Duyệt & Bảo Mật Liên-Service

- **Xác minh thuộc về quán:** Nhãn `Đã xác minh` / `Chưa xác minh` suy ra từ `RESTAURANT.verified_at IS NOT NULL`. Search Service làm mới `verified_at`/`verified_by` khi Admin công khai quán Goong qua API catalog. Feedback Service ghi `AUDIT_EVENT` khi xử lý đóng góp và báo cáo giá. API công khai giữ thông tin người xác minh ở phía backend.
- **Bảo toàn lịch sử giá:** Duyệt giá mới chạy trong giao dịch `READ COMMITTED`, khóa dòng quán và món, chuyển `is_current = 0` cho giá cũ rồi chèn dòng mới `is_current = 1` (ràng buộc `UNIQUE` trên cột sinh `current_menu_item_id`). Gỡ giá chỉ chuyển `is_current = 0` để món về `NO_PRICE`.
- **Phân quyền & Chống giả mạo (Defense-in-Depth):**
  - API Gateway lọc sạch các header nội bộ từ bên ngoài (`X-User-Id`, `X-User-Role`, `X-Account-Status`, `X-User-Display-Name`, `X-Internal-Token`).
  - Kiểm tra CSRF Same-Origin cho mọi request ghi (`POST`, `PUT`, `PATCH`, `DELETE`).
  - Cookie phiên `HttpOnly; SameSite=Lax` tách riêng `mgd_user_session` và `mgd_admin_session` (tự động bật `Secure` khi chạy HTTPS qua ngrok).
  - API nội bộ `/api/internal/v1/*` bị chặn truy cập công khai; giao tiếp giữa các service xác thực bằng `X-Internal-Token` so sánh `timingSafeEqual`.
- **Phân tách dữ liệu tuyệt đối (Database-per-Service):** Container `db-init` tạo 7 database MySQL (`angiday_auth`, `angiday_weather`, `angiday_nlp`, `angiday_search`, `angiday_geo`, `angiday_feedback`, `angiday_preference`) và 7 tài khoản MySQL riêng biệt với mật khẩu khác nhau. Không service nào có quyền truy cập database của service khác.

---

## 5. Tích Hợp Dịch Vụ Bên Ngoài & Định Tuyến Địa Lý

### 5.1. Goong REST API V2 (`routing-geo-service:4004`)

| Endpoint Geo                     | Goong V2                   | Vai trò trong ứng dụng                                                            |
| -------------------------------- | -------------------------- | ------------------------------------------------------------------------------------ |
| `GET /api/geo/autocomplete`    | `/v2/place/autocomplete` | Tối đa 5 gợi ý địa chỉ khi nhập quán hoặc tìm kiếm địa điểm.         |
| `GET /api/geo/place-detail`    | `/v2/place/detail`       | Chuẩn hóa địa chỉ, tọa độ và địa giới mới/cũ.                          |
| `GET /api/geo/reverse`         | `/v2/geocode`            | Chuyển tọa độ GPS thiết bị thành tên địa chỉ hiển thị.                  |
| `GET /api/geo/distance-matrix` | `/v2/distancematrix`     | Tính quãng đường & thời gian di chuyển cho tối đa 10 quán.                 |
| `GET /api/geo/directions`      | `/v2/direction`          | Trả polyline mã hóa và từng bước chỉ đường cho bản đồ.                 |
| `GET /api/v1/geo/map-config`   | *(Nội bộ)*             | Cung cấp URL Map Tiles Goong (fallback OpenStreetMap khi chưa cấu hình Map Key). |

### 5.2. Meteosource API (`context-weather-service:4001`)

- `GET /api/v1/context/morning-greeting?q=lat,lon`: Lấy thời tiết thời gian thực, làm tròn tọa độ 3 chữ số thập phân để cache 10 phút vào bảng `weather_cache` (tránh vượt hạn mức API) và sinh câu gợi ý món phù hợp theo nhiệt độ và khung giờ Việt Nam.

---

## 6. Triển Khai Docker Compose, ngrok & Giám Sát

- **Đóng gói Docker-only:** Sử dụng `backend/Dockerfile` (`node:22-bookworm-slim`) và `backend/compose.yaml` điều phối 2 mạng Docker cô lập:
  - `app`: Gateway, 7 services, Prometheus, Grafana, ngrok.
  - `database` (`internal: true`): MySQL 8.4, `db-init` và 7 services (cô lập hoàn toàn khỏi Internet).
- **Script vận hành 1 chạm:** `start-all.ps1` (localhost hoặc ngrok), `shut-down.ps1`, `create-admin.ps1`.
- **Giám sát (Observability):** Module `backend/lib/metrics.js` (`prom-client`) gắn trên cả 8 ứng dụng Express, kết hợp `monitoring/prometheus/prometheus.yml`, `alerts.yml` (4 luật cảnh báo: `ServiceDown`, `HighHttp5xxErrorRate`, `HighLatencyP95`, `HighMemoryUsage`) và Dashboard Grafana tự động nạp (`angiday-soa-overview.json`, 14 ô giám sát).
