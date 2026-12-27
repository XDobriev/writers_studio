import { type ReactNode, useContext, useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { motion } from 'framer-motion';
import { useAuth } from '../lib/auth';
import { Icon } from '../components/Icon';
import { LogoMark } from '../components/LogoMark';
import { heroContainerVariants, heroItemVariants, revealVariants } from '../lib/motion';
import { SpotlightButton } from '../components/SpotlightButton';
import { LandingHeroEditor } from '../components/LandingHeroEditor';
import { LandingFeatures } from '../components/LandingFeaturesSection';
import { LandingRelations } from '../components/LandingRelations';
import { LandingStart } from '../components/LandingStartSection';
import { LandingPricing } from '../components/LandingPricingSection';
import { faqJsonLd, useJsonLd } from '../lib/useJsonLd';
import { usePageMeta } from '../lib/usePageMeta';
import { PageEntranceContext } from '../components/PageMotion';
import { trackGoal } from '../lib/analytics';
import { savedPlace } from '../lib/useScrollToTop';
import type { MouseEvent } from 'react';
import { flushSync } from 'react-dom';

export default function Landing() {
  usePageMeta({
    title: 'Программа для написания книг онлайн — Авторская студия',
    description: 'Приложение для писателей в браузере: главы, персонажи, карта мира, хронология и импорт из Word рядом с текстом. Аналог Scrivener на русском. Демо без регистрации.',
    path: '/',
    preview: {
      title: 'Редактор книг для писателей',
      description: 'Рукопись, персонажи и хронология рядом. Бесплатный план — навсегда. Пишете вы, а не нейросеть.',
    },
  });
  const { session, initializing } = useAuth();

  // «Назад» на лендинг: место чтения возвращает useScrollToTop, ему нужны настоящие высоты.
  const { key } = useLocation();
  const [returning] = useState(() => savedPlace(key) !== undefined);

  // Нижние секции откладываем (content-visibility), только если в ссылке нет якоря: высоты пропущенных секций
  // браузер оценивает приблизительно, и переход на /#faq промахивался бы мимо цели.
  const [deferBelowFold, setDeferBelowFold] = useState(() => !window.location.hash && !returning);
  const deferClass = deferBelowFold ? 'lnd-defer' : undefined;

  // То же с щелчком по ссылке на раздел: настоящие высоты нужны до того, как браузер посчитает, куда прокрутить.
  const showAllBeforeAnchor = (event: MouseEvent) => {
    if ((event.target as Element).closest('a[href^="#"]')) flushSync(() => setDeferBelowFold(false));
  };

  // Лендинг рисуется уже после загрузки страницы, поэтому браузер сам к якорю (/#pricing) не прокручивает.
  const landingVisible = !initializing && !session;
  useEffect(() => {
    if (!landingVisible || returning || !window.location.hash) return;
    const id = decodeURIComponent(window.location.hash.slice(1));
    const frame = requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView());
    return () => cancelAnimationFrame(frame);
  }, [landingVisible, returning]);

  // Якорь сменили без щелчка по странице (адресная строка, «назад»): браузер уже прокрутил по оценкам.
  useEffect(() => {
    const onHashChange = () => {
      flushSync(() => setDeferBelowFold(false));
      document.getElementById(decodeURIComponent(window.location.hash.slice(1)))?.scrollIntoView();
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  if (initializing) return null;
  if (session) return <Navigate to="/books" replace />;

  return (
    <div className="as doc-page" onClickCapture={showAllBeforeAnchor} style={{ minHeight: '100dvh', background: 'var(--bg)', color: 'var(--ink)', overflowX: 'hidden' }}>
      <LandingNav />
      <main>
        <LandingHero />
        <LandingTrust />
        {/* Секции ниже первого экрана: браузер не считает их стили и раскладку, пока их не прокрутят. */}
        <div className={deferClass}><LandingRelationsSection /></div>
        <div className={deferClass}><LandingStart /></div>
        <div className={deferClass}><LandingFeatures /></div>
        <div className={deferClass}><LandingArchive /></div>
        <div className={deferClass}><LandingPricing /></div>
        <div className={deferClass}><LandingFAQ /></div>
        <div className={deferClass}><LandingCTA /></div>
      </main>
      <div className={deferClass}><LandingFooter /></div>
    </div>
  );
}

// ─── Nav ──────────────────────────────────────────────────────────────────────

function LandingNav() {
  const [scrolled, setScrolled] = useState(false);
  const [pastFirstScreen, setPastFirstScreen] = useState(false);
  useEffect(() => {
    const fn = () => {
      setScrolled(window.scrollY > 40);
      setPastFirstScreen(window.scrollY > window.innerHeight);
    };
    // Пререндер могли прокрутить до того, как страница смонтирована.
    fn();
    window.addEventListener('scroll', fn, { passive: true });
    return () => window.removeEventListener('scroll', fn);
  }, []);
  return (
    <header className={pastFirstScreen ? 'lnd-header lnd-header--past' : 'lnd-header'} style={{
      position: 'fixed', top: 0, left: 0, right: 0, zIndex: 30,
      padding: 'clamp(14px,2vw,18px) clamp(20px,4vw,56px)',
      display: 'flex', alignItems: 'center', gap: 16,
      background: scrolled ? 'var(--bg-deep)' : 'transparent',
      borderBottom: `1px solid ${scrolled ? 'var(--border-soft)' : 'transparent'}`,
      transition: 'background 0.25s ease-out, border-color 0.25s ease-out',
    }}>
      <Link to="/" aria-label="Авторская студия — на главную" style={{ display: 'flex', alignItems: 'center', gap: 10, textDecoration: 'none', flexShrink: 0, padding: 11, margin: -11 }}>
        <LogoMark size={22} />
        <span className="lnd-nav-word" style={{ font: '500 var(--fs-sm) var(--font-mono)', letterSpacing: '0.18em', textTransform: 'uppercase', color: 'var(--ink)', whiteSpace: 'nowrap' }}>авторская студия</span>
      </Link>
      <div style={{ flex: 1 }} />
      <nav className="lnd-nav-links">
        <a href="#start" style={{ textDecoration: 'none', color: 'inherit' }}>С чего начать</a>
        <a href="#features" style={{ textDecoration: 'none', color: 'inherit' }}>Возможности</a>
        <a href="#pricing" style={{ textDecoration: 'none', color: 'inherit' }}>Цены</a>
        <a href="#faq" style={{ textDecoration: 'none', color: 'inherit' }}>Вопросы</a>
      </nav>
      <span className="lnd-nav-sep" style={{ width: 1, height: 18, background: 'var(--border-soft)', flexShrink: 0 }} />
      <Link to="/login" className="lnd-nav-login" style={{ fontSize: 'var(--fs-ui)', textDecoration: 'none', padding: '12px 6px', margin: '-12px -6px', whiteSpace: 'nowrap' }}>Войти</Link>
      <Link to="/login?tab=signup" onClick={() => trackGoal('cta_signup_nav')} className="btn btn--primary lnd-nav-signup" style={{ height: 44, padding: '0 16px', fontSize: 'var(--fs-ui)', textDecoration: 'none', whiteSpace: 'nowrap', flexShrink: 0 }}>
        <span>Начать<span className="lnd-nav-signup-rest"> писать бесплатно</span></span>
      </Link>
    </header>
  );
}

// ─── Hero ─────────────────────────────────────────────────────────────────────

function LandingHero() {
  // Страница смонтирована поверх пререндера: заголовок уже на экране, вход с нуля не проигрываем.
  const overPrerender = useContext(PageEntranceContext);

  return (
    <section className="lnd-hero">
      <div className="lnd-hero-backdrop" aria-hidden="true" />
      <div className="lnd-hero-inner">
        <div className="lnd-hero-grid">
          <motion.div
            className="lnd-hero-text"
            variants={heroContainerVariants}
            initial={overPrerender ? false : 'initial'}
            animate="animate"
          >
            <motion.h1 variants={heroItemVariants} className="lnd-hero-title">
              Редактор для тех, кто пишет книги
            </motion.h1>
            <motion.p variants={heroItemVariants} className="lnd-hero-lead">
              Держите под рукой героев, их отношения и события книги. Начните с нуля или перенесите рукопись из Word.
            </motion.p>
            <motion.div variants={heroItemVariants} className="lnd-hero-actions">
              <SpotlightButton to="/login?tab=signup" className="btn btn--primary lnd-hero-btn" onClick={() => trackGoal('cta_signup_hero')}>
                Начать писать бесплатно
              </SpotlightButton>
              <Link to="/demo" className="btn lnd-hero-btn lnd-hero-btn--second" onClick={() => trackGoal('cta_demo_hero')}>
                Попробовать без регистрации
              </Link>
            </motion.div>
            <motion.p variants={heroItemVariants} className="lnd-hero-note">
              Одна книга бесплатно навсегда. Без банковской карты.
            </motion.p>
          </motion.div>
          {/* Окно без входной анимации: это крупнейшая картинка первого экрана (LCP). */}
          <LandingHeroEditor />
        </div>
      </div>
    </section>
  );
}

// ─── Trust bar ───────────────────────────────────────────────────────────────

const TRUST_ITEMS = [
  { icon: 'feather' as const, text: 'Без нейросети' },
  { icon: 'note' as const, text: 'Импорт из Word' },
  { icon: 'history' as const, text: 'История версий' },
  { icon: 'download' as const, text: 'Архив книги бесплатно' },
];

function LandingTrust() {
  return (
    <section style={{ padding: '28px clamp(20px,4vw,56px)', background: 'var(--bg)', borderBottom: '1px solid var(--border-soft)' }}>
      <div className="lnd-max" style={{ display: 'flex', justifyContent: 'center', flexWrap: 'wrap', gap: '20px 40px' }}>
        {TRUST_ITEMS.map((t) => (
          <div key={t.text} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Icon name={t.icon} size={15} />
            <span style={{ font: '500 var(--fs-ui) var(--font-ui)', color: 'var(--ink-2)', letterSpacing: '0.01em' }}>{t.text}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

// ─── Отношения героев ─────────────────────────────────────────────────────────

function LandingRelationsSection() {
  return (
    <section style={{ padding: 'clamp(36px,5vw,64px) clamp(20px,4vw,56px)', background: 'var(--bg)' }}>
      <div className="lnd-max">
        <div className="lnd-feat-row lnd-feat-row--first">
          <div>
            <h2 className="lnd-split-title">Отношения героев меняются по главам</h2>
            <p className="lnd-split-text">
              Союзники ссорятся, случайные попутчики становятся близкими. Выберите главу и посмотрите, кем
              герои были друг другу в этот момент.
            </p>
          </div>
          <div>
            <div data-theme="dark"><LandingRelations /></div>
            <p className="lnd-split-note">Герои учебной книги «Город, которого нет».</p>
            <Link to="/svyazi-personazhey" className="lnd-more-link">Как вести связи героев по главам</Link>
          </div>
        </div>
      </div>
    </section>
  );
}

// ─── Архив книги ──────────────────────────────────────────────────────────────

// Состав — из bookArchiveExport.ts: настоящие имена файлов в ZIP.
const ARCHIVE_FILES = [
  { name: 'Рукопись.md', text: 'весь текст по главам и заметки, откроется в любом редакторе' },
  { name: 'images', text: 'обложка, портреты героев и картинки из глав' },
  { name: 'archive.json', text: 'герои, связи, карта и хронология, чтобы восстановить книгу в студии' },
];

function LandingArchive() {
  return (
    <section style={{ padding: 'clamp(36px,5vw,64px) clamp(20px,4vw,56px)', background: 'var(--bg-deep)', borderTop: '1px solid var(--border-soft)' }}>
      <div className="lnd-max">
        <div className="lnd-feat-row lnd-feat-row--first">
          <div>
            <h2 className="lnd-split-title">Книгу можно забрать целиком</h2>
            <p className="lnd-split-text">
              На любом тарифе вы можете скачать всю книгу вместе с героями, картой и заметками. Из этого
              архива её можно восстановить в студии, если на тарифе есть место.
            </p>
            <p className="lnd-split-text">
              Текст сохраняется сам, прежний вариант главы можно вернуть из истории версий. Рукопись видите
              только вы, пока сами не пригласите соавтора или не создадите ссылку для чтения.
            </p>
          </div>
          <dl className="lnd-archive">
            {ARCHIVE_FILES.map((f) => (
              <div key={f.name}>
                <dt>{f.name}</dt>
                <dd>{f.text}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </section>
  );
}

// ─── FAQ ──────────────────────────────────────────────────────────────────────

function FAQItem({ q, a, index, defaultOpen = false }: { q: string; a: string; index: number; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const panelId = `faq-panel-${index}`;

  return (
    <div style={{ borderTop: '1px solid var(--border-soft)', padding: '13px 0' }}>
      <button
        onClick={() => setOpen((o) => !o)}
        className="faq-trigger"
        aria-expanded={open}
        aria-controls={panelId}
        style={{ display: 'flex', width: '100%', background: 'none', border: 'none', padding: '11px 0', cursor: 'pointer', textAlign: 'left', alignItems: 'flex-start', gap: 16 }}
      >
        <span style={{ font: '500 var(--fs-ui) var(--font-mono)', color: 'var(--ink-3)', letterSpacing: '0.06em', marginTop: 4, flexShrink: 0 }}>
          {String(index + 1).padStart(2, '0')}
        </span>
        <span style={{ flex: 1, font: '500 19px var(--font-serif)', color: 'var(--ink)', letterSpacing: '-0.005em' }}>{q}</span>
        <span className={`faq-chevron${open ? ' open' : ''}`} style={{ marginTop: 6, flexShrink: 0 }}>
          <Icon name="chevd" size={16} />
        </span>
      </button>
      <div id={panelId} className={`faq-body${open ? ' open' : ''}`} role="region">
        <div>
          <p style={{ font: '400 var(--fs-lg)/1.65 var(--font-serif)', color: 'var(--ink-2)', marginTop: 14, paddingLeft: 42, maxWidth: 680 }}>{a}</p>
        </div>
      </div>
    </div>
  );
}

function LandingFAQ() {
  const items = [
    { q: 'Что будет, если я перестану платить?', a: 'Книги останутся в аккаунте, их можно читать, править и скачивать в TXT, HTML и Markdown. Созданное сверх бесплатного лимита не удалится, но новое добавить не получится. Из истории версий останутся 10 последних автокопий каждой главы.' },
    { q: 'Кто видит мою рукопись?', a: 'Только вы, пока сами не пригласите соавтора или не создадите ссылку для чтения. Ссылку можно отозвать в любой момент. Книги хранятся в облачной базе данных с шифрованием.' },
    { q: 'Как скачать книгу?', a: 'В разделе «Экспорт». TXT, HTML, Markdown и полный архив бесплатно, DOCX, PDF, EPUB и FB2 на Pro. EPUB открывается в большинстве читалок, FB2 привычен русскоязычным читалкам и Литрес.' },
    { q: 'Можно ли вернуть прежний вариант главы?', a: 'Да, из истории версий. Бесплатно хранятся 10 последних автокопий главы, на Pro автокопии за 30 дней и версии с вашими названиями. Удалённую главу можно вернуть из корзины в течение 30 дней.' },
    { q: 'Можно ли загрузить рукопись из Word или Scrivener?', a: 'Да. DOCX, TXT и Markdown бесплатно, FB2 и EPUB на Pro. Если в файле Word есть таблицы, сноски или правки, студия предупредит об этом до создания книги. Из Scrivener сначала сохраните проект в DOCX.' },
    { q: 'Нейросеть пишет за меня?', a: 'Нет. Студия хранит главы, героев и версии, а текст пишете вы.' },
    { q: 'Чем студия отличается от Google Docs?', a: 'Там книга превращается в длинный файл или папку с файлами. Здесь у неё есть главы, герои со связями, хронология, карта мира и энциклопедия.' },
    { q: 'Я начинающий автор. Мне подойдёт?', a: 'Да. Создайте книгу и пишите: слева главы, в центре текст. Герои, карта и хронология подождут, пока не понадобятся.' },
    { q: 'Я пишу не роман. Подойдёт?', a: 'Стихи и эссе подойдут без оговорок. Нон-фикшн тоже, особенно книга с главами и частями. Сценарий можно писать обычным текстом, специальной разметки для него нет.' },
    { q: 'Как сообщить об ошибке или предложить идею?', a: 'Напишите на почту или в Telegram, ответ обычно приходит в течение суток. У подписчиков Pro есть закрытый чат с разработчиком, их пожелания влияют на то, что появится раньше.' },
  ];
  useJsonLd('faq', faqJsonLd(items));
  return (
    <section id="faq" style={{ padding: 'clamp(40px,10vw,120px) clamp(20px,4vw,56px)', background: 'var(--bg)' }}>
      <div className="lnd-max" style={{ maxWidth: 920 }}>
        <div style={{ marginBottom: 80, maxWidth: 780 }}>
          <h2 style={{ font: '600 clamp(32px,4vw,56px)/1.05 var(--font-serif)', letterSpacing: '-0.018em', marginBottom: 16, color: 'var(--ink)' }}>Частые вопросы</h2>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          {items.map((item, i) => (
            <FAQItem key={i} q={item.q} a={item.a} index={i} defaultOpen={i === 0} />
          ))}
        </div>
      </div>
    </section>
  );
}

// ─── CTA ──────────────────────────────────────────────────────────────────────

function LandingCTA() {
  const decoRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = decoRef.current;
    if (!el) return;
    const onScroll = () => {
      const rect = el.parentElement!.getBoundingClientRect();
      const centerOffset = (window.innerHeight / 2 - rect.top - rect.height / 2) * 0.25;
      el.style.transform = `translateY(calc(-50% + ${centerOffset}px)) rotate(-8deg)`;
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <section style={{ padding: 'clamp(48px,12vw,140px) clamp(20px,4vw,56px)', background: 'var(--bg-deep)', borderTop: '1px solid var(--border-soft)', position: 'relative', overflow: 'hidden' }}>
      <div ref={decoRef} className="lnd-cta-deco" style={{ position: 'absolute', right: -100, top: '50%', transform: 'translateY(-50%) rotate(-8deg)', color: 'var(--surface-2)', pointerEvents: 'none', letterSpacing: '-0.04em', userSelect: 'none' }} aria-hidden="true">книга</div>
      <motion.div
        style={{ position: 'relative', maxWidth: 880, margin: '0 auto', textAlign: 'center' }}
        variants={revealVariants}
        initial="initial"
        whileInView="animate"
        viewport={{ once: true, margin: '-80px' }}
      >
        <h2 style={{ font: '600 clamp(44px,6vw,76px)/1.02 var(--font-serif)', letterSpacing: '-0.022em', marginBottom: 24, color: 'var(--ink)' }}>
          Садитесь за свою <em style={{ fontWeight: 500, color: 'var(--accent-2)' }}>книгу</em><br />сегодня вечером
        </h2>
        <p style={{ font: '400 18px/1.55 var(--font-serif)', color: 'var(--ink-2)', maxWidth: 560, margin: '0 auto 40px' }}>
          Начните с первой главы или перенесите рукопись из Word. Одну книгу можно вести бесплатно сколько угодно.
        </p>
        <div style={{ display: 'inline-flex', gap: 14, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'center' }}>
          <SpotlightButton to="/login?tab=signup" className="btn btn--primary" style={{ height: 50, padding: '0 28px', fontSize: 'var(--fs-lg)', display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }} onClick={() => trackGoal('cta_signup_final')}>
            Начать писать бесплатно
          </SpotlightButton>
          <Link to="/demo" onClick={() => trackGoal('cta_demo_final')} className="btn" style={{ height: 50, padding: '0 22px', fontSize: 'var(--fs-md)', display: 'inline-flex', alignItems: 'center', gap: 8, textDecoration: 'none' }}>
            Попробовать без регистрации
          </Link>
        </div>
      </motion.div>
    </section>
  );
}

// ─── Footer ───────────────────────────────────────────────────────────────────

function TgIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" style={{ flexShrink: 0, opacity: 0.75 }}>
      <path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z"/>
    </svg>
  );
}

function VkIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" style={{ flexShrink: 0, opacity: 0.75 }}>
      <path d="M15.684 0H8.316C1.592 0 0 1.592 0 8.316v7.368C0 22.408 1.592 24 8.316 24h7.368C22.408 24 24 22.408 24 15.684V8.316C24 1.592 22.408 0 15.684 0zm3.692 17.123h-1.744c-.66 0-.862-.525-2.049-1.714-1.033-1-1.49-1.135-1.744-1.135-.356 0-.458.102-.458.593v1.576c0 .424-.135.678-1.253.678-1.846 0-3.896-1.118-5.335-3.202C4.624 10.857 4.03 8.57 4.03 8.096c0-.254.102-.491.593-.491h1.744c.44 0 .61.203.78.677.864 2.49 2.303 4.675 2.896 4.675.22 0 .322-.102.322-.66V9.721c-.068-1.186-.695-1.287-.695-1.71 0-.204.17-.407.44-.407h2.744c.373 0 .508.203.508.643v3.473c0 .372.17.508.271.508.22 0 .407-.136.813-.542 1.253-1.406 2.151-3.574 2.151-3.574.119-.254.322-.491.762-.491h1.744c.525 0 .643.27.525.643-.22 1.017-2.354 4.031-2.354 4.031-.186.305-.254.44 0 .78.186.254.796.779 1.203 1.253.745.847 1.32 1.558 1.473 2.05.17.49-.085.745-.576.745z"/>
    </svg>
  );
}

function LandingFooter() {
  return (
    <footer style={{ padding: 'clamp(36px,5vw,56px) clamp(20px,4vw,56px) 36px', background: 'var(--bg-void)', borderTop: '1px solid var(--border-soft)' }}>
      <div className="lnd-max">
        <div className="lnd-footer-grid">
          <div>
            <Link to="/" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 0', margin: '-10px 0 4px', textDecoration: 'none' }}>
              <LogoMark size={20} />
              <span style={{ font: '500 var(--fs-meta) var(--font-mono)', letterSpacing: '0.18em', textTransform: 'uppercase', color: 'var(--ink-2)' }}>авторская студия</span>
            </Link>
            <p style={{ font: '400 var(--fs-md)/1.65 var(--font-serif)', color: 'var(--ink-3)', fontStyle: 'italic', maxWidth: 340 }}>
              «Корна исчезла за одну ночь, и никто из тех, кто жил в Терее, не желал в это верить.»{' '}
              <span style={{ fontStyle: 'normal', fontSize: 'var(--fs-meta)', color: 'var(--ink-3)' }}>— из учебной книги «Город, которого нет»</span>
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '9px 24px', marginTop: 20 }}>
              <Link to="/login?tab=signup" className="lnd-foot-link" style={{ fontSize: 'var(--fs-ui)', textDecoration: 'none' }}>Начать писать бесплатно</Link>
              <Link to="/login" className="lnd-foot-link" style={{ fontSize: 'var(--fs-ui)', textDecoration: 'none' }}>Войти</Link>
            </div>
          </div>
          {([
            ['Продукт', [
              { label: 'Возможности', href: '#features' },
              { label: 'Импорт из Word', href: '/import-docx' },
              { label: 'Связи персонажей', href: '/svyazi-personazhey' },
              { label: 'Цены', href: '#pricing' },
              { label: 'Вопросы', href: '#faq' },
            ]],
            ['Авторам', [
              { label: 'Анкета персонажа', href: '/anketa-personazha' },
              { label: 'Генератор имён', href: '/generator-imen' },
              { label: 'Калькулятор авторских листов', href: '/avtorskiy-list' },
              { label: 'Word в FB2 и EPUB', href: '/docx-v-fb2' },
              { label: 'Программы для писателей', href: '/programmy-dlya-pisateley' },
            ]],
            ['Новости и общение', [
              { label: 'Помощь', href: '/help' },
              { label: 'История изменений', href: '/changelog' },
              { label: 'Дорожная карта', href: '/roadmap' },
              { label: 'Telegram', href: 'https://t.me/avtorstudio_app', icon: <TgIcon /> },
              { label: 'ВКонтакте', href: 'https://vk.com/avtorstudio_app', icon: <VkIcon /> },
            ]],
          ] as [string, { label: string; href: string; icon?: ReactNode }[]][]).map(([title, links]) => (
            <div key={title}>
              <div style={{ font: '500 var(--fs-label) var(--font-mono)', letterSpacing: '0.16em', textTransform: 'uppercase', color: 'var(--ink-3)', marginBottom: 14 }}>{title}</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
                {links.map(({ label, href, icon }) => {
                  const content = icon
                    ? <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>{icon}{label}</span>
                    : label;
                  return href.startsWith('/') ? (
                    <Link key={label} to={href} className="lnd-foot-link" style={{ fontSize: 'var(--fs-ui)', textDecoration: 'none' }}>{content}</Link>
                  ) : href.startsWith('#') ? (
                    <a key={label} href={href} className="lnd-foot-link" style={{ fontSize: 'var(--fs-ui)', textDecoration: 'none' }}>{content}</a>
                  ) : (
                    <a key={label} href={href} className="lnd-foot-link" style={{ fontSize: 'var(--fs-ui)', textDecoration: 'none' }} rel="noopener noreferrer" target="_blank">{content}</a>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, paddingTop: 24, borderTop: '1px solid var(--border-soft)', font: '400 var(--fs-meta) var(--font-mono)', color: 'var(--ink-3)', letterSpacing: '0.04em', flexWrap: 'wrap' }}>
          <span>© 2026 Авторская студия</span>
          <a href="https://t.me/avtorstudio_app" className="lnd-foot-icon" aria-label="Telegram" rel="noopener noreferrer" target="_blank"><TgIcon /></a>
          <a href="https://vk.com/avtorstudio_app" className="lnd-foot-icon" aria-label="ВКонтакте" rel="noopener noreferrer" target="_blank"><VkIcon /></a>
          <span>·</span>
          <Link to="/terms" className="lnd-foot-link--sub" style={{ textDecoration: 'none' }}>Соглашение</Link>
          <Link to="/privacy" className="lnd-foot-link--sub" style={{ textDecoration: 'none' }}>Конфиденциальность</Link>
          <Link to="/offer" className="lnd-foot-link--sub" style={{ textDecoration: 'none' }}>Оферта</Link>
          <span style={{ flex: 1 }} />
          <span>Самозанятый Добриев Хамзат Юсупович · ИНН 290133229106 · г. Назрань ·</span>
          <a href="mailto:hello@avtorstudio.com" className="lnd-foot-link--sub" style={{ textDecoration: 'none' }} rel="noopener noreferrer">hello@avtorstudio.com</a>
        </div>
      </div>
    </footer>
  );
}
