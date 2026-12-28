// Генерирует dist/sitemap.xml при build.
// lastmod — дата последнего коммита файлов, из которых состоит страница (а не дата сборки:
// иначе каждый деплой «обновляет» все URL и поисковики перестают доверять lastmod). Если git
// недоступен или история обрезана (shallow clone) — lastmod не указывается: в обрезанной
// истории все файлы выглядят добавленными в самом старом из имеющихся коммитов.
// Поэтому деплой забирает репозиторий целиком (fetch-depth: 0 в deploy-timeweb.yml).
// /login и /demo в sitemap не входят: оба закрыты noindex.
import { writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const distDir = resolve(rootDir, 'dist');

// sources — всё, где лежит видимое содержимое страницы. Новую секцию лендинга добавить сюда
// (проверяет generate-sitemap.test.mjs). Общие иконки и логотип не считаются: они не текст страницы.
export const routes = [
  {
    loc: '/', changefreq: 'monthly', priority: '1.0',
    sources: [
      'src/pages/Landing.tsx',
      'src/components/LandingHeroEditor.tsx',
      'src/components/LandingFeaturesSection.tsx',
      'src/components/LandingRelations.tsx',
      'src/components/LandingStartSection.tsx',
      'src/components/LandingPricingSection.tsx',
      'src/lib/pricing.ts',
      'public/hero',
    ],
  },
  { loc: '/offer', changefreq: 'monthly', priority: '0.8', sources: ['src/pages/Offer.tsx', 'src/lib/pricing.ts'] },
  { loc: '/import-docx', changefreq: 'monthly', priority: '0.8', sources: ['src/pages/ImportDocxPage.tsx'] },
  { loc: '/docx-v-fb2', changefreq: 'monthly', priority: '0.8', sources: ['src/pages/DocxToFb2Page.tsx', 'src/components/DocxConverter.tsx'] },
  { loc: '/svyazi-personazhey', changefreq: 'monthly', priority: '0.8', sources: ['src/pages/CharacterLinksPage.tsx'] },
  { loc: '/avtorskiy-list', changefreq: 'monthly', priority: '0.8', sources: ['src/pages/AuthorSheetPage.tsx', 'src/components/AuthorSheetCalculator.tsx'] },
  { loc: '/anketa-personazha', changefreq: 'monthly', priority: '0.8', sources: ['src/pages/CharacterSheetPage.tsx', 'src/components/CharacterQuestionnaire.tsx', 'src/data/characterQuestions.ts'] },
  { loc: '/generator-imen', changefreq: 'monthly', priority: '0.8', sources: ['src/pages/NameGeneratorPage.tsx', 'src/components/NameGenerator.tsx', 'src/data/nameParts.ts', 'src/lib/nameGenerator.ts'] },
  { loc: '/programmy-dlya-pisateley', changefreq: 'monthly', priority: '0.8', sources: ['src/pages/WritingAppsPage.tsx', 'src/components/WritingAppsTable.tsx', 'src/data/writingApps.ts'] },
  { loc: '/terms', changefreq: 'monthly', priority: '0.3', sources: ['src/pages/Terms.tsx'] },
  { loc: '/privacy', changefreq: 'monthly', priority: '0.3', sources: ['src/pages/Privacy.tsx', 'src/components/LegalPage.tsx'] },
  { loc: '/consent', changefreq: 'monthly', priority: '0.3', sources: ['src/pages/Consent.tsx', 'src/components/LegalPage.tsx'] },
  { loc: '/changelog', changefreq: 'weekly', priority: '0.4', sources: ['src/pages/Changelog.tsx', 'src/data/releases.ts'] },
  { loc: '/help', changefreq: 'monthly', priority: '0.5', sources: ['src/pages/Help.tsx'] },
  { loc: '/roadmap', changefreq: 'monthly', priority: '0.4', sources: ['src/pages/Roadmap.tsx', 'src/data/releases.ts'] },
];

function git(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
}

// %cd + --date=format-local — дата коммита в локальной таймзоне машины сборки, YYYY-MM-DD.
export function lastCommitDate(files, cwd = rootDir) {
  try {
    if (git(['rev-parse', '--is-shallow-repository'], cwd) !== 'false') return null;
    const out = git(['log', '-1', '--date=format-local:%Y-%m-%d', '--format=%cd', '--', ...files], cwd);
    return /^\d{4}-\d{2}-\d{2}$/.test(out) ? out : null;
  } catch {
    return null;
  }
}

function buildSitemap() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${routes.map(r => {
  const lastmod = lastCommitDate(r.sources);
  return `  <url>
    <loc>https://avtorstudio.com${r.loc}</loc>
${lastmod ? `    <lastmod>${lastmod}</lastmod>\n` : ''}    <changefreq>${r.changefreq}</changefreq>
    <priority>${r.priority}</priority>
  </url>`;
}).join('\n')}
</urlset>
`;
}

const isMain = Boolean(process.argv[1])
  && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();

if (isMain) {
  writeFileSync(resolve(distDir, 'sitemap.xml'), buildSitemap(), 'utf-8');
  console.log('sitemap.xml сгенерирован:', resolve(distDir, 'sitemap.xml'));
}
