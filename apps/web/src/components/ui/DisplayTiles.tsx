import {formatBRL} from '@zinc/shared';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Package,
  XCircle,
  type LucideIcon,
} from 'lucide-react';

export type StatusTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

const STATUS_MAP: Record<StatusTone, {classes: string; Icon: LucideIcon}> = {
  success: {
    classes: 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-900',
    Icon: CheckCircle2,
  },
  warning: {
    classes: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-900',
    Icon: AlertTriangle,
  },
  danger: {
    classes: 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-900',
    Icon: XCircle,
  },
  info: {
    classes: 'bg-violet-50 text-violet-800 border-violet-200 dark:bg-violet-950/50 dark:text-violet-300 dark:border-violet-900',
    Icon: Clock,
  },
  neutral: {
    classes: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
    Icon: Clock,
  },
};

export function StatusBadge({label, tone = 'neutral'}: {label: string; tone?: StatusTone}) {
  const {classes, Icon} = STATUS_MAP[tone];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold whitespace-nowrap ${classes}`}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export function EmptyState({
  title,
  description,
  actionLabel,
  onAction,
}: {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 px-6 py-12 text-center dark:border-slate-700 dark:bg-slate-950/40">
      {/* Ilustração SVG própria da ZiNC Decorações & Festas (arcos e caixa de festa) */}
      <svg
        width="88"
        height="72"
        viewBox="0 0 88 72"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="mb-4"
      >
        <path
          d="M16 62V34C16 18.536 28.536 6 44 6C59.464 6 72 18.536 72 34V62"
          stroke="#7C3AED"
          strokeWidth="3"
          strokeLinecap="round"
        />
        <circle cx="24" cy="24" r="7" fill="#EC4899" fillOpacity="0.25" stroke="#EC4899" strokeWidth="2" />
        <circle cx="34" cy="14" r="6" fill="#7C3AED" fillOpacity="0.22" stroke="#7C3AED" strokeWidth="2" />
        <rect x="30" y="42" width="28" height="20" rx="5" fill="#7C3AED" fillOpacity="0.14" stroke="#7C3AED" strokeWidth="2" />
        <path d="M44 42V62M30 50H58" stroke="#EC4899" strokeWidth="2" />
      </svg>
      <h3 className="text-base font-semibold text-slate-900 dark:text-white">{title}</h3>
      <p className="mt-1.5 max-w-md text-sm text-slate-600 dark:text-slate-300">{description}</p>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="mt-5 min-h-[44px] rounded-xl bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-violet-700 cursor-pointer"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

export interface ProductTileProps {
  name: string;
  kindLabel: 'Venda' | 'Locação' | 'Kit' | 'Serviço' | 'Encomenda';
  skuOrCode: string;
  priceCents: number;
  imageUrl?: string;
  available?: boolean;
  onSelect: () => void;
}

export function ProductTile({
  name,
  kindLabel,
  skuOrCode,
  priceCents,
  imageUrl,
  available = true,
  onSelect,
}: ProductTileProps) {
  return (
    <button
      type="button"
      onClick={onSelect}
      disabled={!available}
      className="group flex min-h-[120px] w-full flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 text-left transition-colors hover:border-violet-400 hover:bg-violet-50/40 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-violet-600 dark:hover:bg-violet-950/30 cursor-pointer"
    >
      <div className="flex items-start gap-3">
        {imageUrl ? (
          <img
            src={imageUrl}
            alt={name}
            referrerPolicy="no-referrer"
            className="h-12 w-12 shrink-0 rounded-xl object-cover"
          />
        ) : (
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300">
            <Package className="h-5 w-5" />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
            <span className="font-medium text-violet-700 dark:text-violet-300">{kindLabel}</span>
            <span aria-hidden="true">·</span>
            <span className="truncate font-mono">{skuOrCode}</span>
          </div>
          <p className="mt-0.5 line-clamp-2 text-sm font-semibold text-slate-900 dark:text-white">
            {name}
          </p>
        </div>
      </div>

      <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2.5 dark:border-slate-800">
        <span className="font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-white">
          {formatBRL(priceCents)}
        </span>
        <span className="text-xs font-semibold text-violet-700 group-hover:underline dark:text-violet-300">
          {available ? 'Adicionar' : 'Indisponível'}
        </span>
      </div>
    </button>
  );
}

export interface QuickActionTileProps {
  title: string;
  subtitle: string;
  icon: LucideIcon;
  tone?: 'violet' | 'rose' | 'indigo' | 'emerald' | 'amber';
  onClick: () => void;
}

const ACTION_TONES: Record<NonNullable<QuickActionTileProps['tone']>, string> = {
  violet: 'from-violet-600 to-violet-700 text-white',
  rose: 'from-pink-600 to-rose-600 text-white',
  indigo: 'from-indigo-600 to-violet-600 text-white',
  emerald: 'from-emerald-600 to-teal-600 text-white',
  amber: 'from-amber-500 to-orange-600 text-white',
};

export function QuickActionTile({
  title,
  subtitle,
  icon: Icon,
  tone = 'violet',
  onClick,
}: QuickActionTileProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex min-h-[104px] w-full flex-col justify-between rounded-2xl bg-gradient-to-br p-5 text-left shadow-sm transition-transform hover:-translate-y-0.5 active:translate-y-0 cursor-pointer ${ACTION_TONES[tone]}`}
    >
      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/20">
        <Icon className="h-5 w-5" />
      </div>
      <div className="mt-3">
        <p className="text-base font-bold leading-snug">{title}</p>
        <p className="mt-0.5 text-xs text-white/85">{subtitle}</p>
      </div>
    </button>
  );
}
