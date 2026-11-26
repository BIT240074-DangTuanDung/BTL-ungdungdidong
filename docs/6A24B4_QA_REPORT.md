# TroHome · 6A.2.4B.4

**QA đã triển khai.** NV-01 và DI-01 đã kiểm thử trên PostgreSQL QA. Expo Go và Admin Web sẵn sàng để chủ dự án nghiệm thu. AD-02 và đính kèm chứng từ được tạm hoãn.

## Phạm vi đã thực hiện

- **NV-01.** Chủ trọ ghi nhận ngày ký, thời hạn, mã tham chiếu và ghi chú. Người thuê đứng tên xem đúng bản đã gửi rồi xác nhận hoặc phản hồi thông tin sai. Ghi nhận mới kiểm tra phiên bản, khóa theo phòng và giữ lý do thay thế. Ghi lịch sử và thông báo trong cùng giao dịch. Xác nhận đã nhận điều khoản tiếp tục theo luồng hiện có. Điểm vào nằm ở chi tiết hợp đồng, phòng, người thuê và trang Phòng trọ của tôi. Chứng từ PDF/ảnh vẫn chờ hạ tầng lưu và kiểm tra riêng.
- **DI-01.** Tạo khu trọ và chương trình quảng cáo/khuyến mãi dùng biên nhận theo tài khoản, loại thao tác và mã yêu cầu. Backend cấp UUIDv7 bằng nguồn ngẫu nhiên hệ thống. Mobile lưu mã trước khi gửi và đối chiếu sau khi mở lại. Backend đối chiếu HMAC của nội dung, giữ mã trong cửa sổ gửi lại 30 ngày và khóa đồng thời bằng PostgreSQL. Yêu cầu cùng mã khác nội dung bị từ chối. Đường dẫn riêng bắt buộc có khóa giúp ứng dụng quay lui Backend mà vẫn tránh ghi ngoài cơ chế chống trùng. Backend hỗ trợ tìm biên nhận đã hết cửa sổ ghi nếu dòng biên nhận còn được lưu. Nếu không còn biên nhận, Mobile chỉ bỏ mã hết hạn sau khi người dùng xác nhận đã đối chiếu danh sách. Tác vụ dọn định kỳ chưa được bật.
- **AD-01.** Giữ NV-01 như lịch sử được bảo vệ. Chỉ dọn metadata replay của đúng tài khoản trong giao dịch sau khi kiểm đủ điều kiện xóa hiện hành. Các thao tác thanh toán giữ nguyên quy tắc hiện hành.
- **AD-02.** Bổ sung hợp đồng API xem trước/thực hiện, kiểm lại nghĩa vụ trong giao dịch, dấu kết thúc, thu hồi phiên và xử lý backup, tệp và quyền của bên còn lại. Thiết kế còn chờ chốt thời hạn lưu, quyền xem chứng từ, điều kiện tái đăng ký và lớp bảo vệ khi quay lui. [Chính sách và phân loại từng model](6A24B3_ACCOUNT_LIFECYCLE_POLICY.md#đặc-tả-triển-khai-ad-02)

## Kiểm thử

- TypeScript và ESLint cho Backend và mã nguồn Mobile. Kiểm cú pháp Prisma của schema đề xuất bằng kết nối giả, không chạy DDL.
- 64 kịch bản Mobile, client API và đăng ký chủ trọ chạy với request mô phỏng. Bốn ca chịu tác động được chạy lại sau chỉnh sửa cuối giao diện. Kiểm tra xác nhận đúng hash, chống bấm hai lần, mở lại ứng dụng sau khi mất phản hồi và luồng lưu bản cũ.
- 42 ca Backend riêng biệt đạt với dữ liệu mô phỏng. Nhóm 40 ca chạy hồi quy API trên cổng tạm. Hai ca bổ sung kiểm tra hồ sơ ký sai scope và bảo toàn lịch sử trong AD-01. Phạm vi gồm phân quyền, hợp đồng, hóa đơn, xác nhận thu tiền và khuyến mãi.
- **PASS trên PostgreSQL.** API được thử trên database con `trohome_nvdi_test`. NV-01 kiểm quyền chủ trọ, người thuê đứng tên, người ở cùng và tài khoản ngoài phạm vi. Hai yêu cầu ghi cạnh tranh giữ một kết quả. Hồ sơ legacy và hợp đồng có phiên bản đều giữ được lịch sử bất biến, phản hồi đúng nội dung và thông báo một lần. DI-01 kiểm hai kết nối ghi cùng mã, cách ly giữa tài khoản, xung đột nội dung, hết hạn, rollback và mất phản hồi HTTP sau commit. Một Backend với Prisma Client mới tra lại được biên nhận cũ. Hai ca hồi quy client/Mobile liên quan trực tiếp cũng đạt. [Bài kiểm thử tích hợp](../backend/tests/signing-replay.integration.ts)
- **NOT VERIFIED** cho iPhone XS và trình duyệt với tính năng mới. Các bộ kiểm thử mô phỏng không thay cho luồng thực tế trên thiết bị.

## Diễn tập và bảo toàn dữ liệu

- Tại thời điểm diễn tập, nguồn QA cổng 55432 đang dừng. WAL chỉ được phục hồi trên bản sao tạm trước khi xuất archive. Bản đích là `127.0.0.1:55433/trohome_nvdi_rehearsal` với cụm độc lập `7711735815445980012`. Dữ liệu thử chỉ ghi vào database con. Sau khi đối chiếu lại dữ liệu, đã dừng cụm diễn tập.
- Áp dụng [SQL NV-01](6a24b3-drafts/17-nv01.proposed.sql) dưới mã `20261124100000_contract_signing_records` và [SQL DI-01](6a24b3-drafts/18-di01.proposed.sql) dưới mã `20261124110000_request_replay`. Cả 18 migration khớp checksum nguyên bản. Có 10 trigger NV-01 bật. Hai SQL không sinh dòng nghiệp vụ. Dấu vân tay và số dòng của 48 bảng cũ giống nhau trước và sau.
- `prisma migrate status` báo đã cập nhật đủ. `prisma migrate diff` không phát sinh sai lệch mới. 11 khác biệt đã có từ trước, gồm một chỉ mục và tên 10 khóa ngoại, tiếp tục giữ nguyên.

## Triển khai QA

- Ứng viên nằm trong thư mục `%LOCALAPPDATA%\TroHome-nvdi-rehearsal-6173ce0b8eb7`. `prisma-stage` chứa schema, 18 migration và Prisma Client đã generate. `backend-candidate/dist` là bản dựng riêng. Cả bốn model mới đọc được và Backend đã biên dịch trả health 200 với hai cờ trên bản sao. `candidate-sha256.txt` lưu checksum của hồ sơ ứng viên. Schema, Prisma Client và bản dựng đang phục vụ giữ nguyên.
- Đích `127.0.0.1:55432/trohome_test.public`, cụm `7710207452490482384`. Đã kiểm bảy mục trong manifest và 16 checksum nền trước khi ghi. Bản sao lưu `%LOCALAPPDATA%\TroHome-qa-postgres-55432\nvdi-release-20261124\trohome_test-before-nvdi.dump` có 446 mục kiểm được bằng `pg_restore --list`. Hai migration đã chạy. Sau triển khai đủ 18 checksum và 10 trigger NV-01.
- **PASS** NV-01 kiểm quyền và xác nhận đúng hồ sơ. DI-01 kiểm gửi lại cùng mã, biên nhận và từ chối nội dung khác. Toàn bộ ca ghi thử được rollback. Số dòng và dấu vân tay của 48 bảng cũ khớp sau migration và sau smoke. PostgreSQL chính cổng 5432 và Backend chính cổng 3001 vẫn dùng PID và bản dựng như lúc bắt đầu.
- Backend đang chạy gói đã đối chiếu checksum và Prisma Client riêng. [Health QA](http://192.168.1.10:41936/api/health), [Admin Web QA](http://192.168.1.10:41936/qa-admin/) và bundle iOS từ Metro đều đạt kiểm tra HTTP. Expo Go dùng `exp://192.168.1.10:8136`, cùng Wi-Fi với máy Windows. Bundle iOS dùng đúng API QA và có hai tính năng mới. iPhone XS chờ người dùng nghiệm thu.
- Nghiệm thu iPhone bằng tài khoản QA. Chủ trọ gửi ghi nhận từ chi tiết phòng. Người thuê xem ngày và mã tham chiếu, thử phản hồi rồi xác nhận ở bản thay thế. Chủ trọ xem lại lịch sử. Với khu trọ hoặc chương trình, kiểm tra mất kết nối sau khi gửi, mở lại Expo Go rồi đối chiếu đúng một mục trong danh sách.
- Chưa cần quay lui. Launcher cục bộ có chế độ tắt hai cờ mới và giữ bảng cùng biên nhận đã ghi. Bản sao lưu và checksum được giữ ở thư mục triển khai QA.
