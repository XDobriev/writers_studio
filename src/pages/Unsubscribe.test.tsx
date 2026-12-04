// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Unsubscribe from './Unsubscribe';

const unsubscribe = vi.fn();
vi.mock('../lib/marketingConsent', () => ({ unsubscribeMarketing: (t: string) => unsubscribe(t) }));

const TOKEN = '3f0c1a52-9d1e-4c0b-8a51-0d7a2f6b9c11';
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  unsubscribe.mockReset();
  vi.unstubAllGlobals();
});

const open = (url: string) => act(async () => root.render(<MemoryRouter initialEntries={[url]}><Unsubscribe /></MemoryRouter>));
const press = () => act(async () => host.querySelector('button')!.click());

describe('отписка', () => {
  it('отписывает только после нажатия кнопки', async () => {
    unsubscribe.mockResolvedValue(true);
    await open(`/unsubscribe?token=${TOKEN}`);
    expect(unsubscribe).not.toHaveBeenCalled();
    await press();
    expect(unsubscribe).toHaveBeenCalledWith(TOKEN);
    expect(host.textContent).toContain('Готово');
  });

  it('битая ссылка — без кнопки', async () => {
    await open('/unsubscribe?token=abc');
    expect(host.querySelector('button')).toBeNull();
    expect(host.textContent).toContain('недействительна');
  });

  it('сбой сети оставляет возможность повторить', async () => {
    unsubscribe.mockRejectedValue(new Error('offline'));
    await open(`/unsubscribe?token=${TOKEN}`);
    await press();
    expect(host.textContent).toContain('Не получилось');
    expect(host.querySelector('button')).not.toBeNull();
  });
});
