import {useQuery, useQueryClient} from '@tanstack/react-query';
import {
  calculateMarginBpsFromPrices,
  calculateSuggestedSalePriceCents,
  FISCAL_ORIGIN_OPTIONS,
  formatBRL,
  PRODUCT_UNIT_META,
  type ProductUnit,
} from '@zinc/shared';
import {
  AlertTriangle,
  Copy,
  Download,
  Edit3,
  FileSpreadsheet,
  FolderTree,
  History,
  Package,
  Percent,
  Plus,
  Printer,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {useMemo, useState, type FormEvent} from 'react';
import {BulkPriceAdjustModal} from '../../components/catalog/BulkPriceAdjustModal.js';
import {Code128BarcodeSvg} from '../../components/catalog/BarcodeAndQrPreview.js';
import {CatalogCategoriesModal} from '../../components/catalog/CatalogCategoriesModal.js';
import {CatalogImportModal} from '../../components/catalog/CatalogImportModal.js';
import {CatalogPhotoManager} from '../../components/catalog/CatalogPhotoManager.js';
import {PriceHistoryAndTurnoverModal} from '../../components/catalog/PriceHistoryAndTurnoverModal.js';
import type {
  CatalogCategoryItem,
  CatalogPhotoItem,
  ProductItem,
  ProductVariantItem,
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

interface ProductFormState {
  id: string;
  sku: string;
  name: string;
  description: string;
  categoryId: string;
  subcategoryId: string;
  brand: string;
  unit: ProductUnit;
  costCents: number;
  marginPercentText: string;
  salePriceCents: number;
  hasPromo: boolean;
  promoPriceCents: number;
  promoStartAt: string;
  promoEndAt: string;
  minStockQty: number;
  currentStockQty: number;
  storeLocation: string;
  ncm: string;
  cest: string;
  fiscalOrigin: string;
  cfop: string;
  theme: string;
  color: string;
  notes: string;
  barcodes: string[];
  variants: ProductVariantItem[];
  photos: CatalogPhotoItem[];
}

const inputCls =
  'min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white';

function createEmptyProductForm(): ProductFormState {
  return {
    id: '',
    sku: '',
    name: '',
    description: '',
    categoryId: '',
    subcategoryId: '',
    brand: '',
    unit: 'UNIDADE',
    costCents: 0,
    marginPercentText: '50',
    salePriceCents: 0,
    hasPromo: false,
    promoPriceCents: 0,
    promoStartAt: '',
    promoEndAt: '',
    minStockQty: 5,
    currentStockQty: 0,
    storeLocation: '',
    ncm: '',
    cest: '',
    fiscalOrigin: '0',
    cfop: '5102',
    theme: '',
    color: '',
    notes: '',
    barcodes: [''],
    variants: [],
    photos: [],
  };
}

function toProductForm(p: ProductItem): ProductFormState {
  return {
    id: p.id,
    sku: p.sku,
    name: p.name,
    description: p.description ?? '',
    categoryId: p.categoryId ?? '',
    subcategoryId: p.subcategoryId ?? '',
    brand: p.brand ?? '',
    unit: p.unit,
    costCents: Number.isFinite(p.costCents) ? p.costCents : 0,
    marginPercentText: ((Number.isFinite(p.marginBps) ? p.marginBps : 0) / 100)
      .toFixed(2)
      .replace('.', ','),
    salePriceCents: Number.isFinite(p.salePriceCents) ? p.salePriceCents : 0,
    hasPromo: typeof p.promoPriceCents === 'number',
    promoPriceCents: p.promoPriceCents ?? 0,
    promoStartAt: p.promoStartAt ? p.promoStartAt.slice(0, 10) : '',
    promoEndAt: p.promoEndAt ? p.promoEndAt.slice(0, 10) : '',
    minStockQty: Number.isFinite(p.minStockQty) ? p.minStockQty : 0,
    currentStockQty: Number.isFinite(p.currentStockQty) ? p.currentStockQty : 0,
    storeLocation: p.storeLocation ?? '',
    ncm: p.ncm ?? '',
    cest: p.cest ?? '',
    fiscalOrigin: p.fiscalOrigin ?? '0',
    cfop: p.cfop ?? '5102',
    theme: p.theme ?? '',
    color: p.color ?? '',
    notes: p.notes ?? '',
    barcodes: (p.barcodes ?? []).length > 0 ? (p.barcodes ?? []).map((b) => b.barcode) : [''],
    variants: (p.variants ?? []).map((v) => ({...v})),
    photos: (p.photos ?? []).map((ph) => ({...ph})),
  };
}

export function ProductsCatalogPage() {
  const {user} = useAuth();
  const {showToast} = useToast();
  const queryClient = useQueryClient();

  const canEdit = Boolean(user?.isOwner || user?.permissions.includes('catalog:edit'));

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<ProductFormState>(createEmptyProductForm);
  const [saving, setSaving] = useState(false);

  const [categoriesOpen, setCategoriesOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [bulkAdjustOpen, setBulkAdjustOpen] = useState(false);
  const [historyTab, setHistoryTab] = useState<'history' | 'reports' | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ProductItem | null>(null);

  const productsQuery = useQuery({
    queryKey: ['catalog-products', search, categoryFilter, lowStockOnly],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      if (categoryFilter !== 'ALL') qs.set('categoryId', categoryFilter);
      if (lowStockOnly) qs.set('lowStock', 'true');
      return apiFetch<{items: ProductItem[]; total: number}>(`/api/v1/catalog/products?${qs.toString()}`);
    },
  });

  const categoriesQuery = useQuery({
    queryKey: ['catalog-categories', 'PRODUCT'],
    queryFn: () =>
      apiFetch<{items: CatalogCategoryItem[]}>('/api/v1/catalog/categories?kind=PRODUCT'),
  });

  const products = productsQuery.data?.items ?? [];
  const categories = categoriesQuery.data?.items ?? [];
  const rootCategories = categories.filter((c) => !c.parentId);
  const subCategoriesForSelected = categories.filter((c) => c.parentId === form.categoryId);

  const lowStockCount = useMemo(
    () => products.filter((p) => p.currentStockQty <= p.minStockQty).length,
    [products],
  );
  const promoCount = useMemo(() => products.filter((p) => p.isPromoActive).length, [products]);
  const selectedProducts = useMemo(
    () => products.filter((p) => selectedIds.includes(p.id)),
    [products, selectedIds],
  );

  const invalidateProducts = async () => {
    await queryClient.invalidateQueries({queryKey: ['catalog-products']});
    await queryClient.invalidateQueries({queryKey: ['catalog-visual']});
  };

  const openCreate = () => {
    setForm(createEmptyProductForm());
    setFormOpen(true);
  };

  const openEdit = (item: ProductItem) => {
    setForm(toProductForm(item));
    setFormOpen(true);
  };

  const toggleSelection = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleDuplicate = async (item: ProductItem) => {
    try {
      await apiFetch(`/api/v1/catalog/products/${item.id}/duplicate`, {method: 'POST'});
      showToast({title: `Produto "${item.name}" duplicado com novo SKU`, tone: 'success'});
      await invalidateProducts();
    } catch (err) {
      showToast({
        title: 'Erro ao duplicar produto',
        description: err instanceof ApiClientError ? err.message : 'Tente novamente.',
        tone: 'error',
      });
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await apiFetch(`/api/v1/catalog/products/${deleteTarget.id}`, {method: 'DELETE'});
      showToast({title: 'Produto inativado', tone: 'info'});
      setDeleteTarget(null);
      setSelectedIds((prev) => prev.filter((id) => id !== deleteTarget.id));
      await invalidateProducts();
    } catch (err) {
      showToast({
        title: 'Erro ao inativar produto',
        description: err instanceof ApiClientError ? err.message : 'Tente novamente.',
        tone: 'error',
      });
    }
  };

  const handleExportCsv = async () => {
    try {
      const {blob, filename} = await fetchAuthenticatedFile('/api/v1/catalog/products/export');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || 'produtos-zinc-decoracoes.csv';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      showToast({
        title: 'Falha ao exportar CSV',
        description: err instanceof Error ? err.message : 'Tente novamente.',
        tone: 'error',
      });
    }
  };

  const handlePrintLabelsPdf = async (idsToPrint: string[]) => {
    if (idsToPrint.length === 0) {
      showToast({title: 'Selecione ao menos um produto para gerar etiquetas.', tone: 'warning'});
      return;
    }
    try {
      const {blob, filename} = await fetchAuthenticatedFile('/api/v1/catalog/labels/pdf', {
        method: 'POST',
        body: {
          kind: 'PRODUCT_SHELF',
          productIds: idsToPrint,
          copiesPerItem: 1,
        },
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || 'etiquetas-prateleira-zinc.pdf';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showToast({title: 'Etiquetas de prateleira geradas em PDF', tone: 'success'});
    } catch (err) {
      showToast({
        title: 'Erro ao gerar etiquetas PDF',
        description: err instanceof Error ? err.message : 'Tente novamente.',
        tone: 'error',
      });
    }
  };

  const handleCostOrMarginChange = (nextCost: number, nextMarginStr: string) => {
    const marginNum = Number(nextMarginStr.replace(',', '.'));
    const marginBps = Number.isFinite(marginNum) ? Math.round(marginNum * 100) : 0;
    const suggested = calculateSuggestedSalePriceCents(nextCost, marginBps);
    setForm((prev) => ({
      ...prev,
      costCents: nextCost,
      marginPercentText: nextMarginStr,
      salePriceCents: nextCost > 0 ? suggested : prev.salePriceCents,
    }));
  };

  const handleSalePriceChange = (nextSaleCents: number) => {
    const newBps = calculateMarginBpsFromPrices(form.costCents, nextSaleCents);
    setForm((prev) => ({
      ...prev,
      salePriceCents: nextSaleCents,
      marginPercentText: (newBps / 100).toFixed(2).replace('.', ','),
    }));
  };

  const handleSaveProduct = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const marginNum = Number(form.marginPercentText.replace(',', '.'));
      const marginBps = Number.isFinite(marginNum) ? Math.round(marginNum * 100) : 0;
      const payload = {
        sku: form.sku.trim() || null,
        name: form.name.trim(),
        description: form.description.trim() || null,
        categoryId: form.categoryId || null,
        subcategoryId: form.subcategoryId || null,
        brand: form.brand.trim() || null,
        unit: form.unit,
        costCents: form.costCents,
        marginBps,
        salePriceCents: form.salePriceCents,
        promoPriceCents: form.hasPromo ? form.promoPriceCents : null,
        promoStartAt: form.hasPromo && form.promoStartAt ? form.promoStartAt : null,
        promoEndAt: form.hasPromo && form.promoEndAt ? form.promoEndAt : null,
        minStockQty: form.minStockQty,
        currentStockQty: form.currentStockQty,
        storeLocation: form.storeLocation.trim() || null,
        ncm: form.ncm.trim() || null,
        cest: form.cest.trim() || null,
        fiscalOrigin: form.fiscalOrigin || null,
        cfop: form.cfop.trim() || null,
        theme: form.theme.trim() || null,
        color: form.color.trim() || null,
        notes: form.notes.trim() || null,
        barcodes: form.barcodes.map((b) => b.trim()).filter(Boolean),
        variants: form.variants.map((v) => ({
          ...v,
          sku: v.sku.trim(),
        })),
        photos: form.photos.map((ph) => ({caption: ph.caption ?? null, dataUrl: ph.dataUrl})),
      };

      if (form.id) {
        await apiFetch(`/api/v1/catalog/products/${form.id}`, {
          method: 'PUT',
          body: payload,
        });
        showToast({title: 'Produto atualizado', tone: 'success'});
      } else {
        await apiFetch('/api/v1/catalog/products', {
          method: 'POST',
          body: payload,
        });
        showToast({title: 'Produto cadastrado', tone: 'success'});
      }

      setFormOpen(false);
      await invalidateProducts();
    } catch (err) {
      showToast({
        title: 'Não foi possível salvar o produto',
        description: err instanceof ApiClientError ? err.message : 'Verifique os campos.',
        tone: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  const columns: DataTableColumn<ProductItem>[] = [
    {
      key: 'select',
      header: '',
      render: (row) => (
        <input
          type="checkbox"
          checked={selectedIds.includes(row.id)}
          onChange={() => toggleSelection(row.id)}
          aria-label={`Selecionar ${row.name}`}
          className="h-4 w-4 rounded border-slate-300 text-violet-600 focus:ring-violet-600 cursor-pointer"
        />
      ),
    },
    {
      key: 'product',
      header: 'Produto / SKU',
      render: (row) => {
        const photos = row.photos ?? [];
        const barcodes = row.barcodes ?? [];
        const variants = row.variants ?? [];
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
                <Package className="h-5 w-5" />
              </div>
            )}
            <div className="min-w-0">
              <p className="truncate font-semibold text-slate-900 dark:text-white">{row.name}</p>
              <p className="font-mono text-[11px] text-slate-500">
                {row.sku}
                {barcodes[0] ? ` · EAN ${barcodes[0].barcode}` : ''}
                {variants.length > 0 ? ` · ${variants.length} variação(ões)` : ''}
              </p>
            </div>
          </div>
        );
      },
    },
    {
      key: 'category',
      header: 'Categoria / Local',
      render: (row) => (
        <div className="text-xs">
          <p className="font-medium text-slate-700 dark:text-slate-200">
            {row.category?.name ?? 'Sem categoria'}
          </p>
          <p className="text-[11px] text-slate-500">{row.storeLocation || 'Sem localização'}</p>
        </div>
      ),
    },
    {
      key: 'price',
      header: 'Custo / Venda',
      align: 'right',
      render: (row) => (
        <div className="text-right font-mono tabular-nums">
          <p className="text-sm font-bold text-slate-900 dark:text-white">
            {formatBRL(row.effectivePriceCents)}
          </p>
          <p className="text-[11px] text-slate-500">
            Custo {formatBRL(row.costCents)}
            {row.isPromoActive ? ' · Promo ativa' : ''}
          </p>
        </div>
      ),
    },
    {
      key: 'stock',
      header: 'Estoque',
      align: 'center',
      render: (row) => {
        const isLow = row.currentStockQty <= row.minStockQty;
        return (
          <StatusBadge
            tone={isLow ? 'warning' : 'success'}
            label={`${row.currentStockQty} ${PRODUCT_UNIT_META[row.unit]?.short ?? 'un'}`}
          />
        );
      },
    },
    {
      key: 'actions',
      header: 'Ações',
      align: 'right',
      render: (row) => (
        <div className="flex items-center justify-end gap-1">
          <button
            type="button"
            title="Gerar etiqueta de prateleira em PDF"
            onClick={() => void handlePrintLabelsPdf([row.id])}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-violet-700 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Printer className="h-4 w-4" />
          </button>
          {canEdit && (
            <>
              <button
                type="button"
                title="Duplicar produto"
                onClick={() => void handleDuplicate(row)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-violet-700 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Copy className="h-4 w-4" />
              </button>
              <button
                type="button"
                title="Editar produto"
                onClick={() => openEdit(row)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-violet-700 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Edit3 className="h-4 w-4" />
              </button>
              <button
                type="button"
                title="Inativar produto"
                onClick={() => setDeleteTarget(row)}
                className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/60 cursor-pointer"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="min-w-0 space-y-4">
      <PageHeader
        title="Produtos de Venda"
        subtitle="Balões, descartáveis, velas, lembrancinhas e artigos de festa com múltiplos códigos de barras, variações e etiquetas de prateleira."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setHistoryTab('history')}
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
                  onClick={openCreate}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-violet-600 px-4 text-xs font-semibold text-white hover:bg-violet-700 cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  <span>Novo Produto</span>
                </button>
              </>
            )}
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
        <StatCard
          label="Produtos Ativos"
          value={String(products.length)}
          hint="Itens cadastrados para venda no balcão"
        />
        <StatCard
          label="Estoque Baixo"
          value={String(lowStockCount)}
          hint="Abaixo ou igual ao estoque mínimo"
        />
        <StatCard
          label="Em Promoção"
          value={String(promoCount)}
          hint="Preços promocionais vigentes hoje"
        />
      </div>

      <SectionCard title="Lista de Produtos" description="Filtre por nome, SKU, código de barras ou categoria.">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-1 flex-wrap items-center gap-2.5">
            <div className="relative min-w-[240px] flex-1 max-w-md">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar por nome, SKU, marca, tema ou código de barras..."
                className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white pl-10 pr-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
            >
              <option value="ALL">Todas as categorias</option>
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.parent ? `${cat.parent.name} → ` : ''}
                  {cat.name}
                </option>
              ))}
            </select>

            <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-3 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200">
              <input
                type="checkbox"
                checked={lowStockOnly}
                onChange={(e) => setLowStockOnly(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-violet-600"
              />
              <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />
              <span>Apenas estoque baixo</span>
            </label>
          </div>

          {selectedIds.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handlePrintLabelsPdf(selectedIds)}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-violet-300 bg-violet-50 px-3 text-xs font-semibold text-violet-700 hover:bg-violet-100 dark:border-violet-800 dark:bg-violet-950 dark:text-violet-300 cursor-pointer"
              >
                <Printer className="h-4 w-4" />
                <span>Etiquetas PDF ({selectedIds.length})</span>
              </button>
              {canEdit && (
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
          )}
        </div>

        <DataTable
          columns={columns}
          data={products}
          rowKey={(r) => r.id}
          loading={productsQuery.isLoading}
          emptyTitle="Nenhum produto cadastrado"
          emptyDescription="Clique em Novo Produto ou importe uma planilha CSV/Excel para começar."
        />
      </SectionCard>

      {/* Modal de Cadastro/Edição de Produto */}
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
                  {form.id ? `Editar Produto (${form.sku})` : 'Novo Produto de Venda'}
                </h2>
                <p className="text-xs text-slate-500">
                  Preencha preços, margem, códigos de barras, variações e dados fiscais.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveProduct(e)} className="mt-5 space-y-6">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-12">
                <FormField label="Nome do produto" required className="sm:col-span-6">
                  <input
                    type="text"
                    required
                    value={form.name}
                    onChange={(e) => setForm((p) => ({...p, name: e.target.value}))}
                    placeholder="Ex.: Balão Metalizado Número 1 Dourado"
                    className={inputCls}
                  />
                </FormField>

                <FormField label="SKU (vazio = automático)" className="sm:col-span-3">
                  <input
                    type="text"
                    value={form.sku}
                    onChange={(e) => setForm((p) => ({...p, sku: e.target.value.toUpperCase()}))}
                    placeholder="PRD-00001"
                    className={`${inputCls} font-mono uppercase`}
                  />
                </FormField>

                <FormField label="Unidade" className="sm:col-span-3">
                  <select
                    value={form.unit}
                    onChange={(e) => setForm((p) => ({...p, unit: e.target.value as ProductUnit}))}
                    className={inputCls}
                  >
                    {Object.entries(PRODUCT_UNIT_META).map(([key, meta]) => (
                      <option key={key} value={key}>
                        {meta.label}
                      </option>
                    ))}
                  </select>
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
                        {c.name}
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

                <FormField label="Marca / Fabricante" className="sm:col-span-4">
                  <input
                    type="text"
                    value={form.brand}
                    onChange={(e) => setForm((p) => ({...p, brand: e.target.value}))}
                    placeholder="Ex.: São Roque, Festcolor"
                    className={inputCls}
                  />
                </FormField>

                <FormField label="Tema / Linha" className="sm:col-span-4">
                  <input
                    type="text"
                    value={form.theme}
                    onChange={(e) => setForm((p) => ({...p, theme: e.target.value}))}
                    placeholder="Ex.: Jardim Encantado, Safari"
                    className={inputCls}
                  />
                </FormField>

                <FormField label="Cor predominante" className="sm:col-span-4">
                  <input
                    type="text"
                    value={form.color}
                    onChange={(e) => setForm((p) => ({...p, color: e.target.value}))}
                    placeholder="Ex.: Dourado, Lilás"
                    className={inputCls}
                  />
                </FormField>

                <FormField label="Localização na loja" className="sm:col-span-4">
                  <input
                    type="text"
                    value={form.storeLocation}
                    onChange={(e) => setForm((p) => ({...p, storeLocation: e.target.value}))}
                    placeholder="Ex.: Corredor B - Prateleira 3"
                    className={inputCls}
                  />
                </FormField>
              </div>

              {/* Preços e Estoque */}
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/50">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                  Formação de Preço e Estoque
                </h3>
                <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-12">
                  <FormField label="Preço de custo" className="sm:col-span-3">
                    <MoneyInput
                      valueCents={form.costCents}
                      onChangeCents={(v) => handleCostOrMarginChange(v, form.marginPercentText)}
                    />
                  </FormField>
                  <FormField label="Margem (%)" className="sm:col-span-2">
                    <input
                      type="text"
                      value={form.marginPercentText}
                      onChange={(e) => handleCostOrMarginChange(form.costCents, e.target.value)}
                      className={`${inputCls} font-mono tabular-nums`}
                    />
                  </FormField>
                  <FormField label="Preço de venda" required className="sm:col-span-3">
                    <MoneyInput
                      valueCents={form.salePriceCents}
                      onChangeCents={handleSalePriceChange}
                    />
                  </FormField>
                  <FormField
                    label="Estoque atual"
                    hint={form.id ? 'Ajustes de saldo via Estoque' : undefined}
                    className="sm:col-span-2"
                  >
                    <input
                      type="number"
                      min={0}
                      value={form.currentStockQty}
                      disabled={Boolean(form.id)}
                      onChange={(e) =>
                        setForm((p) => ({...p, currentStockQty: Math.max(0, Number(e.target.value) || 0)}))
                      }
                      className={`${inputCls} font-mono tabular-nums disabled:bg-slate-100 disabled:text-slate-500 dark:disabled:bg-slate-800`}
                    />
                  </FormField>
                  <FormField label="Estoque mínimo" className="sm:col-span-2">
                    <input
                      type="number"
                      min={0}
                      value={form.minStockQty}
                      onChange={(e) =>
                        setForm((p) => ({...p, minStockQty: Math.max(0, Number(e.target.value) || 0)}))
                      }
                      className={`${inputCls} font-mono tabular-nums`}
                    />
                  </FormField>

                  <div className="sm:col-span-12">
                    <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                      <input
                        type="checkbox"
                        checked={form.hasPromo}
                        onChange={(e) => setForm((p) => ({...p, hasPromo: e.target.checked}))}
                        className="h-4 w-4 rounded border-slate-300 text-violet-600"
                      />
                      <span>Definir preço promocional com período de validade</span>
                    </label>
                    {form.hasPromo && (
                      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                        <FormField label="Preço promocional">
                          <MoneyInput
                            valueCents={form.promoPriceCents}
                            onChangeCents={(v) => setForm((p) => ({...p, promoPriceCents: v}))}
                          />
                        </FormField>
                        <FormField label="Início da promoção">
                          <input
                            type="date"
                            value={form.promoStartAt}
                            onChange={(e) => setForm((p) => ({...p, promoStartAt: e.target.value}))}
                            className={inputCls}
                          />
                        </FormField>
                        <FormField label="Fim da promoção">
                          <input
                            type="date"
                            value={form.promoEndAt}
                            onChange={(e) => setForm((p) => ({...p, promoEndAt: e.target.value}))}
                            className={inputCls}
                          />
                        </FormField>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Códigos de Barras e Variações */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <div className="rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                      Códigos de Barras (EAN/GTIN)
                    </h3>
                    <button
                      type="button"
                      onClick={() => setForm((p) => ({...p, barcodes: [...p.barcodes, '']}))}
                      className="text-xs font-semibold text-violet-700 hover:underline dark:text-violet-300 cursor-pointer"
                    >
                      + Adicionar código
                    </button>
                  </div>
                  <div className="mt-3 space-y-2">
                    {form.barcodes.map((bc, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <input
                          type="text"
                          value={bc}
                          onChange={(e) => {
                            const next = [...form.barcodes];
                            next[idx] = e.target.value;
                            setForm((p) => ({...p, barcodes: next}));
                          }}
                          placeholder="Ex.: 7891234567890"
                          className={`${inputCls} font-mono`}
                        />
                        {form.barcodes.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              setForm((p) => ({
                                ...p,
                                barcodes: p.barcodes.filter((_, i) => i !== idx),
                              }))
                            }
                            className="rounded-lg p-2 text-rose-600 hover:bg-rose-50 cursor-pointer"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                  {(form.barcodes[0] || form.sku) && (
                    <div className="mt-3 flex justify-center">
                      <Code128BarcodeSvg value={form.barcodes[0] || form.sku || 'PRD-00001'} />
                    </div>
                  )}
                </div>

                <div className="rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                      Variações (Cor, Tamanho, Tema)
                    </h3>
                    <button
                      type="button"
                      onClick={() =>
                        setForm((p) => ({
                          ...p,
                          variants: [
                            ...p.variants,
                            {
                              sku: `${p.sku || 'PRD'}-V${p.variants.length + 1}`,
                              barcode: '',
                              color: '',
                              size: '',
                              modelName: '',
                              theme: '',
                              costCents: null,
                              salePriceCents: null,
                              stockQty: 0,
                              minStockQty: 0,
                            },
                          ],
                        }))
                      }
                      className="text-xs font-semibold text-violet-700 hover:underline dark:text-violet-300 cursor-pointer"
                    >
                      + Adicionar variação
                    </button>
                  </div>
                  {form.variants.length === 0 ? (
                    <p className="mt-3 text-xs text-slate-500">
                      Sem variações cadastradas. Use quando o item tiver cores ou tamanhos com SKU
                      próprio.
                    </p>
                  ) : (
                    <div className="mt-3 max-h-56 space-y-2.5 overflow-y-auto">
                      {form.variants.map((v, idx) => (
                        <div
                          key={idx}
                          className="grid grid-cols-12 gap-2 rounded-xl border border-slate-200 p-2.5 dark:border-slate-800"
                        >
                          <input
                            type="text"
                            required
                            value={v.sku}
                            onChange={(e) => {
                              const next = [...form.variants];
                              next[idx] = {...v, sku: e.target.value.toUpperCase()};
                              setForm((p) => ({...p, variants: next}));
                            }}
                            placeholder="SKU var."
                            className="col-span-4 rounded-lg border border-slate-300 px-2 py-1 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                          />
                          <input
                            type="text"
                            value={v.color ?? ''}
                            onChange={(e) => {
                              const next = [...form.variants];
                              next[idx] = {...v, color: e.target.value};
                              setForm((p) => ({...p, variants: next}));
                            }}
                            placeholder="Cor"
                            className="col-span-3 rounded-lg border border-slate-300 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-950"
                          />
                          <input
                            type="text"
                            value={v.size ?? ''}
                            onChange={(e) => {
                              const next = [...form.variants];
                              next[idx] = {...v, size: e.target.value};
                              setForm((p) => ({...p, variants: next}));
                            }}
                            placeholder="Tam."
                            className="col-span-2 rounded-lg border border-slate-300 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-950"
                          />
                          <input
                            type="number"
                            min={0}
                            value={v.stockQty}
                            onChange={(e) => {
                              const next = [...form.variants];
                              next[idx] = {...v, stockQty: Math.max(0, Number(e.target.value) || 0)};
                              setForm((p) => ({...p, variants: next}));
                            }}
                            placeholder="Qtd"
                            className="col-span-2 rounded-lg border border-slate-300 px-2 py-1 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setForm((p) => ({
                                ...p,
                                variants: p.variants.filter((_, i) => i !== idx),
                              }))
                            }
                            className="col-span-1 flex items-center justify-center text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Dados Fiscais + Fotos */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-12">
                <FormField label="NCM" className="sm:col-span-3">
                  <input
                    type="text"
                    value={form.ncm}
                    onChange={(e) => setForm((p) => ({...p, ncm: e.target.value}))}
                    placeholder="Ex.: 95059000"
                    className={`${inputCls} font-mono`}
                  />
                </FormField>
                <FormField label="CEST" className="sm:col-span-3">
                  <input
                    type="text"
                    value={form.cest}
                    onChange={(e) => setForm((p) => ({...p, cest: e.target.value}))}
                    className={`${inputCls} font-mono`}
                  />
                </FormField>
                <FormField label="CFOP padrão" className="sm:col-span-2">
                  <input
                    type="text"
                    value={form.cfop}
                    onChange={(e) => setForm((p) => ({...p, cfop: e.target.value}))}
                    className={`${inputCls} font-mono`}
                  />
                </FormField>
                <FormField label="Origem fiscal" className="sm:col-span-4">
                  <select
                    value={form.fiscalOrigin}
                    onChange={(e) => setForm((p) => ({...p, fiscalOrigin: e.target.value}))}
                    className={inputCls}
                  >
                    {FISCAL_ORIGIN_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </FormField>

                <FormField label="Descrição / Observações" className="sm:col-span-12">
                  <textarea
                    rows={2}
                    value={form.description}
                    onChange={(e) => setForm((p) => ({...p, description: e.target.value}))}
                    className="w-full rounded-xl border border-slate-300 bg-white p-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                </FormField>
              </div>

              <CatalogPhotoManager
                photos={form.photos}
                onChange={(photos) => setForm((p) => ({...p, photos}))}
              />

              <div className="flex items-center justify-end gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="min-h-[42px] rounded-xl border border-slate-200 px-4 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[42px] rounded-xl bg-violet-600 px-6 text-xs font-semibold text-white hover:bg-violet-700 disabled:opacity-60 cursor-pointer"
                >
                  {saving ? 'Salvando...' : 'Salvar Produto'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <CatalogCategoriesModal
        open={categoriesOpen}
        kind="PRODUCT"
        onClose={() => setCategoriesOpen(false)}
      />

      <CatalogImportModal
        target="products"
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={() => void invalidateProducts()}
      />

      <BulkPriceAdjustModal
        open={bulkAdjustOpen}
        itemType="PRODUCT"
        items={selectedProducts.map((p) => ({
          id: p.id,
          code: p.sku,
          name: p.name,
          currentPriceCents: p.salePriceCents,
        }))}
        onClose={() => setBulkAdjustOpen(false)}
        onSuccess={() => {
          setSelectedIds([]);
          void invalidateProducts();
        }}
      />

      <PriceHistoryAndTurnoverModal
        open={historyTab !== null}
        initialTab={historyTab ?? 'history'}
        onClose={() => setHistoryTab(null)}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Inativar produto"
        description={`Deseja inativar o produto "${deleteTarget?.name ?? ''}"? Ele sairá do PDV mantendo o histórico de vendas e preços.`}
        confirmLabel="Inativar"
        danger
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
