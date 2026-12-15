import {useQuery} from '@tanstack/react-query';
import {formatBRL} from '@zinc/shared';
import {CheckCircle2, Eye, Layers, Package, Search, Sparkles, X} from 'lucide-react';
import {useState} from 'react';
import type {VisualCatalogCard} from '../../components/catalog/catalog-types.js';
import {EmptyState, PageHeader, SectionCard, StatusBadge} from '../../components/ui/index.js';
import {apiFetch} from '../../lib/api.js';

export function VisualCatalogPage() {
  const [group, setGroup] = useState<'ALL' | 'KIT' | 'RENTAL_MODEL' | 'PRODUCT'>('ALL');
  const [search, setSearch] = useState('');
  const [themeFilter, setThemeFilter] = useState('');
  const [colorFilter, setColorFilter] = useState('');
  const [characterFilter, setCharacterFilter] = useState('');
  const [selectedCard, setSelectedCard] = useState<VisualCatalogCard | null>(null);
  const [activePhotoIndex, setActivePhotoIndex] = useState(0);

  const visualQuery = useQuery({
    queryKey: ['catalog-visual', group, search, themeFilter, colorFilter, characterFilter],
    queryFn: () => {
      const qs = new URLSearchParams();
      qs.set('group', group);
      if (search.trim()) qs.set('search', search.trim());
      if (themeFilter.trim()) qs.set('theme', themeFilter.trim());
      if (colorFilter.trim()) qs.set('color', colorFilter.trim());
      if (characterFilter.trim()) qs.set('character', characterFilter.trim());
      return apiFetch<{items: VisualCatalogCard[]; total: number}>(
        `/api/v1/catalog/visual?${qs.toString()}`,
      );
    },
  });

  const items = visualQuery.data?.items ?? [];

  const getTypeIcon = (itemType: VisualCatalogCard['itemType']) => {
    if (itemType === 'KIT') return Layers;
    if (itemType === 'RENTAL_MODEL') return Sparkles;
    return Package;
  };

  return (
    <div className="min-w-0 space-y-4">
      <PageHeader
        title="Catálogo Visual para Atendimento"
        subtitle="Modo rápido de consulta para mostrar opções ao cliente no balcão ou tablet, sem bloquear estoque."
      />

      <SectionCard title="Filtros do Catálogo">
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                {id: 'ALL', label: 'Tudo'},
                {id: 'KIT', label: 'Kits Pegue e Monte'},
                {id: 'RENTAL_MODEL', label: 'Acervo de Locação'},
                {id: 'PRODUCT', label: 'Produtos de Venda'},
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setGroup(opt.id)}
                className={`min-h-[38px] rounded-xl px-4 text-xs font-semibold transition-colors cursor-pointer ${
                  group === opt.id
                    ? 'bg-violet-600 text-white'
                    : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar nome ou código..."
                className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white pl-10 pr-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>
            <input
              type="text"
              value={themeFilter}
              onChange={(e) => setThemeFilter(e.target.value)}
              placeholder="Filtrar por tema (ex.: Safari)..."
              className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
            <input
              type="text"
              value={colorFilter}
              onChange={(e) => setColorFilter(e.target.value)}
              placeholder="Filtrar por cor (ex.: Lilás)..."
              className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
            <input
              type="text"
              value={characterFilter}
              onChange={(e) => setCharacterFilter(e.target.value)}
              placeholder="Personagem ou estampa..."
              className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </div>
        </div>
      </SectionCard>

      {items.length === 0 ? (
        <EmptyState
          title="Nenhum item encontrado no catálogo visual"
          description="Cadastre produtos, peças de locação ou kits Pegue e Monte para exibi-los aqui durante o atendimento."
        />
      ) : (
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {items.map((card) => {
            const Icon = getTypeIcon(card.itemType);
            const cover = (card.photos ?? [])[0]?.dataUrl;
            return (
              <div
                key={`${card.itemType}-${card.id}`}
                className="group flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white transition-shadow hover:shadow-md dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="relative aspect-[4/3] bg-slate-100 dark:bg-slate-950">
                  {cover ? (
                    <img
                      src={cover}
                      alt={card.name}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 text-slate-400">
                      <Icon className="h-8 w-8" />
                      <span className="text-[11px] font-medium">{card.categoryName}</span>
                    </div>
                  )}
                  <span className="absolute left-3 top-3 rounded-lg bg-slate-900/80 px-2 py-1 font-mono text-[10px] font-semibold text-white">
                    {card.code}
                  </span>
                </div>

                <div className="flex flex-1 flex-col justify-between p-4">
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white line-clamp-2">
                        {card.name}
                      </h3>
                    </div>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      {[card.categoryName, card.theme, card.color].filter(Boolean).join(' · ')}
                    </p>
                  </div>

                  <div className="mt-4 space-y-2.5 border-t border-slate-100 pt-3 dark:border-slate-800">
                    <div className="flex items-baseline justify-between">
                      <span className="text-xs font-medium text-slate-500">{card.priceLabel}</span>
                      <span className="font-mono text-base font-bold tabular-nums text-violet-700 dark:text-violet-300">
                        {formatBRL(card.priceCents)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <StatusBadge
                        label={card.availabilitySummary}
                        tone={card.isAvailableNow ? 'success' : 'warning'}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedCard(card);
                          setActivePhotoIndex(0);
                        }}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-violet-700 hover:underline dark:text-violet-300 cursor-pointer"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        <span>Detalhes</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {selectedCard && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs"
        >
          <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
              <div>
                <p className="font-mono text-xs font-semibold text-violet-600 dark:text-violet-400">
                  {selectedCard.code} · {selectedCard.categoryName}
                </p>
                <h2 className="mt-0.5 text-xl font-bold text-slate-900 dark:text-white">
                  {selectedCard.name}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setSelectedCard(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-5 grid grid-cols-1 gap-6 md:grid-cols-12">
              <div className="space-y-3 md:col-span-6">
                <div className="aspect-square overflow-hidden rounded-2xl border border-slate-200 bg-slate-100 dark:border-slate-800 dark:bg-slate-950">
                  {(selectedCard.photos ?? [])[activePhotoIndex]?.dataUrl ? (
                    <img
                      src={(selectedCard.photos ?? [])[activePhotoIndex]!.dataUrl}
                      alt={selectedCard.name}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full items-center justify-center text-slate-400">
                      Sem foto cadastrada
                    </div>
                  )}
                </div>
                {(selectedCard.photos ?? []).length > 1 && (
                  <div className="grid grid-cols-4 gap-2">
                    {(selectedCard.photos ?? []).map((ph, idx) => (
                      <button
                        key={ph.id}
                        type="button"
                        onClick={() => setActivePhotoIndex(idx)}
                        className={`aspect-square overflow-hidden rounded-xl border-2 cursor-pointer ${
                          activePhotoIndex === idx ? 'border-violet-600' : 'border-transparent'
                        }`}
                      >
                        <img src={ph.dataUrl} alt="" className="h-full w-full object-cover" />
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex flex-col justify-between space-y-4 md:col-span-6">
                <div className="space-y-3">
                  <div className="rounded-2xl border border-violet-200 bg-violet-50/70 p-4 dark:border-violet-900/50 dark:bg-violet-950/30">
                    <p className="text-xs font-semibold text-violet-700 dark:text-violet-300">
                      {selectedCard.priceLabel}
                    </p>
                    <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                      {formatBRL(selectedCard.priceCents)}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 text-xs font-semibold">
                    <CheckCircle2
                      className={`h-4 w-4 ${
                        selectedCard.isAvailableNow ? 'text-emerald-600' : 'text-amber-500'
                      }`}
                    />
                    <span>{selectedCard.availabilitySummary}</span>
                  </div>

                  {selectedCard.description && (
                    <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                      {selectedCard.description}
                    </p>
                  )}

                  {(selectedCard.specs ?? []).length > 0 && (
                    <div className="space-y-1.5 rounded-xl border border-slate-200 p-3 text-xs dark:border-slate-800">
                      <p className="font-bold text-slate-700 dark:text-slate-200">
                        Especificações / Itens:
                      </p>
                      <ul className="list-disc space-y-1 pl-4 text-slate-600 dark:text-slate-300">
                        {(selectedCard.specs ?? []).map((spec, idx) => (
                          <li key={idx}>{spec}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setSelectedCard(null)}
                  className="min-h-[42px] w-full rounded-xl bg-violet-600 text-xs font-semibold text-white hover:bg-violet-700 cursor-pointer"
                >
                  Fechar visualização
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
