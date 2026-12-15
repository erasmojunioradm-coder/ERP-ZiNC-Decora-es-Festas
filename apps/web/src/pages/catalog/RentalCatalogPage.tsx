import {useQuery, useQueryClient} from '@tanstack/react-query';
import {
  calculateSuggestedRentalPriceCents,
  formatBRL,
  formatDateTimeBR,
  RENTAL_UNIT_STATUS_META,
  type RentalUnitStatus,
} from '@zinc/shared';
import {
  Copy,
  Download,
  Edit3,
  FileSpreadsheet,
  FolderTree,
  History,
  Percent,
  Plus,
  Printer,
  QrCode,
  Search,
  Sparkles,
  Trash2,
  UserCheck,
  Wrench,
  X,
} from 'lucide-react';
import {useMemo, useState, type FormEvent} from 'react';
import {QrCodeSvg} from '../../components/catalog/BarcodeAndQrPreview.js';
import {BulkPriceAdjustModal} from '../../components/catalog/BulkPriceAdjustModal.js';
import {CatalogCategoriesModal} from '../../components/catalog/CatalogCategoriesModal.js';
import {CatalogImportModal} from '../../components/catalog/CatalogImportModal.js';
import {CatalogPhotoManager} from '../../components/catalog/CatalogPhotoManager.js';
import {PriceHistoryAndTurnoverModal} from '../../components/catalog/PriceHistoryAndTurnoverModal.js';
import type {
  CatalogCategoryItem,
  CatalogPhotoItem,
  RentalModelItem,
  RentalUnitItem,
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
import {apiFetch, ApiClientError, fetchAuthenticatedFile} from '../../lib/api.js';

interface RentalFormState {
  id: string;
  code: string;
  name: string;
  description: string;
  categoryId: string;
  subcategoryId: string;
  dimensions: string;
  weightGrams: string;
  color: string;
  sizeLabel: string;
  modelSpec: string;
  theme: string;
  characterOrPrint: string;
  material: string;
  costCents: number;
  rentalPercentText: string;
  dailyPriceCents: number;
  weekendPriceCents: number;
  weekPriceCents: number;
  packagePriceCents: number;
  replacementValueCents: number;
  depositCents: number;
  lateFeeDailyCents: number;
  prepTurnoverHours: number;
  notes: string;
  initialUnitsCount: number;
  initialWarehouseLocation: string;
  photos: CatalogPhotoItem[];
}

interface UnitHistoryResponse {
  unit: {
    id: string;
    assetCode: string;
    qrCodePayload: string;
    status: RentalUnitStatus;
    usageCount: number;
    warehouseLocation: string | null;
  };
  totalMaintenanceCostCents: number;
  events: Array<{
    id: string;
    eventType: string;
    previousStatus: string | null;
    newStatus: string | null;
    costCents: number;
    notes: string | null;
    actorName: string | null;
    createdAt: string;
  }>;
}

const inputCls =
  'min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white';

function createEmptyRentalForm(): RentalFormState {
  return {
    id: '',
    code: '',
    name: '',
    description: '',
    categoryId: '',
    subcategoryId: '',
    dimensions: '',
    weightGrams: '',
    color: '',
    sizeLabel: '',
    modelSpec: '',
    theme: '',
    characterOrPrint: '',
    material: '',
    costCents: 0,
    rentalPercentText: '30',
    dailyPriceCents: 0,
    weekendPriceCents: 0,
    weekPriceCents: 0,
    packagePriceCents: 0,
    replacementValueCents: 0,
    depositCents: 0,
    lateFeeDailyCents: 0,
    prepTurnoverHours: 12,
    notes: '',
    initialUnitsCount: 1,
    initialWarehouseLocation: '',
    photos: [],
  };
}

function toRentalForm(m: RentalModelItem): RentalFormState {
  return {
    id: m.id,
    code: m.code,
    name: m.name,
    description: m.description ?? '',
    categoryId: m.categoryId ?? '',
    subcategoryId: m.subcategoryId ?? '',
    dimensions: m.dimensions ?? '',
    weightGrams: m.weightGrams ? String(m.weightGrams) : '',
    color: m.color ?? '',
    sizeLabel: m.sizeLabel ?? '',
    modelSpec: m.modelSpec ?? '',
    theme: m.theme ?? '',
    characterOrPrint: m.characterOrPrint ?? '',
    material: m.material ?? '',
    costCents: Number.isFinite(m.costCents) ? m.costCents : 0,
    rentalPercentText: ((Number.isFinite(m.rentalPercentBps) ? m.rentalPercentBps : 3000) / 100)
      .toFixed(2)
      .replace('.', ','),
    dailyPriceCents: Number.isFinite(m.dailyPriceCents) ? m.dailyPriceCents : 0,
    weekendPriceCents: m.weekendPriceCents ?? 0,
    weekPriceCents: m.weekPriceCents ?? 0,
    packagePriceCents: m.packagePriceCents ?? 0,
    replacementValueCents: Number.isFinite(m.replacementValueCents) ? m.replacementValueCents : 0,
    depositCents: Number.isFinite(m.depositCents) ? m.depositCents : 0,
    lateFeeDailyCents: Number.isFinite(m.lateFeeDailyCents) ? m.lateFeeDailyCents : 0,
    prepTurnoverHours: Number.isFinite(m.prepTurnoverHours) ? m.prepTurnoverHours : 12,
    notes: m.notes ?? '',
    initialUnitsCount: 0,
    initialWarehouseLocation: '',
    photos: (m.photos ?? []).map((ph) => ({...ph})),
  };
}

export function RentalCatalogPage() {
  const {user} = useAuth();
  const {showToast} = useToast();
  const queryClient = useQueryClient();

  const canEdit = Boolean(
    user?.isOwner ||
      user?.permissions.includes('catalog:edit') ||
      user?.permissions.includes('rentals:edit'),
  );

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [onlyAvailable, setOnlyAvailable] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<RentalFormState>(createEmptyRentalForm);
  const [saving, setSaving] = useState(false);

  const [unitsModalModelId, setUnitsModalModelId] = useState<string | null>(null);
  const [generateQty, setGenerateQty] = useState(1);
  const [generateLocation, setGenerateLocation] = useState('');
  const [generatingUnits, setGeneratingUnits] = useState(false);

  const [editingUnit, setEditingUnit] = useState<RentalUnitItem | null>(null);
  const [unitStatusDraft, setUnitStatusDraft] = useState<RentalUnitStatus>('AVAILABLE');
  const [unitLocationDraft, setUnitLocationDraft] = useState('');
  const [unitMaintCostDraft, setUnitMaintCostDraft] = useState(0);
  const [unitNotesDraft, setUnitNotesDraft] = useState('');
  const [unitHistoryId, setUnitHistoryId] = useState<string | null>(null);

  // Preços específicos por cliente
  const [custPriceCustomerId, setCustPriceCustomerId] = useState('');
  const [custPriceDailyCents, setCustPriceDailyCents] = useState(0);
  const [custPriceNotes, setCustPriceNotes] = useState('');

  const [categoriesOpen, setCategoriesOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [bulkAdjustOpen, setBulkAdjustOpen] = useState(false);
  const [historyTab, setHistoryTab] = useState<'history' | 'reports' | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<RentalModelItem | null>(null);

  const rentalsQuery = useQuery({
    queryKey: ['catalog-rentals', search, categoryFilter, onlyAvailable],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      if (categoryFilter !== 'ALL') qs.set('categoryId', categoryFilter);
      if (onlyAvailable) qs.set('onlyAvailable', 'true');
      return apiFetch<{items: RentalModelItem[]; total: number}>(
        `/api/v1/catalog/rentals?${qs.toString()}`,
      );
    },
  });

  const categoriesQuery = useQuery({
    queryKey: ['catalog-categories', 'RENTAL'],
    queryFn: () =>
      apiFetch<{items: CatalogCategoryItem[]}>('/api/v1/catalog/categories?kind=RENTAL'),
  });

  const customersQuery = useQuery({
    queryKey: ['customers-for-rental-pricing'],
    queryFn: () =>
      apiFetch<{items: Array<{id: string; name: string; document: string | null}>}>(
        '/api/v1/customers',
      ),
    enabled: Boolean(unitsModalModelId),
  });

  const unitHistoryQuery = useQuery({
    queryKey: ['rental-unit-history', unitHistoryId],
    queryFn: () => apiFetch<UnitHistoryResponse>(`/api/v1/catalog/rental-units/${unitHistoryId}/history`),
    enabled: Boolean(unitHistoryId),
  });

  const models = rentalsQuery.data?.items ?? [];
  const categories = categoriesQuery.data?.items ?? [];
  const rootCategories = categories.filter((c) => !c.parentId);
  const subCategoriesForSelected = categories.filter((c) => c.parentId === form.categoryId);
  const unitsModalModel = models.find((m) => m.id === unitsModalModelId) ?? null;

  const totalPhysicalUnits = useMemo(
    () => models.reduce((acc, m) => acc + m.totalUnits, 0),
    [models],
  );
  const totalAvailableUnits = useMemo(
    () => models.reduce((acc, m) => acc + m.availableUnits, 0),
    [models],
  );
  const selectedModels = useMemo(
    () => models.filter((m) => selectedIds.includes(m.id)),
    [models, selectedIds],
  );

  const invalidate = async () => {
    await queryClient.invalidateQueries({queryKey: ['catalog-rentals']});
    await queryClient.invalidateQueries({queryKey: ['catalog-visual']});
  };

  const handleCostOrPercentChange = (nextCost: number, nextPctText: string) => {
    const pctNum = Number(nextPctText.replace(',', '.'));
    const pctBps = Number.isFinite(pctNum) ? Math.round(pctNum * 100) : 0;
    const suggested = calculateSuggestedRentalPriceCents(nextCost, pctBps);
    setForm((prev) => ({
      ...prev,
      costCents: nextCost,
      rentalPercentText: nextPctText,
      dailyPriceCents: nextCost > 0 ? suggested : prev.dailyPriceCents,
      replacementValueCents:
        prev.replacementValueCents === 0 && nextCost > 0 ? nextCost : prev.replacementValueCents,
    }));
  };

  const handleSaveModel = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const pctNum = Number(form.rentalPercentText.replace(',', '.'));
      const rentalPercentBps = Number.isFinite(pctNum) ? Math.round(pctNum * 100) : 3000;
      const payload = {
        code: form.code.trim() || null,
        name: form.name.trim(),
        description: form.description.trim() || null,
        categoryId: form.categoryId || null,
        subcategoryId: form.subcategoryId || null,
        dimensions: form.dimensions.trim() || null,
        weightGrams: form.weightGrams.trim() ? Number(form.weightGrams) : null,
        color: form.color.trim() || null,
        sizeLabel: form.sizeLabel.trim() || null,
        modelSpec: form.modelSpec.trim() || null,
        theme: form.theme.trim() || null,
        characterOrPrint: form.characterOrPrint.trim() || null,
        material: form.material.trim() || null,
        costCents: form.costCents,
        rentalPercentBps,
        dailyPriceCents: form.dailyPriceCents,
        weekendPriceCents: form.weekendPriceCents > 0 ? form.weekendPriceCents : null,
        weekPriceCents: form.weekPriceCents > 0 ? form.weekPriceCents : null,
        packagePriceCents: form.packagePriceCents > 0 ? form.packagePriceCents : null,
        replacementValueCents: form.replacementValueCents,
        depositCents: form.depositCents,
        lateFeeDailyCents: form.lateFeeDailyCents,
        prepTurnoverHours: form.prepTurnoverHours,
        notes: form.notes.trim() || null,
        photos: form.photos.map((ph) => ({caption: ph.caption ?? null, dataUrl: ph.dataUrl})),
        initialUnitsCount: form.id ? 0 : form.initialUnitsCount,
        initialWarehouseLocation: form.initialWarehouseLocation.trim() || null,
      };

      if (form.id) {
        await apiFetch(`/api/v1/catalog/rentals/${form.id}`, {
          method: 'PUT',
          body: payload,
        });
        showToast({title: 'Peça do acervo atualizada', tone: 'success'});
      } else {
        await apiFetch('/api/v1/catalog/rentals', {
          method: 'POST',
          body: payload,
        });
        showToast({title: 'Peça cadastrada no acervo', tone: 'success'});
      }
      setFormOpen(false);
      await invalidate();
    } catch (err) {
      showToast({
        title: 'Erro ao salvar peça',
        description: err instanceof ApiClientError ? err.message : 'Verifique os campos.',
        tone: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDuplicate = async (m: RentalModelItem) => {
    try {
      await apiFetch(`/api/v1/catalog/rentals/${m.id}/duplicate`, {method: 'POST'});
      showToast({title: `Peça "${m.name}" duplicada`, tone: 'success'});
      await invalidate();
    } catch (err) {
      showToast({
        title: 'Erro ao duplicar peça',
        description: err instanceof ApiClientError ? err.message : 'Tente novamente.',
        tone: 'error',
      });
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await apiFetch(`/api/v1/catalog/rentals/${deleteTarget.id}`, {method: 'DELETE'});
      showToast({title: 'Peça inativada', tone: 'info'});
      setDeleteTarget(null);
      await invalidate();
    } catch (err) {
      showToast({
        title: 'Erro ao inativar peça',
        description: err instanceof ApiClientError ? err.message : 'Tente novamente.',
        tone: 'error',
      });
    }
  };

  const handleGenerateUnits = async () => {
    if (!unitsModalModel) return;
    setGeneratingUnits(true);
    try {
      const res = await apiFetch<{units: RentalUnitItem[]}>(
        `/api/v1/catalog/rentals/${unitsModalModel.id}/units`,
        {
          method: 'POST',
          body: {
            quantity: generateQty,
            warehouseLocation: generateLocation.trim() || null,
          },
        },
      );
      showToast({
        title: `${res.units.length} unidade(s) gerada(s)`,
        description: res.units.map((u) => u.assetCode).join(', '),
        tone: 'success',
      });
      await invalidate();
    } catch (err) {
      showToast({
        title: 'Erro ao gerar unidades patrimoniais',
        description: err instanceof ApiClientError ? err.message : 'Tente novamente.',
        tone: 'error',
      });
    } finally {
      setGeneratingUnits(false);
    }
  };

  const handleUpdateUnit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingUnit) return;
    try {
      await apiFetch(`/api/v1/catalog/rental-units/${editingUnit.id}`, {
        method: 'PATCH',
        body: {
          status: unitStatusDraft,
          warehouseLocation: unitLocationDraft.trim() || null,
          maintenanceCostCents: unitMaintCostDraft,
          notes: unitNotesDraft.trim() || null,
        },
      });
      showToast({title: `Unidade ${editingUnit.assetCode} atualizada`, tone: 'success'});
      setEditingUnit(null);
      await invalidate();
      await queryClient.invalidateQueries({queryKey: ['rental-unit-history']});
    } catch (err) {
      showToast({
        title: 'Erro ao atualizar unidade',
        description: err instanceof ApiClientError ? err.message : 'Tente novamente.',
        tone: 'error',
      });
    }
  };

  const handleSaveCustomerPrice = async (e: FormEvent) => {
    e.preventDefault();
    if (!unitsModalModel || !custPriceCustomerId) return;
    try {
      await apiFetch(`/api/v1/catalog/rentals/${unitsModalModel.id}/customer-prices`, {
        method: 'PUT',
        body: {
          customerId: custPriceCustomerId,
          dailyPriceCents: custPriceDailyCents,
          notes: custPriceNotes.trim() || null,
        },
      });
      showToast({title: 'Preço específico por cliente salvo', tone: 'success'});
      setCustPriceCustomerId('');
      setCustPriceDailyCents(0);
      setCustPriceNotes('');
      await invalidate();
    } catch (err) {
      showToast({
        title: 'Erro ao salvar preço por cliente',
        description: err instanceof ApiClientError ? err.message : 'Tente novamente.',
        tone: 'error',
      });
    }
  };

  const handleDeleteCustomerPrice = async (modelId: string, priceId: string) => {
    try {
      await apiFetch(`/api/v1/catalog/rentals/${modelId}/customer-prices/${priceId}`, {
        method: 'DELETE',
      });
      showToast({title: 'Preço diferenciado removido', tone: 'info'});
      await invalidate();
    } catch (err) {
      showToast({
        title: 'Erro ao remover preço',
        description: err instanceof ApiClientError ? err.message : 'Tente novamente.',
        tone: 'error',
      });
    }
  };

  const handlePrintUnitLabelsPdf = async (unitIds: string[]) => {
    if (unitIds.length === 0) {
      showToast({title: 'Nenhuma unidade física encontrada para imprimir.', tone: 'warning'});
      return;
    }
    try {
      const {blob, filename} = await fetchAuthenticatedFile('/api/v1/catalog/labels/pdf', {
        method: 'POST',
        body: {
          kind: 'RENTAL_ASSET',
          rentalUnitIds: unitIds,
          copiesPerItem: 1,
        },
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || 'etiquetas-patrimonio-zinc.pdf';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showToast({title: 'Etiquetas patrimoniais com QR Code geradas em PDF', tone: 'success'});
    } catch (err) {
      showToast({
        title: 'Erro ao gerar etiquetas PDF',
        description: err instanceof Error ? err.message : 'Tente novamente.',
        tone: 'error',
      });
    }
  };

  const handleExportCsv = async () => {
    try {
      const {blob, filename} = await fetchAuthenticatedFile('/api/v1/catalog/rentals/export');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || 'acervo-locacao-zinc.csv';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      showToast({
        title: 'Erro ao exportar CSV',
        description: err instanceof Error ? err.message : 'Tente novamente.',
        tone: 'error',
      });
    }
  };

  const columns: DataTableColumn<RentalModelItem>[] = [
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
      key: 'model',
      header: 'Peça de Locação / Specs',
      render: (row) => {
        const cover = (row.photos ?? [])[0]?.dataUrl;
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
                <Sparkles className="h-5 w-5" />
              </div>
            )}
            <div className="min-w-0">
              <p className="truncate font-semibold text-slate-900 dark:text-white">{row.name}</p>
              <p className="font-mono text-[11px] text-slate-500">
                {row.code}
                {row.theme ? ` · ${row.theme}` : ''}
                {row.color ? ` · ${row.color}` : ''}
                {row.dimensions ? ` · ${row.dimensions}` : ''}
              </p>
            </div>
          </div>
        );
      },
    },
    {
      key: 'daily',
      header: 'Diária / Reposição',
      align: 'right',
      render: (row) => (
        <div className="text-right font-mono tabular-nums">
          <p className="text-sm font-bold text-slate-900 dark:text-white">
            {formatBRL(row.dailyPriceCents)}
          </p>
          <p className="text-[11px] text-slate-500">
            Reposição {formatBRL(row.replacementValueCents)}
          </p>
        </div>
      ),
    },
    {
      key: 'units',
      header: 'Patrimônios Físicos',
      align: 'center',
      render: (row) => (
        <button
          type="button"
          onClick={() => setUnitsModalModelId(row.id)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-violet-400 hover:bg-violet-50 hover:text-violet-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 cursor-pointer"
        >
          <QrCode className="h-3.5 w-3.5 text-violet-600" />
          <span className="font-mono tabular-nums">
            {row.availableUnits}/{row.totalUnits} livres
          </span>
        </button>
      ),
    },
    {
      key: 'actions',
      header: 'Ações',
      align: 'right',
      render: (row) => (
        <div className="flex items-center justify-end gap-1">
          <button
            type="button"
            title="Imprimir etiquetas QR Code das unidades"
            onClick={() => void handlePrintUnitLabelsPdf((row.units ?? []).map((u) => u.id))}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-violet-700 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Printer className="h-4 w-4" />
          </button>
          {canEdit && (
            <>
              <button
                type="button"
                title="Duplicar peça"
                onClick={() => void handleDuplicate(row)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-violet-700 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Copy className="h-4 w-4" />
              </button>
              <button
                type="button"
                title="Editar peça"
                onClick={() => {
                  setForm(toRentalForm(row));
                  setFormOpen(true);
                }}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-violet-700 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Edit3 className="h-4 w-4" />
              </button>
              <button
                type="button"
                title="Inativar peça"
                onClick={() => setDeleteTarget(row)}
                className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-50 dark:text-rose-400 cursor-pointer"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </>
          )}
        </div>
      ),
    },
  ];

  const suggestedDailyPreview = calculateSuggestedRentalPriceCents(
    form.costCents,
    Math.round((Number(form.rentalPercentText.replace(',', '.')) || 0) * 100),
  );

  return (
    <div className="min-w-0 space-y-4">
      <PageHeader
        title="Acervo de Locação"
        subtitle="Painéis, arcos, cilindros, bandejas e peças físicas com controle unitário por código patrimonial, QR Code, manutenção e valor de reposição."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setHistoryTab('reports')}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 cursor-pointer"
            >
              <History className="h-4 w-4" />
              <span>Preços e Giro</span>
            </button>
            <button
              type="button"
              onClick={() => void handleExportCsv()}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 cursor-pointer"
            >
              <Download className="h-4 w-4" />
              <span>Exportar CSV</span>
            </button>
            {canEdit && (
              <>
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
                  onClick={() => setImportOpen(true)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 cursor-pointer"
                >
                  <FileSpreadsheet className="h-4 w-4" />
                  <span>Importar Planilha</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setForm(createEmptyRentalForm());
                    setFormOpen(true);
                  }}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-violet-600 px-4 text-xs font-semibold text-white hover:bg-violet-700 cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  <span>Nova Peça de Locação</span>
                </button>
              </>
            )}
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
        <StatCard
          label="Modelos no Acervo"
          value={String(models.length)}
          hint="Tipos de peças disponíveis para locação"
        />
        <StatCard
          label="Unidades Físicas (Patrimônio)"
          value={String(totalPhysicalUnits)}
          hint="Peças individuais com QR Code"
        />
        <StatCard
          label="Livres Hoje"
          value={String(totalAvailableUnits)}
          hint="Prontas para retirada ou reserva"
        />
      </div>

      <SectionCard title="Modelos e Unidades Patrimoniais">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-1 flex-wrap items-center gap-2.5">
            <div className="relative min-w-[240px] flex-1 max-w-md">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar por nome, código, patrimônio (ARC-0001), tema ou cor..."
                className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white pl-10 pr-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            >
              <option value="ALL">Todas as categorias</option>
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.parent ? `${cat.parent.name} → ` : ''}
                  {cat.name}
                </option>
              ))}
            </select>
            <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-3 text-xs font-semibold dark:border-slate-700">
              <input
                type="checkbox"
                checked={onlyAvailable}
                onChange={(e) => setOnlyAvailable(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-violet-600"
              />
              <span>Apenas com unidade livre</span>
            </label>
          </div>
          {canEdit && selectedIds.length > 0 && (
            <button
              type="button"
              onClick={() => setBulkAdjustOpen(true)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-violet-600 px-3 text-xs font-semibold text-white hover:bg-violet-700 cursor-pointer"
            >
              <Percent className="h-4 w-4" />
              <span>Reajustar diárias ({selectedIds.length})</span>
            </button>
          )}
        </div>

        <DataTable
          columns={columns}
          data={models}
          rowKey={(r) => r.id}
          loading={rentalsQuery.isLoading}
          emptyTitle="Nenhuma peça de locação cadastrada"
          emptyDescription="Cadastre painéis, cilindros, arcos ou mesas e gere automaticamente seus códigos patrimoniais com QR Code."
        />
      </SectionCard>

      {/* Modal Cadastro/Edição do Modelo de Locação */}
      {formOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
        >
          <div className="max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  {form.id ? `Editar Peça (${form.code})` : 'Nova Peça do Acervo de Locação'}
                </h2>
                <p className="text-xs text-slate-500">
                  O valor da diária é sugerido pelo percentual sobre o custo e pode ser ajustado
                  livremente.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveModel(e)} className="mt-5 space-y-6">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-12">
                <FormField label="Nome da peça" required className="sm:col-span-6">
                  <input
                    type="text"
                    required
                    value={form.name}
                    onChange={(e) => setForm((p) => ({...p, name: e.target.value}))}
                    placeholder="Ex.: Arco Romano Metal Dourado 2,10m"
                    className={inputCls}
                  />
                </FormField>
                <FormField label="Código do modelo" className="sm:col-span-3">
                  <input
                    type="text"
                    value={form.code}
                    onChange={(e) => setForm((p) => ({...p, code: e.target.value.toUpperCase()}))}
                    placeholder="MOD-0001"
                    className={`${inputCls} font-mono uppercase`}
                  />
                </FormField>
                <FormField label="Material" className="sm:col-span-3">
                  <input
                    type="text"
                    value={form.material}
                    onChange={(e) => setForm((p) => ({...p, material: e.target.value}))}
                    placeholder="MDF, Ferro, Acrílico..."
                    className={inputCls}
                  />
                </FormField>

                <FormField label="Categoria" className="sm:col-span-4">
                  <select
                    value={form.categoryId}
                    onChange={(e) =>
                      setForm((p) => ({...p, categoryId: e.target.value, subcategoryId: ''}))
                    }
                    className={inputCls}
                  >
                    <option value="">Sem categoria</option>
                    {rootCategories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.codePrefix})
                      </option>
                    ))}
                  </select>
                </FormField>
                <FormField label="Subcategoria" className="sm:col-span-4">
                  <select
                    value={form.subcategoryId}
                    onChange={(e) => setForm((p) => ({...p, subcategoryId: e.target.value}))}
                    disabled={!form.categoryId || subCategoriesForSelected.length === 0}
                    className={inputCls}
                  >
                    <option value="">Opcional</option>
                    {subCategoriesForSelected.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </FormField>
                <FormField label="Dimensões" className="sm:col-span-4">
                  <input
                    type="text"
                    value={form.dimensions}
                    onChange={(e) => setForm((p) => ({...p, dimensions: e.target.value}))}
                    placeholder="Ex.: 2,10m x 1,00m"
                    className={inputCls}
                  />
                </FormField>

                <FormField label="Tema" className="sm:col-span-3">
                  <input
                    type="text"
                    value={form.theme}
                    onChange={(e) => setForm((p) => ({...p, theme: e.target.value}))}
                    placeholder="Ex.: Jardim, Safari"
                    className={inputCls}
                  />
                </FormField>
                <FormField label="Personagem / Estampa" className="sm:col-span-3">
                  <input
                    type="text"
                    value={form.characterOrPrint}
                    onChange={(e) => setForm((p) => ({...p, characterOrPrint: e.target.value}))}
                    placeholder="Ex.: Stitch, Floral"
                    className={inputCls}
                  />
                </FormField>
                <FormField label="Cor" className="sm:col-span-3">
                  <input
                    type="text"
                    value={form.color}
                    onChange={(e) => setForm((p) => ({...p, color: e.target.value}))}
                    placeholder="Ex.: Dourado, Rosa Bebê"
                    className={inputCls}
                  />
                </FormField>
                <FormField label="Peso (g) / Tamanho" className="sm:col-span-3">
                  <input
                    type="text"
                    value={form.sizeLabel}
                    onChange={(e) => setForm((p) => ({...p, sizeLabel: e.target.value}))}
                    placeholder="Ex.: Grande / 4500g"
                    className={inputCls}
                  />
                </FormField>
              </div>

              {/* Precificação de Locação */}
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/50">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                    Custo, Percentual de Locação e Tarifas
                  </h3>
                  <span className="font-mono text-xs font-semibold text-violet-700 dark:text-violet-300">
                    Sugerido ({form.rentalPercentText}%): {formatBRL(suggestedDailyPreview)}
                  </span>
                </div>

                <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-12">
                  <FormField label="Custo da peça" className="sm:col-span-3">
                    <MoneyInput
                      valueCents={form.costCents}
                      onChangeCents={(v) => handleCostOrPercentChange(v, form.rentalPercentText)}
                    />
                  </FormField>
                  <FormField label="% Locação s/ custo" className="sm:col-span-2">
                    <input
                      type="text"
                      value={form.rentalPercentText}
                      onChange={(e) => handleCostOrPercentChange(form.costCents, e.target.value)}
                      className={`${inputCls} font-mono`}
                    />
                  </FormField>
                  <FormField label="Diária (editável)" required className="sm:col-span-3">
                    <MoneyInput
                      valueCents={form.dailyPriceCents}
                      onChangeCents={(v) => setForm((p) => ({...p, dailyPriceCents: v}))}
                    />
                  </FormField>
                  <FormField label="Fim de semana" className="sm:col-span-2">
                    <MoneyInput
                      valueCents={form.weekendPriceCents}
                      onChangeCents={(v) => setForm((p) => ({...p, weekendPriceCents: v}))}
                    />
                  </FormField>
                  <FormField label="Semana" className="sm:col-span-2">
                    <MoneyInput
                      valueCents={form.weekPriceCents}
                      onChangeCents={(v) => setForm((p) => ({...p, weekPriceCents: v}))}
                    />
                  </FormField>

                  <FormField label="Valor de reposição/dano" className="sm:col-span-3">
                    <MoneyInput
                      valueCents={form.replacementValueCents}
                      onChangeCents={(v) => setForm((p) => ({...p, replacementValueCents: v}))}
                    />
                  </FormField>
                  <FormField label="Caução sugerida" className="sm:col-span-3">
                    <MoneyInput
                      valueCents={form.depositCents}
                      onChangeCents={(v) => setForm((p) => ({...p, depositCents: v}))}
                    />
                  </FormField>
                  <FormField label="Multa atraso / dia" className="sm:col-span-3">
                    <MoneyInput
                      valueCents={form.lateFeeDailyCents}
                      onChangeCents={(v) => setForm((p) => ({...p, lateFeeDailyCents: v}))}
                    />
                  </FormField>
                  <FormField label="Preparo/limpeza (h)" className="sm:col-span-3">
                    <input
                      type="number"
                      min={0}
                      max={720}
                      value={form.prepTurnoverHours}
                      onChange={(e) =>
                        setForm((p) => ({
                          ...p,
                          prepTurnoverHours: Math.max(0, Number(e.target.value) || 0),
                        }))
                      }
                      className={`${inputCls} font-mono`}
                    />
                  </FormField>
                </div>
              </div>

              {!form.id && (
                <div className="grid grid-cols-1 gap-4 rounded-2xl border border-violet-200 bg-violet-50/60 p-4 sm:grid-cols-2 dark:border-violet-900/50 dark:bg-violet-950/30">
                  <FormField
                    label="Gerar unidades patrimoniais agora"
                    hint="Ex.: 2 gera ARC-0001 e ARC-0002 com QR Code."
                  >
                    <input
                      type="number"
                      min={0}
                      max={50}
                      value={form.initialUnitsCount}
                      onChange={(e) =>
                        setForm((p) => ({
                          ...p,
                          initialUnitsCount: Math.min(50, Math.max(0, Number(e.target.value) || 0)),
                        }))
                      }
                      className={`${inputCls} font-mono`}
                    />
                  </FormField>
                  <FormField label="Localização inicial no galpão">
                    <input
                      type="text"
                      value={form.initialWarehouseLocation}
                      onChange={(e) =>
                        setForm((p) => ({...p, initialWarehouseLocation: e.target.value}))
                      }
                      placeholder="Ex.: Galpão 1 - Estante A2"
                      className={inputCls}
                    />
                  </FormField>
                </div>
              )}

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
                  {saving ? 'Salvando...' : 'Salvar Peça'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal de Unidades Físicas (Patrimônio, QR Code, Manutenção, Preço por Cliente) */}
      {unitsModalModel && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
        >
          <div className="max-h-[90vh] w-full max-w-5xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
              <div>
                <p className="font-mono text-xs font-semibold text-violet-600">
                  {unitsModalModel.code}
                </p>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  Unidades Patrimoniais & Preços — {unitsModalModel.name}
                </h2>
              </div>
              <div className="flex items-center gap-2">
                {(unitsModalModel.units ?? []).length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      void handlePrintUnitLabelsPdf((unitsModalModel.units ?? []).map((u) => u.id))
                    }
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-violet-300 bg-violet-50 px-3 text-xs font-semibold text-violet-700 hover:bg-violet-100 cursor-pointer"
                  >
                    <Printer className="h-4 w-4" />
                    <span>Etiquetas QR PDF</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setUnitsModalModelId(null);
                    setEditingUnit(null);
                    setUnitHistoryId(null);
                  }}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            {/* Gerar novas unidades */}
            {canEdit && (
              <div className="mt-4 flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/50">
                <FormField label="Gerar novas unidades" className="w-40">
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={generateQty}
                    onChange={(e) =>
                      setGenerateQty(Math.min(50, Math.max(1, Number(e.target.value) || 1)))
                    }
                    className={`${inputCls} font-mono`}
                  />
                </FormField>
                <FormField label="Localização no galpão" className="min-w-[200px] flex-1">
                  <input
                    type="text"
                    value={generateLocation}
                    onChange={(e) => setGenerateLocation(e.target.value)}
                    placeholder="Ex.: Galpão B - Prateleira 1"
                    className={inputCls}
                  />
                </FormField>
                <button
                  type="button"
                  disabled={generatingUnits}
                  onClick={() => void handleGenerateUnits()}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-violet-600 px-4 text-xs font-semibold text-white hover:bg-violet-700 disabled:opacity-60 cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  <span>{generatingUnits ? 'Gerando...' : 'Gerar Patrimônios'}</span>
                </button>
              </div>
            )}

            {/* Lista de unidades */}
            <div className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-2">
              {(unitsModalModel.units ?? []).length === 0 ? (
                <p className="col-span-2 rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">
                  Nenhuma unidade física gerada ainda para este modelo.
                </p>
              ) : (
                (unitsModalModel.units ?? []).map((unit) => {
                  const st =
                    RENTAL_UNIT_STATUS_META[unit.status as RentalUnitStatus] ??
                    RENTAL_UNIT_STATUS_META.AVAILABLE;
                  return (
                    <div
                      key={unit.id}
                      className="flex items-start justify-between gap-3 rounded-2xl border border-slate-200 p-4 dark:border-slate-800"
                    >
                      <div className="flex items-start gap-3">
                        <QrCodeSvg value={unit.qrCodePayload} size={64} />
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-sm font-bold text-slate-900 dark:text-white">
                              {unit.assetCode}
                            </span>
                            <StatusBadge tone={st.tone} label={st.label} />
                          </div>
                          <p className="mt-1 text-xs text-slate-500">
                            {unit.warehouseLocation || 'Galpão não informado'} · {unit.usageCount}{' '}
                            uso(s)
                          </p>
                          {unit.notes && (
                            <p className="mt-1 text-[11px] text-slate-500">{unit.notes}</p>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-col gap-1">
                        <button
                          type="button"
                          onClick={() => setUnitHistoryId(unit.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
                        >
                          <History className="h-3.5 w-3.5" />
                          <span>Histórico</span>
                        </button>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingUnit(unit);
                              setUnitStatusDraft(unit.status);
                              setUnitLocationDraft(unit.warehouseLocation ?? '');
                              setUnitMaintCostDraft(0);
                              setUnitNotesDraft('');
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-violet-200 bg-violet-50 px-2.5 py-1 text-[11px] font-semibold text-violet-700 hover:bg-violet-100 cursor-pointer"
                          >
                            <Wrench className="h-3.5 w-3.5" />
                            <span>Status/Manut.</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Editor de status/manutenção da unidade */}
            {editingUnit && (
              <form
                onSubmit={(e) => void handleUpdateUnit(e)}
                className="mt-5 rounded-2xl border border-amber-200 bg-amber-50/70 p-4 dark:border-amber-900/50 dark:bg-amber-950/20"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Atualizar Unidade {editingUnit.assetCode}
                  </h3>
                  <button
                    type="button"
                    onClick={() => setEditingUnit(null)}
                    className="text-xs font-semibold text-slate-500 cursor-pointer"
                  >
                    Fechar
                  </button>
                </div>
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-12">
                  <FormField label="Novo status" className="sm:col-span-3">
                    <select
                      value={unitStatusDraft}
                      onChange={(e) => setUnitStatusDraft(e.target.value as RentalUnitStatus)}
                      className={inputCls}
                    >
                      {Object.entries(RENTAL_UNIT_STATUS_META).map(([k, m]) => (
                        <option key={k} value={k}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </FormField>
                  <FormField label="Localização no galpão" className="sm:col-span-3">
                    <input
                      type="text"
                      value={unitLocationDraft}
                      onChange={(e) => setUnitLocationDraft(e.target.value)}
                      className={inputCls}
                    />
                  </FormField>
                  <FormField label="Custo manutenção (se houver)" className="sm:col-span-3">
                    <MoneyInput
                      valueCents={unitMaintCostDraft}
                      onChangeCents={setUnitMaintCostDraft}
                    />
                  </FormField>
                  <FormField label="Observação do evento" className="sm:col-span-3">
                    <input
                      type="text"
                      value={unitNotesDraft}
                      onChange={(e) => setUnitNotesDraft(e.target.value)}
                      placeholder="Ex.: Solda na base"
                      className={inputCls}
                    />
                  </FormField>
                </div>
                <div className="mt-3 flex justify-end">
                  <button
                    type="submit"
                    className="min-h-[38px] rounded-xl bg-violet-600 px-4 text-xs font-semibold text-white hover:bg-violet-700 cursor-pointer"
                  >
                    Registrar atualização
                  </button>
                </div>
              </form>
            )}

            {/* Timeline da unidade */}
            {unitHistoryId && unitHistoryQuery.data && (
              <div className="mt-5 rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Histórico de {unitHistoryQuery.data.unit.assetCode} — Gasto acumulado em
                    manutenção:{' '}
                    <span className="font-mono text-violet-700 dark:text-violet-300">
                      {formatBRL(unitHistoryQuery.data.totalMaintenanceCostCents)}
                    </span>
                  </h3>
                  <button
                    type="button"
                    onClick={() => setUnitHistoryId(null)}
                    className="text-xs font-semibold text-slate-500 cursor-pointer"
                  >
                    Fechar histórico
                  </button>
                </div>
                <div className="mt-3 max-h-48 space-y-2 overflow-y-auto text-xs">
                  {(unitHistoryQuery.data.events ?? []).map((ev) => (
                    <div
                      key={ev.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2 dark:bg-slate-950"
                    >
                      <div>
                        <span className="font-semibold text-slate-800 dark:text-slate-200">
                          {ev.notes || ev.eventType}
                        </span>
                        <span className="ml-2 text-[11px] text-slate-400">
                          {formatDateTimeBR(ev.createdAt)} {ev.actorName ? `· ${ev.actorName}` : ''}
                        </span>
                      </div>
                      {ev.costCents > 0 && (
                        <span className="font-mono font-semibold text-amber-700 dark:text-amber-300">
                          Custo: {formatBRL(ev.costCents)}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Preços específicos por cliente */}
            <div className="mt-6 border-t border-slate-200 pt-5 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <UserCheck className="h-4 w-4 text-violet-600" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Preços Específicos por Cliente (Parceiros / Decoradores)
                </h3>
              </div>

              {canEdit && (
                <form
                  onSubmit={(e) => void handleSaveCustomerPrice(e)}
                  className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-12"
                >
                  <select
                    required
                    value={custPriceCustomerId}
                    onChange={(e) => setCustPriceCustomerId(e.target.value)}
                    className={`${inputCls} sm:col-span-5`}
                  >
                    <option value="">Selecione um cliente...</option>
                    {(customersQuery.data?.items ?? []).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  <div className="sm:col-span-3">
                    <MoneyInput
                      valueCents={custPriceDailyCents}
                      onChangeCents={setCustPriceDailyCents}
                    />
                  </div>
                  <input
                    type="text"
                    value={custPriceNotes}
                    onChange={(e) => setCustPriceNotes(e.target.value)}
                    placeholder="Condição (ex.: Tabela parceira)"
                    className={`${inputCls} sm:col-span-3`}
                  />
                  <button
                    type="submit"
                    className="min-h-[40px] rounded-xl bg-violet-600 px-3 text-xs font-semibold text-white hover:bg-violet-700 sm:col-span-1 cursor-pointer"
                  >
                    Salvar
                  </button>
                </form>
              )}

              {(unitsModalModel.customerPrices ?? []).length > 0 && (
                <div className="mt-3 divide-y divide-slate-200 rounded-xl border border-slate-200 text-xs dark:divide-slate-800 dark:border-slate-800">
                  {(unitsModalModel.customerPrices ?? []).map((cp) => (
                    <div key={cp.id} className="flex items-center justify-between px-3 py-2">
                      <div>
                        <span className="font-semibold text-slate-900 dark:text-white">
                          {cp.customerName}
                        </span>
                        {cp.notes && <span className="ml-2 text-slate-500">· {cp.notes}</span>}
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-mono font-bold text-violet-700 dark:text-violet-300">
                          {formatBRL(cp.dailyPriceCents)}/dia
                        </span>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() =>
                              void handleDeleteCustomerPrice(unitsModalModel.id, cp.id)
                            }
                            className="text-rose-600 hover:underline cursor-pointer"
                          >
                            Remover
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <CatalogCategoriesModal
        open={categoriesOpen}
        kind="RENTAL"
        onClose={() => setCategoriesOpen(false)}
      />

      <CatalogImportModal
        target="rentals"
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={() => void invalidate()}
      />

      <BulkPriceAdjustModal
        open={bulkAdjustOpen}
        itemType="RENTAL_MODEL"
        items={selectedModels.map((m) => ({
          id: m.id,
          code: m.code,
          name: m.name,
          currentPriceCents: m.dailyPriceCents,
        }))}
        onClose={() => setBulkAdjustOpen(false)}
        onSuccess={() => {
          setSelectedIds([]);
          void invalidate();
        }}
      />

      <PriceHistoryAndTurnoverModal
        open={historyTab !== null}
        initialTab={historyTab ?? 'reports'}
        onClose={() => setHistoryTab(null)}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Inativar peça do acervo"
        description={`Deseja inativar a peça "${deleteTarget?.name ?? ''}"?`}
        confirmLabel="Inativar"
        danger
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
