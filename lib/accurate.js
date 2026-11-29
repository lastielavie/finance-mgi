// Klien Accurate.id untuk fungsi server Vercel.
// Otentikasi memakai API Token: Authorization Bearer, X-Api-Timestamp, dan
// X-Api-Signature (HMAC SHA-256 dari timestamp dengan Signature Secret).
// Semua nilai rahasia hanya hidup di environment, tidak pernah ke browser.

import { createHmac } from 'node:crypto';

const TOKEN_INFO_URL = process.env.ACCURATE_TOKEN_INFO_URL ?? 'https://account.accurate.id/api/api-token.do';
const CACHE_TTL_MS = 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 20_000;
const REDIRECT_CODES = new Set([301, 302, 307, 308]);

const sessions = new Map();

export class ApiError extends Error {
  constructor(code, message, detail, status = null) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.detail = detail;
    this.status = status;
  }
}

export const envKey = (slug) => slug.toUpperCase().replace(/[^A-Z0-9]/g, '_');

// Cabang yang hanya dipakai Jurnal BSI: tidak muncul di laporan lain dan tidak
// ikut sync. Panel COA-nya cukup BSI_OPS dan ADMIN_BANK.
export const JOURNAL_PANEL_ROLES = Object.freeze(['BSI_OPS', 'ADMIN_BANK']);

// Menerima pemisah koma atau titik koma, dan membuang bagian ":Nama" kalau
// ada yang menyalin format ACCURATE_BRANCHES.
export function journalOnlySlugs() {
  return new Set(
    String(process.env.ACCURATE_JOURNAL_ONLY_BRANCHES ?? '')
      .split(/[,;]/)
      .map((entry) => entry.split(':')[0].trim().replace(/^["']|["']$/g, '').toLowerCase())
      .filter(Boolean)
  );
}

export function branchCredentials(slug) {
  const key = envKey(slug);
  const apiToken = process.env[`ACCURATE_BRANCH_${key}_API_TOKEN`];
  const signatureSecret =
    process.env[`ACCURATE_BRANCH_${key}_SIGNATURE_SECRET`] ?? process.env.ACCURATE_SIGNATURE_SECRET;
  const appKey = process.env[`ACCURATE_BRANCH_${key}_APP_KEY`] ?? process.env.ACCURATE_APP_KEY;
  const dbId = process.env[`ACCURATE_BRANCH_${key}_DB_ID`];

  if (!apiToken || !signatureSecret) return null;
  return { apiToken, signatureSecret, appKey: appKey ?? null, dbId: dbId ?? null };
}

export function listBranches({ includeJournalOnly = false } = {}) {
  const raw = process.env.ACCURATE_BRANCHES ?? '';
  const journalOnly = journalOnlySlugs();
  return raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [slug, ...nameParts] = part.split(':');
      const id = slug.trim();
      const name = nameParts.join(':').trim() || id;
      // Cocokkan lewat slug atau nama, supaya salah tulis format tetap aman.
      const isJournalOnly =
        journalOnly.has(id.toLowerCase()) || journalOnly.has(name.toLowerCase());
      return {
        id,
        name,
        configured: Boolean(branchCredentials(id)),
        journalOnly: isJournalOnly,
        panelRoles: isJournalOnly ? [...JOURNAL_PANEL_ROLES] : null
      };
    })
    .filter((branch) => includeJournalOnly || !branch.journalOnly);
}

const timestamp = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

function signedHeaders(credentials) {
  const stamp = timestamp();
  const signature = createHmac('sha256', credentials.signatureSecret).update(stamp).digest('base64');
  return {
    Authorization: `Bearer ${credentials.apiToken}`,
    'X-Api-Timestamp': stamp,
    'X-Api-Signature': signature,
    Accept: 'application/json'
  };
}

// Host Accurate bisa berpindah dan menjawab 308. Redirect diikuti manual supaya
// header Authorization tetap terkirim, karena fetch membuangnya di redirect
// lintas origin.
async function fetchFollowingHost(url, init, timeoutMs = REQUEST_TIMEOUT_MS) {
  let target = new URL(url);

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await fetch(target, {
      ...init,
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs)
    });

    if (!REDIRECT_CODES.has(response.status)) return { response, origin: target.origin };

    const location = response.headers.get('location');
    if (!location) return { response, origin: target.origin };
    await response.body?.cancel();
    target = new URL(location, target);
  }

  throw new ApiError(
    'ACCURATE_REDIRECT_LOOP',
    'Host Accurate.id terus mengalihkan permintaan.',
    'Lebih dari dua redirect berurutan. Periksa nilai host di balasan api-token.do.'
  );
}

function describeRejection(payload) {
  const detail = payload?.d;
  if (Array.isArray(detail)) {
    const text = detail
      .map((item) => {
        if (typeof item === 'string') return item;
        return item?.message ?? item?.msg ?? item?.error ?? item?.detail ?? '';
      })
      .filter(Boolean)
      .join('; ');
    if (text) return text.slice(0, 400);
  }
  if (typeof detail === 'string' && detail.trim()) return detail.slice(0, 400);
  if (detail && typeof detail === 'object') {
    const text = detail.message ?? detail.msg ?? detail.error ?? detail.detail ?? '';
    if (text) return String(text).slice(0, 400);
  }
  const fallback = payload?.message ?? payload?.error ?? '';
  if (fallback) return String(fallback).slice(0, 400);
  return JSON.stringify(payload ?? {}).slice(0, 800);
}

async function readJson(response, code, message, detail) {
  try {
    return await response.json();
  } catch {
    throw new ApiError(code, message, detail);
  }
}

// Cache hanya di memori fungsi. Serverless mengulang api-token.do saat cold
// start, itu wajar: satu panggilan ringan tanpa data pengguna.
export async function getSession(slug) {
  const cached = sessions.get(slug);
  if (cached && cached.expiresAt > Date.now()) return cached;

  const credentials = branchCredentials(slug);
  if (!credentials) {
    throw new ApiError(
      'BRANCH_NOT_CONFIGURED',
      `Cabang "${slug}" belum punya kredensial lengkap.`,
      `Isi ACCURATE_BRANCH_${envKey(slug)}_API_TOKEN dan ACCURATE_SIGNATURE_SECRET di environment Vercel.`
    );
  }

  const { response } = await fetchFollowingHost(TOKEN_INFO_URL, {
    method: 'POST',
    headers: signedHeaders(credentials)
  });

  if (!response.ok) {
    throw new ApiError(
      'ACCURATE_TOKEN_FAILED',
      `API token cabang "${slug}" ditolak.`,
      `HTTP ${response.status} dari api-token.do. Periksa API token cabang ini dan Signature Secret aplikasi.`,
      response.status
    );
  }

  const payload = await readJson(
    response,
    'ACCURATE_TOKEN_UNREADABLE',
    'Balasan api-token.do tidak bisa dibaca.',
    'Balasan bukan JSON. Periksa ACCURATE_TOKEN_INFO_URL bila endpoint dipindahkan.'
  );

  if (payload?.s === false) {
    throw new ApiError(
      'ACCURATE_TOKEN_REJECTED',
      `API token cabang "${slug}" tidak berlaku.`,
      describeRejection(payload)
    );
  }

  const database = payload?.d?.['data usaha'] ?? payload?.d?.database ?? payload?.d ?? {};
  const host = database.host ?? payload?.host;
  const dbId = database.id ?? null;

  if (!host) {
    throw new ApiError(
      'ACCURATE_HOST_EMPTY',
      'Host database tidak ada di balasan api-token.do.',
      'Tanpa host, permintaan data tidak bisa diarahkan. Periksa bentuk balasan di dokumentasi API Token Accurate.id.'
    );
  }

  if (credentials.dbId && dbId !== null && String(dbId) !== String(credentials.dbId)) {
    throw new ApiError(
      'ACCURATE_DB_MISMATCH',
      `API token cabang "${slug}" bukan untuk database yang diminta.`,
      `Token ini terikat ke database ${dbId}, bukan ${credentials.dbId}. Periksa ACCURATE_BRANCH_${envKey(slug)}_DB_ID atau tukar API token cabang ini.`
    );
  }

  const withScheme = /^https?:\/\//i.test(String(host)) ? String(host) : `https://${host}`;

  const session = {
    host: new URL(withScheme).origin,
    apiToken: credentials.apiToken,
    signatureSecret: credentials.signatureSecret,
    database: { id: dbId, alias: database.alias ?? null },
    application: payload?.d?.application?.name ?? null,
    tokenType: payload?.d?.tokenType ?? null,
    expiresAt: Date.now() + CACHE_TTL_MS
  };

  sessions.set(slug, session);
  return session;
}

export function accurateUrl(session, path, params = {}) {
  const base = /^https?:\/\//i.test(session.host) ? session.host : `https://${session.host}`;
  const url = new URL(`${base}/accurate/api/${path.replace(/^\/+/, '')}`);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
  }
  return url;
}

export async function accurateGet(session, path, params = {}, options = {}) {
  const url = accurateUrl(session, path, params);
  const { response, origin } = await fetchFollowingHost(url, { headers: signedHeaders(session) }, options.timeoutMs);

  // Objek sesi di cache dipakai bersama, jadi pembaruan host ikut tersimpan.
  if (origin !== session.host) session.host = origin;

  if (!response.ok) {
    throw new ApiError(
      'ACCURATE_API_FAILED',
      `Accurate menolak permintaan ${path}.`,
      `HTTP ${response.status} dari ${url.pathname}.`,
      response.status
    );
  }

  const payload = await readJson(
    response,
    'ACCURATE_API_UNREADABLE',
    `Balasan ${path} tidak bisa dibaca.`,
    'Balasan bukan JSON. Periksa path dan parameter endpoint.'
  );

  if (payload?.s === false) {
    throw new ApiError('ACCURATE_API_REJECTED', `Accurate menolak permintaan ${path}.`, describeRejection(payload));
  }

  return payload;
}

// Versi POST untuk endpoint yang menulis data (mis. sales-receipt/bulk-save.do).
// Header signed dan penanganan redirect 308 sama seperti accurateGet().
export async function accuratePost(session, path, body = {}, options = {}) {
  const url = accurateUrl(session, path);
  const { response, origin } = await fetchFollowingHost(url, {
    method: 'POST',
    headers: {
      ...signedHeaders(session),
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body)
  }, options.timeoutMs);

  if (origin !== session.host) session.host = origin;

  if (!response.ok) {
    throw new ApiError(
      'ACCURATE_API_FAILED',
      `Accurate menolak permintaan ${path}.`,
      `HTTP ${response.status} dari ${url.pathname}.`,
      response.status
    );
  }

  const payload = await readJson(
    response,
    'ACCURATE_API_UNREADABLE',
    `Balasan ${path} tidak bisa dibaca.`,
    'Balasan bukan JSON. Periksa format body dan parameter endpoint.'
  );

  if (payload?.s === false) {
    throw new ApiError('ACCURATE_API_REJECTED', `Accurate menolak permintaan ${path}.`, describeRejection(payload));
  }

  return payload;
}
