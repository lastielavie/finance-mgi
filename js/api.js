// Satu pintu antara dashboard dan server data.
// Browser tidak pernah memegang API token, Signature Secret, atau App Key Accurate.id.
// Yang dikirim ke browser hanya daftar cabang dan baris laporan.

export const connection = {
  source: 'Accurate.id',
  baseUrl: '/api',
  configured: true
};

export class ApiError extends Error {
  constructor(code, message, detail) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.detail = detail;
  }
}

const MIN_LOADING_MS = 400; // supaya state loading terbaca, bukan berkedip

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

  if (response.status === 503) message = 'Cabang ini belum siap di server.';
  if (response.status === 501) message = 'Laporan ini belum punya pemetaan data.';
  return new ApiError(code, message, detail);
}

export async function fetchBranches() {
  if (!connection.configured || !connection.baseUrl) return [];

  try {
    const response = await fetch(`${connection.baseUrl}/branches`, {
      headers: { Accept: 'application/json' }
    });
    if (!response.ok) return [];
    const payload = await response.json();
    return Array.isArray(payload.branches) ? payload.branches : [];
  } catch {
    return [];
  }
}

export async function fetchReport(reportId, branchId, filters = {}) {
  const started = Date.now();

  try {
    if (!connection.configured || !connection.baseUrl) {
      throw new ApiError(
        'ACCURATE_NOT_CONFIGURED',
        'Koneksi Accurate.id belum aktif, jadi laporan belum bisa ditarik.',
        'Belum ada alamat API dan kredensial. Isi connection.baseUrl di js/api.js, lalu sediakan server proksi yang menyimpan API token dan Signature Secret Accurate.id.'
      );
    }

    if (!branchId) {
      throw new ApiError('BRANCH_REQUIRED', 'Belum ada cabang yang dipilih.', 'Daftar cabang dibaca dari endpoint /branches di server.');
    }

    const params = new URLSearchParams({ branch: branchId, report: reportId });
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

export async function fetchInvoice(branchId, number) {
  if (!connection.configured || !connection.baseUrl) {
    throw new ApiError('ACCURATE_NOT_CONFIGURED', 'Koneksi Accurate.id belum aktif.', 'Isi connection.baseUrl di js/api.js.');
  }

  const params = new URLSearchParams({ branch: branchId, number });
  const response = await fetch(`${connection.baseUrl}/invoice?${params}`, { headers: { Accept: 'application/json' } });

  if (!response.ok) throw await readError(response);

  const payload = await response.json();
  return {
    invoice: payload.invoice ?? {},
    items: Array.isArray(payload.items) ? payload.items : []
  };
}
