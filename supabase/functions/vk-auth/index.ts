// VK ID 2.1: верификация access_token, поиск/создание пользователя, token_hash для verifyOtp.
// Поиск — RPC find_auth_user_by_email (без лимита 1000); новые аккаунты не создаются при
// registration_open = false; CORS — белый список origin.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import { corsHeaders, json as jsonBase } from '../_shared/http.ts';
import { findUserByEmail, isEmailSquatter, isRegistrationOpen, releaseSquattedEmail } from '../_shared/authUsers.ts';
import { consentRevisionFromUrl } from '../_shared/pdConsent.ts';

const VK_APP_ID = 54634821;

interface VkUserInfo {
  user_id: string;
  first_name?: string;
  last_name?: string;
  avatar?: string;
  email?: string;
}

interface VkUserInfoResponse {
  user?: VkUserInfo;
  error?: string;
}

interface VkApiUser {
  id: number;
  first_name?: string;
  last_name?: string;
  photo_200?: string;
}

interface VkApiResponse {
  response?: VkApiUser[];
  error?: { error_code: number; error_msg: string };
}

Deno.serve(async (req) => {
  const cors = corsHeaders(req);
  const json = (status: number, body: unknown) => jsonBase(status, body, cors);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json(405, { error: 'method not allowed' });

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceKey) return json(500, { error: 'supabase env is not set' });

  let body: { access_token?: string; user_id?: number };
  try {
    body = await req.json();
  } catch {
    return json(400, { error: 'invalid json' });
  }

  const { access_token, user_id } = body;
  if (!access_token || user_id == null) return json(400, { error: 'access_token and user_id are required' });

  // VK ID 2.1 tokens must be verified via id.vk.com/oauth2/user_info
  let vkInfo: VkUserInfoResponse;
  try {
    const vkRes = await fetch('https://id.vk.ru/oauth2/user_info', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: String(VK_APP_ID), access_token }),
    });
    vkInfo = await vkRes.json() as VkUserInfoResponse;
  } catch (e) {
    console.error('[vk-auth] user_info fetch failed:', e);
    return json(502, { error: 'vk api unreachable' });
  }

  if (vkInfo.error || !vkInfo.user) {
    return json(401, { error: 'vk token invalid' });
  }

  const vkUser = vkInfo.user;
  if (Number(vkUser.user_id) !== user_id) {
    return json(401, { error: 'user_id mismatch' });
  }

  // Fetch Cyrillic names via VK classic API (lang=0 = Russian)
  let firstName = vkUser.first_name ?? null;
  let lastName = vkUser.last_name ?? null;
  let photoUrl = vkUser.avatar ?? null;

  try {
    const apiRes = await fetch('https://api.vk.ru/method/users.get', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        user_ids: vkUser.user_id,
        fields: 'photo_200',
        lang: '0',
        v: '5.199',
        access_token,
      }),
    });
    const apiData = await apiRes.json() as VkApiResponse;
    if (apiData.response?.[0]) {
      const u = apiData.response[0];
      firstName = u.first_name ?? firstName;
      lastName = u.last_name ?? lastName;
      photoUrl = u.photo_200 ?? photoUrl;
    }
  } catch {
    // fall back to user_info names
  }

  const email = `vk-${vkUser.user_id}@vk.local`;
  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  const meta = {
    vk_id: Number(vkUser.user_id),
    first_name: firstName,
    last_name: lastName,
    photo_url: photoUrl,
    provider: 'vk',
  };

  const found = await findUserByEmail(admin, email);
  if (!found.ok) {
    console.error('[vk-auth] user lookup failed:', found.error);
    return json(500, { error: 'auth lookup failed' });
  }
  let existing = found.user;
  if (existing && isEmailSquatter(existing.app_metadata)) {
    const released = await releaseSquattedEmail(admin, existing.id);
    if (!released.ok) {
      console.error('[vk-auth] release squatted email failed:', released.error);
      return json(500, { error: 'account creation failed' });
    }
    existing = null;
  }
  const userId = existing?.id ?? null;
  const existingAppMeta = existing?.app_metadata ?? null;

  const appMeta = { provider: 'vk', providers: ['vk'], vk_id: Number(vkUser.user_id) };

  if (!userId) {
    if (!(await isRegistrationOpen(admin))) return json(403, { error: 'registration_closed' });
    const pdConsentRevision = consentRevisionFromUrl(req.url);
    if (!pdConsentRevision) return json(403, { error: 'consent_required' });
    const { data: created, error } = await admin.auth.admin.createUser({
      email,
      email_confirm: true,
      user_metadata: { ...meta, pd_consent_revision: pdConsentRevision },
      app_metadata: appMeta,
    });
    if (error || !created.user) {
      console.error('[vk-auth] createUser failed:', error?.message ?? 'unknown');
      return json(500, { error: 'account creation failed' });
    }
  } else {
    // Guard: vk_id in app_metadata is set by this function and not overridden by Supabase.
    // provider field is unreliable — Supabase may reset it to "email" on createUser.
    if (!existingAppMeta?.vk_id || Number(existingAppMeta.vk_id) !== Number(vkUser.user_id)) {
      return json(409, { error: 'email conflict: account exists with different provider' });
    }
    const { error: updateErr } = await admin.auth.admin.updateUserById(userId, {
      user_metadata: meta,
      app_metadata: appMeta,
    });
    if (updateErr) {
      console.error('[vk-auth] updateUser failed:', updateErr.message);
      return json(500, { error: 'account update failed' });
    }
  }

  const { data: link, error: linkErr } = await admin.auth.admin.generateLink({
    type: 'magiclink',
    email,
  });
  if (linkErr || !link.properties) {
    console.error('[vk-auth] generateLink failed:', linkErr?.message ?? 'unknown');
    return json(500, { error: 'login link generation failed' });
  }

  return json(200, { token_hash: link.properties.hashed_token, email });
});
