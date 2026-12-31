// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminUser, Plan } from '../../lib/admin';
import { UsersPanel } from './UsersPanel';

vi.mock('../../lib/supabase', () => ({ supabase: {} }));

const user = (plan: Plan): AdminUser => ({
  id: plan, email: `${plan}@example.test`, created_at: '2026-12-01T00:00:00Z', books_count: 0,
  words_total: 0, last_active: null, plan, suspended: false, is_test: false,
});

let root: Root;
let host: HTMLDivElement;
const onPlanChange = vi.fn();
const onExtendPlan = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root.render(
    <MemoryRouter>
      <UsersPanel
        stats={null}
        users={[user('free'), user('pro'), user('lifetime')]}
        planChanging={null} suspending={null} extending={null} markingTest={null} slotsSaving={false}
        onPlanChange={onPlanChange} onExtendPlan={onExtendPlan}
        onSuspend={vi.fn()} onMarkTest={vi.fn()} onSaveSlots={vi.fn()}
      />
    </MemoryRouter>,
  ));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
});

const planSelect = (plan: Plan) =>
  document.querySelector<HTMLSelectElement>(`select[aria-label="План пользователя ${plan}@example.test"]`)!;
const button = (within: ParentNode, name: string) =>
  [...within.querySelectorAll('button')].find((b) => b.textContent?.trim() === name)!;
const choose = (select: HTMLSelectElement, value: Plan) => act(() => {
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
});
const click = (el: HTMLElement) => act(async () => { el.click(); });

describe('план пользователя в админке', () => {
  it('дни Pro нельзя выдать поверх Lifetime (L-45)', async () => {
    const gift = button(planSelect('lifetime').closest('tr')!, '+ Pro');
    expect(gift.disabled).toBe(true);
    expect(gift.title).toContain('бессрочный');
    await click(button(planSelect('free').closest('tr')!, '+ Pro'));
    expect(onExtendPlan).toHaveBeenCalledWith(expect.objectContaining({ id: 'free' }), 30);
  });

  it('план меняется только после подтверждения: автопродление отключится (L-44)', async () => {
    choose(planSelect('pro'), 'free');
    const dialog = () => document.querySelector<HTMLElement>('[role="alertdialog"]')!;
    expect(dialog().textContent).toContain('pro@example.test');
    expect(dialog().textContent).toContain('Автопродление');
    expect(onPlanChange).not.toHaveBeenCalled();
    await click(button(dialog(), 'Отмена'));
    expect(onPlanChange).not.toHaveBeenCalled();
    expect(planSelect('pro').value).toBe('pro');

    choose(planSelect('pro'), 'free');
    await click(button(dialog(), 'Сменить план'));
    expect(onPlanChange).toHaveBeenCalledWith(expect.objectContaining({ id: 'pro' }), 'free');
  });
});
