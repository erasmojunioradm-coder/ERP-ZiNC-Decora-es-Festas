import {useQuery, useQueryClient} from '@tanstack/react-query';
import {
  formatBRL,
  formatIsoDateBR,
  STOCK_MOVEMENT_TYPE_LABELS,
  STOCK_SCOPE_LABELS,
  type StockScope,
} from '@zinc/shared';
import {
  AlertTriangle,
  ArrowRightLeft,
  Boxes,
  CheckCircle2,
  ClipboardList,
  Download,
  FileCode2,
  Package,
  Plus,
  ScanBarcode,
  ShoppingBag,
  Sparkles,
  Upload,
} from 'lucide-react';
import {useState, type ChangeEvent, type FormEvent} from 'react';
import {useNavigate} from 'react-router-dom';
import {ConsumableFormModal} from '../../components/inventory/ConsumableFormModal.js';
import {LotFormModal} from '../../components/inventory/LotFormModal.js';
import {NfeImportModal} from '../../components/inventory/NfeImportModal.js';
import {ProductStockParamsModal} from '../../components/inventory/ProductStockParamsModal.js';
import {
  PurchaseOrderModal,
  type PurchaseOrderInitialDraft,
} from '../../components/inventory/PurchaseOrderModal.js';
import {PurchaseReceiveModal} from '../../components/inventory/PurchaseReceiveModal.js';
import {StockMovementModal} from '../../components/inventory/StockMovementModal.js';
import {
  downloadAuthenticatedExport,
  type InventoryAlertsResponse,
  type InventoryConsumableItem,
  type InventoryLotRecord,
  type InventoryOverviewResponse,
  type InventoryProductItem,
  type PurchaseOrderRecord,
  type PurchaseSuggestionItem,
  type StockInventorySessionRecord,
  type StockMovementRecord,
} from '../../components/inventory/inventory-types.js';
import {
  DataTable,
  FormField,
  PageHeader,
  SectionCard,
  StatCard,
  StatusBadge,
  useToast,
  type DataTableColumn,
} from '../../components/ui/index.js';
import {useAuth} from '../../context/AuthContext.js';
import {apiFetch} from '../../lib/api.js';

interface InventoryReportsResponse {
  abcProducts: Array<{
    id: string;
    sku: string;
    name: string;
    qty: number;
    unitCostCents: number;
    valueCents: number;
    sharePct: number;
    cumulativePct: number;
    abcClass: 'A' | 'B' | 'C';
  }>;
  lowTurnoverProducts: Array<{
    id: string;
    sku: string;
    name: string;
    qty: number;
    lastMovedAt: string | null;
  }>;
  lossAndDamageMovements: StockMovementRecord[];
}

export function EstoqueComprasPage() {
  const {user} = useAuth();
  const {showToast} = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const canAdjust = Boolean(user?.isOwner || user?.permissions.includes('inventory:adjust'));

  const [tab, setTab] = useState<
    'positions' | 'movements' | 'lots' | 'inventory' | 'purchases' | 'reports'
  >('positions');
  const [positionScope, setPositionScope] = useState<StockScope>('PRODUCT');

  // Modais
  const [consumableModalOpen, setConsumableModalOpen] = useState(false);
  const [editingConsumable, setEditingConsumable] = useState<InventoryConsumableItem | null>(null);
  const [lotModalOpen, setLotModalOpen] = useState(false);
  const [editingProductParams, setEditingProductParams] = useState<InventoryProductItem | null>(null);
  const [movementModalOpen, setMovementModalOpen] = useState(false);
  const [purchaseModalOpen, setPurchaseModalOpen] = useState(false);
  const [purchaseDraft, setPurchaseDraft] = useState<PurchaseOrderInitialDraft | null>(null);
  const [receivingOrder, setReceivingOrder] = useState<PurchaseOrderRecord | null>(null);
  const [nfeModalOpen, setNfeModalOpen] = useState(false);

  // Inventário de Estoque
  const [invScope, setInvScope] = useState<StockScope>('PRODUCT');
  const [invTitle, setInvTitle] = useState('');
  const [invLocation, setInvLocation] = useState('');
  const [invBlindCount, setInvBlindCount] = useState(true);
  const [invOpeningBalance, setInvOpeningBalance] = useState(false);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [scanCode, setScanCode] = useState('');
  const [scanQty, setScanQty] = useState(1);
  const [scanIsRecount, setScanIsRecount] = useState(false);
  const [approveJustification, setApproveJustification] = useState('');

  const overviewQuery = useQuery({
    queryKey: ['inventory', 'overview'],
    queryFn: () => apiFetch<InventoryOverviewResponse>('/api/v1/inventory/overview'),
  });

  const alertsQuery = useQuery({
    queryKey: ['inventory-alerts'],
    queryFn: () => apiFetch<InventoryAlertsResponse>('/api/v1/inventory/alerts'),
  });

  const movementsQuery = useQuery({
    queryKey: ['inventory', 'movements'],
    enabled: tab === 'movements',
    queryFn: () => apiFetch<{movements: StockMovementRecord[]}>('/api/v1/inventory/movements?limit=150'),
  });

  const sessionsQuery = useQuery({
    queryKey: ['inventory', 'sessions'],
    enabled: tab === 'inventory',
    queryFn: () => apiFetch<{sessions: StockInventorySessionRecord[]}>('/api/v1/inventory/sessions'),
  });

  const selectedSessionQuery = useQuery({
    queryKey: ['inventory', 'session', selectedSessionId],
    enabled: tab === 'inventory' && Boolean(selectedSessionId),
    queryFn: () =>
      apiFetch<{session: StockInventorySessionRecord}>(
        `/api/v1/inventory/sessions/${selectedSessionId}`,
      ),
  });

  const purchasesQuery = useQuery({
    queryKey: ['purchases'],
    enabled: tab === 'purchases',
    queryFn: () => apiFetch<{orders: PurchaseOrderRecord[]}>('/api/v1/purchases'),
  });

  const suggestionsQuery = useQuery({
    queryKey: ['purchases', 'suggestions'],
    enabled: tab === 'purchases',
    queryFn: () => apiFetch<{suggestions: PurchaseSuggestionItem[]}>('/api/v1/purchases/suggestions'),
  });

  const reportsQuery = useQuery({
    queryKey: ['inventory', 'reports'],
    enabled: tab === 'reports',
    queryFn: () => apiFetch<InventoryReportsResponse>('/api/v1/inventory/reports'),
  });

  const invalidateAll = () => {
    void queryClient.invalidateQueries({queryKey: ['inventory']});
    void queryClient.invalidateQueries({queryKey: ['inventory-alerts']});
    void queryClient.invalidateQueries({queryKey: ['purchases']});
    void queryClient.invalidateQueries({queryKey: ['fixed-assets']});
    void queryClient.invalidateQueries({queryKey: ['finance']});
  };

  const ov = overviewQuery.data;
  const alerts = alertsQuery.data;
  const sessions = sessionsQuery.data?.sessions ?? [];
  const activeSession = selectedSessionQuery.data?.session ?? sessions[0] ?? null;

  const productColumns: DataTableColumn<InventoryProductItem>[] = [
    {
      key: 'sku',
      header: 'SKU',
      accessor: (r) => r.sku,
      render: (r) => <span className="font-mono text-xs font-bold">{r.sku}</span>,
    },
    {
      key: 'name',
      header: 'Mercadoria para Venda',
      accessor: (r) => r.name,
      render: (r) => (
        <div>
          <p className="font-semibold text-slate-900 dark:text-white">{r.name}</p>
          <p className="text-xs text-slate-500">{r.storeLocation || 'Local não definido'}</p>
        </div>
      ),
    },
    {
      key: 'currentStockQty',
      header: 'Saldo Atual',
      align: 'right',
      accessor: (r) => r.currentStockQty,
      render: (r) => (
        <div className="text-right font-mono tabular-nums">
          <span className="text-sm font-bold text-slate-900 dark:text-white">
            {r.currentStockQty}
          </span>{' '}
          <span className="text-xs text-slate-500">{r.unit}</span>
        </div>
      ),
    },
    {
      key: 'minStockQty',
      header: 'Mín / Reposição',
      align: 'right',
      accessor: (r) => r.reorder?.triggerQty ?? r.minStockQty ?? 0,
      render: (r) => (
        <span className="font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300">
          Mín {r.minStockQty} · Rep {r.reorderPointQty}
        </span>
      ),
    },
    {
      key: 'stockValueCents',
      header: 'Custo em Estoque',
      align: 'right',
      accessor: (r) => r.stockValueCents,
      render: (r) => (
        <span className="font-mono text-xs font-semibold tabular-nums">
          {formatBRL(r.stockValueCents)}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      accessor: (r) => (r.reorder?.needsReorder ? 'REPOR' : 'OK'),
      render: (r) =>
        r.reorder?.needsReorder ? (
          <StatusBadge label={`Repor +${r.reorder?.suggestedOrderQty ?? 0}`} tone="warning" />
        ) : (
          <StatusBadge label="Normal" tone="success" />
        ),
    },
    {
      key: 'actions',
      header: 'Config.',
      render: (r) =>
        canAdjust ? (
          <button
            type="button"
            onClick={() => setEditingProductParams(r)}
            className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
          >
            Parâmetros
          </button>
        ) : null,
    },
  ];

  const consumableColumns: DataTableColumn<InventoryConsumableItem>[] = [
    {
      key: 'sku',
      header: 'Código',
      accessor: (r) => r.sku,
      render: (r) => <span className="font-mono text-xs font-bold">{r.sku}</span>,
    },
    {
      key: 'name',
      header: 'Material Consumível',
      accessor: (r) => r.name,
      render: (r) => (
        <div>
          <p className="font-semibold text-slate-900 dark:text-white">{r.name}</p>
          <p className="text-xs text-slate-500">
            1 {r.unit} = {r.conversionFactor} {r.usageUnit} · {r.location || 'Sem local'}
          </p>
        </div>
      ),
    },
    {
      key: 'currentStockQty',
      header: 'Saldo (Uso)',
      align: 'right',
      accessor: (r) => r.currentStockQty,
      render: (r) => (
        <span className="font-mono text-xs font-bold tabular-nums">
          {r.currentStockQty} {r.usageUnit}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Reposição',
      accessor: (r) => (r.reorder?.needsReorder ? 'REPOR' : 'OK'),
      render: (r) =>
        r.reorder?.needsReorder ? (
          <StatusBadge label="Abaixo do mínimo" tone="warning" />
        ) : (
          <StatusBadge label="Normal" tone="success" />
        ),
    },
    {
      key: 'actions',
      header: 'Ações',
      render: (r) =>
        canAdjust ? (
          <button
            type="button"
            onClick={() => {
              setEditingConsumable(r);
              setConsumableModalOpen(true);
            }}
            className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
          >
            Editar
          </button>
        ) : null,
    },
  ];

  const lotColumns: DataTableColumn<InventoryLotRecord>[] = [
    {
      key: 'lotCode',
      header: 'Lote',
      accessor: (r) => r.lotCode,
      render: (r) => <span className="font-mono text-xs font-bold">{r.lotCode}</span>,
    },
    {
      key: 'item',
      header: 'Item Vinculado',
      accessor: (r) => r.product?.name ?? r.consumable?.name ?? '',
      render: (r) => (
        <div>
          <p className="font-semibold text-slate-900 dark:text-white">
            {r.product?.name ?? r.consumable?.name ?? '-'}
          </p>
          <p className="text-xs text-slate-500">
            {r.itemScope === 'PRODUCT' ? 'Mercadoria' : 'Consumível'} ·{' '}
            {r.product?.sku ?? r.consumable?.sku}
          </p>
        </div>
      ),
    },
    {
      key: 'expiresAt',
      header: 'Validade',
      accessor: (r) => r.expiresAt ?? '',
      render: (r) => (
        <span className="font-mono text-xs tabular-nums">
          {r.expiresAt ? formatIsoDateBR(r.expiresAt) : 'Sem validade'}
        </span>
      ),
    },
    {
      key: 'remainingQty',
      header: 'Saldo Lote',
      align: 'right',
      accessor: (r) => r.remainingQty,
      render: (r) => <span className="font-mono text-xs font-bold tabular-nums">{r.remainingQty}</span>,
    },
    {
      key: 'status',
      header: 'Alerta',
      accessor: (r) => r.expiryEval?.status ?? 'VALID',
      render: (r) => {
        if (r.expiryEval?.status === 'EXPIRED') {
          return <StatusBadge label="Vencido" tone="danger" />;
        }
        if (r.expiryEval?.status === 'EXPIRING_SOON') {
          return (
            <StatusBadge
              label={`Vence em ${r.expiryEval?.daysRemaining ?? 0}d`}
              tone="warning"
            />
          );
        }
        return <StatusBadge label="Válido" tone="success" />;
      },
    },
  ];

  const handleStartStockSession = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const resp = await apiFetch<{session: StockInventorySessionRecord}>(
        '/api/v1/inventory/sessions',
        {
          method: 'POST',
          body: {
            scope: invScope,
            title: invTitle.trim(),
            locationFilter: invLocation.trim() || null,
            isBlindCount: invBlindCount,
            isOpeningBalance: invOpeningBalance,
          },
        },
      );
      setInvTitle('');
      setSelectedSessionId(resp.session.id);
      invalidateAll();
      showToast({title: `Inventário ${resp.session.code} aberto`, tone: 'success'});
    } catch (err) {
      showToast({
        title: 'Erro ao iniciar inventário',
        description: err instanceof Error ? err.message : 'Verifique os campos.',
        tone: 'error',
      });
    }
  };

  const handleScanLine = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeSession) return;
    try {
      await apiFetch(`/api/v1/inventory/sessions/${activeSession.id}/count`, {
        method: 'POST',
        body: {
          itemCode: scanCode.trim(),
          countedQty: scanQty,
          isRecount: scanIsRecount,
        },
      });
      setScanCode('');
      setSelectedSessionId(activeSession.id);
      invalidateAll();
      showToast({title: 'Contagem registrada', tone: 'success'});
    } catch (err) {
      showToast({
        title: 'Código não localizado na sessão',
        description: err instanceof Error ? err.message : 'Verifique o SKU/QR.',
        tone: 'error',
      });
    }
  };

  const handleImportCountsFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeSession) return;
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]!);
    }
    const fileBase64 = btoa(binary);
    try {
      const resp = await apiFetch<{matched: number; errors: string[]}>(
        `/api/v1/inventory/sessions/${activeSession.id}/import-counts`,
        {
          method: 'POST',
          body: {fileName: file.name, fileBase64},
        },
      );
      invalidateAll();
      showToast({
        title: `${resp.matched} contagem(ns) importada(s)`,
        description: resp.errors[0],
        tone: resp.errors.length > 0 ? 'warning' : 'success',
      });
    } catch (err) {
      showToast({
        title: 'Falha ao importar planilha de contagem',
        description: err instanceof Error ? err.message : 'Use CSV ou XLSX com colunas codigo e quantidade.',
        tone: 'error',
      });
    }
  };

  const handleApproveStockSession = async () => {
    if (!activeSession) return;
    try {
      await apiFetch(`/api/v1/inventory/sessions/${activeSession.id}/approve`, {
        method: 'POST',
        body: {justification: approveJustification.trim()},
      });
      setApproveJustification('');
      invalidateAll();
      showToast({title: 'Inventário aprovado e saldos ajustados', tone: 'success'});
    } catch (err) {
      showToast({
        title: 'Erro ao aprovar inventário',
        description: err instanceof Error ? err.message : 'Verifique permissão e justificativa.',
        tone: 'error',
      });
    }
  };

  const handleCancelOrder = async (orderId: string) => {
    try {
      await apiFetch(`/api/v1/purchases/${orderId}/cancel`, {method: 'POST'});
      invalidateAll();
      showToast({title: 'Pedido cancelado', tone: 'info'});
    } catch (err) {
      showToast({
        title: 'Não foi possível cancelar o pedido',
        description: err instanceof Error ? err.message : 'Tente novamente.',
        tone: 'error',
      });
    }
  };

  const movementColumns: DataTableColumn<StockMovementRecord>[] = [
    {
      key: 'createdAt',
      header: 'Data / Hora',
      accessor: (r) => r.createdAt,
      render: (r) => (
        <span className="font-mono text-xs tabular-nums text-slate-600">
          {new Date(r.createdAt).toLocaleString('pt-BR')}
        </span>
      ),
    },
    {
      key: 'item',
      header: 'Classe e Item',
      accessor: (r) =>
        r.product?.name ?? r.consumable?.name ?? r.rentalUnit?.rentalModel.name ?? '',
      render: (r) => {
        const name =
          r.product?.name ??
          r.consumable?.name ??
          (r.rentalUnit ? `${r.rentalUnit.rentalModel.name} (${r.rentalUnit.assetCode})` : '-');
        const sku = r.product?.sku ?? r.consumable?.sku ?? r.rentalUnit?.assetCode ?? '';
        return (
          <div>
            <p className="font-semibold text-slate-900 dark:text-white">{name}</p>
            <p className="font-mono text-[11px] text-slate-500">
              {r.itemScope} · {sku}
              {r.lot ? ` · Lote ${r.lot.lotCode}` : ''}
            </p>
          </div>
        );
      },
    },
    {
      key: 'movementType',
      header: 'Movimentação',
      accessor: (r) => r.movementType,
      render: (r) => (
        <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
          {STOCK_MOVEMENT_TYPE_LABELS[r.movementType] ?? r.movementType}
        </span>
      ),
    },
    {
      key: 'quantityDelta',
      header: 'Variação / Saldo',
      align: 'right',
      accessor: (r) => r.quantityDelta,
      render: (r) => (
        <div className="text-right font-mono tabular-nums">
          <span
            className={`text-xs font-bold ${
              r.quantityDelta > 0
                ? 'text-emerald-700 dark:text-emerald-300'
                : r.quantityDelta < 0
                  ? 'text-rose-700 dark:text-rose-300'
                  : 'text-slate-600'
            }`}
          >
            {r.quantityDelta > 0 ? `+${r.quantityDelta}` : r.quantityDelta}
          </span>
          <p className="text-[11px] text-slate-500">Saldo: {r.balanceAfter}</p>
        </div>
      ),
    },
    {
      key: 'reason',
      header: 'Motivo / Usuário',
      accessor: (r) => `${r.reason} ${r.actorName}`,
      render: (r) => (
        <div className="text-xs">
          <p className="text-slate-800 dark:text-slate-200">{r.reason}</p>
          <p className="text-slate-500">
            {r.actorName}
            {r.documentRef ? ` · Doc ${r.documentRef}` : ''}
          </p>
        </div>
      ),
    },
  ];

  const handleExportInventory = async (scope: StockScope, format: 'csv' | 'xlsx' | 'pdf') => {
    try {
      await downloadAuthenticatedExport(
        `/api/v1/inventory/reports/export?scope=${scope}&format=${format}`,
        `zinc-estoque-${scope.toLowerCase()}.${format}`,
      );
      showToast({title: `Relatório ${format.toUpperCase()} exportado`, tone: 'success'});
    } catch (err) {
      showToast({
        title: 'Falha ao exportar relatório',
        description: err instanceof Error ? err.message : 'Tente novamente.',
        tone: 'error',
      });
    }
  };

  return (
    <div className="min-w-0 space-y-4">
      <PageHeader
        kicker="Separação rigorosa por classe · ZiNC Decorações & Festas"
        title="Estoque, Lotes, Contagem e Compras"
        subtitle="Mercadorias para venda, acervo de locação e materiais consumíveis controlados em livros separados — sem misturar com o patrimônio próprio da loja."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setMovementModalOpen(true)}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 cursor-pointer"
            >
              <ArrowRightLeft className="h-4 w-4 text-violet-600" />
              Movimentar Estoque
            </button>
            {canAdjust && (
              <>
                <button
                  type="button"
                  onClick={() => setNfeModalOpen(true)}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 cursor-pointer"
                >
                  <FileCode2 className="h-4 w-4 text-emerald-600" />
                  Importar XML NF-e
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPurchaseDraft(null);
                    setPurchaseModalOpen(true);
                  }}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-violet-600 px-4 text-xs font-semibold text-white hover:bg-violet-700 cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  Nova Compra
                </button>
              </>
            )}
          </div>
        }
      />

      {/* Cartões separados por classe */}
      <section className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Mercadorias p/ Venda"
          value={String(ov?.summary?.productUnitsTotal ?? 0)}
          hint={`${ov?.summary?.productSkusCount ?? 0} SKU(s) · ${formatBRL(ov?.summary?.productValueCents ?? 0)}`}
          icon={Package}
          tone="violet"
        />
        <StatCard
          label="Acervo Físico Locação"
          value={String(ov?.summary?.rentalUnitsTotal ?? 0)}
          hint={`${ov?.summary?.rentalModelsCount ?? 0} modelo(s) rastreados por QR`}
          icon={Sparkles}
          tone="neutral"
        />
        <StatCard
          label="Consumíveis (Unid. Uso)"
          value={String(ov?.summary?.consumableUnitsTotal ?? 0)}
          hint={`${ov?.summary?.consumableSkusCount ?? 0} insumo(s) de produção`}
          icon={Boxes}
          tone="emerald"
        />
        <StatCard
          label="Alertas de Reposição/Validade"
          value={String((alerts?.totals?.lowStockCount ?? 0) + (alerts?.totals?.lotAlertsCount ?? 0))}
          hint={`${ov?.summary?.fixedAssetsIsolatedCount ?? 0} bem(ns) de uso próprio isolados em Patrimônio`}
          icon={AlertTriangle}
          tone={(alerts?.totals?.totalAlerts ?? 0) > 0 ? 'amber' : 'emerald'}
          onClick={() => navigate('/patrimonio')}
        />
      </section>

      {/* Navegação das sub-abas */}
      <div className="flex flex-wrap gap-1.5 rounded-xl border border-slate-200 bg-white p-1.5 dark:border-slate-800 dark:bg-slate-900">
        {(
          [
            {id: 'positions', label: 'Posição Separada'},
            {id: 'movements', label: 'Movimentações'},
            {id: 'lots', label: 'Lotes e Validade'},
            {id: 'inventory', label: 'Inventário e Contagem'},
            {id: 'purchases', label: 'Compras e NF-e'},
            {id: 'reports', label: 'Relatórios e Curva ABC'},
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`min-h-[40px] rounded-lg px-3.5 text-xs font-semibold transition-colors cursor-pointer ${
              tab === item.id
                ? 'bg-violet-600 text-white'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* 1. POSIÇÃO SEPARADA */}
      {tab === 'positions' && (
        <SectionCard
          title={STOCK_SCOPE_LABELS[positionScope]}
          description="Saldos calculados pelas movimentações auditadas. Selecione a classe ao lado."
          action={
            <div className="flex flex-wrap items-center gap-2">
              {(Object.keys(STOCK_SCOPE_LABELS) as StockScope[]).map((sc) => (
                <button
                  key={sc}
                  type="button"
                  onClick={() => setPositionScope(sc)}
                  className={`min-h-[36px] rounded-lg border px-3 text-xs font-semibold cursor-pointer ${
                    positionScope === sc
                      ? 'border-violet-600 bg-violet-50 text-violet-700 dark:bg-violet-950/40 dark:text-violet-300'
                      : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                  }`}
                >
                  {sc === 'PRODUCT'
                    ? 'Mercadorias'
                    : sc === 'RENTAL_ACERVO'
                      ? 'Acervo Locação'
                      : 'Consumíveis'}
                </button>
              ))}
              {positionScope === 'CONSUMABLE' && canAdjust && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingConsumable(null);
                    setConsumableModalOpen(true);
                  }}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-violet-600 px-3 text-xs font-semibold text-white hover:bg-violet-700 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Novo Consumível
                </button>
              )}
            </div>
          }
        >
          {positionScope === 'PRODUCT' && (
            <DataTable
              data={ov?.products ?? []}
              columns={productColumns}
              rowKey={(r) => r.id}
              loading={overviewQuery.isLoading}
              searchPlaceholder="Buscar SKU, mercadoria ou corredor..."
              exportFileName="zinc-estoque-mercadorias.csv"
            />
          )}

          {positionScope === 'CONSUMABLE' && (
            <DataTable
              data={ov?.consumables ?? []}
              columns={consumableColumns}
              rowKey={(r) => r.id}
              loading={overviewQuery.isLoading}
              searchPlaceholder="Buscar material consumível ou embalagem..."
              exportFileName="zinc-estoque-consumiveis.csv"
              emptyTitle="Nenhum material consumível cadastrado"
              emptyDescription="Cadastre balões de produção, fitas, embalagens, cola quente e insumos com conversão automática de embalagem."
              emptyActionLabel={canAdjust ? 'Cadastrar consumível' : undefined}
              onEmptyAction={
                canAdjust
                  ? () => {
                      setEditingConsumable(null);
                      setConsumableModalOpen(true);
                    }
                  : undefined
              }
            />
          )}

          {positionScope === 'RENTAL_ACERVO' && (
            <div className="space-y-4">
              {(ov?.rentalModels ?? []).length === 0 ? (
                <p className="text-sm text-slate-500">
                  Nenhum modelo de acervo cadastrado ainda em Cadastros → Acervo para Locação.
                </p>
              ) : (
                <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                  {(ov?.rentalModels ?? []).map((rm) => (
                    <div key={rm.id} className="space-y-2 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-sm font-bold text-slate-900 dark:text-white">
                            {rm.code} — {rm.name}
                          </p>
                          <p className="text-xs text-slate-500">{rm.categoryName}</p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <StatusBadge label={`${rm.availableCount} Disponível(is)`} tone="success" />
                          {rm.rentedCount > 0 && (
                            <StatusBadge label={`${rm.rentedCount} Alugada(s)`} tone="info" />
                          )}
                          {rm.maintenanceOrCleaningCount > 0 && (
                            <StatusBadge
                              label={`${rm.maintenanceOrCleaningCount} Manut./Limpeza`}
                              tone="warning"
                            />
                          )}
                        </div>
                      </div>
                      {(rm.units ?? []).length > 0 && (
                        <div className="flex flex-wrap gap-2 pt-1">
                          {(rm.units ?? []).map((u) => (
                            <span
                              key={u.id}
                              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-[11px] text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300"
                            >
                              {u.assetCode} ({u.status})
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </SectionCard>
      )}

      {/* 2. MOVIMENTAÇÕES */}
      {tab === 'movements' && (
        <SectionCard
          title="Livro-Razão de Movimentações de Estoque"
          description="Entradas, saídas, transferências internas, perdas, avarias, devoluções, manutenções e saldo inicial."
          action={
            <button
              type="button"
              onClick={() => setMovementModalOpen(true)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-violet-600 px-3.5 text-xs font-semibold text-white hover:bg-violet-700 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              Registrar movimentação
            </button>
          }
        >
          <DataTable
            data={movementsQuery.data?.movements ?? []}
            columns={movementColumns}
            rowKey={(r) => r.id}
            loading={movementsQuery.isLoading}
            searchPlaceholder="Buscar por item, motivo, usuário ou nota fiscal..."
            exportFileName="zinc-movimentacoes-estoque.csv"
          />
        </SectionCard>
      )}

      {/* 3. LOTES E VALIDADE */}
      {tab === 'lots' && (
        <SectionCard
          title="Lotes e Controle de Validade"
          description="Rastreamento de validade para descartáveis, tintas, fitas adesivas, doces, velas e insumos."
          action={
            canAdjust ? (
              <button
                type="button"
                onClick={() => setLotModalOpen(true)}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-violet-600 px-3.5 text-xs font-semibold text-white hover:bg-violet-700 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                Novo Lote
              </button>
            ) : null
          }
        >
          <DataTable
            data={ov?.lots ?? []}
            columns={lotColumns}
            rowKey={(r) => r.id}
            searchPlaceholder="Buscar código do lote ou item..."
            exportFileName="zinc-lotes-validade.csv"
            emptyTitle="Nenhum lote ativo registrado"
            emptyDescription="Cadastre lotes de entrada para acompanhar datas de validade e receber alertas antes do vencimento."
          />
        </SectionCard>
      )}

      {/* 4. INVENTÁRIO E CONTAGEM */}
      {tab === 'inventory' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <SectionCard
            title="Nova Contagem / Inventário"
            description="Suporta contagem cega, filtro por corredor, recontagem, importação CSV/XLSX e primeiro saldo inicial."
          >
            <form onSubmit={handleStartStockSession} className="space-y-3">
              <FormField label="Classe Separada do Inventário">
                <select
                  value={invScope}
                  onChange={(e) => setInvScope(e.target.value as StockScope)}
                  className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                >
                  <option value="PRODUCT">Mercadorias para Venda</option>
                  <option value="RENTAL_ACERVO">Acervo Físico de Locação</option>
                  <option value="CONSUMABLE">Materiais Consumíveis</option>
                </select>
              </FormField>
              <FormField label="Título da Contagem" required>
                <input
                  type="text"
                  required
                  value={invTitle}
                  onChange={(e) => setInvTitle(e.target.value)}
                  placeholder="Ex.: Balanço Mensal Corredor A"
                  className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </FormField>
              <FormField label="Filtro por Local / Corredor (opcional)">
                <input
                  type="text"
                  value={invLocation}
                  onChange={(e) => setInvLocation(e.target.value)}
                  placeholder="Deixe vazio para todos os locais"
                  className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </FormField>
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={invBlindCount}
                  onChange={(e) => setInvBlindCount(e.target.checked)}
                />
                Contagem cega (oculta saldo esperado durante bipagem)
              </label>
              {canAdjust && (
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={invOpeningBalance}
                    onChange={(e) => setInvOpeningBalance(e.target.checked)}
                  />
                  Primeiro inventário de implantação (Saldo Inicial)
                </label>
              )}
              <button
                type="submit"
                className="min-h-[42px] w-full rounded-xl bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-700 cursor-pointer"
              >
                Abrir sessão de contagem
              </button>
            </form>

            {sessions.length > 0 && (
              <div className="mt-5 space-y-2 border-t border-slate-200 pt-4 dark:border-slate-800">
                <p className="text-xs font-bold text-slate-500 uppercase">Sessões recentes</p>
                {sessions.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setSelectedSessionId(s.id)}
                    className={`flex w-full items-center justify-between rounded-xl border px-3 py-2.5 text-left text-xs cursor-pointer ${
                      activeSession?.id === s.id
                        ? 'border-violet-500 bg-violet-50/70 dark:bg-violet-950/30'
                        : 'border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div>
                      <p className="font-bold text-slate-900 dark:text-white">
                        {s.code} · {s.title}
                      </p>
                      <p className="text-slate-500">
                        {STOCK_SCOPE_LABELS[s.scope] ?? s.scope} · {s.summary?.countedCount ?? 0}/
                        {s.summary?.totalLines ?? 0}
                      </p>
                    </div>
                    <StatusBadge
                      label={
                        s.status === 'APPROVED'
                          ? 'Aprovado'
                          : s.status === 'PENDING_APPROVAL'
                            ? 'Aguardando aprov.'
                            : 'Em contagem'
                      }
                      tone={s.status === 'APPROVED' ? 'success' : 'info'}
                    />
                  </button>
                ))}
              </div>
            )}
          </SectionCard>

          <div className="min-w-0 lg:col-span-2">
            <SectionCard
              title={
                activeSession
                  ? `${activeSession.code} — ${activeSession.title}`
                  : 'Nenhuma sessão selecionada'
              }
              description={
                activeSession
                  ? 'Peças alugadas, em limpeza ou manutenção nunca são liberadas automaticamente pela contagem física.'
                  : 'Crie ou selecione uma sessão ao lado.'
              }
              action={
                activeSession && activeSession.status !== 'APPROVED' ? (
                  <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200">
                    <Upload className="h-3.5 w-3.5 text-violet-600" />
                    Importar CSV/XLSX
                    <input
                      type="file"
                      accept=".csv,.xlsx"
                      className="sr-only"
                      onChange={handleImportCountsFile}
                    />
                  </label>
                ) : null
              }
            >
              {!activeSession ? (
                <p className="text-sm text-slate-500">
                  Abra uma contagem de mercadorias, acervo de locação ou consumíveis para começar.
                </p>
              ) : (
                <div className="space-y-4">
                  {activeSession.status !== 'APPROVED' && (
                    <form
                      onSubmit={handleScanLine}
                      className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 sm:grid-cols-12 dark:border-slate-800 dark:bg-slate-950/50"
                    >
                      <div className="sm:col-span-5">
                        <FormField label="Código SKU / EAN / QR do Acervo">
                          <div className="relative">
                            <ScanBarcode className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-violet-600" />
                            <input
                              type="text"
                              required
                              value={scanCode}
                              onChange={(e) => setScanCode(e.target.value)}
                              placeholder="SKU, EAN ou ZINC-PAT:..."
                              className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 font-mono text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                            />
                          </div>
                        </FormField>
                      </div>
                      <div className="sm:col-span-2">
                        <FormField label="Qtd. Contada">
                          <input
                            type="number"
                            min={0}
                            required
                            value={scanQty}
                            onChange={(e) => setScanQty(Math.max(0, Number(e.target.value) || 0))}
                            className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs tabular-nums dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                          />
                        </FormField>
                      </div>
                      <div className="flex items-end pb-2 sm:col-span-3">
                        <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                          <input
                            type="checkbox"
                            checked={scanIsRecount}
                            onChange={(e) => setScanIsRecount(e.target.checked)}
                          />
                          Marcar como recontagem
                        </label>
                      </div>
                      <div className="flex items-end sm:col-span-2">
                        <button
                          type="submit"
                          className="min-h-[40px] w-full rounded-xl bg-violet-600 px-3 text-xs font-semibold text-white hover:bg-violet-700 cursor-pointer"
                        >
                          Lançar
                        </button>
                      </div>
                    </form>
                  )}

                  <div className="max-h-[52vh] overflow-auto rounded-xl border border-slate-200 dark:border-slate-800">
                    <table className="w-full min-w-[680px] text-left text-xs">
                      <thead className="sticky top-0 z-10 bg-slate-50 text-slate-500 dark:bg-slate-950">
                        <tr>
                          <th className="px-3 py-2.5">Código</th>
                          <th className="px-3 py-2.5">Item</th>
                          <th className="px-3 py-2.5 text-right">Esperado</th>
                          <th className="px-3 py-2.5 text-right">Contado</th>
                          <th className="px-3 py-2.5 text-right">Diferença</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                        {(activeSession.lines ?? []).map((line) => (
                          <tr key={line.id}>
                            <td className="px-3 py-2.5 font-mono font-bold text-slate-900 dark:text-white">
                              {line.itemCode}
                            </td>
                            <td className="px-3 py-2.5">
                              <p className="font-medium text-slate-800 dark:text-slate-200">
                                {line.itemName}
                              </p>
                              {line.rentalBlockReason && (
                                <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                                  {line.rentalBlockReason}
                                </p>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                              {line.expectedQty === null ? 'Oculto (Cega)' : line.expectedQty}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono font-bold tabular-nums">
                              {line.recountQty ?? line.countedQty ?? '-'}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                              {line.divergenceQty === null ? '-' : line.divergenceQty}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {activeSession.status !== 'APPROVED' && canAdjust && (
                    <div className="flex flex-wrap items-end gap-3 rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 dark:border-emerald-900/50 dark:bg-emerald-950/20">
                      <FormField
                        label="Justificativa obrigatória para aprovar e gerar ajustes no estoque"
                        className="flex-1"
                      >
                        <input
                          type="text"
                          value={approveJustification}
                          onChange={(e) => setApproveJustification(e.target.value)}
                          placeholder="Ex.: Inventário periódico conferido e aprovado"
                          className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                        />
                      </FormField>
                      <button
                        type="button"
                        disabled={approveJustification.trim().length < 4}
                        onClick={handleApproveStockSession}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                      >
                        <CheckCircle2 className="h-4 w-4" />
                        Aprovar e ajustar estoque
                      </button>
                    </div>
                  )}
                </div>
              )}
            </SectionCard>
          </div>
        </div>
      )}

      {/* 5. COMPRAS E NF-E */}
      {tab === 'purchases' && (
        <div className="space-y-6">
          {(suggestionsQuery.data?.suggestions ?? []).length > 0 && (
            <SectionCard
              title="Sugestões Automáticas de Reposição (Estoque Mínimo)"
              description="Itens abaixo do ponto de reposição com sugestão calculada pelo estoque alvo."
            >
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {(suggestionsQuery.data?.suggestions ?? []).map((sug) => (
                  <div
                    key={sug.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs"
                  >
                    <div>
                      <p className="font-bold text-slate-900 dark:text-white">
                        {sug.sku} — {sug.name}
                      </p>
                      <p className="text-slate-500">
                        Saldo: {sug.currentQty} · Gatilho: {sug.triggerQty} · Sugestão:{' '}
                        {sug.suggestedOrderQty} {sug.unit} (est. {formatBRL(sug.estimatedTotalCents)})
                      </p>
                    </div>
                    {canAdjust && (
                      <button
                        type="button"
                        onClick={() => {
                          setPurchaseDraft({
                            supplierId: sug.preferredSupplierId ?? '',
                            supplierName: sug.preferredSupplierName ?? '',
                            classification: sug.classification,
                            items: [
                              {
                                classification: sug.classification,
                                productId: sug.classification === 'RESALE_PRODUCT' ? sug.id : '',
                                consumableId: sug.classification === 'CONSUMABLE' ? sug.id : '',
                                description: sug.name,
                                skuOrCode: sug.sku,
                                unit: sug.unit,
                                orderedQty: sug.suggestedOrderQty,
                                unitCostCents: sug.unitCostCents,
                                targetLocation: sug.location ?? 'Depósito Loja',
                              },
                            ],
                          });
                          setPurchaseModalOpen(true);
                        }}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-violet-600 px-3 text-xs font-semibold text-white hover:bg-violet-700 cursor-pointer"
                      >
                        <ShoppingBag className="h-3.5 w-3.5" />
                        Gerar Pedido
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </SectionCard>
          )}

          <SectionCard
            title="Pedidos de Compra e Recebimentos"
            description="Classifique cada compra para direcionar automaticamente ao estoque certo, gerar peças QR de locação, bens patrimoniais ou apenas despesa financeira."
            action={
              canAdjust ? (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setNfeModalOpen(true)}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
                  >
                    <FileCode2 className="h-4 w-4 text-emerald-600" />
                    Importar XML NF-e
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPurchaseDraft(null);
                      setPurchaseModalOpen(true);
                    }}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-violet-600 px-3.5 text-xs font-semibold text-white hover:bg-violet-700 cursor-pointer"
                  >
                    <Plus className="h-4 w-4" />
                    Novo Pedido
                  </button>
                </div>
              ) : null
            }
          >
            {(purchasesQuery.data?.orders ?? []).length === 0 ? (
              <p className="text-sm text-slate-500">Nenhum pedido de compra registrado até o momento.</p>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {(purchasesQuery.data?.orders ?? []).map((order) => (
                  <div
                    key={order.id}
                    className="flex flex-wrap items-center justify-between gap-4 py-4"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-slate-900 dark:text-white">
                          {order.code}
                        </span>
                        <span className="text-sm font-bold text-slate-900 dark:text-white">
                          {order.supplierName}
                        </span>
                        <StatusBadge
                          label={order.statusMeta?.label ?? order.status}
                          tone={order.statusMeta?.tone ?? 'neutral'}
                        />
                        <StatusBadge
                          label={order.classificationMeta?.shortLabel ?? order.classification}
                          tone="neutral"
                        />
                      </div>
                      <p className="text-xs text-slate-500">
                        Pedido em {formatIsoDateBR(order.orderDate)} · {(order.items ?? []).length} item(ns) ·
                        Total <strong className="font-mono tabular-nums">{formatBRL(order.totalCents)}</strong>
                        {order.nfeNumber ? ` · NF ${order.nfeNumber}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {canAdjust &&
                        order.status !== 'RECEIVED' &&
                        order.status !== 'CANCELLED' && (
                          <>
                            <button
                              type="button"
                              onClick={() => setReceivingOrder(order)}
                              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                            >
                              <ClipboardList className="h-3.5 w-3.5" />
                              Receber
                            </button>
                            {order.status === 'ORDERED' || order.status === 'DRAFT' ? (
                              <button
                                type="button"
                                onClick={() => handleCancelOrder(order.id)}
                                className="min-h-[38px] rounded-xl border border-rose-200 px-3 text-xs font-semibold text-rose-700 hover:bg-rose-50 cursor-pointer"
                              >
                                Cancelar
                              </button>
                            ) : null}
                          </>
                        )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </SectionCard>
        </div>
      )}

      {/* 6. RELATÓRIOS E CURVA ABC */}
      {tab === 'reports' && (
        <div className="space-y-6">
          <SectionCard
            title="Exportação de Posição Separada por Classe"
            description="Gere planilhas CSV, Excel ou relatórios PDF separados entre mercadorias, acervo de locação e consumíveis."
          >
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {(['PRODUCT', 'RENTAL_ACERVO', 'CONSUMABLE'] as StockScope[]).map((sc) => (
                <div
                  key={sc}
                  className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/40"
                >
                  <p className="text-sm font-bold text-slate-900 dark:text-white">
                    {STOCK_SCOPE_LABELS[sc]}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {(['csv', 'xlsx', 'pdf'] as const).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() => handleExportInventory(sc, fmt)}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 cursor-pointer"
                      >
                        <Download className="h-3 w-3" />
                        {fmt.toUpperCase()}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </SectionCard>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <SectionCard
              title="Curva ABC de Mercadorias para Venda"
              description="Classificação por valor imobilizado (A até 80%, B até 95%, C acima de 95%)."
            >
              {(reportsQuery.data?.abcProducts ?? []).length === 0 ? (
                <p className="text-xs text-slate-500">Nenhuma mercadoria para analisar.</p>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {(reportsQuery.data?.abcProducts ?? []).slice(0, 15).map((item) => (
                    <div key={item.id} className="flex items-center justify-between py-2.5 text-xs">
                      <div>
                        <p className="font-semibold text-slate-900 dark:text-white">
                          {item.sku} — {item.name}
                        </p>
                        <p className="text-slate-500">
                          Qtd: {item.qty} · Participação: {item.sharePct}% (Acum. {item.cumulativePct}%)
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-mono font-bold tabular-nums">
                          {formatBRL(item.valueCents)}
                        </span>
                        <StatusBadge
                          label={`Classe ${item.abcClass}`}
                          tone={
                            item.abcClass === 'A'
                              ? 'success'
                              : item.abcClass === 'B'
                                ? 'info'
                                : 'neutral'
                          }
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </SectionCard>

            <SectionCard
              title="Perdas, Avarias e Baixo Giro"
              description="Ocorrências de perda/quebra registradas e mercadorias sem movimentação recente (>30 dias)."
            >
              <div className="space-y-4">
                <div>
                  <p className="mb-2 text-xs font-bold text-slate-500 uppercase">
                    Perdas e Avarias ({(reportsQuery.data?.lossAndDamageMovements ?? []).length})
                  </p>
                  {(reportsQuery.data?.lossAndDamageMovements ?? []).length === 0 ? (
                    <p className="text-xs text-slate-500">Nenhuma perda ou avaria registrada.</p>
                  ) : (
                    <div className="space-y-1.5 text-xs">
                      {(reportsQuery.data?.lossAndDamageMovements ?? []).slice(0, 8).map((m) => (
                        <div key={m.id} className="flex justify-between gap-2">
                          <span className="truncate text-slate-800 dark:text-slate-200">
                            {m.product?.name ?? m.consumable?.name ?? m.rentalUnit?.assetCode} ·{' '}
                            {m.reason}
                          </span>
                          <span className="font-mono font-bold text-rose-600 tabular-nums">
                            {m.quantityDelta}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="border-t border-slate-200 pt-3 dark:border-slate-800">
                  <p className="mb-2 text-xs font-bold text-slate-500 uppercase">
                    Itens com Baixo Giro ({(reportsQuery.data?.lowTurnoverProducts ?? []).length})
                  </p>
                  {(reportsQuery.data?.lowTurnoverProducts ?? []).length === 0 ? (
                    <p className="text-xs text-slate-500">Nenhum item parado acima de 30 dias.</p>
                  ) : (
                    <div className="space-y-1.5 text-xs">
                      {(reportsQuery.data?.lowTurnoverProducts ?? []).slice(0, 8).map((item) => (
                        <div key={item.id} className="flex justify-between gap-2">
                          <span>
                            {item.sku} — {item.name}
                          </span>
                          <span className="font-mono tabular-nums text-slate-600">
                            {item.qty} un.
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </SectionCard>
          </div>
        </div>
      )}

      {/* Modais */}
      <ConsumableFormModal
        open={consumableModalOpen}
        editingItem={editingConsumable}
        suppliers={ov?.suppliers ?? []}
        onClose={() => setConsumableModalOpen(false)}
        onSaved={invalidateAll}
      />

      <LotFormModal
        open={lotModalOpen}
        products={ov?.products ?? []}
        consumables={ov?.consumables ?? []}
        onClose={() => setLotModalOpen(false)}
        onSaved={invalidateAll}
      />

      <ProductStockParamsModal
        product={editingProductParams}
        onClose={() => setEditingProductParams(null)}
        onSaved={invalidateAll}
      />

      <StockMovementModal
        open={movementModalOpen}
        canAdjust={canAdjust}
        products={ov?.products ?? []}
        consumables={ov?.consumables ?? []}
        rentalModels={ov?.rentalModels ?? []}
        lots={ov?.lots ?? []}
        onClose={() => setMovementModalOpen(false)}
        onSaved={invalidateAll}
      />

      <PurchaseOrderModal
        open={purchaseModalOpen}
        initialDraft={purchaseDraft}
        suppliers={ov?.suppliers ?? []}
        products={ov?.products ?? []}
        consumables={ov?.consumables ?? []}
        rentalModels={ov?.rentalModels ?? []}
        onClose={() => setPurchaseModalOpen(false)}
        onSaved={invalidateAll}
      />

      <PurchaseReceiveModal
        order={receivingOrder}
        onClose={() => setReceivingOrder(null)}
        onReceived={invalidateAll}
      />

      <NfeImportModal
        open={nfeModalOpen}
        onClose={() => setNfeModalOpen(false)}
        onConvertToOrder={(draft) => {
          setPurchaseDraft(draft);
          setPurchaseModalOpen(true);
        }}
      />
    </div>
  );
}
