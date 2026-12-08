// Уведомляет владельца в Telegram о каждой новой регистрации (email/telegram/vk).
// Вызывается асинхронно Postgres-триггером notify_new_user() через pg_net, без пользовательского JWT.
// Защищена shared-secret заголовком X-Webhook-Secret (см. NOTIFY_WEBHOOK_SECRET).

import { timingSafeEqual } from '../_shared/crypto.ts';
import { json } from '../_shared/http.ts';
import { newUserMessage } from '../_shared/newUserMessage.ts';

interface NotifyPayload {
  provider: string;
  created_at: string;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'method not allowed' });

  const webhookSecret = Deno.env.get('NOTIFY_WEBHOOK_SECRET');
  if (!webhookSecret) return json(500, { error: 'NOTIFY_WEBHOOK_SECRET secret is not set' });
  const providedSecret = req.headers.get('x-webhook-secret');
  if (!providedSecret || !timingSafeEqual(providedSecret, webhookSecret)) {
    return json(401, { error: 'invalid webhook secret' });
  }

  const botToken = Deno.env.get('TELEGRAM_BOT_TOKEN');
  const chatId = Deno.env.get('TELEGRAM_ADMIN_CHAT_ID');
  if (!botToken || !chatId) return json(500, { error: 'telegram secrets are not set' });

  let payload: NotifyPayload;
  try {
    payload = await req.json();
  } catch {
    return json(400, { error: 'invalid json' });
  }
  const text = newUserMessage(payload.provider, payload.created_at);

  try {
    const tgRes = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text }),
    });

    if (!tgRes.ok) {
      console.error('[new-user-notify] telegram sendMessage failed:', await tgRes.text());
      return json(502, { error: 'telegram send failed' });
    }
  } catch (err) {
    // Только имя ошибки: сообщение fetch содержит URL с токеном бота.
    console.error('[new-user-notify] telegram sendMessage failed:', err instanceof Error ? err.name : 'unknown');
    return json(502, { error: 'telegram send failed' });
  }

  return json(200, { ok: true });
});
