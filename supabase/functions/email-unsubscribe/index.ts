// Кнопка «Отписаться» почтового клиента (заголовок List-Unsubscribe в retention-email).
// Без авторизации: право отписать даёт сам токен. Деплой: --no-verify-jwt.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import { handleUnsubscribe } from '../_shared/unsubscribe.ts';

Deno.serve((req) => handleUnsubscribe(req, async (token) => {
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { auth: { persistSession: false } });
  return await db.rpc('unsubscribe_marketing', { p_token: token });
}));
