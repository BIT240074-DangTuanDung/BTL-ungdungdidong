# TroHome 6D — Chuyển lập hóa đơn sang hồ sơ thuê

**Đề xuất chờ phê duyệt Migration 23.** Tài liệu này chưa tạo SQL, sửa Prisma schema hoặc chạy migration.

## Vì sao cần migration

- `Tenancy` ghi nhận một người ở một phòng, với `startedAt` và `endedAt`. Chưa có giá thuê đã chốt và người trả tiền cho cả phòng.
- `Invoice.contractId` hiện bắt buộc, có khóa ngoại ghép với phòng và người thuê. API lập hóa đơn đọc `Contract.monthlyRent`, kiểm tra thời hạn và hiệu lực ký. Luồng báo đã thanh toán của người thuê cũng kiểm tra hợp đồng đang hoạt động.
- Promotion Engine V21 chốt giảm tiền thuê qua `PromotionApplication.contractId`. PostgreSQL kiểm tra `InvoicePromotion` theo cùng hợp đồng, kỳ giảm, giá gốc và số tiền giảm. Bản đã chốt có trigger bất biến. Xác nhận chuyển đi hiện còn sửa trạng thái hợp đồng và có thể bị chặn bởi phiên bản điều khoản.

## Dữ liệu đề xuất

1. Thêm `RoomRental` làm hồ sơ thuê và thanh toán của **một phòng**. Hồ sơ chứa phòng, ngày bắt đầu, ngày kết thúc nếu có, giá thuê tháng đã thống nhất và lượt lưu trú chịu trách nhiệm thanh toán. Người ở tiếp tục nằm trong `Tenancy`. Khóa ngoại ghép xác minh người trả tiền thuộc đúng phòng, cùng lượt lưu trú đang được chọn. Chỉ một hồ sơ thuê chưa kết thúc mỗi phòng.
2. Thêm `Invoice.roomRentalId` và cho phép `Invoice.contractId` rỗng với hóa đơn mới. Giữ khóa ngoại hợp đồng lịch sử. Ràng buộc đúng một nguồn phát hành cho một hóa đơn. Giữ khóa duy nhất `(roomId, period)` trên **cả hai** loại để chặn hai hóa đơn cùng kỳ ngay cả khi đổi người trả tiền hoặc khi gọi đồng thời. `Invoice.tenantId` tiếp tục ghi người trả tiền tại thời điểm phát hành.
3. Thêm liên kết duy nhất giữa hồ sơ thuê và ưu đãi đã cam kết. Với ưu đãi chuyển tiếp từ bản cũ, liên kết chỉ đến `PromotionApplication` hiện có, giữ nguyên bản chốt. Với lượt thuê mới, chốt điều khoản khi xác nhận thuê, không ghi `contractId`. Sửa hàm bảo vệ `InvoicePromotion` theo hai nguồn phát hành. Giữ kiểm tra kỳ được giảm, dòng tiền thuê, số tiền và tính bất biến. Giữ nguyên ảnh chụp giá của tất cả hóa đơn đã phát hành.

## Thao tác sau chuyển đổi

- Chủ trọ chọn người trả tiền và xác nhận ngày, giá đã thống nhất. Backend kiểm tra quyền sở hữu, trạng thái phòng, sức chứa, lượt lưu trú và giá trước khi ghi trong cùng giao dịch khóa phòng. Xác nhận lại cùng dữ liệu trả về kết quả cũ. Khác dữ liệu thì trả xung đột để đối chiếu.
- Lập hóa đơn từ hồ sơ thuê đã bắt đầu. Chỉ người trả tiền nhận hóa đơn. Giảm theo các kỳ đã cam kết, chỉ trên tiền thuê. Các đơn giá và khoản phí khác giữ nguyên. Hóa đơn cũ tiếp tục hiển thị và đối chiếu theo người trả tiền đã ghi trên hóa đơn.
- Thành viên chuyển đi được cập nhật bằng `Tenancy`. Trường hợp người trả tiền chuyển đi mà còn người ở, tạm ngừng phát hành mới đến khi chủ trọ chọn người thay thế. Người trả tiền mới chỉ áp dụng cho hóa đơn phát hành sau đó. Khi người cuối cùng rời phòng thì kết thúc hồ sơ thuê và đồng bộ số người, trạng thái phòng. Không cần cập nhật `Contract` hoặc sinh chữ ký.
- Thay các màn và thông báo hợp đồng bằng luồng thuê đã có. Giữ dữ liệu và nhật ký lịch sử, tắt tạo và sửa hợp đồng qua API khi chuyển phiên. Các thông báo lịch sử còn được lưu. Tài khoản, đánh giá, sửa chữa, lịch sử hóa đơn và thanh toán giữ phạm vi truy cập hiện hành.

## Chuyển dữ liệu và nghiệm thu

- Chỉ tự chuyển các phòng có hồ sơ đang hiệu lực và khớp duy nhất với lượt lưu trú trả tiền. Dùng giá và ngày đã chốt, giữ kỳ khuyến mãi hiện có. Phòng thiếu thông tin hoặc có nhiều người trả tiền khả dĩ cần chủ trọ xác nhận. Không suy ra từ giá niêm yết và không chọn thành viên ngẫu nhiên.
- Diễn tập trên bản phục hồi độc lập. So sánh 22 migration cũ và dữ liệu `Contract`, `Invoice`, `Payment` và ưu đãi đã chốt. Kiểm tra phòng nhiều người ở, người trả tiền rời phòng, hóa đơn chạy đồng thời, quyền truy cập chéo, 1–12 kỳ giảm, chuyển đi, sửa chữa và đánh giá.
- Chuyển Backend và Mobile đồng bộ sau nghiệm thu. Phương án quay lui ứng dụng cũ chỉ an toàn trước khi có hóa đơn nguồn thuê mới. Sau thời điểm đó, giữ dữ liệu phát sinh và khôi phục bằng bản tương thích hai nguồn. Không phục hồi đè dump cũ lên dữ liệu đang sử dụng.
