import { useEffect } from 'react';

interface PageMeta {
  title: string;
  description: string;
  path: string;
  /** Ставит <meta name="robots" content="noindex,nofollow"> на время жизни страницы. */
  noindex?: boolean;
  /** Тексты превью ссылки в мессенджерах (og/twitter), если они отличаются от title и description. */
  preview?: { title: string; description: string };
}

// Страницы сменяют друг друга с перекрытием: новая успевает смонтироваться, пока прежняя ещё не ушла.
// Поэтому «прежнее» значение нельзя брать на момент монтирования — это уже мета прежней страницы.
// Исходные значения (из index.html) запоминает первая страница, а возвращает их последняя уходящая.
let active = 0;
const original = new Map<string, string | null>();

export function usePageMeta({ title, description, path, noindex, preview }: PageMeta) {
  const previewTitle = preview?.title ?? title;
  const previewDescription = preview?.description ?? description;

  useEffect(() => {
    if (active === 0) original.clear();
    active += 1;
    if (!original.has('title')) original.set('title', document.title);
    document.title = title;

    const url = `https://avtorstudio.com${path}`;

    const restore: Array<() => void> = [];
    const setAttr = (sel: string, attr: string, val: string) => {
      const el = document.querySelector(sel);
      if (!el) return;
      const key = `${sel}|${attr}`;
      if (!original.has(key)) original.set(key, el.getAttribute(attr));
      el.setAttribute(attr, val);
      restore.push(() => {
        const before = original.get(key) ?? null;
        if (before === null) el.removeAttribute(attr);
        else el.setAttribute(attr, before);
      });
    };

    setAttr('meta[name="description"]', 'content', description);
    setAttr('link[rel="canonical"]', 'href', url);
    setAttr('meta[property="og:title"]', 'content', previewTitle);
    setAttr('meta[property="og:description"]', 'content', previewDescription);
    setAttr('meta[property="og:url"]', 'content', url);
    setAttr('meta[name="twitter:title"]', 'content', previewTitle);
    setAttr('meta[name="twitter:description"]', 'content', previewDescription);

    // robots: демо, 404 и расшаренные рукописи не индексируются
    let robots = document.querySelector<HTMLMetaElement>('meta[name="robots"]');
    if (noindex) {
      if (!original.has('robots')) original.set('robots', robots?.getAttribute('content') ?? null);
      if (!robots) {
        robots = document.createElement('meta');
        robots.setAttribute('name', 'robots');
        document.head.appendChild(robots);
      }
      robots.setAttribute('content', 'noindex,nofollow');
    }

    return () => {
      active -= 1;
      // Ушла не последняя страница: значения уже принадлежат той, что пришла следом.
      if (active > 0) return;
      document.title = original.get('title') ?? document.title;
      restore.forEach((fn) => fn());
      if (noindex && robots) {
        const before = original.get('robots') ?? null;
        if (before === null) robots.remove();
        else robots.setAttribute('content', before);
      }
      original.clear();
    };
  }, [title, description, path, noindex, previewTitle, previewDescription]);
}
