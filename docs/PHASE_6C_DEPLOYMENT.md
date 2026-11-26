# TroHome 6C – Triển khai và quay lui

Ứng viên gồm build Backend, Prisma Client V22, build Admin Web cùng máy chủ tĩnh, và ba tệp cập nhật cho Mobile. Bản phát hành dùng nguyên schema V22. Cần phê duyệt chính thức trước khi đổi tiến trình bản chính.

## Chuẩn bị và triển khai

1. Đối chiếu SHA-256 của ZIP với file sidecar. Giải nén vào thư mục riêng, kiểm tra toàn bộ `SHA256.txt`, kiểm tra hash các tệp Mobile hiện hành trong `MOBILE_BASELINE_SHA256.txt`. Dừng nếu bản chính đã thay đổi từ lúc đóng gói.
2. Xác nhận bản đang vận hành là V22 ở Backend `3001`, Admin Web `5173`, Metro `8137`, PostgreSQL `127.0.0.1:5432/trohome_db`. Kiểm tra đủ 22 bản ghi migration hoàn thành. Ghi trạng thái task, tiến trình, file cấu hình và cờ tính năng qua health. Chỉ hiển thị dữ liệu đã lọc bí mật khi lưu bằng chứng.
3. Chọn khoảng bảo trì. Tạo dump mới từ database chính bằng quyền đọc, kiểm tra SHA-256 và thực hiện phục hồi trên PostgreSQL độc lập theo quy trình đã thử. Sao lưu gói Backend, Prisma Client, Admin Web, đúng ba tệp Mobile, Scheduled Task và cấu hình đang phục vụ. Bảo vệ các bản sao lưu có dữ liệu cá nhân hoặc bí mật.
4. Kiểm tra danh tính PID, đường dẫn ứng dụng và cơ chế khởi động trước khi dừng từng tiến trình TroHome. Dùng build `backend/dist`, `backend/client` và shim của ứng viên trong thư mục chạy tách biệt, giữ JWT hiện hành và mọi cấu hình bảo mật. Nạp lại bằng cơ chế Scheduled Task đã lưu. Không có bước migration trong gói.
5. Dùng `admin-web/dist` và `admin-web/serve-main.cjs` của ứng viên, giữ Admin Web bind loopback `127.0.0.1:5173` và chuyển tiếp `/api` về Backend `127.0.0.1:3001`. Áp dụng đúng ba tệp dưới `source/mobile` khi Metro chính đã dừng. Khởi động Metro chính với cấu hình API chính và Wi-Fi đang hoạt động, giữ cổng `8137`.
6. Kiểm tra build ID, health 200 và đúng flags trên Backend, kiểm tra Admin Web phục vụ asset có CSP và `/api/health` trỏ về bản chính. Xác nhận địa chỉ Wi-Fi tại thời điểm triển khai. Kiểm tra cả `launchAsset.url` trong manifest iOS và API URL trong bundle Mobile dùng đúng IPv4 hiện hành. Kiểm tra Safari trên iPhone truy cập health trước khi quét QR. Kiểm tra chức năng quản trị và tra cứu bằng phiên đã được phép. Các ca khóa, xóa, báo thanh toán và ghi dữ liệu thử chạy ở QA.
7. Xác nhận PostgreSQL vẫn có đúng 22 bản ghi migration, các trigger của khuyến mãi và chi phí vẫn hoạt động, và không có tiến trình TroHome chính bị trùng. Lưu kết quả health và thời điểm kiểm tra. Nếu cần nghiệm thu khởi động nguội, thực hiện theo phiên bảo trì đã được duyệt và kiểm tra Scheduled Task sau khi đăng nhập Windows.

## Quay lui

Khi health không về 200, lệch build/cấu hình, có lỗi phân quyền hoặc hồi quy nghiêm trọng, ngừng cho phiên ứng viên nhận thêm yêu cầu. Khôi phục bản V22 của Backend, Admin Web, ba tệp Mobile và cấu hình Scheduled Task đã sao lưu. Khởi động lại đúng tiến trình, kiểm tra các cổng, health và kết nối Mobile. JWT tiếp tục dùng khóa hiện hành. Không phục hồi dump đè lên database đang có giao dịch mới. Nếu phát hiện lỗi dữ liệu, giữ nguyên bản ghi, sao lưu trạng thái hiện thời và xin phê duyệt phương án đối soát trước khi thực hiện bất kỳ thao tác dữ liệu nào.

## Khi Wi-Fi thay đổi

Script `scripts/start-main-expo.ps1` lấy IPv4 từ adapter Wi-Fi vật lý ở mỗi lần chạy. Địa chỉ đó được dùng cho cả manifest Metro và API chính cổng `3001`. Khi IPv4 thay đổi, dừng đúng Metro đang phục vụ cổng `8137`, khởi động lại bằng script với build ID đang triển khai và kiểm tra manifest iOS, bundle và health trước khi tạo QR mới. Backend và Admin Web tiếp tục chạy ở cổng hiện hành. Expo nhúng biến cấu hình lúc tạo bundle, nên QR cũ chỉ có hiệu lực nếu địa chỉ vẫn truy cập được. [Biến môi trường trong Expo](https://docs.expo.dev/guides/environment-variables/)
