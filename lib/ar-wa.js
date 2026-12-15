// Logika murni untuk reminder WhatsApp faktur penjualan belum lunas:
// normalisasi nomor Indonesia, teks per cabang, tautan wa.me, dan pembacaan
// file kontak (.vcf) untuk mengisi nomor Store Leader.
//
// Tidak ada DOM dan tidak ada jaringan di sini supaya semuanya bisa diuji di
// Node. Pengiriman tetap manual lewat WhatsApp Business Web: wa.me hanya
// membuka percakapan dengan teks terisi, lampiran JPG dipilih sendiri oleh
// admin. Tidak ada bot atau auto-send.

import { arTextFileName } from './ar-image.js';

const rupiah = (value) =>
  `Rp ${new Intl.NumberFormat('id-ID').format(Math.round(Number(value) || 0))}`;

// "0812-3456-7890", "+62 812 3456 7890", "812…" → "6281234567890".
// Nomor yang tidak dikenali dibiarkan sebagai digit apa adanya supaya
// validasi bisa melaporkannya, bukan diam-diam mengubahnya.
export function normalizeWaPhone(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return '';

  let digits = value.replace(/\D/g, '');
  if (!digits) return '';

  // Bentuk internasional 0062… kadang muncul dari ekspor kontak lama.
  if (digits.startsWith('00')) digits = digits.slice(2);
  // 620812… adalah salah tulis yang umum: angka 0 ikut setelah kode negara.
  if (digits.startsWith('620')) digits = `62${digits.slice(3)}`;

  if (digits.startsWith('62')) return digits;
  if (digits.startsWith('0')) return `62${digits.slice(1)}`;
  if (digits.startsWith('8')) return `62${digits}`;
  return digits;
}

// Nomor seluler Indonesia: 62 + 8 + 8-12 digit.
export const isValidWaPhone = (value) => /^628\d{8,12}$/.test(normalizeWaPhone(value));

// Tampilan ramah untuk modal: "6281234567890" → "+62 8123-4567-890".
export function formatWaPhone(value) {
  const phone = normalizeWaPhone(value);
  if (!phone) return '';
  const national = phone.slice(2).match(/.{1,4}/g) ?? [];
  return `+62 ${national.join('-')}`;
}

// Nama cabang untuk sapaan: "MFlash {cabang}". Awalan MFlash tidak ditambah
// dua kali kalau nama dari Accurate sudah memuatnya (mis. "MFlash Klender").
export function waBranchTitle(branch) {
  const name = String(branch ?? '').trim() || 'cabang';
  return /^mflash\b/i.test(name) ? name : `MFlash ${name}`;
}

// Teks reminder. Sapaan sengaja tanpa nama pribadi (selalu "Afwan pak"), jadi
// tetap benar walau Store Leader berganti atau nomornya dipakai bersama.
export function waReminderText({
  branch,
  asOf = '',
  owing = 0,
  owing30 = 0,
  agedCount = 0,
  owingLabel = 'Piutang'
} = {}) {
  const name = waBranchTitle(branch);
  const date = String(asOf ?? '').trim();
  const label = String(owingLabel || 'Piutang').trim();
  const lines = [
    'Assalamualaikum, Afwan pak',
    `berikut daftar ${label.toLowerCase()} ${name}${date ? ` per tanggal ${date}` : ''} (gambar terlampir).`,
    '',
    `Total ${label}: ${rupiah(owing)}`,
    `Total ${label} > 30 hari: ${rupiah(owing30)}${agedCount > 0 ? ` (${agedCount} faktur)` : ''}`,
    '',
    'Mohon ditindaklanjuti hari ini. Syukron Pak.',
    '— Finance MGI'
  ];
  return lines.join('\n');
}

// Tautan resmi WhatsApp. Teks ikut terisi; lampiran tetap manual.
export function waLink(phone, text) {
  const target = normalizeWaPhone(phone);
  if (!target) return '';
  return `https://wa.me/${target}?text=${encodeURIComponent(String(text ?? ''))}`;
}

// Nama berkas teks per cabang: pasangan 01-klender.jpg → 01-klender.txt.
export function waTextFileName(branchName, order = 0, padWidth = 2) {
  return arTextFileName(branchName, order, padWidth);
}

// Kunci pencocokan nama cabang: buang awalan SL/MFlash/PT, kecilkan huruf,
// dan sisakan kata-kata penting.
export function waBranchKey(name) {
  return String(name ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/^\s*sl\b/, ' ')
    .replace(/\bmflash\b/g, ' ')
    .replace(/\bpt\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function decodeQuotedPrintable(value) {
  const bytes = [];
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];
    const pair = value.slice(index + 1, index + 3);
    if (char === '=' && /^[0-9A-Fa-f]{2}$/.test(pair)) {
      bytes.push(Number.parseInt(pair, 16));
      index += 2;
    } else {
      bytes.push(char.charCodeAt(0) & 0xff);
    }
  }
  try {
    return new TextDecoder('utf-8').decode(new Uint8Array(bytes));
  } catch {
    return value;
  }
}

function decodeVcfValue(value, encoding = '') {
  let text = String(value ?? '');
  if (/QUOTED-PRINTABLE/i.test(encoding)) text = decodeQuotedPrintable(text);
  return text
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .trim();
}

// Membaca vCard hasil ekspor kontak HP. Hanya nama dan nomor yang dipakai;
// isi lain diabaikan. Baris lanjutan (diawali spasi/tab) disambung dulu
// sesuai aturan vCard.
export function parseVcf(text) {
  const lines = [];
  for (const raw of String(text ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    if ((raw.startsWith(' ') || raw.startsWith('\t')) && lines.length) {
      lines[lines.length - 1] += raw.slice(1);
    } else {
      lines.push(raw);
    }
  }

  const contacts = [];
  let current = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^BEGIN:VCARD$/i.test(trimmed)) {
      current = { name: '', phones: [] };
      continue;
    }
    if (/^END:VCARD$/i.test(trimmed)) {
      if (current) {
        const phones = [...new Set(current.phones.filter(Boolean))];
        if (current.name && phones.length) contacts.push({ name: current.name, phones });
      }
      current = null;
      continue;
    }
    if (!current) continue;

    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const head = line.slice(0, colon);
    const value = line.slice(colon + 1);
    const field = head.split(';')[0].toUpperCase();

    if (field === 'FN') {
      current.name = decodeVcfValue(value, head);
    } else if (field === 'N' && !current.name) {
      // N:Belakang;Depan;;; → "Depan Belakang" sebagai cadangan.
      const parts = decodeVcfValue(value, head)
        .split(';')
        .map((part) => part.trim())
        .filter(Boolean);
      if (parts.length) current.name = [parts[1], parts[0]].filter(Boolean).join(' ');
    } else if (field === 'TEL') {
      const phone = normalizeWaPhone(decodeVcfValue(value, head));
      if (phone) current.phones.push(phone);
    }
  }

  return contacts;
}

const tokensOf = (key) => key.split(' ').filter(Boolean);
const isSubset = (left, right) => {
  const set = new Set(right);
  return left.length > 0 && left.every((token) => set.has(token));
};

// Mencocokkan kontak `SL <cabang>` ke daftar cabang resmi. Hasilnya selalu
// satu baris per cabang supaya modal bisa menampilkan cabang yang belum punya
// nomor. Kontak non-SL diabaikan.
//
// status: 'cocok' (nama sama), 'sebagian' (mis. KARAWANG ↔ Teluk Jambe
// Karawang), atau kosong. Kontak yang cocok ke beberapa cabang tidak dipilih
// otomatis dan dilaporkan di `notes`.
export function matchVcfContacts(contacts, branches) {
  const list = (branches ?? [])
    .map((branch) => ({
      id: String(branch?.id ?? branch?.branch ?? branch?.name ?? ''),
      name: String(branch?.name ?? branch?.branch ?? '').trim()
    }))
    .filter((branch) => branch.name);

  const branchKeys = list.map((branch) => {
    const key = waBranchKey(branch.name);
    return { ...branch, key, tokens: tokensOf(key) };
  });

  const slContacts = (contacts ?? [])
    .map((contact) => ({ name: String(contact?.name ?? '').trim(), phones: contact?.phones ?? [] }))
    .filter((contact) => /^\s*sl\b/i.test(contact.name));

  const assigned = new Map(); // branch id → { phone, contact, exact }
  const usedPhones = new Map(); // phone → branch id
  const notes = [];
  const matchedContacts = new Set();

  for (const contact of slContacts) {
    const key = waBranchKey(contact.name);
    const keyTokens = tokensOf(key);
    if (!keyTokens.length) continue;

    const candidates = branchKeys.filter(
      (branch) =>
        branch.key === key ||
        isSubset(branch.tokens, keyTokens) ||
        isSubset(keyTokens, branch.tokens)
    );
    if (!candidates.length) continue;

    const exact = candidates.filter((branch) => branch.key === key);
    const chosen = exact.length === 1 ? exact[0] : candidates.length === 1 ? candidates[0] : null;
    if (!chosen) {
      notes.push(
        `Kontak "${contact.name}" cocok ke lebih dari satu cabang (${candidates
          .map((branch) => branch.name)
          .join(', ')}); isi manual.`
      );
      continue;
    }

    const phone = contact.phones.find(isValidWaPhone) ?? '';
    if (!phone) {
      notes.push(`Kontak "${contact.name}" tidak punya nomor yang valid.`);
      continue;
    }
    if (assigned.has(chosen.id)) {
      notes.push(`Cabang ${chosen.name} sudah punya nomor; kontak "${contact.name}" dilewati.`);
      continue;
    }
    if (usedPhones.has(phone) && usedPhones.get(phone) !== chosen.id) {
      notes.push(`Nomor kontak "${contact.name}" sama dengan cabang lain; periksa lagi.`);
      continue;
    }

    assigned.set(chosen.id, {
      phone,
      contact: contact.name,
      exact: chosen.key === key,
      distinctPhones: contact.phones.length
    });
    usedPhones.set(phone, chosen.id);
    matchedContacts.add(contact.name);
    if (contact.phones.length > 1) {
      notes.push(`Kontak "${contact.name}" punya ${contact.phones.length} nomor; dipakai yang pertama.`);
    }
  }

  const rows = list.map((branch) => {
    const hit = assigned.get(branch.id);
    return {
      branch: branch.id,
      name: branch.name,
      phone: hit?.phone ?? '',
      contact: hit?.contact ?? '',
      status: hit ? (hit.exact ? 'cocok' : 'sebagian') : 'kosong'
    };
  });

  const unmatched = slContacts.filter((contact) => !matchedContacts.has(contact.name));
  if (unmatched.length) {
    notes.push(`Kontak SL yang tidak cocok: ${unmatched.map((contact) => contact.name).join(', ')}.`);
  }

  return { rows, notes };
}
