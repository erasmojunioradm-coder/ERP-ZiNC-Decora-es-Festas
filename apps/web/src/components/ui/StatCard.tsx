import type {LucideIcon} from 'lucide-react';
import type {ReactNode} from 'react';

export interface StatCardProps {
  label: string;
  value: string | number;
  hint?: string;
  icon?: LucideIcon;
  tone?: 'violet' | 'rose' | 'emerald' | 'amber' | 'neutral';
  footer?: ReactNode;
  onClick?: () => void;
}

const TONE_ICON_STYLES: Record<NonNullable<StatCardProps['tone']>, string> = {
  violet: 'bg-violet-100 text-violet-700 dark:bg-violet-950/70 dark:text-violet-300',
  rose: 'bg-pink-100 text-pink-700 dark:bg-pink-950/70 dark:text-pink-300',
  emerald: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300',
  amber: 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300',
  neutral: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
};

export function StatCard({
  label,
  value,
  hint,
  icon: Icon,
  tone = 'violet',
  footer,
  onClick,
}: StatCardProps) {
  const Wrapper = onClick ? 'button' : 'article';
  return (
    <Wrapper
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`min-w-0 w-full rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-2xs transition-colors dark:border-slate-800 dark:bg-slate-900 ${
        onClick
          ? 'cursor-pointer hover:border-violet-300 hover:bg-slate-50/70 dark:hover:border-violet-700 dark:hover:bg-slate-800/60'
          : ''
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{label}</p>
          <p className="text-xl font-bold tracking-tight text-slate-900 tabular-nums sm:text-2xl dark:text-white">
            {value}
          </p>
        </div>
        {Icon && (
          <div
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${TONE_ICON_STYLES[tone]}`}
            aria-hidden="true"
          >
            <Icon className="h-4.5 w-4.5" />
          </div>
        )}
      </div>
      {hint && <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400">{hint}</p>}
      {footer && (
        <div className="mt-2.5 border-t border-slate-100 pt-2.5 text-xs dark:border-slate-800">
          {footer}
        </div>
      )}
    </Wrapper>
  );
}
