import {ArrowRight, Pin, PinOff, Search} from 'lucide-react';
import {useMemo, useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {
  filterMenuForPermissions,
  MENU_GROUPS,
  MENU_REGISTRY,
  ROLE_TOURS,
  searchMenuRegistry,
} from '../config/menu-registry.js';
import {useAuth} from '../context/AuthContext.js';
import {usePreferences} from '../context/PreferencesContext.js';
import {PageHeader, SectionCard} from '../components/ui/index.js';

export function OndeFicaPage() {
  const [query, setQuery] = useState('');
  const [selectedTourId, setSelectedTourId] = useState(ROLE_TOURS[0]!.id);
  const navigate = useNavigate();
  const {isFavorite, toggleFavorite} = usePreferences();
  const {user} = useAuth();

  const allowedMenus = useMemo(
    () => filterMenuForPermissions(user?.permissions ?? [], user?.isOwner ?? false),
    [user?.permissions, user?.isOwner],
  );

  const selectedTour = ROLE_TOURS.find((t) => t.id === selectedTourId) ?? ROLE_TOURS[0]!;
  const tourMenus = useMemo(
    () =>
      selectedTour.recommendedMenuIds
        .map((id) => MENU_REGISTRY.find((m) => m.id === id))
        .filter((m): m is NonNullable<typeof m> => Boolean(m)),
    [selectedTour],
  );

  const filtered = useMemo(() => searchMenuRegistry(query, allowedMenus), [query, allowedMenus]);

  const grouped = useMemo(() => {
    return [...MENU_GROUPS]
      .sort((a, b) => a.order - b.order)
      .map((group) => ({
        group,
        items: filtered.filter((item) => item.group === group.id),
      }))
      .filter((section) => section.items.length > 0);
  }, [filtered]);

  return (
    <div className="space-y-8">
      <PageHeader
        kicker="Ajuda rápida · Registro único de menus"
        title="Onde fica cada função?"
        subtitle="Encontre qualquer tela da ZiNC Decorações & Festas pelo nome ou por palavras simples do dia a dia."
      />

      {/* Tour de primeiros passos por perfil */}
      <SectionCard
        title="Tour de primeiros passos por função na loja"
        description="Escolha o perfil de trabalho para ver as telas mais usadas no dia a dia."
      >
        <div className="flex flex-wrap gap-2">
          {ROLE_TOURS.map((tour) => (
            <button
              key={tour.id}
              type="button"
              onClick={() => setSelectedTourId(tour.id)}
              className={`min-h-[40px] rounded-xl px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                selectedTourId === tour.id
                  ? 'bg-violet-600 text-white'
                  : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800'
              }`}
            >
              {tour.title}
            </button>
          ))}
        </div>

        <p className="mt-4 text-sm text-slate-600 dark:text-slate-300">{selectedTour.summary}</p>

        <ol className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {tourMenus.map((item, idx) => {
            const Icon = item.icon;
            return (
              <li
                key={item.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-3.5 dark:border-slate-800"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-violet-100 font-mono text-xs font-bold text-violet-700 dark:bg-violet-950 dark:text-violet-300">
                    {idx + 1}
                  </span>
                  <Icon className="h-4 w-4 shrink-0 text-slate-500" />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                      {item.label}
                    </p>
                    <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                      {item.description}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => navigate(item.route)}
                  className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg bg-violet-50 px-3 py-1.5 text-xs font-semibold text-violet-700 hover:bg-violet-100 dark:bg-violet-950/60 dark:text-violet-300 cursor-pointer"
                >
                  Abrir
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </li>
            );
          })}
        </ol>
      </SectionCard>

      {/* Busca do índice completo */}
      <div className="relative max-w-xl">
        <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Digite o que procura (ex.: balões, contrato, pix, devolução, cpf)..."
          className="min-h-[46px] w-full rounded-xl border border-slate-300 bg-white pl-11 pr-4 text-sm text-slate-900 placeholder:text-slate-400 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
        />
      </div>

      {/* Lista agrupada por rotina */}
      <div className="space-y-6">
        {grouped.length === 0 ? (
          <SectionCard title="Nenhum resultado">
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Nenhuma tela corresponde à busca &ldquo;{query}&rdquo;. Tente outro termo.
            </p>
          </SectionCard>
        ) : (
          grouped.map(({group, items}) => (
            <SectionCard key={group.id} title={group.label} description={group.description}>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {items.map((item) => {
                  const Icon = item.icon;
                  const pinned = isFavorite(item.id);
                  return (
                    <div
                      key={item.id}
                      className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 p-4 dark:border-slate-800"
                    >
                      <div className="flex items-start gap-3">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300">
                          <Icon className="h-5 w-5" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                            <span className="font-semibold text-violet-700 dark:text-violet-300">
                              {group.label} &rsaquo; Aba {item.tabLabel}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{item.stageLabel}</span>
                          </div>
                          <h3 className="mt-0.5 text-sm font-semibold text-slate-900 dark:text-white">
                            {item.label}
                          </h3>
                          <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                            {item.description}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                        <button
                          type="button"
                          onClick={() => toggleFavorite(item.id)}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          {pinned ? (
                            <>
                              <PinOff className="h-3.5 w-3.5 text-rose-600" />
                              Desafixar
                            </>
                          ) : (
                            <>
                              <Pin className="h-3.5 w-3.5 text-violet-600" />
                              Fixar no Início
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => navigate(item.route)}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-violet-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-violet-700 cursor-pointer"
                        >
                          Abrir
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </SectionCard>
          ))
        )}
      </div>
    </div>
  );
}
