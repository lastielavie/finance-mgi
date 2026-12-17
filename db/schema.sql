-- Skema cache Neon/Vercel Postgres untuk dashboard Finance MGI.
-- Jalankan sekali dengan:
--   node --env-file=.env.local scripts/sync-backfill.mjs --schema
-- atau tempel isi berkas ini di SQL Editor Neon.

create table if not exists invoices (
  branch text not null,
  accurate_id bigint not null,
  number text not null,
  trans_date date not null,
  customer text,
  total_amount numeric(18, 2) not null default 0,
  owing numeric(18, 2) not null default 0,
  payment numeric(18, 2) not null default 0,
  status text,
  age integer,
  last_update timestamptz,
  synced_at timestamptz not null default now(),
  items_synced_at timestamptz,
  items_attempts integer not null default 0,
  items_error text,
  items_error_at timestamptz,
  primary key (branch, accurate_id)
);

-- Kolom ini ditambahkan setelah cache pertama kali dipakai. Tanpa ALTER,
-- database lama tidak akan punya penanda kapan faktur terakhir diubah.
alter table invoices add column if not exists last_update timestamptz;

-- Faktur yang rinciannya gagal ditarik dicatat percobaannya supaya tidak
-- menjadi antrean abadi; setelah beberapa kali gagal faktur dikeluarkan dari
-- hitungan "belum tersinkron" dan dicoba lagi sejam kemudian.
alter table invoices add column if not exists items_attempts integer not null default 0;
alter table invoices add column if not exists items_error text;
alter table invoices add column if not exists items_error_at timestamptz;

create index if not exists invoices_branch_date_idx on invoices (branch, trans_date);
create index if not exists invoices_outstanding_idx on invoices (branch) where owing > 0;
create index if not exists invoices_items_pending_idx on invoices (branch) where items_synced_at is null;

create table if not exists invoice_items (
  branch text not null,
  accurate_id bigint not null,
  line_no integer not null,
  code text,
  name text,
  quantity numeric(18, 4) not null default 0,
  unit text,
  price numeric(18, 2) not null default 0,
  discount numeric(18, 2) not null default 0,
  total numeric(18, 2) not null default 0,
  primary key (branch, accurate_id, line_no),
  foreign key (branch, accurate_id) references invoices (branch, accurate_id) on delete cascade
);

create table if not exists daily_cash (
  branch text not null,
  trans_date date not null,
  kas numeric(18, 2) not null default 0,
  edc numeric(18, 2) not null default 0,
  bsi numeric(18, 2) not null default 0,
  qris numeric(18, 2) not null default 0,
  ov_ar numeric(18, 2) not null default 0,
  total numeric(18, 2) not null default 0,
  synced_at timestamptz not null default now(),
  primary key (branch, trans_date)
);

create table if not exists sync_state (
  branch text not null,
  job text not null,
  watermark date,
  last_run_at timestamptz,
  last_status text,
  last_error text,
  primary key (branch, job)
);

create table if not exists sync_runs (
  id bigserial primary key,
  mode text not null,
  branch text,
  date_from date,
  date_to date,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null default 'running',
  rows_seen integer not null default 0,
  rows_written integer not null default 0,
  detail jsonb
);

-- COA per cabang, hasil tarikan glaccount/list.do. Dipakai halaman Jurnal dan
-- laporan Daily kas & bank. fetched_at menentukan cache masih segar atau tidak.
create table if not exists coa_accounts (
  branch text not null,
  code text not null,
  name text not null,
  account_type text,
  is_parent boolean not null default false,
  fetched_at timestamptz not null default now(),
  primary key (branch, code)
);

create index if not exists coa_accounts_branch_parent_idx on coa_accounts (branch) where is_parent = false;

-- Field teknisi per cabang. Accurate API hanya memberi kunci charField1..10,
-- jadi hasil deteksi/pilihan user disimpan supaya tidak menebak ulang.
-- Dibuat juga otomatis oleh lib/technician-field.js saat pertama dipakai.
create table if not exists technician_field_map (
  branch text primary key,
  field text not null,
  sample_value text,
  source text not null default 'auto',
  updated_at timestamptz not null default now()
);

-- Pemetaan peran akun per cabang. Satu baris per peran, diisi sekali saat
-- cabang pertama kali dipakai, lalu dipakai ulang oleh jurnal dan daily.
create table if not exists coa_roles (
  branch text not null,
  role text not null,
  code text not null,
  account_name text,
  source text not null default 'manual',
  updated_at timestamptz not null default now(),
  primary key (branch, role)
);

-- Tarif khusus per teknisi untuk Bagi Hasil Teknisi. Satu baris per teknisi
-- (nama ternormalisasi sebagai kunci), tarif sebagai JSONB persen per
-- kategori. Dibuat juga otomatis oleh lib/bagi-hasil-tarif.js saat pertama
-- dipakai. Disinkron dari editor halaman Bagi Hasil (admin saja).
create table if not exists bagi_hasil_tarif (
  nama text primary key,
  nama_tampil text not null,
  tarif jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by text
);

-- Data rekening teknisi (A/n & No. Rek.) untuk pengisian otomatis sheet
-- FINAL, bisa diubah dari panel Data Rekening Teknisi di halaman Bagi
-- Hasil. Dibuat juga otomatis oleh lib/bagi-hasil-rekening-store.js.
create table if not exists bagi_hasil_rekening (
  nama text primary key,
  nama_tampil text not null,
  norek text not null,
  updated_at timestamptz not null default now(),
  updated_by text
);

-- Nomor WhatsApp Store Leader per cabang untuk reminder piutang. Kunci adalah
-- id cabang dari ACCURATE_BRANCHES; nomor sudah dinormalisasi 62….
-- Dibuat juga otomatis oleh lib/store-leader-wa.js saat pertama dipakai.
create table if not exists store_leader_wa (
  branch text primary key,
  branch_name text not null,
  phone text not null,
  updated_at timestamptz not null default now(),
  updated_by text
);
