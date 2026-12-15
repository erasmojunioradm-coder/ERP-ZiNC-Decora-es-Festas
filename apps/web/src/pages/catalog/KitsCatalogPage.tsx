import {useQuery, useQueryClient} from '@tanstack/react-query';
import {formatBRL, KIT_MODE_META, type KitComponentType, type KitMode} from '@zinc/shared';
import {
  AlertTriangle,
  CalendarCheck,
  CheckCircle2,
  Copy,
  Edit3,
  Layers,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {useState, type FormEvent} from 'react';
import {CatalogPhotoManager} from '../../components/catalog/CatalogPhotoManager.js';
import type {
  CatalogPhotoItem,
  DecorationServiceItem,
  KitComponentRow,
  KitItem,
  ProductItem,
  RentalModelItem,
} from '../../components/catalog/catalog-types.js';
import {
  ConfirmDialog,
  DataTable,
  FormField,
  MoneyInput,
  PageHeader,
  SectionCard,
  StatCard,
  StatusBadge,
  useToast,
  type DataTableColumn,
} from '../../components/ui/index.js';
import {useAuth} from '../../context/AuthContext.js';
import {apiFetch, ApiClientError} from '../../lib/api.js';

interface KitFormState {
  id: string;
  code: string;
  name: string;
  description: string;
  theme: string;
  color: string;
  characterOrPrint: string;
  kitMode: KitMode;
  promoPriceCents: number;
  depositCents: number;
  notes: string;
  items: KitComponentRow[];
  photos: CatalogPhotoItem[];
}

interface AvailabilityResult {
  kitId: string;
  kitName: string;
  checkedDate: string;
  allAvailable: boolean;
  components: Array<{
    componentType: string;
    code: string;
    name: string;
    requiredQty: number;
    availableQty: number;
    available: boolean;
    reason: string;
  }>;
}

const inputCls =
  'min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white';

function createEmptyKitForm(): KitFormState {
  return {
    id: '',
    code: '',
    name: '',
    description: '',
    theme: '',
    color: '',
    characterOrPrint: '',
    kitMode: 'PEGUE_E_MONTE',
    promoPriceCents: 0,
    depositCents: 0,
    notes: '',
    items: [],
    photos: [],
  };
}

export function KitsCatalogPage() {
  const {user} = useAuth();
  const {showToast} = useToast();
  const queryClient = useQueryClient();

  const canEdit = Boolean(user?.isOwner || user?.permissions.includes('catalog:edit'));

  const [search, setSearch] = useState('');
  const [modeFilter, setModeFilter] = useState('ALL');
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<KitFormState>(createEmptyKitForm);
  const [saving, setSaving] = useState(false);

  const [availabilityKit, setAvailabilityKit] = useState<KitItem | null>(null);
  const [checkDate, setCheckDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [deleteTarget, setDeleteTarget] = useState<KitItem | null>(null);

  const kitsQuery = useQuery({
    queryKey: ['catalog-kits', search, modeFilter],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      if (modeFilter !== 'ALL') qs.set('kitMode', modeFilter);
      return apiFetch<{items: KitItem[]; total: number}>(`/api/v1/catalog/kits?${qs.toString()}`);
    },
  });

  const rentalsQuery = useQuery({
    queryKey: ['catalog-rentals-lookup'],
    queryFn: () => apiFetch<{items: RentalModelItem[]}>('/api/v1/catalog/rentals'),
    enabled: formOpen,
  });

  const productsQuery = useQuery({
    queryKey: ['catalog-products-lookup'],
    queryFn: () => apiFetch<{items: ProductItem[]}>('/api/v1/catalog/products'),
    enabled: formOpen,
  });

  const servicesQuery = useQuery({
    queryKey: ['catalog-services-lookup'],
    queryFn: () => apiFetch<{items: DecorationServiceItem[]}>('/api/v1/catalog/services'),
    enabled: formOpen,
  });

  const availabilityQuery = useQuery({
    queryKey: ['kit-availability', availabilityKit?.id, checkDate],
    queryFn: () =>
      apiFetch<AvailabilityResult>(
        `/api/v1/catalog/kits/${availabilityKit!.id}/availability?date=${checkDate}`,
      ),
    enabled: Boolean(availabilityKit),
  });

  const kits = kitsQuery.data?.items ?? [];
  const rentalModels = rentalsQuery.data?.items ?? [];
  const products = productsQuery.data?.items ?? [];
  const services = servicesQuery.data?.items ?? [];

  const computedRegularTotal = form.items.reduce(
    (acc, item) => acc + item.unitPriceCents * item.quantity,
    0,
  );

  const invalidate = async () => {
    await queryClient.invalidateQueries({queryKey: ['catalog-kits']});
    await queryClient.invalidateQueries({queryKey: ['catalog-visual']});
  };

  const addComponent = (type: KitComponentType) => {
    setForm((prev) => ({
      ...prev,
      items: [
        ...prev.items,
        {
          componentType: type,
          rentalModelId: null,
          productId: null,
          productVariantId: null,
          serviceId: null,
          quantity: 1,
          unitPriceCents: 0,
        },
      ],
    }));
  };

  const handleDuplicate = async (kit: KitItem) => {
    try {
      await apiFetch(`/api/v1/catalog/kits/${kit.id}/duplicate`, {method: 'POST'});
      showToast({title: `Kit "${kit.name}" duplicado`, tone: 'success'});
      await invalidate();
    } catch (err) {
      showToast({
        title: 'Erro ao duplicar kit',
        description: err instanceof ApiClientError ? err.message : 'Tente novamente.',
        tone: 'error',
      });
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await apiFetch(`/api/v1/catalog/kits/${deleteTarget.id}`, {method: 'DELETE'});
      showToast({title: 'Kit inativado', tone: 'info'});
      setDeleteTarget(null);
      await invalidate();
    } catch (err) {
      showToast({
        title: 'Erro ao inativar kit',
        description: err instanceof ApiClientError ? err.message : 'Tente novamente.',
        tone: 'error',
      });
    }
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (form.items.length === 0) {
      showToast({title: 'Adicione ao menos 1 peça, produto ou serviço ao kit.', tone: 'warning'});
      return;
    }
    setSaving(true);
    try {
      const payload = {
        code: form.code.trim() || null,
        name: form.name.trim(),
        description: form.description.trim() || null,
        theme: form.theme.trim() || null,
        color: form.color.trim() || null,
        characterOrPrint: form.characterOrPrint.trim() || null,
        kitMode: form.kitMode,
        promoPriceCents: form.promoPriceCents > 0 ? form.promoPriceCents : computedRegularTotal,
        depositCents: form.depositCents,
        notes: form.notes.trim() || null,
        items: form.items.map((it) => ({
          componentType: it.componentType,
          rentalModelId: it.rentalModelId,
          productId: it.productId,
          productVariantId: it.productVariantId,
          serviceId: it.serviceId,
          quantity: it.quantity,
          unitPriceCents: it.unitPriceCents,
        })),
        photos: form.photos.map((ph) => ({caption: ph.caption ?? null, dataUrl: ph.dataUrl})),
      };

      if (form.id) {
        await apiFetch(`/api/v1/catalog/kits/${form.id}`, {
          method: 'PUT',
          body: payload,
        });
        showToast({title: 'Kit atualizado', tone: 'success'});
      } else {
        await apiFetch('/api/v1/catalog/kits', {
          method: 'POST',
          body: payload,
        });
        showToast({title: 'Kit cadastrado', tone: 'success'});
      }
      setFormOpen(false);
      await invalidate();
    } catch (err) {
      showToast({
        title: 'Erro ao salvar kit',
        description: err instanceof ApiClientError ? err.message : 'Verifique os componentes.',
        tone: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  const columns: DataTableColumn<KitItem>[] = [
    {
      key: 'kit',
      header: 'Kit / Tema',
      render: (row) => {
        const photos = row.photos ?? [];
        const items = row.items ?? [];
        const cover = photos[0]?.dataUrl;
        return (
          <div className="flex items-center gap-3 min-w-0">
            {cover ? (
              <img
                src={cover}
                alt={row.name}
                className="h-11 w-11 shrink-0 rounded-xl border border-slate-200 object-cover dark:border-slate-800"
              />
            ) : (
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-400 dark:border-slate-800 dark:bg-slate-900">
                <Layers className="h-5 w-5" />
              </div>
            )}
            <div className="min-w-0">
              <p className="truncate font-semibold text-slate-900 dark:text-white">{row.name}</p>
              <p className="font-mono text-[11px] text-slate-500">
                {row.code} · {items.length} componente(s)
                {row.theme ? ` · ${row.theme}` : ''}
              </p>
            </div>
          </div>
        );
      },
    },
    {
      key: 'mode',
      header: 'Modalidade',
      render: (row) => (
        <StatusBadge tone="info" label={KIT_MODE_META[row.kitMode]?.label ?? row.kitMode} />
      ),
    },
    {
      key: 'price',
      header: 'Avulso vs Combo',
      align: 'right',
      render: (row) => (
        <div className="text-right font-mono tabular-nums">
          <p className="text-sm font-bold text-violet-700 dark:text-violet-300">
            {formatBRL(row.promoPriceCents)}
          </p>
          <p className="text-[11px] text-slate-500">
            Avulso {formatBRL(row.regularTotalCents)}
          </p>
        </div>
      ),
    },
    {
      key: 'avail',
      header: 'Disponibilidade',
      align: 'center',
      render: (row) => (
        <button
          type="button"
          onClick={() => setAvailabilityKit(row)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold hover:border-violet-400 hover:bg-violet-50 dark:border-slate-700 cursor-pointer"
        >
          <CalendarCheck
            className={`h-3.5 w-3.5 ${row.canAssembleNow ? 'text-emerald-600' : 'text-amber-500'}`}
          />
          <span>{row.canAssembleNow ? 'Checar data' : 'Ver pendências'}</span>
        </button>
      ),
    },
    {
      key: 'actions',
      header: 'Ações',
      align: 'right',
      render: (row) =>
        canEdit ? (
          <div className="flex items-center justify-end gap-1">
            <button
              type="button"
              title="Duplicar kit"
              onClick={() => void handleDuplicate(row)}
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-violet-700 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Copy className="h-4 w-4" />
            </button>
            <button
              type="button"
              title="Editar kit"
              onClick={() => {
                setForm({
                  id: row.id,
                  code: row.code,
                  name: row.name,
                  description: row.description ?? '',
                  theme: row.theme ?? '',
                  color: row.color ?? '',
                  characterOrPrint: row.characterOrPrint ?? '',
                  kitMode: row.kitMode,
                  promoPriceCents: row.promoPriceCents,
                  depositCents: row.depositCents,
                  notes: row.notes ?? '',
                  items: (row.items ?? []).map((it) => ({...it})),
                  photos: (row.photos ?? []).map((ph) => ({...ph})),
                });
                setFormOpen(true);
              }}
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-violet-700 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Edit3 className="h-4 w-4" />
            </button>
            <button
              type="button"
              title="Inativar kit"
              onClick={() => setDeleteTarget(row)}
              className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-50 dark:text-rose-400 cursor-pointer"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        ) : null,
    },
  ];

  return (
    <div className="min-w-0 space-y-4">
      <PageHeader
        title="Kits Pegue e Monte e Pacotes"
        subtitle="Monte combos por tema agrupando peças de locação, artigos de venda e serviços, com verificação de disponibilidade por data."
        actions={
          canEdit ? (
            <button
              type="button"
              onClick={() => {
                setForm(createEmptyKitForm());
                setFormOpen(true);
              }}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-violet-600 px-4 text-xs font-semibold text-white hover:bg-violet-700 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>Novo Kit</span>
            </button>
          ) : null
        }
      />

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
        <StatCard label="Kits Cadastrados" value={String(kits.length)} hint="Combos prontos" />
        <StatCard
          label="Pegue e Monte"
          value={String(kits.filter((k) => k.kitMode === 'PEGUE_E_MONTE').length)}
          hint="Retirada no balcão"
        />
        <StatCard
          label="Montáveis Hoje"
          value={String(kits.filter((k) => k.canAssembleNow).length)}
          hint="Com todas as peças disponíveis"
        />
      </div>

      <SectionCard title="Catálogo de Kits">
        <div className="mb-3 flex flex-wrap items-center gap-2.5">
          <div className="relative min-w-[240px] flex-1 max-w-md">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar kit por nome, tema, cor ou personagem..."
              className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white pl-10 pr-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </div>
          <select
            value={modeFilter}
            onChange={(e) => setModeFilter(e.target.value)}
            className="min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold dark:border-slate-700 dark:bg-slate-950 dark:text-white"
          >
            <option value="ALL">Todas as modalidades</option>
            <option value="PEGUE_E_MONTE">Pegue e Monte</option>
            <option value="COMPLETO">Kit Completo com Equipe</option>
          </select>
        </div>

        <DataTable
          columns={columns}
          data={kits}
          rowKey={(r) => r.id}
          loading={kitsQuery.isLoading}
          emptyTitle="Nenhum kit cadastrado"
          emptyDescription="Crie um Kit Pegue e Monte ou Kit Completo combinando peças do acervo, balões e serviços."
        />
      </SectionCard>

      {/* Modal Cadastro/Edição do Kit */}
      {formOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
        >
          <div className="max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                {form.id ? `Editar Kit (${form.code})` : 'Novo Kit / Combo'}
              </h2>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSave(e)} className="mt-5 space-y-5">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-12">
                <FormField label="Nome do kit" required className="sm:col-span-6">
                  <input
                    type="text"
                    required
                    value={form.name}
                    onChange={(e) => setForm((p) => ({...p, name: e.target.value}))}
                    placeholder="Ex.: Kit Pegue e Monte Jardim Encantado Luxo"
                    className={inputCls}
                  />
                </FormField>
                <FormField label="Modalidade" className="sm:col-span-3">
                  <select
                    value={form.kitMode}
                    onChange={(e) => setForm((p) => ({...p, kitMode: e.target.value as KitMode}))}
                    className={inputCls}
                  >
                    <option value="PEGUE_E_MONTE">Pegue e Monte</option>
                    <option value="COMPLETO">Kit Completo</option>
                  </select>
                </FormField>
                <FormField label="Código (opcional)" className="sm:col-span-3">
                  <input
                    type="text"
                    value={form.code}
                    onChange={(e) => setForm((p) => ({...p, code: e.target.value.toUpperCase()}))}
                    placeholder="KIT-0001"
                    className={`${inputCls} font-mono uppercase`}
                  />
                </FormField>

                <FormField label="Tema" className="sm:col-span-4">
                  <input
                    type="text"
                    value={form.theme}
                    onChange={(e) => setForm((p) => ({...p, theme: e.target.value}))}
                    placeholder="Ex.: Jardim Encantado"
                    className={inputCls}
                  />
                </FormField>
                <FormField label="Cor predominante" className="sm:col-span-4">
                  <input
                    type="text"
                    value={form.color}
                    onChange={(e) => setForm((p) => ({...p, color: e.target.value}))}
                    placeholder="Ex.: Lilás e Dourado"
                    className={inputCls}
                  />
                </FormField>
                <FormField label="Personagem / Estampa" className="sm:col-span-4">
                  <input
                    type="text"
                    value={form.characterOrPrint}
                    onChange={(e) => setForm((p) => ({...p, characterOrPrint: e.target.value}))}
                    placeholder="Ex.: Borboletas"
                    className={inputCls}
                  />
                </FormField>
              </div>

              {/* Composição do Kit */}
              <div className="rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                    Itens do Kit ({form.items.length})
                  </h3>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => addComponent('RENTAL_MODEL')}
                      className="rounded-lg border border-violet-300 bg-violet-50 px-2.5 py-1 text-xs font-semibold text-violet-700 cursor-pointer"
                    >
                      + Peça de Locação
                    </button>
                    <button
                      type="button"
                      onClick={() => addComponent('PRODUCT')}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 cursor-pointer"
                    >
                      + Produto de Venda
                    </button>
                    <button
                      type="button"
                      onClick={() => addComponent('SERVICE')}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 cursor-pointer"
                    >
                      + Serviço
                    </button>
                  </div>
                </div>

                {form.items.length === 0 ? (
                  <p className="mt-3 text-xs text-slate-500">
                    Adicione as peças do acervo, produtos ou serviços que compõem este pacote.
                  </p>
                ) : (
                  <div className="mt-3 space-y-2.5">
                    {form.items.map((item, idx) => (
                      <div
                        key={idx}
                        className="grid grid-cols-12 items-center gap-2 rounded-xl border border-slate-200 p-2.5 dark:border-slate-800"
                      >
                        <span className="col-span-2 text-[11px] font-bold uppercase text-slate-500">
                          {item.componentType === 'RENTAL_MODEL'
                            ? 'Locação'
                            : item.componentType === 'PRODUCT'
                              ? 'Produto'
                              : 'Serviço'}
                        </span>

                        {item.componentType === 'RENTAL_MODEL' && (
                          <select
                            required
                            value={item.rentalModelId ?? ''}
                            onChange={(e) => {
                              const found = rentalModels.find((m) => m.id === e.target.value);
                              const next = [...form.items];
                              next[idx] = {
                                ...item,
                                rentalModelId: e.target.value || null,
                                unitPriceCents: found ? found.dailyPriceCents : item.unitPriceCents,
                              };
                              setForm((p) => ({...p, items: next}));
                            }}
                            className="col-span-5 rounded-lg border border-slate-300 px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                          >
                            <option value="">Selecione a peça...</option>
                            {rentalModels.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.code} — {m.name} ({formatBRL(m.dailyPriceCents)})
                              </option>
                            ))}
                          </select>
                        )}

                        {item.componentType === 'PRODUCT' && (
                          <select
                            required
                            value={item.productId ?? ''}
                            onChange={(e) => {
                              const found = products.find((m) => m.id === e.target.value);
                              const next = [...form.items];
                              next[idx] = {
                                ...item,
                                productId: e.target.value || null,
                                unitPriceCents: found
                                  ? found.effectivePriceCents
                                  : item.unitPriceCents,
                              };
                              setForm((p) => ({...p, items: next}));
                            }}
                            className="col-span-5 rounded-lg border border-slate-300 px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                          >
                            <option value="">Selecione o produto...</option>
                            {products.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.sku} — {m.name} ({formatBRL(m.effectivePriceCents)})
                              </option>
                            ))}
                          </select>
                        )}

                        {item.componentType === 'SERVICE' && (
                          <select
                            required
                            value={item.serviceId ?? ''}
                            onChange={(e) => {
                              const found = services.find((m) => m.id === e.target.value);
                              const next = [...form.items];
                              next[idx] = {
                                ...item,
                                serviceId: e.target.value || null,
                                unitPriceCents: found ? found.basePriceCents : item.unitPriceCents,
                              };
                              setForm((p) => ({...p, items: next}));
                            }}
                            className="col-span-5 rounded-lg border border-slate-300 px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                          >
                            <option value="">Selecione o serviço...</option>
                            {services.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.code} — {m.name} ({formatBRL(m.basePriceCents)})
                              </option>
                            ))}
                          </select>
                        )}

                        <input
                          type="number"
                          min={1}
                          value={item.quantity}
                          onChange={(e) => {
                            const next = [...form.items];
                            next[idx] = {...item, quantity: Math.max(1, Number(e.target.value) || 1)};
                            setForm((p) => ({...p, items: next}));
                          }}
                          className="col-span-2 rounded-lg border border-slate-300 px-2 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                        />

                        <span className="col-span-2 text-right font-mono text-xs font-semibold tabular-nums">
                          {formatBRL(item.unitPriceCents * item.quantity)}
                        </span>

                        <button
                          type="button"
                          onClick={() =>
                            setForm((p) => ({
                              ...p,
                              items: p.items.filter((_, i) => i !== idx),
                            }))
                          }
                          className="col-span-1 flex justify-center text-rose-600 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Preços do Combo */}
              <div className="grid grid-cols-1 gap-4 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 sm:grid-cols-3 dark:border-slate-800 dark:bg-slate-950/50">
                <div>
                  <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Soma Avulsa dos Itens
                  </p>
                  <p className="mt-2 font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-white">
                    {formatBRL(computedRegularTotal)}
                  </p>
                </div>
                <FormField label="Preço Promocional do Kit" required>
                  <MoneyInput
                    valueCents={form.promoPriceCents}
                    onChangeCents={(v) => setForm((p) => ({...p, promoPriceCents: v}))}
                  />
                </FormField>
                <FormField label="Caução sugerida">
                  <MoneyInput
                    valueCents={form.depositCents}
                    onChangeCents={(v) => setForm((p) => ({...p, depositCents: v}))}
                  />
                </FormField>
              </div>

              <CatalogPhotoManager
                photos={form.photos}
                onChange={(photos) => setForm((p) => ({...p, photos}))}
              />

              <div className="flex justify-end gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="min-h-[42px] rounded-xl border border-slate-200 px-4 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[42px] rounded-xl bg-violet-600 px-6 text-xs font-semibold text-white hover:bg-violet-700 disabled:opacity-60 cursor-pointer"
                >
                  {saving ? 'Salvando...' : 'Salvar Kit'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal de Verificação de Disponibilidade do Kit por Data */}
      {availabilityKit && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
        >
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  Disponibilidade do Kit — {availabilityKit.name}
                </h2>
                <p className="text-xs text-slate-500">
                  Verifique se todas as peças físicas e produtos deste kit estão disponíveis.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAvailabilityKit(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 flex items-center justify-between gap-3">
              <FormField label="Data do evento" className="w-52">
                <input
                  type="date"
                  value={checkDate}
                  onChange={(e) => setCheckDate(e.target.value)}
                  className={inputCls}
                />
              </FormField>

              {availabilityQuery.data && (
                <div
                  className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-bold ${
                    availabilityQuery.data.allAvailable
                      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                      : 'bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
                  }`}
                >
                  {availabilityQuery.data.allAvailable ? (
                    <>
                      <CheckCircle2 className="h-4 w-4" />
                      <span>Todas as peças livres para esta data</span>
                    </>
                  ) : (
                    <>
                      <AlertTriangle className="h-4 w-4" />
                      <span>Há item(ns) indisponível(is)</span>
                    </>
                  )}
                </div>
              )}
            </div>

            <div className="mt-4 divide-y divide-slate-200 rounded-xl border border-slate-200 text-xs dark:divide-slate-800 dark:border-slate-800">
              {(availabilityQuery.data?.components ?? []).map((comp, idx) => (
                <div key={idx} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-white">
                      {comp.requiredQty}x {comp.name}
                    </p>
                    <p className="text-[11px] text-slate-500">{comp.reason}</p>
                  </div>
                  <StatusBadge
                    tone={comp.available ? 'success' : 'danger'}
                    label={comp.available ? 'Disponível' : 'Indisponível'}
                  />
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Inativar kit"
        description={`Deseja inativar o kit "${deleteTarget?.name ?? ''}"?`}
        confirmLabel="Inativar"
        danger
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
