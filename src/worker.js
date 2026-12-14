// Media Geeks: the Worker (API + serves the pages in public/).

const SESSION_DAYS = 30;
const COOKIE = 'mg_session';
const PBKDF2_ITERATIONS = 100000; // Cloudflare's maximum for PBKDF2

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);

    try {
      return await handleApi(request, env, url);
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.message }, err.status);
      console.error(err);
      return json({ error: 'Something went wrong on our side.' }, 500);
    }
  },
};

async function handleApi(request, env, url) {
  const route = `${request.method} ${url.pathname}`;

  // Basic protection against other sites posting to the API.
  if (request.method !== 'GET') {
    const origin = request.headers.get('Origin');
    if (origin && origin !== url.origin) throw new HttpError(403, 'Not allowed.');
  }

  switch (route) {
    case 'GET /api/status':
    {
      const hasUsers = (await countUsers(env)) > 0;
      return json({ hasUsers, signupOpen: !hasUsers || (await inviteCodeSet(env)) });
    }
    case 'POST /api/signup':
      return signup(request, env);
    case 'POST /api/login':
      return login(request, env);
    case 'POST /api/logout':
      return logout(request, env);
    case 'GET /api/me': {
      const user = await requireUser(request, env);
      return json({ user: publicUser(user) });
    }
    case 'GET /api/settings':
      return getSettings(request, env);
    case 'PUT /api/settings':
      return putSettings(request, env);
  }
  throw new HttpError(404, 'Not found.');
}

// ---------- accounts ----------

async function signup(request, env) {
  const body = await readJson(request);
  const email = cleanEmail(body.email);
  const name = String(body.name || '').trim().slice(0, 80);
  const password = String(body.password || '');
  const code = String(body.inviteCode || '');

  // The very first account becomes the owner and needs no code.
  // Everyone after that needs the invite code the owner set.
  const firstAccount = (await countUsers(env)) === 0;
  if (!firstAccount) {
    if (!(await inviteCodeSet(env))) throw new HttpError(403, 'Sign-up is closed. Ask the owner for an invite.');
    if (!(await checkInviteCode(env, code))) throw new HttpError(403, 'That invite code is not right.');
  }
  if (!email) throw new HttpError(400, 'Enter a valid email.');
  if (!name) throw new HttpError(400, 'Enter your name.');
  if (password.length < 10) throw new HttpError(400, 'Use a password of at least 10 characters.');

  const existing = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
  if (existing) throw new HttpError(409, 'There is already an account with that email.');

  const role = firstAccount ? 'owner' : 'member';
  const hash = await hashPassword(password);
  const res = await env.DB.prepare('INSERT INTO users (email, name, password_hash, role) VALUES (?, ?, ?, ?)')
    .bind(email, name, hash, role).run();
  const user = { id: res.meta.last_row_id, email, name, role };
  return withSession(env, user, json({ user: publicUser(user) }, 201));
}

async function login(request, env) {
  const body = await readJson(request);
  const email = cleanEmail(body.email);
  const password = String(body.password || '');
  const user = email && await env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(email).first();
  // Always run the hash check so timing doesn't reveal which emails exist.
  const ok = await verifyPassword(password, user ? user.password_hash : DUMMY_HASH);
  if (!user || !ok) throw new HttpError(401, 'Email or password is not right.');
  return withSession(env, user, json({ user: publicUser(user) }));
}

async function logout(request, env) {
  const token = getCookie(request, COOKIE);
  if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run();
  return json({ ok: true }, 200, { 'Set-Cookie': `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0` });
}

async function withSession(env, user, response) {
  const token = randomToken();
  const expires = new Date(Date.now() + SESSION_DAYS * 86400e3);
  await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .bind(await sha256(token), user.id, expires.toISOString()).run();
  response.headers.append('Set-Cookie',
    `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`);
  return response;
}

async function requireUser(request, env) {
  const token = getCookie(request, COOKIE);
  if (!token) throw new HttpError(401, 'Please sign in.');
  const row = await env.DB.prepare(
    `SELECT u.id, u.email, u.name, u.role, s.expires_at FROM sessions s
     JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`).bind(await sha256(token)).first();
  if (!row || new Date(row.expires_at) < new Date()) throw new HttpError(401, 'Please sign in.');
  return row;
}

async function requireOwner(request, env) {
  const user = await requireUser(request, env);
  if (user.role !== 'owner') throw new HttpError(403, 'Only the owner can see this.');
  return user;
}

// ---------- settings ----------

async function getSettings(request, env) {
  await requireOwner(request, env);
  const cap = await getSetting(env, 'daily_cap_usd', '10');
  const spent = await env.DB.prepare(
    "SELECT COALESCE(SUM(usd), 0) AS total FROM spend_log WHERE created_at >= datetime('now', 'start of day')").first();
  return json({
    falKeySet: Boolean(env.FAL_KEY),
    signupCodeSet: await inviteCodeSet(env),
    r2Ready: Boolean(env.MEDIA),
    dailyCapUsd: Number(cap),
    spentTodayUsd: Number(spent.total),
  });
}

async function putSettings(request, env) {
  await requireOwner(request, env);
  const body = await readJson(request);
  if (body.dailyCapUsd !== undefined) {
    const cap = Number(body.dailyCapUsd);
    if (!Number.isFinite(cap) || cap < 0 || cap > 10000) throw new HttpError(400, 'Daily cap must be a number between 0 and 10000.');
    await setSetting(env, 'daily_cap_usd', String(Math.round(cap * 100) / 100));
  }
  if (body.inviteCode !== undefined) {
    const code = String(body.inviteCode).trim();
    if (code.length < 6) throw new HttpError(400, 'Use an invite code of at least 6 characters.');
    // Stored scrambled, so nobody can read it back out of the database.
    await setSetting(env, 'invite_code_hash', await sha256('invite:' + code));
  }
  return getSettings(request, env);
}

async function setSetting(env, key, value) {
  await env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .bind(key, value).run();
}

// Invite code: set by the owner in Settings (or, optionally, as the SIGNUP_CODE secret in Cloudflare).
async function inviteCodeSet(env) {
  return Boolean(env.SIGNUP_CODE) || Boolean(await getSetting(env, 'invite_code_hash', ''));
}

async function checkInviteCode(env, code) {
  if (!code) return false;
  if (env.SIGNUP_CODE && (await safeEqual(code, env.SIGNUP_CODE))) return true;
  const stored = await getSetting(env, 'invite_code_hash', '');
  return Boolean(stored) && (await safeEqual(await sha256('invite:' + code), stored));
}

async function getSetting(env, key, fallback) {
  const row = await env.DB.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first();
  return row ? row.value : fallback;
}

// ---------- helpers ----------

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
  });
}

async function readJson(request) {
  try { return await request.json(); } catch { throw new HttpError(400, 'Bad request.'); }
}

function publicUser(u) { return { id: u.id, email: u.email, name: u.name, role: u.role }; }

function cleanEmail(v) {
  const e = String(v || '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 200 ? e : '';
}

async function countUsers(env) {
  const r = await env.DB.prepare('SELECT COUNT(*) AS n FROM users').first();
  return r.n;
}

function getCookie(request, name) {
  const header = request.headers.get('Cookie') || '';
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return null;
}

const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return b64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256(text) {
  return b64(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

async function pbkdf2(password, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
}

async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const bits = await pbkdf2(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${b64(salt)}$${b64(bits)}`;
}

const DUMMY_HASH = 'pbkdf2$100000$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';

async function verifyPassword(password, stored) {
  const [, iter, salt, hash] = String(stored).split('$');
  const bits = await pbkdf2(password, unb64(salt), Number(iter));
  return safeEqual(b64(bits), hash);
}

async function safeEqual(a, b) {
  const [ha, hb] = await Promise.all([sha256(String(a)), sha256(String(b))]);
  let diff = 0;
  for (let i = 0; i < ha.length; i++) diff |= ha.charCodeAt(i) ^ hb.charCodeAt(i);
  return diff === 0;
}
