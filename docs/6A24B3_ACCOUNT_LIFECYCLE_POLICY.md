# TroHome · AD-02 và phân loại dữ liệu của 48 model

**Đề xuất chờ phê duyệt.** Đình chỉ hoặc khóa ngăn truy cập và có thể khôi phục. AD-01 xóa vĩnh viễn tài khoản đủ điều kiện. AD-02 giảm khả năng nhận diện tài khoản có lịch sử cần bảo toàn. UUID, tài liệu lưu giữ và liên kết có thể vẫn nhận diện được thông qua dữ liệu khác, nên kết quả AD-02 cần được mô tả chính xác.

## Cổng điều kiện và thao tác quản trị

- Chặn khi còn hợp đồng/lưu trú đang hoạt động, khu hoặc phòng cần quản lý, yêu cầu đang mở, hóa đơn unpaid/overdue hoặc công nợ chưa đối soát, Payment pending, hoa hồng chưa chi/đang kiểm tra hoặc tranh chấp chưa đóng. Điều kiện giữ dữ liệu có hiệu lực tiếp tục được bảo vệ. Không đổi trạng thái nghiệp vụ để làm hồ sơ đủ điều kiện.
- Trên Quản lý người dùng, mở **Ẩn danh hóa tài khoản** sau khi xem bản kiểm tra có thời hạn. Hiển thị lý do chặn, nhóm xóa, nhóm che nhận diện, nhóm bảo toàn, tệp, ảnh hưởng tới bên còn lại và cảnh báo không hoàn tác. Admin nhập lý do, từ khóa xác nhận và xác thực lại. Quyền áp dụng tại Backend với từng tài khoản. Giữ các thao tác khóa, mở khóa, đình chỉ và AD-01 hiện có. Toàn bộ tài khoản Admin thuộc nhóm bảo vệ, bao gồm tài khoản đang sử dụng và Admin cuối.
- Kiểm tra hai lần, dưới transaction và khóa tài khoản, Tenant nếu có, rồi kiểm tra nghĩa vụ và dữ liệu liên quan lần cuối. Xung đột trả 409 và yêu cầu xem lại. Bản ghi hoàn tất trong AuditLog là trạng thái cuối đề xuất, với mã sự kiện riêng cùng actor, ID đối tượng, thời điểm, nhóm dữ liệu và kết quả. Backend mới chặn mở khóa hoặc phát hành phiên cho tài khoản đã xử lý. Nếu có nhiều bản Backend cùng ghi, hoàn tất tương thích trước khi bật AD-02. Bản cũ không được cấp quyền mở lại hồ sơ đã xử lý.
- Ngay khi commit, thu hồi phiên, token đặt lại mật khẩu, thông tin thiết bị và mật khẩu cũ. Email về null, số điện thoại và trường bắt buộc dùng giá trị trung tính phi liên lạc đã duyệt. Chặn việc tìm thành viên theo mã trung tính. Tạo username bí danh riêng, không băm email hoặc số điện thoại. Quét quyền đăng nhập, refresh, tìm kiếm, cache, thông báo, hồ sơ xuất ra và dữ liệu bên thứ ba. Không lưu bảng đối chiếu PII nếu chưa được duyệt.

## Mã phân loại lưu giữ

**E** xóa hoặc thu hồi khi hoàn tất. **B** giảm nhận diện theo phạm vi đã duyệt, giữ khóa liên kết. **N** giữ nguyên dữ liệu nghiệp vụ. **G** hạn chế truy cập hoặc tách dữ liệu khỏi DTO thông thường. **L** có thể thuộc chính sách hoặc nghĩa vụ lưu giữ cần chốt rõ trước khi AD-02 bật. Công nợ, khiếu nại và yêu cầu giữ chứng từ có ưu tiên. Bảng ghi chủ thể liên quan và cách xử lý tệp nếu có.

| Model | Xóa hoặc giảm nhận diện | Bảo toàn, quyền truy cập, lưu giữ và bên liên quan |
| --- | --- | --- |
| User | E mật khẩu cũ, email, xác minh email, liên hệ trực tiếp, avatar không còn tham chiếu. B tên và username. | N UUID, vai trò, quan hệ và dữ liệu tiền cọc. G khóa đăng nhập. Hình ảnh tham chiếu cần đối soát riêng. |
| Property | B hạn chế thông tin giới thiệu của chủ cũ sau khi có giải pháp quản lý. | N địa chỉ/tài sản và ownerId khi còn tham chiếu. G/L dữ liệu vận hành của chủ và người thuê. |
| Room | B ẩn ảnh/tin công khai theo quy trình phòng. | N thông số, sức chứa, liên kết cư trú và hóa đơn. G/L không gỡ tệp đang dùng làm bằng chứng. |
| Tenant | E giấy tờ dạng trường và liên hệ trực tiếp đã hết nhu cầu lưu. B tên, phone bắt buộc và note cá nhân. | N UUID, liên kết, dữ liệu pháp lý trong bản chụp. G/L quyền chủ trọ và người thuê trên hồ sơ giao dịch. |
| Contract | Không dọn nội dung. | N ngày, tiền, trạng thái và FK. G/L hồ sơ thuê và hai bên. |
| Invoice | Không dọn nội dung hoặc note lịch sử. | N khoản thu, kỳ, trạng thái, chỉ số, các khóa. G/L người thuê và chủ trọ. |
| Inquiry | B che tên/phone trên DTO của yêu cầu đã đóng sau duyệt. | N liên kết và thời điểm. G/L message gốc có thể chứa PII của bên liên hệ. |
| RepairRequest | B che nội dung riêng tư khỏi màn không liên quan. | N lịch sử sửa. G/L ảnh, mô tả và chứng cứ của người thuê, chủ hoặc thợ. |
| Favorite | E mục yêu thích thuộc chính tài khoản. | N phòng/tin của người khác. |
| AuthSession | E tokenHash, credentialVersion, refresh và dữ liệu thiết bị phiên. | G log tối thiểu phục vụ sự kiện bảo mật theo chính sách. |
| PasswordReset | E token đặt lại hoặc xác minh email của chính tài khoản. | Không chuyển token sang tài khoản khác. |
| HostApplication | B hạn chế PII trên màn danh sách. | N quyết định, reviewer, thời điểm. G/L reason và hồ sơ chủ trọ. |
| LandlordTenant | B hạn chế ghi chú cá nhân trong DTO đã đóng. | N owner/tenant, lưu trữ liên kết. G/L quyền của bên còn lại. |
| MediaAsset | E vật thể riêng không còn tham chiếu, sau khi kiểm kho và hồ sơ. | N storageKey/metadata đang tham chiếu. G/L ảnh tài sản và chứng cứ, dọn theo hàng đợi sau commit. |
| Viewing | B che ghi chú và PII trên danh sách đã đóng. | N lịch và trạng thái. G/L lý do hủy và quyền của chủ/người thuê. |
| Review | B tên trung tính khi hiển thị, rà comment trước khi giữ công khai. | N nội dung gốc, rating và moderation. G/L quyền tác giả và chủ. |
| ViolationReport | B che danh tính ngoài vai trò điều tra. | N trạng thái, lý do, người giải quyết. G/L báo cáo, chứng cứ và người báo cáo. |
| Amenity | Không xử lý theo tài khoản. | N danh mục dùng chung. |
| RoomAmenity | Không xử lý theo tài khoản. | N liên kết tiện ích/phòng của các bên. |
| Notification | E thông báo cá nhân đã hết mục đích sau duyệt. | G/L body, route và khóa sự kiện có thể lộ giao dịch. Giữ thông báo của người khác. |
| PushDevice | E token và liên kết thiết bị của tài khoản đã xử lý. | N đăng ký của người khác kể cả dùng chung thiết bị. |
| AuditLog | B chỉ che PII trên DTO được duyệt. | N actor, đối tượng, action, requestId, thời điểm và chi tiết gốc. G/L log bất biến, hạn chế tìm kiếm, xuất và truy cập. |
| ContractAmendment | Không dọn nội dung. | N hai mốc thời gian, actor và lý do. G/L hai bên. |
| RentalRequest | B giảm nhận diện khi trình bày bản đã đóng. | N reviewer, trạng thái, thời hạn và quan hệ. G/L lý do và phản hồi. |
| ServiceCharge | Không xử lý theo PII tài khoản. | N cấu hình giá, phòng, dịch vụ của bên liên quan. |
| InvoiceCharge | Không dọn nội dung. | N số lượng, đơn giá và kỳ. G/L bản chụp thu phí. |
| InvoiceLatePaymentReason | B chỉ che PII ngoài phạm vi xử lý. | N quyết định và lịch sử. G/L nội dung có thể chứa dữ liệu nhạy cảm của người thuê. |
| Payment | Không dọn nội dung. | N amount, reference, note, actor, idempotency key và thời điểm xác nhận. G/L đối soát hai bên. |
| LandlordProfile | E publicPhone. B displayName, bio của chủ cũ và gỡ hiển thị. | N trạng thái, version và lý do kiểm duyệt. G/L hồ sơ quản trị. |
| RoomListing | B ẩn bản đã ngừng công khai theo quy trình. | N snapshot, địa chỉ và ảnh đang được tham chiếu. G/L quyền chủ, người thuê và audit. |
| HostApplicationDocument | E bản sao thừa đã được xác nhận hết nhu cầu. | N tên, file và liên kết hồ sơ bắt buộc lưu. G/L tải riêng qua quyền duyệt. |
| ListingDecision | B giảm nhận diện chỉ ở lớp đọc công khai. | N snapshot, version, tác nhân và lý do. G/L audit kiểm duyệt và tin của chủ. |
| Campaign | B ẩn thông tin không còn công khai qua quy trình. | N quyết định, điều kiện và liên kết ưu đãi đã chốt. G/L quyền lợi người thuê khác. |
| PromotionApplication | Không dọn nội dung. | N giá gốc, giảm giá, điều kiện và liên kết đã cam kết. G/L người thuê và chủ. |
| InvoicePromotion | Không dọn nội dung. | N giảm giá kỳ đầu và chứng cứ hóa đơn. G/L tài chính hai bên. |
| ReferralProgram | B ẩn chương trình đã ngừng theo quy trình. | N điều kiện, phiên bản và hồ sơ đã giới thiệu. G/L chủ và người hưởng. |
| ReferralCode | Thu hồi quyền dùng mã. G hạn chế giá trị code trong lịch sử. | N FK, trạng thái và sự kiện cấp/thu hồi. L theo đối soát giới thiệu. |
| Referral | B giảm nhận diện ngoài phạm vi đối soát. | N người liên quan, số tiền, hóa đơn, payment, căn cứ. G/L quyền của hai người thuê và chủ. |
| ReferralPayout | Không dọn nội dung. | N tham chiếu, method, tiền, tác nhân và ngày chi. G/L chứng từ chi và người nhận. |
| RoomImage | E chỉ dọn ảnh không còn tham chiếu và được duyệt. | N thứ tự/URL tài sản còn dùng. G/L liên kết tới MediaAsset và tin liên quan. |
| TenantInvitation | Thu hồi quyền dùng mã theo quy trình. | N codeHash, nguồn, phòng, trạng thái, thời hạn. G/L quyền chủ, người nhận và lịch sử lưu trú. |
| Tenancy | Không dọn lịch sử. | N bắt đầu/kết thúc, phòng, tenant, nguồn mời. G/L ảnh hưởng các thành viên khác. |
| ContractVersion | Không dọn nội dung. | N content, hash, phiên bản, chủ và thời điểm. G/L dữ liệu gián tiếp từ bản chụp hoặc tham chiếu tài liệu. |
| ContractVersionReceipt | Không dọn nội dung. | N phiên bản, actor và thời điểm. G/L quyền nhận điều khoản của hai bên. |
| ContractChangeRequest | Không dọn nội dung. | N proposal, lý do, revision, documentRef và quyết định. G/L tài liệu tham chiếu riêng. |
| ContractHandover | Không dọn nội dung. | N tình trạng phòng, tài sản, chìa, chỉ số và ngày. G/L bằng chứng bàn giao hai bên. |
| ContractHandoverConfirmation | Không dọn nội dung. | N người, vai trò, quyết định và note. G/L lịch sử bàn giao. |
| TenancyDepartureRequest | B che thông tin ngoài phạm vi hồ sơ. | N người gửi, người đi, reviewer, trạng thái và lý do. G/L quyền các thành viên còn ở. |

### Model đề xuất mới và dữ liệu ngoài DB

- NV-01 gồm ContractSigningRecord, ContractSigningResponse và ContractSigningDocument thuộc N/G/L. Bảo toàn đúng snapshot, digest và blob. Chủ thể đã giảm nhận diện vẫn có thể để lại dữ liệu nhận diện trong chứng từ. Quy trình cấp quyền xem sau AD-02 cần duyệt cụ thể, gồm rút quyền của tài khoản bị xử lý và quyền hợp pháp của bên còn lại.
- DI-01 gồm RequestReplay thuộc E sau hạn hoặc trong transaction AD-01 tài khoản đủ điều kiện. Không dùng payload thô chứa bí mật. G trước khi hết hạn, bao gồm nhãn operation và ID tài nguyên do có khả năng đối chiếu gián tiếp.
- Kiểm kê ảnh đại diện, CDN, file hợp đồng, file hồ sơ chủ, ảnh sửa chữa, ảnh phòng, log, export, công cụ tìm kiếm và backup. Xóa file sau commit theo danh sách do server tạo, chỉ khi không còn liên kết và đã hết nghĩa vụ. Quét dữ liệu tự do, số điện thoại, địa chỉ, mã chứng từ, khóa tra cứu và danh mục kết hợp. Sau restore, áp lại các thao tác bảo mật trước khi mở lưu lượng.

## Điểm cần phê duyệt

Thời hạn và điểm bắt đầu lưu cho từng nhóm L, quy trình giữ chứng từ khi tranh chấp, quyền truy cập và phá bỏ ảnh/file sau kiểm tra, quy tắc tái đăng ký bằng email/số điện thoại, dữ liệu trung tính cho các cột bắt buộc, xử lý khi tài sản còn phải quản lý và trạng thái cuối để Backend cũ không thể mở khóa. Chưa thực thi lên tài khoản hoặc database.

## Đặc tả triển khai AD-02

- **Xem trước.** Admin có quyền gọi `GET /api/admin/users/:id/anonymization`. Backend trả `eligible`, danh sách mã lý do chặn, số lượng theo nhóm E/B/N/G/L, việc cần xử lý cho bên còn lại và mã xem trước có hạn. Mã xem trước buộc đúng Admin, tài khoản đích và dấu kiểm của phiên bản chính sách cùng kết quả đánh giá. Phản hồi và nhật ký vận hành chỉ chứa mã, số lượng và thời gian. Biên nhận, chứng từ, lý do riêng tư và thông tin xác thực chỉ được đọc qua luồng có quyền tương ứng.
- **Thực hiện.** `POST /api/admin/users/:id/anonymization` nhận mã xem trước, lý do, xác nhận rõ hậu quả, thông tin xác thực lại và mã thao tác. Trong giao dịch, khóa tài khoản và các hồ sơ liên quan theo thứ tự thống nhất. Kiểm tra lại quyền Admin, nghĩa vụ đang mở, yêu cầu giữ hồ sơ và tác động tới các bên. Nếu kết quả khác với bản xem trước, trả `409` để Admin rà soát. Ghi dấu kết thúc, thu hồi phiên và tác động trên danh sách trường được duyệt trong cùng giao dịch. Lần gửi lại cùng mã trả biên nhận tối thiểu sau khi xác thực lại. Hai yêu cầu cạnh tranh chỉ được hoàn tất một lần.
- **Đóng chuyển đổi.** Dấu `user.anonymized` là ứng viên trạng thái kết thúc. Trước khi bật, tất cả tiến trình nhận lưu lượng xác thực, refresh, mở khóa và xóa tài khoản phải hiểu trạng thái này. Cờ tắt chỉ ngăn thao tác mới. Nếu cần quay lui về bản chưa hiểu dấu kết thúc, vô hiệu hóa quyền mở khóa và phát hành phiên cho hồ sơ đã xử lý ở lớp thực thi có thể kiểm chứng. Nếu chưa có lớp bảo vệ đó, không phục hồi lưu lượng trên bản cũ. Khi khôi phục backup, đối chiếu danh sách dấu kết thúc được lưu bảo mật và áp lại các thu hồi đã duyệt trước khi phục vụ.
- **Hoàn tất ngoài database.** Chỉ dọn file, cache và chỉ mục theo danh sách đã xác định, sau commit, có thể chạy lại và kiểm tra tham chiếu trước khi xóa. Giữ nguyên hồ sơ giao dịch của bên còn lại. Trạng thái hoàn tất đối soát phân biệt bước dữ liệu chính đã ghi với việc dọn bản sao còn chờ. Ghi số lượng hoặc mã lỗi, tránh sao chép PII vào log hay audit.
- **Điều kiện mở triển khai.** Chốt thời hạn lưu, nguồn phê duyệt yêu cầu giữ hồ sơ, quyền đọc chứng từ của bên còn lại, quy tắc dùng lại thông tin liên hệ và lớp bảo vệ khi quay lui. Kiểm thử thay đổi nghĩa vụ sau xem trước, hai Admin đồng thời, Admin hoặc tài khoản đang thuê bị chặn, quyền truy cập của bên còn lại, khôi phục backup, thu hồi phiên sau commit và tính bất biến của hợp đồng, thanh toán, ưu đãi và hoa hồng.
