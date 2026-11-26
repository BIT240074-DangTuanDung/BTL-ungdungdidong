# TroHome · Sổ quyết định nghiệp vụ

Chủ dự án TroHome phê duyệt ba quyết định đầu tiên ngày **15/11/2026**. Các quyết định là căn cứ cho thiết kế và nghiệm thu.

## BD-01 · Admin phê duyệt hồ sơ chủ trọ (TH-03)

Người dùng được đăng ký tài khoản chủ trọ. Hồ sơ mới bắt đầu ở PENDING. Admin duyệt thành APPROVED hoặc từ chối thành REJECTED; mỗi quyết định ghi người thực hiện, thời điểm và lý do phù hợp. Chỉ chủ có hồ sơ APPROVED mới đủ điều kiện đăng tin công khai. Backend phải kiểm tra trạng thái khi thực hiện hành động cần xác minh, kể cả khi người dùng còn phiên đăng nhập. PENDING, REJECTED và SUSPENDED đều bị từ chối ở các hành động này. Việc kiểm duyệt từng tin vẫn có quy trình riêng.

**Ngoại lệ chuyển tiếp.** Với hồ sơ từng tự động APPROVED, lập danh sách đánh giá và đề xuất phương án chuyển đổi có thể đối soát, quay lui. Mọi thay đổi trạng thái cũ cần quyết định riêng; không tự động đổi hàng loạt.

**Cần làm rõ.** Chủ dự án xác nhận chứng cứ xác minh, danh sách thao tác cần xác minh ngoài đăng công khai, và cách nhận diện hồ sơ cũ khi thiếu lịch sử duyệt.

## BD-02 · Lời mời một lần theo phòng (TH-04)

Mỗi người thuê dùng tài khoản và mật khẩu cá nhân. Chủ phòng tạo lời mời cho đúng phòng mình sở hữu. Ưu tiên dùng lại cơ chế invitation hiện có, giữ thời hạn 48 giờ trừ khi có lý do thay đổi được ghi nhận. Mỗi mã chỉ được nhận một lần. Người thuê nhập mã hợp lệ để gửi yêu cầu PENDING. Chỉ chủ sở hữu phòng mới được duyệt hoặc từ chối; trong luồng lời mời, chỉ quyết định duyệt hợp lệ mới tạo liên kết lưu trú. Chủ khác không được xem hoặc xử lý lời mời. Người thuê không được sửa mã, tự duyệt hoặc dùng mã làm mật khẩu.

**Ngoại lệ và từ chối.** Mã sai, hết hạn, đã nhận hoặc không hợp lệ bị từ chối. Người chưa liên kết vẫn được tìm và xem tin công khai. Không tạo thêm cơ chế liên kết song song nếu invitation hiện hữu đáp ứng yêu cầu.

**Cần làm rõ.** Thông báo cho người thuê thế nào khi yêu cầu đang chờ thì mã hết hạn, hoặc khi cần xin chủ cấp mã mới? Hiện source kiểm tra hạn cả lúc chủ duyệt.

## BD-03 · Cảnh báo hóa đơn quá hạn 30 ngày (TH-06, TH-09)

Hệ thống theo dõi ngày đến hạn và ghi nhận hóa đơn quá hạn. Khi quá hạn đủ 30 ngày, hệ thống cảnh báo đúng chủ trọ để kiểm tra và quyết định xử lý. Riêng sự kiện quá hạn không được tự kết thúc hợp đồng, kết thúc lưu trú hay chuyển phòng sang trống. Kết thúc hợp đồng phải qua quy trình riêng, có xác nhận của chủ, kiểm tra điều kiện hợp đồng và quy định pháp luật áp dụng. Quyết định này không trao quyền chấm dứt hợp đồng chỉ dựa vào tuổi nợ.

**Lịch sử và ngoại lệ.** Lưu lịch sử cảnh báo và xử lý, phân biệt sự kiện do hệ thống tạo với quyết định thực sự của chủ. Hóa đơn đã trả không phát cảnh báo nợ mới. Với khoản báo trả chờ xác nhận, chủ cần thấy trạng thái đang đối soát. Bộ xử lý phải duyệt đủ dữ liệu lớn; chạy lại phải tránh nhân đôi cùng sự kiện. Kiểm thử ở ngày 29, 30 và 31 cho cả chưa trả, đã trả và đang chờ xác nhận.

**Cần làm rõ.** Chốt múi giờ/ngày nghiệp vụ, kênh và nhịp nhắc lại, nội dung cảnh báo khi khoản trả hoặc giải trình đang chờ, và các điều kiện cần ghi nhận khi chủ đề nghị kết thúc hợp đồng.

## 6A.2.4B · Xác nhận ký ngoài ứng dụng

`Contract` quản lý hồ sơ vận hành. `ContractVersion` lưu nội dung đã phát hành và `ContractVersionReceipt` lưu việc người thuê đã nhận đúng phiên bản. `ContractAmendment` và `ContractChangeRequest` phục vụ thay đổi điều khoản. `Tenancy` xác định việc lưu trú, còn `Tenant` lưu hồ sơ người thuê. Quyền đọc và ghi điều khoản của 5B tiếp tục theo cấu hình hiện có.

`ContractSigningRecord` bất biến có quan hệ đến hợp đồng, phòng, người thuê, chủ trọ và phiên bản áp dụng. Hồ sơ ghi ngày ký ngoài ứng dụng, thời hạn đã ký, mã tham chiếu, ghi chú và dấu vân tay của nội dung được tham chiếu. Với hợp đồng lịch sử chưa có phiên bản, chỉ khi chủ trọ chủ động ghi nhận mới lưu một bản chụp nội dung được tham chiếu. Tài liệu đính kèm cần chốt trước quyền tải, quyền xem và lưu giữ.

`ContractSigningResponse` lưu một phản hồi bất biến cho mỗi hồ sơ. Người thuê được chỉ định xác nhận đã ký hoặc báo chưa ký/sai thông tin. API kiểm tra chủ sở hữu phòng, người thuê liên quan, hồ sơ mới nhất và đúng dấu vân tay. Yêu cầu lặp cùng quyết định trả kết quả cũ, còn phản hồi khác nội dung trả xung đột. Khi nội dung thay đổi, phát hành hồ sơ ghi nhận mới và giữ lịch sử cũ. Thông báo dùng khóa sự kiện để tránh gửi trùng.

Ghi nhận ký ngoài ứng dụng đã triển khai trên QA. Đính kèm chứng từ tạm hoãn. [Thiết kế NV-01](6A24B3_DESIGN_REVIEW.md) · [Kết quả triển khai QA](6A24B4_QA_REPORT.md)

Trạng thái hiển thị đề xuất gồm **Chưa ghi nhận ký**, **Chờ người thuê xác nhận**, **Đã xác nhận ký**, **Cần kiểm tra lại** và **Hết hiệu lực**. Chủ trọ truy cập từ hợp đồng, phòng hoặc hồ sơ người thuê. Người thuê truy cập từ Phòng trọ của tôi hoặc Hợp đồng. Thao tác chỉ ghi nhận sự kiện ký ngoài ứng dụng. Hóa đơn, tiền cọc, lưu trú và trạng thái phòng tiếp tục theo các quy trình riêng. Giữ màn lập hợp đồng và thao tác xác nhận đã nhận của 5B.

## 6A.2.4B · Lời mời người ở cùng

Người đứng tên hợp đồng đang hiệu lực và có lưu trú tại đúng phòng được cấp mã dùng một lần, hạn 48 giờ. Tái sử dụng `TenantInvitation` và lưu tác giả bằng `AuditLog`. Người dùng tài khoản riêng gửi yêu cầu. Chủ trọ sở hữu phòng duyệt hoặc từ chối. API kiểm tra lại sức chứa, hiệu lực lời mời và lưu trú trùng. Thành viên chỉ thấy tên và vai trò của người đang ở. Hợp đồng, hóa đơn và hoa hồng tiếp tục theo các quy trình riêng.

## 6A.2.4B · Xóa tài khoản đủ điều kiện

- **A · Có thể xóa.** Tài khoản ngoài nhóm Admin chưa có liên kết nghiệp vụ, hồ sơ người thuê chỉ có thông tin nhận diện, hồ sơ chủ trọ nháp chưa qua duyệt và không có khu trọ. Phiên, token khôi phục, yêu thích và thiết bị nhận thông báo của chính tài khoản được dọn theo quan hệ hiện có.
- **B · Bảo toàn dữ liệu liên quan người khác.** Khu/phòng, tin đăng, yêu cầu thuê, mối liên hệ quản lý, lưu trú, báo cáo và chương trình cần được giải quyết riêng.
- **C · Bảo toàn hồ sơ.** Hợp đồng, phiên bản điều khoản, hóa đơn, khoản thu, hoa hồng và lịch sử kiểm duyệt vẫn được giữ. Chờ phê duyệt mục đích lưu giữ, thời hạn và việc ẩn danh theo từng nhóm dữ liệu.
- **D · Kiểm tra hoặc xử lý trước.** Công nợ, tiền cọc, lưu trú đang hoạt động, tài liệu/ảnh, thông báo và hồ sơ có ghi chú cần đối soát phù hợp. Chủ trọ đăng ký thông thường được tạo kèm khu trọ, nên hồ sơ đó bị chặn xóa ngay cả trước khi duyệt.

Tất cả tài khoản Admin được bảo vệ. Admin xác thực lại, nhập lý do và từ khóa xác nhận. Backend đối chiếu khóa ngoại trực tiếp và nhật ký trước khi xóa trong giao dịch. Nhật ký xóa giữ ID đối tượng, vai trò, lý do, người thực hiện, thời điểm và kết quả. Lý do cần tránh ghi bí mật hoặc thông tin cá nhân. Mở thử nghiệm bằng tùy chọn riêng của QA. Xóa hoặc ẩn danh tài khoản có lịch sử cần một quyết định riêng.

6A.2.4B.2 tiếp tục dùng AD-01 cho tài khoản đủ điều kiện. Đề xuất giữ hồ sơ giao dịch và giảm nhận diện theo từng model đang chờ duyệt. [Bảng phân loại 48 model](6A24B3_ACCOUNT_LIFECYCLE_POLICY.md)

## 6A.2.4B.3 · NV-01, DI-01 và AD-02

NV-01 và DI-01 đã diễn tập và triển khai trên QA. AD-02 và quyền chứng từ đang tạm hoãn. [Thiết kế NV-01/DI-01](6A24B3_DESIGN_REVIEW.md) · [Chính sách AD-02](6A24B3_ACCOUNT_LIFECYCLE_POLICY.md)
