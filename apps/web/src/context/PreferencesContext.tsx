import {createContext, useContext, useEffect, useState, type ReactNode} from 'react';

interface PreferencesContextValue {
  sidebarCollapsed: boolean;
  toggleSidebar: () => void;
  favorites: string[];
  toggleFavorite: (menuId: string) => void;
  isFavorite: (menuId: string) => boolean;
}

const DEFAULT_FAVORITES = ['pdv-caixa', 'orcamentos', 'locacoes', 'encomendas'];

const PreferencesContext = createContext<PreferencesContextValue | null>(null);

export function PreferencesProvider({children}: {children: ReactNode}) {
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(
    () => localStorage.getItem('zinc-sidebar-collapsed') === '1',
  );

  const [favorites, setFavorites] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('zinc-favorites');
      if (!raw) return DEFAULT_FAVORITES;
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : DEFAULT_FAVORITES;
    } catch {
      return DEFAULT_FAVORITES;
    }
  });

  useEffect(() => {
    localStorage.setItem('zinc-sidebar-collapsed', sidebarCollapsed ? '1' : '0');
  }, [sidebarCollapsed]);

  useEffect(() => {
    localStorage.setItem('zinc-favorites', JSON.stringify(favorites));
  }, [favorites]);

  const toggleSidebar = () => setSidebarCollapsed((prev) => !prev);

  const toggleFavorite = (menuId: string) => {
    setFavorites((prev) =>
      prev.includes(menuId) ? prev.filter((id) => id !== menuId) : [...prev, menuId],
    );
  };

  const isFavorite = (menuId: string) => favorites.includes(menuId);

  return (
    <PreferencesContext.Provider
      value={{
        sidebarCollapsed,
        toggleSidebar,
        favorites,
        toggleFavorite,
        isFavorite,
      }}
    >
      {children}
    </PreferencesContext.Provider>
  );
}

export function usePreferences(): PreferencesContextValue {
  const ctx = useContext(PreferencesContext);
  if (!ctx) {
    throw new Error('usePreferences deve ser usado dentro de PreferencesProvider.');
  }
  return ctx;
}
