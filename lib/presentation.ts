export function displayText(value: unknown, fallback = '—'): string {
  return typeof value === 'string' && value.trim() && !/^(?:undefined|null|\[object Object\])$/i.test(value.trim())
    ? value.trim() : fallback;
}

const noticeStatus = {
  accepted: 'đã được chấp nhận', cancelled: 'đã hủy', completed: 'đã hoàn thành',
  confirmed: 'đã được xác nhận', contacted: 'đã liên hệ', dismissed: 'đã bỏ qua',
  in_progress: 'đang xử lý', investigating: 'đang xem xét', new: 'mới', pending: 'đang chờ xử lý',
  rejected: 'bị từ chối', resolved: 'đã xử lý',
} as const;

export function notificationBody(value: unknown): string {
  const text = displayText(value, '');
  if (/^Hợp đồng cho phòng \S+ đã được tạo\.$/u.test(text)) return 'Hợp đồng thuê phòng đã được lập.';
  const template = /^(?:(Yêu cầu) cho phòng \S+ hiện ở trạng thái |(Lịch xem phòng .+) hiện ở trạng thái |(Báo cáo) hiện ở trạng thái |Trạng thái (yêu cầu sửa chữa): )([a-z_]+)\.$/u.exec(text);
  if (!template) return text;
  const [, inquiry, viewing, report, repair, status] = template;
  const label = Object.hasOwn(noticeStatus, status) ? noticeStatus[status as keyof typeof noticeStatus] : undefined;
  const subject = inquiry || viewing || report || (repair && 'Yêu cầu sửa chữa');
  return label ? `${subject} ${label}.` : `${subject} đã được cập nhật.`;
}

export function apiFeedback(status: number, message: unknown): string {
  const text = displayText(message, '');
  const technical = /\b(?:Prisma\w*|Zod\w*|ECONN\w*|P20\d\d|node_modules|SQLSTATE|undefined|null)\b|\[object Object\]|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}|[a-z]:\\|(?:https?:\/\/|\/api\/)|[\w-]+\/\[[\w-]+\]|\b\w+\.(?:tsx?|jsx?|prisma)(?::\d+)?\b/i;
  if (status < 500 && text && /[À-ỹĐđ]/u.test(text) && !technical.test(text)) return text;
  if (status >= 500) return 'Máy chủ đang gặp sự cố. Vui lòng thử lại.';
  switch (status) {
    case 400:
    case 422: return 'Thông tin đã nhập chưa hợp lệ. Vui lòng kiểm tra và thử lại.';
    case 401: return 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.';
    case 403: return 'Bạn không có quyền thực hiện thao tác này.';
    case 404: return 'Không tìm thấy thông tin hoặc chức năng này chưa khả dụng.';
    case 409: return 'Dữ liệu đã thay đổi hoặc thao tác chưa đủ điều kiện. Hãy tải lại và thử lại.';
    case 413: return 'Dữ liệu gửi lên quá lớn. Vui lòng giảm dung lượng và thử lại.';
    case 429: return 'Bạn đã gửi quá nhiều yêu cầu. Vui lòng chờ một lúc rồi thử lại.';
    default: return 'Chưa thể thực hiện thao tác. Vui lòng thử lại.';
  }
}
