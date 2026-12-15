import {useQuery} from '@tanstack/react-query';
import {formatBRL, formatDateTimeBR} from '@zinc/shared';
import {BarChart3, History, X} from 'lucide-react';
import {useState} from 'react';
import {apiFetch} from '../../lib/api.js';

interface PriceHistoryRow {
  id: string;
  itemType: string;
  itemCode: string;
  itemName: string;
  previousPriceCents: number;
  newPriceCents: number;
  reason: string | null;
  actorName: string | null;
  createdAt: string;
}

interface CatalogReportsResponse {
  idleDays: number;
  summary: {
    totalProducts: number;
    lowStockProductsCount: number;
    idleProductsCount: number;
    totalRentalModels: number;
    idleRentalsCount: number;
  };
  idleProducts: Array<{
    id: string;
    sku: string;
    name: string;
    currentStockQty: number;
    salePriceCents: number;
  }>;
  topSoldProducts: Array<{
    id: string;
    sku: string;
    name: string;
    salesCount: number;
    salePriceCents: number;
  }>;
  idleRentals: Array<{
    id: string;
    code: string;
    name: string;
    dailyPriceCents: number;
    unitsCount: number;
  }>;
  topRentedModels: Array<{
    id: string;
    code: string;
    name: string;
    dailyPriceCents: number;
    totalRentalsCount: number;
    unitsCount: number;
  }>;
}

export function PriceHistoryAndTurnoverModal({
  open,
  initialTab = 'history',
  onClose,
}: {
  open: boolean;
  initialTab?: 'history' | 'reports';
  onClose: () => void;
}) {
  const [tab, setTab] = useState<'history' | 'reports'>(initialTab);
  const [idleDays, setIdleDays] = useState(30);

  const historyQuery = useQuery({
    queryKey: ['catalog-price-history'],
    queryFn: () => apiFetch<{items: PriceHistoryRow[]}>('/api/v1/catalog/price-history'),
    enabled: open && tab === 'history',
  });

  const reportsQuery = useQuery({
    queryKey: ['catalog-reports', idleDays],
    queryFn: () => apiFetch<CatalogReportsResponse>(`/api/v1/catalog/reports?idleDays=${idleDays}`),
    enabled: open && tab === 'reports',
  });

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
    >
      <div className="max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              Histórico de Preços e Giro do Catálogo
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Acompanhe alterações de valores, itens sem giro e peças mais procuradas.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setTab('history')}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold cursor-pointer ${
              tab === 'history'
                ? 'bg-violet-600 text-white'
                : 'border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300'
            }`}
          >
            <History className="h-4 w-4" />
            <span>Histórico de Preços</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('reports')}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold cursor-pointer ${
              tab === 'reports'
                ? 'bg-violet-600 text-white'
                : 'border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300'
            }`}
          >
            <BarChart3 className="h-4 w-4" />
            <span>Itens sem Giro e Mais Alugados</span>
          </button>
        </div>

        {tab === 'history' ? (
          <div className="mt-4 max-h-72 overflow-auto rounded-xl border border-slate-200 dark:border-slate-800">
            <table className="w-full min-w-[600px] text-left text-xs">
              <thead className="sticky top-0 z-10 bg-slate-50 text-slate-600 dark:bg-slate-950 dark:text-slate-300">
                <tr>
                  <th className="px-3 py-2.5 font-semibold">Data</th>
                  <th className="px-3 py-2.5 font-semibold">Item</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Anterior</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Novo</th>
                  <th className="px-3 py-2.5 font-semibold">Motivo / Usuário</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {(historyQuery.data?.items ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                      Nenhuma movimentação de preço registrada ainda.
                    </td>
                  </tr>
                ) : (
                  (historyQuery.data?.items ?? []).map((row) => (
                    <tr key={row.id}>
                      <td className="px-3 py-2 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                        {formatDateTimeBR(row.createdAt)}
                      </td>
                      <td className="px-3 py-2">
                        <p className="font-semibold text-slate-900 dark:text-white">{row.itemName}</p>
                        <p className="font-mono text-[11px] text-slate-500">
                          {row.itemCode} · {row.itemType}
                        </p>
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-500">
                        {formatBRL(row.previousPriceCents)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums text-violet-700 dark:text-violet-300">
                        {formatBRL(row.newPriceCents)}
                      </td>
                      <td className="px-3 py-2 text-slate-600 dark:text-slate-300">
                        <p>{row.reason || 'Atualização cadastral'}</p>
                        {row.actorName && (
                          <p className="text-[11px] text-slate-400">Por {row.actorName}</p>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="mt-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Considerando itens sem venda ou locação nos últimos:
              </p>
              <select
                value={idleDays}
                onChange={(e) => setIdleDays(Number(e.target.value))}
                className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                <option value={15}>15 dias</option>
                <option value={30}>30 dias</option>
                <option value={60}>60 dias</option>
                <option value={90}>90 dias</option>
              </select>
            </div>

            {reportsQuery.data && (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Produtos sem giro ({(reportsQuery.data.idleProducts ?? []).length})
                  </h3>
                  <div className="mt-2 max-h-48 space-y-1.5 overflow-y-auto text-xs">
                    {(reportsQuery.data.idleProducts ?? []).length === 0 ? (
                      <p className="text-slate-500">Nenhum produto parado neste período.</p>
                    ) : (
                      (reportsQuery.data.idleProducts ?? []).map((p) => (
                        <div
                          key={p.id}
                          className="flex items-center justify-between rounded-lg bg-slate-50 px-2.5 py-1.5 dark:bg-slate-950"
                        >
                          <span className="truncate font-medium">
                            {p.sku} · {p.name}
                          </span>
                          <span className="font-mono text-slate-500">Est.: {p.currentStockQty}</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Acervo de locação sem giro ({(reportsQuery.data.idleRentals ?? []).length})
                  </h3>
                  <div className="mt-2 max-h-48 space-y-1.5 overflow-y-auto text-xs">
                    {(reportsQuery.data.idleRentals ?? []).length === 0 ? (
                      <p className="text-slate-500">Todas as peças tiveram saída recente.</p>
                    ) : (
                      (reportsQuery.data.idleRentals ?? []).map((r) => (
                        <div
                          key={r.id}
                          className="flex items-center justify-between rounded-lg bg-slate-50 px-2.5 py-1.5 dark:bg-slate-950"
                        >
                          <span className="truncate font-medium">
                            {r.code} · {r.name}
                          </span>
                          <span className="font-mono text-slate-500">
                            {formatBRL(r.dailyPriceCents)}/dia
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
