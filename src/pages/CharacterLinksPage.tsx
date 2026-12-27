// Поисковая страница «Связи персонажей и история отношений по главам» (G-22).
import { Link } from 'react-router-dom';
import { LandingRelations } from '../components/LandingRelations';
import { LogoMark } from '../components/LogoMark';
import { usePageMeta } from '../lib/usePageMeta';
import { breadcrumbJsonLd, useJsonLd } from '../lib/useJsonLd';

export default function CharacterLinksPage() {
  usePageMeta({
    title: 'Связи персонажей и карта отношений по главам — Авторская студия',
    description: 'Ведите двусторонние отношения героев, секретные связи и историю их изменений по главам. Граф отношений и подсказки рядом с текстом рукописи.',
    path: '/svyazi-personazhey',
    preview: {
      title: 'Связи персонажей, которые меняются по главам',
      description: 'Двусторонние роли, секретные связи и граф отношений, привязанный к главам книги.',
    },
  });
  useJsonLd('breadcrumb', breadcrumbJsonLd('Связи персонажей', '/svyazi-personazhey'));

  return (
    <div className="as doc-page" style={{ minHeight: '100dvh', background: 'var(--bg)', padding: '56px 24px 80px' }}>
      <article style={{ maxWidth: 720, margin: '0 auto', overflowWrap: 'break-word' }}>
        <header style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, marginBottom: 48, flexWrap: 'wrap' }}>
          <Link to="/" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 0', margin: '-10px 0', textDecoration: 'none' }}>
            <LogoMark size={20} />
            <span style={{ font: '500 var(--fs-sm) var(--font-mono)', letterSpacing: '0.18em', textTransform: 'uppercase', color: 'var(--ink-2)' }}>авторская студия</span>
          </Link>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            <Link to="/demo" className="btn btn--sm">Демо</Link>
            <Link to="/login?tab=signup" className="btn btn--primary btn--sm">Начать бесплатно</Link>
          </div>
        </header>

        <p style={{ font: '500 var(--fs-label) var(--font-mono)', letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--accent)', marginBottom: 12 }}>
          Мир книги · Персонажи и граф связей
        </p>
        <h1 style={{ font: '600 clamp(28px, 4.5vw, 42px)/1.12 var(--font-serif)', letterSpacing: '-0.02em', color: 'var(--ink)', marginBottom: 16 }}>
          Связи персонажей, которые меняются по главам
        </h1>
        <p style={{ font: '400 var(--fs-lg)/1.65 var(--font-serif)', color: 'var(--ink-2)', marginBottom: 36 }}>
          В длинном романе союзники становятся врагами, а тайны раскрываются не сразу. Вместо одного статичного
          ярлыка на всю книгу Авторская студия хранит историю отношений по главам и показывает актуальную картину
          рядом с текстом.
        </p>

        <section style={{ marginBottom: 40 }}>
          <h2 style={{ font: '600 var(--fs-title)/1.25 var(--font-serif)', color: 'var(--ink)', marginBottom: 12 }}>
            Сравните три главы
          </h2>
          <p style={{ font: '400 var(--fs-md)/1.7 var(--font-ui)', color: 'var(--ink-2)', marginBottom: 16 }}>
            Иней и Лето — герои учебной книги. Выберите главу и посмотрите, кем они стали друг для друга.
          </p>
          <LandingRelations />
        </section>

        <section style={{ marginBottom: 32 }}>
          <h2 style={{ font: '600 var(--fs-title)/1.25 var(--font-serif)', color: 'var(--ink)', marginBottom: 12 }}>
            Двусторонние роли и секретные связи
          </h2>
          <p style={{ font: '400 var(--fs-md)/1.7 var(--font-ui)', color: 'var(--ink-2)', marginBottom: 12 }}>
            У каждой связи задаются обе стороны: кем второй герой приходится первому и наоборот — например,
            «Наставник / Ученица» или «Подозреваемый / Давний знакомый». Если связь скрыта от остальных персонажей
            или читателя, её можно пометить как секретную.
          </p>
        </section>

        <section style={{ marginBottom: 32 }}>
          <h2 style={{ font: '600 var(--fs-title)/1.25 var(--font-serif)', color: 'var(--ink)', marginBottom: 12 }}>
            Переломные моменты на карте отношений
          </h2>
          <p style={{ font: '400 var(--fs-md)/1.7 var(--font-ui)', color: 'var(--ink-2)', marginBottom: 12 }}>
            В карточке персонажа открывается интерактивный граф окружения с выбором момента книги: от исходного
            состояния до любой главы. Переключите главу — и граф покажет, кем герои были друг для друга именно в
            этой точке сюжета.
          </p>
          <p style={{ font: '400 var(--fs-md)/1.7 var(--font-ui)', color: 'var(--ink-2)', margin: 0 }}>
            Когда вы пишете сцену в редакторе, имена и прозвища героев подсвечиваются прямо в тексте, а в правой
            панели видны участники текущей главы и их отношения к концу этой главы.
          </p>
        </section>

        <section
          style={{
            marginBottom: 36,
            padding: '20px 22px',
            background: 'var(--surface)',
            border: '1px solid var(--border-soft)',
            borderRadius: 12,
          }}
        >
          <h2 style={{ font: '600 var(--fs-lg)/1.3 var(--font-serif)', color: 'var(--ink)', margin: '0 0 10px' }}>
            Перенос в продолжение серии
          </h2>
          <p style={{ font: '400 var(--fs-md)/1.7 var(--font-ui)', color: 'var(--ink-2)', margin: 0 }}>
            Если роман вырастает в серию, не придётся заново заполнять картотеку: при создании второго тома герои,
            их актуальные связи, локации и карта мира переносятся одним действием. На бесплатном тарифе доступна
            одна книга, поэтому для второго тома нужен Pro или Lifetime.
          </p>
        </section>

        <p style={{ font: '400 var(--fs-ui)/1.6 var(--font-ui)', color: 'var(--ink-3)', marginBottom: 16 }}>
          В демо открыты карточки героев и граф их связей. Историю по главам вы ведёте уже в своей книге.
        </p>
        <div
          style={{
            display: 'flex',
            gap: 12,
            flexWrap: 'wrap',
            alignItems: 'center',
            paddingTop: 24,
            borderTop: '1px solid var(--border-soft)',
          }}
        >
          <Link to="/demo?view=characters" className="btn btn--primary">Открыть героев в демо без регистрации</Link>
          <Link to="/login?tab=signup" className="btn">Создать свою книгу</Link>
          <Link to="/anketa-personazha" className="tap-area" style={{ marginLeft: 'auto', font: '400 var(--fs-ui) var(--font-ui)', color: 'var(--accent)', textDecoration: 'none' }}>
            Анкета персонажа →
          </Link>
          <Link to="/import-docx" className="tap-area" style={{ font: '400 var(--fs-ui) var(--font-ui)', color: 'var(--accent)', textDecoration: 'none' }}>
            Импорт рукописи из Word →
          </Link>
        </div>
      </article>
    </div>
  );
}
