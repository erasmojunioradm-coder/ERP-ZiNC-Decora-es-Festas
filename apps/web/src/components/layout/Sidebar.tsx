import {ChevronLeft, ChevronRight, X} from 'lucide-react';
import {useMemo} from 'react';
import {NavLink, useLocation} from 'react-router-dom';
import {getPrimaryNavigationForPermissions} from '../../config/menu-registry.js';
import {useAuth} from '../../context/AuthContext.js';
import {usePreferences} from '../../context/PreferencesContext.js';

export interface SidebarCounts {
  todayPickupsReturns: number;
  overdueReturns: number;
  pendingApprovals: number;
}

export function Sidebar({
  mobileOpen,
  onCloseMobile,
  counts = {todayPickupsReturns: 0, overdueReturns: 0, pendingApprovals: 0},
}: {
  mobileOpen: boolean;
  onCloseMobile: () => void;
  counts?: SidebarCounts;
}) {
  const {sidebarCollapsed, toggleSidebar} = usePreferences();
  const {user} = useAuth();
  const location = useLocation();

  const primarySections = useMemo(
    () => getPrimaryNavigationForPermissions(user?.permissions ?? [], user?.isOwner ?? false),
    [user?.permissions, user?.isOwner],
  );

  const navContent = (collapsed: boolean) => (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-3.5 py-3 dark:border-slate-800">
        {!collapsed && (
          <div className="flex min-w-0 items-center gap-2.5">
            <div
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-sm font-bold text-white"
              style={{background: 'linear-gradient(135deg, #7C3AED 0%, #EC4899 100%)'}}
              aria-hidden="true"
            >
              Z
            </div>
            <span className="truncate text-sm font-bold text-slate-900 dark:text-white">
              ZiNC Loja
            </span>
          </div>
        )}

        <button
          type="button"
          onClick={toggleSidebar}
          aria-label={collapsed ? 'Expandir menu lateral' : 'Recolher menu lateral'}
          className={`hidden lg:flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer ${
            collapsed ? 'mx-auto' : ''
          }`}
        >
          {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
        </button>

        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Fechar menu"
          className="flex lg:hidden h-9 w-9 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav
        aria-label="Menu principal da ZiNC Decorações & Festas"
        className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-2.5 py-3"
      >
        <ul className="space-y-1">
          {primarySections.map(({group, tabs}) => {
            const Icon = group.icon;
            const isSectionActive =
              location.pathname === group.route ||
              tabs.some((tab) => tab.route === location.pathname);

            const badgeTotal = (group.badgeKeys ?? []).reduce(
              (sum, key) => sum + (counts[key] ?? 0),
              0,
            );

            const tooltipText = collapsed
              ? `${group.label} — ${tabs.map((t) => t.tabLabel).join(', ')}`
              : undefined;

            return (
              <li key={group.id}>
                <NavLink
                  to={group.route}
                  onClick={onCloseMobile}
                  title={tooltipText}
                  aria-label={group.label}
                  className={`flex min-h-[42px] items-center rounded-xl px-3 py-2 text-sm font-medium transition-colors ${
                    collapsed ? 'justify-center' : 'justify-between gap-2'
                  } ${
                    isSectionActive
                      ? 'bg-violet-50 font-semibold text-violet-700 dark:bg-violet-950/60 dark:text-violet-300'
                      : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800/70'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-3">
                    <Icon className="h-5 w-5 shrink-0" />
                    {!collapsed && <span className="truncate">{group.label}</span>}
                  </span>
                  {!collapsed && badgeTotal > 0 && (
                    <span className="rounded-md bg-pink-100 px-1.5 py-0.5 font-mono text-[11px] font-bold tabular-nums text-pink-700 dark:bg-pink-950 dark:text-pink-300">
                      {badgeTotal}
                    </span>
                  )}
                </NavLink>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );

  return (
    <>
      {/* Barra lateral Desktop */}
      <aside
        className={`hidden h-full min-h-0 lg:flex lg:flex-col lg:shrink-0 border-r border-slate-200 bg-white transition-[width] duration-200 dark:border-slate-800 dark:bg-slate-950 ${
          sidebarCollapsed ? 'w-20' : 'w-64'
        }`}
      >
        {navContent(sidebarCollapsed)}
      </aside>

      {/* Gaveta Mobile */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 flex lg:hidden bg-slate-950/50 backdrop-blur-xs"
          onClick={onCloseMobile}
        >
          <aside
            className="h-full w-72 border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950"
            onClick={(e) => e.stopPropagation()}
          >
            {navContent(false)}
          </aside>
        </div>
      )}
    </>
  );
}
