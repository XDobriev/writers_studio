const PROVIDER_LABELS: Record<string, string> = { email: 'email', telegram: 'Telegram', vk: 'VK' };

/** Уведомление владельцу о регистрации. Адрес и другие ПДн в Telegram не отправляются. */
export function newUserMessage(provider: string, createdAt: string): string {
  const label = PROVIDER_LABELS[provider] ?? 'email';
  const at = new Date(createdAt || Date.now()).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' });
  return `Новая регистрация (${label}), ${at}`;
}
