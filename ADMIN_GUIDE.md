# Quản trị hệ thống

## Chạy với máy chủ
Trong thư mục backend:
1. Chạy `npx prisma migrate deploy` để bổ sung vai trò admin và trạng thái khóa.
2. Đặt biến môi trường ADMIN_USERNAME và ADMIN_PASSWORD (mật khẩu từ 12 ký tự, tối đa 72 byte).
3. Chạy `npx tsx prisma/create-admin.ts`. Lệnh chỉ tạo tài khoản mới, không nâng quyền hoặc ghi đè tài khoản hiện có. Xóa biến mật khẩu sau khi chạy.
4. Khởi động lại máy chủ, đăng nhập tài khoản vừa tạo. Ứng dụng mở trang quản trị trực tiếp; có thể mở lại từ Cá nhân → Quản trị hệ thống.

Quản trị viên xem thống kê, tìm/lọc người dùng và bài đăng, khóa/mở khóa tài khoản thường, ẩn/hiện phòng trống. Không thể khóa chính mình hay quản trị viên khác. Máy chủ kiểm tra trạng thái khóa trên mỗi yêu cầu của phiên đăng nhập. Đăng ký công khai không cấp quyền admin.

## Demo không kết nối máy chủ
Dùng sysadmin / DemoAdmin2026!. Tài khoản admin / 123456 vẫn là chủ trọ. Demo chỉ quản lý tài khoản đăng ký và dữ liệu trên thiết bị; không dùng làm hệ thống phân quyền thực tế.

## Kiểm tra
`npx expo lint`, `npx tsc --noEmit` tại thư mục gốc; `npm run lint`, `npm run typecheck`, `npm test` tại backend.
