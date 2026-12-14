import {useQuery} from '@tanstack/react-query';
import {
  CUSTOMER_STATUS_META,
  formatBRL,
  type CustomerStatus,
} from '@zinc/shared';
import {AlertTriangle, CheckCircle2, Phone, Search, UserPlus} from 'lucide-react';
import {useEffect, useState} from 'react';
import {StatusBadge} from '../ui/index.js';
import {apiFetch} from '../../lib/api.js';

export interface QuickCustomerResult {
  id: string;
  personType: 'PF' | 'PJ';
  name: string;
  tradeName: string | null;
  document: string | null;
  creditLimitCents: number;
  creditBalanceCents?: number;
  status: CustomerStatus;
  phones: Array<{id: string; phone: string; isWhatsapp: boolean; isPrimary: boolean}>;
  emails: Array<{id: string; email: string; isPrimary: boolean}>;
  addresses: Array<{
    id: string;
    addressType: string;
    street: string;
    number: string;
    neighborhood: string;
    city: string;
    state: string;
  }>;
}

export function CustomerQuickSearch({
  selectedCustomer,
  onSelectCustomer,
  onOpenNewCustomer,
  placeholder = 'Buscar cliente por nome, CPF/CNPJ ou telefone...',
}: {
  selectedCustomer?: QuickCustomerResult | null;
  onSelectCustomer: (customer: QuickCustomerResult) => void;
  onOpenNewCustomer?: () => void;
  placeholder?: string;
}) {
  const [term, setTerm] = useState('');
  const [debounced, setDebounced] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(term.trim()), 200);
    return () => clearTimeout(timer);
  }, [term]);

  const searchQuery = useQuery({
    queryKey: ['customer-quick-search', debounced],
    queryFn: () =>
      apiFetch<{customers: QuickCustomerResult[]}>(
        `/api/v1/customers/quick-search?q=${encodeURIComponent(debounced)}&limit=10`,
      ),
  });

  const results = searchQuery.data?.customers ?? [];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[260px] flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            placeholder={placeholder}
            className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white pr-3 pl-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
          />
        </div>
        {onOpenNewCustomer && (
          <button
            type="button"
            onClick={onOpenNewCustomer}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-violet-300 bg-violet-50 px-4 text-xs font-bold text-violet-700 hover:bg-violet-100 dark:border-violet-800 dark:bg-violet-950/50 dark:text-violet-300 cursor-pointer"
          >
            <UserPlus className="h-4 w-4" />
            Cadastro rápido
          </button>
        )}
      </div>

      {selectedCustomer && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-violet-200 bg-violet-50/70 p-3.5 dark:border-violet-800 dark:bg-violet-950/30">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-violet-600" />
              <span className="text-sm font-bold text-slate-900 dark:text-white">
                {selectedCustomer.name}
              </span>
              <StatusBadge
                label={CUSTOMER_STATUS_META[selectedCustomer.status].label}
                tone={CUSTOMER_STATUS_META[selectedCustomer.status].tone}
              />
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              {selectedCustomer.document || 'Sem documento'} · Limite de crédito:{' '}
              <strong>{formatBRL(selectedCustomer.creditLimitCents)}</strong>
              {(selectedCustomer.creditBalanceCents ?? 0) > 0 && (
                <>
                  {' '}
                  · Vale-Troca:{' '}
                  <strong className="text-emerald-700 dark:text-emerald-300">
                    {formatBRL(selectedCustomer.creditBalanceCents ?? 0)}
                  </strong>
                </>
              )}
            </p>
          </div>

          {selectedCustomer.status !== 'ACTIVE' && (
            <div className="flex items-center gap-1.5 rounded-xl bg-amber-100 px-3 py-1.5 text-xs font-bold text-amber-900 dark:bg-amber-950/60 dark:text-amber-200">
              <AlertTriangle className="h-4 w-4" />
              {CUSTOMER_STATUS_META[selectedCustomer.status].description}
            </div>
          )}
        </div>
      )}

      {results.length > 0 && (
        <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
          {results.map((cust) => {
            const primaryPhone = cust.phones.find((p) => p.isPrimary) ?? cust.phones[0];
            const isSelected = selectedCustomer?.id === cust.id;
            const meta = CUSTOMER_STATUS_META[cust.status] ?? CUSTOMER_STATUS_META.ACTIVE;
            return (
              <button
                key={cust.id}
                type="button"
                onClick={() => onSelectCustomer(cust)}
                className={`flex w-full flex-wrap items-center justify-between gap-2 px-4 py-3 text-left transition-colors hover:bg-violet-50/50 dark:hover:bg-slate-800/60 cursor-pointer ${
                  isSelected ? 'bg-violet-50/70 dark:bg-violet-950/30' : ''
                }`}
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-slate-900 dark:text-white">
                      {cust.name}
                    </span>
                    <StatusBadge label={meta.label} tone={meta.tone} />
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    <span className="font-mono">{cust.document || 'Sem CPF/CNPJ'}</span>
                    {primaryPhone ? (
                      <span className="ml-3 inline-flex items-center gap-1">
                        <Phone className="h-3 w-3" />
                        {primaryPhone.phone}
                        {primaryPhone.isWhatsapp ? ' (WhatsApp)' : ''}
                      </span>
                    ) : null}
                  </p>
                </div>
                <span className="text-xs font-bold text-violet-700 dark:text-violet-300">
                  Selecionar
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
