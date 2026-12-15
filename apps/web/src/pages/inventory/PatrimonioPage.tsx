import {useQuery, useQueryClient} from '@tanstack/react-query';
import {
  FIXED_ASSET_CATEGORY_LABELS,
  FIXED_ASSET_CONSERVATION_LABELS,
  FIXED_ASSET_STATUS_META,
  formatBRL,
  type FixedAssetCategory,
  type FixedAssetConservation,
} from '@zinc/shared';
import {
  AlertTriangle,
  Building2,
  ClipboardCheck,
  Download,
  Eye,
  Pencil,
  Plus,
  QrCode,
  ScanBarcode,
  ShieldCheck,
  TrendingDown,
} from 'lucide-react';
import {useMemo, useState, type FormEvent} from 'react';
import {FixedAssetDetailModal} from '../../components/inventory/FixedAssetDetailModal.js';
import {FixedAssetFormModal} from '../../components/inventory/FixedAssetFormModal.js';
import {
  downloadAuthenticatedExport,
  downloadAuthenticatedPostFile,
  type FixedAssetInventorySessionRecord,
  type FixedAssetRecord,
  type FixedAssetsListResponse,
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

export function PatrimonioPage() {
  const {user} = useAuth();
  const {showToast} = useToast();
  const queryClient = useQueryClient();

  const canEdit = Boolean(
    user?.isOwner ||
      user?.permissions.includes('assets:edit') ||
      user?.permissions.includes('assets:adjust'),
  );
  const canAdjust = Boolean(
    user?.isOwner ||
      user?.permissions.includes('assets:adjust') ||
      user?.permissions.includes('approvals:manage'),
  );

  const [tab, setTab] = useState<'assets' | 'inventory' | 'reports'>('assets');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [formOpen, setFormOpen] = useState(false);
  const [editingAsset, setEditingAsset] = useState<FixedAssetRecord | null>(null);
  const [detailAssetId, setDetailAssetId] = useState<string | null>(null);

  // Sessão de inventário patrimonial
  const [newInvTitle, setNewInvTitle] = useState('');
  const [newInvLocation, setNewInvLocation] = useState('');
  const [newInvResponsible, setNewInvResponsible] = useState(user?.name ?? '');
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [scanCode, setScanCode] = useState('');
  const [scanLocation, setScanLocation] = useState('Balcão da Loja');
  const [scanConservation, setScanConservation] = useState<FixedAssetConservation>('BOM');
  const [approveJustification, setApproveJustification] = useState('');

  const assetsQuery = useQuery({
    queryKey: ['fixed-assets', categoryFilter, statusFilter],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (categoryFilter !== 'ALL') qs.set('category', categoryFilter);
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);
      const q = qs.toString();
      return apiFetch<FixedAssetsListResponse>(`/api/v1/fixed-assets${q ? `?${q}` : ''}`);
    },
  });

  const sessionsQuery = useQuery({
    queryKey: ['fixed-assets', 'inventory-sessions'],
    queryFn: () =>
      apiFetch<{sessions: FixedAssetInventorySessionRecord[]}>(
        '/api/v1/fixed-assets/inventory-sessions',
      ),
  });

  const selectedSessionQuery = useQuery({
    queryKey: ['fixed-assets', 'inventory-session', selectedSessionId],
    enabled: Boolean(selectedSessionId),
    queryFn: () =>
      apiFetch<{session: FixedAssetInventorySessionRecord}>(
        `/api/v1/fixed-assets/inventory-sessions/${selectedSessionId}`,
      ),
  });

  const invalidateAll = () => {
    void queryClient.invalidateQueries({queryKey: ['fixed-assets']});
    void queryClient.invalidateQueries({queryKey: ['inventory-alerts']});
  };

  const data = assetsQuery.data;
  const sessions = sessionsQuery.data?.sessions ?? [];
  const activeSession = selectedSessionQuery.data?.session ?? sessions[0] ?? null;

  const assetAlertsList = useMemo(
    () =>
      (data?.assets ?? []).flatMap((asset) =>
        (asset.alerts ?? []).map((al) => ({
          id: `${asset.id}-${al.kind}-${al.dueDate ?? ''}`,
          assetId: asset.id,
          assetCode: asset.assetCode,
          description: asset.description,
          location: asset.location,
          ...al,
        })),
      ),
    [data?.assets],
  );

  const columns: DataTableColumn<FixedAssetRecord>[] = [
    {
      key: 'assetCode',
      header: 'Código',
      accessor: (r) => r.assetCode,
      render: (r) => (
        <span className="font-mono text-xs font-bold text-slate-900 dark:text-white">
          {r.assetCode}
        </span>
      ),
    },
    {
      key: 'description',
      header: 'Bem Patrimonial',
      accessor: (r) => r.description,
      render: (r) => (
        <div className="min-w-0">
          <p className="font-semibold text-slate-900 dark:text-white">{r.description}</p>
          <p className="text-xs text-slate-500">
            {FIXED_ASSET_CATEGORY_LABELS[r.category]}
            {r.serialNumber ? ` · S/N ${r.serialNumber}` : ''}
          </p>
        </div>
      ),
    },
    {
      key: 'location',
      header: 'Local / Responsável',
      accessor: (r) => `${r.location} ${r.responsibleName ?? ''}`,
      render: (r) => (
        <div className="text-xs">
          <p className="font-semibold text-slate-800 dark:text-slate-200">{r.location}</p>
          <p className="text-slate-500">{r.responsibleName || 'Sem responsável'}</p>
        </div>
      ),
    },
    {
      key: 'acquisitionCostCents',
      header: 'Aquisição',
      align: 'right',
      accessor: (r) => r.acquisitionCostCents,
      render: (r) => (
        <span className="font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
          {formatBRL(r.acquisitionCostCents)}
        </span>
      ),
    },
    {
      key: 'bookValueCents',
      header: 'Valor Contábil',
      align: 'right',
      accessor: (r) => r.depreciation?.bookValueCents ?? 0,
      render: (r) => (
        <div className="text-right font-mono tabular-nums">
          <p className="text-xs font-bold text-slate-900 dark:text-white">
            {formatBRL(r.depreciation?.bookValueCents ?? 0)}
          </p>
          <p className="text-[11px] text-amber-700 dark:text-amber-300">
            Deprec. {formatBRL(r.depreciation?.accumulatedDepreciationCents ?? 0)}
          </p>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Situação',
      accessor: (r) => r.status,
      render: (r) => (
        <div className="flex flex-col items-start gap-1">
          <StatusBadge
            label={r.statusMeta?.label ?? r.status}
            tone={r.statusMeta?.tone ?? 'neutral'}
          />
          <span className="text-[11px] text-slate-500">
            {FIXED_ASSET_CONSERVATION_LABELS[r.conservationState] ?? r.conservationState}
          </span>
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'Ações',
      render: (r) => (
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setDetailAssetId(r.id)}
            title="Ver ficha, depreciação e movimentações"
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
          >
            <Eye className="h-3.5 w-3.5 text-violet-600" />
            Ficha
          </button>
          {canEdit && (
            <button
              type="button"
              onClick={() => {
                setEditingAsset(r);
                setFormOpen(true);
              }}
              title="Editar cadastro"
              className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 cursor-pointer"
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      ),
    },
  ];

  const handleExport = async (format: 'csv' | 'xlsx' | 'pdf') => {
    try {
      await downloadAuthenticatedExport(
        `/api/v1/fixed-assets/export?format=${format}`,
        `zinc-patrimonio.${format}`,
      );
      showToast({title: `Arquivo ${format.toUpperCase()} gerado para contador/seguradora`, tone: 'success'});
    } catch (err) {
      showToast({
        title: 'Erro ao exportar patrimônio',
        description: err instanceof Error ? err.message : 'Tente novamente.',
        tone: 'error',
      });
    }
  };

  const handleLabelsPdf = async () => {
    try {
      await downloadAuthenticatedPostFile(
        '/api/v1/fixed-assets/labels-pdf',
        {},
        'etiquetas-patrimonio-zinc.pdf',
      );
      showToast({title: 'PDF de etiquetas QR gerado', tone: 'success'});
    } catch (err) {
      showToast({
        title: 'Erro ao gerar etiquetas',
        description: err instanceof Error ? err.message : 'Tente novamente.',
        tone: 'error',
      });
    }
  };

  const handleStartSession = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const resp = await apiFetch<{session: FixedAssetInventorySessionRecord}>(
        '/api/v1/fixed-assets/inventory-sessions',
        {
          method: 'POST',
          body: {
            title: newInvTitle.trim(),
            locationFilter: newInvLocation.trim() || null,
            responsibleName: newInvResponsible.trim() || (user?.name ?? 'Equipe'),
          },
        },
      );
      setNewInvTitle('');
      setSelectedSessionId(resp.session.id);
      invalidateAll();
      showToast({title: `Conferência ${resp.session.code} iniciada`, tone: 'success'});
    } catch (err) {
      showToast({
        title: 'Erro ao iniciar conferência',
        description: err instanceof Error ? err.message : 'Tente novamente.',
        tone: 'error',
      });
    }
  };

  const handleScanAsset = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeSession) return;
    try {
      await apiFetch(`/api/v1/fixed-assets/inventory-sessions/${activeSession.id}/scan`, {
        method: 'POST',
        body: {
          scannedCode: scanCode.trim(),
          foundLocation: scanLocation.trim(),
          foundConservation: scanConservation,
        },
      });
      setScanCode('');
      setSelectedSessionId(activeSession.id);
      invalidateAll();
      showToast({title: 'Leitura registrada na conferência', tone: 'success'});
    } catch (err) {
      showToast({
        title: 'Erro na leitura patrimonial',
        description: err instanceof Error ? err.message : 'Confira o código.',
        tone: 'error',
      });
    }
  };

  const handleApproveSession = async () => {
    if (!activeSession) return;
    try {
      await apiFetch(`/api/v1/fixed-assets/inventory-sessions/${activeSession.id}/approve`, {
        method: 'POST',
        body: {justification: approveJustification.trim(), applyDivergences: true},
      });
      setApproveJustification('');
      invalidateAll();
      showToast({title: 'Inventário patrimonial aprovado e baixado com auditoria', tone: 'success'});
    } catch (err) {
      showToast({
        title: 'Não foi possível aprovar inventário',
        description: err instanceof Error ? err.message : 'Verifique justificativa e permissão.',
        tone: 'error',
      });
    }
  };

  return (
    <div className="min-w-0 space-y-4">
      <PageHeader
        kicker="Patrimônio Próprio da ZiNC Decorações & Festas"
        title="Inventário Patrimonial da Loja"
        subtitle="Controle exclusivo de bens de uso contínuo (computadores, impressoras PDV, móveis, máquinas e ferramentas) — isolado do acervo de locação e das mercadorias de venda."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleLabelsPdf}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 cursor-pointer"
            >
              <QrCode className="h-4 w-4 text-violet-600" />
              Etiquetas QR
            </button>
            <button
              type="button"
              onClick={() => handleExport('xlsx')}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 cursor-pointer"
            >
              <Download className="h-4 w-4 text-emerald-600" />
              Excel (Contador/Seguro)
            </button>
            <button
              type="button"
              onClick={() => handleExport('pdf')}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 cursor-pointer"
            >
              <Download className="h-4 w-4 text-rose-600" />
              PDF
            </button>
            {canEdit && (
              <button
                type="button"
                onClick={() => {
                  setEditingAsset(null);
                  setFormOpen(true);
                }}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-violet-600 px-4 text-xs font-semibold text-white hover:bg-violet-700 cursor-pointer"
              >
                <Plus className="h-4 w-4" />
                Novo Bem Patrimonial
              </button>
            )}
          </div>
        }
      />

      <section className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Bens Ativos na Loja"
          value={String(data?.summary?.activeCount ?? 0)}
          hint={`${data?.summary?.maintenanceCount ?? 0} em manutenção`}
          icon={Building2}
          tone="violet"
        />
        <StatCard
          label="Valor de Aquisição"
          value={formatBRL(data?.summary?.totalAcquisitionCostCents ?? 0)}
          hint="Custo histórico dos bens em uso"
          icon={ShieldCheck}
          tone="neutral"
        />
        <StatCard
          label="Depreciação Acumulada"
          value={formatBRL(data?.summary?.totalAccumulatedDepreciationCents ?? 0)}
          hint="Cálculo demonstrativo configurável"
          icon={TrendingDown}
          tone="amber"
        />
        <StatCard
          label="Valor Contábil Líquido"
          value={formatBRL(data?.summary?.totalBookValueCents ?? 0)}
          hint={`${data?.summary?.alertsCount ?? 0} alerta(s) de garantia/seguro`}
          icon={AlertTriangle}
          tone={(data?.summary?.alertsCount ?? 0) > 0 ? 'rose' : 'emerald'}
        />
      </section>

      {data?.accountingNotice && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-xs leading-relaxed text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
          {data.accountingNotice}
        </div>
      )}

      {/* Abas internas limpas */}
      <div className="flex flex-wrap gap-2 rounded-xl border border-slate-200 bg-white p-1.5 dark:border-slate-800 dark:bg-slate-900">
        {(
          [
            {id: 'assets', label: 'Bens Patrimoniais'},
            {id: 'inventory', label: 'Inventário Físico Patrimonial'},
            {id: 'reports', label: `Alertas e Relatórios (${assetAlertsList.length})`},
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`min-h-[40px] rounded-lg px-4 text-xs font-semibold transition-colors cursor-pointer ${
              tab === item.id
                ? 'bg-violet-600 text-white'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'assets' && (
        <SectionCard
          title="Cadastro de Bens Próprios"
          description="Clique em Ficha para visualizar a memória de cálculo da depreciação, movimentar entre setores ou registrar baixa autorizada."
          action={
            <div className="flex flex-wrap gap-2">
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="min-h-[38px] rounded-xl border border-slate-200 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                <option value="ALL">Todas categorias</option>
                {Object.entries(FIXED_ASSET_CATEGORY_LABELS).map(([k, lbl]) => (
                  <option key={k} value={k}>
                    {lbl}
                  </option>
                ))}
              </select>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="min-h-[38px] rounded-xl border border-slate-200 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                <option value="ALL">Todas situações</option>
                {Object.entries(FIXED_ASSET_STATUS_META).map(([k, m]) => (
                  <option key={k} value={k}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
          }
        >
          <DataTable
            data={data?.assets ?? []}
            columns={columns}
            rowKey={(r) => r.id}
            loading={assetsQuery.isLoading}
            searchPlaceholder="Buscar código BEM-0001, descrição, série, responsável ou local..."
            exportFileName="zinc-patrimonio-bens.csv"
            emptyTitle="Nenhum bem patrimonial cadastrado"
            emptyDescription="Cadastre computadores, impressoras do PDV, móveis da loja e máquinas próprias para controlar localização, garantia e depreciação."
            emptyActionLabel={canEdit ? 'Cadastrar primeiro bem' : undefined}
            onEmptyAction={
              canEdit
                ? () => {
                    setEditingAsset(null);
                    setFormOpen(true);
                  }
                : undefined
            }
          />
        </SectionCard>
      )}

      {tab === 'inventory' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <SectionCard
            title="Iniciar Conferência Física"
            description="Gere a lista esperada da loja e confira lendo código ou QR Code."
          >
            <form onSubmit={handleStartSession} className="space-y-3">
              <FormField label="Título da Conferência" required>
                <input
                  type="text"
                  required
                  value={newInvTitle}
                  onChange={(e) => setNewInvTitle(e.target.value)}
                  placeholder="Ex.: Inventário Patrimonial Trimestral"
                  className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </FormField>
              <FormField label="Filtrar por Local (opcional)">
                <input
                  type="text"
                  value={newInvLocation}
                  onChange={(e) => setNewInvLocation(e.target.value)}
                  placeholder="Ex.: Caixa 1 ou vazio para toda a loja"
                  className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </FormField>
              <FormField label="Responsável pela Conferência" required>
                <input
                  type="text"
                  required
                  value={newInvResponsible}
                  onChange={(e) => setNewInvResponsible(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </FormField>
              {canEdit && (
                <button
                  type="submit"
                  className="min-h-[42px] w-full rounded-xl bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-700 cursor-pointer"
                >
                  Iniciar conferência patrimonial
                </button>
              )}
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
                        {s.counts?.matched ?? 0}/{s.counts?.total ?? 0} conferidos
                      </p>
                    </div>
                    <StatusBadge
                      label={s.status === 'APPROVED' ? 'Aprovado' : 'Em andamento'}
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
                  ? `Conferência ${activeSession.code} — ${activeSession.title}`
                  : 'Nenhuma conferência selecionada'
              }
              description="Compare esperado × encontrado e identifique bens não encontrados, em local divergente ou sem cadastro."
            >
              {!activeSession ? (
                <p className="text-sm text-slate-500">
                  Inicie uma conferência à esquerda para começar a bipar os QR Codes patrimoniais da loja.
                </p>
              ) : (
                <div className="space-y-4">
                  {activeSession.status === 'IN_PROGRESS' && canEdit && (
                    <form
                      onSubmit={handleScanAsset}
                      className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50/80 p-4 sm:grid-cols-12 dark:border-slate-800 dark:bg-slate-950/50"
                    >
                      <div className="sm:col-span-4">
                        <FormField label="Código / QR do Bem">
                          <div className="relative">
                            <ScanBarcode className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-violet-600" />
                            <input
                              type="text"
                              required
                              value={scanCode}
                              onChange={(e) => setScanCode(e.target.value)}
                              placeholder="BEM-0001 ou ZINC-BEM:BEM-0001"
                              className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 font-mono text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                            />
                          </div>
                        </FormField>
                      </div>
                      <div className="sm:col-span-3">
                        <FormField label="Local Encontrado">
                          <input
                            type="text"
                            required
                            value={scanLocation}
                            onChange={(e) => setScanLocation(e.target.value)}
                            className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                          />
                        </FormField>
                      </div>
                      <div className="sm:col-span-3">
                        <FormField label="Estado Encontrado">
                          <select
                            value={scanConservation}
                            onChange={(e) =>
                              setScanConservation(e.target.value as FixedAssetConservation)
                            }
                            className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                          >
                            {Object.entries(FIXED_ASSET_CONSERVATION_LABELS).map(([k, lbl]) => (
                              <option key={k} value={k}>
                                {lbl}
                              </option>
                            ))}
                          </select>
                        </FormField>
                      </div>
                      <div className="flex items-end sm:col-span-2">
                        <button
                          type="submit"
                          className="min-h-[40px] w-full rounded-xl bg-violet-600 px-3 text-xs font-semibold text-white hover:bg-violet-700 cursor-pointer"
                        >
                          Bipar
                        </button>
                      </div>
                    </form>
                  )}

                  <div className="max-h-[52vh] overflow-auto rounded-xl border border-slate-200 dark:border-slate-800">
                    <table className="w-full min-w-[680px] text-left text-xs">
                      <thead className="sticky top-0 z-10 bg-slate-50 text-slate-500 dark:bg-slate-950">
                        <tr>
                          <th className="px-3 py-2.5">Código</th>
                          <th className="px-3 py-2.5">Descrição</th>
                          <th className="px-3 py-2.5">Esperado</th>
                          <th className="px-3 py-2.5">Encontrado</th>
                          <th className="px-3 py-2.5">Resultado</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                        {(activeSession.items ?? []).map((item) => {
                          const badgeMap: Record<
                            string,
                            {label: string; tone: 'success' | 'danger' | 'warning' | 'info'}
                          > = {
                            MATCHED: {label: 'Conferido OK', tone: 'success'},
                            NOT_FOUND: {label: 'Não encontrado', tone: 'danger'},
                            LOCATION_DIVERGENCE: {label: 'Local divergente', tone: 'warning'},
                            STATE_DIVERGENCE: {label: 'Estado divergente', tone: 'warning'},
                            UNREGISTERED_FOUND: {label: 'Sem cadastro', tone: 'info'},
                          };
                          const b = badgeMap[item.divergenceType] ?? badgeMap.NOT_FOUND!;
                          return (
                            <tr key={item.id}>
                              <td className="px-3 py-2.5 font-mono font-bold text-slate-900 dark:text-white">
                                {item.scannedCode}
                              </td>
                              <td className="px-3 py-2.5 text-slate-700 dark:text-slate-300">
                                {item.expectedDescription || item.resolutionNotes || '-'}
                              </td>
                              <td className="px-3 py-2.5 text-slate-600">
                                {item.expectedLocation || '-'}
                              </td>
                              <td className="px-3 py-2.5 text-slate-800 dark:text-slate-200">
                                {item.foundLocation || '-'}
                              </td>
                              <td className="px-3 py-2.5">
                                <StatusBadge label={b.label} tone={b.tone} />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {activeSession.status === 'IN_PROGRESS' && canAdjust && (
                    <div className="flex flex-wrap items-end gap-3 rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 dark:border-emerald-900/50 dark:bg-emerald-950/20">
                      <FormField
                        label="Justificativa para aprovar conferência e atualizar local/estado"
                        className="flex-1"
                      >
                        <input
                          type="text"
                          value={approveJustification}
                          onChange={(e) => setApproveJustification(e.target.value)}
                          placeholder="Ex.: Conferência concluída em balanço físico pela gerência"
                          className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                        />
                      </FormField>
                      <button
                        type="button"
                        disabled={approveJustification.trim().length < 4}
                        onClick={handleApproveSession}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                      >
                        <ClipboardCheck className="h-4 w-4" />
                        Aprovar inventário
                      </button>
                    </div>
                  )}
                </div>
              )}
            </SectionCard>
          </div>
        </div>
      )}

      {tab === 'reports' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <SectionCard
            title="Alertas de Garantia, Seguro, Revisão e Manutenção"
            description="Vencimentos em até 30 dias, revisões atrasadas e bens em manutenção."
          >
            {assetAlertsList.length === 0 ? (
              <p className="text-sm text-slate-500">
                Nenhum alerta patrimonial pendente no momento.
              </p>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {assetAlertsList.map((al) => (
                  <div key={al.id} className="flex items-center justify-between gap-3 py-3">
                    <div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">
                        {al.assetCode} — {al.description}
                      </p>
                      <p className="text-xs text-slate-500">Local: {al.location}</p>
                    </div>
                    <StatusBadge
                      label={al.title}
                      tone={
                        al.severity === 'danger'
                          ? 'danger'
                          : al.severity === 'warning'
                            ? 'warning'
                            : 'info'
                      }
                    />
                  </div>
                ))}
              </div>
            )}
          </SectionCard>

          <SectionCard
            title="Resumo por Categoria Patrimonial"
            description="Exporte em CSV, Excel ou PDF pelos botões do topo para enviar à contabilidade ou seguradora."
            action={
              <button
                type="button"
                onClick={() => handleExport('csv')}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                Exportar CSV
              </button>
            }
          >
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {Object.entries(FIXED_ASSET_CATEGORY_LABELS).map(([catKey, label]) => {
                const items = (data?.assets ?? []).filter(
                  (a) => a.category === (catKey as FixedAssetCategory) && a.status !== 'RETIRED',
                );
                const totalBook = items.reduce(
                  (acc, a) => acc + (a.depreciation?.bookValueCents ?? 0),
                  0,
                );
                return (
                  <div key={catKey} className="flex items-center justify-between py-2.5 text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      {label} ({items.length})
                    </span>
                    <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                      {formatBRL(totalBook)}
                    </span>
                  </div>
                );
              })}
            </div>
          </SectionCard>
        </div>
      )}

      <FixedAssetFormModal
        open={formOpen}
        editingAsset={editingAsset}
        suppliers={data?.metadata.suppliers ?? []}
        employees={data?.metadata.employees ?? []}
        onClose={() => setFormOpen(false)}
        onSaved={invalidateAll}
      />

      <FixedAssetDetailModal
        assetId={detailAssetId}
        canEdit={canEdit}
        canAdjust={canAdjust}
        employees={data?.metadata.employees ?? []}
        onClose={() => setDetailAssetId(null)}
        onUpdated={invalidateAll}
      />
    </div>
  );
}
