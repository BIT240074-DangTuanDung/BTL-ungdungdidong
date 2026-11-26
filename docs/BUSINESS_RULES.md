# TroHome · Quy tắc nghiệp vụ

Áp dụng các [quyết định ngày 15/11/2026](BUSINESS_DECISIONS.md). Tên trạng thái dưới đây gắn với từng đối tượng. Một quyết định trên đối tượng này chỉ tác động đối tượng khác theo chuyển tiếp được nêu rõ.

| Đối tượng | Trạng thái / điều kiện | Chuyển tiếp và hệ quả |
|---|---|---|
| Hồ sơ chủ trọ | PENDING, APPROVED, REJECTED, SUSPENDED | Đăng ký → PENDING. Admin duyệt/từ chối và ghi lịch sử. Chỉ APPROVED đủ điều kiện dùng tác vụ cần xác minh, bao gồm đăng tin công khai. |
| Tin phòng | Có vòng đời kiểm duyệt riêng | Duyệt chủ chỉ cấp điều kiện đăng tin. Mỗi tin vẫn phải đáp ứng điều kiện hiển thị công khai. |
| Lời mời theo phòng | open → pending → approved hoặc rejected; source cũng có revoked. Hiệu lực xét theo expiresAt. | BR-INV: chủ tạo cho một phòng, mặc định 48 giờ; một lần nhận cho một tài khoản. Hai người nhập đồng thời chỉ một người vào pending. Chủ khác bị từ chối ở cả danh sách, chi tiết và quyết định. |
| Liên kết lưu trú | Chưa có, đang lưu trú, đã kết thúc | Trong luồng invitation, claim chỉ gửi yêu cầu. Chủ phòng duyệt yêu cầu còn hợp lệ mới tạo một Tenancy; xử lý lại không tạo dòng thứ hai. Từ chối, mã sai/hết hạn hoặc đã dùng không tạo lưu trú. |
| Hợp đồng | Đang hiệu lực hoặc đã kết thúc (source dùng active và endDate) | Cảnh báo nợ không làm đổi hiệu lực. Nếu chủ đề nghị chấm dứt, xác thực quyền, điều kiện hợp đồng và quy trình áp dụng trước khi ghi nhận quyết định. |
| Hóa đơn | unpaid, overdue, paid | Theo dõi dueDate; đến kỳ quá hạn thì ghi overdue nếu còn nợ. Đủ 30 ngày thì phát cảnh báo có lịch sử. Sự kiện này không sửa hợp đồng, lưu trú hoặc trạng thái phòng. |
| Khoản thanh toán | pending, confirmed, rejected | Báo trả pending còn chờ đối soát. Xác nhận thanh toán theo luồng thanh toán mới ghi nhận đã thu. Phân biệt tình trạng khoản trả khi hiển thị cảnh báo. |

## Điều kiện nghiệm thu xuyên suốt

- **BR-HOST (BD-01).** Kiểm tra trực tiếp tại API với cả bốn trạng thái hồ sơ, kể cả phiên có trước khi trạng thái đổi. Đối chiếu người duyệt, thời điểm, lý do và kết quả. Đăng ký mới không thay đổi bất kỳ hồ sơ cũ nào.
- **BR-INV (BD-02).** Thử nhận mã đúng, sai phòng khi có chọn phòng, sai mã, hết 48 giờ, dùng lại, tự duyệt, duyệt chéo chủ và nhấn duyệt hai lần. Người chưa liên kết vẫn tìm/xem tin; đăng nhập chỉ dùng thông tin cá nhân.
- **BR-BILL (BD-03).** Hóa đơn chưa trả ở ngày 29 chưa có cảnh báo mốc 30; ngày 30 chủ nhận cảnh báo; ngày 31 hoặc chạy lại bắt kịp cảnh báo bị lỡ mà không tạo trùng cùng sự kiện. Ở cả ba mốc, thử thêm hóa đơn đã trả và khoản trả pending. Hóa đơn paid không sinh cảnh báo nợ mới; khoản pending hiển thị đúng tình trạng. Đối chiếu hợp đồng, số cư dân và trạng thái phòng trước/sau.
- **BR-BATCH (BD-03).** Với trên 100 hóa đơn và 100 dòng đầu vẫn tồn tại sau xử lý, các dòng tiếp theo đủ điều kiện cũng được xử lý. Kiểm tra lần chạy lại và lịch sử riêng cho tác nhân hệ thống/chủ.
