# TroHome — hướng dẫn chạy và trình diễn

## Trước khi chạy

- Cài Node.js tương thích với phiên bản trong `package.json` và chạy `npm install` ở thư mục gốc.
- Khởi động PostgreSQL trong pgAdmin. pgAdmin là công cụ quản lý; dịch vụ PostgreSQL vẫn phải đang chạy.
- Kiểm tra `.env.local` có `EXPO_PUBLIC_API_URL=local` và `EXPO_PUBLIC_MARKETPLACE_ENABLED=true`. Không đưa mật khẩu database hoặc email thật vào tài liệu/nội dung trình chiếu.
- Kiểm tra `backend/.env` trỏ đến đúng database phát triển. Không dùng database chứa dữ liệu thật để trình diễn hay kiểm thử.

## Khởi động ứng dụng

**Cách khuyến nghị, dùng hai terminal:**

1. Ở thư mục gốc, chạy `npm run dev:api`. Chờ thấy API lắng nghe ở cổng 3001 và database kết nối thành công.
2. Mở terminal thứ hai, chạy `npm start`. Mở trên trình duyệt hoặc quét QR bằng Expo Go.
3. Để mở trang quản trị, chạy `npm run dev:admin` ở terminal thứ ba.

`npm start` cũng có thể tự kiểm tra và khởi động API cục bộ nếu cấu hình đang dùng `EXPO_PUBLIC_API_URL=local`.

Khi dùng Expo Go, điện thoại và máy tính cần cùng Wi‑Fi. Sau khi đổi mạng, dừng Expo, chạy lại `npm start` và quét QR mới. Phiên đăng nhập trên bản phát triển được xóa khi tải lại app; hãy đăng nhập lại sau khi quét QR.

## Tài khoản trình diễn

- Tạo một tài khoản chủ trọ từ màn đăng ký. Nhập địa chỉ khu trọ và số phòng đăng ký. Chủ trọ có thể đăng nhập và quản lý ngay; admin không cần duyệt trước.
- Tài khoản chủ trọ mới bắt đầu với **khu trọ trống, chưa có phòng**. Chủ trọ tự thêm phòng; số phòng tạo được không vượt giới hạn đã đăng ký.
- Chủ trọ có thể tạo mã mời gắn với phòng. Người thuê đăng ký bằng mã mời và chọn đúng khu trọ; chủ trọ xác nhận yêu cầu trước khi người thuê được liên kết với phòng.
- Tạo tài khoản admin theo hướng dẫn trong `ADMIN_GUIDE.md`. Không dùng mật khẩu mặc định trong tài liệu trình chiếu.
- Chỉ dùng thông tin giả lập trong buổi kiểm tra.

## Kịch bản trình diễn 7–10 phút

1. **Khám phá tin trọ:** mở danh sách, lọc theo giá/diện tích, xem chi tiết tin và thông tin chủ trọ.
2. **Gửi yêu cầu ban đầu:** từ một tin đang đăng, mở “Gửi yêu cầu thuê”, nhập tên, số điện thoại và lời nhắn. Yêu cầu không cần tài khoản; chủ trọ nhận thông báo trong mục “Yêu cầu thuê đã nhận”.
3. **Đăng ký chủ trọ mới:** tạo tài khoản và khu trọ trống, cho thấy số phòng đăng ký là giới hạn chứ không phải số phòng được tạo sẵn. Thêm một phòng và tạo tin đăng.
4. **Mã mời và xác nhận vào ở:** chủ trọ phát mã cho phòng; người thuê nhập mã và chọn khu trọ; chủ trọ xác nhận; người thuê đăng nhập và xem phòng đang thuê.
5. **Hợp đồng và hóa đơn:** chủ trọ lập hợp đồng, tạo hóa đơn với chỉ số điện/nước; người thuê xem hóa đơn và báo đã giao tiền mặt; chủ trọ xác nhận, người thuê có lịch sử để đối chiếu.
6. **Quản lý vận hành:** cho xem thống kê doanh thu theo tháng, yêu cầu chuyển đi của thành viên, nhắc hóa đơn quá hạn và màn quản trị tài khoản chủ trọ.

Nếu thiếu thời gian, trình diễn trọn một nhánh: **tin đăng → yêu cầu thuê → chủ trọ xử lý → hợp đồng → hóa đơn → xác nhận tiền mặt**. Không cần tạo dữ liệu thật; chuẩn bị tài khoản và dữ liệu giả lập trước buổi kiểm tra.

## Kiểm tra chất lượng

Chạy tại thư mục gốc:

```bash
npx expo lint
npx tsc --noEmit
npm --prefix backend run lint
npm --prefix backend run typecheck
npm --prefix backend test
npm --prefix admin-web run build
```

Kiểm thử tích hợp PostgreSQL chỉ chạy trên database thử nghiệm `trohome_test` theo hướng dẫn trong `BACKEND_CONNECTION.md`. Không tự ý đổi target tích hợp sang database sử dụng thật.

## Phạm vi hiện tại và giới hạn

- Chủ trọ tự đăng ký; admin quản lý trạng thái tài khoản chủ trọ, tài khoản người dùng, tin đăng và báo cáo.
- Thanh toán đang là tiền mặt do chủ trọ xác nhận; chưa có cổng thanh toán trực tuyến.
- Thông báo hiện lưu trong ứng dụng; chưa triển khai gửi thông báo đẩy ra ngoài app.
- Email xác minh/đặt lại mật khẩu cần cấu hình dịch vụ email ở backend trước khi trình diễn.
- QR Expo Go là môi trường phát triển trong mạng nội bộ, chưa phải bản phát hành công khai.
- Chỉ tuyên bố các luồng đã chạy trên cấu hình và thiết bị thực tế; kiểm thử giả lập không thay cho kiểm thử PostgreSQL/điện thoại.
