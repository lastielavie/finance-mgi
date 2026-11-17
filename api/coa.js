// COA live per cabang + pemetaan peran akun.
//
//   GET  /api/coa?branch=cimanggis[&refresh=1]
//        -> daftar akun (dengan penanda induk) + peran tersimpan/tebakan
//   POST /api/coa   { branch, roles: { BSI_OPS: '11010203', ... } }
//        -> simpan peran yang sudah dikonfirmasi manusia
//
// Statement bank tidak pernah lewat sini; endpoint ini hanya akun dan peran.

import { ApiError } from '../lib/accurate.js';
import { requireSession } from '../lib/auth.js';
import { ALL_ROLES, findBranch, getCoa, writeRoles } from '../lib/coa.js';

function fail(res, status, error, detail) {
  res.status(status).json({ error, detail });
}

function describeError(error) {
  if (error instanceof ApiError) {
    return { status: 502, error: error.code, detail: error.detail ?? error.message };
  }
  return { status: 500, error: 'COA_FAILED', detail: error.message };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (!(await requireSession(req, res))) return;

  if (req.method !== 'GET' && req.method !== 'POST') {
    fail(res, 405, 'METHOD_NOT_ALLOWED', 'Gunakan GET atau POST.');
    return;
  }

  const body = req.method === 'POST' ? (typeof req.body === 'string' ? parseJson(req.body) : req.body ?? {}) : {};
  if (req.method === 'POST' && body === null) {
    fail(res, 400, 'BODY_INVALID', 'Body harus JSON.');
    return;
  }

  const branchId = String((req.method === 'POST' ? body.branch : req.query.branch) ?? '').trim();
  if (!branchId) {
    fail(res, 400, 'BRANCH_REQUIRED', 'Sebutkan cabang: ?branch=<slug> atau body.branch.');
    return;
  }

  const branch = findBranch(branchId);
  if (!branch) {
    fail(
      res,
      404,
      'BRANCH_NOT_FOUND',
      `Cabang "${branchId}" tidak ada di ACCURATE_BRANCHES.`
    );
    return;
  }

  if (req.method === 'GET') {
    const refresh = ['1', 'true', 'yes'].includes(String(req.query.refresh ?? '').toLowerCase());
    try {
      const data = await getCoa(branch, { refresh });
      res.status(200).json(data);
    } catch (error) {
      const info = describeError(error);
      fail(res, info.status, info.error, info.detail);
    }
    return;
  }

  const roles = body.roles;
  if (!roles || typeof roles !== 'object' || Array.isArray(roles)) {
    fail(res, 400, 'ROLES_REQUIRED', 'Kirim objek roles: { BSI_OPS: "11010203", ... }.');
    return;
  }

  try {
    const current = await getCoa(branch);
    const byCode = new Map(current.accounts.map((account) => [account.code, account]));
    const normalized = {};
    const problems = [];

    for (const [role, value] of Object.entries(roles)) {
      if (!ALL_ROLES.includes(role)) {
        problems.push(`Peran "${role}" tidak dikenal.`);
        continue;
      }
      const code = String(value?.code ?? value ?? '').trim();
      if (!code) {
        normalized[role] = null;
        continue;
      }
      const account = byCode.get(code);
      if (!account) {
        problems.push(`${role}: akun ${code} tidak ada di COA cabang ini.`);
        continue;
      }
      if (account.isParent) {
        problems.push(`${role}: ${code} ${account.name} adalah akun induk. Pilih akun detail.`);
        continue;
      }
      normalized[role] = { code: account.code, name: account.name };
    }

    if (problems.length) {
      fail(res, 400, 'ROLES_INVALID', problems.join(' '));
      return;
    }

    await writeRoles(branch.id, normalized, 'manual');
    const fresh = await getCoa(branch);
    res.status(200).json({ ...fresh, saved: Object.keys(normalized) });
  } catch (error) {
    const info = describeError(error);
    fail(res, info.status, info.error, info.detail);
  }
}

function parseJson(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}
