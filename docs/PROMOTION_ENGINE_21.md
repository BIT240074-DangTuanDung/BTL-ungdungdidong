# Promotion Engine và đề xuất migration 21

Migration đề xuất ở [21-promotion-engine.proposed.sql](6a24b3-drafts/21-promotion-engine.proposed.sql). Tệp nằm ngoài thư mục migration của Prisma. Môi trường chạy cần schema này trước khi nhận Backend ứng viên.

## Quy tắc đề xuất

- Chủ trọ chọn từ 1 đến 12 kỳ. Mỗi kỳ là một tháng hóa đơn, tính từ tháng bắt đầu hợp đồng. Bỏ qua một tháng không kéo dài ưu đãi. Hóa đơn chỉ phát hành trong thời hạn hợp đồng.
- Người thuê mới là người chưa có hợp đồng hoặc lịch sử lưu trú với cùng chủ trọ. Người ở cùng phòng đã có lượt lưu trú với chủ trọ cũng được nhận diện. Lượt lưu trú hiện tại được tạo cho chính yêu cầu đang xét không tính là lịch sử trước đó.
- Hệ thống so sánh tổng mức giảm dự kiến bằng số tiền giảm mỗi kỳ nhân với số kỳ. Nếu bằng nhau, ưu tiên chương trình hết hạn trước rồi dùng ID ổn định để phân định. Tổng dự kiến giả định lập đủ hóa đơn trong các kỳ được giảm.
- Chỉ chương trình đã duyệt và đang trong thời hạn tiếp nhận mới nhận yêu cầu. Người thuê thấy mức giảm trước khi gửi. Backend đối chiếu lại chương trình, phiên bản, giá và số kỳ. Sau khi chủ trọ chấp nhận yêu cầu, việc chương trình hết hạn hoặc bị chỉnh sửa không làm đổi điều kiện đã xác nhận. Giá khi lập hợp đồng phải khớp với giá gốc của điều khoản đã lưu.
- Hóa đơn giảm riêng tiền thuê và giữ nguyên cách tính điện, nước và các khoản khác. Khi ngoài số kỳ cam kết, tiền thuê trở về giá hợp đồng. Hệ thống giữ giới hạn một hóa đơn mỗi phòng mỗi tháng và một cam kết mỗi hợp đồng.

## Schema và dữ liệu cũ

Hai cột số kỳ mặc định là 1. Điều kiện chụp lại chỉ ghi cho yêu cầu mới, giữ nguyên lịch sử cũ. Migration giữ khóa chính theo hóa đơn và ràng buộc duy nhất phòng/kỳ hiện có, thay chỉ mục duy nhất theo cam kết bằng chỉ mục tra cứu. Trigger đối chiếu hóa đơn với đúng hợp đồng, đúng tháng và đúng số tiền cam kết, đồng thời bảo vệ điều khoản đã chốt và chi tiết giảm của hóa đơn đã phát hành. SQL không cập nhật bản ghi hóa đơn.

## Nghiệm thu sau phê duyệt

1. Trên bản sao QA độc lập, xác minh 20 migration và dữ liệu, sao lưu rồi áp dụng đề xuất. Kiểm tra tính tương thích của các hóa đơn và điều khoản lịch sử.
2. Duyệt chương trình ba kỳ trên Admin Web kết nối Backend QA. Chọn chương trình có tổng mức giảm cao nhất, gửi yêu cầu, chủ trọ chấp nhận rồi lập hợp đồng. Tắt hoặc cho chương trình hết hạn để xác minh cam kết giữ nguyên.
3. Lập hóa đơn đủ ba kỳ và kỳ thứ tư. Gửi lặp và tạo hóa đơn với người ở cùng để kiểm tra chống trùng. So sánh hóa đơn cũ, tiền thuê hợp đồng, điện nước và số tiền phải thu.

Triển khai chính cần phê duyệt riêng. Nếu đã phát sinh cam kết nhiều kỳ, giữ logic tính hóa đơn tương thích trong mọi phương án quay lui. Có thể ngừng tiếp nhận mới và giữ chế độ thanh toán. Khôi phục ràng buộc một hóa đơn trên mỗi cam kết hoặc dùng Backend cũ để lập hóa đơn sẽ không còn phù hợp sau thời điểm đó.
