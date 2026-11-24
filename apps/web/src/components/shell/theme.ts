'use client';
export function toggleTheme(): void {
  const dark = document.documentElement.classList.toggle('dark');
  try {
    localStorage.setItem('ss-theme', dark ? 'dark' : 'light');
  } catch {
    /* ignore */
  }
}
