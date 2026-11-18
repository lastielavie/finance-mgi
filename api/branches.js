import { listBranches, journalOnlySlugs } from '../lib/accurate.js';
import { requireSession } from '../lib/auth.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (!(await requireSession(req, res))) return;

  if (req.method !== 'GET') {
    res.status(405).json({ error: 'METHOD_NOT_ALLOWED', detail: 'Gunakan GET.' });
    return;
  }

  const scope = String(req.query.scope ?? '').trim().toLowerCase();
  const branches = listBranches({ includeJournalOnly: scope === 'jurnal' });
  res.status(200).json({
    branches,
    // Apa yang benar-benar dibaca server dari ACCURATE_JOURNAL_ONLY_BRANCHES.
    // Berguna saat env di Vercel salah tulis dan semua cabang jadi biasa.
    journalOnlySlugs: [...journalOnlySlugs()],
    detail:
      branches.length === 0
        ? 'ACCURATE_BRANCHES belum diisi di environment Vercel.'
        : scope === 'jurnal'
          ? 'Termasuk cabang yang hanya dipakai Jurnal BSI.'
          : 'Cabang khusus Jurnal BSI tidak ikut ditampilkan di sini.'
  });
}
