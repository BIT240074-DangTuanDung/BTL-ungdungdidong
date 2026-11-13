# Báo cáo chi tiết ứng dụng TroHome

**Đề tài:** Xây dựng ứng dụng tìm kiếm và quản lý nhà trọ TroHome  
**Ngày cập nhật:** 13/11/2026  
**Mục đích:** Mô tả bài toán, chức năng, kiến trúc, luồng nghiệp vụ, kiểm tra chất lượng và giới hạn hiện tại để dùng khi hoàn thiện hồ sơ hoặc thuyết trình đồ án.

## 1. Tóm tắt dự án

TroHome là ứng dụng hỗ trợ người thuê tìm phòng và giúp chủ trọ quản lý hoạt động cho thuê trên cùng một hệ thống. Người xem có thể tìm kiếm tin phòng và gửi yêu cầu liên hệ; người thuê có tài khoản có thể theo dõi phòng đang ở, hóa đơn và lịch sử thanh toán; chủ trọ quản lý khu trọ, phòng, người thuê, hợp đồng, hóa đơn, yêu cầu và doanh thu. Quản trị viên theo dõi người dùng, tài khoản chủ trọ, tin đăng và báo cáo.

Hệ thống gồm ứng dụng Expo/React Native, backend API và PostgreSQL, cùng website quản trị riêng. Giao diện ứng dụng và website quản trị sử dụng font Roboto. Nghiệp vụ thanh toán hiện tập trung vào tiền mặt do chủ trọ xác nhận; ứng dụng chưa tích hợp cổng thanh toán trực tuyến.

## 2. Bài toán và mục tiêu

### 2.1 Bài toán

Thông tin phòng, người thuê, tiền phòng và việc sửa chữa thường được lưu rời rạc qua giấy tờ hoặc tin nhắn. Điều này làm người thuê khó đối chiếu các khoản đã đóng, còn chủ trọ có thể bỏ sót yêu cầu, hóa đơn đến hạn hoặc thay đổi cư dân. TroHome gom các dữ liệu và thao tác chính vào một hệ thống có phân quyền.

### 2.2 Mục tiêu

- Giúp người muốn thuê tra cứu phòng và gửi thông tin liên hệ nhanh.
- Cho phép chủ trọ tạo tài khoản mới, đăng ký quy mô khu trọ và tự tạo phòng trong giới hạn đó.
- Liên kết người thuê với phòng thông qua mã mời và bước xác nhận của chủ trọ.
- Quản lý hợp đồng, hóa đơn, khoản thu tiền mặt và thống kê theo thời gian.
- Ghi nhận yêu cầu sửa chữa, đề nghị chuyển đi và thông báo liên quan đến hoạt động thuê trọ.
- Cung cấp trang quản trị để theo dõi tài khoản, tin đăng và nội dung cần xử lý.

## 3. Người dùng và quyền hạn

| Vai trò | Quyền và chức năng chính |
|---|---|
| Khách xem tin | Tìm kiếm, lọc phòng, xem thông tin công khai và gửi yêu cầu thuê với tên, số điện thoại, lời nhắn. |
| Người thuê | Đăng ký bằng mã mời, chờ chủ trọ xác nhận vào ở, xem phòng đang thuê, hóa đơn và lịch sử thanh toán; gửi yêu cầu sửa chữa hoặc đề nghị chuyển đi. |
| Chủ trọ | Tạo khu trọ và giới hạn số phòng, thêm/sửa phòng, quản lý ảnh, tin đăng, mã mời, yêu cầu thuê, cư dân, hợp đồng, hóa đơn, xác nhận tiền mặt và thống kê. |
| Quản trị viên | Quản lý tài khoản và trạng thái chủ trọ, tin đăng, báo cáo vi phạm và hoạt động quản trị. Admin không duyệt trước việc đăng ký chủ trọ theo luồng hiện tại. |

## 4. Chức năng theo phân hệ

### 4.1 Tài khoản và xác thực

Ứng dụng có đăng ký, đăng nhập, đăng xuất, xác minh email và luồng đặt lại mật khẩu. Tên đăng nhập dùng riêng để đăng nhập; email phục vụ xác minh và khôi phục tài khoản. Mật khẩu được xử lý ở backend, không dùng dữ liệu nhập ở giao diện làm quyền hạn. Việc gửi email xác minh/đặt lại cần backend được cấu hình dịch vụ email.

Chủ trọ đăng ký địa chỉ khu trọ và số phòng đăng ký. Tài khoản sử dụng được ngay, khu trọ ban đầu chưa có phòng. Chủ trọ tạo từng phòng sau đăng nhập và không thể tạo vượt hạn mức đã đăng ký.

Người thuê đăng ký bằng mã mời của chủ trọ và chọn đúng khu trọ. Gửi yêu cầu không tự động cho phép vào ở: chủ trọ cần xác nhận trước khi hệ thống ghi nhận mối liên kết cư trú.

### 4.2 Khám phá tin và yêu cầu thuê

Khách có thể tìm và lọc phòng theo thông tin tin đăng, mở chi tiết phòng, xem khu trọ/chủ trọ và gửi yêu cầu thuê. Biểu mẫu yêu cầu thu thập thông tin liên hệ cơ bản để chủ trọ liên hệ sắp xếp thời gian xem phòng. Yêu cầu được gửi đến phần quản lý yêu cầu của chủ trọ; đây là yêu cầu liên hệ ban đầu, chưa đồng nghĩa với hợp đồng thuê.

### 4.3 Quản lý khu trọ và phòng

Chủ trọ quản lý thông tin khu trọ và các phòng thuộc quyền sở hữu tài khoản. Thông tin phòng gồm mã/số phòng, giá, diện tích, tầng, sức chứa, trạng thái, mô tả và tiện ích. Chủ trọ có thể tải ảnh phòng lên, cập nhật tin và quản lý trạng thái phòng. Phòng được sắp xếp theo mã/số để dễ kiểm soát.

### 4.4 Mã mời và cư trú

Chủ trọ phát mã mời gắn với phòng. Người thuê đăng ký hoặc nhận lời mời bằng mã; chủ trọ xem yêu cầu và xác nhận. Sau xác nhận, người thuê được liên kết với phòng và có thể xem thông tin thuê phù hợp với tài khoản của mình.

Trong trường hợp nhiều người ở chung, thành viên có thể gửi đề nghị chuyển đi và nêu rõ người rời phòng. Chủ trọ xem yêu cầu rồi xử lý để cập nhật danh sách cư dân. Thao tác kết thúc cư trú cần cập nhật trạng thái liên quan để tránh thành viên đã chuyển đi tiếp tục xuất hiện là đang ở.

### 4.5 Hợp đồng, hóa đơn và thanh toán tiền mặt

Chủ trọ tạo hợp đồng cho người thuê và phòng, sau đó lập hóa đơn theo kỳ. Hóa đơn có thể tổng hợp tiền phòng và các khoản phí như điện, nước, khoản khác theo dữ liệu ghi nhận. Người thuê xem hóa đơn và có thể báo đã giao tiền mặt. Chủ trọ xác nhận đã nhận tiền; trạng thái hóa đơn/thanh toán được cập nhật để hai bên đối chiếu.

Thống kê thu tiền dựa trên các khoản đã xác nhận, có thể xem theo tháng. Người thuê có lịch sử để đối chiếu những khoản đã báo hoặc đã được chủ trọ xác nhận. Hệ thống hiện không xử lý chuyển khoản, ví điện tử, đối soát ngân hàng hoặc trả tiền tự động.

### 4.6 Yêu cầu, thông báo và quản trị

- Người thuê gửi yêu cầu sửa chữa để chủ trọ tiếp nhận và cập nhật xử lý.
- Người thuê gửi yêu cầu chuyển đi khi một thành viên rời khỏi phòng chung.
- Ứng dụng lưu thông báo trong hệ thống để các vai trò xem lại công việc liên quan.
- Trang quản trị cung cấp công cụ quản lý tài khoản, chủ trọ, tin đăng và báo cáo.

## 5. Luồng nghiệp vụ tiêu biểu

### 5.1 Tạo khu trọ mới

1. Chủ trọ đăng ký tài khoản và nhập thông tin liên hệ, địa chỉ khu trọ, số phòng tối đa.
2. Backend xác thực dữ liệu, tạo tài khoản và hồ sơ khu trọ thuộc chủ trọ đó.
3. Hệ thống không tạo phòng mẫu có sẵn.
4. Chủ trọ chủ động thêm phòng; backend kiểm tra hạn mức trước khi lưu.

### 5.2 Từ tìm phòng đến gửi yêu cầu liên hệ

1. Khách mở danh sách tin và lọc theo nhu cầu.
2. Khách xem chi tiết một tin đang được đăng.
3. Khách nhập tên, số điện thoại và nội dung cần trao đổi.
4. Backend lưu yêu cầu gắn với tin/chủ trọ tương ứng.
5. Chủ trọ xem yêu cầu và liên hệ để sắp xếp bước xem phòng.

### 5.3 Từ mã mời đến phòng đang thuê

1. Chủ trọ chọn phòng và tạo mã mời.
2. Người thuê nhập mã, đăng ký tài khoản và chọn khu trọ liên quan.
3. Hệ thống kiểm tra mã, phòng, chủ trọ và điều kiện sử dụng.
4. Chủ trọ xác nhận yêu cầu vào ở.
5. Người thuê đăng nhập để xem thông tin phòng được liên kết với mình.

### 5.4 Từ hóa đơn đến xác nhận tiền mặt

1. Chủ trọ lập hóa đơn cho kỳ thuê và ghi các khoản phí.
2. Người thuê xem hóa đơn, giao tiền mặt và báo đã thanh toán.
3. Chủ trọ kiểm tra thực tế rồi xác nhận đã nhận tiền.
4. Hệ thống cập nhật trạng thái thanh toán/hóa đơn và lưu thời điểm xác nhận.
5. Số liệu đã xác nhận được dùng cho lịch sử và thống kê doanh thu.

## 6. Kiến trúc kỹ thuật

```text
Ứng dụng Expo / React Native ─┐
                              ├── REST API (Express / TypeScript) ── Prisma ── PostgreSQL
Website quản trị (React/Vite) ┘
```

- **Ứng dụng:** Expo SDK 58, React Native, TypeScript và Expo Router; hỗ trợ giao diện di động và web.
- **Backend:** Node.js, Express và TypeScript; cung cấp API, xác thực, phân quyền và xử lý nghiệp vụ.
- **Truy cập dữ liệu:** Prisma ORM và PostgreSQL; migration quản lý thay đổi cấu trúc dữ liệu.
- **Quản trị web:** React và Vite, sử dụng API backend.
- **Font:** Roboto được nạp cục bộ với các độ đậm 400, 500, 600 và 700 trên ứng dụng và trang quản trị.

Phân lớp này giúp giao diện không thao tác trực tiếp cơ sở dữ liệu. Backend là nơi kiểm tra dữ liệu và quyền truy cập trước khi đọc/ghi. Cấu hình phát triển có thể chạy API tại cổng 3001; khi dùng Expo Go trên điện thoại, điện thoại và máy tính cần kết nối được với nhau qua mạng.

## 7. Dữ liệu chính

Cơ sở dữ liệu mô hình hóa các nhóm dữ liệu sau:

- **Tài khoản và phân quyền:** người dùng, vai trò, trạng thái, hồ sơ chủ trọ.
- **Tài sản cho thuê:** khu trọ, phòng, tiện ích, ảnh và tin đăng.
- **Quan hệ thuê:** người thuê, lời mời, yêu cầu vào ở, lượt cư trú và yêu cầu rời phòng.
- **Thỏa thuận và công nợ:** hợp đồng, hóa đơn, chi tiết khoản phí, thanh toán và lý do chậm thanh toán.
- **Vận hành:** yêu cầu sửa chữa, thông báo, báo cáo và nhật ký quản trị.

Các quan hệ giữa tài khoản, khu trọ, phòng, người thuê, hợp đồng và hóa đơn cho phép xác định dữ liệu thuộc ai. API cần kiểm tra quyền sở hữu trước khi chủ trọ đọc/sửa tài nguyên và chỉ trả thông tin cư trú thuộc người thuê đang đăng nhập.

## 8. Bảo mật và độ tin cậy

Các biện pháp cần có/được sử dụng trong thiết kế hiện tại gồm xác thực phiên đăng nhập, phân quyền theo vai trò, kiểm tra dữ liệu đầu vào, giới hạn truy cập tài nguyên theo chủ sở hữu và lưu mật khẩu dạng băm ở backend. Các thao tác quan trọng như xác nhận thanh toán, xử lý yêu cầu vào ở hoặc rời phòng cần được thực hiện ở API để tránh tin vào trạng thái do giao diện gửi.

Khi trình diễn, cần dùng dữ liệu giả lập. Không đưa mật khẩu PostgreSQL, token, email cá nhân hoặc thông tin người thuê thật vào báo cáo hay ảnh chụp công khai. Kiểm thử có thay đổi dữ liệu nên dùng cơ sở dữ liệu thử nghiệm riêng.

## 9. Kiểm tra chất lượng

Các lệnh kiểm tra chính trong dự án:

```bash
npx expo lint
npx tsc --noEmit
npm --prefix backend run lint
npm --prefix backend run typecheck
npm --prefix backend test
npm --prefix admin-web run build
```

Ở lần cập nhật font Roboto ngày 13/11/2026, `npx expo lint`, `npx tsc --noEmit` và `npm --prefix admin-web run build` hoàn tất thành công. Các kiểm thử backend và tích hợp được mô tả trong tài liệu dự án; cần chạy lại toàn bộ trên đúng môi trường trình diễn nếu báo cáo dùng làm biên bản nghiệm thu.

Kiểm tra tĩnh và build giúp phát hiện lỗi cú pháp, kiểu dữ liệu và đóng gói; chúng không thay thế việc chạy ứng dụng trên điện thoại, xác nhận luồng mạng thật, email thực tế hoặc kiểm tra nghiệp vụ trên PostgreSQL.

## 10. Giới hạn hiện tại

- Chưa có cổng thanh toán trực tuyến; thanh toán đang là tiền mặt và cần chủ trọ xác nhận.
- Thông báo trong ứng dụng chưa đồng nghĩa với thông báo đẩy trên điện thoại.
- Email xác minh và đặt lại mật khẩu cần cấu hình dịch vụ email.
- Expo Go và backend chạy trên máy tính là môi trường phát triển; triển khai cho người dùng thật cần máy chủ công khai, HTTPS, cấu hình bảo mật và quy trình phát hành.
- Cần kiểm thử end-to-end trên thiết bị với tài khoản và cơ sở dữ liệu thử nghiệm trước buổi trình diễn.
- Cần bảo đảm dữ liệu phòng, hợp đồng và cư trú luôn chuyển trạng thái nhất quán khi người thuê vào ở hoặc rời đi.

## 11. Hướng phát triển

1. Hoàn thiện bộ kiểm thử end-to-end cho các luồng đăng ký, mã mời, xác nhận vào ở, hợp đồng, hóa đơn và rời phòng.
2. Bổ sung nhắc hạn tự động và thông báo đẩy khi có nhu cầu vận hành.
3. Bổ sung thanh toán điện tử sau khi xác định nhà cung cấp, phí, đối soát và quy trình hoàn tiền.
4. Thêm báo cáo chi tiết theo khu trọ, phòng, kỳ hóa đơn, khoản thu và công nợ.
5. Hoàn thiện quản lý ảnh, quy định kích thước/tối ưu ảnh và hiển thị trạng thái tải lên rõ ràng.
6. Chuẩn bị triển khai máy chủ, HTTPS, sao lưu và giám sát khi chuyển từ đồ án sang sử dụng thực tế.

## 12. Kịch bản thuyết trình đề xuất

1. Giới thiệu bài toán và vai trò người dùng.
2. Cho khách tìm phòng, mở tin và gửi yêu cầu liên hệ.
3. Đăng ký chủ trọ mới, chỉ ra khu trọ trống và giới hạn số phòng.
4. Tạo phòng, tạo tin và phát mã mời.
5. Đăng nhập người thuê, gửi yêu cầu vào ở và xác nhận bằng tài khoản chủ trọ.
6. Tạo hợp đồng/hóa đơn, báo đã giao tiền mặt, xác nhận và đối chiếu thống kê.
7. Kết thúc bằng trang quản trị, các giới hạn hiện tại và hướng phát triển.

## 13. Kết luận

TroHome đã tổ chức được các nghiệp vụ trọng tâm quanh việc tìm phòng, quản lý khu trọ và người thuê, lập hóa đơn, ghi nhận tiền mặt và theo dõi hoạt động. Kiến trúc tách ứng dụng, API và cơ sở dữ liệu tạo nền tảng để mở rộng. Để đánh giá mức sẵn sàng sử dụng, cần tiếp tục kiểm chứng toàn bộ luồng trên môi trường triển khai và hoàn thiện các giới hạn về thanh toán trực tuyến, thông báo đẩy, email và vận hành sản xuất.

---

**Ghi chú khi nộp:** Thay ngày cập nhật bằng ngày nộp thực tế; bổ sung tên sinh viên, lớp, giảng viên hướng dẫn và ảnh chụp màn hình từ phiên bản đang chạy. Chỉ ghi kết quả kiểm thử mà bạn đã chạy lại trên đúng môi trường sử dụng.
