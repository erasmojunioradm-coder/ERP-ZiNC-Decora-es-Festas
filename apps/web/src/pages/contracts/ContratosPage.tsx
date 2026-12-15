import {useQuery} from '@tanstack/react-query';
import {
  CONTRACT_LEGAL_REVIEW_NOTICE,
  CONTRACT_SIGNATURE_METHOD_LABELS,
  CONTRACT_STATUS_META,
  CONTRACT_TYPE_LABELS,
  formatBRL,
  type ContractStatus,
  type ContractType,
} from '@zinc/shared';
import {
  AlertTriangle,
  BookOpenCheck,
  Clock,
  Download,
  FileSignature,
  Plus,
  Search,
  ShieldAlert,
} from 'lucide-react';
import {useEffect, useState} from 'react';
import {useSearchParams} from 'react-router-dom';
import {ContractDetailModal} from '../../components/contracts/ContractDetailModal.js';
import {ContractFormModal} from '../../components/contracts/ContractFormModal.js';
import {ContractTemplatesPanel} from '../../components/contracts/ContractTemplatesPanel.js';
import {
  downloadContractPdf,
  type ContractSummaryRecord,
} from '../../components/contracts/contract-types.js';
import {
  EmptyState,
  PageHeader,
  StatCard,
  StatusBadge,
  useToast,
} from '../../components/ui/index.js';
import {useAuth} from '../../context/AuthContext.js';
import {apiFetch} from '../../lib/api.js';

interface ContractsListResponse {
  contracts: ContractSummaryRecord[];
  alerts: {
    draftCount: number;
    awaitingSignatureCount: number;
    unsignedTotalCount: number;
    activeCount: number;
    expiringCount: number;
  };
  legalReviewNotice: string;
}

export function ContratosPage() {
  const {user, hasPermission} = useAuth();
  const {showToast} = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const canEdit = Boolean(user?.isOwner) || hasPermission('contracts:edit');

  const [sectionTab, setSectionTab] = useState<'list' | 'templates'>('list');
  const [searchText, setSearchText] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [typeFilter, setTypeFilter] = useState<string>('');
  const [unsignedOnly, setUnsignedOnly] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [selectedContractId, setSelectedContractId] = useState<string | null>(null);

  useEffect(() => {
    const openId = searchParams.get('open');
    if (openId) {
      setSelectedContractId(openId);
      setSectionTab('list');
    }
  }, [searchParams]);

  const contractsQuery = useQuery({
    queryKey: ['contracts-list', searchText, statusFilter, typeFilter, unsignedOnly],
    queryFn: () => {
      const params = new URLSearchParams();
      if (searchText.trim()) params.set('q', searchText.trim());
      if (statusFilter) params.set('status', statusFilter);
      if (typeFilter) params.set('contractType', typeFilter);
      if (unsignedOnly) params.set('unsignedOnly', 'true');
      const qs = params.toString();
      return apiFetch<ContractsListResponse>(`/api/v1/contracts${qs ? `?${qs}` : ''}`);
    },
  });

  const contracts = contractsQuery.data?.contracts ?? [];
  const alerts = contractsQuery.data?.alerts ?? {
    draftCount: 0,
    awaitingSignatureCount: 0,
    unsignedTotalCount: 0,
    activeCount: 0,
    expiringCount: 0,
  };

  const activeTotalCents = contracts
    .filter((c) => c.status === 'ACTIVE')
    .reduce((sum, c) => sum + (c.totalCents ?? 0), 0);

  const handleCloseDetail = () => {
    setSelectedContractId(null);
    if (searchParams.has('open')) {
      const next = new URLSearchParams(searchParams);
      next.delete('open');
      setSearchParams(next, {replace: true});
    }
  };

  const handlePdfDownload = async (contract: ContractSummaryRecord) => {
    try {
      await downloadContractPdf(contract.id, contract.code);
    } catch (err) {
      showToast({
        title: 'Não foi possível gerar o PDF',
        description: (err as Error).message,
        tone: 'error',
      });
    }
  };

  return (
    <div className="min-w-0 space-y-4">
      <PageHeader
        kicker="Comercial, Documentos e Garantias · ZiNC Decorações & Festas"
        title="Contratos & Assinaturas"
        subtitle="Gere minutas automáticas a partir de orçamentos ou locações, colete assinaturas na tela ou por link com código de confirmação, gerencie aditivos e emita PDFs 100% offline."
        actions={
          <div className="flex flex-wrap items-center gap-2.5">
            {canEdit && (
              <button
                type="button"
                onClick={() => setFormOpen(true)}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-violet-600 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-700 cursor-pointer"
              >
                <Plus className="h-4 w-4" />
                Novo Contrato
              </button>
            )}
          </div>
        }
      />

      {/* Aviso jurídico institucional obrigatório */}
      <div className="flex items-start gap-2.5 rounded-2xl border border-amber-300 bg-amber-50/90 p-3 text-xs text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/35 dark:text-amber-200">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
        <span>{CONTRACT_LEGAL_REVIEW_NOTICE}</span>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Contratos Ativos / Assinados"
          value={alerts.activeCount}
          hint="Com vigência confirmada na loja"
          icon={FileSignature}
          tone="emerald"
          onClick={() => {
            setSectionTab('list');
            setUnsignedOnly(false);
            setStatusFilter('ACTIVE');
          }}
        />
        <StatCard
          label="Pendentes de Assinatura"
          value={alerts.unsignedTotalCount}
          hint={`${alerts.draftCount} rascunho(s) · ${alerts.awaitingSignatureCount} aguardando cliente`}
          icon={ShieldAlert}
          tone={alerts.unsignedTotalCount > 0 ? 'amber' : 'neutral'}
          onClick={() => {
            setSectionTab('list');
            setStatusFilter('');
            setUnsignedOnly(true);
          }}
        />
        <StatCard
          label="Vencendo em até 7 dias"
          value={alerts.expiringCount}
          hint="Contratos ativos próximos da devolução/entrega"
          icon={Clock}
          tone={alerts.expiringCount > 0 ? 'rose' : 'neutral'}
          onClick={() => {
            setSectionTab('list');
            setUnsignedOnly(false);
            setStatusFilter('ACTIVE');
          }}
        />
        <StatCard
          label="Valor Contratado Ativo (lista)"
          value={formatBRL(activeTotalCents)}
          hint="Soma dos contratos ativos filtrados"
          icon={BookOpenCheck}
          tone="violet"
        />
      </div>

      {/* Alerta operacional destacado quando houver contratos sem assinatura ou a vencer */}
      {(alerts.unsignedTotalCount > 0 || alerts.expiringCount > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50/75 px-4 py-3 text-xs text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200">
          <div className="flex items-center gap-2 font-semibold">
            <ShieldAlert className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
            <span>
              Atenção contratual:{' '}
              {alerts.unsignedTotalCount > 0 &&
                `${alerts.unsignedTotalCount} contrato(s) ainda sem assinatura`}
              {alerts.unsignedTotalCount > 0 && alerts.expiringCount > 0 && ' · '}
              {alerts.expiringCount > 0 &&
                `${alerts.expiringCount} contrato(s) vencendo nos próximos 7 dias`}
              .
            </span>
          </div>
          {alerts.unsignedTotalCount > 0 && (
            <button
              type="button"
              onClick={() => {
                setSectionTab('list');
                setStatusFilter('');
                setUnsignedOnly(true);
              }}
              className="rounded-lg border border-rose-300 bg-white px-3 py-1 font-semibold text-rose-700 hover:bg-rose-50 dark:border-rose-800 dark:bg-slate-900 dark:text-rose-300 cursor-pointer"
            >
              Ver Sem Assinatura
            </button>
          )}
        </div>
      )}

      {/* Abas internas */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
        <button
          type="button"
          onClick={() => setSectionTab('list')}
          className={`min-h-[40px] rounded-xl px-4 py-2 text-xs font-semibold transition-colors cursor-pointer ${
            sectionTab === 'list'
              ? 'bg-violet-600 text-white'
              : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
          }`}
        >
          Contratos Emitidos ({contracts.length})
        </button>
        <button
          type="button"
          onClick={() => setSectionTab('templates')}
          className={`min-h-[40px] rounded-xl px-4 py-2 text-xs font-semibold transition-colors cursor-pointer ${
            sectionTab === 'templates'
              ? 'bg-violet-600 text-white'
              : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
          }`}
        >
          Modelos &amp; Biblioteca de Cláusulas
        </button>
      </div>

      {sectionTab === 'templates' ? (
        <ContractTemplatesPanel canEdit={canEdit} />
      ) : (
        <div className="space-y-4">
          {/* Barra de filtros */}
          <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="Buscar por código CTR, nome do cliente ou CPF/CNPJ..."
                className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-white pl-9 pr-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>

            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                if (e.target.value) setUnsignedOnly(false);
              }}
              aria-label="Filtrar por status do contrato"
              className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
            >
              <option value="">Todos os status</option>
              {Object.entries(CONTRACT_STATUS_META).map(([k, meta]) => (
                <option key={k} value={k}>
                  {meta.label}
                </option>
              ))}
            </select>

            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              aria-label="Filtrar por modalidade do contrato"
              className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
            >
              <option value="">Todas as modalidades</option>
              {Object.entries(CONTRACT_TYPE_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>

            <label className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-slate-200 px-3 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={unsignedOnly}
                onChange={(e) => {
                  setUnsignedOnly(e.target.checked);
                  if (e.target.checked) setStatusFilter('');
                }}
              />
              Somente Sem Assinatura
            </label>
          </div>

          {/* Lista tabular */}
          {contractsQuery.isLoading ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
              Carregando contratos da loja...
            </div>
          ) : contracts.length === 0 ? (
            <EmptyState
              title="Nenhum contrato encontrado"
              description="Emita um contrato diretamente de um orçamento, de uma locação existente ou crie um contrato avulso sem redigitar os dados do cliente."
              actionLabel={canEdit ? 'Emitir Primeiro Contrato' : undefined}
              onAction={canEdit ? () => setFormOpen(true) : undefined}
            />
          ) : (
            <div className="max-h-[60vh] overflow-auto rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
              <table className="w-full min-w-[820px] border-collapse text-left text-xs">
                <thead className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur-xs dark:bg-slate-950/95">
                  <tr className="border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:border-slate-800 dark:text-slate-400">
                    <th className="px-4 py-3">Contrato</th>
                    <th className="px-4 py-3">Cliente</th>
                    <th className="px-4 py-3">Modalidade / Período</th>
                    <th className="px-4 py-3 text-right">Valor / Caução</th>
                    <th className="px-4 py-3">Status &amp; Assinatura</th>
                    <th className="px-4 py-3 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {contracts.map((c) => {
                    const statusMeta = CONTRACT_STATUS_META[c.status as ContractStatus];
                    return (
                      <tr
                        key={c.id}
                        className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="px-4 py-3.5 align-top">
                          <button
                            type="button"
                            onClick={() => setSelectedContractId(c.id)}
                            className="font-mono text-xs font-bold text-violet-700 hover:underline dark:text-violet-300 cursor-pointer"
                          >
                            {c.code}
                          </button>
                          <p className="mt-0.5 text-[11px] text-slate-400">
                            v{c.versionNumber}
                            {c.addendaCount > 0 ? ` · ${c.addendaCount} aditivo(s)` : ''}
                          </p>
                        </td>

                        <td className="px-4 py-3.5 align-top">
                          <p className="font-semibold text-slate-900 dark:text-white">
                            {c.customerName}
                          </p>
                          <p className="mt-0.5 text-[11px] text-slate-500">
                            {c.customerDocument || 'CPF/CNPJ não informado'}
                            {c.customerPhone ? ` · ${c.customerPhone}` : ''}
                          </p>
                        </td>

                        <td className="px-4 py-3.5 align-top">
                          <p className="font-medium text-slate-800 dark:text-slate-200">
                            {CONTRACT_TYPE_LABELS[c.contractType as ContractType] ?? c.contractType}
                          </p>
                          <p className="mt-0.5 font-mono text-[11px] text-slate-500">
                            {c.pickupDate ? `${c.pickupDate} até ${c.returnDate || '-'}` : 'Sem data definida'}
                          </p>
                        </td>

                        <td className="px-4 py-3.5 text-right align-top">
                          <p className="font-bold tabular-nums text-slate-900 dark:text-white">
                            {formatBRL(c.totalCents ?? 0)}
                          </p>
                          <p className="mt-0.5 text-[11px] tabular-nums text-slate-500">
                            Caução: {formatBRL(c.depositCents ?? 0)}
                          </p>
                        </td>

                        <td className="px-4 py-3.5 align-top space-y-1">
                          <StatusBadge
                            tone={statusMeta?.tone ?? 'neutral'}
                            label={statusMeta?.label ?? c.status}
                          />
                          {c.signedAt ? (
                            <p className="text-[11px] text-emerald-700 dark:text-emerald-300">
                              {c.signatureMethod
                                ? CONTRACT_SIGNATURE_METHOD_LABELS[c.signatureMethod] ?? c.signatureMethod
                                : 'Assinado'}
                            </p>
                          ) : (
                            <p className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
                              Pendente de assinatura
                            </p>
                          )}
                          {c.isExpiringSoon && (
                            <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                              Vence em breve ({c.returnDate})
                            </p>
                          )}
                        </td>

                        <td className="px-4 py-3.5 text-right align-top">
                          <div className="inline-flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => void handlePdfDownload(c)}
                              title="Baixar PDF do contrato"
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              <Download className="h-3.5 w-3.5 text-violet-600" />
                              PDF
                            </button>
                            <button
                              type="button"
                              onClick={() => setSelectedContractId(c.id)}
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-violet-600 px-3 py-1 text-xs font-semibold text-white hover:bg-violet-700 cursor-pointer"
                            >
                              {c.signedAt ? 'Detalhes' : 'Abrir / Assinar'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <ContractFormModal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        onCreated={(contractId) => setSelectedContractId(contractId)}
      />

      <ContractDetailModal contractId={selectedContractId} onClose={handleCloseDetail} />
    </div>
  );
}
