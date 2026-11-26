# Kết nối TroHome với PostgreSQL và Backend

## Kiến trúc chạy cục bộ

- Ứng dụng Expo/React Native gọi API tại cổng `3001`.
- Backend Express dùng Prisma để đọc/ghi PostgreSQL.
- Website quản trị chạy riêng bằng Vite.
- `EXPO_PUBLIC_API_URL=local` giúp ứng dụng phát hiện địa chỉ máy tính từ máy chủ Expo đang chạy; không cần sửa IP khi đổi Wi‑Fi.

## Khởi động

1. Mở PostgreSQL trong pgAdmin và xác nhận dịch vụ đang chạy.
2. Tại thư mục gốc, chạy `npm run dev:api`. Lệnh này triển khai các migration còn thiếu rồi chạy API ở cổng `3001`.
3. Ở terminal khác chạy `npm start`; để dùng trang quản trị, chạy thêm `npm run dev:admin`.
4. Mở `http://localhost:3001/api/health` trên máy tính. Phản hồi cần có trạng thái API hoạt động và database đã kết nối.

`npm start` có bước kiểm tra và tự khởi động backend khi cấu hình dùng `EXPO_PUBLIC_API_URL=local`. Nếu chạy API riêng bằng `npm run dev:api`, không cần mở một API thứ hai.

## Expo Go trên điện thoại

- Máy tính và điện thoại phải cùng mạng Wi‑Fi; một số mạng khách chặn thiết bị liên lạc với nhau.
- Sau khi chuyển Wi‑Fi, dừng Expo bằng `Ctrl+C`, chạy lại `npm start`, rồi quét QR mới.
- Nếu app vẫn mở bằng phiên cũ, đóng Expo Go rồi mở lại từ QR mới.
- Bản thử nghiệm xóa phiên đăng nhập khi nạp lại app để tránh mở lại tài khoản cũ; đăng nhập lại sau khi quét QR.
- Nếu không kết nối được, kiểm tra PostgreSQL, terminal API, cổng `3001`, firewall Windows và mạng của hai thiết bị.

## Luồng tài khoản hiện tại

- **Chủ trọ:** đăng ký tên đăng nhập, email, mật khẩu, họ tên, số điện thoại, địa chỉ khu trọ và số phòng đăng ký. Tài khoản dùng được ngay; hệ thống tạo khu trọ mới nhưng chưa tạo phòng. Chủ trọ thêm từng phòng và không thể vượt số phòng đã đăng ký.
- **Người thuê:** đăng ký bằng mã mời do chủ trọ tạo và chọn khu trọ tương ứng. Chủ trọ xác nhận yêu cầu trước khi ghi nhận người thuê vào phòng.
- **Yêu cầu thuê từ tin công khai:** người xem điền họ tên, số điện thoại và lời nhắn mà không cần tạo tài khoản; API giới hạn số lần gửi và chỉ nhận yêu cầu cho tin đang đăng.
- **Admin:** quản lý tài khoản chủ trọ, trạng thái hoạt động, tin đăng và báo cáo. Xem [hướng dẫn Admin Web](admin-web/README.md) và [thiết lập QA](docs/QA_SETUP.md).

## Các chức năng đang kết nối API

- Đăng ký, đăng nhập, xác minh email, đổi/đặt lại mật khẩu và đăng xuất.
- Khu trọ, giới hạn số phòng, quản lý phòng và ảnh phòng.
- Tin đăng, tìm kiếm công khai, yêu cầu thuê, mã mời và xác nhận người vào ở.
- Hợp đồng, kết thúc lưu trú, hóa đơn, ghi nhận thanh toán tiền mặt và thống kê.
- Yêu cầu sửa chữa, yêu cầu thành viên chuyển đi, thông báo trong app và danh sách người đang thuê.
- Trang quản trị riêng cho tài khoản, chủ trọ, tin đăng, báo cáo và thống kê.

## Giới hạn cần nói rõ khi trình bày

- Thanh toán là tiền mặt được chủ trọ xác nhận; chưa có cổng thanh toán.
- Thông báo trong app đã có; thông báo đẩy chưa triển khai.
- Gửi email xác minh và đặt lại mật khẩu cần cấu hình dịch vụ email backend.
- Tích hợp PostgreSQL chỉ được xác nhận khi chạy bài kiểm thử trên `trohome_test`; không suy ra từ unit test dùng Prisma giả lập.

## Kiểm tra

Kiểm tra tĩnh/build:

```bash
npx expo lint
npx tsc --noEmit
npm --prefix backend run lint
npm --prefix backend run typecheck
npm --prefix backend test
npm --prefix admin-web run build
```

Kiểm thử mã mời với database thử nghiệm (chạy từ thư mục `backend`):

```bash
npx tsx tests/tenancies.integration.ts
```

Bài kiểm thử này tự rollback fixture trong transaction và chỉ chạy khi `.env.test` trỏ tới database `trohome_test` trên máy cục bộ. Bài kiểm thử ảnh cũng được giới hạn vào database thử nghiệm:

```bash
npx tsx tests/room-images.integration.ts
```

Không chạy kiểm thử tích hợp trên database có dữ liệu sử dụng thật.
