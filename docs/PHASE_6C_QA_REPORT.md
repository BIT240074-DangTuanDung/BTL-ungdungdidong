# TroHome 6C – Bảo mật và ổn định

Ngày 26/11/2026. Ứng viên 6C được kiểm tra trên PostgreSQL QA độc lập `127.0.0.1:55437/trohome_phase6b_qa` trước khi thay V22. Phạm vi là xác thực, phân quyền và các luồng liên quan trực tiếp đến thay đổi.

## Phát hiện và xử lý

- **Cao – Khóa tài khoản chưa thu hồi phiên đã cấp.** Backend thu hồi toàn bộ phiên của tài khoản trong cùng giao dịch khóa. Khi mở lại tài khoản, token trước khi khóa vẫn bị từ chối. Cấp mới và làm mới token khóa cùng bản ghi tài khoản để tránh ghi phiên mới sau thao tác khóa.
- **Trung bình – Đăng xuất và làm mới phiên có thể đụng nhau.** Mobile và Admin Web gửi thông tin phiên đã chụp trước khi xóa cục bộ. Admin Web bỏ qua phản hồi cũ sau khi đổi phiên. Backend thu hồi phiên khi access token hết hạn nếu refresh token còn hiệu lực và thuộc đúng tài khoản.
- **Trung bình – Lỗi mạng dễ bị hiểu nhầm là hết phiên trên Admin Web.** Lỗi kết nối giữ phiên và cho thử lại. Yêu cầu ghi có kết quả chưa rõ cần tải lại trạng thái trước khi gửi tiếp.
- **Trung bình – Admin Web thiếu chính sách nội dung ở máy chủ tĩnh.** Bổ sung CSP, chặn nhúng khung và siết nguồn ảnh. Backend xác minh chủ sở hữu phòng và giới hạn số ảnh trước khi đọc nội dung tải lên.
- **Cao đối với Mobile – Bản chính còn phát địa chỉ LAN cũ.** Wi-Fi hiện là `192.168.1.133`. Backend health và Metro status trả 200 qua IP này khi gọi trực tiếp, nhưng manifest iOS vẫn trả `172.17.144.75:8137` và health trên IP cũ hết thời gian chờ. Cấu hình chạy V22 cũng dùng IP cũ cho API Mobile. Cần khởi động lại Metro với địa chỉ hiện hành trong đợt đã được phê duyệt.
- **Thấp – Các yêu cầu đã xác thực đọc phiên lặp.** Tái sử dụng kết quả truy vấn phiên để đối chiếu với phiên bản mật khẩu hiện tại. Ảnh đủ điều kiện công khai dùng một phép tra cứu có chọn trường, ảnh riêng vẫn qua luồng phân quyền.

## Kiểm thử và phân quyền

- **PASS – PostgreSQL QA.** 38 bước HTTP nghiệp vụ, kèm xác minh CORS và giới hạn request. JWT ký HS256 có kiểm tra issuer, audience, thời hạn và bản ghi thu hồi. Access token 15 phút, mật khẩu mẫu băm bcrypt cost 12, bản ghi phiên giữ hash. Đã xác minh làm mới chỉ sử dụng một lần, phiên hết hạn, đăng xuất khi access token hết hạn, khóa và mở khóa không hồi sinh phiên, xóa tài khoản thử không cho dùng lại phiên. Dữ liệu nhận diện riêng được rollback và kiểm tra đã hết sau test.
- **PASS – Phân quyền Backend.** Người thuê và chủ trọ không truy cập API Admin. Cả chủ trọ và người thuê ngoài phạm vi đều không xem hợp đồng, hóa đơn và khoản thanh toán trong bộ dữ liệu thử. Chủ trọ khác không sửa được phòng. Đình chỉ chủ trọ áp dụng quyền theo trạng thái hồ sơ và ngăn tạo khu trọ. Khóa tài khoản thu hồi phiên đăng nhập.
- **PASS – API, JWT và ảnh.** 42 kiểm thử liên quan. Phân quyền ảnh công khai và ảnh riêng, từ chối dữ liệu ảnh không hợp lệ và SVG, giới hạn 20 ảnh. Kiểm tra cấu hình xác nhận JSON mặc định tối đa 64 KiB, route ảnh 8 MiB JSON, 5 MiB sau giải mã, 25 triệu pixel. Backend dùng Helmet, CORS theo danh sách cho phép, giới hạn chung 300 yêu cầu/phút/IP, đăng nhập 20/15 phút/IP, làm mới phiên 60/15 phút/IP. QA kiểm tra HTTP 413, 429 và không phát stack trace hoặc thông tin cấu hình trong phản hồi lỗi đã kiểm tra.
- **PASS – Ứng dụng khách và build.** Nhóm Mobile và tiện ích nghiệp vụ 30/30, Admin Web 3/3. Kiểm tra lỗi mạng, phiên hết hạn, phản hồi đến muộn, đăng xuất và gửi lại. TypeScript đạt trên cả ba phần, lint Mobile và các tệp 6C của Backend/Admin Web đạt. Build Backend và Admin Web đạt. Bản Admin Web đã phục vụ HTML, JavaScript, CSP và chuyển tiếp `/api/health` tới Backend QA thật.
- **PASS – Hồi quy V21/V22.** Xác nhận hợp đồng, quyền và thời điểm lập hóa đơn, tiền thuê giảm đúng kỳ, hóa đơn kỳ thứ tư theo giá thường, bảo toàn hóa đơn lịch sử, ghi và xác nhận khoản thu, phân quyền chi phí, chống ghi nhận sửa chữa trùng và bốn bộ lọc tài chính. Bài tích hợp chạy với build 6C và rollback dữ liệu thử.
- Rà soát tĩnh các tuyến trong phạm vi 6C. Truy vấn nhận tham số dùng Prisma hoặc tham số hóa. Phần lấy tên từ catalog để xét các liên kết trước khi xóa tài khoản trích dẫn tên định danh SQL. Kiểm tra các điểm hiển thị nội dung, URL ảnh và cách trả lỗi. Kết quả áp dụng cho phạm vi đã đọc và các ca đã chạy.
- Đối chiếu chọn lọc các cảnh báo của nhà phát hành trên phiên bản trong lockfile. Express 5.3.0 dùng `qs` 6.17.1 và `body-parser` 2.4.0, trên mốc vá được công bố trong release Express. React Router 7.18.5 đạt mốc vá của cảnh báo được đối chiếu. Cấu hình `express-rate-limit` hiện không bật hai tùy chọn bỏ qua kết quả được nêu trong cảnh báo. Chưa có kết quả đối chiếu toàn bộ cây phụ thuộc. [Express 5.3.0](https://github.com/expressjs/express/releases/tag/v5.3.0), [React Router GHSA-2rq8-3rm6-2w8f](https://github.com/remix-run/react-router/security/advisories/GHSA-2rq8-3rm6-2w8f), [express-rate-limit GHSA-j3cq-92fq-qg5f](https://github.com/express-rate-limit/express-rate-limit/security/advisories/GHSA-j3cq-92fq-qg5f)

## Hiệu năng QA

Mỗi bản chạy 12 yêu cầu HTTP tuần tự mỗi tuyến sau một lượt làm nóng. V22 và 6C dùng cùng Prisma Client và cùng dữ liệu QA. Mỗi dòng ghi p50, p95 theo mili giây và số truy vấn SQL trung bình mỗi yêu cầu.

- `/auth/me` – p50 16,9 → 17,8 ms, p95 25,2 → 25,1 ms, SQL 4 → 3.
- `/v1/public/listings` – p50 12,2 → 8,9 ms, p95 28,8 → 17,7 ms, SQL 5 → 5.
- `/contracts` – p50 18,2 → 30,0 ms, p95 35,2 → 61,4 ms, SQL 11 → 9.
- `/invoices` – p50 16,5 → 13,7 ms, p95 54,8 → 20,7 ms, SQL 8 → 6.
- `/landlord/finance` – p50 16,6 → 13,8 ms, p95 30,1 → 27,1 ms, SQL 7 → 5.

Hai lần đo cho cùng số truy vấn. Độ trễ dao động. Ví dụ p95 hợp đồng giảm từ 29,7 xuống 25,1 ms ở lần đầu và tăng từ 35,2 lên 61,4 ms ở lần cuối. Kết luận chắc chắn là bốn tuyến xác thực giảm số truy vấn. Chưa đo tải đồng thời, thời gian render hoặc tốc độ tải trên iPhone.

## Khôi phục và giới hạn còn lại

- **PASS – Sao lưu V22 và phục hồi PostgreSQL độc lập.** Đọc `trohome_db` cổng 5432 ở chế độ chỉ đọc, xác minh SHA-256 và nội dung archive, khôi phục vào `trohome_phase6c_restore_5d34bfb9` trên cổng 55437. Đối chiếu đúng 22 bản ghi lịch sử, 55 bảng nghiệp vụ và trigger bảo vệ V21/V22. Dump nằm trong `%LOCALAPPDATA%\TroHome-phase6c-restore-5d34bfb9\trohome_db-v22.dump`. Bản phục hồi chứa dữ liệu thật và tách khỏi database fixture QA.
- **PASS – Kiểm tra đang vận hành.** `TroHome Backend` ở trạng thái Running, trigger khi đăng nhập Windows đang bật. Backend 3001 và Admin Web 5173 trả HTTP 200, Metro nghe ở 8137. IPv4 Wi-Fi tại thời điểm kiểm tra là `192.168.1.133`.
- **NOT VERIFIED – Thiết bị và khởi động nguội.** Chưa chạy nghiệm thu giao diện tương tác, iPhone XS, khởi động lại Windows hoặc đổi Wi-Fi thật. Với LAN đổi IP, cần kiểm tra `/api/health` qua Wi-Fi và phát QR từ Metro gắn đúng API. Chưa có kết quả nghiệm thu Expo Web.
- **Còn giới hạn.** Rate limit lưu theo tiến trình và mất bộ đếm khi khởi động lại. Đăng xuất khi hoàn toàn ngoại tuyến xóa phiên trên máy ngay, phía máy chủ chỉ thu hồi khi nhận được yêu cầu. Truy cập từ iPhone vẫn dùng HTTP trong LAN ở cấu hình hiện tại. Chưa có phép đo hiệu năng dưới tải.

## Kiểm tra bổ sung trước triển khai

- **PASS – Đối chiếu toàn bộ lockfile.** Đã đối chiếu 852 mục Mobile, 312 mục Backend và 215 mục Admin Web theo phiên bản khóa và bản dữ liệu npm tải công khai từ OSV. Phép so khớp thực hiện trên máy. Kết quả lần lượt là 7, 3 và 1 advisory riêng trong từng cây, không có mục `CRITICAL`. Không nâng cấp dependency. Báo cáo npm cho Mobile và Backend còn liệt kê các cảnh báo kế thừa theo chuỗi phụ thuộc. Công cụ chặn gửi cây Admin Web cho npm, nên kết quả Admin Web lấy từ phép đối chiếu OSV cục bộ. [Nguồn dữ liệu OSV](https://google.github.io/osv.dev/data/)
- **Mức cao – Đã xác định phạm vi ảnh hưởng.** `effect` và `deepmerge-ts` nằm dưới Prisma CLI/config. Tiến trình Backend dùng `@prisma/client` đã sinh và không chạy Prisma CLI hoặc migration lúc khởi động. `zod` 3.25.76 nằm trong phần công cụ Expo đọc schema plugin DevTools, chưa thấy đường vào từ dữ liệu do người dùng nhập trong các màn hình và API TroHome. Zod ở Backend là 4.6.7. Admin Web chỉ khớp cảnh báo `minimatch` thuộc cây công cụ phát triển. [Effect](https://github.com/advisories/GHSA-7589-6fvf-x4pw) · [DeepmergeTS](https://github.com/advisories/GHSA-ggr8-5vv4-36mx) · [Zod](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5)
- **PASS – Edge trên QA.** Đăng nhập Admin qua Backend ứng viên và PostgreSQL thật, mở danh sách kiểm duyệt quảng cáo, đăng xuất về màn đăng nhập và xác minh hai phiên được thu hồi. Tài khoản tạm được rollback và kiểm tra đã hết.
- **PASS – Lựa chọn IPv4.** Script khởi động Metro xác định địa chỉ từ adapter Wi-Fi vật lý mỗi lần chạy, loại adapter Ethernet và ảo. Phép thử với hai cấu hình mạng mô phỏng và Wi-Fi thực tại `192.168.1.133` đạt. Expo nhúng API lúc dựng bundle, nên cần khởi động lại Metro và dùng QR mới khi IPv4 thay đổi. [Biến môi trường trong Expo](https://docs.expo.dev/guides/environment-variables/)
- **PASS – Sao lưu trước triển khai.** Đối chiếu SHA-256 ZIP và 101 mục. Sao lưu Backend, Admin Web, các tệp Mobile và cấu hình. Bản dump mới phục hồi trên PostgreSQL độc lập `55437`, kiểm tra đủ 22 migration, 55 bảng và hai trigger bảo vệ V21/V22. Ứng viên qua kiểm tra quyền, hợp đồng, hóa đơn, khuyến mãi và tài chính với transaction chỉ đọc trên database chính.

## Kết quả triển khai bản chính

- **PASS – Phát hành 6C ngày 26/11/2026.** Gói `trohome-6c-final.zip` có SHA-256 `bc25ac8151f1c043ba25200945d1ba74b896892879d43be57e64b3a164543502`. Backend trên `3001` báo đúng bản 6C và health 200. Admin Web trên `127.0.0.1:5173` phục vụ đúng asset 6C và chuyển tiếp health về Backend chính. Scheduled Task `TroHome Backend` chạy lại thành công bằng cấu hình cũ với trigger khi đăng nhập Windows. JWT và toàn bộ cờ tính năng khớp bản trước.
- **PASS – Bảo toàn dữ liệu.** Dấu vân tay nội dung của 55 bảng và 22 bản ghi migration trùng trước và sau chuyển phiên bản trong khoảng bảo trì. Trigger V21/V22 còn bật. Không migration, không giao dịch thử trên dữ liệu thật. Các kiểm tra quyền, hợp đồng, hóa đơn, khuyến mãi và tài chính trên bản chính dùng giao dịch chỉ đọc.
- **PASS – Expo Go từ phía máy chủ.** Manifest iOS tải bundle từ `192.168.1.133:8137`. Bundle chứa API `http://192.168.1.133:3001/api` và build ID 6C. Địa chỉ hiện hành `exp://192.168.1.133:8137?__expo_disable_fab=1`. QR lưu ở `.expo/trohome-6c-main-expo-qr.png`.
- Bản sao lưu phát hành lưu trong `%LOCALAPPDATA%\TroHome-6c-main-b1fe20dd`. Giữ dump và cấu hình trong thư mục người dùng. Bản phục hồi thử ở PostgreSQL độc lập và tách khỏi dữ liệu fixture.
- TypeScript theo cấu hình riêng của Mobile và Backend phát hành đạt. Lệnh TypeScript chạy ở thư mục gốc vẫn kéo theo mã Backend và trỏ tới Prisma Client cũ trong workspace, thiếu `discountPeriods`, `tenancyId` và `OperatingExpense`. Build đang chạy đã được đối chiếu với Prisma Client V22 trong gói.
- **NOT VERIFIED – Thiết bị thật.** Chưa trực tiếp quét QR, đăng nhập, thử lỗi mạng hoặc xem hợp đồng và hóa đơn trên iPhone XS. Đã mô phỏng địa chỉ đổi mạng ở bộ chọn IPv4. Chưa đổi Wi-Fi thật hay khởi động lại Windows. Admin đã đăng nhập tương tác trên QA. Trên bản chính chỉ kiểm tra HTTP và phân quyền ở chế độ đọc.
