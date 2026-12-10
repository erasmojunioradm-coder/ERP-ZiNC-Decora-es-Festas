import {useEffect, useState, type ReactNode} from 'react';
import {GlobalSearchModal} from './GlobalSearchModal.js';
import {Sidebar} from './Sidebar.js';
import {TopBar} from './TopBar.js';

export function AppShell({
  children,
  serverOnline,
}: {
  children: ReactNode;
  serverOnline: boolean;
}) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);

  useEffect(() => {
    const handleGlobalKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleGlobalKey);
    return () => window.removeEventListener('keydown', handleGlobalKey);
  }, []);

  return (
    <div className="flex min-h-screen w-full overflow-x-hidden bg-[var(--zinc-canvas)] text-[var(--zinc-text)]">
      <Sidebar mobileOpen={mobileMenuOpen} onCloseMobile={() => setMobileMenuOpen(false)} />

      <div className="flex min-w-0 flex-1 flex-col overflow-x-hidden">
        <TopBar
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          onOpenSearch={() => setSearchOpen(true)}
          serverOnline={serverOnline}
        />
        <main className="w-full min-w-0 flex-1 overflow-x-hidden px-5 py-6">
          {children}
        </main>
      </div>

      <GlobalSearchModal open={searchOpen} onClose={() => setSearchOpen(false)} />
    </div>
  );
}
