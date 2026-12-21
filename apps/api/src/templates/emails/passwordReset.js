const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export function passwordResetEmail(url) {
  const link = url.replace(/[&<>"']/g, (character) => entities[character]);
  return {
    subject: "Reset your ParaMetrics password",
    text: `Reset your ParaMetrics password: ${url}\n\nThis link expires in 15 minutes. If you did not request a reset, ignore this email.`,
    html: `<div style="background:#f7f9fb;padding:24px;font-family:Arial,sans-serif;color:#202033">
      <div style="background:#fff;border:1px solid #e4dcec;border-radius:12px;max-width:480px;margin:auto;padding:28px">
        <p style="color:#7851a9;font-weight:bold">ParaMetrics</p>
        <h1 style="font-size:24px">Reset your password</h1>
        <p>This link expires in 15 minutes.</p>
        <p><a href="${link}" style="display:inline-block;background:#7851a9;color:#fff;padding:12px 18px;border-radius:6px;text-decoration:none;font-weight:bold">Reset your password</a></p>
        <p>If you did not request a reset, ignore this email.</p>
      </div>
    </div>`,
  };
}
