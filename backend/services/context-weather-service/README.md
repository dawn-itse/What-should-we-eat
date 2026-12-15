# Context & Weather Service

Thành viên 1 phụ trách. Cổng mặc định `4001` khi chạy độc lập.

Service dùng Express, lấy thời tiết hiện tại từ Meteosource và gợi ý món theo thời tiết, giờ Việt Nam. Khóa `METEOSOURCE_API_KEY` được đọc từ `backend/.env`. [Cài thư viện và khởi tạo MySQL](../../../README.md#chạy-dự-án)

Service chạy trong container Docker `weather` (cổng nội bộ `4001`). Khởi chạy toàn bộ hệ thống bằng `.\start-all.ps1` ở thư mục gốc.

Gọi qua API Gateway: `GET http://localhost:4000/api/v1/context/morning-greeting?q=21.0278,105.8342`. Phản hồi thành công có nguồn `meteosource`, nhiệt độ theo °C, điều kiện thời tiết, thời điểm lấy dữ liệu và gợi ý món. Bảng MySQL `weather_cache` giữ kết quả 10 phút theo tọa độ làm tròn đến 3 chữ số thập phân.

Frontend gọi endpoint này qua API Gateway. Ứng dụng lấy thời tiết theo mốc mặc định khi mở trang và cập nhật khi đổi khu vực hoặc dùng GPS. Giao diện hiện lỗi của Weather API nếu không tải được thời tiết.

Xem [bảng phân công](../../../docs/TEAM_ASSIGNMENT.md) và [kiến trúc SOA](../../../docs/SOA_ARCHITECTURE.md).
