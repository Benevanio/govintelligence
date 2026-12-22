import { useEffect, useState } from 'react';

const KEY = 'gov-theme';

function initial(): boolean {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved) return saved === 'dark';
  } catch {
    // armazenamento bloqueado: segue a preferência do aparelho
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
}

export function useTheme(): [dark: boolean, toggle: () => void] {
  const [dark, setDark] = useState(initial);
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
  }, [dark]);
  const toggle = () => {
    try {
      localStorage.setItem(KEY, dark ? 'light' : 'dark');
    } catch {
      // sem armazenamento, vale só para esta visita
    }
    setDark(!dark);
  };
  return [dark, toggle];
}
