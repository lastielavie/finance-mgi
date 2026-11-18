// Sesi login sederhana: satu password bersama, cookie bertanda tangan HMAC.
//
// Tidak ada tabel user dan tidak ada penyimpanan sesi di server. Cookie hanya
// berisi waktu kedaluwarsa dan tanda tangannya, jadi server cukup memegang satu
// rahasia (AUTH_PASSWORD) untuk memeriksa keasliannya. Cookie sengaja tanpa
// Max-Age supaya hilang saat browser ditutup, dengan batas keras 12 jam untuk
// jaga-jaga kalau Chrome memulihkan tab.

const SESSION_COOKIE = 'mgi_session';
const SESSION_VERSION = 'v1';
const encoder = new TextEncoder();

// 12 jam: cukup untuk satu hari kerja, tidak sampai besok pagi.
const DEFAULT_TTL_HOURS = 12;
const MAX_TTL_HOURS = 72;

export const authPassword = () => String(process.env.AUTH_PASSWORD ?? '');

export const isAuthEnabled = () => authPassword().length > 0;

export function sessionTtlMs() {
  const raw = Number(process.env.AUTH_SESSION_HOURS ?? DEFAULT_TTL_HOURS);
  const hours = Number.isFinite(raw) && raw > 0 ? Math.min(raw, MAX_TTL_HOURS) : DEFAULT_TTL_HOURS;
  return hours * 60 * 60 * 1000;
}

function toBase64Url(bytes) {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text) {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4);
  const raw = atob(padded);
  const bytes = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index += 1) bytes[index] = raw.charCodeAt(index);
  return bytes;
}

const keyCache = new Map();

async function sessionKey() {
  const password = authPassword();
  const cached = keyCache.get(password);
  if (cached) return cached;

  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(`mgi-session-v1:${password}`),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  keyCache.set(password, key);
  return key;
}

async function sign(payload) {
  const signature = await crypto.subtle.sign('HMAC', await sessionKey(), encoder.encode(payload));
  return toBase64Url(new Uint8Array(signature));
}

async function sha256(text) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(text)));
}

// Perbandingan yang tidak berhenti di byte pertama yang berbeda.
function sameBytes(left, right) {
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let index = 0; index < left.length; index += 1) diff |= left[index] ^ right[index];
  return diff === 0;
}

export async function verifyPassword(input) {
  const expected = await sha256(`mgi-password:${authPassword()}`);
  const provided = await sha256(`mgi-password:${String(input ?? '')}`);
  return sameBytes(expected, provided);
}

export async function createSessionToken() {
  const expires = Date.now() + sessionTtlMs();
  const payload = `${SESSION_VERSION}.${expires.toString(36)}`;
  return `${payload}.${await sign(payload)}`;
}

export async function verifySessionToken(token) {
  const parts = String(token ?? '').split('.');
  if (parts.length !== 3 || parts[0] !== SESSION_VERSION) return false;

  const expires = Number.parseInt(parts[1], 36);
  const now = Date.now();
  if (!Number.isFinite(expires) || expires <= now) return false;
  // Token yang masa berlakunya lebih panjang dari batas berarti dibuat dengan
  // setelan lama; perlakukan sebagai tidak sah.
  if (expires - now > sessionTtlMs() + 60_000) return false;

  const expected = await sign(`${parts[0]}.${parts[1]}`);
  try {
    return sameBytes(fromBase64Url(expected), fromBase64Url(parts[2]));
  } catch {
    // Tanda tangan tidak bisa dibaca sebagai base64url: perlakukan sebagai
    // cookie palsu, bukan kesalahan server.
    return false;
  }
}

export function readCookie(header) {
  const source = String(header ?? '');
  for (const part of source.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    if (part.slice(0, index).trim() !== SESSION_COOKIE) continue;
    return part.slice(index + 1).trim();
  }
  return '';
}

export function sessionCookie(token, secure) {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
}

export function clearedCookie(secure) {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`;
}

// true juga saat login belum diaktifkan, supaya deploy tanpa AUTH_PASSWORD
// tidak mengunci aplikasi.
export async function isAuthenticated(cookieHeader) {
  if (!isAuthEnabled()) return true;
  const token = readCookie(cookieHeader);
  return token ? verifySessionToken(token) : false;
}

// Lapis kedua untuk fungsi /api. Middleware sudah menolak permintaan tanpa
// sesi, tetapi kalau matcher-nya meleset, data tetap tidak boleh keluar.
// Endpoint /api/login, /api/session, dan /api/sync tidak memakai ini.
export async function requireSession(req, res) {
  if (await isAuthenticated(req.headers?.cookie ?? '')) return true;

  res.setHeader('Cache-Control', 'no-store');
  res.status(401).json({ error: 'UNAUTHORIZED', detail: 'Sesi tidak aktif. Masuk lewat halaman login.' });
  return false;
}
