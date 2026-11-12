import { listBranches } from '../lib/accurate.js';

export default function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'GET') {
    res.status(405).json({ error: 'METHOD_NOT_ALLOWED', detail: 'Gunakan GET.' });
    return;
  }

  const branches = listBranches();
  res.status(200).json({
    branches,
    detail:
      branches.length === 0
        ? 'ACCURATE_BRANCHES belum diisi di environment Vercel.'
        : 'configured hanya menandai kredensial lengkap, bukan tes koneksi.'
  });
}
