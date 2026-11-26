# TroHome · Đối chiếu chức năng Mobile

Đối chiếu ngày 25/11/2026 với Git 26dbb31 và 1625d0c, bản ma trận 15/11 trong Thùng rác, quy tắc nghiệp vụ, báo cáo QA NV-01/DI-01 và API hiện tại. Phạm vi gồm các màn bị ảnh hưởng.

| Màn và chức năng | Trước khi sửa | Nguyên nhân | Kết quả |
| --- | --- | --- | --- |
| Chủ trọ · Hợp đồng | Danh sách hợp đồng có sẵn | Chỉ có hàng cho hợp đồng trả về, không có phòng trống | Nhóm phòng theo khu, tìm theo phòng/khu/người thuê, lọc theo trạng thái và mở chi tiết. |
| Chủ trọ · Ghi nhận ký | NV-01 có trong chi tiết; ít lối vào | Cần đi qua hợp đồng | Nút ghi nhận nằm dưới phòng đã chọn khi NV-01 trả đủ điều kiện. Lịch sử và phản hồi vẫn đọc từ NV-01. |
| Người thuê · Hợp đồng | Danh sách cá nhân có sẵn; phản hồi nằm sâu trong chi tiết | Lối vào chỉ nổi bật ở một số trạng thái | Lọc đúng tài khoản, hiển thị trạng thái ký và hai nút phản hồi khi API cho phép. Giữ luồng gia hạn và bàn giao theo hợp đồng 5B. |
| Dashboard và Quản lý · Quảng cáo | Màn chương trình và DI-01 đã có | Lối vào biến mất nếu chưa đọc được cờ; trình sửa chưa xem trước | Có lối vào ở cả hai màn. Trình sửa chọn tin đủ điều kiện, xem trước, lưu nháp, gửi duyệt và giữ lịch sử. Tiếp tục dùng tạm dừng, tiếp tục và kết thúc theo thời hạn hiện có. |
| Trang chủ người thuê · Quảng cáo | Banner lấy ưu đãi hợp lệ từ API | Phụ thuộc trạng thái công khai và cờ Backend | Giữ banner thật và lọc thời hạn; tăng khả năng đọc được cờ sau lỗi mạng tạm thời. |
| Phòng của tôi · Sửa chữa | Có mô tả và lịch sử trong màn chi tiết chung | Nằm sâu và phụ thuộc dữ liệu hợp đồng đã tải | Ô dịch vụ riêng, tiêu đề và mô tả, liên kết ảnh HTTPS tùy chọn, lịch sử theo phòng và thao tác hủy hiện có. Giữ quyền gửi của người đứng tên. |
| Phòng của tôi · Đánh giá | Đánh giá cá nhân gắn hợp đồng đã kết thúc; nhánh công khai dùng roomId từ tin | Phòng đang thuê thường không còn công khai nên API khách không trả đánh giá | Người đang ở đọc đánh giá hiện có qua API giới hạn thành viên. Người có hợp đồng đã kết thúc mở mục đánh giá ở tab Hợp đồng. Dữ liệu ghi dùng contractId như cũ. |
| Phòng của tôi · Thành viên, sức chứa, mã mời, báo chuyển đi | Các component đã có | Hiện ở nhiều vị trí và dùng chung màn phòng | Hai ô dịch vụ riêng, dùng đúng API thành viên/mã mời và báo chuyển đi. Chủ trọ vẫn xác nhận theo quy trình cũ. |
| Phòng của tôi · Hóa đơn, liên hệ, lịch sử | Hóa đơn và yêu cầu đã có màn riêng | Thiếu đường dẫn theo phòng, số chủ trọ chưa hiển thị ở màn đang thuê | Lọc hóa đơn theo phòng và tài khoản, mở chi tiết chi phí cùng trạng thái thanh toán. Dùng số liên hệ đã công khai; mở lịch sử sửa chữa, thuê, lịch hẹn và báo chuyển đi. |
| Chi tiết tin công khai | Hình ảnh, giá, tiện nghi, đánh giá công khai, lưu, liên hệ, đăng ký thuê có sẵn | Dễ nhầm roomId với listingId khi dùng chung lối vào | Giữ route tin công khai và các thao tác hiện có. Trang phòng đang thuê dùng route riêng và xác minh lưu trú trước khi tải. |

Chưa có luồng tải tệp ảnh sửa chữa từ thư viện điện thoại trong các phiên bản đã rà. API hiện nhận liên kết ảnh. Đánh giá mới chỉ được phép sau khi hợp đồng đứng tên kết thúc. Chưa xác định nút bánh răng nổi trên iPhone từ mã nguồn; nút Cài đặt tìm thấy nằm trong lưới quản lý. Nghiệm thu iPhone do chủ dự án xác nhận.

## Kết quả QA

- 7 ca Mobile và 5 ca API liên quan đạt. TypeScript và lint của phạm vi sửa đạt.
- PostgreSQL QA cổng 55432 giữ đủ 18 migration. Kiểm tra chỉ đọc xác nhận thành viên đang ở xem được đánh giá và tài khoản ngoài phòng bị từ chối. API công khai trả hai chương trình đủ điều kiện tại thời điểm kiểm tra.
- Expo Go `exp://192.168.0.118:8136`, [Admin Web QA](http://192.168.0.118:41936/qa-admin/) và [Backend QA](http://192.168.0.118:41936/api/health). Bundle iOS đã được kiểm tra địa chỉ API và route phòng đang thuê. Nghiệm thu trên iPhone đang chờ.
