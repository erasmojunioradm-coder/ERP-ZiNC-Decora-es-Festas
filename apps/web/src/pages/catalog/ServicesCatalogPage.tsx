import {useQuery, useQueryClient} from '@tanstack/react-query';
import {
  calculateServiceEstimateCents,
  formatBRL,
  SERVICE_PRICING_MODE_META,
  SERVICE_TYPE_META,
  type DistanceRule,
  type ServicePricingMode,
  type ServiceType,
} from '@zinc/shared';
import {
  ClipboardList,
  Clock,
  Copy,
  Edit3,
  FolderTree,
  Percent,
  Plus,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {useMemo, useState, type FormEvent} from 'react';
import {BulkPriceAdjustModal} from '../../components/catalog/BulkPriceAdjustModal.js';
import {CatalogCategoriesModal} from '../../components/catalog/CatalogCategoriesModal.js';
import type {CatalogCategoryItem, DecorationServiceItem} from '../../components/catalog/catalog-types.js';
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

interface ServiceFormState {
  id: string;
  code: string;
  name: string;
  description: string;
  categoryId: string;
  serviceType: ServiceType;
  pricingMode: ServicePricingMode;
  basePriceCents: number;
  unitPriceCents: number;
  estimatedMinutes: number;
  requiredStaffCount: number;
  distanceRules: DistanceRule[];
  notes: string;
}

const inputCls =
  'min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white';

function createEmptyServiceForm(): ServiceFormState {
  return {
    id: '',
    code: '',
    name: '',
    description: '',
    categoryId: '',
    serviceType: 'MONTAGEM',
    pricingMode: 'FIXED',
    basePriceCents: 0,
    unitPriceCents: 0,
    estimatedMinutes: 60,
    requiredStaffCount: 1,
    distanceRules: [],
    notes: '',
  };
}

export function ServicesCatalogPage() {
  const {user} = useAuth();
  const {showToast} = useToast();
  const queryClient = useQueryClient();

  const canEdit = Boolean(user?.isOwner || user?.permissions.includes('catalog:edit'));

  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<ServiceFormState>(createEmptyServiceForm);
  const [saving, setSaving] = useState(false);

  const [categoriesOpen, setCategoriesOpen] = useState(false);
  const [bulkAdjustOpen, setBulkAdjustOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<DecorationServiceItem | null>(null);
  const [simHours, setSimHours] = useState(2);
  const [simKm, setSimKm] = useState(8);

  const servicesQuery = useQuery({
    queryKey: ['catalog-services', search, typeFilter],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      if (typeFilter !== 'ALL') qs.set('serviceType', typeFilter);
      return apiFetch<{items: DecorationServiceItem[]; total: number}>(
        `/api/v1/catalog/services?${qs.toString()}`,
      );
    },
  });

  const categoriesQuery = useQuery({
    queryKey: ['catalog-categories', 'SERVICE'],
    queryFn: () =>
      apiFetch<{items: CatalogCategoryItem[]}>('/api/v1/catalog/categories?kind=SERVICE'),
  });

  const services = servicesQuery.data?.items ?? [];
  const categories = categoriesQuery.data?.items ?? [];
  const selectedServices = useMemo(
    () => services.filter((s) => selectedIds.includes(s.id)),
    [services, selectedIds],
  );

  const invalidate = async () => {
    await queryClient.invalidateQueries({queryKey: ['catalog-services']});
  };

  const handleDuplicate = async (item: DecorationServiceItem) => {
    try {
      await apiFetch(`/api/v1/catalog/services/${item.id}/duplicate`, {method: 'POST'});
      showToast({title: `Serviço "${item.name}" duplicado`, tone: 'success'});
      await invalidate();
    } catch (err) {
      showToast({
        title: 'Erro ao duplicar serviço',
        description: err instanceof ApiClientError ? err.message : 'Tente novamente.',
        tone: 'error',
      });
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await apiFetch(`/api/v1/catalog/services/${deleteTarget.id}`, {method: 'DELETE'});
      showToast({title: 'Serviço inativado', tone: 'info'});
      setDeleteTarget(null);
      await invalidate();
    } catch (err) {
      showToast({
        title: 'Erro ao inativar serviço',
        description: err instanceof ApiClientError ? err.message : 'Tente novamente.',
        tone: 'error',
      });
    }
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        code: form.code.trim() || null,
        name: form.name.trim(),
        description: form.description.trim() || null,
        categoryId: form.categoryId || null,
        serviceType: form.serviceType,
        pricingMode: form.pricingMode,
        basePriceCents: form.basePriceCents,
        unitPriceCents: form.unitPriceCents,
        estimatedMinutes: form.estimatedMinutes,
        requiredStaffCount: form.requiredStaffCount,
        distanceRules: form.distanceRules.filter((r) => r.label.trim().length > 0),
        notes: form.notes.trim() || null,
      };
      if (form.id) {
        await apiFetch(`/api/v1/catalog/services/${form.id}`, {
          method: 'PUT',
          body: payload,
        });
        showToast({title: 'Serviço atualizado', tone: 'success'});
      } else {
        await apiFetch('/api/v1/catalog/services', {
          method: 'POST',
          body: payload,
        });
        showToast({title: 'Serviço cadastrado', tone: 'success'});
      }
      setFormOpen(false);
      await invalidate();
    } catch (err) {
      showToast({
        title: 'Erro ao salvar serviço',
        description: err instanceof ApiClientError ? err.message : 'Verifique os dados.',
        tone: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  const simulatedPrice = calculateServiceEstimateCents(
    {
      pricingMode: form.pricingMode,
      basePriceCents: form.basePriceCents,
      unitPriceCents: form.unitPriceCents,
      distanceRules: form.distanceRules,
    },
    {hours: simHours, distanceKm: simKm},
  );

  const columns: DataTableColumn<DecorationServiceItem>[] = [
    {
      key: 'select',
      header: '',
      render: (row) => (
        <input
          type="checkbox"
          checked={selectedIds.includes(row.id)}
          onChange={() =>
            setSelectedIds((p) => (p.includes(row.id) ? p.filter((x) => x !== row.id) : [...p, row.id]))
          }
          className="h-4 w-4 rounded border-slate-300 text-violet-600 cursor-pointer"
        />
      ),
    },
    {
      key: 'name',
      header: 'Serviço / Código',
      render: (row) => (
        <div>
          <p className="font-semibold text-slate-900 dark:text-white">{row.name}</p>
          <p className="font-mono text-[11px] text-slate-500">
            {row.code} · {SERVICE_TYPE_META[row.serviceType]?.label ?? row.serviceType}
          </p>
        </div>
      ),
    },
    {
      key: 'mode',
      header: 'Cobrança',
      render: (row) => (
        <StatusBadge
          tone="info"
          label={SERVICE_PRICING_MODE_META[row.pricingMode]?.label ?? row.pricingMode}
        />
      ),
    },
    {
      key: 'effort',
      header: 'Equipe / Duração',
      render: (row) => (
        <div className="flex items-center gap-3 text-xs text-slate-600 dark:text-slate-300">
          <span className="inline-flex items-center gap-1">
            <Users className="h-3.5 w-3.5 text-slate-400" />
            {row.requiredStaffCount} prof.
          </span>
          <span className="inline-flex items-center gap-1">
            <Clock className="h-3.5 w-3.5 text-slate-400" />
            {row.estimatedMinutes} min
          </span>
        </div>
      ),
    },
    {
      key: 'price',
      header: 'Valor Base / Adicional',
      align: 'right',
      render: (row) => (
        <div className="text-right font-mono tabular-nums">
          <p className="text-sm font-bold text-slate-900 dark:text-white">
            {formatBRL(row.basePriceCents)}
          </p>
          {row.pricingMode !== 'FIXED' && (
            <p className="text-[11px] text-slate-500">
              + {formatBRL(row.unitPriceCents)} / {row.pricingMode === 'HOURLY' ? 'hora' : 'km'}
            </p>
          )}
        </div>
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
              title="Duplicar serviço"
              onClick={() => void handleDuplicate(row)}
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-violet-700 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Copy className="h-4 w-4" />
            </button>
            <button
              type="button"
              title="Editar serviço"
              onClick={() => {
                setForm({
                  id: row.id,
                  code: row.code,
                  name: row.name,
                  description: row.description ?? '',
                  categoryId: row.categoryId ?? '',
                  serviceType: row.serviceType,
                  pricingMode: row.pricingMode,
                  basePriceCents: row.basePriceCents,
                  unitPriceCents: row.unitPriceCents,
                  estimatedMinutes: row.estimatedMinutes,
                  requiredStaffCount: row.requiredStaffCount,
                  distanceRules: row.distanceRules ?? [],
                  notes: row.notes ?? '',
                });
                setFormOpen(true);
              }}
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-violet-700 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Edit3 className="h-4 w-4" />
            </button>
            <button
              type="button"
              title="Inativar serviço"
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
        title="Serviços da Loja"
        subtitle="Montagem no local, desmontagem, frete por bairro/km e consultoria de decorador com duração e equipe."
        actions={
          canEdit ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setCategoriesOpen(true)}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 cursor-pointer"
              >
                <FolderTree className="h-4 w-4" />
                <span>Categorias</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setForm(createEmptyServiceForm());
                  setFormOpen(true);
                }}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-violet-600 px-4 text-xs font-semibold text-white hover:bg-violet-700 cursor-pointer"
              >
                <Plus className="h-4 w-4" />
                <span>Novo Serviço</span>
              </button>
            </div>
          ) : null
        }
      />

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
        <StatCard
          label="Serviços Ativos"
          value={String(services.length)}
          hint="Montagem, frete e consultoria"
        />
        <StatCard
          label="Montagem / Desmontagem"
          value={String(
            services.filter((s) => s.serviceType === 'MONTAGEM' || s.serviceType === 'DESMONTAGEM')
              .length,
          )}
          hint="Com duração e equipe estimadas"
        />
        <StatCard
          label="Fretes / Rotas"
          value={String(services.filter((s) => s.serviceType === 'FRETE').length)}
          hint="Tabela fixa ou por bairro/distância"
        />
      </div>

      <SectionCard title="Tabela de Serviços">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-1 flex-wrap items-center gap-2.5">
            <div className="relative min-w-[240px] flex-1 max-w-md">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar serviço por nome ou código..."
                className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white pl-10 pr-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            >
              <option value="ALL">Todos os tipos</option>
              {Object.entries(SERVICE_TYPE_META).map(([k, m]) => (
                <option key={k} value={k}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>
          {canEdit && selectedIds.length > 0 && (
            <button
              type="button"
              onClick={() => setBulkAdjustOpen(true)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-violet-600 px-3 text-xs font-semibold text-white hover:bg-violet-700 cursor-pointer"
            >
              <Percent className="h-4 w-4" />
              <span>Reajustar ({selectedIds.length})</span>
            </button>
          )}
        </div>

        <DataTable
          columns={columns}
          data={services}
          rowKey={(r) => r.id}
          loading={servicesQuery.isLoading}
          emptyTitle="Nenhum serviço cadastrado"
          emptyDescription="Cadastre montagem, desmontagem, frete por bairro/km ou consultoria."
        />
      </SectionCard>

      {formOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
        >
          <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <ClipboardList className="h-5 w-5 text-violet-600" />
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  {form.id ? `Editar Serviço (${form.code})` : 'Novo Serviço da Loja'}
                </h2>
              </div>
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
                <FormField label="Nome do serviço" required className="sm:col-span-6">
                  <input
                    type="text"
                    required
                    value={form.name}
                    onChange={(e) => setForm((p) => ({...p, name: e.target.value}))}
                    placeholder="Ex.: Montagem Painel + Arco Orgânico no Local"
                    className={inputCls}
                  />
                </FormField>
                <FormField label="Tipo de serviço" className="sm:col-span-3">
                  <select
                    value={form.serviceType}
                    onChange={(e) => setForm((p) => ({...p, serviceType: e.target.value as ServiceType}))}
                    className={inputCls}
                  >
                    {Object.entries(SERVICE_TYPE_META).map(([k, m]) => (
                      <option key={k} value={k}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </FormField>
                <FormField label="Modo de cobrança" className="sm:col-span-3">
                  <select
                    value={form.pricingMode}
                    onChange={(e) =>
                      setForm((p) => ({...p, pricingMode: e.target.value as ServicePricingMode}))
                    }
                    className={inputCls}
                  >
                    {Object.entries(SERVICE_PRICING_MODE_META).map(([k, m]) => (
                      <option key={k} value={k}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </FormField>

                <FormField
                  label={form.pricingMode === 'FIXED' ? 'Preço do serviço' : 'Taxa base / saída'}
                  required
                  className="sm:col-span-4"
                >
                  <MoneyInput
                    valueCents={form.basePriceCents}
                    onChangeCents={(v) => setForm((p) => ({...p, basePriceCents: v}))}
                  />
                </FormField>

                {form.pricingMode !== 'FIXED' && (
                  <FormField
                    label={form.pricingMode === 'HOURLY' ? 'Valor por hora' : 'Valor por km'}
                    className="sm:col-span-4"
                  >
                    <MoneyInput
                      valueCents={form.unitPriceCents}
                      onChangeCents={(v) => setForm((p) => ({...p, unitPriceCents: v}))}
                    />
                  </FormField>
                )}

                <FormField label="Duração estimada (min)" className="sm:col-span-2">
                  <input
                    type="number"
                    min={15}
                    value={form.estimatedMinutes}
                    onChange={(e) =>
                      setForm((p) => ({...p, estimatedMinutes: Math.max(15, Number(e.target.value) || 60)}))
                    }
                    className={`${inputCls} font-mono`}
                  />
                </FormField>
                <FormField label="Profissionais" className="sm:col-span-2">
                  <input
                    type="number"
                    min={1}
                    value={form.requiredStaffCount}
                    onChange={(e) =>
                      setForm((p) => ({...p, requiredStaffCount: Math.max(1, Number(e.target.value) || 1)}))
                    }
                    className={`${inputCls} font-mono`}
                  />
                </FormField>

                <FormField label="Categoria" className="sm:col-span-6">
                  <select
                    value={form.categoryId}
                    onChange={(e) => setForm((p) => ({...p, categoryId: e.target.value}))}
                    className={inputCls}
                  >
                    <option value="">Sem categoria</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </FormField>
                <FormField label="Código (opcional)" className="sm:col-span-6">
                  <input
                    type="text"
                    value={form.code}
                    onChange={(e) => setForm((p) => ({...p, code: e.target.value.toUpperCase()}))}
                    placeholder="SRV-0001"
                    className={`${inputCls} font-mono uppercase`}
                  />
                </FormField>
              </div>

              {form.pricingMode === 'DISTANCE' && (
                <div className="rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                      Faixas por Bairro ou Distância (opcional)
                    </h3>
                    <button
                      type="button"
                      onClick={() =>
                        setForm((p) => ({
                          ...p,
                          distanceRules: [...p.distanceRules, {label: '', maxKm: 10, priceCents: 0}],
                        }))
                      }
                      className="text-xs font-semibold text-violet-700 hover:underline cursor-pointer"
                    >
                      + Adicionar faixa/bairro
                    </button>
                  </div>
                  <div className="mt-3 space-y-2">
                    {form.distanceRules.map((rule, idx) => (
                      <div key={idx} className="grid grid-cols-12 gap-2">
                        <input
                          type="text"
                          value={rule.label}
                          onChange={(e) => {
                            const next = [...form.distanceRules];
                            next[idx] = {...rule, label: e.target.value};
                            setForm((p) => ({...p, distanceRules: next}));
                          }}
                          placeholder="Bairro ou Região (ex.: Centro)"
                          className="col-span-5 rounded-xl border border-slate-300 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                        />
                        <input
                          type="number"
                          min={0}
                          value={rule.maxKm ?? ''}
                          onChange={(e) => {
                            const next = [...form.distanceRules];
                            next[idx] = {
                              ...rule,
                              maxKm: e.target.value === '' ? undefined : Number(e.target.value),
                            };
                            setForm((p) => ({...p, distanceRules: next}));
                          }}
                          placeholder="Até km"
                          className="col-span-2 rounded-xl border border-slate-300 px-3 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                        />
                        <div className="col-span-4">
                          <MoneyInput
                            valueCents={rule.priceCents}
                            onChangeCents={(v) => {
                              const next = [...form.distanceRules];
                              next[idx] = {...rule, priceCents: v};
                              setForm((p) => ({...p, distanceRules: next}));
                            }}
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setForm((p) => ({
                              ...p,
                              distanceRules: p.distanceRules.filter((_, i) => i !== idx),
                            }))
                          }
                          className="col-span-1 flex items-center justify-center text-rose-600 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Simulador rápido de cobrança */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-violet-200 bg-violet-50/70 px-4 py-3 text-xs dark:border-violet-900/50 dark:bg-violet-950/30">
                <div className="flex items-center gap-3">
                  <span className="font-semibold text-violet-900 dark:text-violet-200">
                    Simulador rápido:
                  </span>
                  {form.pricingMode === 'HOURLY' && (
                    <input
                      type="number"
                      min={1}
                      value={simHours}
                      onChange={(e) => setSimHours(Math.max(1, Number(e.target.value) || 1))}
                      className="w-20 rounded-lg border border-violet-300 bg-white px-2 py-1 font-mono text-xs dark:border-violet-800 dark:bg-slate-950"
                    />
                  )}
                  {form.pricingMode === 'DISTANCE' && (
                    <input
                      type="number"
                      min={0}
                      value={simKm}
                      onChange={(e) => setSimKm(Math.max(0, Number(e.target.value) || 0))}
                      className="w-20 rounded-lg border border-violet-300 bg-white px-2 py-1 font-mono text-xs dark:border-violet-800 dark:bg-slate-950"
                    />
                  )}
                </div>
                <span className="font-mono text-sm font-bold text-violet-700 dark:text-violet-300">
                  Valor estimado: {formatBRL(simulatedPrice)}
                </span>
              </div>

              <FormField label="Descrição / Detalhes operacionais">
                <textarea
                  rows={2}
                  value={form.description}
                  onChange={(e) => setForm((p) => ({...p, description: e.target.value}))}
                  className="w-full rounded-xl border border-slate-300 bg-white p-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </FormField>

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
                  {saving ? 'Salvando...' : 'Salvar Serviço'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <CatalogCategoriesModal
        open={categoriesOpen}
        kind="SERVICE"
        onClose={() => setCategoriesOpen(false)}
      />

      <BulkPriceAdjustModal
        open={bulkAdjustOpen}
        itemType="SERVICE"
        items={selectedServices.map((s) => ({
          id: s.id,
          code: s.code,
          name: s.name,
          currentPriceCents: s.basePriceCents,
        }))}
        onClose={() => setBulkAdjustOpen(false)}
        onSuccess={() => {
          setSelectedIds([]);
          void invalidate();
        }}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Inativar serviço"
        description={`Deseja inativar o serviço "${deleteTarget?.name ?? ''}"?`}
        confirmLabel="Inativar"
        danger
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
