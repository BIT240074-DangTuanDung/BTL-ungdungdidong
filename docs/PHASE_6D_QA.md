# TroHome 6D – Nghiệm thu giao diện trên QA

Ngày 26/11/2026. Ảnh đối chiếu dùng cùng dữ liệu thử và cùng Backend QA. Ảnh Mobile được chụp từ Expo Web trong Edge ở 375 × 812 px. Admin Web được kiểm tra ở 1280 px và 375 px.

## Màn hình thay đổi

- **Người thuê.** Trang chủ giữ ô tìm kiếm, phòng đang thuê, hóa đơn cần thanh toán, quảng cáo, ưu đãi và danh sách phòng. Hóa đơn cần xem nằm ngay sau thông tin lưu trú. Đã bỏ nhóm lối tắt trùng với năm tab và với ô tìm kiếm. Tài khoản dùng nhãn riêng cho mã mời và giữ lịch sử thanh toán, theo dõi yêu cầu thuê và sửa chữa.
- **Chủ trọ.** Trang chủ dùng một nút Tổng quan quản lý. Tổng quan sắp xếp các chức năng theo Vận hành khu trọ, Hợp đồng và tài chính, Tin đăng và quảng bá. Tài khoản còn các mục theo ngữ cảnh tài khoản. Bốn tab, đường dẫn hợp đồng và tạo hóa đơn từ chi tiết phòng vẫn được dùng như trước.
- **Điều hướng chung.** `/find-room` là đường dẫn chính. Expo Router chuyển `/explore` tới `/find-room` và giữ tham số. Tìm kiếm cũ được tái sử dụng khi Marketplace tắt cho người đã đăng nhập. Lịch xem phòng mở từ Yêu cầu thuê và có đường quay lại. Chào mừng vẫn mở được qua đường dẫn riêng. Màn kiểm duyệt Mobile cũ và điều kiện truy cập vẫn có trong mã nguồn. [Expo Router redirects](https://docs.expo.dev/router/reference/redirects/)
- **Admin Web.** Bốn nhóm menu gồm Tổng quan, Tài khoản và phòng, Kiểm duyệt, Thống kê và nhật ký. Trang tổng quan ưu tiên hàng chờ. Menu gập ở chiều rộng nhỏ, hộp thoại dài cuộn trong vùng hiển thị. Các thao tác quản trị vẫn dùng API hiện có, mục hoa hồng theo cờ tính năng.
- **Thành phần dùng chung.** Giữ xanh dương, trắng và Roboto. Đồng bộ icon ở Tài khoản, nhãn nút nhiều dòng, thẻ, khoảng cách và phản hồi lỗi hoặc thành công. Form quảng cáo có vùng tránh bàn phím trên iOS. Các thao tác lưu, chống ghi trùng và API khuyến mãi giữ nguyên.

## Kiểm tra kỹ thuật

- Prisma Client 6.19.3 sinh từ schema hiện có. Đã xác minh `OperatingExpense`, `Campaign.discountPeriods` và `Review.tenancyId`. TypeScript gốc phân tách cấu hình Mobile và Backend, còn lệnh `npm run typecheck` vẫn chạy cả hai. Mobile ứng viên và Admin Web có kiểm tra theo cấu hình riêng.
- Đạt 15 ca kiểm thử tập trung về điều hướng, Trang chủ người thuê, lưu quảng cáo và các hành động quản trị. Đạt 1 ca kiểm tra launcher. TypeScript Mobile, Backend, Admin Web, lint Mobile và Admin Web trong phạm vi thay đổi, build Admin Web đạt.
- Edge QA xác minh đăng nhập Admin, bốn nhóm menu, mở và hủy hộp thoại xóa tài khoản, và mở kiểm duyệt quảng cáo ở chiều rộng nhỏ. Người thuê mở tìm phòng và truy cập liên kết cũ với từ khóa. Đã xem tóm tắt cho người thuê có hợp đồng và người ở cùng chưa có hợp đồng riêng. Chủ trọ mở Tổng quan quản lý, đi tới Yêu cầu thuê và Lịch xem phòng, quay lại đúng màn và xác nhận lối trùng đã rời Tài khoản.
- QA dùng PostgreSQL độc lập `127.0.0.1:55437/trohome_phase6b_qa`. Bản QA này đã có cấu trúc V22 và lịch sử migration trống từ trước. Lượt này giữ nguyên lịch sử QA, Prisma schema và migration. Backend QA xác minh danh tính máy chủ và cấu trúc trước khi lắng nghe.
- API QA ở `http://192.168.1.133:41943/api`. Health đúng môi trường QA, Marketplace nhận cursor và từ chối API Admin khi thiếu phiên. Manifest và bundle iOS trỏ đúng API QA. Không dùng API chính trong bundle ứng viên.
- Bản chính tiếp tục phục vụ 6C. Health Backend, Admin Web và Metro vẫn trả HTTP 200. Quan sát đọc tại thời điểm kiểm tra thấy Scheduled Task ở `Ready`, trong khi tiến trình đúng launcher vẫn phục vụ Backend. Chưa xác minh hành vi tự khởi động ở lần đăng nhập Windows tiếp theo.

## Ảnh và các bước còn lại

Ảnh nằm trong `.expo/phase6d/screenshots`. Cặp ảnh `nguoi-thue`, `chu-tro`, `chu-tro-quan-ly` và `admin` có bản `before` và `after`. Ảnh bổ sung gồm hộp thoại Admin, người đang thuê và đường vào lịch xem phòng. QR Expo Go QA nằm trong `.expo/phase6d/trohome-6d-qa-expo-qr.png`. Thiết bị thật chưa được kiểm tra trực tiếp, gồm thao tác quét QR bằng iPhone XS, bàn phím iOS và vùng an toàn ở các cỡ chữ khác nhau.
