# User Preference Service

Thành viên 3 phụ trách. Cổng mặc định khi chạy riêng là `4006`.

User Preference Service sở hữu database `angiday_preference` với sáu bảng `user_preference`, `dietary_restriction`, `user_restriction`, `dish_category`, `user_favorite_dish` và `favorite_restaurant`. Service xác thực phiên qua Auth API. [Schema](db/schema.sql) · [ERD](../../../docs/ERD.md)

- **Guest (Khách):** đọc danh mục qua `GET /api/v1/preferences/catalog` và lưu tùy chọn cục bộ trong `localStorage` của trình duyệt (`BR-02`, `UC-07`).
- **User (`ACTIVE`):** đồng bộ hồ sơ cá nhân hóa, danh sách hạn chế ăn uống (`Hải sản`, `Thịt bò`, `Thịt lợn`), chế độ ăn (`VEGETARIAN` hoặc `null`), phương tiện (`WALKING`, `MOTORBIKE`, `FLEXIBLE`), tối đa 3 nhóm món yêu thích và danh sách quán đã lưu (`FAVORITE_RESTAURANT`). Khi lấy tên quán đã lưu, service gọi API nội bộ của `restaurant-search-service` (`4003`) thay vì truy vấn chéo bảng.

### Chạy qua Docker và test bằng Postman

Khởi chạy toàn bộ hệ thống bằng `.\start-all.ps1` ở thư mục gốc và gọi các endpoint dưới đây qua API Gateway tại `http://localhost:4000` (dùng phiên cookie `mgd_user_session` từ Auth Service).

| Request | Quyền | Kết quả |
|---|---|---|
| `GET /api/v1/preferences/health` | Công khai | `200`, kiểm tra trạng thái service và danh sách 6 bảng sở hữu |
| `GET /api/v1/preferences/catalog` | Công khai | `200`, danh mục 3 hạn chế ăn uống, 8 nhóm món yêu thích và các chế độ hợp lệ |
| `GET /api/v1/user/preferences` | User `ACTIVE` | `200`, hồ sơ cá nhân hóa đầy đủ kèm `saved_restaurants` |
| `PUT /api/v1/user/preferences` | User `ACTIVE` | `200`, cập nhật `diet_mode`, `transport_mode`, `restriction_ids`, `favorite_dish_category_ids` (tối đa 3), `settings` |
| `POST /api/v1/user/preferences/sync` | User `ACTIVE` | `200`, đồng bộ tùy chọn Guest từ `localStorage` vào tài khoản khi đăng nhập |
| `DELETE /api/v1/user/preferences` | User `ACTIVE` | `200`, xoá toàn bộ tùy chọn cá nhân hóa và quán đã lưu |
| `GET /api/v1/user/favorites` | User `ACTIVE` | `200`, danh sách quán yêu thích của người dùng |
| `POST /api/v1/user/favorites` | User `ACTIVE` | `201`/`200`, lưu quán yêu thích (`{ restaurant_id }`) |
| `DELETE /api/v1/user/favorites/:restaurantId` | User `ACTIVE` | `200`, bỏ lưu quán yêu thích |

Xem [bảng phân công](../../../docs/TEAM_ASSIGNMENT.md) và [kiến trúc SOA](../../../docs/SOA_ARCHITECTURE.md).
