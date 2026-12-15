import {generateCsvText} from '@zinc/shared';
import {ArrowDownUp, Columns3, Download, Search} from 'lucide-react';
import {useMemo, useState, type ReactNode} from 'react';
import {EmptyState} from './DisplayTiles.js';
import {Skeleton} from './FeedbackOverlays.js';

export interface DataTableColumn<T> {
  key: string;
  header: string;
  align?: 'left' | 'right' | 'center';
  sortable?: boolean;
  defaultVisible?: boolean;
  accessor?: (row: T) => string | number;
  render?: (row: T) => ReactNode;
}

export interface DataTableFilterOption {
  label: string;
  value: string;
}

export interface DataTableProps<T> {
  data: T[];
  columns: DataTableColumn<T>[];
  rowKey: (row: T) => string;
  searchPlaceholder?: string;
  filterLabel?: string;
  filterOptions?: DataTableFilterOption[];
  onFilterValue?: (row: T) => string;
  exportFileName?: string;
  pageSize?: number;
  loading?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyActionLabel?: string;
  onEmptyAction?: () => void;
}

export function DataTable<T>({
  data,
  columns,
  rowKey,
  searchPlaceholder = 'Buscar na tabela...',
  filterLabel = 'Filtrar',
  filterOptions,
  onFilterValue,
  exportFileName = 'zinc-dados.csv',
  pageSize = 8,
  loading = false,
  emptyTitle = 'Nenhum registro encontrado',
  emptyDescription = 'Ainda não há itens para exibir com os filtros atuais.',
  emptyActionLabel,
  onEmptyAction,
}: DataTableProps<T>) {
  const safeData = useMemo(() => (Array.isArray(data) ? data : []), [data]);
  const safeColumns = useMemo(() => (Array.isArray(columns) ? columns : []), [columns]);
  const safePageSize = Math.max(1, Number.isFinite(pageSize) ? pageSize : 8);

  const [search, setSearch] = useState('');
  const [filterValue, setFilterValue] = useState('all');
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const [showColumnMenu, setShowColumnMenu] = useState(false);
  const [visibleKeys, setVisibleKeys] = useState<string[]>(() =>
    safeColumns.filter((c) => c.defaultVisible !== false).map((c) => c.key),
  );

  const visibleColumns = useMemo(
    () => safeColumns.filter((col) => visibleKeys.includes(col.key)),
    [safeColumns, visibleKeys],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return safeData.filter((row) => {
      if (filterOptions && onFilterValue && filterValue !== 'all') {
        if (onFilterValue(row) !== filterValue) return false;
      }
      if (!q) return true;
      return safeColumns.some((col) => {
        const raw = col.accessor
          ? col.accessor(row)
          : (row as Record<string, unknown>)?.[col.key];
        return String(raw ?? '')
          .toLowerCase()
          .includes(q);
      });
    });
  }, [safeData, search, filterOptions, onFilterValue, filterValue, safeColumns]);

  const sorted = useMemo(() => {
    if (!sortKey) return filtered;
    const col = safeColumns.find((c) => c.key === sortKey);
    if (!col) return filtered;
    const copy = [...filtered];
    copy.sort((a, b) => {
      const va = col.accessor ? col.accessor(a) : (a as Record<string, unknown>)?.[col.key];
      const vb = col.accessor ? col.accessor(b) : (b as Record<string, unknown>)?.[col.key];
      if (typeof va === 'number' && typeof vb === 'number') {
        const na = Number.isFinite(va) ? va : 0;
        const nb = Number.isFinite(vb) ? vb : 0;
        return sortDir === 'asc' ? na - nb : nb - na;
      }
      const sa = String(va ?? '');
      const sb = String(vb ?? '');
      return sortDir === 'asc' ? sa.localeCompare(sb, 'pt-BR') : sb.localeCompare(sa, 'pt-BR');
    });
    return copy;
  }, [filtered, sortKey, sortDir, safeColumns]);

  const totalPages = Math.max(1, Math.ceil(sorted.length / safePageSize));
  const safePage = Math.min(page, totalPages);
  const paginated = sorted.slice((safePage - 1) * safePageSize, safePage * safePageSize);

  const toggleSort = (key: string) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
  };

  const toggleColumn = (key: string) => {
    setVisibleKeys((prev) => {
      if (prev.includes(key)) {
        return prev.length > 1 ? prev.filter((k) => k !== key) : prev;
      }
      return [...prev, key];
    });
  };

  const handleExportCsv = () => {
    const headers = visibleColumns.map((col) => col.header);
    const rows = sorted.map((row) =>
      visibleColumns.map((col) => {
        const val = col.accessor ? col.accessor(row) : (row as Record<string, unknown>)[col.key];
        return typeof val === 'number' || typeof val === 'string' ? val : String(val ?? '');
      }),
    );
    const csv = generateCsvText(headers, rows);
    const blob = new Blob([csv], {type: 'text/csv;charset=utf-8;'});
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = exportFileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  if (loading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-11 w-full" />
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Barra de busca, filtro, colunas e CSV */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-1 flex-wrap items-center gap-3">
          <div className="relative min-w-[220px] flex-1 max-w-md">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder={searchPlaceholder}
              className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white pl-10 pr-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </div>

          {filterOptions && filterOptions.length > 0 && (
            <label className="flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-300">
              <span>{filterLabel}:</span>
              <select
                value={filterValue}
                onChange={(e) => {
                  setFilterValue(e.target.value);
                  setPage(1);
                }}
                className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                <option value="all">Todos</option>
                {filterOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        <div className="relative flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowColumnMenu((prev) => !prev)}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Columns3 className="h-4 w-4" />
            Colunas
          </button>

          {showColumnMenu && (
            <div className="absolute right-0 top-12 z-20 w-56 rounded-xl border border-slate-200 bg-white p-3 shadow-lg dark:border-slate-700 dark:bg-slate-900">
              <p className="mb-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
                Colunas visíveis
              </p>
              <div className="space-y-1.5">
                {safeColumns.map((col) => (
                  <label
                    key={col.key}
                    className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-xs text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <input
                      type="checkbox"
                      checked={visibleKeys.includes(col.key)}
                      onChange={() => toggleColumn(col.key)}
                      className="rounded border-slate-300 text-violet-600"
                    />
                    <span>{col.header}</span>
                  </label>
                ))}
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="h-4 w-4" />
            Exportar CSV
          </button>
        </div>
      </div>

      {/* Tabela ou estado vazio */}
      {paginated.length === 0 ? (
        <EmptyState
          title={emptyTitle}
          description={emptyDescription}
          actionLabel={emptyActionLabel}
          onAction={onEmptyAction}
        />
      ) : (
        <div className="max-h-[60vh] overflow-auto rounded-xl border border-slate-200 dark:border-slate-800">
          <table className="w-full border-collapse text-left text-sm">
            <thead className="sticky top-0 z-10 bg-slate-50/95 text-xs font-semibold text-slate-600 backdrop-blur dark:bg-slate-950/95 dark:text-slate-300">
              <tr>
                {visibleColumns.map((col) => {
                  const alignClass =
                    col.align === 'right'
                      ? 'text-right'
                      : col.align === 'center'
                        ? 'text-center'
                        : 'text-left';
                  return (
                    <th
                      key={col.key}
                      className={`border-b border-slate-200 px-3.5 py-2.5 whitespace-nowrap ${alignClass} dark:border-slate-800`}
                    >
                      {col.sortable !== false ? (
                        <button
                          type="button"
                          onClick={() => toggleSort(col.key)}
                          className="inline-flex items-center gap-1.5 font-semibold hover:text-violet-600 dark:hover:text-violet-400 cursor-pointer"
                        >
                          <span>{col.header}</span>
                          <ArrowDownUp className="h-3.5 w-3.5 opacity-60" />
                        </button>
                      ) : (
                        col.header
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white dark:divide-slate-800 dark:bg-slate-900">
              {paginated.map((row) => (
                <tr
                  key={rowKey(row)}
                  className="transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                >
                  {visibleColumns.map((col) => {
                    const alignClass =
                      col.align === 'right'
                        ? 'text-right tabular-nums'
                        : col.align === 'center'
                          ? 'text-center'
                          : 'text-left';
                    const content = col.render
                      ? col.render(row)
                      : String(
                          col.accessor
                            ? col.accessor(row)
                            : ((row as Record<string, unknown>)?.[col.key] ?? ''),
                        );
                    return (
                      <td
                        key={col.key}
                        className={`px-3.5 py-2.5 text-slate-700 dark:text-slate-200 ${alignClass}`}
                      >
                        {content}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Paginação */}
      <div className="flex flex-col items-center justify-between gap-3 text-xs text-slate-500 sm:flex-row dark:text-slate-400">
        <span className="tabular-nums">
          Mostrando {paginated.length} de {sorted.length} registro(s)
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="min-h-[38px] rounded-lg border border-slate-200 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
          >
            Anterior
          </button>
          <span className="px-2 font-mono tabular-nums">
            Página {safePage} de {totalPages}
          </span>
          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="min-h-[38px] rounded-lg border border-slate-200 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
          >
            Próxima
          </button>
        </div>
      </div>
    </div>
  );
}
