import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Кнопки-метки переносятся на несколько рядов. На телефоне высота и зазор вместе дают 44 px между рядами
// (docs/design.md, Min touch target): иначе палец попадает в соседний ряд.
// На Windows Git отдаёт файл с CRLF, а выражения ниже ищут \n.
const css = readFileSync('src/styles/design-system.css', 'utf8').replace(/\r\n/g, '\n');
const phone = [...css.matchAll(/@media \(max-width: 768px\)(?:, \(pointer: coarse\))? \{([\s\S]*?)\n\}/g)].map(([, body]) => body).join('\n');

describe('ряды кнопок-меток на телефоне', () => {
  it.each([
    ['жанры книги', '.genre-tags', '.genre-tags button'],
    ['тип заметки и звуки', '.note-kinds', '.note-kind-chip'],
  ])('%s: 44 px между рядами', (_, row, chip) => {
    const px = (selector: string, prop: string) =>
      Number(phone.match(new RegExp(`\\n  ${selector.replace(/\./g, '\\.')} \\{[^}]*\\b${prop}: (\\d+)px`))?.[1]);
    expect(px(row, 'gap') + px(chip, 'min-height')).toBe(44);
  });

  it.each(['src/pages/Notes.tsx', 'src/components/AmbientSoundControl.tsx'])('%s: ряд меток берёт общий зазор', (file) => {
    expect(readFileSync(file, 'utf8')).toContain('className="note-kinds"');
  });

  it('пункты меню на телефоне 44 px', () => {
    expect(css).toMatch(/@media \(max-width: 767px\), \(pointer: coarse\) \{\n  \.ctx-item, \.sb-dropdown-item \{ min-height: 44px; \}/);
  });

  it('окно «Поделиться прогрессом»: кнопки на телефоне 44 px, инлайновая высота их не сжимает', () => {
    expect(css).toMatch(/@media \(max-width: 767px\) \{\n  \.progress-share [^}]*\}\n  \.progress-share \.btn \{ min-height: 44px; \}/);
    expect(readFileSync('src/components/ShareProgressModal.tsx', 'utf8')).not.toContain('minHeight');
  });

  it('строка состояния редактора на телефоне: дневная цель и «Поделиться прогрессом» 44 px', () => {
    const phoneBar = css.match(/@media \(max-width: 479px\) \{\n  \.status [\s\S]*?\n\}/)![0];
    expect(phoneBar).toContain('height: calc(45px');
    expect(phoneBar).toContain('.status-icon-btn { width: 44px; height: 44px;');
    expect(css).toMatch(/\.status__goal \{[^}]*align-self: stretch/);
  });

  it('доска и заметки: синопсис нажимается всем полем, ссылка на главу 40 px (снизу начинается текст заметки)', () => {
    expect(css).toMatch(/\.cork-card__synopsis \{ min-height: 64px;/);
    expect(readFileSync('src/components/CorkCard.tsx', 'utf8')).toContain('className="cork-card__synopsis"');
    expect(css).toMatch(/@media \(hover: none\) \{[^@]*\.note-card__chapter \{ padding: 14px 0; margin: -14px 0; \}/);
    // Длинная подпись типа не вытесняет главу: обе колонки сжимаются, справа место под ручку.
    expect(css).toMatch(/\.note-card__head \{[^}]*grid-template-columns: minmax\(0, auto\) minmax\(0, auto\)/);
    expect(css).toMatch(/@media \(hover: none\) \{[^@]*\.note-card__head \{ padding-right: 32px; \}/);
  });

  it('лента хронологии: ручка события берётся пальцем на 44 px, а не на высоту значка', () => {
    expect(css).toMatch(/\.tap-area::after \{[^}]*height: 44px/);
    const handle = readFileSync('src/components/TimelineLane.tsx', 'utf8').match(/<div\s+\{\.\.\.attributes\}[\s\S]*?title="Перетащить"/)![0];
    expect(handle).toContain('className="tap-area"');
  });

  it('страницы из писем и приглашений: единственная ссылка-выход нажимается на 44 px', () => {
    for (const file of ['src/components/TokenAction.tsx', 'src/pages/Invite.tsx', 'src/pages/ShareBook.tsx']) {
      const links = readFileSync(file, 'utf8').match(/<Link [^>]*>/g)!;
      expect(links.length, file).toBeGreaterThan(0);
      for (const link of links) expect(link, file).toContain('tap-area');
    }
  });

  it('окна «Превратить сцену» и «Вставить в главу»: выбор места и главы 44 px под палец', () => {
    expect(css).toMatch(/@media \(max-width: 767px\), \(pointer: coarse\) \{\n  \.draft-scene-banner__select, \.draft-scene-banner__seg-btn \{ min-height: 44px; \}/);
  });

  it('«Назад к вариантам» в окне новой книги и название события: 44 px под палец', () => {
    expect(readFileSync('src/components/OnboardingForkModal.tsx', 'utf8')).toMatch(/className="tap-area"\s+onClick=\{\(\) => setStep\('cards'\)\}/);
    expect(phone).toContain('.tl-event-title { min-height: 44px; }');
  });

  it('окно «Ссылка» в редакторе на телефоне: кнопки 44 px', () => {
    expect(css).toContain('@media (max-width: 767px), (pointer: coarse) { .tb-link { --tap: 44px; } }');
    expect(css).toMatch(/\.tb-link__apply \{\s*flex: 1; height: var\(--tap\);/);
    expect(css).toMatch(/\.tb-link \.tb-icon-btn \{ width: var\(--tap\); height: var\(--tap\);/);
  });

  it('меню книги на телефоне: разделы, главы, статус и «Поделиться» 44 px', () => {
    const menu = css.match(/@media \(max-width: 767px\), \(pointer: coarse\) \{\n  \.ctx-item[\s\S]*?\n\}/)![0];
    expect(menu).toContain('.sb-item, .sb-share-btn { min-height: 44px; }');
    expect(menu).toContain('.sb-section-add { width: 44px; height: 44px;');
    expect(menu).toContain('.sb-status-btn { width: 44px; height: 44px;');
    expect(readFileSync('src/components/Sidebar/Sidebar.tsx', 'utf8')).toContain('className="sb-status-btn"');
  });

  it('карточка героя: поле имён, крестик у имени и цитата 44 px', () => {
    expect(phone).toMatch(/\.alias-input \{ min-height: 44px;/);
    expect(phone).toMatch(/\.char-quote \{ min-height: 45px;/);
    expect(css).toContain('.alias-remove-btn::after { content: \'\'; position: absolute; inset: -7px -12px -7px -8px; }');
    const card = readFileSync('src/components/CharacterHeroBlock.tsx', 'utf8');
    expect(card.match(/className="char-quote"/g)).toHaveLength(2);
    expect(card).toContain('className="alias-input"');
  });

  it('окно настроек на телефоне: вкладки, шрифты и выход 44 px', () => {
    const settings = css.match(/@media \(max-width: 767px\), \(pointer: coarse\) \{\n  \.settings-tabs [\s\S]*?\n\}/)![0];
    expect(settings).toContain('.settings-tabs [role="tab"] { min-height: 44px;');
    expect(settings).toContain('.settings-fonts button { height: 44px; }');
    expect(settings).toContain('.settings-signout-btn { min-height: 44px; }');
    expect(readFileSync('src/components/SettingsInterfaceTab.tsx', 'utf8')).not.toMatch(/height: 30\b/);
  });

  it('палитра цвета текста на телефоне: цвет 44 px, шесть в ряд помещаются на экране 320 px', () => {
    expect(css).toContain('@media (max-width: 767px), (pointer: coarse) { .tb-palette { --swatch: 44px; } }');
    expect(css).toMatch(/\.tb-palette__colors button \{\s*width: var\(--swatch\); height: var\(--swatch\)/);
    const [, count, gap] = css.match(/\.tb-palette__colors \{[^}]*repeat\((\d), var\(--swatch\)\); gap: (\d)px/)!.map(Number);
    expect(count * 44 + (count - 1) * gap + 2 * 8 + 2).toBeLessThanOrEqual(320 - 2 * 8);
  });

  it('хронология: «Когда» и «Глава» в карточке события 44 px на телефоне и сенсорном экране', () => {
    const touch = css.match(/@media \(max-width: 767px\), \(pointer: coarse\) \{\n  \.tl-touch-target[\s\S]*?\n\}/)![0];
    expect(touch).toContain('.tl-event-meta .inline-field { min-height: 44px; }');
    expect(readFileSync('src/components/TimelineEventCard.tsx', 'utf8')).toContain('className="tl-event-meta"');
  });

  it('карта: поля, ползунок и кнопки в карточке места на телефоне 44 px', () => {
    expect(css).toContain('.map-sheet :is(.inline-field, .map-popup-select, .map-loc-btn) { min-height: 44px; }');
    expect(css).toMatch(/\.map-sheet input\[type="range"\] \{[^}]*height: 44px/);
    expect(readFileSync('src/components/WorldMap.tsx', 'utf8')).toContain('className="map-sheet"');
  });

  it('карта: в карточке связи поля 44 px, а стрелку списка рисует общий стиль', () => {
    expect(css).toMatch(/@media \(max-width: 767px\), \(pointer: coarse\) \{\n  \.map-conn [^}]*height: 44px/);
    // Инлайновый appearance отключал общую стрелку, а место под свою забирал padding-right: 0 !important.
    expect(readFileSync('src/components/WorldMap.tsx', 'utf8')).not.toContain('appearance:');
  });

  it('карта: карточка места у точки на планшете 44 px', () => {
    const touch = css.match(/@media \(pointer: coarse\) \{\n  \.map-card[\s\S]*?\n\}/)![0];
    expect(touch).toContain('.map-card :is(.inline-field, .map-popup-select, .map-popup-btn) { min-height: 44px; }');
    expect(touch).toMatch(/\.map-card__close \{ width: 44px; height: 44px;/);
  });

  it('планшет: общие кнопки, поля, меню книги и вкладки растут от пальца, а не только от ширины экрана', () => {
    const touch = [...css.matchAll(/@media \(max-width: 76[78]px\), \(pointer: coarse\) \{([\s\S]*?)\n\}/g)].map(([, body]) => body).join('\n');
    for (const rule of [
      '.tb-btn { min-height: 44px; min-width: 44px; }',
      '.btn    { min-height: 44px; }',
      '.input:not(.input--sm) { min-height: 44px; }',
      '.sb-item, .sb-share-btn { min-height: 44px; }',
      '.export-view-tab, .export-fmt-btn, .book-preview-tab, .book-preview-nav-btn, .toggle-row { min-height: 44px; }',
      '.char-tab { min-height: 44px; }',
    ]) expect(touch).toContain(rule);
  });

  it('планшет: ряд форматирования не растягивает панель редактора, иначе режимы уезжают за край', () => {
    const rows = css.match(/@container editor-toolbar \(max-width: 1099px\) \{[\s\S]*?\n  \}/)![0];
    expect(rows).toMatch(/\.editor-toolbar__formatting \{[^}]*grid-row: 2; width: 0; min-width: 100%;/);
  });

  it('карта: список мест на планшете под палец, без подсказки про клавиши', () => {
    const touch = css.match(/@media \(pointer: coarse\) \{\n  \.map-loclist[\s\S]*?\n\}/)![0];
    expect(touch).toMatch(/\.map-loclist__add \{ width: 44px; height: 44px;/);
    expect(touch).toContain('.map-loclist__item, .map-loclist__row { min-height: 44px; }');
    expect(touch).toContain('.map-loclist__hint { display: none; }');
  });
});

// Без этого кнопка шире своего содержимого прижимает его к левому краю: «✓» после «Сохранить» в настройках.
it('содержимое кнопки .btn стоит по центру', () => {
  expect(css.match(/\n\.btn \{[^}]*\}/)![0]).toContain('justify-content: center');
});
