// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement, type ComponentType } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import Consent from './Consent';
import Privacy from './Privacy';
import Terms from './Terms';
import { PD_CONSENT_REVISION } from '../../supabase/functions/_shared/pdConsent';

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function render(Page: ComponentType) {
  act(() => {
    root.render(createElement(MemoryRouter, null, createElement(Page)));
  });
  return container.textContent ?? '';
}

describe('ссылки внизу документов', () => {
  // Сюда приходят и с главной, и из студии: «Вернуться к входу» вошедшему и гостю с главной ни о чём не говорит.
  it.each([['/privacy', Privacy], ['/consent', Consent], ['/terms', Terms]])('%s: выход на главную, под палец 44 px', (_path, Page) => {
    render(Page);
    const exit = [...container.querySelectorAll('a')].find((a) => a.textContent?.trim() === '← На главную')!;
    expect(exit.getAttribute('href')).toBe('/');
    expect(container.querySelector('a[href="/login"]')).toBeNull();
    for (const link of exit.parentElement!.querySelectorAll('a')) expect(link.className).toBe('tap-area');
  });
});

describe('/consent — отдельный документ согласия', () => {
  it('содержит обязательные реквизиты', () => {
    const text = render(Consent);
    expect(container.querySelector('h1')?.textContent).toBe('Согласие на обработку персональных данных');
    for (const part of [
      'Добриев Хамзат Юсупович',
      'самозанятый',
      'support@avtorstudio.com',
      'Цели обработки',
      'Перечень персональных данных',
      'Действия с данными',
      'Кому передаются данные',
      'Срок действия',
      'отозвать',
      'провайдер облачной инфраструктуры',
      'Resend',
      'за пределами Российской Федерации',
    ]) {
      expect(text).toContain(part);
    }
    expect(container.querySelector('a[href="/privacy"]')).not.toBeNull();
  });
});

describe('/privacy — политика оператора', () => {
  it('не выдаёт регистрацию и использование за согласие', () => {
    const text = render(Privacy);
    expect(text).not.toContain('даёте своё согласие');
    expect(text).not.toContain('продолжая его использование');
    expect(text).toContain('статьи 18.1');
  });

  it('не заявляет о передаче по статье 12', () => {
    const text = render(Privacy);
    expect(text).not.toContain('в соответствии со статьёй 12');
    expect(text).toContain('за пределами Российской Федерации');
    for (const part of ['Европейск', 'США', 'Supabase', 'планирует перенести']) {
      expect(text).not.toContain(part);
    }
  });

  it('по каждой цели указывает субъектов, данные, основание, срок и уничтожение', () => {
    render(Privacy);
    const blocks = Array.from(container.querySelectorAll('[data-purpose]'));
    expect(blocks.length).toBeGreaterThanOrEqual(6);
    for (const block of blocks) {
      const terms = Array.from(block.querySelectorAll('dt'), (el) => el.textContent);
      expect(terms).toEqual([
        'Субъекты',
        'Данные',
        'Правовое основание',
        'Способ и срок хранения',
        'Уничтожение',
      ]);
    }
  });

  it('называет всех получателей данных и ссылается на согласие', () => {
    const text = render(Privacy);
    for (const part of ['облачной инфраструктуры', 'Timeweb', 'Yandex Cloud', 'Sentry', 'Робокасса', 'Resend', 'Telegram']) {
      expect(text).toContain(part);
    }
    expect(text).toContain('подтверждение регистрации');
    expect(text).toContain('письма о книге и предложения');
    expect(container.querySelector('a[href="/consent"]')).not.toBeNull();
  });

  it.each([['/privacy', Privacy], ['/consent', Consent]])('%s не называет отключённое зеркало', (_path, Page) => {
    expect(render(Page)).not.toContain('Vercel');
  });

  it('не описывает формы подписки и уведомление с адресом, которых больше нет', () => {
    const text = render(Privacy);
    expect(text).not.toContain('Уведомление оператора о регистрации');
    expect(text).not.toContain('оставившие email в форме подписки');
  });

  it('описывает учёт слов и дней правок и что текста книг в нём нет', () => {
    render(Privacy);
    const block = Array.from(container.querySelectorAll('[data-purpose]'))
      .find((el) => el.querySelector('h3')?.textContent === 'Статистика работы над книгой');
    const text = block?.textContent;
    for (const part of [
      'сколько слов написано за день в каждой книге',
      'дни, когда вы меняли текст своих книг',
      'Сам текст, названия и имена героев в эту статистику не входят',
      'законный интерес оператора',
      'число слов — пока существует книга, дни правок — пока существует аккаунт',
    ]) {
      expect(text).toContain(part);
    }
  });

  it('описывает проверку правописания: что уходит в Яндекс и как выключить', () => {
    const text = render(Privacy);
    for (const part of [
      'Проверка правописания',
      'speller.yandex.net',
      'текст открытой главы или черновой сцены',
      'Настройки → Интерфейс',
      'и проверки правописания, пока она включена',
    ]) {
      expect(text).toContain(part);
    }
    const credit = container.querySelector('a[href="http://api.yandex.ru/speller/"]');
    expect(credit?.textContent).toBe('Проверка правописания: Яндекс.Спеллер');
    expect(container.querySelector('a[href="https://yandex.ru/legal/speller_api/"]')).not.toBeNull();
  });

  it('описывает приглашение соавторов: кому, какие данные, срок и письма через Resend', () => {
    const text = render(Privacy);
    expect(text).toContain('Соавторы книги');
    expect(text).toContain('email приглашённого');
    expect(text).toContain('приглашение действует 7 дней');
    expect(text).toContain('удаляется через 30 дней после истечения срока');
    expect(text).toContain('приглашения соавторов в книгу');
  });
});

describe('редакция согласия', () => {
  it('на странице совпадает с той, что сохраняется в базе', () => {
    const [year, month, day] = PD_CONSENT_REVISION.split('-').map(Number);
    const months = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
    expect(render(Consent)).toContain(`Редакция от ${day} ${months[month - 1]} ${year} г.`);
  });

  it('называет Яндекс.Спеллер среди целей и получателей, как политика', () => {
    const text = render(Consent);
    expect(text).toContain('проверка правописания в редакторе');
    expect(text).toContain('Яндекс.Спеллер (ООО «Яндекс»)');
  });

  it('политика называет сохраняемую отметку о согласии', () => {
    expect(render(Privacy)).toContain('дата и редакция согласия на обработку');
  });
});

// Обещание «удалим все данные» не должно расходиться с тем, что остаётся в чужой книге.
describe('удаление аккаунта соавтора', () => {
  it.each([['/privacy', Privacy], ['/terms', Terms]])('%s называет исключение', (_path, Page) => {
    expect(render(Page)).toContain('остаются в этой книге у её владельца');
  });
});
