import {useQuery} from '@tanstack/react-query';
import {useEffect, useState, type ReactNode} from 'react';
import {useAuth} from '../../context/AuthContext.js';
import {apiFetch} from '../../lib/api.js';
import type {OperationalSummaryResponse} from '../rentals/rental-types.js';
import {CommunicationErrorBanner} from '../diagnostics/CommunicationErrorBanner.js';
import {GlobalSearchModal} from './GlobalSearchModal.js';
import {Sidebar} from './Sidebar.js';
import {TopBar} from './TopBar.js';

export function AppShell({
  children,
  serverOnline,
  isHealthError = false,
  onRetryConnection,
}: {
  children: ReactNode;
  serverOnline: boolean;
  isHealthError?: boolean;
  onRetryConnection?: () => void;
}) {
  const {user} = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);

  const canFetchOperationalSummary = Boolean(
    user &&
      (user.isOwner ||
        [
          'dashboard:view',
          'rentals:view',
          'agenda:view',
          'sales:view',
          'pos:operate',
          'contracts:view',
          'orders:view',
          'rentals:catalog',
          'inventory:view',
          'approvals:manage',
        ].some((perm) => user.permissions.includes(perm))),
  );

  const summaryQuery = useQuery({
    queryKey: ['rental-operational-summary'],
    enabled: canFetchOperationalSummary && serverOnline,
    refetchInterval: 60_000,
    queryFn: () => apiFetch<OperationalSummaryResponse>('/api/v1/rentals/operational-summary'),
  });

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

  const counts = summaryQuery.data?.counts
    ? {
        todayPickupsReturns: summaryQuery.data.counts.todayPickupsReturns,
        overdueReturns: summaryQuery.data.counts.overdueReturns,
        pendingApprovals: summaryQuery.data.counts.pendingApprovals,
      }
    : undefined;

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[var(--zinc-canvas)] text-[var(--zinc-text)]">
      <Sidebar
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        counts={counts}
      />

      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <TopBar
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          onOpenSearch={() => setSearchOpen(true)}
          serverOnline={serverOnline}
        />
        <CommunicationErrorBanner
          serverOnline={serverOnline}
          isHealthError={isHealthError}
          onRetryConnection={onRetryConnection}
        />
        <main className="min-h-0 w-full min-w-0 flex-1 overflow-y-auto overflow-x-hidden px-4 py-3.5 sm:px-5 sm:py-4">
          {children}
        </main>
      </div>

      <GlobalSearchModal open={searchOpen} onClose={() => setSearchOpen(false)} />
    </div>
  );
}
