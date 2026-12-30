// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CharacterRelationsBlock, ChapterMomentDropdown, type RelationshipWorkspaceDraft } from './CharacterRelationsBlock';
import type { Character } from '../lib/characters';
import type { CharacterRelationship, RelationshipEvent } from '../lib/relationships';
vi.mock('../lib/supabase', () => ({ supabase: {} }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const characters = [{ id: 'a', name: 'Анна', position: 0 }, { id: 'b', name: 'Борис', position: 1 }] as Character[];
const rel = { id: 'r', char_a_id: 'a', char_b_id: 'b', label_a: 'Враг', label_b: 'Враг', is_secret: false } as CharacterRelationship;
const chapters = [{ id: 'c3', title: 'Глава 3', position: 2, created_at: '' }, { id: 'c12', title: 'Глава 12', position: 11, created_at: '' }];
const event = { id: 'e', relationship_id: 'r', chapter_id: 'c12', chapter_title: 'Глава 12', label_a: 'Союзник', label_b: 'Доверяет', is_secret: true, note: 'Спасение' } as RelationshipEvent;
let root: Root;
let el: HTMLDivElement;
const button = (text: string) => [...el.querySelectorAll('button')].find((b) => b.textContent?.includes(text))!;
async function mount(overrides: Partial<Parameters<typeof CharacterRelationsBlock>[0]> = {}) {
  if (root) {
    act(() => root.unmount());
    document.body.innerHTML = '';
  }
  el = document.createElement('div'); document.body.appendChild(el); root = createRoot(el);
  const props = { activeId: 'a', characters, relationships: [rel], events: [event], chapters,
    chapterId: 'c3', onChapterChange: vi.fn(), onCreate: vi.fn().mockResolvedValue(true), onDelete: vi.fn().mockResolvedValue(true),
    onLabelChange: vi.fn().mockResolvedValue(true), onSaveEvent: vi.fn().mockResolvedValue(undefined), onDeleteEvent: vi.fn().mockResolvedValue(undefined),
    onSelectCharacter: vi.fn(), onNavigateChapter: vi.fn(), ...overrides };
  await act(async () => root.render(<CharacterRelationsBlock {...props} />));
  return props;
}
afterEach(() => { act(() => root?.unmount()); document.body.innerHTML = ''; });

describe('связи только для чтения', () => {
  it('в списке и в истории нет кнопок правки, а сама история видна', async () => {
    await mount({ readOnly: true });
    expect(button('Добавить связь')).toBeUndefined();
    await act(async () => button('Список').click());
    expect(el.querySelector('[aria-label^="Удалить связь"]')).toBeNull();
    await act(async () => button('История').click());
    expect(el.textContent).toContain('Спасение');
    for (const text of ['Исправить исходное', 'Исправить', 'Удалить запись', 'Добавить изменение']) {
      expect(button(text)).toBeUndefined();
    }
  });

  it('пустой список не предлагает добавить связь', async () => {
    await mount({ readOnly: true, relationships: [], events: [] });
    expect(el.textContent).toContain('Связей пока нет');
    expect(el.textContent).not.toContain('Добавьте первую');
  });
});

describe('история, открытая по ссылке', () => {
  const history = () => el.querySelector('[aria-label="История отношений"]');

  it('видна сразу и сообщает о закрытии', async () => {
    const onOpenChange = vi.fn();
    await mount({ readOnly: true, openId: 'r', onOpenChange });
    expect(history()!.textContent).toContain('Спасение');
    await act(async () => el.querySelector<HTMLButtonElement>('[aria-label="Закрыть историю"]')!.click());
    expect(history()).toBeNull();
    expect(onOpenChange).toHaveBeenCalledWith(null);
  });

  it('связь другой пары не открывается', async () => {
    await mount({ readOnly: true, openId: 'nope' });
    expect(history()).toBeNull();
  });
});

describe('тёзки в связях', () => {
  const cast = [
    { id: 'a', name: 'Анна', position: 0, role: 'protagonist' },
    { id: 'b', name: 'Мира Вершинина', position: 1, role: 'protagonist' },
    { id: 'c', name: 'Мира Вершинина', position: 2, role: 'secondary' },
  ] as Character[];
  const main = 'Мира Вершинина · главный герой';

  it('форма новой связи: в списке видно, кто из них кто', async () => {
    await mount({ characters: cast, relationships: [], events: [] });
    await act(async () => button('Добавить связь').click());
    const options = [...el.querySelectorAll('option')].map((o) => o.textContent);
    expect(options).toEqual([main, 'Мира Вершинина · второстепенный']);
    expect(el.querySelector(`[aria-label="Анна → ${main}"]`)).not.toBeNull();
  });

  it('граф, список, вопрос об удалении и история называют одинаково', async () => {
    await mount({ characters: cast, events: [] });
    expect(el.querySelector('[data-character-id="b"]')!.getAttribute('aria-label')).toBe(`Показать связи: ${main}`);
    expect(el.querySelector('[data-character-id="b"] .rel-atlas__surname')!.textContent).toBe('главный герой');
    expect(el.querySelector('[data-relationship-id="r"]')!.getAttribute('aria-label')).toContain(`Анна → ${main}`);
    await act(async () => button('Список').click());
    expect(el.querySelector('.rel-row')!.textContent).toContain(`Анна → ${main}: Враг`);
    await act(async () => { (el.querySelector(`[aria-label="Удалить связь с ${main}"]`) as HTMLElement).click(); });
    expect(document.querySelector('[role="alertdialog"]')!.textContent).toContain(`«Анна — ${main}»`);
    await act(async () => button('История').click());
    expect(el.querySelector('.rel-history')!.textContent).toContain(`Анна ↔ ${main}`);
  });
});

describe('заметка к изменению отношений', () => {
  it('поле растёт вместе с текстом, а не остаётся в одну строку', async () => {
    const height = vi.spyOn(HTMLTextAreaElement.prototype, 'scrollHeight', 'get').mockReturnValue(180);
    try {
      await mount();
      await act(async () => button('Список').click());
      await act(async () => button('История').click());
      await act(async () => [...el.querySelectorAll('button')].find((b) => b.textContent === 'Исправить')!.click());
      const note = el.querySelector('textarea')!;
      expect(note.style.height).toBe('180px');
      expect(note.classList).not.toContain('input--sm'); // у него своя высота в одну строку
    } finally { height.mockRestore(); }
  });
});

describe('связывать не с кем', () => {
  it('единственный герой: кнопка объясняет причину и предлагает создать второго', async () => {
    const onCreateCharacter = vi.fn();
    await mount({ characters: characters.slice(0, 1), relationships: [], events: [], onCreateCharacter });
    expect(button('Добавить связь').disabled).toBe(false);
    await act(async () => button('Добавить связь').click());
    expect(el.querySelector('form')).toBeNull();
    expect(el.querySelector('[role="status"]')!.textContent).toContain('в книге пока один');
    await act(async () => button('Создать ещё одного персонажа').click());
    expect(onCreateCharacter).toHaveBeenCalledOnce();
  });

  it('все уже связаны: причина другая', async () => {
    await mount();
    await act(async () => button('Добавить связь').click());
    expect(el.querySelector('[role="status"]')!.textContent).toContain('уже связан со всеми');
  });
});

describe('фокус в формах связей', () => {
  const three = [...characters, { id: 'c', name: 'Мария', position: 2 } as Character];
  const press = async (b: HTMLButtonElement) => { act(() => b.focus()); await act(async () => b.click()); };
  const inForm = (text: string) => [...el.querySelectorAll<HTMLButtonElement>('form button')].find((b) => b.textContent === text)!;

  it.each(['Отмена', 'Добавить'])('новая связь: фокус в форме, после «%s» — снова на «Добавить связь»', async (label) => {
    await mount({ characters: three });
    await press(button('Добавить связь'));
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Персонаж для связи');
    await press(inForm(label));
    expect(el.querySelector('form')).toBeNull();
    expect(document.activeElement).toBe(button('Добавить связь'));
    // Ещё зажатый Enter не должен открыть форму снова.
    const held = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
    document.activeElement!.dispatchEvent(held);
    expect(held.defaultPrevented).toBe(true);
  });

  it('связь не сохранилась: фокус на кнопке, которой можно повторить', async () => {
    await mount({ characters: three, onCreate: vi.fn().mockResolvedValue(false) });
    await press(button('Добавить связь'));
    act(() => inForm('Добавить').focus());
    await act(async () => { inForm('Добавить').click(); (document.activeElement as HTMLElement).blur(); });
    expect(el.querySelector('form [role="alert"]')).not.toBeNull();
    expect(document.activeElement).toBe(inForm('Добавить'));
  });

  it('вернулись к герою с начатой формой: фокус она не забирает', async () => {
    const props = await mount({ characters: three });
    const started = { creation: { sourceId: 'a', toId: 'c', value: { label_a: 'Сестра', label_b: '', is_secret: false } }, history: null };
    const show = (activeId: string, draft: RelationshipWorkspaceDraft) => act(async () => root.render(<CharacterRelationsBlock {...props} activeId={activeId} draft={draft} onDraftChange={vi.fn()} />));
    await show('b', { creation: null, history: null });
    await show('a', started);
    expect(el.querySelector('form')).not.toBeNull();
    expect(document.activeElement).toBe(document.body);
  });

  it('история: форма забирает фокус и возвращает его на свою кнопку, закрытая история — на «История»', async () => {
    await mount();
    await press(button('Список'));
    await press(button('История'));
    for (const [opener, field] of [['Исправить исходное', 'Анна → Борис'], ['Добавить изменение', 'Глава изменения']]) {
      await press(button(opener));
      expect(document.activeElement?.getAttribute('aria-label')).toBe(field);
      await press(inForm('Отмена'));
      expect(document.activeElement).toBe(button(opener));
    }
    await press(el.querySelector<HTMLButtonElement>('[aria-label="Закрыть историю"]')!);
    expect(document.activeElement).toBe(button('История'));
  });
});

describe('фокус после удаления', () => {
  const three = [...characters, { id: 'c', name: 'Мария', position: 2 } as Character];
  const second = { ...rel, id: 'r2', char_b_id: 'c' } as CharacterRelationship;
  const secondEvent = { ...event, id: 'e2', chapter_id: 'c3', label_a: 'Сосед' } as RelationshipEvent;
  /** Данные живут снаружи, как в приложении: удалённое исчезает из списка. */
  async function mountLive() {
    const props = await mount({ characters: three, relationships: [rel, second], events: [secondEvent, event] });
    function Live() {
      const [rels, setRels] = useState([rel, second]);
      const [events, setEvents] = useState([secondEvent, event]);
      return <CharacterRelationsBlock {...props} relationships={rels} events={events}
        onDelete={async (id) => { setRels((prev) => prev.filter((r) => r.id !== id)); return true; }}
        onDeleteEvent={async (id) => { setEvents((prev) => prev.filter((e) => e.id !== id)); }} />;
    }
    await act(async () => root.render(<Live />));
    await act(async () => button('Список').click());
  }
  const remove = async (opener: HTMLButtonElement) => {
    act(() => opener.focus());
    await act(async () => opener.click());
    const confirm = [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')].find((b) => b.textContent === 'Удалить')!;
    act(() => confirm.focus());
    await act(async () => confirm.click());
  };

  it('связь: на соседнюю, после последней — на «Добавить связь»', async () => {
    await mountLive();
    await remove(el.querySelector<HTMLButtonElement>('[aria-label="Удалить связь с Борис"]')!);
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Удалить связь с Мария');
    // Ещё зажатый Enter не должен открыть вопрос об удалении соседней.
    const held = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
    document.activeElement!.dispatchEvent(held);
    expect(held.defaultPrevented).toBe(true);
    await remove(document.activeElement as HTMLButtonElement);
    expect(document.activeElement).toBe(button('Добавить связь'));
  });

  it('запись истории: на соседнюю, после последней — на «Добавить изменение»', async () => {
    await mountLive();
    await act(async () => button('История').click());
    await act(async () => button('Удалить запись').click());
    const chapter = el.querySelector('.rel-timeline .rel-chapter-link')!.textContent!.match(/После: (.+) →/)![1];
    expect(document.querySelector('[role="alertdialog"]')!.textContent).toContain(`Удалить запись после главы «${chapter}»?`);
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')].find((b) => b.textContent === 'Отмена')!.click());
    await remove(button('Удалить запись'));
    expect(document.activeElement?.textContent).toBe('Исправить');
    await remove(button('Удалить запись'));
    expect(document.activeElement).toBe(button('Добавить изменение'));
  });
});

describe('отношения по главам', () => {
  it('новая связь сохраняет исходного героя при переходе к другому', async () => {
    const props = await mount({ characters: [...characters, { id: 'c', name: 'Мария', position: 2 } as Character] });
    await act(async () => button('Добавить связь').click());
    await act(async () => button('Друг').click());
    await act(async () => root.render(<CharacterRelationsBlock {...props} activeId="b" />));
    await act(async () => el.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(props.onCreate).toHaveBeenCalledWith('c', 'Друг', '', false, 'a');
  });

  it('сбой записи называет причину: при создании, удалении и правке исходного', async () => {
    const offline = () => vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    const reason = 'Нет соединения с сервером. Проверьте интернет и повторите.';
    await mount({ characters: [...characters, { id: 'c', name: 'Мария', position: 2 } as Character], onCreate: offline(), onDelete: offline(), onLabelChange: offline() });

    await act(async () => button('Добавить связь').click());
    await act(async () => el.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    // внутри формы, у кнопки «Добавить»: форма осталась, введённое не пропало
    expect(el.querySelector('form [role="alert"]')?.textContent).toBe(reason);
    await act(async () => button('Отмена').click());
    expect(el.querySelector('[role="alert"]')).toBeNull();

    await act(async () => button('Список').click());
    await act(async () => el.querySelector<HTMLButtonElement>('[aria-label^="Удалить связь"]')!.click());
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')].find((b) => b.textContent === 'Удалить')!.click());
    const dialog = () => document.querySelector('[role="alertdialog"]')!;
    expect(dialog().textContent).toMatch(/Удалить связь «[^»]+ — [^»]+»\?/); // корзин в списке много: видно, та ли
    expect(dialog().querySelector('[role="alert"]')?.textContent).toBe(reason);
    await act(async () => [...dialog().querySelectorAll('button')].find((b) => b.textContent === 'Отмена')!.click());

    await act(async () => button('История').click());
    await act(async () => button('Исправить исходное').click());
    await act(async () => el.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(el.querySelector('.rel-history [role="alert"]')?.textContent).toBe(reason);
  });

  it('чипы предустановленных ролей отображаются, подсвечиваются и переключаются', async () => {
    await mount({ characters: [...characters, { id: 'c', name: 'Мария', position: 2 } as Character] });
    await act(async () => button('Добавить связь').click());

    const presetGroup = el.querySelector('.rel-presets');
    expect(presetGroup).not.toBeNull();
    const chips = [...presetGroup!.querySelectorAll('button.chip')];
    expect(chips.map((c) => c.textContent)).toEqual(['Друг', 'Враг', 'Родственник', 'Союзник', 'Наставник', 'Соперник']);

    // Ни один чип изначально не выбран
    chips.forEach((chip) => {
      expect(chip.classList.contains('chip--accent')).toBe(false);
      expect(chip.getAttribute('aria-pressed')).toBe('false');
    });

    // Кликаем по «Союзник» -> подсвечивается chip--accent, aria-pressed="true"
    const allyChip = button('Союзник');
    await act(async () => allyChip.click());
    expect(allyChip.classList.contains('chip--accent')).toBe(true);
    expect(allyChip.getAttribute('aria-pressed')).toBe('true');

    // Кликаем повторно по «Союзник» -> снимает выбор (toggle/clear)
    await act(async () => allyChip.click());
    expect(allyChip.classList.contains('chip--accent')).toBe(false);
    expect(allyChip.getAttribute('aria-pressed')).toBe('false');

    // Кликаем по «Наставник» -> подсвечивается «Наставник»
    const mentorChip = button('Наставник');
    await act(async () => mentorChip.click());
    expect(mentorChip.classList.contains('chip--accent')).toBe(true);
    expect(mentorChip.getAttribute('aria-pressed')).toBe('true');

    // Кликаем по «Враг» -> переключается на «Враг»
    const enemyChip = button('Враг');
    await act(async () => enemyChip.click());
    expect(enemyChip.classList.contains('chip--accent')).toBe(true);
    expect(enemyChip.getAttribute('aria-pressed')).toBe('true');
    expect(mentorChip.classList.contains('chip--accent')).toBe(false);
  });

  it('готовая роль не стирает вписанное отношение второго героя', async () => {
    const props = await mount({ characters: [...characters, { id: 'c', name: 'Мария', position: 2 } as Character] });
    await act(async () => button('Добавить связь').click());
    const inputB = el.querySelector<HTMLInputElement>('input[aria-label="Мария → Анна"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(inputB, 'тайно завидует');
      inputB.dispatchEvent(new Event('input', { bubbles: true }));
    });
    for (const role of ['Враг', 'Враг', 'Друг']) { // выбрали, сняли, выбрали другую
      await act(async () => button(role).click());
      expect(inputB.value).toBe('тайно завидует');
    }
    await act(async () => el.querySelector<HTMLButtonElement>('form [type="submit"]')!.click());
    expect(props.onCreate).toHaveBeenCalledWith('c', 'Друг', 'тайно завидует', false, 'a');
  });

  it('поля отношений содержат понятные плейсхолдеры и подсказку для произвольных ролей', async () => {
    await mount({ characters: [...characters, { id: 'c', name: 'Мария', position: 2 } as Character] });
    await act(async () => button('Добавить связь').click());

    const inputA = el.querySelector<HTMLInputElement>('input[aria-label="Анна → Мария"]')!;
    expect(inputA).not.toBeNull();
    expect(inputA.placeholder).toBe('друг, соперник, наставник...');

    const inputB = el.querySelector<HTMLInputElement>('input[aria-label="Мария → Анна"]')!;
    expect(inputB).not.toBeNull();
    expect(inputB.placeholder).toContain('Взаимно');

    // При выборе «Наставник» плейсхолдер второго поля наглядно объясняет наследование
    await act(async () => button('Наставник').click());
    expect(inputB.placeholder).toContain('По умолчанию «Наставник»');

    expect(el.textContent).toContain('Можно указать любую свою роль или статус отношений');
  });

  it('удалённая извне связь не прячет несохранённую заметку и позволяет отменить черновик', async () => {
    const props = await mount({ relationships: [] });
    function Harness() {
      const [draft, setDraft] = useState<RelationshipWorkspaceDraft>({ creation: null, history: { relationshipId: 'gone', editing: 'new', value: { chapter_id: 'c3', label_a: 'Друг', label_b: 'Друг', is_secret: false, note: 'Важная несохранённая заметка' } } });
      return <CharacterRelationsBlock {...props} draft={draft} onDraftChange={setDraft} />;
    }
    await act(async () => root.render(<Harness />));
    expect(el.textContent).toContain('Важная несохранённая заметка');
    await act(async () => button('Отменить черновик').click());
    expect(el.textContent).not.toContain('Важная несохранённая заметка');
    expect(button('Добавить связь').disabled).toBe(false);
  });

  it('редактируемую историю нельзя незаметно заменить другой формой', async () => {
    await mount({ characters: [...characters, { id: 'c', name: 'Мария', position: 2 } as Character] });
    await act(async () => button('Список').click());
    await act(async () => button('История').click());
    await act(async () => button('Добавить изменение').click());
    expect(button('Добавить связь').disabled).toBe(true);
    expect(button('История').disabled).toBe(true);
  });

  it('новое событие в ранней свободной главе не наследует секретность из конца книги', async () => {
    const props = await mount({ chapterId: '' });
    await act(async () => button('Список').click());
    await act(async () => button('История').click());
    await act(async () => button('Добавить изменение').click());
    await act(async () => el.querySelector('form[data-relationship-form]')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(props.onSaveEvent).toHaveBeenCalledWith('r', expect.objectContaining({ chapter_id: 'c3', label_a: 'Враг', label_b: 'Враг', is_secret: false }), undefined);
  });

  it('пустая legacy-подпись остаётся неизвестной, а не приписывается другой стороне', async () => {
    await mount({ relationships: [{ ...rel, label_b: '' }], events: [] });
    await act(async () => button('Список').click());
    expect(el.querySelector('.rel-list')?.textContent).toContain('Борис → Анна: Без подписи');
  });
  it('список показывает выбранное прошлое состояние, а не будущий секретный союз', async () => {
    await mount();
    await act(async () => button('Список').click());
    const list = el.querySelector('.rel-list')!;
    expect(list.textContent).toContain('Враг');
    expect(list.textContent).not.toContain('Союзник');
    expect(list.textContent).not.toContain('Секретная');
  });

  it('в конце книги показывает асимметрию и секретность', async () => {
    await mount({ chapterId: '' });
    await act(async () => button('Список').click());
    const list = el.querySelector('.rel-list')!;
    expect(list.textContent).toContain('Союзник');
    expect(list.textContent).toContain('Доверяет');
    expect(list.textContent).toContain('Секретная');
  });

  it('исправление исходного состояния не создаёт сюжетное событие', async () => {
    const props = await mount();
    await act(async () => button('Список').click());
    await act(async () => button('История').click());
    await act(async () => button('Исправить исходное').click());
    await act(async () => el.querySelector('form[data-relationship-form]')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(props.onLabelChange).toHaveBeenCalledWith('r', { label_a: 'Враг', label_b: 'Враг', is_secret: false });
    expect(props.onSaveEvent).not.toHaveBeenCalled();
  });

  it('ошибка записи оставляет заполненную форму и показывает причину', async () => {
    const props = await mount({ onSaveEvent: vi.fn().mockRejectedValue(new Error('Нет соединения')) });
    await act(async () => button('Список').click());
    await act(async () => button('История').click());
    await act(async () => button('Добавить изменение').click());
    await act(async () => el.querySelector('form[data-relationship-form]')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(props.onSaveEvent).toHaveBeenCalled();
    expect(el.querySelector('form[data-relationship-form]')).not.toBeNull();
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('Нет соединения');
  });

  it('связь на графе открывает историю без перехода в другого героя', async () => {
    const props = await mount();
    const edge = el.querySelector<SVGGElement>('[data-relationship-id="r"]')!;
    await act(async () => edge.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(el.textContent).toContain('История отношений');
    expect(props.onSelectCharacter).not.toHaveBeenCalled();
  });
});

describe('кастомный дропдаун «Момент истории» и панель инструментов', () => {
  it('отображает правильное название для выбранного момента (глава, конец книги, исходное)', async () => {
    await mount({ chapterId: 'c3' });
    const trigger = el.querySelector<HTMLButtonElement>('#rel-moment-trigger')!;
    expect(trigger).not.toBeNull();
    expect(trigger.textContent).toContain('Глава 3');

    const propsEnd = await mount({ chapterId: '' });
    expect(el.querySelector('#rel-moment-trigger')!.textContent).toContain('Конец книги');

    await mount({ ...propsEnd, chapterId: 'baseline' });
    expect(el.querySelector('#rel-moment-trigger')!.textContent).toContain('Исходное состояние');
  });

  it('открывает список по клику и показывает упорядоченные опции с выбранной отметкой', async () => {
    await mount({ chapterId: 'c3' });
    const trigger = el.querySelector<HTMLButtonElement>('#rel-moment-trigger')!;
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(el.querySelector('[role="listbox"]')).toBeNull();

    await act(async () => trigger.click());
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    const listbox = el.querySelector<HTMLDivElement>('[role="listbox"]')!;
    expect(listbox).not.toBeNull();
    expect(listbox.getAttribute('aria-label')).toBe('Момент истории');

    const options = [...el.querySelectorAll<HTMLButtonElement>('[role="option"]')];
    expect(options).toHaveLength(4);
    expect(options[0].textContent).toContain('Конец книги');
    expect(options[0].getAttribute('aria-selected')).toBe('false');

    expect(options[1].textContent).toContain('Исходное состояние');
    expect(options[1].getAttribute('aria-selected')).toBe('false');

    expect(options[2].textContent).toContain('Глава 3');
    expect(options[2].getAttribute('aria-selected')).toBe('true');
    expect(options[2].textContent).toContain('✓');

    expect(options[3].textContent).toContain('Глава 12');
    expect(options[3].getAttribute('aria-selected')).toBe('false');
  });

  it('выбор главы кликом вызывает onChapterChange с id главы и закрывает список', async () => {
    const props = await mount({ chapterId: 'c3' });
    const trigger = el.querySelector<HTMLButtonElement>('#rel-moment-trigger')!;
    await act(async () => trigger.click());

    const optionC12 = [...el.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((o) => o.textContent?.includes('Глава 12'))!;
    await act(async () => optionC12.click());

    expect(props.onChapterChange).toHaveBeenCalledWith('c12');
    expect(el.querySelector('[role="listbox"]')).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('выбор конца книги и исходного состояния передает пустую строку и baseline', async () => {
    const props = await mount({ chapterId: 'c3' });
    const trigger = el.querySelector<HTMLButtonElement>('#rel-moment-trigger')!;

    await act(async () => trigger.click());
    const optionBaseline = [...el.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((o) => o.textContent?.includes('Исходное состояние'))!;
    await act(async () => optionBaseline.click());
    expect(props.onChapterChange).toHaveBeenCalledWith('baseline');

    await act(async () => trigger.click());
    const optionEnd = [...el.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((o) => o.textContent?.includes('Конец книги'))!;
    await act(async () => optionEnd.click());
    expect(props.onChapterChange).toHaveBeenCalledWith('');
  });

  it('закрывается по клавише Escape и клику вне компонента', async () => {
    await mount({ chapterId: 'c3' });
    const trigger = el.querySelector<HTMLButtonElement>('#rel-moment-trigger')!;

    // Открытие и закрытие по Escape
    await act(async () => trigger.click());
    expect(el.querySelector('[role="listbox"]')).not.toBeNull();
    await act(async () => {
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(el.querySelector('[role="listbox"]')).toBeNull();

    // Открытие и закрытие по клику вне
    await act(async () => trigger.click());
    expect(el.querySelector('[role="listbox"]')).not.toBeNull();
    await act(async () => {
      document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect(el.querySelector('[role="listbox"]')).toBeNull();
  });

  it('поддерживает клавиатурную навигацию со стрелками и Enter', async () => {
    const props = await mount({ chapterId: 'c3' });
    const trigger = el.querySelector<HTMLButtonElement>('#rel-moment-trigger')!;

    // Открытие по ArrowDown
    await act(async () => {
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    expect(el.querySelector('[role="listbox"]')).not.toBeNull();

    // Шаг вниз к Главе 12 (индекс 3)
    await act(async () => {
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    const options = [...el.querySelectorAll<HTMLButtonElement>('[role="option"]')];
    expect(options[3].classList.contains('rel-dropdown-option--highlighted')).toBe(true);

    // Выбор по Enter
    await act(async () => {
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(props.onChapterChange).toHaveBeenCalledWith('c12');
    expect(el.querySelector('[role="listbox"]')).toBeNull();
  });

  it('поддерживает клавиши Home, End и выбор через Space', async () => {
    const props = await mount({ chapterId: 'c3' });
    const trigger = el.querySelector<HTMLButtonElement>('#rel-moment-trigger')!;

    // Открытие по пробелу
    await act(async () => {
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    });
    expect(el.querySelector('[role="listbox"]')).not.toBeNull();

    // Переход в конец списка по End
    await act(async () => {
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    });
    const options = [...el.querySelectorAll<HTMLButtonElement>('[role="option"]')];
    expect(options[options.length - 1].classList.contains('rel-dropdown-option--highlighted')).toBe(true);

    // Переход в начало списка по Home
    await act(async () => {
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    });
    expect(options[0].classList.contains('rel-dropdown-option--highlighted')).toBe(true);

    // Выбор по пробелу
    await act(async () => {
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    });
    expect(props.onChapterChange).toHaveBeenCalledWith('');
    expect(el.querySelector('[role="listbox"]')).toBeNull();
  });

  it('корректно обрабатывает пустой список глав, безымянные главы и неизвестный id', async () => {
    // Безымянная глава
    await mount({ chapters: [{ id: 'no-name', title: '', position: 0, created_at: '' }] });
    const trigger = el.querySelector<HTMLButtonElement>('#rel-moment-trigger')!;
    await act(async () => trigger.click());
    const options = [...el.querySelectorAll<HTMLButtonElement>('[role="option"]')];
    expect(options.some((o) => o.textContent?.includes('Без названия'))).toBe(true);

    // Пустой список глав
    await mount({ chapters: [], chapterId: '' });
    const triggerEmpty = el.querySelector<HTMLButtonElement>('#rel-moment-trigger')!;
    await act(async () => triggerEmpty.click());
    const emptyOptions = [...el.querySelectorAll<HTMLButtonElement>('[role="option"]')];
    expect(emptyOptions).toHaveLength(2);
    expect(emptyOptions[0].textContent).toContain('Конец книги');
    expect(emptyOptions[1].textContent).toContain('Исходное состояние');

    // Неизвестный/удаленный id главы
    await mount({ chapterId: 'deleted-chapter' });
    expect(el.querySelector<HTMLButtonElement>('#rel-moment-trigger')!.textContent).toContain('Конец книги');
  });

  it('панель инструментов содержит переключатель Граф / Список и поле момента истории', async () => {
    await mount();
    const toolbar = el.querySelector('.rel-toolbar')!;
    expect(toolbar).not.toBeNull();
    const label = toolbar.querySelector('label[for="rel-moment-trigger"]');
    expect(label).not.toBeNull();
    expect(label?.textContent).toContain('Момент истории');
    const viewSwitch = toolbar.querySelector('.rel-view-switch');
    expect(viewSwitch).not.toBeNull();
  });

  it('соответствует WAI-ARIA для combobox и listbox', async () => {
    await mount({ chapterId: 'c3' });
    const trigger = el.querySelector<HTMLButtonElement>('#rel-moment-trigger')!;
    expect(trigger.getAttribute('role')).toBe('combobox');
    expect(trigger.getAttribute('aria-haspopup')).toBe('listbox');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.getAttribute('aria-labelledby')).toBe('rel-moment-label rel-moment-trigger');

    await act(async () => trigger.click());
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(trigger.getAttribute('aria-controls')).toBe('rel-moment-trigger-listbox');
    expect(trigger.getAttribute('aria-activedescendant')).toBe('rel-moment-trigger-opt-2');

    const listbox = el.querySelector<HTMLDivElement>('#rel-moment-trigger-listbox')!;
    expect(listbox).not.toBeNull();
    expect(listbox.getAttribute('role')).toBe('listbox');
    expect(listbox.getAttribute('aria-labelledby')).toBe('rel-moment-label');

    const options = [...el.querySelectorAll<HTMLButtonElement>('[role="option"]')];
    expect(options[0].id).toBe('rel-moment-trigger-opt-0');
    expect(options[2].id).toBe('rel-moment-trigger-opt-2');
  });

  it('disabled={true} блокирует кнопку триггера и предотвращает открытие по клику или ArrowDown/Space', async () => {
    if (root) {
      act(() => root.unmount());
      document.body.innerHTML = '';
    }
    el = document.createElement('div');
    document.body.appendChild(el);
    root = createRoot(el);

    const onChange = vi.fn();
    await act(async () => {
      root.render(
        <ChapterMomentDropdown
          id="custom-trigger"
          value="c3"
          chapters={chapters}
          onChange={onChange}
          disabled={true}
        />
      );
    });

    const trigger = el.querySelector<HTMLButtonElement>('#custom-trigger')!;
    expect(trigger.disabled).toBe(true);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.getAttribute('aria-labelledby')).toBeNull();
    expect(trigger.getAttribute('aria-label')).toBe('Момент истории: Глава 3');

    // Клик не открывает список
    await act(async () => {
      trigger.click();
    });
    expect(el.querySelector('[role="listbox"]')).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');

    // ArrowDown не открывает список
    await act(async () => {
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    expect(el.querySelector('[role="listbox"]')).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');

    // Space не открывает список
    await act(async () => {
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    });
    expect(el.querySelector('[role="listbox"]')).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');

    // Проверяем интеграцию: при добавлении связи в CharacterRelationsBlock триггер блокируется
    await mount({ characters: [...characters, { id: 'c', name: 'Мария', position: 2 } as Character] });
    const blockTrigger = el.querySelector<HTMLButtonElement>('#rel-moment-trigger')!;
    expect(blockTrigger.disabled).toBe(false);

    await act(async () => button('Добавить связь').click());
    expect(blockTrigger.disabled).toBe(true);

    await act(async () => {
      blockTrigger.click();
      blockTrigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      blockTrigger.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    });
    expect(el.querySelector('[role="listbox"]')).toBeNull();
  });

  it('клик по label плавно переключает дропдаун без повторного открытия', async () => {
    await mount({ chapterId: 'c3' });
    const label = el.querySelector<HTMLLabelElement>('label[for="rel-moment-trigger"]')!;
    const trigger = el.querySelector<HTMLButtonElement>('#rel-moment-trigger')!;

    // Клик по label открывает закрытый дропдаун
    await act(async () => {
      label.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      trigger.click();
    });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(el.querySelector('[role="listbox"]')).not.toBeNull();

    // Повторный клик по label закрывает открытый дропдаун (не залипает в открытом состоянии)
    await act(async () => {
      label.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      trigger.click();
    });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(el.querySelector('[role="listbox"]')).toBeNull();
  });

  it('поддерживает навигацию PageUp и PageDown в списке', async () => {
    const chaptersMany = Array.from({ length: 15 }, (_, i) => ({
      id: `ch-${i + 1}`,
      title: `Глава ${i + 1}`,
      position: i + 1,
      created_at: '',
    }));
    await mount({ chapters: chaptersMany, chapterId: 'ch-1' });
    const trigger = el.querySelector<HTMLButtonElement>('#rel-moment-trigger')!;

    await act(async () => trigger.click());
    // PageDown прыгает на 5 пунктов вниз
    await act(async () => {
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true }));
    });
    const options = [...el.querySelectorAll<HTMLButtonElement>('[role="option"]')];
    // Начальный индекс ch-1 в options: 0=Конец, 1=Исходное, 2=Глава 1. После PageDown (+5) -> индекс 7 (Глава 6)
    expect(options[7].classList.contains('rel-dropdown-option--highlighted')).toBe(true);

    // PageUp прыгает на 5 пунктов вверх -> индекс 2 (Глава 1)
    await act(async () => {
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageUp', bubbles: true }));
    });
    expect(options[2].classList.contains('rel-dropdown-option--highlighted')).toBe(true);
  });

  it('корректно обрабатывает экстремально длинные названия глав', async () => {
    const longTitle = 'Экстремально_длинное_название_главы_которое_не_должно_ломать_верстку_дропдауна';
    await mount({ chapters: [{ id: 'long-ch', title: longTitle, position: 1, created_at: '' }], chapterId: 'long-ch' });
    const trigger = el.querySelector<HTMLButtonElement>('#rel-moment-trigger')!;
    expect(trigger.textContent).toContain(longTitle);
    expect(trigger.getAttribute('title')).toBe(longTitle);

    await act(async () => trigger.click());
    const option = [...el.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((o) => o.textContent?.includes(longTitle))!;
    expect(option).not.toBeNull();
    expect(option.getAttribute('title')).toBe(longTitle);
  });

  it('удерживает highlightedIndex в допустимых границах при динамическом изменении списка глав', async () => {
    if (root) {
      act(() => root.unmount());
      document.body.innerHTML = '';
    }
    el = document.createElement('div');
    document.body.appendChild(el);
    root = createRoot(el);

    const onChange = vi.fn();
    const initialChapters = [
      { id: 'ch-1', title: 'Глава 1', position: 1, created_at: '' },
      { id: 'ch-2', title: 'Глава 2', position: 2, created_at: '' },
      { id: 'ch-3', title: 'Глава 3', position: 3, created_at: '' },
    ];

    await act(async () => {
      root.render(
        <ChapterMomentDropdown
          id="dyn-trigger"
          value="ch-3"
          chapters={initialChapters}
          onChange={onChange}
        />
      );
    });

    const trigger = el.querySelector<HTMLButtonElement>('#dyn-trigger')!;
    // Открываем дропдаун (выбран ch-3 -> индекс 4 в options)
    await act(async () => trigger.click());
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(trigger.getAttribute('aria-activedescendant')).toBe('dyn-trigger-opt-4');

    // Сокращаем список глав до 1 главы (в options останется 3 элемента: индексы 0, 1, 2)
    const shrunkChapters = [{ id: 'ch-1', title: 'Глава 1', position: 1, created_at: '' }];
    await act(async () => {
      root.render(
        <ChapterMomentDropdown
          id="dyn-trigger"
          value="ch-3"
          chapters={shrunkChapters}
          onChange={onChange}
        />
      );
    });

    // highlightedIndex автоматически скорректирован до максимального допустимого индекса 2
    expect(trigger.getAttribute('aria-activedescendant')).toBe('dyn-trigger-opt-2');

    // Навигация стрелками продолжает работать корректно
    await act(async () => {
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    // Циклический переход с последнего (2) на первый (0)
    expect(trigger.getAttribute('aria-activedescendant')).toBe('dyn-trigger-opt-0');

    // Нажатие ArrowUp с первого (0) переходит на последний (2)
    await act(async () => {
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    });
    expect(trigger.getAttribute('aria-activedescendant')).toBe('dyn-trigger-opt-2');
  });
});

describe('панель истории после формы', () => {
  async function openHistory() {
    await act(async () => button('Список').click());
    await act(async () => button('История').click());
  }

  it('остаётся открытой после сохранения', async () => {
    const props = await mount();
    await openHistory();
    await act(async () => button('Исправить исходное').click());
    await act(async () => button('Сохранить').click());
    expect(props.onLabelChange).toHaveBeenCalled();
    expect(el.textContent).toContain('История отношений');
  });

  it('остаётся открытой после отмены', async () => {
    await mount();
    await openHistory();
    await act(async () => button('Добавить изменение').click());
    await act(async () => button('Отмена').click());
    expect(el.textContent).toContain('История отношений');
  });
});
