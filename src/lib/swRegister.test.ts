// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { registerServiceWorker } from './swRegister';

describe('swRegister', () => {
  it('регистрирует SW и не трогает вкладку: новая версия включается сама после закрытия вкладок', async () => {
    const postMessage = vi.fn();
    const update = vi.fn().mockResolvedValue(undefined);
    const register = vi.fn().mockResolvedValue({ waiting: { postMessage }, update });
    const addEventListener = vi.fn();
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { controller: {}, register, addEventListener },
    });

    registerServiceWorker(true);
    await Promise.resolve();
    await Promise.resolve();

    expect(register).toHaveBeenCalledWith('/sw.js', { scope: '/' });
    // Ни перезагрузки по controllerchange, ни принудительной активации новой версии.
    expect(addEventListener).not.toHaveBeenCalled();
    expect(postMessage).not.toHaveBeenCalled();

    // Вернулась сеть — проверяем, не вышла ли новая версия для офлайн-копии.
    window.dispatchEvent(new Event('online'));
    expect(update).toHaveBeenCalledTimes(1);
  });
});
