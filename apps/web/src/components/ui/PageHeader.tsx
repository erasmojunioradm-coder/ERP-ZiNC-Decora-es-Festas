import type {ReactNode} from 'react';

export interface PageHeaderProps {
  title: string;
  subtitle?: string;
  kicker?: string;
  actions?: ReactNode;
}

export function PageHeader({title, subtitle, kicker, actions}: PageHeaderProps) {
  return (
    <div className="flex flex-col gap-4 border-b border-slate-200 pb-6 sm:flex-row sm:items-end sm:justify-between dark:border-slate-800">
      <div className="min-w-0 max-w-3xl space-y-1.5">
        {kicker && (
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{kicker}</p>
        )}
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 text-balance sm:text-3xl dark:text-white">
          {title}
        </h1>
        {subtitle && (
          <p className="text-sm leading-relaxed text-slate-600 sm:text-base dark:text-slate-300">
            {subtitle}
          </p>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-3 shrink-0">{actions}</div>}
    </div>
  );
}
