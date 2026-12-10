import {createContext, useContext, useEffect, useState, type ReactNode} from 'react';

export type ThemeMode = 'light' | 'dark';
export type FontScale = 'sm' | 'md' | 'lg';

interface ThemeContextValue {
  theme: ThemeMode;
  toggleTheme: () => void;
  setTheme: (theme: ThemeMode) => void;
  fontScale: FontScale;
  increaseFont: () => void;
  decreaseFont: () => void;
  resetFont: () => void;
  highContrast: boolean;
  toggleHighContrast: () => void;
  reducedMotion: boolean;
  toggleReducedMotion: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

const FONT_PX: Record<FontScale, string> = {
  sm: '14px',
  md: '16px',
  lg: '18px',
};

export function ThemeProvider({children}: {children: ReactNode}) {
  const [theme, setTheme] = useState<ThemeMode>(() => {
    const saved = localStorage.getItem('zinc-theme');
    return saved === 'dark' ? 'dark' : 'light';
  });

  const [fontScale, setFontScale] = useState<FontScale>(() => {
    const saved = localStorage.getItem('zinc-font-scale');
    return saved === 'sm' || saved === 'lg' ? saved : 'md';
  });

  const [highContrast, setHighContrast] = useState<boolean>(
    () => localStorage.getItem('zinc-high-contrast') === '1',
  );

  const [reducedMotion, setReducedMotion] = useState<boolean>(
    () => localStorage.getItem('zinc-reduced-motion') === '1',
  );

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', theme === 'dark');
    localStorage.setItem('zinc-theme', theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.style.fontSize = FONT_PX[fontScale];
    localStorage.setItem('zinc-font-scale', fontScale);
  }, [fontScale]);

  useEffect(() => {
    document.documentElement.classList.toggle('high-contrast', highContrast);
    localStorage.setItem('zinc-high-contrast', highContrast ? '1' : '0');
  }, [highContrast]);

  useEffect(() => {
    document.documentElement.classList.toggle('reduce-motion', reducedMotion);
    localStorage.setItem('zinc-reduced-motion', reducedMotion ? '1' : '0');
  }, [reducedMotion]);

  const toggleTheme = () => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));

  const increaseFont = () =>
    setFontScale((prev) => (prev === 'sm' ? 'md' : prev === 'md' ? 'lg' : 'lg'));

  const decreaseFont = () =>
    setFontScale((prev) => (prev === 'lg' ? 'md' : prev === 'md' ? 'sm' : 'sm'));

  const resetFont = () => setFontScale('md');

  const toggleHighContrast = () => setHighContrast((prev) => !prev);
  const toggleReducedMotion = () => setReducedMotion((prev) => !prev);

  return (
    <ThemeContext.Provider
      value={{
        theme,
        toggleTheme,
        setTheme,
        fontScale,
        increaseFont,
        decreaseFont,
        resetFont,
        highContrast,
        toggleHighContrast,
        reducedMotion,
        toggleReducedMotion,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useTheme deve ser usado dentro de ThemeProvider.');
  }
  return ctx;
}
