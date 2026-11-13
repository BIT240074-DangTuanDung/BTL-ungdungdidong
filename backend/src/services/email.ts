import { ApiError } from "../utils/errors";

export function emailDeliveryReady() {
  return Boolean(process.env.RESEND_API_KEY && process.env.RESEND_FROM_EMAIL);
}

export async function sendActionEmail(input: {
  to: string;
  subject: string;
  action: string;
  url: string;
}) {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM_EMAIL;
  if (!apiKey || !from)
    throw new ApiError(503, "EMAIL_NOT_CONFIGURED", "Email delivery is not configured on this server.");

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: [input.to],
      subject: input.subject,
      html: `<p>Bạn vừa yêu cầu ${input.action} cho tài khoản ThuêTrọ.</p><p><a href="${input.url}">${input.action}</a></p><p>Liên kết chỉ sử dụng được một lần và sẽ hết hạn sau 30 phút. Nếu bạn không yêu cầu, hãy bỏ qua email này.</p>`,
    }),
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok)
    throw new ApiError(502, "EMAIL_DELIVERY_FAILED", "Could not deliver the email. Try again later.");
}
