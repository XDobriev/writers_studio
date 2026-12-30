import fs from 'node:fs';

// Боевой CSP для локальной страницы, но без отчётности: с report-uri каждое нарушение в тесте
// (например, заглушка Supabase на 127.0.0.1) уходило в боевой Sentry и присылало письмо о новой ошибке.
const withoutReporting = (csp: string) =>
  csp.split(';').map((part) => part.trim()).filter((part) => part && !/^report-(uri|to)\s/.test(part)).join('; ');

export function productionCsp(): Array<[host: 'nginx' | 'vercel', csp: string]> {
  const vercel: string = JSON.parse(fs.readFileSync('vercel.json', 'utf8')).headers[0].headers
    .find((header: { key: string }) => header.key === 'Content-Security-Policy').value;
  const nginxConf = fs.readFileSync('deploy/nginx.conf', 'utf8');
  const nginxBase = nginxConf.match(/default "(default-src[^"\n]+)";/)?.[1];
  const nginxFrameAncestors = nginxConf
    .match(/map \$request_uri \$as_csp_frame_ancestors \{[\s\S]*?default\s+"([^"\n]+)";/)?.[1];
  if (!nginxBase || !nginxFrameAncestors) throw new Error('В deploy/nginx.conf не найден CSP');
  return [['nginx', withoutReporting(`${nginxBase}${nginxFrameAncestors}`)], ['vercel', withoutReporting(vercel)]];
}
