# Chạy demo TroHome trên Windows và iPhone

## Khi các dịch vụ đang chạy

1. Cho iPhone và máy Windows vào cùng Wi-Fi. Giữ máy Windows thức trong buổi demo.
2. Mở Admin Web chính tại [127.0.0.1:5173](http://127.0.0.1:5173/).
3. Trên iPhone, mở Safari và kiểm tra `/api/health` bằng IP Wi-Fi của máy Windows, cổng `3001`. Sau đó quét QR TroHome bằng ứng dụng Camera và mở Expo Go.
4. Trong **Tài khoản → Thông tin ứng dụng**, đối chiếu API với IP Wi-Fi hiện tại, cổng `3001`, và dòng **Máy chủ · Bản chính**.

## Khởi động lại khi dịch vụ đã tắt

Chạy PowerShell trong thư mục dự án. Nếu Windows yêu cầu quyền để khởi động Scheduled Task, dùng PowerShell chạy với quyền quản trị.

```powershell
Set-Location 'C:\Users\dangt\Hethongquanlytro'
$release = Get-Content -Raw '.expo/nvdi-rehearsal-tools/production-runtime.json' | ConvertFrom-Json
$logs = (Resolve-Path '.expo/phase6d').Path

if (!(Get-NetTCPConnection -State Listen -LocalPort 3001 -ErrorAction SilentlyContinue)) {
    Start-ScheduledTask -TaskName 'TroHome Backend' -TaskPath '\'
}
```

Kiểm tra [Backend health](http://127.0.0.1:3001/api/health). Sau khi health trả thành công, khởi động lại Admin nếu cổng `5173` còn trống.

```powershell
if (!(Get-NetTCPConnection -State Listen -LocalPort 5173 -ErrorAction SilentlyContinue)) {
    Start-Process node.exe -ArgumentList ('"' + $release.adminLauncher + '"') `
        -WorkingDirectory (Resolve-Path 'admin-web').Path -WindowStyle Hidden
}
```

Nếu Metro đang phục vụ tốt, dùng QR của phiên đó. Khi máy Windows đổi Wi-Fi, dừng Metro từ cửa sổ đã khởi động nó. Chạy đoạn dưới khi Metro của TroHome đã tắt. Script tìm IPv4 Wi-Fi và cấu hình API cho mỗi lần khởi động.

```powershell
$wifi = & './scripts/start-main-expo.ps1' -BuildId $release.build -AddressOnly
& './scripts/start-main-expo.ps1' -BuildId $release.build -LogDirectory $logs
```

Sau khi Metro sẵn sàng, tạo QR bằng lệnh sau. Có thể mất thêm thời gian ở lần tải bundle iOS đầu tiên.

```powershell
node '.expo/nvdi-rehearsal-tools/demo-current-metro.cjs' $wifi 8137 $release.build
```

## Thứ tự demo

- **Người thuê:** Tìm phòng, mở chi tiết, xem ưu đãi. Với tài khoản đang thuê, mở phòng đang thuê, hóa đơn và chức năng sửa chữa.
- **Chủ trọ:** Mở khu trọ và chọn một phòng đang thuê. Mở **Hồ sơ thuê phòng** để xem người thanh toán, ngày bắt đầu và tiền thuê. Từ đó có thể mở **Lập hóa đơn** để trình bày tiền thuê, điện, nước, dịch vụ và khuyến mãi đã cam kết. Dùng hóa đơn đã có để minh họa trạng thái thanh toán và đối chiếu với thống kê thu chi.
- **Admin:** Mở hàng chờ kiểm duyệt, xem chi tiết một tin hoặc chương trình quảng cáo và kiểm tra danh sách quản trị.

Nếu phòng chưa có hồ sơ thuê, chủ trọ chọn rõ người chịu trách nhiệm thanh toán trong danh sách thành viên, nhập ngày bắt đầu và giá đã thống nhất. Đối với yêu cầu mới, mở **Hồ sơ thuê phòng** từ yêu cầu đã được chấp nhận. Hóa đơn mỗi phòng có tối đa một bản ghi mỗi kỳ. Hóa đơn và khoản thanh toán cũ vẫn có thể xem trong lịch sử.
