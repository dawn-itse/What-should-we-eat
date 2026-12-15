# Ăn Gì Đây — Tổng hợp tính năng và tình trạng sơ đồ

Phạm vi gồm các giai đoạn 0–7 về chủ quán, thông tin vận hành và ý định ăn, cùng các cập nhật sau đó về ngrok, giám sát chi phí API và tìm quán trong đơn đăng ký. Mô tả dưới đây dựa trên mã nguồn hiện tại.

## I. Các tính năng đã thêm

### 1. Đăng ký chủ quán và xét duyệt hồ sơ

**Cách dùng.** Đăng nhập bằng tài khoản người dùng, mở **Tài khoản → Chủ quán → Đăng ký chủ quán**. Gõ tên vào ô **Quán** rồi chọn ngay trong danh sách gợi ý bên dưới. Sau đó nhập tên chủ quán hiển thị, số điện thoại, CCCD và tải hai ảnh giấy tờ. Sau khi gửi, xem kết quả ở **Đơn của tôi**. Quản trị viên vào `/admin.html` → **Duyệt chủ quán** để xem hồ sơ, duyệt hoặc từ chối và nhập lý do.

**Cách hoạt động.** Ô tìm tên lọc danh sách quán ngay trên trình duyệt sau từng ký tự, hỗ trợ tiếng Việt có dấu hoặc không dấu và không phân biệt hoa thường. Các từ đã gõ đều phải xuất hiện trong tên đã chuẩn hóa. Xóa từ khóa sẽ hiện lại danh sách đủ điều kiện, còn các trường khác trong đơn giữ nguyên. Quán người nộp đã sở hữu được loại khỏi danh sách.

Search lưu hồ sơ trong `angiday_search.owner_application`. MySQL dùng cột sinh và khóa `UNIQUE` để giới hạn một đơn chờ cho mỗi người dùng và mỗi quán. Khi Admin duyệt, Search cập nhật trạng thái đơn và gán `restaurant.owner_user_id`, `restaurant.owner_display_name` trong cùng giao dịch. Hồ sơ tự lưu `reviewed_by`, `reviewed_at`, `reject_reason`. Chủ quán vẫn đăng nhập bằng tài khoản `USER`. Quyền chủ quán phát sinh từ quan hệ với từng quán.

Ảnh JPEG, PNG hoặc WebP được kiểm tra chữ ký tệp và giới hạn 3 MB mỗi ảnh. Search lưu ảnh bằng tên ngẫu nhiên trong volume riêng `search-uploads` qua `UPLOAD_DIR`. Chỉ chủ đơn hoặc Admin có thể mở ảnh qua API kiểm tra quyền. Nút bỏ mờ thay đổi cách hiển thị ảnh, còn quyền truy cập do server quyết định. Số CCCD trong cơ sở dữ liệu có dạng `****1234`. Gateway lọc theo loại phiên và Search xác minh trực tiếp với Auth. [Form đăng ký](../frontend/js/components/ownerPanel.js) · [Luồng hồ sơ](../backend/services/restaurant-search-service/src/owner/applications.js) · [Xử lý ảnh](../backend/services/restaurant-search-service/src/owner/documents.js)

### 2. Xem và quản lý thông tin vận hành quán

**Cách dùng.** Người tìm quán xem thông tin ở phần chi tiết quán. Chủ quán mở **Chủ quán → Quán của tôi**, chọn quán, rồi dùng **Thông tin vận hành**, **Tạm nghỉ** hoặc **Giá món**. Admin quản lý quán qua `/admin.html` → **Quản lý quán ăn**.

**Cách hoạt động.** Search lưu thông tin chủ quán, chỗ đỗ xe, sức chứa và trạng thái tạm nghỉ trên `restaurant`. Chỗ đỗ xe có ba giá trị **Có**, **Không có**, **Chưa biết** (`NULL`). Sức chứa là số nguyên không âm hoặc để trống. `restaurant_hours` lưu ngày trong tuần và từng ca mở. Một ngày có thể có nhiều ca, giờ đóng nhỏ hơn giờ mở biểu thị ca qua đêm, hai giờ bằng nhau biểu thị ca 24 giờ. Lịch trống được hiển thị là chưa có thông tin. Server tính trạng thái bằng múi giờ `Asia/Ho_Chi_Minh` và trả cả `openUntil` dẫn xuất cho giao diện.

Chủ hiện tại có thể sửa mô tả, số điện thoại, chỗ đỗ xe, sức chứa, lịch và giá món. Khi đổi giá, bản ghi giá cũ được giữ trong `price_assertion` và giá mới trở thành giá hiện hành. Việc cập nhật trực tiếp của chủ quán chỉ áp dụng cho quán thuộc tài khoản và quyền được kiểm tra trên server. Nhãn xác minh của Admin dùng `verified_at` và `verified_by`.

**Tạm nghỉ** có thời điểm kết thúc và lý do tùy chọn. Sau mốc đó, hệ thống xét lại giờ mở cửa theo lịch. Chủ quán cũng có thể bấm **Kết thúc tạm nghỉ**. **Đóng cửa vĩnh viễn** đặt `visibility_status = 'CLOSED'` và ghi `closed_by`. Chủ được mở lại quán do chủ đóng. Quán do Admin đóng cần Admin mở lại. [Tính giờ và trạng thái](../backend/services/restaurant-search-service/src/operationalInfo.js) · [Thao tác quản lý catalog](../backend/services/restaurant-search-service/src/admin/catalogAdminService.js)

### 3. Báo sai thông tin, phân công duyệt và nhật ký

**Cách gửi.** Đăng nhập, mở menu **⋯** trên thẻ quán → **Báo cáo hoặc đóng góp**. Để báo chỗ đỗ xe, chọn **Giờ mở cửa / chỗ đỗ xe** → **Có chỗ đỗ xe** hoặc **Không có chỗ đỗ xe** → **Gửi phản hồi**. Có thể giữ nguyên lịch khi chỉ báo đỗ xe. Để báo giá, chọn **Giá không đúng** trong menu hoặc **Sai giá** ở phần chi tiết quán.

**Cách duyệt.** Chủ quán mở **Chủ quán → Duyệt phản hồi**. Admin dùng tab **Báo cáo sai / thiếu giá** hoặc **Đóng góp & Báo cáo quán** và chọn **Xem tất cả** để hiển thị cả báo cáo đã phân cho chủ quán. Sau khi xử lý, Admin có thể xem **Nhật ký kiểm duyệt**.

| Loại phản hồi | Người được duyệt theo mã hiện tại |
|---|---|
| Sai giá hoặc thiếu giá (`WRONG_PRICE`, `MISSING_PRICE`) | Chủ hiện tại của quán hoặc Admin |
| Sửa thông tin quán, menu (`RESTAURANT_CORRECTION`, `MENU_CORRECTION`) | Chủ hiện tại của quán hoặc Admin |
| Giờ mở cửa, chỗ đỗ xe (`OPERATIONAL_INFO_REPORT`) | Chủ hiện tại của quán hoặc Admin |
| Đề xuất quán mới (`NEW_RESTAURANT`) | Admin |
| Báo đóng cửa (`CLOSED_REPORT`) | Admin. Chủ hiện tại có thể xem báo cáo về quán mình. |

**Cách hoạt động.** Feedback lưu báo giá trong `angiday_feedback.price_report` và đóng góp trong `angiday_feedback.contribution`. `price_report.restaurant_id` được lấy từ món trong catalog. Báo cáo vận hành nhận `hours` hoặc `parking`, hoặc cả hai. Báo cáo trùng loại, người gửi và quán trong lúc đang chờ xử lý bị trả `409`. Feedback lấy chủ hiện tại từ Search lúc duyệt và khi dựng hàng đợi, nên báo cáo đang chờ có thể chuyển người xử lý khi quyền sở hữu đổi. Các cập nhật catalog qua API nội bộ có token, và Search kiểm tra lại quyền chủ trong giao dịch ghi. Khi duyệt giá có thể cập nhật giá hoặc gỡ giá hiện hành về `NO_PRICE`. Feedback lưu người duyệt và thay đổi trong `audit_event`.

**Đánh giá quán.** Đánh giá thông thường vẫn đăng trực tiếp sau khi gửi hợp lệ. Mỗi tài khoản có tối đa một đánh giá mỗi quán. Backend chặn chủ hiện tại đánh giá quán mình. [Quyền duyệt và chống gửi trùng](../backend/services/feedback-review-service/src/moderation.js) · [Luồng xử lý phản hồi](../backend/services/feedback-review-service/src/index.js)

### 4. Xác nhận ý định ăn, đếm lượt và sắp xếp kết quả

**Cách dùng.** Tìm quán → bấm **Chỉ đường** → chọn thời gian ăn **15, 30, 45 hoặc 60 phút** → bấm **Xác nhận sẽ ăn**. Khi đã xác nhận, dùng **Hủy** hoặc **Đã hoàn thành bữa ăn**. Người chưa đăng nhập có thể xem số tổng hợp và được mời đăng nhập để xác nhận. Trên danh sách kết quả, chọn **Ít người nhất** và dùng **Trang sau** hoặc **Trang trước**.

**Cách hoạt động.** Search lưu từng lượt trong `angiday_search.visit_intent`. Trong giao dịch xác nhận, lượt `ACTIVE` cũ của người dùng được thay thế trước khi tạo lượt mới. Khóa `UNIQUE` trên cột sinh `active_user_id` giới hạn một lượt `ACTIVE` mỗi người, kể cả khi mở nhiều tab. Server giới hạn thời gian đi ở 0–120 phút, tính `arrival_at = now + thời gian đi` và `expires_at = min(arrival_at + thời gian ăn, giờ đóng cửa)`. Server chặn xác nhận khi quán chưa có giờ, đang đóng, tạm nghỉ hoặc giờ dự kiến đến từ giờ đóng cửa trở đi.

Số công khai là tổng các lượt `ACTIVE` có `expires_at > now` cho quán đang mở. API `GET /api/v1/visit-intents/count/:id` đọc một quán và `GET /api/v1/visit-intents/counts?id=…&id=…` đọc theo lô. MySQL đếm theo `GROUP BY`. Hộp chỉ đường gọi lại khoảng 25 giây khi mở và dừng khi đóng. `least_busy` nối số lượt vào tập quán phù hợp **trước** `LIMIT/OFFSET`, rồi xếp số lượt tăng dần, đến khoảng cách và ID quán. API trả `meta.next_offset` cho trang kế tiếp. [Quy tắc lượt ăn](../backend/services/restaurant-search-service/src/visitIntents.js) · [Truy vấn MySQL](../backend/services/restaurant-search-service/src/repositories/mysqlRepository.js) · [Hộp chỉ đường](../frontend/js/components/visitControls.js)

### 5. Bảng Lượt đến dành cho chủ quán và giám sát nghiệp vụ

**Cách dùng.** Mở **Chủ quán → Lượt đến**, chọn quán và nhìn ba chỉ số cùng biểu đồ bốn cột 15 phút. Có nút **Làm mới số lượt**. Số liệu là mức tối thiểu ước tính từ người dùng web đã xác nhận.

**Cách hoạt động.** API `GET /api/v1/owner/restaurants/:id/visit-activity` kiểm tra chủ hiện tại. Với quán đang mở, các lượt còn hiệu lực chia thành **Đang trên đường** (`arrival_at > now`), **Ước tính đang ở quán** (`arrival_at <= now < expires_at`) và **Sắp đến trong 1 giờ** (`now < arrival_at <= now + 60 phút`). Các mốc biểu đồ là 0–15, 15–30, 30–45, 45–60 phút. Người đến sau hơn 60 phút vẫn thuộc nhóm đang trên đường. Search trả số tổng hợp và giao diện làm mới khoảng 25 giây. Tác vụ bảo trì chạy khi Search khởi động rồi mỗi ngày, dọn theo lô các lượt hết hạn hơn 7 ngày. API loại bỏ lượt hết hạn ngay khi đọc, kể cả trước khi tác vụ dọn chạy.

Hai ô giám sát nghiệp vụ trên Grafana dùng `angiday_pending_owner_applications` để đếm hồ sơ chờ và `angiday_active_visit_intents` để đếm lượt `ACTIVE` còn hiệu lực trên toàn hệ thống. Gauge toàn hệ thống đếm theo trạng thái và thời gian hết hạn, còn số trên từng quán áp dụng điều kiện quán đang mở. [Phân mốc lượt đến](../backend/services/restaurant-search-service/src/visitActivity.js) · [Bảo trì và metric](../backend/services/restaurant-search-service/src/visitMaintenance.js) · [Dashboard Grafana](../monitoring/grafana/dashboards/angiday-soa-overview.json)

### 6. Truy cập Prometheus qua ngrok

**Cách dùng.** Chạy `start-all.ps1`, chọn chế độ ngrok và mở trang `/admin.html` trên URL HTTPS được in ra. Đăng nhập Admin, rồi mở `/prometheus/` trên **cùng URL HTTPS**. Ở localhost, vào `http://localhost:9090/prometheus/` theo cổng mặc định.

**Cách hoạt động.** Auth cấp cookie Admin `HttpOnly`, `SameSite=Lax`, có `Secure` ở chế độ ngrok và dùng `Path=/` để trình duyệt gửi được đến `/prometheus/`. Phiên hợp lệ dùng cookie cũ có thể được cập nhật khi tải lại trang Admin. Gateway xác minh Admin đang hoạt động trước khi chuyển tiếp request đến Prometheus. Ngrok dùng một tunnel công khai tới Gateway.

Trong **Prometheus → Query**, `angiday_ngrok_tunnel_active` cho biết Inspector có thấy tunnel ứng dụng. `angiday_ngrok_public_probe_success` cho biết Gateway có phản hồi đúng qua HTTPS bên ngoài ở `/api/v1/gateway/livez` hay không. Xem `angiday_ngrok_public_probe_status_code` để đọc mã HTTP hoặc `0` khi không nhận được phản hồi. `up{job="ngrok"}` đo việc Prometheus scrape bộ chỉ số, còn hai gauge đầu đo trạng thái tunnel và kết quả truy cập. Grafana hiển thị hai trạng thái đó riêng. Luồng cookie đã được thử trên Edge qua HTTPS mô phỏng ngrok. Lần triển khai này chưa xác nhận bằng tunnel công khai do môi trường kiểm thử không có token ngrok. [Cookie phiên](../backend/services/auth-service/src/index.js) · [Probe ngrok](../backend/api-gateway/src/ngrokProbe.js)

### 7. Theo dõi lượt gọi và giới hạn chi phí API ngoài

**Cách xem.** Mở **Prometheus → Query**, dán từng biểu thức rồi bấm **Execute**. Trong chế độ ngrok, dùng phiên Admin như mục trên.

```promql
# Số lượt Goong thật từ 0 giờ Việt Nam hôm nay. Đổi goong thành meteosource để xem thời tiết.
external_api_calls_today{provider="goong"}

# Hạn mức đang áp dụng cho hai nhà cung cấp. Giá trị 0 nghĩa là chưa đặt trần.
external_api_daily_limit

# Endpoint nào gọi ra ngoài nhiều nhất trong 24 giờ gần nhất, kể cả lượt lỗi.
sort_desc(sum by (provider, endpoint) (
  increase(external_api_requests_total{outcome=~"upstream_.*"}[24h])
))

# Số lượt dùng cache và lượt bị chặn trong 1 giờ gần nhất.
sum by (provider, outcome) (
  increase(external_api_requests_total{outcome=~"cache_hit|quota_blocked"}[1h])
)

# Chi phí ước tính từ 0 giờ Việt Nam, khi đã đặt đơn giá mỗi lượt.
external_api_calls_today * external_api_cost_per_call

# Độ trễ P95 cho request thực, đơn vị giây.
histogram_quantile(0.95, sum by (provider, endpoint, le) (
  rate(external_api_upstream_duration_seconds_bucket[5m])
))
```

**Nơi lưu số lượt.** Goong dùng bảng `angiday_geo.external_api_usage`. Meteosource dùng bảng `angiday_weather.external_api_usage`. Mỗi bảng lưu `usage_day` và `calls`. Ngày tính từ 0 giờ Việt Nam. Mỗi lượt cần gọi ra ngoài phải giữ chỗ bằng cập nhật có điều kiện trong MySQL trước khi gửi. Lượt thử thất bại được tính vì nhà cung cấp có thể tính phí. Một lần restart Docker vẫn giữ số nếu volume MySQL còn. Prometheus scrape gauge `external_api_calls_today` từ các service để đọc tổng ngày. Counter Prometheus theo endpoint và kết quả được sinh trong service, còn hai bảng MySQL lưu tổng theo ngày. `increase(...[24h])` là thống kê 24 giờ trượt, dùng `external_api_calls_today` để đối chiếu hạn mức ngày.

**Giảm lượt gọi.** Goong gộp các yêu cầu trùng đang chạy, cache chi tiết địa điểm và geocode 7 ngày, cache autocomplete, chỉ đường và ma trận khoảng cách 10 phút. Tọa độ làm tròn bốn chữ số chỉ cho khóa cache, request thực giữ tọa độ gốc. Cache lưu phản hồi hợp lệ, kể cả kết quả rỗng được nhà cung cấp xác nhận. Payload sai hoặc lỗi upstream được tính vào `upstream_error` và có thể thử lại. Meteosource dùng cache MySQL 10 phút trong `angiday_weather.weather_cache` theo tọa độ làm tròn ba chữ số. Cache hợp lệ tiếp tục phục vụ khi hết hạn mức. Lượt mới vượt hạn mức trả `503`, Goong dùng mã `GOONG_QUOTA_EXCEEDED`.

**Cấu hình và cảnh báo.** Trong `backend/.env`, `GOONG_DAILY_LIMIT` hiện là `1000`, `METEOSOURCE_DAILY_LIMIT` là `0`. `GOONG_CACHE_ENABLED=false` tắt cache Goong. Điền đơn giá vào `GOONG_COST_PER_CALL` và `METEOSOURCE_COST_PER_CALL` để công thức chi phí có ý nghĩa. Sau khi đổi biến, chạy lại Docker để nạp cấu hình. Mục **Alerts** hiển thị cảnh báo khi dùng ít nhất 80% trần, có lượt bị chặn, lưu lượng vượt 30 lượt/phút, hoặc tỉ lệ lỗi trên 30% theo các cửa sổ đã cấu hình. Chi phí trong Prometheus là ước tính theo HTTP request từ backend. Đối chiếu hóa đơn cho giá theo từng endpoint, cách tính phí ma trận, Goong Map Tiles được trình duyệt tải trực tiếp và lượt dùng cùng key ở nơi khác. [Đếm và giới hạn API](../backend/lib/externalApiUsage.js) · [Goong](../backend/services/routing-geo-service/src/goongClient.js) · [Meteosource](../backend/services/context-weather-service/src/index.js) · [Cảnh báo](../monitoring/prometheus/alerts.yml)

### 8. Giới hạn thao tác và kiểm thử quyền

Search giới hạn mỗi tài khoản đã xác thực tối đa **10 yêu cầu nộp hồ sơ** và **30 thao tác ghi lượt ý định ăn** trong một phút trên mỗi tiến trình Search. Vượt giới hạn trả `429` kèm `Retry-After`. Giới hạn này phục vụ việc chống gửi dồn yêu cầu. Hạn mức Goong và Meteosource dùng bộ đếm MySQL riêng ở mục 7. Bộ kiểm thử bao phủ hợp đồng Gateway–Auth–Search–Feedback, quyền xem hồ sơ và sửa quán, phân công phản hồi, sắp xếp qua nhiều trang, vòng đời lượt ăn, cookie Prometheus và cache API. Chạy `npm test --prefix backend` để kiểm tra. [Giới hạn thao tác](../backend/services/restaurant-search-service/src/owner/rateLimit.js) · [Kiểm thử liên service](../backend/test/ownerVisits.contract.test.js) · [Kiểm thử giám sát](../backend/test/monitoring.test.js)

## II. Những sơ đồ đã thay đổi và tình trạng của ba ảnh Use Case

| Sơ đồ hoặc tệp | Xác nhận | Nội dung liên quan đến tính năng mới |
|---|---|---|
| **SOA trong repo** | **Đã sửa.** | Sơ đồ tổng thể có cạnh Search → Auth để xác minh phiên. Sơ đồ tuần tự mục 3.3 có chủ quán trong luồng duyệt báo giá, mục 3.4 cập nhật cách scrape và probe ngrok, mục 3.5 mô tả xác nhận sẽ ăn và theo dõi lượt đến. Bảng sở hữu dữ liệu có hai bảng `external_api_usage`. [SOA](SOA_ARCHITECTURE.md) |
| **ERD trong repo, mở từ README** | **Đã cập nhật cả sơ đồ tổng quan và ERD chi tiết Vùng 5.** | Phần Search có `RESTAURANT_HOURS`, `OWNER_APPLICATION`, `VISIT_INTENT` và các quan hệ với `RESTAURANT`. Phần Feedback cập nhật `PRICE_REPORT.restaurant_id` và `OPERATIONAL_INFO_REPORT`. Vùng 5 có đủ 5 bảng, gồm `angiday_geo.external_api_usage` và `angiday_weather.external_api_usage`. Hai bảng này có `usage_day` làm khóa chính và `calls` để đếm lượt API theo ngày Việt Nam. README dẫn tới ERD và ghi **27 bảng trên 7 database**. [ERD](ERD.md) · [README](../README.md) |
| **Use Case Mermaid trong repo** | **Đã sửa ở giai đoạn 7.** | Actor **Chủ quán** kế thừa **Người dùng**. Đặc tả có UC-14 đến UC-18 cho hồ sơ chủ quán, vận hành, xác nhận ý định ăn và bảng lượt đến. UC-05 có sắp xếp theo lượt và UC-10 có báo cáo thông tin vận hành. Chi tiết quyền UC-11 hiện chỉ nêu chủ quán xử lý báo cáo vận hành, trong khi code còn cho chủ hiện tại duyệt sửa thông tin quán và menu. Khi vẽ bản nộp, lấy ma trận ở mục I.3 làm căn cứ. [Use Case Mermaid và đặc tả](USE_CASE_SPECIFICATION.md) · [Ma trận quyền trong code](../backend/services/feedback-review-service/src/moderation.js) |
| **`Usecase diagram (1).png`** · Guest và User tìm quán | **Chưa sửa ảnh.** | UC-05 có thể ghi thêm **Ít người nhất** và phân trang. UC-06 có thể ghi thêm **xem số lượt có ý định ăn**. Phần xác nhận, hủy hoặc hoàn thành cần nối với **User** trong UC-17 vì yêu cầu phiên đăng nhập. |
| **`Usecase diagram (2).png`** · User gửi báo cáo, đánh giá và đóng góp | **Chưa sửa ảnh.** | Bổ sung **UC-14** từ User. Ô tìm quán thuộc bước chọn quán của UC-14. Bổ sung **UC-17** từ User nếu nhóm gom các hành động yêu cầu đăng nhập vào ảnh này. Mở rộng UC-10 để ghi rõ báo cáo giờ mở cửa/chỗ đỗ xe. Thêm actor **Chủ quán** kế thừa **User**, nối với **UC-16**, **UC-18**, và các phần được phép xử lý của **UC-11/12**. |
| **`Usecase diagram.png`** · Admin kiểm duyệt | **Chưa sửa ảnh.** | Bổ sung **UC-15** từ Admin. Giữ liên kết Admin với UC-11/12/13. Ghi chú Admin có thể xem hàng đợi toàn bộ và một số phản hồi thuộc phạm vi chủ quán. **Quán mới** và **Báo đóng cửa** vẫn do Admin xử lý. |

Khi cập nhật các ảnh, có thể đặt UC-17 ở một ảnh rồi tham chiếu ở ảnh còn lại để tránh lặp. Thay đổi về cookie, cách scrape, cache và quota là ghi chú triển khai hoặc giám sát. Các thay đổi đó được thể hiện ở SOA và ERD tương ứng. Ba tệp PNG đính kèm được dùng để đối chiếu trong báo cáo này và chưa được chỉnh sửa hoặc xuất lại.
