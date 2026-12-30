import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ATTEMPTS = 3;
const PAUSE_MS = 10_000;

/**
 * Готова ли схема. Ответ базы «нет» останавливает выкладку сразу, а её молчание (сеть, 5xx, 429, не JSON)
 * проверяется ещё раз: разовый сбой сети не повод не выпустить сайт. Без ясного «да» выкладки нет.
 */
export async function checkChapterCharacterLinks(supabaseUrl, publicKey, request = fetch, pauseMs = PAUSE_MS) {
  if (!supabaseUrl || !publicKey) {
    throw new Error('Для проверки схемы Supabase нужны VITE_SUPABASE_URL и VITE_SUPABASE_ANON_KEY.');
  }

  const endpoint = new URL(`${supabaseUrl.replace(/\/+$/, '')}/rest/v1/rpc/chapter_character_links_ready`);
  let failure;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    if (attempt > 1) await new Promise((done) => setTimeout(done, pauseMs));
    let answer;
    try {
      const response = await request(endpoint, {
        method: 'GET',
        headers: { apikey: publicKey },
        cache: 'no-store',
        signal: AbortSignal.timeout(15_000),
      });
      if (response.status >= 500 || response.status === 429) throw new Error(`HTTP ${response.status}`);
      answer = response.ok ? await response.json() : `HTTP ${response.status}`;
    } catch (error) {
      failure = error.cause?.code ?? error.message;
      console.warn(`Попытка ${attempt} из ${ATTEMPTS}: Supabase не ответил (${failure}).`);
      continue;
    }
    if (answer === true) return;
    throw new Error(`Supabase не готов к выпуску (ответ: ${typeof answer === 'string' ? answer : JSON.stringify(answer)}). Примените миграцию 20261204211627_chapter_character_links и дождитесь обновления схемы PostgREST.`);
  }
  throw new Error(`Supabase не ответил за ${ATTEMPTS} попытки (${failure}). Схема не проверена, миграция тут ни при чём: перезапустите выкладку, когда база станет доступна.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const isVercelPreview = process.argv.includes('--vercel') && ['preview', 'development'].includes(process.env.VERCEL_ENV);
  if (!isVercelPreview) {
    try {
      await checkChapterCharacterLinks(process.env.VITE_SUPABASE_URL, process.env.VITE_SUPABASE_ANON_KEY);
      console.log('Supabase готов к выпуску F-15.');
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  }
}
