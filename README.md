# TroHome

Ứng dụng di động và nền tảng web hỗ trợ tìm phòng trọ, quản lý khu trọ, người ở, hợp đồng và hóa đơn.

## Công nghệ

- Ứng dụng: Expo SDK 58, React Native, Expo Router và TypeScript.
- Backend: Express, TypeScript, Prisma và PostgreSQL.
- Quản trị: React và Vite.

## Chạy dự án

1. Cài thư viện: `npm install`.
2. Khởi động PostgreSQL và kiểm tra cấu hình `.env.local` / `backend/.env` theo `BACKEND_CONNECTION.md`.
3. Terminal 1: `npm run dev:api`.
4. Terminal 2: `npm start`.
5. Trang quản trị (tùy chọn): `npm run dev:admin`.

Xem [hướng dẫn QA](docs/QA_SETUP.md), [Admin Web](admin-web/README.md) và [dữ liệu demo](backend/SEED_GUIDE.md).

## Luồng nghiệp vụ chính

- Chủ trọ tự đăng ký, khai báo khu trọ và giới hạn phòng; phòng được tạo riêng sau khi đăng nhập.
- Người xem gửi yêu cầu thuê từ tin công khai; chủ trọ xem thông tin liên hệ và xử lý yêu cầu.
- Người thuê có thể đăng ký bằng mã mời do chủ trọ cấp; yêu cầu vào ở cần chủ trọ xác nhận.
- Chủ trọ lập hợp đồng, tạo hóa đơn và xác nhận tiền mặt; người thuê theo dõi phòng, hóa đơn và lịch sử.
- Admin quản lý tài khoản chủ trọ, người dùng, tin đăng, báo cáo và hoạt động hệ thống.

## Kiểm tra

```bash
npx expo lint
npx tsc --noEmit
npm --prefix backend run lint
npm --prefix backend run typecheck
npm --prefix backend test
npm --prefix admin-web run build
```

Kiểm thử PostgreSQL phải dùng riêng database `trohome_test`; xem hướng dẫn tích hợp trong `BACKEND_CONNECTION.md`.

## Tiến độ hiện tại

Backend chính phục vụ trên cổng 3001. NV-01 và DI-01 đã triển khai trên QA độc lập `127.0.0.1:55432/trohome_test` và đang chờ nghiệm thu trên iPhone XS. Dùng PostgreSQL QA cho các thử nghiệm có ghi dữ liệu. [Thông tin triển khai và checklist nghiệm thu](docs/6A24B4_QA_REPORT.md)

## Giới hạn hiện tại

Thanh toán trực tuyến và thông báo đẩy chưa được triển khai. Bản Expo Go là môi trường phát triển cục bộ, cần máy tính và điện thoại cùng mạng để gọi backend trên máy tính.
