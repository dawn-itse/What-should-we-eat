# Feedback & Review Service

Thành viên 3 phụ trách. Cổng mặc định khi chạy riêng là `4005`.

Feedback & Review Service sở hữu database `angiday_feedback` với bốn bảng `review`, `price_report`, `contribution` và `audit_event`. Auth Service cung cấp phiên và tên hiển thị qua HTTP. Feedback chọn câu trích dẫn nổi bật, nhận báo cáo và đóng góp từ tài khoản `ACTIVE`, xử lý kiểm duyệt và ghi nhật ký. Khi duyệt, Feedback gọi sang Restaurant Search để cập nhật catalog. [Schema](db/schema.sql) · [Chạy dự án](../../../README.md#chạy-dự-án)

### Chạy qua Docker và test bằng Postman

Khởi chạy toàn bộ hệ thống bằng `.\start-all.ps1` ở thư mục gốc.

Frontend và Postman gọi các endpoint này qua API Gateway tại `http://localhost:4000` và dùng phiên cookie do Auth Service cấp.

| Request | Quyền | Kết quả |
|---|---|---|
| `GET /api/v1/restaurants/:restaurantId/reviews` | Công khai | `200`, danh sách đánh giá `PUBLISHED`, điểm sao, nhãn xác minh và `featuredReview` |
| `POST /api/v1/reviews/stats` | Nội bộ / Công khai | `200`, điểm sao & số lượng đánh giá theo `restaurant_ids` cho `restaurant-search-service` (`4003`) |
| `POST /api/v1/reviews/summaries` | Công khai | `200`, tổng hợp điểm sao và `featuredReview` theo danh sách `restaurant_ids` |
| `POST /api/v1/restaurants/:restaurantId/reviews` | User `ACTIVE` | `201`, tạo đánh giá (`rating` `1..5`, tối đa 1 đánh giá mỗi quán) |
| `POST /api/v1/price-reports` | User `ACTIVE` | `201`, tạo báo cáo `WRONG_PRICE` hoặc `MISSING_PRICE` ở trạng thái `PENDING` |
| `GET /api/v1/price-reports` | Admin | `200`, hàng đợi kiểm duyệt báo cáo giá |
| `POST /api/v1/price-reports/:id/verify` (`.../reject`) | Admin hoặc chủ hiện tại của quán | `200`, duyệt giá mới, gỡ về `NO_PRICE` (`clear_to_no_price: true`) hoặc từ chối |
| `POST /api/v1/contributions` | User `ACTIVE` | `201`, gửi đề xuất (`NEW_RESTAURANT`, `RESTAURANT_CORRECTION`, `MENU_CORRECTION`, `CLOSED_REPORT`, `OPERATIONAL_INFO_REPORT`) |
| `GET /api/v1/contributions` | Admin | `200`, hàng đợi kiểm duyệt đóng góp cộng đồng |
| `POST /api/v1/contributions/:id/approve` (`.../reject`) | Admin; chủ hiện tại chỉ xử lý báo cáo vận hành | `200`, duyệt (kèm `edited_data`, giữ nguyên `payload` gốc) hoặc từ chối |
| `GET /api/v1/owner/reports` | Chủ hiện tại | `200`, hàng đợi báo giá và thông tin vận hành của các quán đang sở hữu |
| `GET /api/v1/audit-events` | Admin | `200`, xem nhật ký kiểm duyệt append-only |

Hàng đợi Admin hỗ trợ `scope=assigned` để xem hồ sơ dành cho Admin và `scope=all` để xem cả báo cáo đã chuyển cho chủ quán. Search là nguồn xác định chủ hiện tại và kiểm tra lại quyền trong giao dịch cập nhật catalog. Việc đổi chủ chuyển quyền xử lý các báo cáo đang chờ. Người gửi gặp `409` khi báo cáo cùng loại đang chờ xử lý trùng phạm vi. Mỗi quán nhận một đánh giá từ mỗi tài khoản và chủ hiện tại bị chặn đánh giá quán mình.

Xem [bảng phân công](../../../docs/TEAM_ASSIGNMENT.md) và [kiến trúc SOA](../../../docs/SOA_ARCHITECTURE.md).
