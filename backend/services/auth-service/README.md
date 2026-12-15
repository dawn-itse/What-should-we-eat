# Auth Service

Thành viên 1 phụ trách. Cổng mặc định khi chạy riêng là `4007`.

Auth Service dùng Express và sở hữu database `angiday_auth` với hai bảng `app_user` và `auth_session`. Mật khẩu được hash bằng scrypt có salt, token phiên được băm trước khi lưu và phiên hết hạn sau 8 giờ. Trình duyệt nhận cookie HttpOnly riêng cho trang người dùng và trang Admin. [Khởi chạy hệ thống](../../../README.md#chạy-dự-án)

Search và Feedback gọi `GET /api/v1/auth/session` qua mạng nội bộ với cookie của cổng tương ứng để xác thực tài khoản `ACTIVE`. Chủ quán dùng phiên `USER`. Quyền theo từng quán đến từ `RESTAURANT.owner_user_id` do Search quản lý. Gateway dùng phiên `ADMIN` riêng cho giao diện quản trị.

### Chạy và test trên giao diện

Mở trang người dùng qua Gateway, chọn **Cá nhân hóa → Đăng ký**. Nhập tên, email và mật khẩu ít nhất 8 ký tự. Sau khi đăng ký, thử tải lại trang, đăng xuất và đăng nhập lại để kiểm tra phiên.

Database mới có sẵn tài khoản Admin mẫu. `start-all.bat` hiển thị thông tin đăng nhập trong terminal. Để tạo thêm tài khoản Admin khi chạy Docker, cấu hình `AUTH_ADMIN_EMAIL`, `AUTH_ADMIN_PASSWORD` và `AUTH_ADMIN_NAME` trong `backend/.env`, rồi chạy từ thư mục gốc:

```powershell
.\create-admin.ps1
```

Sau khi tạo, có thể xóa mật khẩu khởi tạo khỏi `.env`. Đăng nhập ở `/admin.html` bằng tài khoản vừa tạo.

### Test bằng Postman

Gọi qua API Gateway tại `http://localhost:4000`. Giữ nguyên hostname giữa các request để Postman gửi lại cookie. Dùng **Body → raw → JSON** với các request POST.

| Request | Body | Kết quả |
|---|---|---|
| `POST /api/v1/auth/register` | `{"email":"test@example.com","display_name":"Tài khoản thử","password":"MatKhauThu123"}` | `201`, tạo User và cấp phiên |
| `POST /api/v1/auth/session` | `{"email":"test@example.com","password":"MatKhauThu123"}` | `200`, đăng nhập |
| `GET /api/v1/auth/session` | | `200` khi có phiên hợp lệ. Dùng endpoint này để xác thực phiên từ Gateway |
| `DELETE /api/v1/auth/session` | | `200`, hủy phiên hiện tại |

Thêm `?portal=admin` vào endpoint `/session` để dùng phiên quản trị. Có thể kiểm tra email trùng (`409`), mật khẩu sai hoặc phiên hết hiệu lực (`401`), và tài khoản khóa hoặc vai trò sai (`403`).

Feedback và Preference xác thực phiên qua Auth. Feedback còn gọi `POST /api/internal/v1/auth/users/lookup` với `AUTH_INTERNAL_API_TOKEN` để lấy tên hiển thị theo UUID. Endpoint này dùng trong mạng nội bộ.

Khi phục vụ qua HTTPS, đặt `AUTH_COOKIE_SECURE=1`. [Bảng phân công](../../../docs/TEAM_ASSIGNMENT.md) · [Kiến trúc SOA](../../../docs/SOA_ARCHITECTURE.md)
