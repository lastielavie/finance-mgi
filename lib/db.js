// Klien Postgres untuk cache data Accurate.
//
// DATABASE_URL diisi connection string Neon/Vercel Postgres. Driver HTTP
// @neondatabase/serverless dipakai supaya cocok dengan fungsi serverless Vercel
// tanpa connection pool yang harus ditutup.

import { neon } from '@neondatabase/serverless';

let client = null;

export function hasDatabase() {
  return Boolean(process.env.DATABASE_URL);
}

export function db() {
  if (!hasDatabase()) {
    throw new Error(
      'DATABASE_URL belum diisi. Tambahkan connection string Neon/Vercel Postgres ke environment.'
    );
  }

  if (!client) client = neon(process.env.DATABASE_URL);
  return client;
}

export function query(text, params = []) {
  return db().query(text, params);
}
