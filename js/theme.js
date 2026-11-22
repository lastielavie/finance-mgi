// Sakelar tema Finance MGI. Nilai sudah diterapkan lebih awal oleh inline
// script di <head>, jadi modul ini hanya mengurus tombol dan perubahan.

const STORAGE_KEY = 'finance-mgi.theme';

export function initTheme() {
  const button = document.getElementById('themeToggle');
  if (!button) return;

  const apply = (theme) => {
    document.documentElement.dataset.theme = theme;
    const label = theme === 'dark' ? 'Gunakan tema terang' : 'Gunakan tema gelap';
    button.title = label;
    button.setAttribute('aria-label', label);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#0b1220' : '#f4f6f8');
  };

  apply(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');

  button.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    apply(next);
    try { localStorage.setItem(STORAGE_KEY, next); } catch { /* localStorage diblokir */ }
  });
}
