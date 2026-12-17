// Satu pintu antara dashboard dan server data.
// Browser tidak pernah memegang API token, Signature Secret, atau App Key Accurate.id.
// Yang dikirim ke browser hanya daftar cabang dan baris laporan.

export const connection = {
  source: 'Accurate.id',
  baseUrl: '/api',
  configured: true
};

export class ApiError extends Error {
  constructor(code, message, detail, status = null) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.detail = detail;
    this.status = status;
  }
}

const MIN_LOADING_MS = 400; // supaya state loading terbaca, bukan berkedip

// Klik "Terapkan" dua kali dengan filter yang sama tidak boleh menarik data
// Accurate dua kali. Memo ini hanya untuk hasil yang sudah jadi dan umurnya
// pendek; tombol Retry/segaran jelas memanggil clearReportMemo() dulu.
const REPORT_MEMO_MS = 45_000;
const reportMemo = new Map();

function memoKey(name, parts) {
  return `${name}|${parts.map((part) => JSON.stringify(part)).join('|')}`;
}

function memoRead(key) {
  const hit = reportMemo.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at >= REPORT_MEMO_MS) {
    reportMemo.delete(key);
    return null;
  }
  return hit.value;
}

function memoWrite(key, value) {
  reportMemo.set(key, { at: Date.now(), value });
}

export function clearReportMemo() {
  reportMemo.clear();
}

async function readError(response) {
  let code = `ACCURATE_HTTP_${response.status}`;
  let detail = `HTTP ${response.status} ${response.statusText}`;
  let message = 'Server data menolak permintaan ini.';

  try {
    const payload = await response.json();
    code = payload.error ?? code;
    detail = payload.detail ?? detail;
  } catch {
    // balasan bukan JSON, pakai keterangan HTTP di atas
  }

  if (response.status === 503) {
    message = code === 'DATABASE_UNAVAILABLE'
      ? 'Penyimpanan server belum tersedia.'
      : 'Cabang ini belum siap di server.';
  }
  if (response.status === 501) message = 'Laporan ini belum punya pemetaan data.';
  if (code === 'CACHE_REQUIRED') message = 'Rekap barang belum bisa dihitung di server ini.';

  // Sesi habis di tengah pemakaian: kembali ke halaman masuk, lalu balik ke
  // halaman yang sedang dibuka.
  if (response.status === 401) toLogin();

  return new ApiError(code, message, detail, response.status);
}

function toLogin() {
  if (typeof location === 'undefined') return;
  const next = `${location.pathname}${location.search}${location.hash}`;
  const target = next && next !== '/' && !next.startsWith('/login.html') ? `/login.html?next=${encodeURIComponent(next)}` : '/login.html';
  location.replace(target);
}

export async function fetchBranches({ scope = '' } = {}) {
  if (!connection.configured || !connection.baseUrl) return [];

  try {
    const query = scope ? `?scope=${encodeURIComponent(scope)}` : '';
    const response = await fetch(`${connection.baseUrl}/branches${query}`, {
      headers: { Accept: 'application/json' }
    });
    if (!response.ok) return [];
    const payload = await response.json();
    return Array.isArray(payload.branches) ? payload.branches : [];
  } catch {
    return [];
  }
}

async function loadReport(reportId, branchId, filters = {}, branchIds = null) {
  const started = Date.now();

  try {
    if (!connection.configured || !connection.baseUrl) {
      throw new ApiError(
        'ACCURATE_NOT_CONFIGURED',
        'Koneksi Accurate.id belum aktif, jadi laporan belum bisa ditarik.',
        'Belum ada alamat API dan kredensial. Isi connection.baseUrl di js/api.js, lalu sediakan server proksi yang menyimpan API token dan Signature Secret Accurate.id.'
      );
    }

    const hasBranchIds = Array.isArray(branchIds) && branchIds.length > 0;
    if (!branchId && !hasBranchIds) {
      throw new ApiError('BRANCH_REQUIRED', 'Belum ada cabang yang dipilih.', 'Daftar cabang dibaca dari endpoint /branches di server.');
    }

    const params = new URLSearchParams({ branch: hasBranchIds ? '*' : branchId, report: reportId });
    if (hasBranchIds) params.set('branches', branchIds.join(','));
    if (filters.from) params.set('from', filters.from);
    if (filters.to) params.set('to', filters.to);

    const response = await fetch(`${connection.baseUrl}/report?${params}`, { headers: { Accept: 'application/json' } });

    if (!response.ok) throw await readError(response);

    const payload = await response.json();

    if (payload.mode === 'all') {
      return {
        mode: 'all',
        groups: Array.isArray(payload.groups) ? payload.groups : [],
        summary: {
          total: Number(payload.summary?.total ?? 0),
          ok: Number(payload.summary?.ok ?? 0),
          failed: Number(payload.summary?.failed ?? 0)
        }
      };
    }

    return { mode: 'single', rows: Array.isArray(payload.rows) ? payload.rows : [] };
  } finally {
    const elapsed = Date.now() - started;
    if (elapsed < MIN_LOADING_MS) {
      await new Promise((resolve) => setTimeout(resolve, MIN_LOADING_MS - elapsed));
    }
  }
}

export async function fetchReport(reportId, branchId, filters = {}, branchIds = null, { fresh = false } = {}) {
  const key = memoKey('report', [reportId, branchId, filters, branchIds]);
  if (!fresh) {
    const cached = memoRead(key);
    if (cached) return cached;
  }
  const value = await loadReport(reportId, branchId, filters, branchIds);
  memoWrite(key, value);
  return value;
}

export async function fetchInvoice(branchId, number, options = {}) {
  if (!connection.configured || !connection.baseUrl) {
    throw new ApiError('ACCURATE_NOT_CONFIGURED', 'Koneksi Accurate.id belum aktif.', 'Isi connection.baseUrl di js/api.js.');
  }

  const params = new URLSearchParams({ branch: branchId, number });
  if (options.purchase) {
    params.set('type', 'purchase');
    if (options.id) params.set('id', options.id);
  }
  const response = await fetch(`${connection.baseUrl}/invoice?${params}`, { headers: { Accept: 'application/json' } });

  if (!response.ok) throw await readError(response);

  const payload = await response.json();
  return {
    invoice: payload.invoice ?? {},
    items: Array.isArray(payload.items) ? payload.items : []
  };
}

export async function fetchSalesReturn(
  branchId,
  number,
  { technicianField = '', debug = false, resetTechnician = false } = {}
) {
  if (!connection.configured || !connection.baseUrl) {
    throw new ApiError('ACCURATE_NOT_CONFIGURED', 'Koneksi Accurate.id belum aktif.', 'Isi connection.baseUrl di js/api.js.');
  }

  // Menumpang /api/report supaya jumlah Serverless Function Vercel tidak
  // bertambah (batas Hobby: 12 fungsi per deployment).
  const list = Array.isArray(number) ? number : [number];
  const params = new URLSearchParams({
    branch: branchId,
    report: 'sales-return',
    ...(list.length === 1 ? { number: list[0] } : { numbers: list.join(',') })
  });
  if (technicianField) params.set('technicianField', technicianField);
  if (debug) params.set('debug', '1');
  if (resetTechnician) params.set('resetTechnicianField', '1');

  const response = await fetch(`${connection.baseUrl}/report?${params}`, {
    headers: { Accept: 'application/json' }
  });

  if (!response.ok) throw await readError(response);
  return response.json();
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function isTransient(error) {
  if (error instanceof ApiError) {
    if (error.status === 429) return true;
    return error.status !== null && error.status >= 500;
  }
  return error instanceof TypeError || error?.name === 'TimeoutError' || error?.name === 'AbortError';
}

// Sinkron ringan saat aplikasi dibuka: header beberapa hari terakhir dan
// rincian yang tertunda. Kegagalan diabaikan supaya pemakaian tidak terganggu.
export async function syncRecent({ branches } = {}) {
  if (!connection.configured || !connection.baseUrl) return null;

  try {
    const response = await fetch(`${connection.baseUrl}/autosync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(Array.isArray(branches) && branches.length ? { branches } : {}),
      signal: AbortSignal.timeout(65_000)
    });
    if (!response.ok) return null;
    return response.json();
  } catch {
    return null;
  }
}

export async function fetchItemRecap({ branches, from, to, q, sync = true }) {
  if (!connection.configured || !connection.baseUrl) {
    throw new ApiError('ACCURATE_NOT_CONFIGURED', 'Koneksi Accurate.id belum aktif.', 'Isi connection.baseUrl di js/api.js.');
  }

  const params = new URLSearchParams({ from, to, q });
  if (!sync) params.set('sync', '0');
  if (Array.isArray(branches) && branches.length) params.set('branches', branches.join(','));

  const response = await fetch(`${connection.baseUrl}/item-recap?${params}`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(70_000)
  });

  if (!response.ok) throw await readError(response);
  return response.json();
}

export async function fetchInvoices(branchId, numbers) {
  if (!connection.configured || !connection.baseUrl) {
    throw new ApiError('ACCURATE_NOT_CONFIGURED', 'Koneksi Accurate.id belum aktif.', 'Isi connection.baseUrl di js/api.js.');
  }

  const body = JSON.stringify({ branch: branchId, numbers });

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(`${connection.baseUrl}/invoices`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body,
        signal: AbortSignal.timeout(30_000)
      });

      if (!response.ok) throw await readError(response);

      const payload = await response.json();
      const details = new Map();

      for (const item of Array.isArray(payload.results) ? payload.results : []) {
        const number = String(item.number);
        details.set(
          number,
          item.error
            ? { error: item.error }
            : { invoice: item.invoice ?? {}, items: Array.isArray(item.items) ? item.items : [] }
        );
      }

      return details;
    } catch (error) {
      if (!isTransient(error) || attempt === 2) throw error;
      await sleep(400 * 2 ** attempt);
    }
  }

  throw new ApiError('ACCURATE_UNKNOWN', 'Gagal menarik rincian faktur.', 'Percobaan ulang habis.');
}

// Bagi Hasil: daftar nomor faktur penjualan pada rentang tanggal. Rincian
// ditarik terpisah per batch supaya satu permintaan tidak melewati batas
// waktu serverless.
export async function fetchBagiHasilInvoices(branchId, from, to) {
  if (!connection.configured || !connection.baseUrl) {
    throw new ApiError('ACCURATE_NOT_CONFIGURED', 'Koneksi Accurate.id belum aktif.', 'Isi connection.baseUrl di js/api.js.');
  }

  const response = await fetch(`${connection.baseUrl}/invoices`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ action: 'bagi-hasil-list', branch: branchId, from, to }),
    signal: AbortSignal.timeout(60_000)
  });

  if (!response.ok) throw await readError(response);
  return response.json();
}

// Bagi Hasil: rincian maksimal 50 nomor faktur, dipetakan ke kolom Rincian
// Faktur Penjualan.
export async function fetchBagiHasilRows(branchId, numbers, fields = {}) {
  if (!connection.configured || !connection.baseUrl) {
    throw new ApiError('ACCURATE_NOT_CONFIGURED', 'Koneksi Accurate.id belum aktif.', 'Isi connection.baseUrl di js/api.js.');
  }

  const response = await fetch(`${connection.baseUrl}/invoices`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ action: 'bagi-hasil-rows', branch: branchId, numbers, fields }),
    signal: AbortSignal.timeout(70_000)
  });

  if (!response.ok) throw await readError(response);
  return response.json();
}

// Pelunasan faktur: preview dulu, baru eksekusi setelah user mengonfirmasi.
export async function settleInvoices(payload, action = 'preview') {
  if (!connection.configured || !connection.baseUrl) {
    throw new ApiError('ACCURATE_NOT_CONFIGURED', 'Koneksi Accurate.id belum aktif.', 'Isi connection.baseUrl di js/api.js.');
  }

  const response = await fetch(`${connection.baseUrl}/invoices`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ ...payload, action }),
    signal: AbortSignal.timeout(90_000)
  });

  if (!response.ok) throw await readError(response);
  return response.json();
}

// Impor Jurnal Umum dari Jurnal BSI ke Accurate.
export async function importJournal(payload, action = 'journal-preview') {
  if (!connection.configured || !connection.baseUrl) {
    throw new ApiError('ACCURATE_NOT_CONFIGURED', 'Koneksi Accurate.id belum aktif.', 'Isi connection.baseUrl di js/api.js.');
  }

  const response = await fetch(`${connection.baseUrl}/invoices`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ ...payload, action }),
    signal: AbortSignal.timeout(90_000)
  });

  if (!response.ok) throw await readError(response);
  return response.json();
}

// Nomor Store Leader WhatsApp disimpan di Neon. GET mengembalikan daftar,
// POST mengganti seluruh daftar (baris tanpa nomor otomatis terhapus).
export async function fetchStoreLeaderWa() {
  if (!connection.configured || !connection.baseUrl) {
    throw new ApiError('ACCURATE_NOT_CONFIGURED', 'Koneksi server belum aktif.', 'Isi connection.baseUrl di js/api.js.');
  }

  const response = await fetch(`${connection.baseUrl}/store-leader-wa`, {
    headers: { Accept: 'application/json' },
    cache: 'no-store',
    signal: AbortSignal.timeout(30_000)
  });

  if (!response.ok) throw await readError(response);
  return response.json();
}

export async function saveStoreLeaderWa(rows) {
  if (!connection.configured || !connection.baseUrl) {
    throw new ApiError('ACCURATE_NOT_CONFIGURED', 'Koneksi server belum aktif.', 'Isi connection.baseUrl di js/api.js.');
  }

  const response = await fetch(`${connection.baseUrl}/store-leader-wa`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ rows }),
    signal: AbortSignal.timeout(45_000)
  });

  if (!response.ok) throw await readError(response);
  return response.json();
}

// Data rekening teknisi (A/n & No. Rek.) tersimpan di Neon. GET
// mengembalikan daftar server; POST mengganti seluruh daftar.
export async function fetchBagiHasilRekening() {
  if (!connection.configured || !connection.baseUrl) {
    throw new ApiError('ACCURATE_NOT_CONFIGURED', 'Koneksi server belum aktif.', 'Isi connection.baseUrl di js/api.js.');
  }

  const response = await fetch(`${connection.baseUrl}/bagi-hasil-rekening`, {
    headers: { Accept: 'application/json' },
    cache: 'no-store',
    signal: AbortSignal.timeout(30_000)
  });

  if (!response.ok) throw await readError(response);
  return response.json();
}

export async function saveBagiHasilRekening(rows) {
  if (!connection.configured || !connection.baseUrl) {
    throw new ApiError('ACCURATE_NOT_CONFIGURED', 'Koneksi server belum aktif.', 'Isi connection.baseUrl di js/api.js.');
  }

  const response = await fetch(`${connection.baseUrl}/bagi-hasil-rekening`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ rows }),
    signal: AbortSignal.timeout(45_000)
  });

  if (!response.ok) throw await readError(response);
  return response.json();
}

async function loadPurchase(branchId, from, to, { ids = [] } = {}) {
  if (!connection.configured || !connection.baseUrl) {
    throw new ApiError('ACCURATE_NOT_CONFIGURED', 'Koneksi Accurate.id belum aktif.', 'Isi connection.baseUrl di js/api.js.');
  }

  const params = new URLSearchParams({ report: 'purchase', branch: branchId, from, to });
  // ids dipakai untuk memuat ulang faktur yang gagal saja, tanpa menarik
  // ulang seluruh daftar faktur cabang.
  if (ids.length) params.set('ids', ids.join(','));

  // Satu cabang bisa berisi puluhan faktur dan tiap faktur perlu satu detail,
  // jadi beri waktu lebih panjang daripada laporan biasa.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetch(`${connection.baseUrl}/report?${params}`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(75_000)
      });

      if (!response.ok) throw await readError(response);

      const payload = await response.json();
      return {
        branch: payload.branch ?? { id: branchId, name: branchId },
        from: payload.from ?? from,
        to: payload.to ?? to,
        rows: Array.isArray(payload.rows) ? payload.rows : [],
        summary: payload.summary ?? { invoices: 0, items: 0, problems: 0 },
        problems: Array.isArray(payload.problems) ? payload.problems : []
      };
    } catch (error) {
      if (!isTransient(error) || attempt === 1) throw error;
      await sleep(600);
    }
  }

  throw new ApiError('ACCURATE_UNKNOWN', 'Gagal menarik faktur pembelian.', 'Percobaan ulang habis.');
}

export async function fetchPurchase(branchId, from, to, options = {}) {
  const key = memoKey('purchase', [branchId, from, to, options.ids ?? []]);
  const cached = memoRead(key);
  if (cached) return cached;
  const value = await loadPurchase(branchId, from, to, options);
  memoWrite(key, value);
  return value;
}

async function loadGrossProfit(branchId, from, to) {
  if (!connection.configured || !connection.baseUrl) {
    throw new ApiError('ACCURATE_NOT_CONFIGURED', 'Koneksi Accurate.id belum aktif.', 'Isi connection.baseUrl di js/api.js.');
  }

  const params = new URLSearchParams({ report: 'gross-profit', branch: branchId, from, to });

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetch(`${connection.baseUrl}/report?${params}`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(45_000)
      });

      if (!response.ok) throw await readError(response);

      const payload = await response.json();
      const days = Array.isArray(payload.days)
        ? payload.days.map((day) => ({
            date: String(day?.date ?? ''),
            gross: Number(day?.gross ?? 0),
            cogs: Number(day?.cogs ?? 0),
            profit: Number(day?.profit ?? 0)
          }))
        : [];

      return {
        branch: payload.branch ?? { id: branchId, name: branchId },
        from: payload.from ?? from,
        to: payload.to ?? to,
        days,
        gross: Number(payload.gross ?? 0),
        cogs: Number(payload.cogs ?? 0),
        profit: Number(payload.profit ?? 0)
      };
    } catch (error) {
      if (!isTransient(error) || attempt === 1) throw error;
      await sleep(500);
    }
  }

  throw new ApiError('ACCURATE_UNKNOWN', 'Gagal menarik Gross Profit.', 'Percobaan ulang habis.');
}

export async function fetchGrossProfit(branchId, from, to) {
  const key = memoKey('gross-profit', [branchId, from, to]);
  const cached = memoRead(key);
  if (cached) return cached;
  const value = await loadGrossProfit(branchId, from, to);
  memoWrite(key, value);
  return value;
}

// Saldo akhir satu akun COA pada satu tanggal. Sengaja tidak pakai memo:
// tombol refresh harus selalu menarik angka terbaru dari Accurate.
export async function fetchAccountBalance(branchId, date, code) {
  if (!connection.configured || !connection.baseUrl) {
    throw new ApiError('ACCURATE_NOT_CONFIGURED', 'Koneksi Accurate.id belum aktif.', 'Isi connection.baseUrl di js/api.js.');
  }

  const params = new URLSearchParams({ report: 'account-balance', branch: branchId, date, code });
  const response = await fetch(`${connection.baseUrl}/report?${params}`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(45_000),
    cache: 'no-store'
  });

  if (!response.ok) throw await readError(response);

  const payload = await response.json();
  const amount = payload.amount === null || payload.amount === undefined ? null : Number(payload.amount);
  return {
    branch: payload.branch ?? { id: branchId },
    date: payload.date ?? date,
    code: payload.code ?? code,
    accountName: payload.accountName ?? null,
    amount: Number.isFinite(amount) ? amount : null,
    found: Boolean(payload.found)
  };
}

export async function fetchCoa(branchId, { refresh = false } = {}) {
  if (!connection.configured || !connection.baseUrl) {
    throw new ApiError('ACCURATE_NOT_CONFIGURED', 'Koneksi Accurate.id belum aktif.', 'Isi connection.baseUrl di js/api.js.');
  }

  const params = new URLSearchParams({ branch: branchId });
  if (refresh) params.set('refresh', '1');

  const response = await fetch(`${connection.baseUrl}/coa?${params}`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(60_000)
  });

  if (!response.ok) throw await readError(response);
  return response.json();
}

export async function saveCoaRoles(branchId, roles) {
  if (!connection.configured || !connection.baseUrl) {
    throw new ApiError('ACCURATE_NOT_CONFIGURED', 'Koneksi Accurate.id belum aktif.', 'Isi connection.baseUrl di js/api.js.');
  }

  const response = await fetch(`${connection.baseUrl}/coa`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ branch: branchId, roles }),
    signal: AbortSignal.timeout(60_000)
  });

  if (!response.ok) throw await readError(response);
  return response.json();
}

async function loadDaily(branches, from, to) {
  if (!connection.configured || !connection.baseUrl) {
    throw new ApiError('ACCURATE_NOT_CONFIGURED', 'Koneksi Accurate.id belum aktif.', 'Isi connection.baseUrl di js/api.js.');
  }

  const params = new URLSearchParams();
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  if (Array.isArray(branches) && branches.length) params.set('branches', branches.join(','));

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(`${connection.baseUrl}/daily?${params}`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(60_000)
      });

      if (!response.ok) throw await readError(response);

      const payload = await response.json();
      return {
        mode: 'single',
        from: payload.from ?? from,
        to: payload.to ?? to,
        dates: Array.isArray(payload.dates) ? payload.dates : [],
        rows: Array.isArray(payload.rows) ? payload.rows : [],
        groups: Array.isArray(payload.groups) ? payload.groups : [],
        summary: payload.summary ?? { total: 0, ok: 0, failed: 0 }
      };
    } catch (error) {
      if (!isTransient(error) || attempt === 2) throw error;
      await sleep(400 * 2 ** attempt);
    }
  }

  throw new ApiError('ACCURATE_UNKNOWN', 'Gagal menarik rekap harian.', 'Percobaan ulang habis.');
}

export async function fetchDaily(branches, from, to) {
  const key = memoKey('daily', [branches, from, to]);
  const cached = memoRead(key);
  if (cached) return cached;
  const value = await loadDaily(branches, from, to);
  memoWrite(key, value);
  return value;
}

export async function fetchVendors(branchId) {
  if (!connection.configured || !connection.baseUrl) {
    throw new ApiError('ACCURATE_NOT_CONFIGURED', 'Koneksi Accurate.id belum aktif.', 'Isi connection.baseUrl di js/api.js.');
  }

  const response = await fetch(`${connection.baseUrl}/invoices`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ action: 'vendor-list', branch: branchId }),
    signal: AbortSignal.timeout(60_000)
  });

  if (!response.ok) throw await readError(response);
  const payload = await response.json();
  return {
    branch: payload.branch ?? branchId,
    vendors: Array.isArray(payload.vendors) ? payload.vendors : [],
    total: Number(payload.total ?? 0)
  };
}

export async function renameVendor(branchId, id, name) {
  if (!connection.configured || !connection.baseUrl) {
    throw new ApiError('ACCURATE_NOT_CONFIGURED', 'Koneksi Accurate.id belum aktif.', 'Isi connection.baseUrl di js/api.js.');
  }

  const response = await fetch(`${connection.baseUrl}/invoices`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ action: 'vendor-rename', branch: branchId, id, name }),
    signal: AbortSignal.timeout(30_000)
  });

  if (!response.ok) throw await readError(response);
  return response.json();
}

export async function createVendors(branchId, names) {
  if (!connection.configured || !connection.baseUrl) {
    throw new ApiError('ACCURATE_NOT_CONFIGURED', 'Koneksi Accurate.id belum aktif.', 'Isi connection.baseUrl di js/api.js.');
  }

  const response = await fetch(`${connection.baseUrl}/invoices`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ action: 'vendor-create', branch: branchId, names }),
    signal: AbortSignal.timeout(60_000)
  });

  if (!response.ok) throw await readError(response);
  return response.json();
}
