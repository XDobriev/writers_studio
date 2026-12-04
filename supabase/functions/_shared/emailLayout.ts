// Общий макет писем из Edge Functions — тот же дизайн, что у auth-писем
// (docs/email-templates/*.html). Тексты задают вызывающие модули; всё, что они
// передают в paragraphs и note, — готовый HTML: пользовательский ввод экранировать заранее.

const SANS = 'Arial,Helvetica,sans-serif';

export function emailLayout(mail: {
  title?: string;
  paragraphs: string[];
  button?: { label: string; href: string };
  /** Мелкий текст под разделителем внутри карточки. */
  note?: string;
}): string {
  const heading = mail.title
    ? `<h1 style="margin:0 0 20px;font-family:Georgia,'Source Serif 4',serif;font-size:26px;font-weight:600;line-height:1.25;color:#2D2620;text-align:center;">${mail.title}</h1>`
    : '';
  const text = mail.paragraphs
    .map((p) => `<p style="margin:0 0 18px;font-family:${SANS};font-size:15px;line-height:1.65;color:#5B4E43;">${p}</p>`)
    .join('\n');
  const button = mail.button
    ? `<table cellpadding="0" cellspacing="0" role="presentation" align="center" style="margin:30px auto 0;"><tr><td style="border-radius:8px;background-color:#C45A3A;">
<a href="${mail.button.href}" style="display:inline-block;padding:15px 36px;font-family:${SANS};font-size:14px;font-weight:700;line-height:1;color:#F5EFE3;text-decoration:none;">${mail.button.label}</a>
</td></tr></table>`
    : '';
  const note = mail.note
    ? `<p style="margin:32px 0 0;padding-top:20px;border-top:1px solid #E8E1D6;font-family:${SANS};font-size:12px;line-height:1.6;color:#8C8078;text-align:center;">${mail.note}</p>`
    : '';

  return `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
</head>
<body style="margin:0;padding:0;background-color:#1E1914;">
<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="background-color:#1E1914;"><tr><td align="center" style="padding:48px 16px;">
<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="max-width:560px;">
<tr><td align="center" style="padding:0 0 32px;">
<img src="https://avtorstudio.com/logo-email.png" width="48" height="48" alt="Авторская студия" border="0" style="display:block;margin:0 auto 12px;">
<div style="font-family:${SANS};font-size:10px;letter-spacing:0.22em;text-transform:uppercase;color:#7A7068;">Авторская&nbsp;студия</div>
</td></tr>
<tr><td style="border-radius:14px;border-top:4px solid #C45A3A;background-color:#F5EFE3;padding:40px 32px;">
${heading}
${text}
${button}
${note}
</td></tr>
</table>
</td></tr></table>
</body>
</html>`;
}

export const emailLink = (href: string, label: string) =>
  `<a href="${href}" style="color:#C45A3A;">${label}</a>`;
