# TroHome · Chuẩn bị đồng bộ bản chính

## Cập nhật xác nhận theo lượt lưu trú ngày 25/11/2026

- Gói quảng cáo và xác nhận ký theo lượt lưu trú đang phục vụ trên bản chính. Migration `20261125160000_tenancy_signing` nâng `trohome_db` lên 20 migration. 19 checksum cũ và dấu vân tay 52 bảng nghiệp vụ khớp trước và sau nâng cấp.
- Đã khôi phục thử bản sao lưu mới vào PostgreSQL độc lập cổng 55435. Kiểm thử ghi trên bản sao xác nhận người ký có thể chọn trước chủ trọ, người không phải bên ký bị chặn, lịch sử bất biến và yêu cầu gửi lặp chỉ ghi một lần. Không phát sinh hợp đồng, hóa đơn hay Payment. Dữ liệu thử đã được hoàn tác.
- Backend cổng 3001 chạy qua Scheduled Task **TroHome Backend**. JWT và khóa chống gửi trùng được giữ nguyên. Admin Web cổng 5173 dùng gói đã đối chiếu checksum. Metro chính cổng 8137 dùng Wi-Fi `192.168.0.118` và API cổng 3001.
- Bản sao lưu ngay trước migration nằm tại `%LOCALAPPDATA%\TroHome-signing20-fc2c6f6f\before-cutover.dump`. Khi quay lui, ưu tiên tắt cờ ký mới hoặc khôi phục launcher và Admin trước cập nhật. Giữ lại migration 20 và mọi bảng lịch sử để bảo toàn lựa chọn đã phát sinh.

## Triển khai chính ngày 25/11/2026

- Đã kiểm checksum gói đã diễn tập và phục hồi thử bản sao lưu bảo trì mới trên PostgreSQL độc lập. Bản sao lưu và cấu hình trước chuyển đổi nằm tại `%LOCALAPPDATA%\TroHome-main-release-20261125-04d13081`. Tệp `trohome_db.dump` có SHA-256 `10030a883fd97191ed66e93702176e2e482d70904185bb1b2ba31d9cac21eca8`.
- `trohome_db.public` trên cổng 5432 có 19 migration. Cả 16 bản ghi lịch sử và 48 dấu vân tay dữ liệu khớp ở thời điểm chuyển đổi. Các kiểm tra API trên bản chính dùng giao dịch chỉ đọc.
- Scheduled Task **TroHome Backend** tiếp tục dùng đường dẫn khởi động cũ. Launcher nạp gói Backend và Prisma Client đã xác minh, cùng với cấu hình và khóa của bản chính lưu riêng bằng Windows DPAPI. Backend nghe cổng 3001. Admin Web giữ địa chỉ `http://127.0.0.1:5173/` và tài sản đã đối chiếu với QA. Mở lại Expo Go bằng QR cho Metro cổng 8137 trên địa chỉ Wi-Fi hiện tại thay cho QR cũ.

## Kết quả diễn tập 17–19 ngày 25/11/2026

- Bản sao lưu mới `%LOCALAPPDATA%\TroHome-main-preflight-20261125-3ca38a88\trohome_db.dump` có 431 mục và đã khôi phục thành công vào cụm độc lập `127.0.0.1:55435/trohome_main_rehearsal.public`. SHA-256 là `9e5bb978620b53df9db28aa5527516176c3d34ab0cb326460a6e8fc37b17ffaa`. Cụm diễn tập đã dừng.
- Prisma áp dụng đúng migration 17–19 và báo schema đã cập nhật. 16 bản ghi migration ban đầu, gồm hai checksum lệch đã ghi nhận, giữ nguyên. Số dòng và dấu vân tay 48 bảng nghiệp vụ trùng trước và sau migration, kể cả sau khi hoàn tác các fixture.
- Backend ứng viên đạt đăng nhập JWT, làm mới phiên một lần, kiểm quảng cáo và banner, giới thiệu và đối soát, thành viên, sửa chữa, hóa đơn, xác nhận ký và chống ghi trùng. Đánh giá người ở cùng ghi đúng lượt, chặn người ngoài, chống gửi trùng, đọc đánh giá đã lưu và kiểm các ràng buộc PostgreSQL. Đánh giá theo hợp đồng vẫn đọc được.
- Admin Web ứng viên được phục vụ cùng Backend diễn tập. JavaScript trùng SHA-256 với gói QA đã nghiệm thu. API kiểm duyệt quảng cáo, duyệt giới thiệu, tạm giữ và gỡ đối soát hoa hồng, khóa, mở khóa và xóa tài khoản đủ điều kiện đã được kiểm thử trên bản sao. Cổng 5173 của môi trường chính chưa có tiến trình lắng nghe lúc kiểm tra. Khi chuyển đổi, khởi động lại Admin tại địa chỉ cũ trong cùng cửa sổ bảo trì.
- Backend chấp nhận đăng nhập mới bằng khóa JWT riêng của phiên diễn tập. Access token cũ của `PrismaSessions` bị từ chối khi chuyển sang JWT. Nếu tiến trình chính đang dùng loại phiên này, cần phê duyệt để người dùng đăng nhập lại một lần, hoặc chốt phương án giữ phiên trước khi chuyển. Không có khóa hoặc phiên thật nào được đổi trong diễn tập.

## Gói đồng bộ đang chờ phê duyệt

- Backend, Prisma Client và mã SHA-256 của gói nằm tại `backend/node_modules/.cache/trohome-main-release/review19-candidate`. Gói ghép schema của 18 migration đã diễn tập với quan hệ đánh giá theo lượt lưu trú.
- Admin Web chính và QA được dựng cùng mã nguồn tại `.expo/trohome-synchronized-candidate/admin-main` và `.expo/trohome-synchronized-candidate/admin-qa`. JavaScript ứng viên trùng SHA-256 với JavaScript đang phục vụ ở cả hai địa chỉ. Cả hai dùng `/api` cùng nguồn. Bản chính giữ cổng 5173 và chuyển yêu cầu tới Backend chính cổng 3001. Giữ cơ chế hiển thị và phân quyền theo capabilities của Backend.
- Bản Mobile dùng cùng mã nguồn. Khi chuyển chính, cấu hình địa chỉ API LAN cổng 3001 và mã bản dựng cố định, đồng thời chặn requests mang thông tin đăng nhập nếu health không báo bản chính. Đường dẫn Expo Go phát hành riêng dùng cổng Metro 8137 sau khi xác minh IP hiện tại và phiên Backend mới. Thoát dự án Expo Go cũ, mở đường dẫn mới rồi kiểm tra **Tài khoản → Thông tin ứng dụng**. Cổng 8136 dành cho QA, cổng 8081 dành cho phát triển.
- Gói migration 17–19 đã diễn tập trên bản sao độc lập. Việc chuyển môi trường chính cần phê duyệt cửa sổ bảo trì và phương án phiên đăng nhập.

## Gói đã kiểm tra ở lần trước

- Backend ứng viên được dựng ngoài workspace tại `%LOCALAPPDATA%\TroHome-nvdi-rehearsal-6173ce0b8eb7\backend-candidate-business-sync`. `dist-sha256.txt` bao phủ các tệp Backend đã dựng. Ứng viên dùng Prisma Client từ thư mục `prisma-stage` cùng gói.
- Đã xuất bundle iOS ứng viên tại `.expo/trohome-business-sync-main-ios` và kiểm tra biến API chính cho LAN. Đây là bản xuất để kiểm tra cấu hình. Việc phát hành và địa chỉ dùng hằng ngày vẫn chờ phê duyệt.
- Bản sao lưu đọc trước triển khai nằm tại `%LOCALAPPDATA%\TroHome-main-preflight-20261125-4a04fee2\trohome_db.dump`. Đã kiểm danh mục 431 mục bằng `pg_restore --list` và lưu SHA-256. Phải tạo lại bản sao lưu tại cửa sổ bảo trì để lấy những thay đổi sau thời điểm này.
- Admin Web chính trên cổng 5173 dùng API chính qua cùng địa chỉ web. Dashboard, tài khoản, tin đăng và các mục quản trị hiện hành đã được kiểm tra trong giao dịch chỉ đọc với bản đang chạy và schema 16 migration. Trên bản ứng viên, các mục bổ sung tiếp tục dựa vào tính năng do API công bố.
- Bản QA có cấu hình API cố định. Bản chính phải có `EXPO_PUBLIC_TROHOME_ENVIRONMENT=main`, `EXPO_PUBLIC_API_URL` là địa chỉ API chính mà thiết bị truy cập được, `EXPO_PUBLIC_TROHOME_BUILD` nhận mã bản dựng và `EXPO_PUBLIC_MARKETPLACE_ENABLED=true` khi Marketplace được bật. `EXPO_PUBLIC_API_URL=local` dành cho phiên phát triển. Giữ Admin Web nội bộ trên máy tính nếu chưa có địa chỉ quản trị phù hợp trên LAN.

## Điều kiện trước khi triển khai

1. Xác nhận cửa sổ bảo trì, IP hoặc tên miền chính, cấu hình Scheduled Task, bản dựng đang chạy và thư mục tệp tải lên. Chuẩn bị HTTPS nếu sử dụng qua mạng ngoài LAN. Xác nhận phạm vi quảng cáo mới và bảo đảm các tin đủ điều kiện được duyệt trước khi xuất hiện công khai.
2. Đích chính là `127.0.0.1:5432/trohome_db.public`. Tạo `pg_dump -Fc` ra thư mục sao lưu riêng với quyền truy cập giới hạn. Lưu checksum, kiểm tra bằng `pg_restore --list` và thử khôi phục trên một PostgreSQL độc lập. Sao lưu kèm Backend đang chạy, cấu hình Scheduled Task và tệp tải lên. Giữ bí mật cấu hình trong nơi lưu trữ có kiểm soát.
3. Lịch sử chính có 16 migration hoàn tất. Mười checksum khác do xuống dòng. Hai checksum còn khác sau chuẩn hóa là `20261104103000_step2_foundation` và `20261105150000_marketplace_foundation`. Giữ nguyên bản ghi lịch sử. Trên bản sao chính mới, đối chiếu cấu trúc và thử 17–19 từ gói đã xác minh. Kiểm tra Prisma nhận đúng ba migration còn chờ, kiểm tra SQL chạy tuần tự và ghi lại chênh lệch checksum lịch sử trong vận hành.

   - `20261124100000_contract_signing_records` · SHA-256 `25f46d193289be4311ec3b7abcdfd3e42a574a1e26ccbf4daba0b5f94ca108ae`
   - `20261124110000_request_replay` · SHA-256 `a17750fc6eafb1511639e553725451f47d99fb1899ca7ca20ffb9fc51cf804c2`
   - `19-tenancy-reviews.proposed.sql` · SHA-256 `d44ecfd14a201e8f9c187119201d88be26f9b6d5272ce7d02e7dfc9c0ded5a3d`

4. Kiểm tra khóa `JWT_SECRET` đạt tối thiểu 32 byte trong môi trường của chính tiến trình Backend. File cấu hình hiện tại chưa đạt kiểm tra này. Giữ khóa hợp lệ đang sử dụng nếu đã được cấp ở môi trường tiến trình. Nếu bản chính hiện dùng phiên cũ, xác minh làm mới phiên trên bản diễn tập trước khi chọn cách chuyển đổi. Việc cấp khóa hoặc thay đổi cơ chế phiên cần phê duyệt riêng.
5. Chuẩn bị `MARKETPLACE_ENABLED=true`, `CAMPAIGN_MODE=enabled`, `REFERRAL_MODE=enabled`, `ACCOUNT_DELETION_ENABLED=true`, `CONTRACT_SIGNING_ENABLED=true`, `REQUEST_REPLAY_ENABLED=true` và `TENANCY_REVIEWS_ENABLED=true` cho phạm vi đầy đủ đã kiểm thử. Kiểm tra cờ `CONTRACT_TERMS_MODE` theo nghiệp vụ phiên bản hợp đồng đã duyệt. Cấp riêng `REQUEST_REPLAY_KEYS` và `REQUEST_REPLAY_WRITE_KEY` cho bản chính, bảo quản khóa để đọc lại biên nhận. Đặt `TROHOME_BUILD_ID` theo gói đã đối chiếu. Kiểm tra việc bật quảng cáo cũng bật phần áp dụng khuyến mãi ở kỳ đầu.
6. Sau khi áp dụng, xác minh đủ 19 migration, schema và trigger, đối chiếu dữ liệu trước/sau khi đang ngừng ghi và xác nhận Backend duy nhất trên cổng 3001. Chuyển Admin static sang đúng gói đã xác minh. Kiểm tra đăng nhập và làm mới phiên, Dashboard, tài khoản, kiểm duyệt, capabilities và đường dẫn API từ iPhone trước khi mở cho sử dụng.

## Quay lui

- Nếu gói không đạt health trước khi có đánh giá mới, khôi phục Backend, cờ, Admin Web và Scheduled Task từ bản sao lưu sau khi kiểm tra bản cũ đọc được schema đã nâng cấp. Khi đã có đánh giá chỉ gắn với lượt lưu trú, phải quay lui bằng Backend dùng Prisma Client hiểu `contractId` rỗng. Bản cũ đọc trường đó dưới dạng bắt buộc có thể lỗi. Tắt `TENANCY_REVIEWS_ENABLED` để ngừng ghi theo API mới trong khi giữ dữ liệu.
- Nếu migration lỗi, dừng triển khai và giữ nhật ký. Phục hồi bản dump vào một database riêng để xác minh trước khi chọn cách khôi phục. Nếu đã có dữ liệu mới sau chuyển đổi, cần đối soát các thay đổi trước khi khôi phục dữ liệu chính.

## Mở bản chính trên Expo Go sau khi chuyển đổi

Trên Windows, dùng lệnh dưới đây khi cần khởi động lại Metro chính và cổng 8137 đang trống. Xác minh lại IPv4 Wi-Fi và health cổng 3001 trước khi tạo QR.

```powershell
Set-Location 'C:\Users\dangt\Hethongquanlytro'
$build = (Get-Content -Raw 'backend/node_modules/.cache/trohome-main-release/review19-candidate/release.json' | ConvertFrom-Json).build
$api = 'http://172.17.145.81:3001/api'
$health = (Invoke-RestMethod "$api/health" -TimeoutSec 5).data
if ($health.environment -cne 'main' -or $health.build -cne $build -or !$health.features.tenancyReviews) {
  throw 'Backend chính chưa chạy bản đồng bộ đã phê duyệt.'
}
$env:EXPO_NO_DOTENV = '1'
$env:EXPO_PUBLIC_TROHOME_ENVIRONMENT = 'main'
$env:EXPO_PUBLIC_TROHOME_BUILD = $build
$env:EXPO_PUBLIC_API_URL = $api
$env:EXPO_PUBLIC_MARKETPLACE_ENABLED = 'true'
$env:REACT_NATIVE_PACKAGER_HOSTNAME = ([uri]$api).Host
node node_modules/expo/bin/cli start --go --lan --port 8137 --clear
```

Trên iPhone, vào Expo Go → Go Home trước khi quét QR mới. Sau khi mở, **Tài khoản → Thông tin ứng dụng** phải báo **Bản chính**, API cổng 3001 và đúng mã bản dựng. Phiên QA dùng đường dẫn riêng.

## Đánh giá của người ở cùng

`Review.contractId` hiện bắt buộc và duy nhất. Khóa ngoại từ `Review(contractId, roomId, tenantId)` tới `Contract` buộc người gửi đứng tên hợp đồng. Đánh giá cũ và kiểm duyệt hiện có tiếp tục dùng bảng này.

SQL đề xuất thêm `Review.tenancyId` và khóa ngoại ghép `(tenancyId, roomId, tenantId)` tới `Tenancy`, giữ khóa ngoại hợp đồng cho dữ liệu cũ. Cho phép `contractId` rỗng khi có `tenancyId`, với ràng buộc phải có ít nhất một nguồn và khóa duy nhất theo lượt lưu trú. SQL chạy trong một giao dịch và không điền lại dữ liệu cũ. [Migration 19](6a24b3-drafts/19-tenancy-reviews.proposed.sql)

API `GET/POST /api/v1/tenancies/rooms/:id/my-review` xác minh lưu trú đang hiệu lực từ tài khoản phiên đăng nhập. Khi ghi, API khóa theo phòng và kiểm tra lại mã lượt lưu trú đã tải. Đánh giá hợp đồng cũ trùng thời gian lưu trú được trả lại để tránh tạo bản thứ hai. Hợp đồng cũ chỉ lưu ngày nên hai lượt đổi phòng cùng ngày có thể được đối chiếu thận trọng theo ngày. Nếu tồn tại nhiều lịch sử trùng, giữ nguyên đánh giá cũ và chạy kiểm tra trên bản diễn tập để xác định ca cần xử lý.

Sau phê duyệt, diễn tập ba migration trên bản sao tạo từ dump mới của bản chính. Ghi lại schema, số dòng và dấu vân tay bảng nghiệp vụ trước/sau. Kiểm tra chống trùng bằng hai kết nối, khóa ngoại chéo sai phòng/người, đánh giá hợp đồng cũ, kiểm duyệt Admin, quay lui và phiên đăng nhập trước khi đề nghị mở bản chính.
