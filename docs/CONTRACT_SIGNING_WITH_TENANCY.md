# Xác nhận ký khi phòng chỉ có hồ sơ lưu trú

NV-01 hiện gắn bản xác nhận với một Contract và cặp bên ký đã xác định. Tenancy xác nhận quan hệ ở phòng. Một phòng có thể có nhiều người ở, nên việc đứng tên ký phải được xác định riêng.

Đề xuất lưu một hồ sơ xác nhận ký ngoài ứng dụng độc lập với Contract, gồm Tenancy, phòng, chủ trọ và tài khoản người thuê được đề nghị xác nhận. Chủ trọ chọn đúng người thực sự ký trong danh sách người đang ở. Người được chọn phải xác nhận trên tài khoản của mình. Mỗi bên có thể gửi trực tiếp Đã ký hoặc Chưa ký. Trạng thái tổng hợp chỉ là Đã ký – Có hiệu lực sau khi cả hai cùng chọn Đã ký cho đúng hồ sơ.

Mỗi thay đổi tạo sự kiện bất biến với bên thực hiện, thời điểm, lựa chọn và phiên bản. Backend kiểm tra quyền sở hữu, lượt lưu trú còn hiệu lực, phiên bản và mã thao tác trong giao dịch. Khi đổi người thuê hoặc chủ trọ, giữ lịch sử cũ và chặn việc tái sử dụng xác nhận trước đó. Nếu người ở cùng cũng là người ký, tạo hồ sơ riêng cho người đó.

Hồ sơ xác nhận chỉ phục vụ quản lý việc ký văn bản bên ngoài. Thao tác này không lập Contract, hóa đơn hoặc thanh toán. Cần phê duyệt thiết kế dữ liệu và migration riêng trước khi triển khai.

## Phạm vi bản ứng viên

- Chủ trọ chọn đúng người ký nếu studio/phòng chỉ có hồ sơ lưu trú. Việc chọn người ký chưa ghi nhận lựa chọn của bên nào. Nếu người thuê đã đứng tên một hợp đồng còn hiệu lực và có lượt lưu trú tương ứng, họ có thể bắt đầu xác nhận trực tiếp. Người ở cùng chỉ tham gia sau khi được xác định rõ là bên ký.
- Khi cờ mới được bật và schema sẵn sàng, API cũ của NV-01 chuyển sang đọc lịch sử. Các xác nhận cũ vẫn tra được từ chi tiết hợp đồng. Bản mới bắt đầu trạng thái theo hồ sơ lưu trú. Không tự suy luận kết quả ký của một hồ sơ mới từ hồ sơ NV-01 cũ.
- Bản dự thảo migration 20 chỉ thêm hai bảng, chỉ mục, khóa ngoại và trigger. Không điền lại dữ liệu cũ. API dùng SQL tham số hóa với Prisma Client hiện có. Migration phải chạy trên bản sao QA độc lập và kiểm tra ràng buộc trước khi xin duyệt triển khai chính. [SQL đề xuất](6a24b3-drafts/20-tenancy-signing.proposed.sql)
- Nếu phải quay lui, tắt `TENANCY_SIGNING_ENABLED` và giữ hai bảng lịch sử. Trước khi bật lại, đối chiếu các xác nhận ghi theo luồng NV-01 trong thời gian quay lui nếu có. Chức năng quảng cáo và Admin Web có thể dùng cùng bản Backend ứng viên dù cờ xác nhận mới đang tắt.
