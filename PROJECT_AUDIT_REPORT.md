# Báo cáo đánh giá dự án TroHome

> **Cập nhật 13/11/2026:** Nội dung chi tiết bên dưới là ảnh chụp kiểm tra ngày 11/11/2026 và một số kết luận trong đó đã cũ. Các vấn đề về người thuê xem phòng đang thuê, chủ trọ tự đăng ký không cần duyệt, giới hạn số phòng, kiểm thử hoàn tác fixture và gửi yêu cầu thuê công khai đã được xử lý trong mã hiện tại. Trang quản trị hiện quản lý tài khoản/chủ trọ và kiểm duyệt tin đăng; không duyệt hồ sơ đăng ký chủ trọ. Hãy xem [README.md](README.md), [DEMO.md](DEMO.md) và [BACKEND_CONNECTION.md](BACKEND_CONNECTION.md) để theo luồng hiện tại. Kết quả xác minh mới nhất cần được đọc cùng phần cập nhật trong lịch sử làm việc; không dùng nguyên trạng bảng trạng thái phía dưới để đánh giá bản hiện tại.

### Xác minh hiện tại

- Expo lint, frontend typecheck, backend lint/typecheck và trang quản trị lint/build: đạt.
- Backend API/unit suite: **84/84 đạt**.
- Luồng mã mời trên `trohome_test`: đạt; fixture rollback thành công. Migration hiện tại đã được áp dụng lên DB thử nghiệm riêng bằng script chỉ cho phép `trohome_test`.
- Kiểm thử ảnh PostgreSQL: đạt sau khi sửa ràng buộc regex `MediaAsset_values` và áp dụng migration mới lên `trohome_test`; upload, phân quyền, đọc ảnh riêng tư, tải đồng thời và gỡ ảnh đều đạt, fixture được dọn sạch.
- Xác nhận tiền mặt: API chuyển báo cáo sang `confirmed`, đặt hóa đơn `paid` cùng `paidAt`; báo cáo doanh thu theo tháng dùng `paidAt`. Màn đối chiếu có lối vào trực tiếp từ mục Cá nhân cho chủ trọ.
- Chưa xác nhận thao tác trực tiếp trên Expo Go/điện thoại trong lượt cập nhật này.

Ngày kiểm tra: 11/11/2026  
Phạm vi: mã nguồn workspace, API, schema/migration PostgreSQL, kiểm thử tự động có sẵn và build/lint/typecheck.  
Nguyên tắc: chỉ đọc và chạy kiểm tra; không sửa mã nghiệp vụ, schema hoặc dữ liệu. Tệp báo cáo này là thay đổi duy nhất của lượt kiểm tra.

## A. Tổng quan dự án

### Công nghệ và cấu trúc

- Ứng dụng di động: React Native 0.88, Expo SDK 58, Expo Router, TypeScript; giao diện web dùng cùng ứng dụng Expo.
- Backend: Node.js, Express 5, TypeScript, Prisma 6.
- Cơ sở dữ liệu: PostgreSQL. Đã kết nối được `trohome_db/public`; `prisma migrate status` xác nhận 8 migration đã áp dụng và schema hiện tại.
- Website quản trị riêng: React 19, Vite 8, React Router.
- Cấu trúc tách màn hình `src/app`, component `components`, state/API ở `context` và `lib`, backend ở `backend/src`, website quản trị ở `admin-web`.
- PostgreSQL thực tế có 35 bảng, gồm User, Property, Room, Tenant, TenantInvitation, Tenancy, Contract, Invoice, Payment, RepairRequest, Notification, AuditLog, RoomListing, LandlordProfile và các bảng liên quan. Danh sách bảng được truy vấn chỉ đọc từ catalog PostgreSQL.
- Có dữ liệu demo/seed và chế độ demo cục bộ; `.env.local` đang cấu hình API local cùng marketplace. Khi cấu hình backend, luồng ứng dụng gọi API; ảnh phòng minh họa trong giao diện không phải ảnh dữ liệu thật.

### Những điều đã kiểm chứng

- `npm run test` trong `backend`: **64/64 đạt**; phần lớn dùng Prisma giả lập và Supertest, không phải kiểm thử PostgreSQL thật.
- `node --test tests/*.test.cjs`: **12/12 đạt**.
- `npx expo lint`: đạt.
- `npx tsc --noEmit`: đạt.
- `npm run lint` và `npm run typecheck` trong backend: đạt.
- `npm run build` trong `admin-web`: đạt.
- `npm run prisma:status`: PostgreSQL truy cập được, 8 migration đang áp dụng đầy đủ.
- Kiểm thử tích hợp `npx tsx tests/room-images.integration.ts` trên `trohome_test`: **không đạt**; script chỉ in thông báo chung và che nguyên nhân. Riêng truy vấn đọc xác nhận DB thử nghiệm có thể kết nối và các bảng cơ bản tồn tại.
- Không chạy kiểm thử tích hợp thuê nhà vì tệp `backend/tests/tenancies.integration.ts` tạo tài khoản/phòng/mã mời nhưng không có bước dọn fixture. Không chạy thử trên dữ liệu thật.
- Chưa mở ứng dụng trên thiết bị Android/iOS hoặc simulator trong lượt này; không xác nhận thao tác UI thực tế, push notification, email delivery, firewall/Wi-Fi hoặc vận hành lâu dài.

### Vấn đề lớn nhất

1. **P0 – Luồng người thuê được duyệt bằng mã mời không tương thích với luồng hợp đồng:** duyệt mã mời tạo `Tenancy` và chuyển phòng sang `occupied`; tạo hợp đồng hiện chỉ nhận phòng `vacant` hoặc `reserved`. Vì vậy, sau khi xác nhận mã, chủ trọ không thể tiếp tục tạo hợp đồng theo luồng hiện có. Hóa đơn và sửa chữa lại phụ thuộc hợp đồng active.
2. **P0 – Trang chủ người thuê chưa hiển thị phòng từ Tenancy:** ứng dụng chỉ tải `rooms/contracts/...`; không tải `/v1/tenancies/me` vào state chung. Trang chủ marketplace luôn là màn tìm tin. Màn phòng đang thuê chỉ nằm ở trang nhập mã mời. Điều này không đáp ứng yêu cầu người thuê đăng nhập và thấy phòng đã thuê.
3. **P0 – Đăng ký chủ trọ tự cấp trạng thái APPROVED:** endpoint đăng ký công khai cho phép `role: host` và đồng thời tạo hồ sơ landlord đã duyệt. Điều này bỏ qua quy trình xét duyệt chủ trọ và khiến một người tự đăng ký có quyền thao tác quản lý ngay.
4. **P1 – Kiểm thử invitation/tenancy chưa chạy tự động trong suite mặc định:** có tệp integration test nhưng không nằm trong `npm run test`; tệp này không tự dọn dữ liệu tạo ra.
5. **P1 – Kiểm thử tích hợp ảnh không cho biết lỗi gốc:** catch của test thay lỗi thực bằng một dòng chung, khó chẩn đoán CI hoặc môi trường khác.

## B. Bảng kiểm tra chức năng

Trạng thái “đã kiểm thử” dưới đây chỉ áp dụng đúng phạm vi ghi trong bằng chứng. Kiểm thử giả lập không được hiểu là đã xác nhận trên PostgreSQL hoặc thiết bị thật.

| STT | Chức năng | Trạng thái | Bằng chứng | Vấn đề | Ưu tiên |
|---:|---|---|---|---|---|
| 1 | Đăng ký/đăng nhập, hash mật khẩu, giới hạn thử, refresh/logout | HOÀN THÀNH VÀ ĐÃ KIỂM THỬ | `backend/src/routes/auth.ts`; các test auth trong `backend/tests/api.test.ts`, `backend/tests/jwt.test.ts`; 64 test backend đạt | Đăng ký host tự được duyệt; đăng ký tenant với invitation chưa có test trong suite mặc định | P0 |
| 2 | Xác minh email và đặt lại mật khẩu | ĐÃ CODE NHƯNG CHƯA KIỂM THỬ | `backend/src/routes/auth.ts`, `backend/src/services/email.ts`, các route verify/reset trong `src/app/auth` | Chưa xác nhận email provider thực tế; link/deep-link chưa thử trên điện thoại | P1 |
| 3 | Phân quyền admin/host/tenant và cách ly tài nguyên | HOÀN THÀNH MỘT PHẦN | Middleware `backend/src/middlewares/auth.ts`; `privateScope`, `ownedRoom` tại `backend/src/services/access.ts`; test owner/invoice/admin trong `backend/tests/api.test.ts` đạt | Bao phủ chính bằng test giả lập; cần kiểm thử chéo tenant/host trên DB tích hợp. Đăng ký host bypass xét duyệt | P0 |
| 4 | Chủ trọ tạo và sửa nhiều khu trọ | ĐÃ CODE NHƯNG CHƯA KIỂM THỬ | API property trong `backend/src/routes/resources.ts`; UI `src/app/properties.tsx`; có test API tạo/sửa property giả lập | Chưa kiểm tra thao tác end-to-end trên PostgreSQL/thiết bị | P2 |
| 5 | Quản lý phòng, trạng thái, sức chứa | HOÀN THÀNH MỘT PHẦN | API `/rooms`, validator và logic tại `backend/src/routes/resources.ts`; `backend/tests/api.test.ts` có test create/patch/status/capacity | Trạng thái occupancy có cả hợp đồng và Tenancy nhưng không đồng nhất hoàn toàn; approval invitation và contract có thể va chạm | P0 |
| 6 | Đăng ảnh phòng | CÓ LỖI | API `backend/src/routes/room-images.ts`; integration test trên test DB thất bại nhưng che nguyên nhân | Cần làm lộ lỗi gốc và chạy lại integration test; chưa xác minh upload thật | P1 |
| 7 | Tạo mã mời, hạn dùng, nhận mã một lần, chủ trọ duyệt, kết thúc lưu trú | ĐÃ CODE NHƯNG CHƯA KIỂM THỬ | `backend/src/routes/tenancies.ts`, `backend/src/services/claim-invitation.ts`, schema `TenantInvitation`/`Tenancy`; có `backend/tests/tenancies.integration.ts` | Integration chưa chạy; registration->approval->contract bị chặn bởi trạng thái phòng; danh sách cư trú chưa được nhập vào state chính | P0 |
| 8 | Người thuê sau đăng nhập xem phòng đã thuê | CÓ LỖI | `lib/backend.ts` tải hợp đồng/phòng nhưng không tải tenancy; `src/app/(tabs)/index.tsx` luôn chọn Explore khi marketplace bật; `src/app/auth/invitation.tsx` mới tải Tenancy riêng | Không hiện tự động trang/phòng thuê ở trang chủ; thuê bằng invitation chưa tạo contract nên không qua fallback lấy phòng theo contract | P0 |
| 9 | Hợp đồng, lịch sử, kết thúc, gia hạn | HOÀN THÀNH MỘT PHẦN | `backend/src/services/rental.ts`, route trong `backend/src/routes/resources.ts`; test tạo/kết thúc/gia hạn giả lập đạt | Marketplace bật thì POST hợp đồng/rental request trả 405; route UI “xin hợp đồng” không vận hành trong chế độ này. Invitation làm phòng occupied trước khi tạo hợp đồng | P0 |
| 10 | Ghi chỉ số điện/nước và lập hóa đơn | HOÀN THÀNH MỘT PHẦN | Invoice có snapshot chỉ số cũ/mới, đơn giá; `backend/src/validators/index.ts` không cho chỉ số giảm; tính tiền tại `backend/src/services/rental.ts`; test business/API đạt | Chưa có bảng/lịch sử lần đọc đồng hồ độc lập; ghi chỉ số được gắn với hóa đơn; chưa thấy luồng khóa chỉnh sửa hóa đơn đã chốt đầy đủ | P1 |
| 11 | Hóa đơn, tránh trùng kỳ, phạm vi dữ liệu | HOÀN THÀNH VÀ ĐÃ KIỂM THỬ | Unique `(roomId, period)`, quan hệ composite tới contract/tenant; API invoice; tests duplicate, ownership, amount và closed payment | Trên marketplace, hóa đơn cần hợp đồng; tenancy invitation hiện không tạo hợp đồng | P1 |
| 12 | Thanh toán tiền mặt/chuyển khoản, lịch sử | HOÀN THÀNH MỘT PHẦN | `Payment`, idempotency key; chỉ host xác nhận qua `/invoices/:id/pay`; test host confirmation đạt | Chỉ thanh toán đủ hóa đơn một lần; không có thanh toán một phần hoặc xác thực giao dịch ngân hàng; không phải thanh toán trực tuyến | P1 |
| 13 | Yêu cầu sửa chữa | HOÀN THÀNH MỘT PHẦN | API repair ràng buộc người thuê phải có contract active; test permission/flow đạt; UI có form | Tenant mới được duyệt qua invitation nhưng chưa có contract sẽ không tạo được repair request | P1 |
| 14 | Thông báo trong ứng dụng | HOÀN THÀNH MỘT PHẦN | Bảng `Notification`, helper `backend/src/services/notifications.ts`, màn `src/app/notifications.tsx`; một số sự kiện tạo thông báo | Chưa có push registration/delivery; không thấy job nhắc hạn hóa đơn; một số thao tác có thể chỉ tạo thông báo cho sự kiện cụ thể | P2 |
| 15 | Admin quản lý user, chủ trọ, báo cáo, review, tin đăng | HOÀN THÀNH MỘT PHẦN | `backend/src/routes/admin.ts`, admin APIs trong `marketplace.ts`, giao diện `admin-web/src/App.tsx`; build web đạt | Chưa chạy end-to-end với role admin trên trình duyệt; public landlord registration bypass quy trình duyệt | P1 |
| 16 | Marketplace/tìm kiếm/tin chủ trọ | ĐÃ CODE NHƯNG CHƯA KIỂM THỬ | `components/MarketplaceExplore.tsx`, API `backend/src/routes/marketplace.ts` và `public.ts` | Chưa xác minh trên web/mobile thực; nội dung tìm kiếm là khu public, không phải bảng phòng thuê riêng của tenant | P2 |
| 17 | Kết nối API và PostgreSQL | HOÀN THÀNH VÀ ĐÃ KIỂM THỬ | DB kết nối; migration status up-to-date; test client API và backend | Cấu hình local vẫn phụ thuộc PostgreSQL chạy, HOST/cổng/firewall; chưa xác nhận thiết bị qua Wi-Fi | P1 |
| 18 | Lint, TypeScript, build quản trị | HOÀN THÀNH VÀ ĐÃ KIỂM THỬ | Các lệnh lint/typecheck/build đã chạy thành công trong lượt này | Build native và kiểm tra Expo trên thiết bị chưa chạy | P2 |

## C. Chức năng còn thiếu hoặc chưa hoàn thiện

1. **Định nghĩa một luồng duy nhất cho mời vào ở và hợp đồng.** Chọn rõ một trong hai mô hình: mời/duyệt tạo quan hệ cư trú và hợp đồng; hoặc mã mời chỉ xác nhận danh tính/đồng ý, sau đó chủ trọ tạo hợp đồng trong một workflow chuyển phòng nhất quán. Điều kiện hoàn thành: không tạo hai Tenancy cho cùng lần thuê, không làm phòng kẹt `occupied` trước khi có hợp đồng, công nợ/sửa chữa có cùng điều kiện quyền.
2. **Đưa tenancy đang hoạt động vào trải nghiệm tenant.** Thêm tải dữ liệu server-side vào state sau login/refresh, hiển thị phòng hiện tại trên trang phù hợp, có loading/error/empty state, và chỉ trả đúng tenancy thuộc user. Điều kiện hoàn thành: đăng nhập lại thiết bị khác vẫn thấy đúng phòng; kết thúc cư trú thì trạng thái cập nhật.
3. **Sửa luồng duyệt chủ trọ.** Đăng ký host phải ở trạng thái pending hoặc chuyển qua đơn xin quyền; không phát role/APPROVED trực tiếp từ API công khai. Điều kiện hoàn thành: tài khoản mới chưa duyệt không thể tạo property/room/listing và admin có thể duyệt mới cấp quyền.
4. **Kiểm thử integration an toàn và lặp lại được.** Dọn fixture trong `tenancies.integration.ts`, cho phép chạy với DB thử nghiệm cố định; integration cần bao gồm đăng ký bằng mã, mã hết hạn/sai/đã dùng, chọn sai property, concurrent redemption, duyệt, tạo contract, invoice/repair, cross-owner và kết thúc cư trú.
5. **Chẩn đoán integration ảnh.** Giữ nội dung lỗi gốc trong output test nhưng không in secrets; chạy test tới khi pass, xác nhận ảnh được lưu và xóa cùng fixture.
6. **Bổ sung nghiệp vụ meter/payment nếu yêu cầu đồ án cần.** Có thể cần MeterReading theo kỳ/đồng hồ, quản lý đơn giá lịch sử, điều chỉnh có audit; payment amount/status để hỗ trợ trả một phần và công nợ.
7. **Push notification và nhắc hạn.** Hiện có bảng PushDevice nhưng chưa thấy flow đăng ký token/đẩy notification; thêm job nhắc hạn chỉ khi yêu cầu sản phẩm cần push.
8. **Trạng thái phòng.** Làm rõ dùng Tenancy hay Contract là nguồn sự thật; xác nhận `occupied`, số cư dân và `vacant` luôn cùng cập nhật trong transaction khi thêm/chuyển/trả phòng.

## D. Danh sách lỗi và rủi ro

### P0 – Duyệt chủ trọ công khai tự động

- Vị trí: `backend/src/routes/auth.ts`, handler đăng ký gần dòng 43 và tạo landlord profile `APPROVED` gần dòng 64.
- Nguyên nhân: API public nhận role host rồi tự tạo hồ sơ đã duyệt.
- Ảnh hưởng: bỏ qua xét duyệt, người bất kỳ có thể thành chủ trọ và đăng dữ liệu/nhà trọ.
- Khắc phục: không nhận role host tự cấp từ client; dùng đơn host application và admin approval. Thêm test ẩn danh không tự nhận quyền.
- Kiểm thử sau sửa: đăng ký host thường, xác nhận role/profile pending; thử POST property/room/listing trước duyệt bị 403; sau admin duyệt thì thành công.

### P0 – Invitation approval không nối được với contract

- Vị trí: `backend/src/routes/tenancies.ts` khoảng dòng 96–97 tạo Tenancy và đặt phòng `occupied`; `backend/src/services/rental.ts` hàm `createContract` chỉ nhận `vacant`/`reserved` và tạo thêm Tenancy.
- Nguyên nhân: hai workflow ghi cùng trạng thái cư trú theo hai hướng không tương thích.
- Ảnh hưởng: chủ trọ duyệt mã mời xong không thể lập hợp đồng bằng API hiện tại; invoice/repair dựa vào contract active nên người thuê không dùng được toàn bộ chức năng.
- Khắc phục: hợp nhất transaction/định nghĩa trạng thái, tránh duplicate Tenancy, xử lý contract và room count atomically.
- Kiểm thử sau sửa: invitation -> tenant claim -> host approval -> contract -> invoice -> repair -> move-out, cả success và race/duplicate.

### P0 – Tenant không thấy phòng thuê sau đăng nhập

- Vị trí: `lib/backend.ts` hàm `loadRemote`; `backend/src/services/access.ts` `roomScope`; `src/app/(tabs)/index.tsx`; phần `src/app/auth/invitation.tsx` hiện tải tenancy riêng.
- Nguyên nhân: dữ liệu Tenancy không được tải vào RentalContext; tenant room list chỉ theo public room scope (phòng vacant/listed); trang index luôn render MarketplaceExplore khi marketplace bật. Room detail private fallback chỉ xét contract.
- Ảnh hưởng: phòng occupied sau invitation không hiển thị trong danh sách/phòng chủ động; trang chủ vẫn là tìm phòng dù tenant đã thuê.
- Khắc phục: route “my active tenancy” trong data loader và màn hình tenant; API room detail/room list cần scope chỉ cho tenancy của người dùng; tránh tải phòng của tenant khác.
- Kiểm thử sau sửa: tenant A thấy phòng A, không thấy phòng B; đóng/mở app và đăng nhập lại vẫn đúng.

### P1 – Integration ảnh thất bại mà không có nguyên nhân

- Vị trí: `backend/tests/room-images.integration.ts` catch cuối test.
- Nguyên nhân: test thay exception gốc bằng chuỗi chung.
- Ảnh hưởng: không xác định được upload/storage/DB assertion nào hỏng; chưa thể đánh dấu tính năng ảnh pass.
- Khắc phục: báo mã lỗi và stack đã lọc secrets, sau đó sửa nguyên nhân.
- Kiểm thử sau sửa: chạy test trên `trohome_test`, xác nhận row counts và file trở về ban đầu.

### P1 – Invitation integration không thuộc suite mặc định và để lại dữ liệu

- Vị trí: `backend/tests/tenancies.integration.ts`; script hiện không có cleanup.
- Ảnh hưởng: kiểm thử lifecycle quan trọng chưa được thực thi và lần chạy có thể làm bẩn DB test.
- Khắc phục: fixture transaction/cleanup trong `finally`; ghi lại row counts trước/sau.

### P2 – Hạn chế vận hành và độ phủ UI

- Marketplace hiện chặn thay đổi contract/rental request bằng 405; UI tương ứng có thể hiện nhưng không thao tác được trong cấu hình marketplace.
- Điện nước chỉ lưu snapshot cũ/mới trong invoice, chưa có reading history riêng.
- Payment hiện được host xác nhận đủ tổng invoice; không có partial payment/payment gateway.
- Notification hiện là in-app; chưa xác nhận push hoặc job nhắc hóa đơn.
- Integration test ảnh thất bại; không có kiểm thử simulator/thiết bị trong lượt audit.
- Root `package.json` khai báo dependency tên `undefined` trỏ `backend/backups/browser-tools`; thư mục được khai báo có package `playwright-core`, nhưng không tìm thấy mã ứng dụng dùng package này và package không có trong `node_modules/undefined` hiện tại. Cần rà lại dependency/lockfile trước cài đặt sạch (P2).

## E. Đánh giá mức độ hoàn thiện (ước tính)

Đây là tỷ lệ bao phủ theo nghiệp vụ có code, API/UI và một phần test; không phải tỷ lệ kiểm thử thực tế hay điểm chất lượng. Các P0 về host approval và tenant lifecycle làm giảm mạnh các nhóm liên quan.

| Nhóm | Ước tính | Lý do |
|---|---:|---|
| Frontend | 70% | Nhiều màn CRUD và marketplace đã có; thiếu tenant home theo tenancy, một số route marketplace không hỗ trợ ghi |
| Backend | 78% | API rộng, validation/transaction/auth middleware có; host registration và hai workflow tenancy/contract chưa khớp |
| Database | 85% | 35 bảng, FK/unique/check/index và migration đang đồng bộ; còn thiếu reading history chuyên biệt, trạng thái mời/contract cần thống nhất |
| Authentication/Authorization | 76% | Hash/refresh/role scope có test; đăng ký host tự duyệt là lỗ hổng nghiệp vụ nghiêm trọng |
| Quản lý chủ trọ | 70% | Khu/phòng/listing/tenant/admin có; quy trình cấp quyền host sai và contract workflow marketplace bị chặn |
| Quản lý người thuê | 55% | Account/tenancy/invitation có; tenant home và chuyển từ invitation sang contract chưa liên kết |
| Quản lý phòng | 78% | CRUD, ảnh, status, occupancy có; integration ảnh chưa pass, trạng thái tenancy/contract có nguy cơ lệch |
| Hợp đồng | 68% | Tạo/kết thúc/gia hạn và lịch sử đã code, một số mock tests pass; marketplace disable POST và invite approval xung đột |
| Điện nước/hóa đơn | 70% | Tính toán, validation, snapshot, unique kỳ có; thiếu reading log độc lập và giao diện chỉnh sửa sau chốt cần xác nhận |
| Thanh toán | 55% | Xác nhận tiền mặt/chuyển khoản, idempotency và lịch sử có; không trả một phần/online |
| Thông báo | 55% | Notification lưu DB và màn hình đọc; chưa push, chưa đủ nhắc hạn tự động |
| Kiểm thử | 65% | 76 unit/mock tests pass, lint/typecheck/build pass; PostgreSQL integration chủ yếu chưa chạy, image integration fail, chưa test thiết bị |

## F. Kế hoạch hoàn thiện

### P0 – Trước demo nghiệp vụ chính

1. Chốt và hợp nhất invitation–Tenancy–Contract–room status trong một thiết kế nhất quán. Tệp chính: `backend/src/routes/tenancies.ts`, `backend/src/services/rental.ts`, schema liên quan. Điều kiện: không thể duyệt invitation làm contract bị bất khả thi; transaction không tạo duplicate Tenancy; capacity được giữ đúng trong concurrency.
2. Nạp active tenancy cho tenant và hiện phòng thuê sau login. Tệp chính: `backend/src/routes/tenancies.ts`, `lib/backend.ts`, `context/RentalContext.tsx`, `src/app/(tabs)/index.tsx`, UI tenant room. Điều kiện: đăng nhập mới/sync hiển thị đúng phòng; quyền server lọc dữ liệu từng user.
3. Đóng lỗ hổng tự duyệt host. Tệp chính: `backend/src/routes/auth.ts`, flow host application và trang admin. Điều kiện: public registration không thể tạo host APPROVED; test API xác nhận giới hạn.

### P1 – Hợp đồng, tiền và kiểm thử thật

4. Làm integration test invitation lifecycle an toàn, đưa vào lệnh test có DB thử nghiệm riêng và cleanup.
5. Sửa lỗi integration ảnh để in diagnostics đã lọc và pass trên `trohome_test`.
6. Xác nhận quy tắc hợp đồng khi marketplace bật; nếu chủ trọ cần lập hợp đồng sau khi đăng listing/invitation, thay route 405 bằng quy trình nghiệp vụ được phân quyền.
7. Xem lại invoice snapshot, lịch sử chỉ số, điều chỉnh hóa đơn, partial payment và kiểm thử công nợ theo yêu cầu đồ án.

### P2 – UX và vận hành

8. Kiểm tra toàn bộ màn trên web, Android và iOS: loading/empty/error, keyboard, back navigation, offline retry.
9. Phân biệt thông báo in-app với push; thêm push scheduler chỉ khi yêu cầu.
10. Dọn dependency `undefined` và chuẩn hóa các lệnh cài đặt sạch.
11. Thêm build/CI cho frontend, backend, admin và integration tests; tránh chạy seed/reset trên DB người dùng.

### P3 – Mở rộng

12. Reading history và nhiều đồng hồ/đồng hồ chung.
13. Thanh toán trực tuyến, phân bổ nhiều khoản thanh toán, xuất báo cáo.
14. Tìm kiếm nâng cao, thống kê và tiện ích marketplace.

## G. Trả lời các câu hỏi cuối

1. **Đã có:** đăng nhập/đăng ký, role và admin, khu/phòng, marketplace, listing/moderation, invitation/tenancy, hợp đồng, invoice, ghi nhận payment, repair, viewing, favorites, notifications, reviews/reports.
2. **Đã thực sự kiểm thử:** 64 backend tests giả lập, 12 client tests, lint/typecheck/build admin, kết nối PostgreSQL và trạng thái migration. Những phần này không tương đương test end-to-end.
3. **Có giao diện nhưng backend chưa hỗ trợ hoàn chỉnh:** tenant home theo phòng thuê; contract/rental request write khi marketplace bật; một số nhắc việc chỉ dùng trong demo; push chưa triển khai.
4. **Database:** backend client đang kết nối PostgreSQL; 35 bảng tồn tại và migration up-to-date. Demo mode và ảnh minh họa vẫn dùng dữ liệu cục bộ/tĩnh.
5. **Tạo phòng/mời tenant:** tạo mã mời, hash code, expiry, giới hạn nhận một lần, gắn property khi đăng ký và host decision đã có code. Chưa xác minh full flow với PostgreSQL; sau approval không thể lập contract vì phòng đã occupied.
6. **Cách ly quyền:** nhiều query gắn ownerId/tenantId và test giả lập chứng minh các trường hợp chính; chưa thể kết luận an toàn hoàn toàn trước khi chạy integration cross-owner trên DB. Đăng ký host tự duyệt cần sửa ngay.
7. **Database:** không thiếu bảng cốt lõi tổng quát; có invitation/tenancy/payments/notifications/audit. Thiếu meter-reading history riêng nếu yêu cầu ghi lịch sử chỉ số.
8. **Sửa ngay:** host registration tự được duyệt; nối tenancy với contract và hiển thị phòng thuê cho tenant.
9. **Demo/báo cáo:** có thể demo UI/CRUD và một phần API sau khi chuẩn bị backend, nhưng chưa nên tuyên bố toàn bộ luồng thuê thực tế hoàn chỉnh trước khi xử lý P0 và kiểm thử end-to-end.
10. **Việc tiếp theo:** thực hiện ba hạng mục P0; sau đó integration suite, lỗi ảnh, hợp đồng/hóa đơn/thanh toán; cuối cùng kiểm tra thiết bị và các P2/P3.

## H. Danh mục API theo module

Tất cả API dưới `/api` trừ các route public/auth được nêu rõ đều dùng bearer authentication. Middleware/handler kiểm tra role hoặc quyền sở hữu theo từng resource; đầu vào phần lớn dùng Zod strict. Danh mục sau gom các endpoint theo module để dễ đối chiếu frontend.

| Module / endpoint | Method | Quyền chính | Màn hình / sử dụng |
|---|---|---|---|
| `/api/auth/registration-properties` | GET | public; chỉ trả khu của landlord đang duyệt | `src/app/auth/register.tsx` |
| `/api/auth/register`, `/login`, `/admin-login`, `/refresh`, `/logout`, `/me`, `/me` | POST/GET/PATCH | public cho register/login; còn lại bearer; admin-login role check | auth screens, RentalContext, admin web |
| `/api/auth/password-reset/request`, `/password-reset/complete`, `/verify-email`, `/email-verification/request`, `/change-password`, `/host-application` | POST/GET | rate-limited; phần hồ sơ cần bearer | forgot/reset/verify/account/host application |
| `/api/properties`, `/api/properties/:id` | GET/POST/PATCH | GET theo owner hoặc public scope; ghi host sở hữu | properties, management |
| `/api/rooms`, `/api/rooms/:id`, `/api/rooms/:id/status`, `/occupants` | GET/POST/PATCH/DELETE | GET host owner/public; ghi host + owner; detail tenant qua contract/public | rooms, room detail, marketplace |
| `/api/rooms/:id/images`, `/api/media/:name` | POST/GET | upload host sở hữu; media theo access policy | ImageGalleryEditor, room detail |
| `/api/rooms/:id/invitations`, `/api/v1/tenancies/invitations/*`, `/api/v1/tenancies/me`, `/residents/:id/end` | POST/GET/PATCH | host owner hoặc đúng tenant; claim cần tenant | RoomInvitations, InvitationScreen |
| `/api/tenants`, `/api/tenants/:id/note` | GET/POST/PATCH | host; tenant list scope qua accepted/contract/link | tenants, host forms |
| `/api/contracts`, `/api/contracts/:id`, `/api/contracts/:id/end` | GET/POST | host sở hữu hoặc tenant hợp đồng đó; marketplace chặn một số write | contracts, contract screens |
| `/api/rental-requests` và `/:id` | GET/POST/PATCH | đúng tenant/host liên quan; marketplace write hiện trả 405 | contracts/request screens |
| `/api/invoices`, `/api/invoices/:id`, `/:id/pay`, `/:id/status`, `/api/payments` | GET/POST/PATCH | tenant chỉ của mình; ghi nhận thu host sở hữu | invoices, invoice detail, payments |
| `/api/inquiries`, `/api/inquiries/:id/status` | GET/POST/PATCH | tenant owner hoặc host phòng tương ứng | requests, listing/room detail |
| `/api/viewings`, `/api/viewings/:id/status` | GET/POST/PATCH | user liên quan/host phòng | viewings |
| `/api/repairs`, `/api/repairs/:id/status` | GET/POST/PATCH | tenant có contract active hoặc host phòng | repairs, room detail |
| `/api/favorites`, `/api/favorites/:id` | GET/PUT/DELETE | user hiện tại | favorites, marketplace |
| `/api/notifications`, `/read-all`, `/:id/read` | GET/PATCH | user hiện tại | notifications |
| `/api/reviews`, `/api/me/reviews/:contractId`, `/api/reports`, `/api/my-reports` | POST/GET | tenant/viewer theo listing hoặc contract eligibility | reviews, reports, moderation |
| `/api/v1/public/listings`, `/public/landlords`, `/public/amenities`, `/public/landlords/:id` | GET | public; chỉ nội dung đã duyệt | MarketplaceExplore, LandlordDirectory |
| `/api/v1/landlord/listings`, `/me/landlord-profile`, `/landlord/statistics` | GET/POST/PATCH | host đã duyệt và tài nguyên sở hữu | landlord listings/profile/dashboard |
| `/api/admin/users`, `/properties`, `/rooms`, `/contracts`, `/invoices`, `/reports`, `/reviews`, `/host-applications` | GET/PATCH | admin role middleware | admin web/mobile |
| `/api/v1/admin/listings`, `/landlords`, `/statistics`, `/audit-logs`, `/dashboard` | GET/POST | admin | admin web |

Ghi chú API: các route admin nằm dưới `/api/admin`; marketplace routes dưới `/api/v1`. Bảng trên dùng nhóm endpoint rút gọn, không thay thế API documentation. Kiểm thử route đã pass ở test giả lập chỉ áp dụng cho ca cụ thể ghi trong test file.
