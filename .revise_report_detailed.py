from copy import deepcopy
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile
from lxml import etree as ET

from docx import Document
from docx.enum.text import WD_LINE_SPACING
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Pt, RGBColor
from docx.table import Table
from docx.text.paragraph import Paragraph


ROOT = Path(r"C:\Users\dangt\Hethongquanlytro")
SOURCE = ROOT / "Bao_cao_tong_quan_hien_trang_du_an_TroHome.docx"
OUTPUT = ROOT / ".report_render" / "Bao_cao_tong_quan_hien_trang_du_an_TroHome_chi_tiet.docx"


def safe_paragraphs(container):
    for block in container.iter_inner_content():
        if isinstance(block, Paragraph):
            yield block
        elif isinstance(block, Table):
            for row in block.rows:
                for cell in row.cells:
                    yield from safe_paragraphs(cell)


def replace_text(paragraph, text):
    rpr = deepcopy(paragraph.runs[0]._r.rPr) if paragraph.runs and paragraph.runs[0]._r.rPr is not None else None
    for child in list(paragraph._p):
        if child.tag != qn("w:pPr"):
            paragraph._p.remove(child)
    run = paragraph.add_run(text)
    if rpr is not None:
        run._r.insert(0, rpr)


def insert_after_paragraph(paragraph, text, style="Normal"):
    element = OxmlElement("w:p")
    paragraph._p.addnext(element)
    result = Paragraph(element, paragraph._parent)
    result.style = style
    result.add_run(text)
    return result


def insert_before_paragraph(paragraph, text, style="Normal"):
    element = OxmlElement("w:p")
    paragraph._p.addprevious(element)
    result = Paragraph(element, paragraph._parent)
    result.style = style
    result.add_run(text)
    return result


def insert_before_table(table, text, style="Normal"):
    element = OxmlElement("w:p")
    table._tbl.addprevious(element)
    result = Paragraph(element, table._parent)
    result.style = style
    result.add_run(text)
    return result


def insert_after_table(table, text, style="Normal"):
    element = OxmlElement("w:p")
    table._tbl.addnext(element)
    result = Paragraph(element, table._parent)
    result.style = style
    result.add_run(text)
    return result


def find_paragraph(doc, *, exact=None, starts=None):
    for paragraph in doc.paragraphs:
        text = paragraph.text.strip()
        if exact is not None and text == exact:
            return paragraph
        if starts is not None and text.startswith(starts):
            return paragraph
    raise ValueError(f"Paragraph not found: exact={exact!r}, starts={starts!r}")


def set_heading(doc, old_prefix, new_text, level):
    paragraph = find_paragraph(doc, starts=old_prefix)
    paragraph.style = doc.styles[f"Heading {level}"]
    replace_text(paragraph, new_text)
    paragraph.paragraph_format.page_break_before = False
    return paragraph


def clone_toc_line(template_element, anchor_element, text):
    cloned = deepcopy(template_element)
    anchor_element.addnext(cloned)
    paragraph = Paragraph(cloned, doc)
    replace_text(paragraph, text)
    return paragraph


def set_cell_padding(cell, top=78, start=92, bottom=78, end=92):
    tc_pr = cell._tc.get_or_add_tcPr()
    margins = tc_pr.find(qn("w:tcMar"))
    if margins is None:
        margins = OxmlElement("w:tcMar")
        tc_pr.append(margins)
    for side, value in (("top", top), ("start", start), ("bottom", bottom), ("end", end)):
        node = margins.find(qn(f"w:{side}"))
        if node is None:
            node = OxmlElement(f"w:{side}")
            margins.append(node)
        node.set(qn("w:w"), str(value))
        node.set(qn("w:type"), "dxa")


def set_table_borders(table, color="D7DEE7", size="5"):
    tbl_pr = table._tbl.tblPr
    borders = tbl_pr.find(qn("w:tblBorders"))
    if borders is None:
        borders = OxmlElement("w:tblBorders")
        tbl_pr.append(borders)
    for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
        node = borders.find(qn(f"w:{edge}"))
        if node is None:
            node = OxmlElement(f"w:{edge}")
            borders.append(node)
        node.set(qn("w:val"), "single")
        node.set(qn("w:sz"), size)
        node.set(qn("w:space"), "0")
        node.set(qn("w:color"), color)


def shade_cell(cell, fill):
    tc_pr = cell._tc.get_or_add_tcPr()
    shading = tc_pr.find(qn("w:shd"))
    if shading is None:
        shading = OxmlElement("w:shd")
        tc_pr.append(shading)
    shading.set(qn("w:fill"), fill)
    shading.set(qn("w:val"), "clear")


doc = Document(SOURCE)

# Remove only the standalone brand word from the cover. The project name remains
# in the report body where it identifies the codebase being described.
for paragraph in list(doc.paragraphs):
    if paragraph.text.strip() == "TroHome":
        paragraph._p.getparent().remove(paragraph._p)
        break

# One chapter heading per chapter; former duplicate chapter titles become
# numbered sections inside their existing chapter.
chapter_titles = {
    "CHƯƠNG 1. TỔNG QUAN ĐỀ TÀI": "CHƯƠNG 1. TỔNG QUAN VỀ ĐỀ TÀI",
    "CHƯƠNG 2. YÊU CẦU HỆ THỐNG VÀ TÁC NHÂN": "CHƯƠNG 2. PHÂN TÍCH YÊU CẦU VÀ MÔ HÌNH NGHIỆP VỤ",
    "CHƯƠNG 3. CÔNG NGHỆ SỬ DỤNG": "CHƯƠNG 3. CÔNG NGHỆ VÀ KIẾN TRÚC HỆ THỐNG",
    "CHƯƠNG 4. THIẾT KẾ CƠ SỞ DỮ LIỆU VÀ ERD": "CHƯƠNG 4. THIẾT KẾ CƠ SỞ DỮ LIỆU",
    "CHƯƠNG 5. KẾT QUẢ DEMO ỨNG DỤNG NGƯỜI THUÊ": "CHƯƠNG 5. KẾT QUẢ DEMO CÁC CHỨC NĂNG",
    "CHƯƠNG 6. KIỂM THỬ CHỨC NĂNG VÀ KẾT QUẢ": "CHƯƠNG 6. KIỂM THỬ VÀ ĐÁNH GIÁ",
    "CHƯƠNG 7. KẾT LUẬN VÀ HƯỚNG PHÁT TRIỂN": "CHƯƠNG 7. KẾT LUẬN VÀ HƯỚNG PHÁT TRIỂN",
}
for old, new in chapter_titles.items():
    paragraph = find_paragraph(doc, exact=old)
    paragraph.style = doc.styles["Heading 1"]
    replace_text(paragraph, new)

for old, new in (
    ("CHƯƠNG 1. HỆ THỐNG TƯƠNG TỰ", "1.3 Hệ thống tương tự và hướng tối ưu"),
    ("CHƯƠNG 2. SƠ ĐỒ USE-CASE", "2.3 Tác nhân và sơ đồ use-case"),
    ("CHƯƠNG 3. KIẾN TRÚC, API", "3.2 Kiến trúc tổng thể và luồng dữ liệu"),
    ("CHƯƠNG 5. DEMO CHỦ TRỌ", "5.2 Luồng nghiệp vụ chủ trọ"),
    ("CHƯƠNG 6. KỊCH BẢN KIỂM THỬ HIỆU NĂNG", "6.3 Kiểm thử hiệu năng"),
):
    set_heading(doc, old, new, 2)

# The source material had a second landlord/admin section heading that repeated
# 5.2. Keep the first 5.2 heading and retain Admin Web as its distinct 5.3.
duplicate_52 = find_paragraph(doc, exact="5.2 Luồng chủ trọ và Admin Web")
duplicate_52._p.getparent().remove(duplicate_52._p)

for old, new, level in (
    ("1.3 So sánh phạm vi chức năng", "1.3.1 So sánh nhóm chức năng", 3),
    ("1.4 Điểm tối ưu", "1.3.2 Định hướng tối ưu của đề tài", 3),
    ("Luồng chính", "2.3.1 Luồng nghiệp vụ chính", 3),
    ("Lý do lựa chọn", "3.1.1 Lý do lựa chọn công nghệ", 3),
    ("3.2 Kiến trúc kết nối", "3.2.1 Các lớp và luồng dữ liệu", 3),
    ("Các bước thao tác minh họa", "5.1.1 Trình tự thao tác trên ứng dụng", 3),
    ("6.3 Kế hoạch đo hiệu năng", "6.3.1 Kế hoạch đo và ngưỡng mục tiêu", 3),
    ("Quy trình chạy và ghi nhận", "6.3.2 Cách chạy và báo cáo kết quả", 3),
):
    set_heading(doc, old, new, level)

set_heading(doc, "CHƯƠNG 4. THỰC THỂ", "4.2.1 Thực thể và nhóm dữ liệu", 3)
set_heading(doc, "Quy tắc dữ liệu quan trọng", "4.2.2 Ràng buộc và toàn vẹn dữ liệu", 3)
set_heading(doc, "3.3 Phân quyền", "3.3 Phân quyền và bảo mật", 2)

# Give Chapter 3 a first-level technology section above its comparison table.
tech_table = doc.tables[6]
insert_before_table(tech_table, "3.1 Công nghệ sử dụng", "Heading 2")

# Add a detailed, auditable narrative under existing sections and tables.
insert_after_paragraph(
    find_paragraph(doc, starts="Bài toán của TroHome là"),
    "1.1.1 Nhu cầu của người thuê",
    "Heading 3",
)
insert_after_paragraph(
    find_paragraph(doc, starts="1.1.1 Nhu cầu của người thuê"),
    "Người tìm phòng cần so sánh các thuộc tính có ảnh hưởng trực tiếp đến quyết định: giá thuê, tiền cọc, diện tích, địa chỉ, tiện ích, số người tối đa, tình trạng phòng và thời điểm có thể xem. Thông tin nên được trình bày theo cùng một cấu trúc để người thuê không phải suy đoán từ các tin mô tả khác nhau. Khi gửi yêu cầu, người thuê cũng cần biết yêu cầu đang chờ, đã được liên hệ, chấp nhận hay bị từ chối.",
)
host_need = insert_after_paragraph(
    find_paragraph(doc, starts="Người tìm phòng cần so sánh"),
    "1.1.2 Nhu cầu của chủ trọ và nền tảng",
    "Heading 3",
)
insert_after_paragraph(
    host_need,
    "Chủ trọ cần quản lý nhiều khu trọ và phòng mà vẫn tách được dữ liệu theo quyền sở hữu. Sau khi người thuê quan tâm, quy trình có thể tiếp tục qua trao đổi, hẹn xem, yêu cầu thuê, hợp đồng, hóa đơn và sửa chữa. Ở cấp nền tảng, Admin cần một hàng đợi chung để xét hồ sơ chủ trọ, kiểm duyệt tin và xử lý báo cáo, đồng thời có nhật ký cho các quyết định ảnh hưởng đến người dùng.",
)

insert_before_table(doc.tables[2], "1.2.1 Các nhóm người dùng", "Heading 3")
insert_before_paragraph(
    find_paragraph(doc, starts="Kết quả mong muốn là"),
    "1.2.2 Mục tiêu và phạm vi triển khai",
    "Heading 3",
)
insert_after_paragraph(
    find_paragraph(doc, starts="Phạm vi hiện tại tập trung"),
    "Vì vậy, báo cáo phân biệt rõ ba lớp chứng cứ: chức năng có trong mã nguồn, giao diện thiết kế trong thư mục design/screens và kết quả đã được kiểm thử. Một ảnh thiết kế chỉ minh họa hướng giao diện; nó không được xem là ảnh chụp của phiên bản chạy thật. Thanh toán trực tuyến và số đo hiệu năng vẫn được nêu ở phần kế hoạch thay vì mô tả như chức năng đã nghiệm thu.",
)

insert_after_table(
    doc.tables[4],
    "2.1.1 Nghiệp vụ người thuê",
    "Heading 3",
)
p = find_paragraph(doc, starts="2.1.1 Nghiệp vụ người thuê")
p = insert_after_paragraph(
    p,
    "Người thuê duyệt danh sách tin công khai, lọc theo nhu cầu, mở trang chi tiết, lưu yêu thích, gửi yêu cầu liên hệ hoặc yêu cầu thuê và theo dõi phản hồi. Khi đã có quan hệ thuê, tài khoản có thể xem hợp đồng, hóa đơn, lịch hẹn, thông báo và gửi yêu cầu sửa chữa theo phạm vi được Backend xác nhận.",
)
p = insert_after_paragraph(p, "2.1.2 Nghiệp vụ chủ trọ", "Heading 3")
p = insert_after_paragraph(
    p,
    "Chủ trọ đăng ký tài khoản người thuê trước, sau đó gửi hồ sơ xin quyền chủ trọ. Sau khi được duyệt, chủ trọ quản lý tài sản thuộc mình, khai báo phòng, gửi tin đăng để xét duyệt, xử lý yêu cầu thuê và lịch xem, lập hợp đồng, phát hành hóa đơn và ghi nhận khoản thu. Việc chấp nhận một yêu cầu chỉ thực hiện sau khi máy chủ kiểm tra phòng và trạng thái nghiệp vụ.",
)
p = insert_after_paragraph(p, "2.1.3 Nghiệp vụ quản trị nền tảng", "Heading 3")
insert_after_paragraph(
    p,
    "Admin theo dõi dashboard, tìm và khóa/mở khóa tài khoản không phải Admin, duyệt hoặc từ chối hồ sơ chủ trọ, quyết định trạng thái tin đăng, xử lý báo cáo vi phạm, quản lý hiển thị phòng và xem thống kê cùng nhật ký. Các thao tác cần lý do được lưu để có thể đối chiếu người thực hiện, đối tượng và kết quả.",
)

last_quality = find_paragraph(doc, starts="Khả năng bảo trì:")
last_quality = insert_after_paragraph(
    last_quality,
    "Khả năng mở rộng: danh sách dài phải hỗ trợ lọc và phân trang; API chỉ trả dữ liệu thuộc phạm vi vai trò, tránh tải toàn bộ nội dung không cần thiết.",
    "List Bullet",
)
insert_after_paragraph(
    last_quality,
    "Khả năng quan sát: các quyết định kiểm duyệt và thay đổi trạng thái quan trọng cần lưu người thao tác, thời điểm, loại đối tượng và ghi chú phù hợp.",
    "List Bullet",
)

insert_after_table(
    doc.tables[5],
    "2.3.2 Các điểm kiểm soát giữa các luồng",
    "Heading 3",
)
insert_after_paragraph(
    find_paragraph(doc, starts="2.3.2 Các điểm kiểm soát giữa các luồng"),
    "Trước khi truy vấn hoặc ghi dữ liệu, Backend xác thực phiên, kiểm tra vai trò và giới hạn dữ liệu theo ownerId hoặc tenantId. Với nghiệp vụ có nhiều bước, chẳng hạn chấp nhận yêu cầu thuê và tạo hợp đồng, trạng thái phòng, yêu cầu và hợp đồng phải được kiểm tra trong cùng quy trình để tránh tạo ra dữ liệu mâu thuẫn.",
)

insert_after_paragraph(
    find_paragraph(doc, starts="Theo tài liệu Expo SDK 58"),
    "3.1.2 Sự phù hợp với phạm vi đề tài",
    "Heading 3",
)
insert_after_paragraph(
    find_paragraph(doc, starts="3.1.2 Sự phù hợp với phạm vi đề tài"),
    "Expo/React Native dùng chung phần lớn màn hình cho Android và iOS, còn Admin Web được triển khai riêng để phù hợp với thao tác quản trị bằng màn hình lớn, bộ lọc và bảng danh sách. Express/Prisma đóng vai trò lớp nghiệp vụ và truy cập dữ liệu; PostgreSQL không được kết nối trực tiếp từ hai giao diện. Các phiên bản trong báo cáo lấy từ package.json tại ngày tổng hợp, không thay cho việc khóa và rà soát dependency trước khi triển khai production.",
)

insert_after_table(
    doc.tables[7],
    "Luồng dữ liệu của Mobile App có hai cấu hình. Khi EXPO_PUBLIC_API_URL được khai báo, ứng dụng xác thực và đọc/ghi qua Backend dùng chung. Khi không cấu hình địa chỉ API, ứng dụng chạy chế độ trình diễn lưu cục bộ trên thiết bị. Admin Web gọi Backend qua API_BASE, mặc định là /api, và không truy cập PostgreSQL trực tiếp. Vì vậy, dữ liệu demo cục bộ không tự đồng bộ sang tài khoản hoặc thiết bị khác.",
)
insert_after_paragraph(
    find_paragraph(doc, starts="Các nhóm endpoint được Admin Web"),
    "Trên giao diện Admin, các nhóm chức năng được chia theo công việc: dashboard và thống kê; danh sách người dùng; hồ sơ người thuê; hồ sơ chủ trọ; tin đăng; phòng; báo cáo; nhật ký. API hỗ trợ lọc trạng thái, vai trò hoặc từ khóa ở các danh sách tương ứng và trả phân trang cho bảng dữ liệu dài. Đường dẫn thực tế được ghép với prefix /api hoặc /api/v1 theo nhóm route.",
)

insert_after_paragraph(
    find_paragraph(doc, starts="Quan hệ đa chủ trọ được thể hiện"),
    "4.2 Quan hệ và dữ liệu đa chủ trọ",
    "Heading 2",
)
insert_after_paragraph(
    find_paragraph(doc, starts="4.2 Quan hệ và dữ liệu đa chủ trọ"),
    "Mỗi Property tham chiếu một User sở hữu qua ownerId; một người dùng có thể sở hữu nhiều Property và mỗi Property có nhiều Room. Khi chủ trọ đọc hoặc cập nhật phòng, Backend bổ sung điều kiện sở hữu thay vì chỉ dựa vào mã phòng do giao diện gửi lên. Listing liên kết với Room để giữ vòng đời tin tách khỏi dữ liệu phòng; lịch sử quyết định lưu riêng qua ListingDecision.",
)
insert_after_paragraph(
    find_paragraph(doc, starts="Dự án có 7 thư mục migration"),
    "4.3 Quan hệ hợp đồng và phạm vi schema",
    "Heading 2",
)
schema_migrations = find_paragraph(doc, starts="Dự án có 7 thư mục migration")
section_43 = find_paragraph(doc, starts="4.3 Quan hệ hợp đồng và phạm vi schema")
section_43._p.addnext(schema_migrations._p)
insert_after_paragraph(
    find_paragraph(doc, starts="4.3 Quan hệ hợp đồng và phạm vi schema"),
    "Hợp đồng liên kết phòng và người thuê; hóa đơn tham chiếu đồng thời hợp đồng, phòng và hồ sơ thuê để hạn chế ghép nhầm. Cặp phòng/kỳ hóa đơn là duy nhất. Hóa đơn lưu giá thuê và đơn giá điện nước tại thời điểm lập để thay đổi cấu hình giá phòng về sau không làm thay đổi hóa đơn đã chốt. Các số tiền dùng kiểu Decimal thay vì số thực dấu phẩy động.",
)
insert_after_paragraph(
    find_paragraph(doc, starts="Hợp đồng liên kết phòng"),
    "Schema có 32 model và 7 migration tính đến ngày lập báo cáo. Ngoài các nhóm nghiệp vụ chính, schema còn chuẩn bị dữ liệu phiên, khôi phục mật khẩu, hồ sơ xin làm chủ trọ, ảnh, tiện ích, thông báo đẩy, thanh toán và nhật ký. Có bảng đã sẵn sàng trong schema nhưng chưa có nghĩa toàn bộ luồng tương ứng đã được nối vào Mobile App hoặc Admin Web; phần này được trình bày theo mức tích hợp thực tế.",
)

insert_after_paragraph(
    find_paragraph(doc, starts="Mã nguồn có các màn hình khám phá/tìm phòng"),
    "Ở trang danh sách, các bộ lọc thu hẹp kết quả trước khi người dùng mở chi tiết. Trang phòng tập trung vào giá, tiền cọc, diện tích, địa chỉ, tiện ích, ảnh và thông tin liên hệ. Sau khi xác định phòng phù hợp, người thuê có thể đánh dấu yêu thích, liên hệ, đặt lịch xem hoặc gửi yêu cầu theo luồng được mở trong cấu hình hiện tại.",
)
insert_after_paragraph(
    find_paragraph(doc, starts="Chủ trọ quản lý nhiều khu trọ/phòng"),
    "Trong chế độ Backend, dữ liệu của chủ trọ được tải theo phiên đăng nhập và phạm vi sở hữu; chế độ cục bộ trên thiết bị phục vụ trình diễn chức năng và không chứng minh khả năng đồng bộ nhiều chủ trọ trên các thiết bị khác nhau. Quy trình tin đăng có các trạng thái nháp, chờ duyệt, công khai, từ chối, ẩn hoặc hết hạn; quyết định quản trị được ghi nhận cùng lý do khi có yêu cầu.",
)
admin_heading = insert_after_paragraph(
    find_paragraph(doc, starts="Nhóm cần thay các ảnh thiết kế"),
    "5.3 Luồng quản trị trên Admin Web",
    "Heading 2",
)
admin_para = insert_after_paragraph(
    admin_heading,
    "Admin Web có màn hình đăng nhập riêng và kiểm tra lại vai trò sau khi lấy hồ sơ phiên. Dashboard ưu tiên các việc còn chờ: hồ sơ chủ trọ, tin đăng và báo cáo; đồng thời hiển thị một số chỉ số về tài sản, tin công khai, hợp đồng và phòng đang có khách.",
)
admin_para = insert_after_paragraph(
    admin_para,
    "Các danh sách quản trị gồm tài khoản, hồ sơ người thuê, chủ trọ, tin đăng, phòng và báo cáo. Người quản trị có thể lọc theo từ khóa hoặc trạng thái, mở chi tiết để xem dữ liệu liên quan, rồi thực hiện quyết định phù hợp. Các quyết định duyệt/từ chối hồ sơ hoặc tin và thay đổi trạng thái báo cáo đi qua API, không được coi là hoàn tất chỉ vì giao diện đã hiển thị nút thao tác.",
)
insert_after_paragraph(
    admin_para,
    "Phần demo hiện có ảnh thiết kế cho ứng dụng và dashboard chủ trọ; chưa có ảnh chụp phiên bản Admin Web đang chạy. Vì vậy, chức năng Admin được mô tả từ mã nguồn React và route Backend, còn minh chứng trực quan runtime cần được nhóm chụp bổ sung trước khi nộp.",
)

insert_after_paragraph(
    find_paragraph(doc, starts="Bảng tổng hợp theo lần chạy hiện có"),
    "Số liệu tổng hợp trong báo cáo là 63 kiểm tra Backend/HTTP và 11 kiểm tra Mobile client/business, tổng cộng 74 Passed và 0 Failed tại thời điểm tổng hợp. Các bài kiểm tra tự động này tập trung vào xác thực, phân quyền, quy tắc nghiệp vụ và xử lý dữ liệu giả lập; chúng không chứng minh thời gian phản hồi ở tải lớn hoặc tính đúng đắn của mọi thao tác trên giao diện thật.",
)
insert_after_table(
    doc.tables[11],
    "Báo cáo Backend ngày 03/11/2026 ghi riêng kết quả 41/41 HTTP/unit tests ở thời điểm đó. Đây là mốc lịch sử trước lần tổng hợp 06/11/2026, không cộng lại vào con số 74 và không thay cho kiểm thử cơ sở dữ liệu thật.",
)
insert_before_table(
    doc.tables[12],
    "Các kịch bản dưới đây chọn một số đường đi quan trọng để người đọc hiểu điều kiện đầu vào, vai trò thực hiện và kết quả cần quan sát. Kết quả của từng dòng cần được gắn với loại kiểm thử thực tế; test dùng Prisma giả lập không được trình bày như một phiên E2E với PostgreSQL.",
)

insert_after_paragraph(
    find_paragraph(doc, starts="Các kịch bản dưới đây là kế hoạch"),
    "Mục tiêu của bước đo là phát hiện độ trễ và lỗi dưới tải lặp lại, không phải khẳng định một mức năng lực production. Các lượt chạy cần dùng dữ liệu tổng hợp trong môi trường tách biệt, ghi rõ cấu hình máy chủ, phiên bản phần mềm, số kết nối database và cách làm nóng hệ thống trước khi so sánh.",
)
insert_after_table(
    doc.tables[13],
    "Các ngưỡng p95 ở bảng là tiêu chí đề xuất để bắt đầu đánh giá, chưa phải cam kết SLA. Nếu một lượt đo vượt ngưỡng, cần lưu log và phân biệt thời gian mạng, xử lý API, truy vấn database và chờ pool kết nối trước khi đề xuất tối ưu.",
)

insert_after_paragraph(
    find_paragraph(doc, starts="Dự án đã có cấu trúc cho nền tảng"),
    "Kết quả quan trọng về mặt thiết kế là tách được tài khoản, tài sản/phòng, tin đăng và các nghiệp vụ sau khi có người thuê; cấu trúc này cho phép nhiều chủ trọ cùng sử dụng nền tảng mà dữ liệu sở hữu vẫn được kiểm tra tại Backend. Admin Web bổ sung một điểm vận hành chung để theo dõi kiểm duyệt và xử lý báo cáo.",
)
insert_after_paragraph(
    find_paragraph(doc, starts="Lần tổng hợp kiểm tra hiện có ghi nhận"),
    "Những con số test nên được hiểu đúng phạm vi: chúng xác nhận các nhánh đã được viết kiểm thử tự động, còn database tích hợp, concurrency, tải, E2E và trải nghiệm trên thiết bị thật cần báo cáo riêng. Cách ghi này tránh suy rộng một kết quả test đơn vị thành bằng chứng hệ thống đã sẵn sàng vận hành.",
)
last_limit = find_paragraph(doc, starts="Rà soát lại tài liệu DEMO.md")
insert_after_paragraph(
    last_limit,
    "Chế độ Mobile cục bộ và chế độ dùng Backend có ranh giới dữ liệu khác nhau; cần cấu hình API nhất quán trước khi trình diễn theo mô hình nhiều chủ trọ. Một số model trong schema đã được chuẩn bị cho các chức năng tương lai nhưng chưa đại diện cho luồng đang hoạt động.",
    "List Bullet",
)

# Rebuild a detailed, consistently numbered contents list. Page numbers remain
# two-character placeholders until the final Word pagination is measured.
toc_heading = find_paragraph(doc, exact="MỤC LỤC")
intro_heading = find_paragraph(doc, exact="LỜI NÓI ĐẦU VÀ LÝ DO CHỌN ĐỀ TÀI")
old_toc_paras = []
in_toc = False
for paragraph in list(doc.paragraphs):
    if paragraph._p is toc_heading._p:
        in_toc = True
        continue
    if paragraph._p is intro_heading._p:
        break
    if in_toc:
        old_toc_paras.append(paragraph)
template = deepcopy(old_toc_paras[0]._p)
for paragraph in old_toc_paras:
    paragraph._p.getparent().remove(paragraph._p)

toc_items = [
    "Lời nói đầu và lý do chọn đề tài",
    "Bảng phân công công việc",
    "CHƯƠNG 1. TỔNG QUAN VỀ ĐỀ TÀI",
    "1.1 Bối cảnh và bài toán",
    "1.1.1 Nhu cầu của người thuê",
    "1.1.2 Nhu cầu của chủ trọ và nền tảng",
    "1.2 Mục tiêu, đối tượng và phạm vi",
    "1.2.1 Các nhóm người dùng",
    "1.2.2 Mục tiêu và phạm vi triển khai",
    "1.3 Hệ thống tương tự và hướng tối ưu",
    "1.3.1 So sánh nhóm chức năng",
    "1.3.2 Định hướng tối ưu của đề tài",
    "CHƯƠNG 2. PHÂN TÍCH YÊU CẦU VÀ MÔ HÌNH NGHIỆP VỤ",
    "2.1 Yêu cầu chức năng",
    "2.1.1 Nghiệp vụ người thuê",
    "2.1.2 Nghiệp vụ chủ trọ",
    "2.1.3 Nghiệp vụ quản trị nền tảng",
    "2.2 Yêu cầu phi chức năng",
    "2.3 Tác nhân và sơ đồ use-case",
    "2.3.1 Luồng nghiệp vụ chính",
    "2.3.2 Các điểm kiểm soát giữa các luồng",
    "CHƯƠNG 3. CÔNG NGHỆ VÀ KIẾN TRÚC HỆ THỐNG",
    "3.1 Công nghệ sử dụng",
    "3.1.1 Lý do lựa chọn công nghệ",
    "3.1.2 Sự phù hợp với phạm vi đề tài",
    "3.2 Kiến trúc tổng thể và luồng dữ liệu",
    "3.2.1 Các lớp và luồng dữ liệu",
    "3.3 Phân quyền và bảo mật",
    "3.4 Nhóm API quản trị",
    "CHƯƠNG 4. THIẾT KẾ CƠ SỞ DỮ LIỆU",
    "4.1 ERD rút gọn",
    "4.2 Quan hệ và dữ liệu đa chủ trọ",
    "4.2.1 Thực thể và nhóm dữ liệu",
    "4.2.2 Ràng buộc và toàn vẹn dữ liệu",
    "4.3 Quan hệ hợp đồng và phạm vi schema",
    "CHƯƠNG 5. KẾT QUẢ DEMO CÁC CHỨC NĂNG",
    "5.1 Luồng người thuê",
    "5.1.1 Trình tự thao tác trên ứng dụng",
    "5.2 Luồng nghiệp vụ chủ trọ",
    "5.3 Luồng quản trị trên Admin Web",
    "CHƯƠNG 6. KIỂM THỬ VÀ ĐÁNH GIÁ",
    "6.1 Kết quả kiểm thử tự động",
    "6.2 Kịch bản chức năng tiêu biểu",
    "6.3 Kiểm thử hiệu năng",
    "6.3.1 Kế hoạch đo và ngưỡng mục tiêu",
    "6.3.2 Cách chạy và báo cáo kết quả",
    "CHƯƠNG 7. KẾT LUẬN VÀ HƯỚNG PHÁT TRIỂN",
    "7.1 Kết luận",
    "7.2 Hạn chế và việc cần hoàn thiện",
    "7.3 Hướng phát triển",
    "Tài liệu tham khảo và danh sách cần hoàn tất",
]
toc_pages = {
    "Lời nói đầu và lý do chọn đề tài": 3,
    "Bảng phân công công việc": 4,
    "CHƯƠNG 1. TỔNG QUAN VỀ ĐỀ TÀI": 5,
    "1.1 Bối cảnh và bài toán": 5,
    "1.1.1 Nhu cầu của người thuê": 5,
    "1.1.2 Nhu cầu của chủ trọ và nền tảng": 5,
    "1.2 Mục tiêu, đối tượng và phạm vi": 5,
    "1.2.1 Các nhóm người dùng": 5,
    "1.2.2 Mục tiêu và phạm vi triển khai": 5,
    "1.3 Hệ thống tương tự và hướng tối ưu": 6,
    "1.3.1 So sánh nhóm chức năng": 6,
    "1.3.2 Định hướng tối ưu của đề tài": 6,
    "CHƯƠNG 2. PHÂN TÍCH YÊU CẦU VÀ MÔ HÌNH NGHIỆP VỤ": 7,
    "2.1 Yêu cầu chức năng": 7,
    "2.1.1 Nghiệp vụ người thuê": 7,
    "2.1.2 Nghiệp vụ chủ trọ": 7,
    "2.1.3 Nghiệp vụ quản trị nền tảng": 7,
    "2.2 Yêu cầu phi chức năng": 7,
    "2.3 Tác nhân và sơ đồ use-case": 8,
    "2.3.1 Luồng nghiệp vụ chính": 8,
    "2.3.2 Các điểm kiểm soát giữa các luồng": 8,
    "CHƯƠNG 3. CÔNG NGHỆ VÀ KIẾN TRÚC HỆ THỐNG": 9,
    "3.1 Công nghệ sử dụng": 9,
    "3.1.1 Lý do lựa chọn công nghệ": 9,
    "3.1.2 Sự phù hợp với phạm vi đề tài": 9,
    "3.2 Kiến trúc tổng thể và luồng dữ liệu": 9,
    "3.2.1 Các lớp và luồng dữ liệu": 9,
    "3.3 Phân quyền và bảo mật": 10,
    "3.4 Nhóm API quản trị": 10,
    "CHƯƠNG 4. THIẾT KẾ CƠ SỞ DỮ LIỆU": 11,
    "4.1 ERD rút gọn": 11,
    "4.2 Quan hệ và dữ liệu đa chủ trọ": 11,
    "4.2.1 Thực thể và nhóm dữ liệu": 11,
    "4.2.2 Ràng buộc và toàn vẹn dữ liệu": 12,
    "4.3 Quan hệ hợp đồng và phạm vi schema": 12,
    "CHƯƠNG 5. KẾT QUẢ DEMO CÁC CHỨC NĂNG": 13,
    "5.1 Luồng người thuê": 13,
    "5.1.1 Trình tự thao tác trên ứng dụng": 13,
    "5.2 Luồng nghiệp vụ chủ trọ": 14,
    "5.3 Luồng quản trị trên Admin Web": 14,
    "CHƯƠNG 6. KIỂM THỬ VÀ ĐÁNH GIÁ": 15,
    "6.1 Kết quả kiểm thử tự động": 15,
    "6.2 Kịch bản chức năng tiêu biểu": 16,
    "6.3 Kiểm thử hiệu năng": 17,
    "6.3.1 Kế hoạch đo và ngưỡng mục tiêu": 17,
    "6.3.2 Cách chạy và báo cáo kết quả": 17,
    "CHƯƠNG 7. KẾT LUẬN VÀ HƯỚNG PHÁT TRIỂN": 18,
    "7.1 Kết luận": 18,
    "7.2 Hạn chế và việc cần hoàn thiện": 18,
    "7.3 Hướng phát triển": 18,
    "Tài liệu tham khảo và danh sách cần hoàn tất": 19,
}
if set(toc_pages) != set(toc_items):
    raise ValueError("TOC page map must cover every contents entry exactly once")
anchor = toc_heading._p
for item in toc_items:
    anchor = clone_toc_line(template, anchor, f"{item}\t{toc_pages[item]}")._p
note = clone_toc_line(
    template,
    anchor,
    "Mục lục được cập nhật theo phân trang của phiên bản báo cáo này. Khi nội dung thay đổi, cần cập nhật lại số trang trước khi nộp.",
)
note.paragraph_format.space_before = Pt(4)
note.paragraph_format.space_after = Pt(1)
for run in note.runs:
    run.italic = True

# Page starts belong only to the real chapter titles and front-matter sections.
front_page_titles = {
    "LỜI NÓI ĐẦU VÀ LÝ DO CHỌN ĐỀ TÀI",
    "BẢNG PHÂN CÔNG CÔNG VIỆC",
    "TÀI LIỆU THAM KHẢO VÀ DANH SÁCH CẦN HOÀN TẤT",
    "MỤC LỤC",
}
for paragraph in doc.paragraphs:
    text = paragraph.text.strip()
    if paragraph.style.name == "Heading 1":
        paragraph.paragraph_format.page_break_before = text in front_page_titles or text.startswith("CHƯƠNG ")
        paragraph.paragraph_format.keep_with_next = True
    elif paragraph.style.name in {"Heading 2", "Heading 3"}:
        paragraph.paragraph_format.page_break_before = False
        paragraph.paragraph_format.keep_with_next = True

# Moderately compact spacing improves flow without returning to the previous
# cramped appearance. Chapter headings remain prominent.
normal = doc.styles["Normal"]
normal.font.name = "Arial"
normal.font.size = Pt(10.5)
normal.font.color.rgb = RGBColor(0, 0, 0)
normal.paragraph_format.line_spacing = 1.15
normal.paragraph_format.space_after = Pt(4.5)

for style_name, size, before, after, line in (
    ("Heading 1", 16, 10, 6, 1.08),
    ("Heading 2", 13, 8, 4, 1.08),
    ("Heading 3", 11.5, 5, 2.5, 1.05),
):
    style = doc.styles[style_name]
    style.font.name = "Arial"
    style.font.size = Pt(size)
    style.font.bold = True
    style.font.color.rgb = RGBColor(0, 0, 0)
    style.paragraph_format.line_spacing = line
    style.paragraph_format.space_before = Pt(before)
    style.paragraph_format.space_after = Pt(after)
    style.paragraph_format.keep_with_next = True

bullet = doc.styles["List Bullet"]
bullet.font.name = "Arial"
bullet.font.size = Pt(10.5)
bullet.font.color.rgb = RGBColor(0, 0, 0)
bullet.paragraph_format.line_spacing = 1.12
bullet.paragraph_format.space_after = Pt(3.5)

# Set text sizes and table presentation consistently. Screenshot-holder tables
# are left intact so the embedded design assets retain their intended layout.
image_tables = {9, 10}
for table_index, table in enumerate(doc.tables):
    if table_index in image_tables:
        continue
    set_table_borders(table)
    for row_index, row in enumerate(table.rows):
        for cell in row.cells:
            set_cell_padding(cell)
            if row_index == 0:
                shade_cell(cell, "E9EFF6")
            elif row_index % 2 == 0:
                shade_cell(cell, "F7F9FC")
            for paragraph in cell.paragraphs:
                paragraph.paragraph_format.line_spacing = 1.08
                paragraph.paragraph_format.space_after = Pt(2)
                for run in paragraph.runs:
                    run.font.name = "Arial"
                    if run.font.size is None or run.font.size.pt > 9.5:
                        run.font.size = Pt(9.5)
                    if row_index == 0:
                        run.bold = True
                    run.font.color.rgb = RGBColor(0, 0, 0)

# The contents uses a smaller but readable size and compact leaders to fit the
# detailed outline on one page; pagination is verified in Word after rendering.
for paragraph in doc.paragraphs:
    if paragraph._p is toc_heading._p:
        continue
    if paragraph.text.strip().endswith("\t00"):
        paragraph.paragraph_format.line_spacing = 1.0
        paragraph.paragraph_format.space_after = Pt(1.4)
        for run in paragraph.runs:
            run.font.name = "Arial"
            run.font.size = Pt(9.2)

# All editable document text, including hyperlinks and styles, is black.
for paragraph in safe_paragraphs(doc):
    for run in paragraph.runs:
        run.font.color.rgb = RGBColor(0, 0, 0)
        if run.font.name is None:
            run.font.name = "Arial"

OUTPUT.parent.mkdir(parents=True, exist_ok=True)
doc.save(OUTPUT)

# Catch colors inherited from named character styles (notably Hyperlink) and
# any black/colored run properties in headers, footers, and embedded text runs.
temporary = OUTPUT.with_suffix(".tmp.docx")
with ZipFile(OUTPUT, "r") as source_zip, ZipFile(temporary, "w", ZIP_DEFLATED) as output_zip:
    for info in source_zip.infolist():
        data = source_zip.read(info.filename)
        if info.filename.startswith("word/") and info.filename.endswith(".xml"):
            try:
                root = ET.fromstring(data)
            except ET.ParseError:
                output_zip.writestr(info, data)
                continue
            for color in root.iter("{http://schemas.openxmlformats.org/wordprocessingml/2006/main}color"):
                color.set("{http://schemas.openxmlformats.org/wordprocessingml/2006/main}val", "000000")
                color.attrib.pop("{http://schemas.openxmlformats.org/wordprocessingml/2006/main}themeColor", None)
                color.attrib.pop("{http://schemas.openxmlformats.org/wordprocessingml/2006/main}themeTint", None)
                color.attrib.pop("{http://schemas.openxmlformats.org/wordprocessingml/2006/main}themeShade", None)
            data = ET.tostring(root, encoding="UTF-8", xml_declaration=True, standalone=True)
        output_zip.writestr(info, data)
temporary.replace(OUTPUT)

print(f"output={OUTPUT}")
print(f"paragraphs={len(doc.paragraphs)} tables={len(doc.tables)} toc_entries={len(toc_items)}")
