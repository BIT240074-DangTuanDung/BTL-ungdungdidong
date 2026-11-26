# Chạy TroHome QA trên Windows

Chạy từ thư mục gốc bằng PowerShell. Dùng các dependency đã cài cho Mobile, Backend và Admin Web.

```powershell
node scripts/qa.cjs
```

Lệnh biên dịch Backend và Admin Web vào thư mục cache riêng, khởi chạy toàn bộ router Backend, mở Metro và xác minh cấu hình trước khi báo sẵn sàng. URL mặc định:

- Backend `http://127.0.0.1:41878/api`
- Admin Web `http://127.0.0.1:41878/qa-admin/`
- Expo Metro `exp://127.0.0.1:8084`

Admin Web gọi `/api` trên cùng host và cổng. Mobile nhận URL đầy đủ của Backend QA qua biến môi trường của riêng Metro, với Marketplace bật. Backend dùng build mới và gửi mã SHA‑256 của build trong header `X-TroHome-QA-Build`.

## iPhone qua Wi‑Fi

Dùng `ipconfig` để lấy IPv4 hiện tại dưới card Wi‑Fi. Thay IP ví dụ bằng địa chỉ của máy Windows.

```powershell
node scripts/qa.cjs --host 192.168.12.44
```

Cho iPhone và máy Windows dùng cùng Wi‑Fi. Mở `http://192.168.12.44:41878/api/health` trong Safari, rồi dùng Camera quét mã Expo Go từ cửa sổ Metro. Nếu chạy từ môi trường không hiện QR, dùng terminal tương tác trên máy Windows. Chọn mạng riêng tin cậy khi bind địa chỉ LAN. Nếu Safari không truy cập được, kiểm tra Firewall và cấu hình mạng trước khi đổi cổng.

## Kiểm tra, ghi dữ liệu và dừng

```powershell
node scripts/qa.cjs --host 192.168.12.44 --check-only
```

`--check-only` chạy kiểm tra khởi động, health, cursor, tài nguyên Admin Web và bundle iOS rồi tự dừng hai tiến trình. Với phiên giữ mở, nhấn **Ctrl+C** trong terminal đã chạy script. Nếu cổng bận, có thể chọn cổng khác bằng `--api-port` và `--metro-port`. Cổng `3001` dành cho Backend chính.

Backend đọc `TEST_DATABASE_URL` hoặc `backend/.env.test` trước. Nếu thiếu cả hai, script lấy thông tin kết nối PostgreSQL cục bộ từ `backend/.env` và gán đúng tên `trohome_test` trước khi kết nối. Script đối chiếu lại database, schema `public` và các cột từ Prisma bằng truy vấn chỉ đọc. Email gửi đi và worker được giữ ngoài phiên QA. File ảnh QA được lưu ở cache riêng.

Mặc định các yêu cầu ghi bị chặn. Để thử đăng nhập hoặc thao tác ghi đã được lên kế hoạch trên `trohome_test`, chạy `node scripts/qa.cjs --allow-writes` và thêm `--host` nếu cần iPhone. Phiên có quyền ghi sử dụng tài khoản sẵn có và có thể lưu thay đổi trong database kiểm thử. Chuẩn bị dữ liệu riêng và phương án hoàn tác trước khi thử. Script không tạo tài khoản, seed, reset hay chạy migration.

Sau khi migration Giai đoạn 4B đã được xác minh và áp dụng trên `trohome_test`, đặt `$env:CAMPAIGN_MODE = 'enabled'` trong terminal trước khi khởi chạy QA để mở màn quản lý, kiểm duyệt và chọn ưu đãi. Nếu cần ngừng nhận ưu đãi mới sau khi đã có hợp đồng được giảm giá, chuyển sang `billing` để các ưu đãi đã chốt tiếp tục được đưa vào hóa đơn kỳ đầu. Mặc định khi chưa cấu hình, Backend phục vụ các luồng cũ và chưa đọc ba bảng mới.

## Nghiệm thu khuyến mãi trên PostgreSQL riêng

Chạy từ thư mục gốc bằng PowerShell 7 trên Windows có PostgreSQL 15:

```powershell
pwsh -File scripts/qa-postgres.ps1 -Action Start
pwsh -File scripts/qa-postgres.ps1 -Action Verify
pwsh -File scripts/qa-postgres.ps1 -Action Test
```

Instance dùng `127.0.0.1:55432/trohome_test`, schema `public`, và thư mục dữ liệu nằm trong `%LOCALAPPDATA%\TroHome-qa-postgres-55432`. Script xác minh mã cụm và thư mục dữ liệu trước các lệnh ghi, rồi truyền kết nối riêng trong tiến trình QA. Tài khoản kết nối PostgreSQL được bảo vệ bằng DPAPI Windows. `-Action Migrate` áp dụng các migration đang chờ trên instance này. `-Action Test` hoàn tác dữ liệu tích hợp sau mỗi lượt.

Để nghiệm thu trên thiết bị, chạy `-Action CreateAdmin` nếu chưa có Admin QA. Terminal yêu cầu tên đăng nhập và nhập mật khẩu ẩn. Sau đó chạy `-Action Serve -LanHost <IPv4 Wi-Fi> -AllowWrites`. Cùng mạng Wi-Fi, mở `http://<IPv4 Wi-Fi>:41894/api/health` trong Safari, quét QR bằng Expo Go và mở `http://<IPv4 Wi-Fi>:41894/qa-admin/` trên máy tính.

Nếu Metro kẹt khi khởi động, thêm `-NoWatch` để dùng chế độ không tự nạp lại đã kiểm tra. Chế độ đó in URL `exp://<IPv4 Wi-Fi>:8094` để mở bằng Expo Go trên iPhone.

Đăng ký chủ trọ và người thuê riêng trên QA. Admin duyệt chủ trọ và tin phòng, chủ trọ tạo chương trình giảm kỳ đầu rồi gửi kiểm duyệt. Sau khi Admin duyệt, dùng tài khoản người thuê để chọn ưu đãi và gửi yêu cầu. Kiểm tra hợp đồng, hóa đơn kỳ đầu và kỳ kế tiếp sau khi chủ trọ chấp nhận và lập hóa đơn. Thao tác tay sẽ lưu dữ liệu trên cụm QA riêng. Nhấn Ctrl+C để dừng Backend và Metro. Dùng `-Action Stop` để dừng PostgreSQL QA.

## 6A.2.4B · Nghiệm thu luồng người ở cùng và xóa tài khoản

```powershell
.\scripts\qa-postgres.ps1 -Action Serve -LanHost 192.168.1.10 -ApiPort 41916 -MetroPort 8116 -AllowWrites -AllowAccountDeletion
```

Nếu cổng đã phục vụ QA, dùng phiên hiện tại. Kiểm tra `http://192.168.1.10:41916/api/health` trong Safari. Mở `exp://192.168.1.10:8116` trong Expo Go và `http://192.168.1.10:41916/qa-admin/` trong trình duyệt. Dùng tài khoản nghiệm thu hiện có. Chỉ đăng ký và xóa một tài khoản demo mới nếu cần thử AD-01. Giữ lại hai chương trình quảng cáo và khuyến mãi đang dùng để nghiệm thu.

Trên Mobile kiểm tra hai banner, giá tháng đầu, Quảng cáo và khuyến mãi trên trang chủ chủ trọ, thông báo sau khi tạo phòng và nút Thử lại khi mất mạng. Từ Phòng trọ của tôi, người đứng tên hợp đồng mở danh sách thành viên và tạo mã. Tài khoản riêng nhập mã, sau đó chủ trọ duyệt hoặc từ chối từ Yêu cầu vào phòng. Dùng một phòng còn sức chứa trong QA.

Trên Admin Web, mở Quản lý người dùng. Kiểm tra hộp thoại và Hủy trước khi thử xóa tài khoản demo mới. Với tài khoản còn khu trọ hoặc đang thuê, đối chiếu lý do chặn. Với tài khoản đủ điều kiện, nhập lý do, từ khóa XÓA và mật khẩu Admin. Kiểm tra danh sách cập nhật, đăng nhập lại bằng tài khoản đã xóa bị từ chối và nhật ký có kết quả.
