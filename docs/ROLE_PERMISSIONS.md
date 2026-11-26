# TroHome · Quyền theo vai trò

Ma trận cho ba [quyết định đã duyệt](BUSINESS_DECISIONS.md). Với thao tác riêng tư, Backend lấy danh tính và vai trò từ phiên hợp lệ, kiểm tra tài khoản đang hoạt động và quan hệ sở hữu từ dữ liệu máy chủ. Trạng thái hiển thị trên Mobile/Admin Web chỉ hướng dẫn thao tác.

| Hành động | Tác nhân được phép | Điều kiện Backend trước khi đọc hoặc ghi |
|---|---|---|
| Tìm và xem phòng công khai | Khách và người dùng, kể cả Tenant chưa liên kết | Áp dụng điều kiện tin được công khai; không yêu cầu mã mời hoặc lưu trú. |
| Đăng ký chủ trọ | Người đăng ký | Server tạo hồ sơ mới ở PENDING; người đăng ký không tự cấp trạng thái. |
| Duyệt hoặc từ chối hồ sơ | Admin | Kiểm tra vai trò admin, trạng thái nguồn và tính hiện hành của quyết định. Lưu người, thời gian, lý do; chủ không tự duyệt. |
| Đăng tin công khai / hành động cần xác minh | Landlord (host) đã APPROVED | Kiểm tra trạng thái hồ sơ hiện thời và quyền sở hữu tài nguyên. Với tin, áp dụng thêm quy trình kiểm duyệt tin. Từ chối PENDING, REJECTED, SUSPENDED kể cả khi gọi API trực tiếp. |
| Tạo, liệt kê hoặc quản lý lời mời của phòng | Landlord sở hữu phòng | Đối chiếu chủ của phòng và chủ của lời mời. Danh sách lọc theo chủ đăng nhập. |
| Nhập mã, xem trạng thái yêu cầu của mình | Tenant dùng tài khoản cá nhân | Kiểm tra mã đúng phòng, còn hạn, còn mở và gắn yêu cầu với tenant trong phiên. Người thuê không được sửa mã hay quyết định yêu cầu. |
| Duyệt hoặc từ chối yêu cầu liên kết | Landlord sở hữu phòng của lời mời | Yêu cầu phải còn ở trạng thái thích hợp; chỉ duyệt yêu cầu còn hiệu lực. Kiểm tra và tạo lưu trú một lần. Cấm xem hoặc xử lý chéo chủ. |
| Ghi quá hạn và phát cảnh báo | Tác vụ hệ thống | Kiểm tra ngày, trạng thái hóa đơn và khoản trả liên quan; gửi đúng chủ, ghi tác nhân hệ thống. Quyền của job dừng ở theo dõi, cảnh báo và lịch sử. |
| Kiểm tra nợ và quyết định xử lý | Landlord sở hữu phòng gắn với hóa đơn | Kiểm tra quyền trên hóa đơn/hợp đồng; ghi người quyết định, thời gian, kết quả. Nếu kết thúc hợp đồng, yêu cầu xác nhận riêng và kiểm tra điều kiện áp dụng. |
| Xem hóa đơn và báo trả của mình | Tenant | Lọc tenantId từ phiên. Báo trả tạo yêu cầu chờ xác nhận; Tenant không tự xác nhận đã thu hoặc nhân danh chủ xử lý cảnh báo. |

**Đối chứng phân quyền.** Dùng hai chủ, hai người thuê, một admin và khách chưa đăng nhập. Thử đúng vai trò nhưng sai chủ, đúng chủ nhưng hồ sơ chưa duyệt, tài khoản bị đình chỉ giữa phiên, và xử lý lặp. Đối chiếu kết quả API, dữ liệu và nhật ký sau từng lần từ chối. Các ca này đang chờ kiểm thử.
