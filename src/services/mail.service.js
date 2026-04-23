const nodemailer = require("nodemailer");

let transporter = null;

function buildTransporter() {
  if (transporter) {
    return transporter;
  }

  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT || 587);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;

  if (!host || !user || !pass) {
    throw new Error("SMTP is not configured. Please set SMTP_HOST, SMTP_PORT, SMTP_USER and SMTP_PASS.");
  }

  transporter = nodemailer.createTransport({
    host,
    port,
    secure: process.env.SMTP_SECURE === "true" || port === 465,
    auth: {
      user,
      pass,
    },
  });

  return transporter;
}

async function sendPasswordResetEmail({ to, username, resetUrl, expiresMinutes = 30 }) {
  const mailer = buildTransporter();
  const from = process.env.SMTP_FROM || process.env.SMTP_USER;

  const subject = "Reset your Seen Game Pro password";
  const text = [
    `Hi ${username || "there"},`,
    "",
    "We received a request to reset your password.",
    `Use the link below within ${expiresMinutes} minutes:`,
    resetUrl,
    "",
    "If you did not request this, you can ignore this email.",
  ].join("\n");

  const html = `
    <div style="margin:0;padding:24px;background:#f3f4f6;font-family:Inter,Segoe UI,Arial,sans-serif;color:#111827;">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:620px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:16px;overflow:hidden;">
        <tr>
          <td style="padding:20px 24px;background:linear-gradient(90deg,#6248FF 0%,#486CFF 100%);">
            <div style="font-size:20px;font-weight:800;color:#ffffff;letter-spacing:.2px;">Seen Game Pro</div>
            <div style="margin-top:4px;font-size:12px;color:rgba(255,255,255,.86);">Secure Account Recovery</div>
          </td>
        </tr>
        <tr>
          <td style="padding:24px;">
            <p style="margin:0 0 12px;font-size:15px;">Hi ${username || "there"},</p>
            <p style="margin:0 0 14px;font-size:14px;line-height:1.65;color:#374151;">
              We received a request to reset your password. For your security, this link expires in
              <strong> ${expiresMinutes} minutes</strong>.
            </p>
            <p style="margin:18px 0 20px;">
              <a href="${resetUrl}" style="display:inline-block;background:linear-gradient(90deg,#6248FF 0%,#486CFF 100%);color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 20px;border-radius:10px;">
                Reset Password
              </a>
            </p>
            <p style="margin:0 0 8px;font-size:12px;color:#6b7280;">If the button does not work, copy this link:</p>
            <p style="margin:0 0 16px;font-size:12px;word-break:break-all;">
              <a href="${resetUrl}" style="color:#4f46e5;text-decoration:underline;">${resetUrl}</a>
            </p>
            <p style="margin:0;font-size:12px;color:#6b7280;">
              If you did not request this, you can safely ignore this email.
            </p>
          </td>
        </tr>
      </table>
    </div>
  `;

  await mailer.sendMail({
    from,
    to,
    subject,
    text,
    html,
  });
}

module.exports = {
  sendPasswordResetEmail,
};
