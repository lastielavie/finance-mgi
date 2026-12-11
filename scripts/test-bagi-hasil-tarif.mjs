import test from 'node:test';
import assert from 'node:assert/strict';

import { readTarifKhusus, validateTarifKhusus, writeTarifKhusus } from '../lib/bagi-hasil-tarif.js';

// Fake queryFn meniru pernyataan SQL pada lib/bagi-hasil-tarif.js.
function fakeDb() {
  const store = new Map();
  const queryFn = async (sql, params = []) => {
    if (sql.includes('create table')) return [];
    if (sql.includes('select nama, nama_tampil')) {
      return [...store.values()]
        .sort((a, b) => a.nama_tampil.localeCompare(b.nama_tampil))
        .map((r) => ({ ...r }));
    }
    if (sql.includes('select nama from')) {
      return [...store.keys()].map((nama) => ({ nama }));
    }
    if (sql.includes('insert into')) {
      const [nama, namaTampil, tarifJson, updatedBy] = params;
      store.set(nama, {
        nama, nama_tampil: namaTampil, tarif: JSON.parse(tarifJson),
        updated_at: new Date().toISOString(), updated_by: updatedBy,
      });
      return [];
    }
    if (sql.includes('delete from')) {
      store.delete(params[0]);
      return [];
    }
    throw new Error(`SQL tidak dikenal fake: ${sql.slice(0, 60)}`);
  };
  return { queryFn, store };
}

test('validateTarifKhusus: nama kosong dilewati, duplikat terakhir menang, rentang dicek', () => {
  const { rows, problems } = validateTarifKhusus([
    { 'Nama Teknisi': '  ', Normal: 30 },
    { 'Nama Teknisi': 'Budi', Normal: 30, Interface: 20 },
    { 'Nama Teknisi': ' BUDI ', Normal: 25 },
    { 'Nama Teknisi': 'Ani', Normal: 150 },
  ]);
  assert.equal(rows.length, 2);
  const budi = rows.find((r) => r.nama === 'BUDI');
  assert.equal(budi.nama, 'BUDI');
  assert.equal(budi.tarif.Normal, 25);
  assert.equal(budi.tarif.Interface, null);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /Ani/);
});

test('write lalu read roundtrip, baris lama terhapus saat diganti', async () => {
  const { queryFn } = fakeDb();
  const saved = await writeTarifKhusus([
    { 'Nama Teknisi': 'Budi', Normal: 30 },
    { 'Nama Teknisi': 'Ani', Interface: 15, Promo: null },
  ], { queryFn });
  assert.equal(saved.rows.length, 2);
  assert.ok(saved.updatedAt);

  const read1 = await readTarifKhusus({ queryFn });
  assert.equal(read1.rows.length, 2);
  const ani = read1.rows.find((r) => r['Nama Teknisi'] === 'Ani');
  assert.equal(ani.Interface, 15);
  assert.equal(ani.Promo, null);
  assert.equal(ani.Normal, null);

  await writeTarifKhusus([{ 'Nama Teknisi': 'Budi', Normal: 40 }], { queryFn });
  const read2 = await readTarifKhusus({ queryFn });
  assert.equal(read2.rows.length, 1);
  assert.equal(read2.rows[0]['Nama Teknisi'], 'Budi');
  assert.equal(read2.rows[0].Normal, 40);
});

test('write menolak nilai di luar 0-100', async () => {
  const { queryFn } = fakeDb();
  await assert.rejects(
    writeTarifKhusus([{ 'Nama Teknisi': 'Budi', Normal: 150 }], { queryFn }),
    /harus 0-100/,
  );
});

test('tanpa DATABASE_URL read mengembalikan null (fallback lokal)', async () => {
  if (process.env.DATABASE_URL) return;
  assert.equal(await readTarifKhusus(), null);
});
