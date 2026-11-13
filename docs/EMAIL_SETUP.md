# Email đặt lại mật khẩu và xác minh tài khoản

Backend đã có luồng tạo token ngẫu nhiên, chỉ lưu hash, hết hạn sau 30 phút, dùng một lần và thu hồi phiên đăng nhập sau khi đặt lại mật khẩu. Email chỉ gửi khi có cấu hình Resend hợp lệ.

## Cấu hình Resend

1. Tạo tài khoản Resend và API key chỉ có quyền gửi email.
2. Thêm một tên miền gửi trong Resend và hoàn tất các bản ghi DNS xác minh.
3. Trong `backend/.env`, đặt `RESEND_API_KEY`, `RESEND_FROM_EMAIL` (ví dụ `TroHome <no-reply@tenmiencuaban.vn>`) và `APP_LINK_BASE=hethongquanlytro://`.
4. Khởi động lại backend. Không đưa API key vào Expo, `.env` của ứng dụng di động, Git hoặc ảnh chụp.
5. Đăng ký tài khoản bằng email thật, mở liên kết xác minh; sau đó thử “Quên mật khẩu”.

Gói miễn phí hiện được Resend niêm yết là 3.000 email mỗi tháng và tối đa 100 email mỗi ngày; hạn mức có thể thay đổi. [Bảng giá Resend](https://resend.com/pricing?product=marketing). Resend gửi qua REST API từ backend; khóa gửi chỉ nằm phía máy chủ. [API gửi email Resend](https://resend.com/aws-lambda).

Nếu thiếu `RESEND_API_KEY` hoặc `RESEND_FROM_EMAIL`, backend không giả vờ gửi email: yêu cầu quên mật khẩu trả về trạng thái cấu hình email chưa sẵn sàng. Tài khoản có thể được tạo, nhưng cần cấu hình Resend rồi gửi lại email xác minh từ trang tài khoản.
