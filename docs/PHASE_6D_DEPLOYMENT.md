# TroHome 6D – Gói giao diện và phương án triển khai

**Trạng thái.** Ứng viên QA. Bản chính giữ giao diện và Backend 6C cho đến khi được phê duyệt.

## Nội dung gói

- `source/mobile` chứa các tệp Mobile thay đổi. `MOBILE_BASELINE_SHA256.txt` ghi checksum của từng tệp bản 6C tương ứng. `MOBILE_ROUTE_MOVE.txt` ghi việc chuyển phần tìm kiếm cũ thành component. Expo Router giữ URL `/explore` và chuyển đến `/find-room` theo cấu hình trong `app.json`.
- `admin-web/dist` chứa build Admin Web đã kiểm tra. `source/admin-web` chứa mã nguồn Admin Web thay đổi.
- `source/tooling` chứa `package.json` và `tsconfig.json` cấp gốc đã cập nhật ở workspace. `npm run typecheck` kiểm tra Mobile rồi Backend bằng hai cấu hình riêng. Admin Web dùng `tsc -b` trong thư mục Admin Web.
- Backend 6C tiếp tục phục vụ. Prisma Client cục bộ đã sinh lại bằng CLI 6.19.3 từ schema V22 hiện có. Không có SQL, migration hoặc bản thay thế Backend trong gói.

## Triển khai sau phê duyệt

1. Xác minh SHA-256 của ZIP, kiểm tra tất cả mục trong `SHA256.txt`, rồi so sánh tệp Mobile với `MOBILE_BASELINE_SHA256.txt`. Ghi lại health và build Backend 6C, trạng thái Scheduled Task, các cờ tính năng và thư mục Admin đang phục vụ.
2. Sao lưu các tệp Mobile hiện hành theo danh sách, cấu hình ứng dụng và bản Admin Web đang phục vụ. Kiểm tra hash của bản sao lưu. Chuẩn bị thư mục tĩnh mới từ `admin-web/dist`, giữ máy chủ Admin hiện dùng cùng gốc API `/api` chuyển tiếp tới Backend chính cổng `3001`.
3. Sau khi xác minh PID, dừng đúng Admin Web và Metro bản chính. Chuyển tệp `/explore` cũ vào bản sao lưu theo `MOBILE_ROUTE_MOVE.txt` trước khi chép các tệp Mobile đã xác minh để tránh hai route trùng URL. Khởi động Admin Web với bundle mới và dùng `scripts/start-main-expo.ps1` khởi động Metro bằng IPv4 Wi-Fi hiện hành trên cổng `8137`. Backend giữ cổng `3001`, Scheduled Task, cấu hình và dữ liệu như trước.
4. Xác minh Admin Web cổng `5173`, API health, manifest iOS, URL API trong bundle, và các liên kết tìm phòng, yêu cầu thuê, quản lý chủ trọ. Kiểm tra Android/iOS bằng QA đã nghiệm thu trước khi bật bản mới. Mọi giao dịch thử dùng QA.

## Quay lui

Khôi phục các tệp Mobile và bản Admin Web đã sao lưu khi có lỗi điều hướng, quyền hoặc kết nối nghiêm trọng. Khởi động lại đúng Metro và máy chủ Admin Web với bản dự phòng. Backend và PostgreSQL không có bước quay lui trong bản cập nhật giao diện này.
