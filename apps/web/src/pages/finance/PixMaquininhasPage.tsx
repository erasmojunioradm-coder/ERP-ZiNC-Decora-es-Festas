import {useQuery, useQueryClient} from '@tanstack/react-query';
import {
  calculateCardTerminalFee,
  FISCAL_ENVIRONMENT_LABELS,
  FISCAL_MODEL_LABELS,
  FISCAL_STATUS_META,
  formatBRL,
  formatBpsPercent,
  formatDateTimeBR,
  formatFiscalAccessKey,
  formatIsoDateBR,
  maskPixKey,
  PIX_CHARGE_STATUS_META,
  PIX_KEY_TYPE_LABELS,
  todayIsoDateSP,
  type FiscalDocumentModel,
  type FiscalEnvironment,
  type PixKeyType,
} from '@zinc/shared';
import {
  CheckCircle2,
  Code2,
  Copy,
  CreditCard,
  Download,
  FileText,
  Landmark,
  Pencil,
  Plus,
  QrCode,
  Receipt,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import {useEffect, useMemo, useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {FiscalDocumentModal} from '../../components/payments/FiscalDocumentModal.js';
import {PaymentTerminalModal} from '../../components/payments/PaymentTerminalModal.js';
import {PixQrSvg} from '../../components/payments/PixQrSvg.js';
import {
  downloadFiscalDanfePdf,
  downloadPixReceiptPdf,
  type FiscalCertificateStatus,
  type FiscalDocumentItem,
  type PaymentsBootstrapResponse,
  type PaymentTerminalItem,
  type PixChargeItem,
} from '../../components/payments/payments-types.js';
import {
  EmptyState,
  FormField,
  MoneyInput,
  PageHeader,
  SectionCard,
  Skeleton,
  StatCard,
  StatusBadge,
  useToast,
} from '../../components/ui/index.js';
import {apiFetch, ApiClientError} from '../../lib/api.js';

type ActiveTab = 'pix' | 'terminals' | 'reconcile' | 'fiscal';

export function PixMaquininhasPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const {showToast} = useToast();

  const [activeTab, setActiveTab] = useState<ActiveTab>('pix');

  const bootstrapQuery = useQuery({
    queryKey: ['payments-bootstrap'],
    queryFn: () => apiFetch<PaymentsBootstrapResponse>('/api/v1/payments/bootstrap'),
  });

  const data = bootstrapQuery.data;

  const invalidatePayments = async () => {
    await Promise.all([
      queryClient.invalidateQueries({queryKey: ['payments-bootstrap']}),
      queryClient.invalidateQueries({queryKey: ['finance']}),
      queryClient.invalidateQueries({queryKey: ['pos-bootstrap']}),
    ]);
  };

  // --- Pix State ---
  const [pixAmountCents, setPixAmountCents] = useState(10000);
  const [pixDescription, setPixDescription] = useState('Sinal Decoração / Pagamento Loja');
  const [pixCustomerId, setPixCustomerId] = useState('');
  const [pixAccountId, setPixAccountId] = useState('');
  const [pixOverrideKey, setPixOverrideKey] = useState('');
  const [pixOverrideKeyType, setPixOverrideKeyType] = useState<PixKeyType>('CNPJ');
  const [creatingPix, setCreatingPix] = useState(false);
  const [selectedPixId, setSelectedPixId] = useState<string | null>(null);
  const [confirmingPix, setConfirmingPix] = useState<PixChargeItem | null>(null);
  const [confirmAccountId, setConfirmAccountId] = useState('');
  const [confirmRegisterInFinance, setConfirmRegisterInFinance] = useState(true);
  const [cancellingPix, setCancellingPix] = useState<PixChargeItem | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  // --- Terminals & Simulator State ---
  const [terminalModalOpen, setTerminalModalOpen] = useState(false);
  const [editingTerminal, setEditingTerminal] = useState<PaymentTerminalItem | null>(null);
  const [simTerminalId, setSimTerminalId] = useState('');
  const [simAmountCents, setSimAmountCents] = useState(25000);
  const [simPassFee, setSimPassFee] = useState(false);

  // --- Reconciliation State ---
  const [reconcileFilter, setReconcileFilter] = useState<'PENDING' | 'RECONCILED' | 'ALL'>('PENDING');
  const [selectedFeeIds, setSelectedFeeIds] = useState<string[]>([]);
  const [launchFeeExpense, setLaunchFeeExpense] = useState(true);
  const [reconcileAccountId, setReconcileAccountId] = useState('');
  const [reconcileDate, setReconcileDate] = useState(todayIsoDateSP());
  const [reconciling, setReconciling] = useState(false);

  // --- Fiscal State ---
  const [fiscalModalOpen, setFiscalModalOpen] = useState(false);
  const [xmlViewerDoc, setXmlViewerDoc] = useState<FiscalDocumentItem | null>(null);
  const [cancellingFiscalDoc, setCancellingFiscalDoc] = useState<FiscalDocumentItem | null>(null);
  const [fiscalCancelReason, setFiscalCancelReason] = useState('');
  const [showFiscalSettings, setShowFiscalSettings] = useState(false);

  const [fiscalEnv, setFiscalEnv] = useState<FiscalEnvironment>('HOMOLOGATION');
  const [fiscalDefaultModel, setFiscalDefaultModel] = useState<FiscalDocumentModel>('NFCE');
  const [nfceSeries, setNfceSeries] = useState('1');
  const [nfceNext, setNfceNext] = useState('1');
  const [nfeSeries, setNfeSeries] = useState('1');
  const [nfeNext, setNfeNext] = useState('1');
  const [nfseSeries, setNfseSeries] = useState('1');
  const [nfseNext, setNfseNext] = useState('1');
  const [cscId, setCscId] = useState('');
  const [cscToken, setCscToken] = useState('');
  const [clearCscToken, setClearCscToken] = useState(false);
  const [certStatus, setCertStatus] = useState<FiscalCertificateStatus>('NOT_CONFIGURED');
  const [certSubject, setCertSubject] = useState('');
  const [certExpiresAt, setCertExpiresAt] = useState('');
  const [defaultCfop, setDefaultCfop] = useState('5102');
  const [defaultNcm, setDefaultNcm] = useState('95059000');
  const [defaultCsosn, setDefaultCsosn] = useState('102');
  const [defaultServiceCode, setDefaultServiceCode] = useState('14.01');
  const [natureOp, setNatureOp] = useState('VENDA DE MERCADORIA');
  const [autoOfferOnPos, setAutoOfferOnPos] = useState(true);
  const [savingFiscalConfig, setSavingFiscalConfig] = useState(false);

  useEffect(() => {
    if (!data) return;
    const accounts = data.accounts ?? [];
    const terminals = data.terminals ?? [];
    const pixCharges = data.pixCharges ?? [];
    if (!pixAccountId && accounts.length > 0) {
      const defAcc = accounts.find((a) => a.isDefault) ?? accounts[0];
      if (defAcc) {
        setPixAccountId(defAcc.id);
        setConfirmAccountId(defAcc.id);
        setReconcileAccountId(defAcc.id);
      }
    }
    if (!simTerminalId && terminals.length > 0) {
      const defTerm =
        terminals.find((t) => t.active && t.isDefault) ??
        terminals.find((t) => t.active) ??
        terminals[0];
      if (defTerm) {
        setSimTerminalId(defTerm.id);
        setSimPassFee(defTerm.passFeeToCustomer);
      }
    }
    if (!selectedPixId && pixCharges.length > 0) {
      const pending = pixCharges.find((p) => p.status === 'PENDING');
      setSelectedPixId(pending?.id ?? pixCharges[0]!.id);
    }

    const cfg = data.fiscalConfig;
    if (!cfg) return;
    setFiscalEnv(cfg.environment);
    setFiscalDefaultModel(cfg.defaultModel);
    setNfceSeries(String(cfg.nfceSeries));
    setNfceNext(String(cfg.nfceNextNumber));
    setNfeSeries(String(cfg.nfeSeries));
    setNfeNext(String(cfg.nfeNextNumber));
    setNfseSeries(String(cfg.nfseSeries));
    setNfseNext(String(cfg.nfseNextNumber));
    setCscId(cfg.cscId ?? '');
    setCscToken('');
    setClearCscToken(false);
    setCertStatus(cfg.certificateStatus);
    setCertSubject(cfg.certificateSubject ?? '');
    setCertExpiresAt(cfg.certificateExpiresAt ?? '');
    setDefaultCfop(cfg.defaultCfopSale);
    setDefaultNcm(cfg.defaultNcm);
    setDefaultCsosn(cfg.defaultCsosn);
    setDefaultServiceCode(cfg.defaultServiceCode);
    setNatureOp(cfg.natureOfOperation);
    setAutoOfferOnPos(cfg.autoOfferOnPos);
  }, [data]);

  const selectedPix = useMemo(() => {
    const charges = data?.pixCharges ?? [];
    if (charges.length === 0) return null;
    return charges.find((p) => p.id === selectedPixId) ?? charges[0] ?? null;
  }, [data, selectedPixId]);

  const simTerminal = useMemo(() => {
    const terms = data?.terminals ?? [];
    if (terms.length === 0) return null;
    return terms.find((t) => t.id === simTerminalId) ?? terms[0] ?? null;
  }, [data, simTerminalId]);

  const simulatorRows = useMemo(() => {
    const debitFeeBps = simTerminal?.debitFeeBps ?? 190;
    const credit1xFeeBps = simTerminal?.credit1xFeeBps ?? 460;
    const creditTable = simTerminal?.creditInstallmentFeesBps ?? {};
    const anticipationFeeBps = simTerminal?.anticipationFeeBps ?? 0;
    const settlementDaysDebit = simTerminal?.settlementDaysDebit ?? 1;
    const settlementDaysCredit = simTerminal?.settlementDaysCredit ?? 1;
    const today = todayIsoDateSP();

    const rows = [
      {
        label: 'Débito',
        ...calculateCardTerminalFee({
          grossAmountCents: simAmountCents,
          cardKind: 'DEBIT',
          installments: 1,
          debitFeeBps,
          credit1xFeeBps,
          creditInstallmentFeesBps: creditTable,
          anticipationFeeBps,
          passFeeToCustomer: simPassFee,
          settlementDaysDebit,
          settlementDaysCredit,
          transactionDateIso: today,
        }),
      },
      ...Array.from({length: 12}, (_, idx) => {
        const inst = idx + 1;
        return {
          label: `Crédito ${inst}x`,
          ...calculateCardTerminalFee({
            grossAmountCents: simAmountCents,
            cardKind: 'CREDIT',
            installments: inst,
            debitFeeBps,
            credit1xFeeBps,
            creditInstallmentFeesBps: creditTable,
            anticipationFeeBps,
            passFeeToCustomer: simPassFee,
            settlementDaysDebit,
            settlementDaysCredit,
            transactionDateIso: today,
          }),
        };
      }),
    ];
    return rows;
  }, [simTerminal, simAmountCents, simPassFee]);

  const filteredCardLogs = useMemo(() => {
    const logs = data?.cardFeeLogs ?? [];
    if (reconcileFilter === 'ALL') return logs;
    return logs.filter((l) => l.reconciliationStatus === reconcileFilter);
  }, [data, reconcileFilter]);

  const selectedCardSummary = useMemo(() => {
    const logs = data?.cardFeeLogs ?? [];
    if (logs.length === 0) return {count: 0, gross: 0, fee: 0, net: 0};
    const set = new Set(selectedFeeIds);
    const chosen = logs.filter(
      (l) => set.has(l.id) && l.reconciliationStatus === 'PENDING',
    );
    return {
      count: chosen.length,
      gross: chosen.reduce((s, l) => s + (l.grossAmountCents ?? 0), 0),
      fee: chosen.reduce((s, l) => s + (l.feeCents ?? 0), 0),
      net: chosen.reduce((s, l) => s + (l.netAmountCents ?? 0), 0),
    };
  }, [data, selectedFeeIds]);

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast({title: `${label} copiado`, tone: 'success'});
    } catch {
      showToast({title: 'Não foi possível copiar automaticamente', tone: 'warning'});
    }
  };

  // --- Handlers ---
  const handleCreatePix = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pixAmountCents <= 0) {
      showToast({title: 'Informe um valor positivo para a cobrança Pix', tone: 'warning'});
      return;
    }
    if (pixDescription.trim().length < 2) {
      showToast({title: 'Informe a descrição da cobrança', tone: 'warning'});
      return;
    }

    setCreatingPix(true);
    try {
      const res = await apiFetch<{charge: PixChargeItem}>('/api/v1/payments/pix-charges', {
        method: 'POST',
        body: {
          amountCents: pixAmountCents,
          description: pixDescription.trim(),
          customerId: pixCustomerId || null,
          accountId: pixAccountId || null,
          ...(pixOverrideKey.trim()
            ? {pixKey: pixOverrideKey.trim(), pixKeyType: pixOverrideKeyType}
            : {}),
        },
      });
      setSelectedPixId(res.charge.id);
      showToast({
        title: `Cobrança ${res.charge.code} gerada`,
        description: 'QR Code EMV BR Code pronto para leitura no app do banco do cliente.',
        tone: 'success',
      });
      await invalidatePayments();
    } catch (err) {
      const msg = err instanceof ApiClientError ? err.message : 'Erro ao gerar cobrança Pix.';
      showToast({title: 'Erro ao gerar Pix', description: msg, tone: 'error'});
    } finally {
      setCreatingPix(false);
    }
  };

  const handleConfirmPix = async () => {
    if (!confirmingPix) return;
    try {
      await apiFetch(`/api/v1/payments/pix-charges/${confirmingPix.id}/confirm`, {
        method: 'POST',
        body: {
          accountId: confirmAccountId || null,
          registerInFinance: confirmRegisterInFinance,
        },
      });
      showToast({
        title: `Pix ${confirmingPix.code} confirmado`,
        description: confirmRegisterInFinance
          ? 'Entrada registrada no saldo da conta financeira selecionada.'
          : 'Marcado como pago sem lançamento adicional.',
        tone: 'success',
      });
      setConfirmingPix(null);
      await invalidatePayments();
    } catch (err) {
      const msg = err instanceof ApiClientError ? err.message : 'Erro ao confirmar Pix.';
      showToast({title: 'Falha ao confirmar', description: msg, tone: 'error'});
    }
  };

  const handleCancelPix = async () => {
    if (!cancellingPix || cancelReason.trim().length < 5) {
      showToast({title: 'Informe um motivo com ao menos 5 caracteres', tone: 'warning'});
      return;
    }
    try {
      await apiFetch(`/api/v1/payments/pix-charges/${cancellingPix.id}/cancel`, {
        method: 'POST',
        body: {reason: cancelReason.trim()},
      });
      showToast({title: `Cobrança ${cancellingPix.code} cancelada`, tone: 'info'});
      setCancellingPix(null);
      setCancelReason('');
      await invalidatePayments();
    } catch (err) {
      const msg = err instanceof ApiClientError ? err.message : 'Erro ao cancelar Pix.';
      showToast({title: 'Erro ao cancelar', description: msg, tone: 'error'});
    }
  };

  const handleDeactivateTerminal = async (term: PaymentTerminalItem) => {
    try {
      await apiFetch(`/api/v1/payments/terminals/${term.id}`, {method: 'DELETE'});
      showToast({title: `Maquininha "${term.name}" desativada`, tone: 'info'});
      await invalidatePayments();
    } catch (err) {
      const msg = err instanceof ApiClientError ? err.message : 'Erro ao desativar.';
      showToast({title: 'Erro', description: msg, tone: 'error'});
    }
  };

  const handleReconcileCards = async () => {
    if (selectedCardSummary.count === 0) {
      showToast({title: 'Selecione ao menos uma transação pendente', tone: 'warning'});
      return;
    }
    setReconciling(true);
    try {
      const res = await apiFetch<{
        reconciledCount: number;
        totalFeeCents: number;
        expenseEntryCode: string | null;
      }>('/api/v1/payments/card-transactions/reconcile', {
        method: 'POST',
        body: {
          ids: selectedFeeIds,
          launchFeeExpenseInFinance: launchFeeExpense,
          accountId: reconcileAccountId || null,
          settlementDate: reconcileDate,
        },
      });
      showToast({
        title: `${res.reconciledCount} transação(ões) conciliada(s)`,
        description: res.expenseEntryCode
          ? `Despesa de taxas ${res.expenseEntryCode} (${formatBRL(res.totalFeeCents)}) lançada no Financeiro.`
          : 'Conferência registrada sem despesa adicional.',
        tone: 'success',
      });
      setSelectedFeeIds([]);
      await invalidatePayments();
    } catch (err) {
      const msg = err instanceof ApiClientError ? err.message : 'Erro na conciliação.';
      showToast({title: 'Falha ao conciliar', description: msg, tone: 'error'});
    } finally {
      setReconciling(false);
    }
  };

  const handleSaveFiscalConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingFiscalConfig(true);
    try {
      await apiFetch('/api/v1/fiscal/config', {
        method: 'PUT',
        body: {
          environment: fiscalEnv,
          defaultModel: fiscalDefaultModel,
          nfceSeries: Math.max(1, Number(nfceSeries) || 1),
          nfceNextNumber: Math.max(1, Number(nfceNext) || 1),
          nfeSeries: Math.max(1, Number(nfeSeries) || 1),
          nfeNextNumber: Math.max(1, Number(nfeNext) || 1),
          nfseSeries: Math.max(1, Number(nfseSeries) || 1),
          nfseNextNumber: Math.max(1, Number(nfseNext) || 1),
          cscId: cscId.trim() || null,
          ...(cscToken.trim() ? {cscToken: cscToken.trim()} : {}),
          clearCscToken,
          certificateStatus: certStatus,
          certificateSubject: certSubject.trim() || null,
          certificateExpiresAt: certExpiresAt.trim() || null,
          defaultCfopSale: defaultCfop.trim() || '5102',
          defaultNcm: defaultNcm.trim() || '95059000',
          defaultCsosn: defaultCsosn.trim() || '102',
          defaultServiceCode: defaultServiceCode.trim() || '14.01',
          natureOfOperation: natureOp.trim() || 'VENDA DE MERCADORIA',
          autoOfferOnPos,
        },
      });
      showToast({title: 'Parâmetros fiscais salvos', tone: 'success'});
      setCscToken('');
      setClearCscToken(false);
      await invalidatePayments();
    } catch (err) {
      const msg = err instanceof ApiClientError ? err.message : 'Erro ao salvar parâmetros fiscais.';
      showToast({title: 'Erro ao salvar', description: msg, tone: 'error'});
    } finally {
      setSavingFiscalConfig(false);
    }
  };

  const handleCancelFiscalDoc = async () => {
    if (!cancellingFiscalDoc || fiscalCancelReason.trim().length < 5) {
      showToast({title: 'Informe a justificativa com ao menos 5 caracteres', tone: 'warning'});
      return;
    }
    try {
      await apiFetch(`/api/v1/fiscal/documents/${cancellingFiscalDoc.id}/cancel`, {
        method: 'POST',
        body: {reason: fiscalCancelReason.trim()},
      });
      showToast({title: `Documento ${cancellingFiscalDoc.code} cancelado`, tone: 'info'});
      setCancellingFiscalDoc(null);
      setFiscalCancelReason('');
      await invalidatePayments();
    } catch (err) {
      const msg = err instanceof ApiClientError ? err.message : 'Erro ao cancelar nota.';
      showToast({title: 'Erro ao cancelar', description: msg, tone: 'error'});
    }
  };

  if (bootstrapQuery.isLoading || !data) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-24 w-full" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
        </div>
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  const companyHasPix = Boolean(data.company?.pixKey?.trim());

  return (
    <div className="space-y-4">
      <PageHeader
        title="Pix, Maquininhas e Notas Fiscais"
        subtitle="Cobranças Pix BR Code offline, taxas MDR de maquininhas (SumUp e adquirentes), conciliação de cartões e emissão fiscal NFC-e / NF-e / NFS-e."
        actions={
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                setEditingTerminal(null);
                setTerminalModalOpen(true);
              }}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <CreditCard className="h-4 w-4 text-violet-600 dark:text-violet-400" />
              <span>Nova Maquininha</span>
            </button>
            <button
              type="button"
              onClick={() => setFiscalModalOpen(true)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-violet-600 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-700 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileText className="h-4 w-4" />
              <span>Emitir Nota Fiscal</span>
            </button>
          </div>
        }
      />

      {/* KPIs */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Maquininhas Ativas"
          value={data.summary.activeTerminalsCount}
          hint={
            data.terminals.find((t) => t.active && t.isDefault)?.name
              ? `Padrão PDV: ${data.terminals.find((t) => t.active && t.isDefault)!.name}`
              : 'Nenhuma definida como padrão'
          }
          icon={CreditCard}
          tone="violet"
          onClick={() => setActiveTab('terminals')}
        />
        <StatCard
          label="Pix Recebidos"
          value={formatBRL(data.summary.paidPixCents)}
          hint={`${data.summary.pendingPixCount} pendente(s) · ${formatBRL(data.summary.pendingPixCents)}`}
          icon={QrCode}
          tone="emerald"
          onClick={() => setActiveTab('pix')}
        />
        <StatCard
          label="Cartões a Conciliar"
          value={data.summary.pendingCardCount}
          hint={`Bruto ${formatBRL(data.summary.pendingCardGrossCents)} · Taxas ${formatBRL(data.summary.pendingCardFeeCents)}`}
          icon={Landmark}
          tone={data.summary.pendingCardCount > 0 ? 'amber' : 'neutral'}
          onClick={() => setActiveTab('reconcile')}
        />
        <StatCard
          label="Documentos Fiscais"
          value={data.summary.fiscalIssuedCount}
          hint={`${data.fiscalConfig.environment === 'PRODUCTION' ? 'Produção' : 'Homologação'} · ${data.summary.fiscalCancelledCount} cancelada(s)`}
          icon={Receipt}
          tone="rose"
          onClick={() => setActiveTab('fiscal')}
        />
      </div>

      {/* Navegação interna por abas */}
      <div
        role="tablist"
        aria-label="Módulos de Pagamentos e Fiscal"
        className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-100/80 p-1 dark:border-slate-800 dark:bg-slate-950"
      >
        {(
          [
            {id: 'pix', label: 'Pix & BR Code', icon: QrCode},
            {id: 'terminals', label: 'Maquininhas & Simulador', icon: CreditCard},
            {id: 'reconcile', label: 'Conciliação de Cartões', icon: SlidersHorizontal},
            {id: 'fiscal', label: 'Notas Fiscais & Parâmetros', icon: FileText},
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex min-h-[40px] items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'bg-white text-violet-700 shadow-sm dark:bg-slate-900 dark:text-violet-300'
                  : 'text-slate-600 hover:bg-white/60 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* ABA 1: PIX & BR CODE */}
      {activeTab === 'pix' && (
        <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-12">
          <SectionCard
            title="Gerar Cobrança Pix Offline"
            description="Gera payload EMV BR Code com CRC-16/CCITT-FALSE e QR Code instantâneo sem internet."
            className="lg:col-span-5"
          >
            {!companyHasPix && (
              <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
                <p className="font-semibold">Chave Pix padrão da loja não configurada</p>
                <p className="mt-1">
                  Informe uma chave abaixo para esta cobrança ou cadastre a Chave Pix oficial em{' '}
                  <button
                    type="button"
                    onClick={() => navigate('/admin/empresa')}
                    className="font-semibold underline hover:text-amber-700 cursor-pointer"
                  >
                    Administração &rsaquo; Empresa
                  </button>
                  .
                </p>
              </div>
            )}

            <form onSubmit={handleCreatePix} className="space-y-4">
              <FormField label="Valor da Cobrança (R$)" required>
                <MoneyInput valueCents={pixAmountCents} onChangeCents={setPixAmountCents} />
              </FormField>

              <FormField label="Descrição / Identificação" required>
                <input
                  type="text"
                  value={pixDescription}
                  onChange={(e) => setPixDescription(e.target.value)}
                  placeholder="Ex.: Sinal Reserva Aniversário Sofia"
                  className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </FormField>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <FormField label="Cliente (opcional)">
                  <select
                    value={pixCustomerId}
                    onChange={(e) => setPixCustomerId(e.target.value)}
                    className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  >
                    <option value="">Sem vínculo / Avulso</option>
                    {data.customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </FormField>

                <FormField label="Conta de Destino">
                  <select
                    value={pixAccountId}
                    onChange={(e) => setPixAccountId(e.target.value)}
                    className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  >
                    {data.accounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.name}
                      </option>
                    ))}
                  </select>
                </FormField>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <FormField label="Tipo Chave (opcional)">
                  <select
                    value={pixOverrideKeyType}
                    onChange={(e) => setPixOverrideKeyType(e.target.value as PixKeyType)}
                    className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  >
                    {(Object.keys(PIX_KEY_TYPE_LABELS) as PixKeyType[]).map((t) => (
                      <option key={t} value={t}>
                        {PIX_KEY_TYPE_LABELS[t]}
                      </option>
                    ))}
                  </select>
                </FormField>
                <FormField
                  label="Chave Pix Específica"
                  className="sm:col-span-2"
                  hint={
                    companyHasPix
                      ? `Padrão ativo: ${maskPixKey(data.company.pixKey!)}`
                      : 'Obrigatória se a empresa ainda não tem chave salva.'
                  }
                >
                  <input
                    type="text"
                    value={pixOverrideKey}
                    onChange={(e) => setPixOverrideKey(e.target.value)}
                    placeholder="Deixe vazio para usar chave da loja"
                    className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 font-mono text-xs text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                </FormField>
              </div>

              <button
                type="submit"
                disabled={creatingPix}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-60 cursor-pointer"
              >
                <QrCode className="h-4 w-4" />
                <span>{creatingPix ? 'Gerando BR Code...' : 'Gerar QR Code Pix'}</span>
              </button>
            </form>
          </SectionCard>

          <SectionCard
            title="Cobranças Pix & QR Ativo"
            description="Clique em uma cobrança para exibir o QR Code, baixar recibo PDF ou confirmar o recebimento no Financeiro."
            className="lg:col-span-7"
          >
            {selectedPix && (
              <div className="mb-5 flex flex-col gap-5 border-b border-slate-200 pb-5 sm:flex-row sm:items-center dark:border-slate-800">
                <div className="shrink-0 self-center rounded-xl border border-slate-200 bg-white p-2.5 dark:border-slate-700">
                  <PixQrSvg payload={selectedPix.brCodePayload} size={152} />
                </div>
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-mono font-semibold text-slate-900 dark:text-white">
                        {selectedPix.code}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{selectedPix.txId}</span>
                    </div>
                    <StatusBadge
                      label={PIX_CHARGE_STATUS_META[selectedPix.status].label}
                      tone={PIX_CHARGE_STATUS_META[selectedPix.status].tone}
                    />
                  </div>
                  <p className="font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                    {formatBRL(selectedPix.amountCents)}
                  </p>
                  <p className="text-sm text-slate-700 dark:text-slate-200">
                    {selectedPix.description}
                    {selectedPix.customerName ? ` · ${selectedPix.customerName}` : ''}
                  </p>
                  <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    Chave ({selectedPix.pixKeyType}): {maskPixKey(selectedPix.pixKey)}
                  </p>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => copyText(selectedPix.brCodePayload, 'Pix Copia e Cola')}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      <span>Copiar Copia e Cola</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void downloadPixReceiptPdf(selectedPix.id, selectedPix.code)}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Recibo PDF</span>
                    </button>
                    {selectedPix.status === 'PENDING' && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmingPix(selectedPix);
                            setConfirmRegisterInFinance(true);
                          }}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>Confirmar Recebimento</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setCancellingPix(selectedPix);
                            setCancelReason('');
                          }}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 dark:border-rose-900 dark:text-rose-300 dark:hover:bg-rose-950/40 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <span>Cancelar</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            )}

            {(data.pixCharges?.length ?? 0) === 0 ? (
              <EmptyState
                title="Nenhuma cobrança Pix gerada ainda"
                description="Use o formulário ao lado para gerar seu primeiro QR Code Pix offline com BR Code padronizado pelo Banco Central."
              />
            ) : (
              <div className="max-h-[48vh] overflow-auto rounded-xl border border-slate-200 dark:border-slate-800">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur-xs dark:bg-slate-950/95">
                    <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                      <th className="px-3 py-2.5 font-semibold">Código</th>
                      <th className="px-3 py-2.5 font-semibold">Descrição / Cliente</th>
                      <th className="px-3 py-2.5 font-semibold">Status</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Valor</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {(data.pixCharges ?? []).map((charge) => {
                      const active = selectedPix?.id === charge.id;
                      const meta = PIX_CHARGE_STATUS_META[charge.status] ?? {
                        label: charge.status,
                        tone: 'neutral' as const,
                      };
                      return (
                        <tr
                          key={charge.id}
                          onClick={() => setSelectedPixId(charge.id)}
                          className={`cursor-pointer transition-colors ${
                            active
                              ? 'bg-violet-50/70 dark:bg-violet-950/30'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                          }`}
                        >
                          <td className="px-3 py-2.5 font-mono font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                            {charge.code}
                          </td>
                          <td className="px-3 py-2.5">
                            <p className="font-medium text-slate-900 dark:text-white">
                              {charge.description}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              {charge.customerName || 'Avulso'} · {formatDateTimeBR(charge.createdAt)}
                              {charge.posSaleCode ? ` · PDV ${charge.posSaleCode}` : ''}
                            </p>
                          </td>
                          <td className="px-3 py-2.5">
                            <StatusBadge label={meta.label} tone={meta.tone} />
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono font-bold tabular-nums text-slate-900 dark:text-white whitespace-nowrap">
                            {formatBRL(charge.amountCents)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </SectionCard>
        </div>
      )}

      {/* ABA 2: MAQUININHAS & SIMULADOR */}
      {activeTab === 'terminals' && (
        <div className="space-y-4">
          <SectionCard
            title="Maquininhas Cadastradas"
            description="Configure taxas de débito, crédito parcelado 1x–12x e repasse opcional para o checkout do PDV."
            action={
              <button
                type="button"
                onClick={() => {
                  setEditingTerminal(null);
                  setTerminalModalOpen(true);
                }}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-violet-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-violet-700 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Adicionar Maquininha</span>
              </button>
            }
          >
            {(data.terminals?.length ?? 0) === 0 ? (
              <EmptyState
                title="Nenhuma maquininha cadastrada"
                description="Cadastre sua SumUp, Mercado Pago Point, Stone, Cielo ou maquininha avulsa para calcular automaticamente taxas MDR e valores líquidos no PDV."
                actionLabel="Cadastrar Primeira Maquininha"
                onAction={() => {
                  setEditingTerminal(null);
                  setTerminalModalOpen(true);
                }}
              />
            ) : (
              <div className="max-h-[48vh] overflow-auto rounded-xl border border-slate-200 dark:border-slate-800">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur-xs dark:bg-slate-950/95">
                    <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                      <th className="px-3 py-2.5 font-semibold">Terminal</th>
                      <th className="px-3 py-2.5 font-semibold">Débito</th>
                      <th className="px-3 py-2.5 font-semibold">Crédito 1x / 12x</th>
                      <th className="px-3 py-2.5 font-semibold">Prazo / Repasse</th>
                      <th className="px-3 py-2.5 font-semibold">Status</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {(data.terminals ?? []).map((term) => (
                      <tr key={term.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-3 py-3">
                          <p className="font-semibold text-slate-900 dark:text-white">
                            {term.name}
                            {term.isDefault ? ' · Padrão PDV' : ''}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {term.providerLabel}
                            {term.destinationAccountName ? ` · Conta: ${term.destinationAccountName}` : ''}
                            {term.hasApiKey ? ` · API ****${term.apiKeyLast4}` : ''}
                          </p>
                        </td>
                        <td className="px-3 py-3 font-mono tabular-nums text-slate-800 dark:text-slate-200">
                          {formatBpsPercent(term.debitFeeBps)}
                        </td>
                        <td className="px-3 py-3 font-mono tabular-nums text-slate-800 dark:text-slate-200">
                          {formatBpsPercent(term.credit1xFeeBps)} /{' '}
                          {formatBpsPercent(
                            term.creditInstallmentFeesBps?.['12'] ?? term.credit1xFeeBps,
                          )}
                        </td>
                        <td className="px-3 py-3 text-slate-600 dark:text-slate-300">
                          D+{term.settlementDaysDebit} / D+{term.settlementDaysCredit} ·{' '}
                          {term.passFeeToCustomer ? 'Repassa ao cliente' : 'Loja absorve'}
                        </td>
                        <td className="px-3 py-3">
                          <StatusBadge
                            label={term.active ? 'Ativa' : 'Inativa'}
                            tone={term.active ? 'success' : 'neutral'}
                          />
                        </td>
                        <td className="px-3 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingTerminal(term);
                                setTerminalModalOpen(true);
                              }}
                              aria-label={`Editar ${term.name}`}
                              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-white cursor-pointer"
                            >
                              <Pencil className="h-4 w-4" />
                            </button>
                            {term.active && (
                              <button
                                type="button"
                                onClick={() => void handleDeactivateTerminal(term)}
                                aria-label={`Desativar ${term.name}`}
                                className="rounded-lg p-1.5 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </SectionCard>

          <SectionCard
            title="Simulador de Taxas e Repasse (Débito & 1x–12x)"
            description="Simule o líquido recebido pela ZiNC ou o valor reajustado ao cliente quando a taxa é repassada."
          >
            <div className="mb-5 grid grid-cols-1 gap-4 sm:grid-cols-3">
              <FormField label="Maquininha Base">
                <select
                  value={simTerminalId}
                  onChange={(e) => {
                    setSimTerminalId(e.target.value);
                    const found = data.terminals.find((t) => t.id === e.target.value);
                    if (found) setSimPassFee(found.passFeeToCustomer);
                  }}
                  className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                >
                  {data.terminals.length === 0 ? (
                    <option value="">Padrão SumUp (1,90% / 4,60%)</option>
                  ) : (
                    data.terminals.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.providerLabel})
                      </option>
                    ))
                  )}
                </select>
              </FormField>

              <FormField label="Valor Base da Venda">
                <MoneyInput valueCents={simAmountCents} onChangeCents={setSimAmountCents} />
              </FormField>

              <div className="flex items-end pb-2">
                <label className="inline-flex items-center gap-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={simPassFee}
                    onChange={(e) => setSimPassFee(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-violet-600"
                  />
                  <span>Repassar taxa ao cliente</span>
                </label>
              </div>
            </div>

            <div className="max-h-[48vh] overflow-auto rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur-xs dark:bg-slate-950/95">
                  <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                    <th className="px-3 py-2.5 font-semibold">Modalidade</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Taxa Total</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Cobrar do Cliente</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Parcela</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Taxa (R$)</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Líquido Loja</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Recebimento</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {simulatorRows.map((row) => (
                    <tr key={row.label} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="px-3 py-2 font-semibold text-slate-900 dark:text-white">
                        {row.label}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        {formatBpsPercent(row.totalFeeBps)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                        {formatBRL(row.customerChargeCents)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        {formatBRL(row.installmentValueCents)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-rose-600 dark:text-rose-400">
                        -{formatBRL(row.totalFeeCents)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                        {formatBRL(row.netAmountCents)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        D+{row.settlementDays} ({formatIsoDateBR(row.expectedSettlementDate)})
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </SectionCard>
        </div>
      )}

      {/* ABA 3: CONCILIAÇÃO DE CARTÕES */}
      {activeTab === 'reconcile' && (
        <SectionCard
          title="Conciliação de Vendas em Cartão & Taxas MDR"
          description="Confira o bruto passado nas maquininhas, taxas retidas e lance a soma das taxas na Categoria 2.08 do Financeiro."
          action={
            <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-100/70 p-1 dark:border-slate-800 dark:bg-slate-950">
              {(
                [
                  {id: 'PENDING', label: 'Pendentes'},
                  {id: 'RECONCILED', label: 'Conciliadas'},
                  {id: 'ALL', label: 'Todas'},
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setReconcileFilter(opt.id)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    reconcileFilter === opt.id
                      ? 'bg-white text-violet-700 shadow-xs dark:bg-slate-900 dark:text-violet-300'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          }
        >
          {selectedCardSummary.count > 0 && (
            <div className="mb-5 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-violet-200 bg-violet-50/70 p-4 dark:border-violet-900/60 dark:bg-violet-950/30">
              <div className="space-y-1 text-xs">
                <p className="font-semibold text-violet-950 dark:text-violet-100">
                  {selectedCardSummary.count} transação(ões) selecionada(s) · Bruto{' '}
                  <span className="font-mono tabular-nums">
                    {formatBRL(selectedCardSummary.gross)}
                  </span>{' '}
                  · Taxas MDR{' '}
                  <span className="font-mono tabular-nums text-rose-700 dark:text-rose-300">
                    {formatBRL(selectedCardSummary.fee)}
                  </span>{' '}
                  · Líquido{' '}
                  <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-300">
                    {formatBRL(selectedCardSummary.net)}
                  </span>
                </p>
                <div className="flex flex-wrap items-center gap-4 pt-1">
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={launchFeeExpense}
                      onChange={(e) => setLaunchFeeExpense(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-violet-600"
                    />
                    <span>Lançar taxas como Despesa (Cat. 2.08) no Financeiro</span>
                  </label>
                  {launchFeeExpense && (
                    <select
                      value={reconcileAccountId}
                      onChange={(e) => setReconcileAccountId(e.target.value)}
                      aria-label="Conta bancária da conciliação"
                      className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    >
                      {data.accounts.map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.name}
                        </option>
                      ))}
                    </select>
                  )}
                  <input
                    type="date"
                    value={reconcileDate}
                    onChange={(e) => setReconcileDate(e.target.value)}
                    aria-label="Data da conciliação"
                    className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>
              </div>
              <button
                type="button"
                disabled={reconciling}
                onClick={handleReconcileCards}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-700 disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <CheckCircle2 className="h-4 w-4" />
                <span>{reconciling ? 'Conciliando...' : 'Conciliar Selecionadas'}</span>
              </button>
            </div>
          )}

          {filteredCardLogs.length === 0 ? (
            <EmptyState
              title="Nenhuma transação de cartão neste filtro"
              description="Toda venda paga no Cartão de Débito ou Crédito no PDV gera automaticamente um registro de taxa MDR e previsão de recebimento aqui."
            />
          ) : (
            <div className="max-h-[52vh] overflow-auto rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur-xs dark:bg-slate-950/95">
                  <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                    <th className="w-8 px-3 py-2.5">
                      <input
                        type="checkbox"
                        aria-label="Selecionar todas pendentes"
                        checked={
                          filteredCardLogs.some((l) => l.reconciliationStatus === 'PENDING') &&
                          filteredCardLogs
                            .filter((l) => l.reconciliationStatus === 'PENDING')
                            .every((l) => selectedFeeIds.includes(l.id))
                        }
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedFeeIds(
                              filteredCardLogs
                                .filter((l) => l.reconciliationStatus === 'PENDING')
                                .map((l) => l.id),
                            );
                          } else {
                            setSelectedFeeIds([]);
                          }
                        }}
                        className="h-4 w-4 rounded border-slate-300"
                      />
                    </th>
                    <th className="px-3 py-2.5 font-semibold">Data / Previsão</th>
                    <th className="px-3 py-2.5 font-semibold">Maquininha / Venda</th>
                    <th className="px-3 py-2.5 font-semibold">Modalidade</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Bruto</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Taxa MDR</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Líquido</th>
                    <th className="px-3 py-2.5 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredCardLogs.map((log) => {
                    const isPending = log.reconciliationStatus === 'PENDING';
                    return (
                      <tr key={log.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-3 py-2.5">
                          <input
                            type="checkbox"
                            disabled={!isPending}
                            checked={selectedFeeIds.includes(log.id)}
                            onChange={(e) => {
                              setSelectedFeeIds((prev) =>
                                e.target.checked
                                  ? [...prev, log.id]
                                  : prev.filter((id) => id !== log.id),
                              );
                            }}
                            aria-label={`Selecionar transação ${log.posSaleCode ?? log.id}`}
                            className="h-4 w-4 rounded border-slate-300 disabled:opacity-30"
                          />
                        </td>
                        <td className="px-3 py-2.5 font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          <div>{formatIsoDateBR(log.transactionDate)}</div>
                          <div className="text-[11px] text-slate-400">
                            Prev. {formatIsoDateBR(log.expectedSettlementDate)}
                          </div>
                        </td>
                        <td className="px-3 py-2.5">
                          <p className="font-semibold text-slate-900 dark:text-white">
                            {log.terminalName}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {log.posSaleCode ? `PDV ${log.posSaleCode}` : 'Avulsa'}
                            {log.customerName ? ` · ${log.customerName}` : ''}
                            {log.authorizationCode ? ` · NSU ${log.authorizationCode}` : ''}
                          </p>
                        </td>
                        <td className="px-3 py-2.5 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {log.cardKind === 'DEBIT' ? 'Débito' : `Crédito ${log.installments}x`}
                          {log.cardBrand ? ` · ${log.cardBrand}` : ''}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-900 dark:text-white whitespace-nowrap">
                          {formatBRL(log.grossAmountCents)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-rose-600 dark:text-rose-400 whitespace-nowrap">
                          -{formatBRL(log.feeCents)} ({formatBpsPercent(log.appliedFeeBps)})
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                          {formatBRL(log.netAmountCents)}
                        </td>
                        <td className="px-3 py-2.5">
                          <StatusBadge
                            label={isPending ? 'Pendente' : 'Conciliada'}
                            tone={isPending ? 'warning' : 'success'}
                          />
                          {log.expenseFinanceEntryCode && (
                            <p className="mt-1 font-mono text-[10px] text-slate-400">
                              Desp. {log.expenseFinanceEntryCode}
                            </p>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      )}

      {/* ABA 4: NOTAS FISCAIS & PARÂMETROS */}
      {activeTab === 'fiscal' && (
        <div className="space-y-4">
          <SectionCard
            title="Configuração Fiscal & Séries (NFC-e / NF-e / NFS-e)"
            description={`Ambiente: ${FISCAL_ENVIRONMENT_LABELS[data.fiscalConfig.environment]} · Modelo padrão: ${FISCAL_MODEL_LABELS[data.fiscalConfig.defaultModel]}`}
            action={
              <button
                type="button"
                onClick={() => setShowFiscalSettings((prev) => !prev)}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Settings2 className="h-3.5 w-3.5 text-violet-600 dark:text-violet-400" />
                <span>{showFiscalSettings ? 'Ocultar Parâmetros' : 'Editar Parâmetros'}</span>
              </button>
            }
          >
            {showFiscalSettings ? (
              <form onSubmit={handleSaveFiscalConfig} className="space-y-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <FormField label="Ambiente SEFAZ">
                    <select
                      value={fiscalEnv}
                      onChange={(e) => setFiscalEnv(e.target.value as FiscalEnvironment)}
                      className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    >
                      <option value="HOMOLOGATION">Homologação (Teste)</option>
                      <option value="PRODUCTION">Produção Oficial</option>
                    </select>
                  </FormField>

                  <FormField label="Modelo Padrão no PDV">
                    <select
                      value={fiscalDefaultModel}
                      onChange={(e) => setFiscalDefaultModel(e.target.value as FiscalDocumentModel)}
                      className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    >
                      <option value="NFCE">NFC-e (Mod. 65)</option>
                      <option value="NFE">NF-e (Mod. 55)</option>
                      <option value="NFSE">NFS-e (Serviços)</option>
                    </select>
                  </FormField>

                  <FormField label="Status Certificado Digital A1">
                    <select
                      value={certStatus}
                      onChange={(e) => setCertStatus(e.target.value as FiscalCertificateStatus)}
                      className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    >
                      <option value="NOT_CONFIGURED">Não configurado (Contingência)</option>
                      <option value="VALID">Válido / Ativo</option>
                      <option value="EXPIRING_SOON">Vencendo em breve</option>
                      <option value="EXPIRED">Expirado</option>
                    </select>
                  </FormField>
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-6">
                  <FormField label="Série NFC-e">
                    <input
                      type="number"
                      min={1}
                      value={nfceSeries}
                      onChange={(e) => setNfceSeries(e.target.value)}
                      className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </FormField>
                  <FormField label="Próx. Nº NFC-e">
                    <input
                      type="number"
                      min={1}
                      value={nfceNext}
                      onChange={(e) => setNfceNext(e.target.value)}
                      className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </FormField>
                  <FormField label="Série NF-e">
                    <input
                      type="number"
                      min={1}
                      value={nfeSeries}
                      onChange={(e) => setNfeSeries(e.target.value)}
                      className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </FormField>
                  <FormField label="Próx. Nº NF-e">
                    <input
                      type="number"
                      min={1}
                      value={nfeNext}
                      onChange={(e) => setNfeNext(e.target.value)}
                      className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </FormField>
                  <FormField label="Série NFS-e">
                    <input
                      type="number"
                      min={1}
                      value={nfseSeries}
                      onChange={(e) => setNfseSeries(e.target.value)}
                      className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </FormField>
                  <FormField label="Próx. Nº NFS-e">
                    <input
                      type="number"
                      min={1}
                      value={nfseNext}
                      onChange={(e) => setNfseNext(e.target.value)}
                      className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </FormField>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
                  <FormField label="ID CSC (NFC-e)">
                    <input
                      type="text"
                      value={cscId}
                      onChange={(e) => setCscId(e.target.value)}
                      placeholder="Ex.: 000001"
                      className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </FormField>
                  <FormField
                    label="Token CSC (Criptografado)"
                    hint={
                      data.fiscalConfig.hasCscToken
                        ? `Salvo (final ${data.fiscalConfig.cscTokenLast4}).`
                        : 'Protegido com AES-256-GCM local.'
                    }
                  >
                    <input
                      type="password"
                      value={cscToken}
                      onChange={(e) => {
                        setCscToken(e.target.value);
                        setClearCscToken(false);
                      }}
                      placeholder={data.fiscalConfig.hasCscToken ? '••••••••••••' : 'Token SEFAZ'}
                      className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </FormField>
                  <FormField label="Titular Certificado A1">
                    <input
                      type="text"
                      value={certSubject}
                      onChange={(e) => setCertSubject(e.target.value)}
                      placeholder="Razão Social : CNPJ"
                      className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </FormField>
                  <FormField label="Validade A1">
                    <input
                      type="date"
                      value={certExpiresAt}
                      onChange={(e) => setCertExpiresAt(e.target.value)}
                      className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </FormField>
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                  <FormField label="CFOP Padrão">
                    <input
                      type="text"
                      value={defaultCfop}
                      onChange={(e) => setDefaultCfop(e.target.value)}
                      className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </FormField>
                  <FormField label="NCM Padrão">
                    <input
                      type="text"
                      value={defaultNcm}
                      onChange={(e) => setDefaultNcm(e.target.value)}
                      className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </FormField>
                  <FormField label="CSOSN">
                    <input
                      type="text"
                      value={defaultCsosn}
                      onChange={(e) => setDefaultCsosn(e.target.value)}
                      className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </FormField>
                  <FormField label="Cód. Serviço (LC 116)">
                    <input
                      type="text"
                      value={defaultServiceCode}
                      onChange={(e) => setDefaultServiceCode(e.target.value)}
                      className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </FormField>
                  <FormField label="Natureza Operação">
                    <input
                      type="text"
                      value={natureOp}
                      onChange={(e) => setNatureOp(e.target.value)}
                      className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </FormField>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-200 pt-4 dark:border-slate-800">
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoOfferOnPos}
                      onChange={(e) => setAutoOfferOnPos(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-violet-600"
                    />
                    <span>Oferecer emissão rápida de NFC-e no comprovante do PDV</span>
                  </label>
                  <button
                    type="submit"
                    disabled={savingFiscalConfig}
                    className="min-h-[42px] rounded-xl bg-violet-600 px-5 py-2 text-xs font-semibold text-white hover:bg-violet-700 disabled:opacity-60 cursor-pointer"
                  >
                    {savingFiscalConfig ? 'Salvando...' : 'Salvar Parâmetros Fiscais'}
                  </button>
                </div>
              </form>
            ) : (
              <div className="grid grid-cols-1 gap-4 text-xs sm:grid-cols-3">
                <div className="space-y-1">
                  <p className="font-semibold text-slate-500 dark:text-slate-400">
                    Numeração Próxima
                  </p>
                  <p className="font-mono text-slate-900 dark:text-white">
                    NFC-e Série {data.fiscalConfig.nfceSeries} Nº {data.fiscalConfig.nfceNextNumber}
                  </p>
                  <p className="font-mono text-slate-600 dark:text-slate-300">
                    NF-e Série {data.fiscalConfig.nfeSeries} Nº {data.fiscalConfig.nfeNextNumber} ·
                    NFS-e Nº {data.fiscalConfig.nfseNextNumber}
                  </p>
                </div>
                <div className="space-y-1">
                  <p className="font-semibold text-slate-500 dark:text-slate-400">
                    Certificado A1 & CSC
                  </p>
                  <p className="text-slate-900 dark:text-white">
                    A1: {data.fiscalConfig.certificateStatus}
                    {data.fiscalConfig.certificateSubject
                      ? ` (${data.fiscalConfig.certificateSubject})`
                      : ''}
                  </p>
                  <p className="font-mono text-slate-600 dark:text-slate-300">
                    CSC ID: {data.fiscalConfig.cscId ?? '—'} · Token:{' '}
                    {data.fiscalConfig.hasCscToken
                      ? `****${data.fiscalConfig.cscTokenLast4}`
                      : 'Não definido'}
                  </p>
                </div>
                <div className="space-y-1">
                  <p className="font-semibold text-slate-500 dark:text-slate-400">
                    Padrões Tributários Simples Nacional
                  </p>
                  <p className="font-mono text-slate-900 dark:text-white">
                    CFOP {data.fiscalConfig.defaultCfopSale} · NCM {data.fiscalConfig.defaultNcm} ·
                    CSOSN {data.fiscalConfig.defaultCsosn}
                  </p>
                  <p className="text-slate-600 dark:text-slate-300">
                    {data.fiscalConfig.natureOfOperation}
                  </p>
                </div>
              </div>
            )}
          </SectionCard>

          <SectionCard
            title="Documentos Fiscais Emitidos"
            description="NFC-e, NF-e e NFS-e com Chave de Acesso de 44 dígitos, XML e DANFE Auxiliar PDF offline."
            action={
              <button
                type="button"
                onClick={() => setFiscalModalOpen(true)}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-violet-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-violet-700 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Emitir Documento</span>
              </button>
            }
          >
            {(data.fiscalDocuments?.length ?? 0) === 0 ? (
              <EmptyState
                title="Nenhum documento fiscal emitido"
                description="Emita uma NFC-e diretamente após finalizar uma venda no PDV ou gere uma NF-e / NFS-e avulsa clicando no botão acima."
                actionLabel="Emitir Primeiro Documento"
                onAction={() => setFiscalModalOpen(true)}
              />
            ) : (
              <div className="max-h-[48vh] overflow-auto rounded-xl border border-slate-200 dark:border-slate-800">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur-xs dark:bg-slate-950/95">
                    <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                      <th className="px-3 py-2.5 font-semibold">Documento</th>
                      <th className="px-3 py-2.5 font-semibold">Destinatário</th>
                      <th className="px-3 py-2.5 font-semibold">Chave de Acesso (44 dígitos)</th>
                      <th className="px-3 py-2.5 font-semibold">Status</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Total</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {(data.fiscalDocuments ?? []).map((doc) => {
                      const statusMeta = FISCAL_STATUS_META[doc.status] ?? {
                        label: doc.status,
                        tone: 'neutral' as const,
                      };
                      return (
                        <tr key={doc.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="px-3 py-3 whitespace-nowrap">
                            <p className="font-mono font-semibold text-slate-900 dark:text-white">
                              {doc.code} · {doc.model} Nº {doc.documentNumber}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              Série {doc.series} · {formatDateTimeBR(doc.issuedAt)}
                              {doc.posSaleCode ? ` · PDV ${doc.posSaleCode}` : ''}
                            </p>
                          </td>
                          <td className="px-3 py-3">
                            <p className="font-medium text-slate-900 dark:text-white">
                              {doc.customerName || 'CONSUMIDOR FINAL'}
                            </p>
                            <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                              {doc.customerDocument || 'Sem CPF/CNPJ'}
                            </p>
                          </td>
                          <td className="px-3 py-3">
                            <button
                              type="button"
                              onClick={() => void copyText(doc.accessKey, 'Chave de Acesso')}
                              title="Clique para copiar chave de 44 dígitos"
                              className="inline-flex items-center gap-1.5 font-mono text-[11px] text-slate-700 hover:text-violet-700 dark:text-slate-300 dark:hover:text-violet-300 cursor-pointer"
                            >
                              <span>{formatFiscalAccessKey(doc.accessKey).slice(0, 24)}...</span>
                              <Copy className="h-3 w-3 shrink-0" />
                            </button>
                          </td>
                          <td className="px-3 py-3">
                            <StatusBadge label={statusMeta.label} tone={statusMeta.tone} />
                          </td>
                          <td className="px-3 py-3 text-right font-mono font-bold tabular-nums text-slate-900 dark:text-white whitespace-nowrap">
                            <div>{formatBRL(doc.totalCents)}</div>
                            <div className="text-[10px] font-normal text-slate-400">
                              Trib. est. {formatBRL(doc.estimatedTotalTaxCents)}
                            </div>
                          </td>
                          <td className="px-3 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => void downloadFiscalDanfePdf(doc.id, doc.code)}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
                              >
                                <Download className="h-3.5 w-3.5" />
                                <span>DANFE</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setXmlViewerDoc(doc)}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
                              >
                                <Code2 className="h-3.5 w-3.5" />
                                <span>XML</span>
                              </button>
                              {doc.status !== 'CANCELLED' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCancellingFiscalDoc(doc);
                                    setFiscalCancelReason('');
                                  }}
                                  className="rounded-lg border border-rose-200 px-2.5 py-1.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-50 dark:border-rose-900 dark:text-rose-300 dark:hover:bg-rose-950/40 cursor-pointer"
                                >
                                  Cancelar
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </SectionCard>
        </div>
      )}

      {/* MODAIS */}
      <PaymentTerminalModal
        open={terminalModalOpen}
        editing={editingTerminal}
        accounts={data.accounts}
        onClose={() => setTerminalModalOpen(false)}
        onSaved={() => void invalidatePayments()}
      />

      <FiscalDocumentModal
        open={fiscalModalOpen}
        fiscalConfig={data.fiscalConfig}
        customers={data.customers}
        recentPosSales={data.recentPosSales}
        onClose={() => setFiscalModalOpen(false)}
        onIssued={() => void invalidatePayments()}
      />

      {/* Modal Confirmar Recebimento Pix */}
      {confirmingPix && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirmar Recebimento Pix"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          onClick={() => setConfirmingPix(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-lg font-bold text-slate-900 dark:text-white">
              Confirmar Recebimento {confirmingPix.code}
            </h3>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
              Valor:{' '}
              <strong className="font-mono tabular-nums text-slate-900 dark:text-white">
                {formatBRL(confirmingPix.amountCents)}
              </strong>{' '}
              · {confirmingPix.description}
            </p>
            <div className="mt-4 space-y-4">
              <label className="inline-flex items-center gap-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmRegisterInFinance}
                  onChange={(e) => setConfirmRegisterInFinance(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-violet-600"
                />
                <span>Lançar entrada automaticamente no Financeiro</span>
              </label>
              {confirmRegisterInFinance && (
                <FormField label="Conta de Destino">
                  <select
                    value={confirmAccountId}
                    onChange={(e) => setConfirmAccountId(e.target.value)}
                    className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  >
                    {data.accounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.name}
                      </option>
                    ))}
                  </select>
                </FormField>
              )}
            </div>
            <div className="mt-6 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setConfirmingPix(null)}
                className="min-h-[42px] rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
              >
                Voltar
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmPix()}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
              >
                <ShieldCheck className="h-4 w-4" />
                <span>Confirmar Recebimento</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Cancelar Cobrança Pix */}
      {cancellingPix && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Cancelar Cobrança Pix"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          onClick={() => setCancellingPix(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-lg font-bold text-slate-900 dark:text-white">
              Cancelar Cobrança {cancellingPix.code}
            </h3>
            <div className="mt-4">
              <FormField label="Motivo do Cancelamento" required>
                <textarea
                  rows={3}
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  placeholder="Ex.: Cliente pagou em dinheiro ou valor ajustado."
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </FormField>
            </div>
            <div className="mt-6 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setCancellingPix(null)}
                className="min-h-[42px] rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
              >
                Voltar
              </button>
              <button
                type="button"
                onClick={() => void handleCancelPix()}
                className="min-h-[42px] rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 cursor-pointer"
              >
                Confirmar Cancelamento
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Cancelar Documento Fiscal */}
      {cancellingFiscalDoc && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Cancelar Documento Fiscal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          onClick={() => setCancellingFiscalDoc(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-lg font-bold text-slate-900 dark:text-white">
              Cancelar {cancellingFiscalDoc.code}
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {cancellingFiscalDoc.model} Nº {cancellingFiscalDoc.documentNumber} · Chave{' '}
              {cancellingFiscalDoc.accessKey}
            </p>
            <div className="mt-4">
              <FormField label="Justificativa Fiscal" required>
                <textarea
                  rows={3}
                  value={fiscalCancelReason}
                  onChange={(e) => setFiscalCancelReason(e.target.value)}
                  placeholder="Ex.: Erro de preenchimento nos dados do destinatário."
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </FormField>
            </div>
            <div className="mt-6 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setCancellingFiscalDoc(null)}
                className="min-h-[42px] rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
              >
                Voltar
              </button>
              <button
                type="button"
                onClick={() => void handleCancelFiscalDoc()}
                className="min-h-[42px] rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 cursor-pointer"
              >
                Cancelar Documento
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Visualizar XML */}
      {xmlViewerDoc && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Visualizar XML Fiscal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          onClick={() => setXmlViewerDoc(null)}
        >
          <div
            className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <header className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  XML · {xmlViewerDoc.code} ({xmlViewerDoc.model} Nº {xmlViewerDoc.documentNumber})
                </h3>
                <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  Chave: {xmlViewerDoc.accessKey}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setXmlViewerDoc(null)}
                aria-label="Fechar"
                className="rounded-xl p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </header>
            <pre className="flex-1 overflow-auto bg-slate-950 p-5 font-mono text-xs leading-relaxed text-emerald-300">
              {xmlViewerDoc.xmlContent}
            </pre>
            <footer className="flex items-center justify-end gap-3 border-t border-slate-200 bg-slate-50 px-6 py-3.5 dark:border-slate-800 dark:bg-slate-950">
              <button
                type="button"
                onClick={() => void copyText(xmlViewerDoc.xmlContent, 'XML')}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Copy className="h-3.5 w-3.5" />
                <span>Copiar XML</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const blob = new Blob([xmlViewerDoc.xmlContent], {type: 'application/xml;charset=utf-8'});
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `${xmlViewerDoc.accessKey}.xml`;
                  document.body.appendChild(a);
                  a.click();
                  a.remove();
                  URL.revokeObjectURL(url);
                }}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-700 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Baixar .XML</span>
              </button>
            </footer>
          </div>
        </div>
      )}
    </div>
  );
}
