// Sesi login aplikasi: tiga password, satu cookie bertanda tangan HMAC.
//
// AUTH_PASSWORD dipakai user utama (akses penuh). AUTH_PASSWORD_GROSS_PROFIT
// dipakai user kedua (laporan terbatas). AUTH_PASSWORD_KAS_BANK dipakai user
// ketiga yang hanya boleh membuka Neraca Kas dan Setara Kas. Login tetap hanya meminta
// password; peran ditentukan dari password mana yang cocok.
//
// Tidak ada tabel user dan tidak ada penyimpanan sesi di server. Cookie hanya
// berisi waktu kedaluwarsa, peran, dan tanda tangannya, jadi server cukup
// memegang password di environment untuk memeriksa keasliannya. Cookie sengaja
// tanpa Max-Age supaya hilang saat browser ditutup, dengan batas keras 12 jam
// untuk jaga-jaga kalau Chrome memulihkan tab.

const SESSION_COOKIE = 'mgi_session';
const SESSION_VERSION = 'v2';
const encoder = new TextEncoder();

export const ROLE_ADMIN = 'admin';
export const ROLE_GROSS_PROFIT = 'gross-profit';
export const ROLE_KAS_BANK = 'kas-bank';
const SESSION_ROLES = [ROLE_ADMIN, ROLE_GROSS_PROFIT, ROLE_KAS_BANK];

// Daftar laporan yang memakai /api/report untuk peran terbatas. Dipakai bersama
// oleh middleware dan api/report.js supaya daftar izin tidak bisa beda.
export const REPORTS_FOR_GROSS_PROFIT_ROLE = Object.freeze(['gross-profit', 'faktur-pembelian-belum-lunas']);
export const REPORTS_FOR_KAS_BANK_ROLE = Object.freeze(['neraca-kas']);

// 12 jam: cukup untuk satu hari kerja, tidak sampai besok pagi.
const DEFAULT_TTL_HOURS = 12;
const MAX_TTL_HOURS = 72;

export const authPassword = () => String(process.env.AUTH_PASSWORD ?? '');

// User kedua: akses Gross Profit, Faktur pembelian belum lunas, Daily kas &
// bank, Audit Mutasi BSI, dan Netzme. Kalau kosong, user ini tidak ada.
export const grossProfitPassword = () => String(process.env.AUTH_PASSWORD_GROSS_PROFIT ?? '');

// User ketiga: hanya Neraca Kas dan Setara Kas, bukan Daily kas & bank.
export const kasBankPassword = () => String(process.env.AUTH_PASSWORD_KAS_BANK ?? '');

export const isAuthEnabled = () =>
  authPassword().length > 0 || grossProfitPassword().length > 0 || kasBankPassword().length > 0;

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
  const secret = `${authPassword()}\n${grossProfitPassword()}\n${kasBankPassword()}`;
  const cached = keyCache.get(secret);
  if (cached) return cached;

  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(`mgi-session-v2:${secret}`),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  keyCache.set(secret, key);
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

async function matchesPassword(input, password) {
  const expected = await sha256(`mgi-password:${password}`);
  const provided = await sha256(`mgi-password:${String(input ?? '')}`);
  return sameBytes(expected, provided);
}

// Mengembalikan peran pemilik password, atau null kalau tidak ada yang cocok.
// User utama diperiksa lebih dulu supaya kalau dua password kebetulan sama,
// akses yang diberikan tetap akses penuh.
export async function verifyRole(input) {
  const value = String(input ?? '');
  const admin = authPassword();
  if (admin && (await matchesPassword(value, admin))) return ROLE_ADMIN;

  const grossProfit = grossProfitPassword();
  if (grossProfit && (await matchesPassword(value, grossProfit))) return ROLE_GROSS_PROFIT;

  const kasBank = kasBankPassword();
  if (kasBank && (await matchesPassword(value, kasBank))) return ROLE_KAS_BANK;

  return null;
}

export async function createSessionToken(role = ROLE_ADMIN) {
  const expires = Date.now() + sessionTtlMs();
  const safeRole = SESSION_ROLES.includes(role) ? role : ROLE_ADMIN;
  const payload = `${SESSION_VERSION}.${expires.toString(36)}.${safeRole}`;
  return `${payload}.${await sign(payload)}`;
}

// Mengembalikan peran dari token yang sah, atau null kalau token rusak,
// kedaluwarsa, atau dibuat dengan password lama.
export async function verifySessionToken(token) {
  const parts = String(token ?? '').split('.');
  if (parts.length !== 4 || parts[0] !== SESSION_VERSION) return null;

  const expires = Number.parseInt(parts[1], 36);
  const now = Date.now();
  if (!Number.isFinite(expires) || expires <= now) return null;
  // Token yang masa berlakunya lebih panjang dari batas berarti dibuat dengan
  // setelan lama; perlakukan sebagai tidak sah.
  if (expires - now > sessionTtlMs() + 60_000) return null;
  if (!SESSION_ROLES.includes(parts[2])) return null;

  const expected = await sign(`${parts[0]}.${parts[1]}.${parts[2]}`);
  try {
    return sameBytes(fromBase64Url(expected), fromBase64Url(parts[3])) ? parts[2] : null;
  } catch {
    // Tanda tangan tidak bisa dibaca sebagai base64url: perlakukan sebagai
    // cookie palsu, bukan kesalahan server.
    return null;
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

// Status sesi lengkap: dipakai middleware, /api/session, dan halaman untuk
// menyesuaikan navigasi. Saat login belum diaktifkan, sesi dianggap user utama
// supaya deploy tanpa AUTH_PASSWORD tidak mengunci aplikasi.
export async function readSession(cookieHeader) {
  if (!isAuthEnabled()) return { enabled: false, authenticated: true, role: ROLE_ADMIN };

  const token = readCookie(cookieHeader);
  const role = token ? await verifySessionToken(token) : null;
  return { enabled: true, authenticated: Boolean(role), role };
}

export async function isAuthenticated(cookieHeader) {
  return (await readSession(cookieHeader)).authenticated;
}

export async function sessionRole(cookieHeader) {
  return (await readSession(cookieHeader)).role;
}

// true juga saat login belum diaktifkan.
export async function requireSession(req, res, roles = [ROLE_ADMIN]) {
  const session = await readSession(req.headers?.cookie ?? '');

  if (!session.authenticated) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(401).json({ error: 'UNAUTHORIZED', detail: 'Sesi tidak aktif. Masuk lewat halaman login.' });
    return false;
  }

  if (!roles.includes(session.role)) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(403).json({
      error: 'FORBIDDEN',
      detail: 'Akun ini tidak memiliki izin untuk membuka fitur tersebut.'
    });
    return false;
  }

  return true;
}

// Laporan /api/report yang boleh dibuka tiap peran terbatas.
const LIMITED_ROLE_REPORTS = {
  [ROLE_GROSS_PROFIT]: REPORTS_FOR_GROSS_PROFIT_ROLE,
  [ROLE_KAS_BANK]: REPORTS_FOR_KAS_BANK_ROLE
};

// Halaman pertama yang boleh dibuka tiap peran, dipakai saat redirect akses.
export function roleLandingPath(role) {
  if (role === ROLE_KAS_BANK) return '/#/neraca-kas';
  if (role === ROLE_GROSS_PROFIT) return '/#/gross-profit';
  return '/';
}

// Pembatasan halaman untuk peran terbatas. Aset statis tidak dijaga
// middleware, tetapi tetap diizinkan di sini supaya server lokal ikut benar.
export function roleCanAccessPath(role, pathname, searchParams = new URLSearchParams()) {
  const allowedReports = LIMITED_ROLE_REPORTS[role];
  if (!allowedReports) return true;

  if (
    pathname === '/' ||
    pathname === '/index.html' ||
    pathname === '/login.html' ||
    pathname === '/favicon.ico' ||
    pathname.startsWith('/css/') ||
    pathname.startsWith('/js/') ||
    pathname.startsWith('/assets/') ||
    pathname.startsWith('/vendor/')
  ) {
    return true;
  }

  if (
    pathname === '/api/login' ||
    pathname === '/api/logout' ||
    pathname === '/api/session' ||
    pathname === '/api/branches'
  ) {
    return true;
  }

  // Daily kas & bank memerlukan endpoint sendiri. Hanya user kedua yang
  // memperolehnya; user ketiga tidak perlu laporan ini.
  if (pathname === '/api/daily') return role === ROLE_GROSS_PROFIT;

  if (pathname === '/api/report') {
    const report = String(searchParams.get('report') ?? '');
    return allowedReports.includes(report);
  }

  return false;
}
