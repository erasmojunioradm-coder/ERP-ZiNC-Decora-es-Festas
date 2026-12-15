import {ArrowRight, Search, X} from 'lucide-react';
import {useEffect, useMemo, useRef, useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {
  filterMenuForPermissions,
  getGroupById,
  searchMenuRegistry,
} from '../../config/menu-registry.js';
import {useAuth} from '../../context/AuthContext.js';

type SearchScope =
  | 'todos'
  | 'funcoes'
  | 'clientes'
  | 'produtos'
  | 'acervo'
  | 'contratos'
  | 'encomendas'
  | 'vendas';

const SCOPE_LABELS: Array<{id: SearchScope; label: string; targetRoute: string; note: string}> = [
  {id: 'todos', label: 'Tudo', targetRoute: '/', note: ''},
  {id: 'funcoes', label: 'Funções', targetRoute: '/ajuda/onde-fica', note: ''},
  {
    id: 'clientes',
    label: 'Clientes',
    targetRoute: '/clientes',
    note: 'Cadastro completo de clientes PF/PJ, WhatsApp, Vale-Troca, anexos e histórico da ZiNC Decorações & Festas.',
  },
  {
    id: 'produtos',
    label: 'Produtos',
    targetRoute: '/catalogo/produtos',
    note: 'Catálogo de produtos de venda, códigos de barras, variações e etiquetas offline.',
  },
  {
    id: 'acervo',
    label: 'Acervo',
    targetRoute: '/catalogo/acervo',
    note: 'Acervo de peças de locação com unidades seriadas, QR Code e disponibilidade por data.',
  },
  {
    id: 'contratos',
    label: 'Contratos',
    targetRoute: '/contratos',
    note: 'Contratos, assinaturas, aditivos e PDFs offline da ZiNC Decorações & Festas.',
  },
  {
    id: 'encomendas',
    label: 'Encomendas',
    targetRoute: '/encomendas',
    note: 'Encomendas sob medida: arcos de balões, painéis sublimados, topos de bolo, Kanban de produção, insumos e recibos.',
  },
  {
    id: 'vendas',
    label: 'Vendas PDV',
    targetRoute: '/pdv',
    note: 'Caixa PDV estilo supermercado, vendas, locações no balcão, devolução por QR, relatórios X/Z e comprovantes ESC/POS e PDF.',
  },
];

export function GlobalSearchModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<SearchScope>('todos');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const navigate = useNavigate();
  const {user} = useAuth();

  const allowedMenus = useMemo(
    () => filterMenuForPermissions(user?.permissions ?? [], user?.isOwner ?? false),
    [user?.permissions, user?.isOwner],
  );

  const menuMatches = useMemo(() => {
    if (scope !== 'todos' && scope !== 'funcoes') return [];
    return searchMenuRegistry(query, allowedMenus);
  }, [query, allowedMenus, scope]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setScope('todos');
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  if (!open) return null;

  const activeScopeMeta = SCOPE_LABELS.find((s) => s.id === scope);

  const handleSelect = (route: string) => {
    navigate(route);
    onClose();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((i) => Math.min(Math.max(0, menuMatches.length - 1), i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter' && menuMatches[selectedIndex]) {
      e.preventDefault();
      handleSelect(menuMatches[selectedIndex].route);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Busca global do sistema"
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/55 p-4 pt-16 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="flex items-center gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <Search className="h-5 w-5 shrink-0 text-violet-600 dark:text-violet-400" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            placeholder="Buscar funções, clientes, produtos, acervo, contratos, encomendas ou vendas..."
            className="w-full bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-white"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar busca"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Filtros de escopo */}
        <div className="flex items-center gap-1.5 overflow-x-auto border-b border-slate-100 bg-slate-50/70 px-4 py-2 dark:border-slate-800 dark:bg-slate-950/60">
          {SCOPE_LABELS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setScope(item.id);
                setSelectedIndex(0);
              }}
              className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                scope === item.id
                  ? 'bg-violet-600 text-white'
                  : 'text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Resultados */}
        <div className="max-h-96 overflow-y-auto p-3">
          {scope === 'todos' || scope === 'funcoes' ? (
            menuMatches.length === 0 ? (
              <p className="px-3 py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                Nenhuma função encontrada para &ldquo;{query}&rdquo;.
              </p>
            ) : (
              <ul className="space-y-1">
                {menuMatches.map((entry, idx) => {
                  const Icon = entry.icon;
                  const parentGroup = getGroupById(entry.group);
                  const active = idx === selectedIndex;
                  return (
                    <li key={entry.id}>
                      <button
                        type="button"
                        onClick={() => handleSelect(entry.route)}
                        onMouseEnter={() => setSelectedIndex(idx)}
                        className={`flex w-full items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                          active
                            ? 'bg-violet-50 text-violet-950 dark:bg-violet-950/60 dark:text-violet-100'
                            : 'text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800/60'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300">
                            <Icon className="h-4 w-4" />
                          </div>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="truncate text-sm font-semibold">{entry.label}</p>
                              <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                {parentGroup.label} &rsaquo; {entry.tabLabel}
                              </span>
                            </div>
                            <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                              {entry.description}
                            </p>
                          </div>
                        </div>
                        <ArrowRight className="h-4 w-4 shrink-0 text-slate-400" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )
          ) : (
            <div className="space-y-3 px-3 py-6 text-center">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                {activeScopeMeta?.note}
              </p>
              {activeScopeMeta && (
                <button
                  type="button"
                  onClick={() => handleSelect(activeScopeMeta.targetRoute)}
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-700 cursor-pointer"
                >
                  Ir para {activeScopeMeta.label}
                </button>
              )}
            </div>
          )}
        </div>

        <footer className="flex items-center justify-between border-t border-slate-100 bg-slate-50 px-4 py-2 text-[11px] text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
          <span>Use as setas para navegar e Enter para abrir</span>
          <span className="font-mono">ESC para fechar</span>
        </footer>
      </div>
    </div>
  );
}
