import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export async function checkChapterCharacterLinks(supabaseUrl, publicKey, request = fetch) {
  const message = 'Supabase не готов к выпуску. Примените миграцию 20261204130000_chapter_character_links и дождитесь обновления схемы PostgREST.';
  if (!supabaseUrl || !publicKey) {
    throw new Error('Для проверки схемы Supabase нужны VITE_SUPABASE_URL и VITE_SUPABASE_ANON_KEY.');
  }

  try {
    const endpoint = new URL(`${supabaseUrl.replace(/\/+$/, '')}/rest/v1/rpc/chapter_character_links_ready`);
    const response = await request(endpoint, {
      method: 'GET',
      headers: { apikey: publicKey },
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
    });
    if (response.ok && await response.json() === true) return;
  } catch {
    // Fail closed on network errors and malformed responses.
  }
  throw new Error(message);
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
