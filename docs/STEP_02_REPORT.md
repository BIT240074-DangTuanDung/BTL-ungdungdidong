# Bước 2 — Nền tảng cơ sở dữ liệu

Ngày: 04/11/2026. Người dùng đã cho phép chuyển sang bước 2 và yêu cầu không chạy kiểm thử.

## Kết quả triển khai

Đã bổ sung 17 model, nâng tổng số model ứng dụng từ 9 lên 26. Migration `20261104103000_step2_foundation` đã được áp dụng vào PostgreSQL local `trohome_db`. Giữ nguyên hai migration cũ, dữ liệu cũ và các trường đang được ứng dụng sử dụng. Không reset, xóa bảng, seed hoặc tự chuyển đổi dữ liệu demo.

Đã tạo bản sao lưu trước migration: `backend/backups/before-step2-1793785392028.dump` (không đưa vào Git). Chưa thử khôi phục bản sao lưu theo yêu cầu không kiểm thử.

Đã tạo `trohome_test` là database riêng, áp dụng đầy đủ migration, không sao chép người dùng hoặc dữ liệu từ database chính. Cấu hình riêng ở `backend/.env.test` được Git bỏ qua. Đây là chuẩn bị môi trường, không chạy test. Database thử dùng cùng tài khoản PostgreSQL local; cần tài khoản quyền tối thiểu riêng khi thiết lập CI/production.

## Các nhóm dữ liệu mới

1. **Tài khoản:** `AuthSession` lưu hash token, phiên hết hạn/thu hồi; `PasswordReset` lưu hash token dùng một lần; `HostApplication` lưu hồ sơ yêu cầu cấp quyền và quyết định duyệt. User có email tùy chọn, thời điểm xác minh và avatarUrl.
2. **Người thuê:** `LandlordTenant` liên kết hồ sơ với từng chủ trọ, có ghi chú riêng và thời điểm lưu trữ. Không tự gán quyền cho tài khoản hay nhập liên kết từ nguồn chưa xác nhận.
3. **Ảnh:** `MediaAsset` lưu chủ sở hữu, phòng tùy chọn, khóa lưu trữ, MIME, kích thước/pixel và trạng thái xóa mềm. Luồng ảnh đang chạy vẫn dùng Room.images và file backend; chưa đổi sang bảng này hoặc tự suy đoán metadata file cũ.
4. **Lịch hẹn:** `Viewing` có người đặt, phòng, giờ hẹn, trạng thái, ghi chú, thời điểm hủy/hoàn thành. Lưu timestamptz để hiển thị theo giờ Việt Nam tại ứng dụng.
5. **Đánh giá/báo cáo:** `Review` gắn đúng bộ hợp đồng/phòng/người thuê; `ViolationReport` lưu người báo cáo, phòng bị báo cáo và quyết định xử lý. Bước này chỉ hỗ trợ báo cáo phòng, không tự bổ sung nghiệp vụ tố cáo tài khoản độc lập.
6. **Tiện ích:** `Amenity` và `RoomAmenity` chuẩn hóa danh mục. Room.amenities chuỗi cũ vẫn giữ để tránh hỏng frontend; chỉ chuyển nguồn sau khi module tiện ích được nối.
7. **Thông báo:** `Notification` có khóa sự kiện chống tạo trùng, nội dung, đường dẫn và trạng thái đọc; `PushDevice` lưu token thiết bị theo tài khoản. Chưa gửi push hoặc chọn nhà cung cấp.
8. **Quản trị:** `AuditLog` lưu người thao tác, hành động, đối tượng và chi tiết có cấu trúc. Room có moderationStatus/moderationNote tùy chọn; null nghĩa là dữ liệu từ luồng cũ, không tự coi tin cũ đã qua duyệt hay tự ẩn tin đang hoạt động.
9. **Hợp đồng:** `ContractAmendment` lưu lịch sử gia hạn và người thực hiện. Không sửa ngược giá hợp đồng hoặc hóa đơn cũ.
10. **Dịch vụ/thanh toán:** `ServiceCharge` cấu hình khoản dịch vụ; `InvoiceCharge` chốt tên, đơn vị, số lượng và đơn giá tại hóa đơn; `Payment` chuẩn bị ghi nhận tiền theo hóa đơn, khóa idempotency chống gửi lặp và người ghi nhận. Invoice thêm dueDate tùy chọn.

## Ràng buộc đã đưa vào migration

- Giữ các unique/CHECK/FK hiện có: một hợp đồng active trên phòng/người thuê, hóa đơn không trùng phòng/kỳ, chỉ số không giảm, snapshot tiền, FK lịch sử.
- Email chuẩn hóa chữ thường; emailVerifiedAt chỉ có khi email tồn tại.
- Token phiên/reset chỉ lưu hash 64 ký tự hex; thời gian hết hạn phải sau thời gian tạo. Quy trình dùng một lần phải update có điều kiện trong transaction ở bước authentication, không chỉ dựa vào cột usedAt.
- Tối đa một đơn cấp host đang chờ cho mỗi tài khoản; không tự duyệt đơn của mình; trạng thái duyệt phải đi cùng người/thời điểm duyệt.
- Ảnh có kích thước dương, MIME giới hạn, khóa lưu trữ không chứa đường dẫn đi lên `..`.
- Một lịch hẹn đang mở cho mỗi người/phòng; lịch phải sau lúc tạo; trạng thái hủy/hoàn thành đi cùng thời điểm tương ứng. Chưa áp đặt một phòng chỉ có một lịch cho mọi người vì chưa chốt chính sách slot/group viewing.
- Đánh giá 1–5 sao, tối đa một đánh giá/hợp đồng; FK ghép chống gắn hợp đồng vào sai phòng/người thuê. Điều kiện đã ở/được đánh giá và người gọi API phải được kiểm tra ở module đánh giá.
- Một báo cáo đang mở cho mỗi người/phòng, quyết định xử lý có người và thời điểm.
- Thông báo không trùng sự kiện trên cùng người dùng; token push duy nhất; nền tảng thiết bị có tập giá trị giới hạn.
- Giá dịch vụ không âm, số lượng hóa đơn dương; FK ghép bảo đảm dòng phí tham chiếu hóa đơn và dịch vụ cùng phòng.
- Thanh toán phải có số tiền dương và khóa idempotency; confirmed phải có confirmedAt. Trigger chặn sửa/xóa giao dịch đã confirmed bằng DML thông thường.
- AuditLog và ContractAmendment chỉ cho ghi bổ sung, trigger chặn UPDATE/DELETE thông thường. Quyền DBA vẫn có thể thay đổi schema; đây không phải cam kết bất biến trước người quản trị database.

## Tương thích và ranh giới nghiệp vụ

**Các bảng mới chưa đồng nghĩa API/giao diện mới đã hoạt động.** Không sửa logic phiên RAM, gửi email, đăng ký host, tính tiền, thanh toán hoặc hiển thị tiện ích trong bước này.

- Nguồn thu hiện tại vẫn là Invoice.status/paidAt. Không tạo Payment từ cờ isDepositPaid hoặc suy đoán người xác nhận hóa đơn cũ.
- InvoiceCharge chưa được cộng thêm vào phép tính hiện tại. Bước điện nước/hóa đơn phải chốt cách chuyển `other` sang các dòng phí, tránh tính hai lần.
- Giữ unique hợp đồng active hiện có. Không bật đặt trước nhiều hợp đồng tương lai hoặc thay đổi quy ước ngày kết thúc; kiểm soát khoảng thời gian khi gia hạn sẽ được nối ở bước 10.
- HostApplication là cấu trúc chuẩn bị, chưa cho tự nâng quyền. Việc mở đăng ký chờ duyệt hay mời/cấp tài khoản cần quyết định tại bước authentication.
- Payment chỉ chuẩn bị ghi nhận thủ công cash/bank_transfer; chưa có cổng thanh toán, hoàn tiền, tự xác nhận ảnh/QR hay tự chuyển hóa đơn sang paid. Các quy trình đó phải có phân quyền và transaction ở bước 14.
- Mọi API sau này phải kiểm tra quyền theo ownerId/tenantId; FK không thay thế phân quyền. Token, mật khẩu, giấy tờ, ảnh riêng và dữ liệu cá nhân không được đưa nguyên vào AuditLog.details.

## File đã tạo hoặc cập nhật

- `backend/prisma/schema.prisma`: 17 model, enum, quan hệ và chỉ mục bổ sung.
- `backend/prisma/migrations/20261104103000_step2_foundation/migration.sql`: DDL bổ sung + CHECK/partial index/trigger trong BEGIN/COMMIT.
- `backend/prisma/step2-constraints.sql`: bản tham chiếu cho phần SQL bổ sung, đã nằm trong migration; không chạy riêng.
- `backend/prisma/database-step2.cjs`: sao lưu/deploy local và chuẩn bị DB test; không reset/drop/seed, không in credentials.
- `backend/package.json`: `db:step2:deploy`, `db:test:prepare`.
- `backend/.env.example`: ghi chú PostgreSQL tools và cấu hình test riêng.
- `backend/tests/room-images.integration.ts`: chuyển đích sang `.env.test` và chỉ chấp nhận `trohome_test`; không chạy test này trong bước 2.
- `backend/DATABASE_DESIGN.md`, `backend/MIGRATION_PLAN.md`: cập nhật trạng thái và dẫn đến báo cáo này.

## Vận hành và khôi phục

Tại thư mục backend:

- `npm run db:step2:deploy`: chỉ hỗ trợ localhost/127.0.0.1, trohome_db/public, ngoài production; sao lưu trước rồi migrate deploy.
- `npm run db:test:prepare`: tạo riêng trohome_test, chỉ tái sử dụng DB có marker của TroHome; không ghi đè .env.test khác cấu hình; áp dụng migration, không chạy test.
- Prisma Client đã sinh lại bằng Prisma 6.19.3 cài sẵn. Khởi động lại backend đang chạy để nạp client mới.
- Không dùng `db push`, `migrate reset` hoặc sửa migration cũ để quay lui. Vì migration chỉ bổ sung, có thể quay về code trước và để nguyên cấu trúc mới. Nếu migration thất bại, xử lý trạng thái migration có kiểm soát; không tự đánh dấu applied hoặc xóa bảng.
- Nếu thực sự cần khôi phục dữ liệu: dừng ghi, khôi phục dump vào một database mới để kiểm tra rồi mới chuyển kết nối. Không tự restore đè trohome_db. Chưa thực hiện hoặc kiểm chứng quy trình restore trong lượt này.

## Trạng thái xác minh

- Deploy SQL vào trohome_db: thành công theo kết quả lệnh.
- Tạo/migrate trohome_test: thành công theo kết quả lệnh.
- Sinh Prisma Client: thành công.
- Không chạy unit test, API test, integration test, concurrency test, rollback test, seed hoặc kiểm thử khôi phục theo yêu cầu người dùng.
- Kiểm tra tĩnh lint/typecheck frontend và backend: đạt. Đây không phải bộ kiểm thử chức năng.
- Trạng thái chất lượng: **UNVERIFIED** về hành vi end-to-end và ràng buộc dưới tải đồng thời, không đánh dấu COMPLETE từ việc migration chạy được.

Bước tiếp theo: bước 3 — Authentication (phiên bền vững, khôi phục mật khẩu và quy trình cấp chủ trọ). Chờ yêu cầu chuyển bước của người dùng.
