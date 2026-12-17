import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {
  CONTRACT_LEGAL_REVIEW_NOTICE,
  CONTRACT_SIGNATURE_METHOD_LABELS,
  CONTRACT_STATUS_META,
  CONTRACT_TYPE_LABELS,
  formatBRL,
  parseBRLToCents,
  RENTAL_DELIVERY_MODE_LABELS,
  type RentalDeliveryMode,
} from '@zinc/shared';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  FilePlus2,
  FileSignature,
  History,
  MessageCircle,
  Printer,
  Send,
  ShieldCheck,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import {useEffect, useState, type ChangeEvent} from 'react';
import {useAuth} from '../../context/AuthContext.js';
import {apiFetch} from '../../lib/api.js';
import {StatusBadge, useToast} from '../ui/index.js';
import {SignaturePadCanvas} from './SignaturePadCanvas.js';
import {
  downloadContractPdf,
  printContractPdf,
  type ContractDetailRecord,
} from './contract-types.js';

interface ContractDetailModalProps {
  contractId: string | null;
  onClose: () => void;
}

export function ContractDetailModal({contractId, onClose}: ContractDetailModalProps) {
  const {showToast} = useToast();
  const {user, hasPermission} = useAuth();
  const queryClient = useQueryClient();

  const canEdit = Boolean(user?.isOwner) || hasPermission('contracts:edit');

  const [tab, setTab] = useState<'document' | 'sign' | 'addenda' | 'cancel'>('document');
  const [editingBody, setEditingBody] = useState('');
  const [isEditingText, setIsEditingText] = useState(false);

  // Assinatura presencial
  const [signerName, setSignerName] = useState('');
  const [signerDoc, setSignerDoc] = useState('');
  const [signaturePng, setSignaturePng] = useState<string | null>(null);
  const [signalAccountId, setSignalAccountId] = useState('');

  // Envio via link + código
  const [sendChannel, setSendChannel] = useState<'WHATSAPP' | 'EMAIL' | 'LINK'>('WHATSAPP');
  const [sentLinkInfo, setSentLinkInfo] = useState<{
    signUrl: string;
    confirmationCode: string;
    whatsappUrl: string;
    expiresAt: string;
  } | null>(null);

  // Aditivo
  const [addTitle, setAddTitle] = useState('');
  const [addReason, setAddReason] = useState('');
  const [addPickupDate, setAddPickupDate] = useState('');
  const [addReturnDate, setAddReturnDate] = useState('');
  const [addDepositText, setAddDepositText] = useState('');
  const [addInstallments, setAddInstallments] = useState(1);
  const [addExtraClause, setAddExtraClause] = useState('');

  // Cancelamento / Distrato
  const [cancelReason, setCancelReason] = useState('');
  const [cancelFeeText, setCancelFeeText] = useState('0,00');
  const [distratoNotes, setDistratoNotes] = useState('');
  const [cancelOpenInst, setCancelOpenInst] = useState(true);
  const [releaseRental, setReleaseRental] = useState(true);

  const detailQuery = useQuery({
    queryKey: ['contract-detail', contractId],
    enabled: Boolean(contractId),
    queryFn: () =>
      apiFetch<{contract: ContractDetailRecord}>(`/api/v1/contracts/${contractId}`),
  });

  const accountsQuery = useQuery({
    queryKey: ['finance-accounts-for-contract'],
    enabled: Boolean(contractId),
    queryFn: () =>
      apiFetch<{accounts: Array<{id: string; name: string; active: boolean}>}>(
        '/api/v1/finance/accounts',
      ),
  });

  const contract = detailQuery.data?.contract;

  useEffect(() => {
    if (!contract) return;
    setEditingBody(contract.renderedBody);
    setSignerName(contract.customerName);
    setSignerDoc(contract.customerDocument ?? '');
    setAddPickupDate(contract.pickupDate ?? '');
    setAddReturnDate(contract.returnDate ?? '');
    setAddDepositText((contract.depositCents / 100).toFixed(2).replace('.', ','));
    setAddInstallments(contract.installmentCount || 1);
    setIsEditingText(false);
    setSentLinkInfo(null);
  }, [contract?.id]);

  const invalidateAll = () => {
    void queryClient.invalidateQueries({queryKey: ['contract-detail', contractId]});
    void queryClient.invalidateQueries({queryKey: ['contracts-list']});
    void queryClient.invalidateQueries({queryKey: ['rentals-list']});
    void queryClient.invalidateQueries({queryKey: ['quotes-list']});
    void queryClient.invalidateQueries({queryKey: ['rental-operational-summary']});
  };

  const saveDraftMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/contracts/${contractId}`, {
        method: 'PATCH',
        body: {renderedBody: editingBody, reason: 'Edição manual do texto na minuta'},
      }),
    onSuccess: () => {
      setIsEditingText(false);
      invalidateAll();
      showToast({title: 'Minuta do contrato salva', tone: 'success'});
    },
    onError: (err: Error) => {
      showToast({title: 'Erro ao salvar minuta', description: err.message, tone: 'error'});
    },
  });

  const sendLinkMutation = useMutation({
    mutationFn: () =>
      apiFetch<{
        signUrl: string;
        confirmationCode: string;
        whatsappUrl: string;
        expiresAt: string;
      }>(`/api/v1/contracts/${contractId}/send-for-signature`, {
        method: 'POST',
        body: {
          channel: sendChannel,
          baseWebUrl: window.location.origin,
        },
      }),
    onSuccess: (res) => {
      setSentLinkInfo(res);
      invalidateAll();
      showToast({
        title: 'Link e código de confirmação gerados',
        description: `Código: ${res.confirmationCode}`,
        tone: 'success',
      });
    },
    onError: (err: Error) => {
      showToast({title: 'Erro ao gerar link', description: err.message, tone: 'error'});
    },
  });

  const signInPersonMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/contracts/${contractId}/sign-in-person`, {
        method: 'POST',
        body: {
          signerName,
          signerDocument: signerDoc || null,
          signatureImageDataUrl: signaturePng,
          signalAccountId: signalAccountId || null,
        },
      }),
    onSuccess: () => {
      invalidateAll();
      showToast({
        title: 'Contrato assinado e ativado!',
        description: 'Acervo reservado e lançamento financeiro sincronizado.',
        tone: 'success',
      });
      setTab('document');
    },
    onError: (err: Error) => {
      showToast({title: 'Erro na assinatura', description: err.message, tone: 'error'});
    },
  });

  const uploadPhysicalMutation = useMutation({
    mutationFn: async (file: File) => {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Falha ao ler o arquivo selecionado.'));
        reader.readAsDataURL(file);
      });
      return apiFetch(`/api/v1/contracts/${contractId}/upload-physical`, {
        method: 'POST',
        body: {
          fileName: file.name,
          mimeType: file.type,
          dataBase64: base64,
          signerName,
          signerDocument: signerDoc || null,
          signalAccountId: signalAccountId || null,
        },
      });
    },
    onSuccess: () => {
      invalidateAll();
      showToast({
        title: 'Via física assinada anexada!',
        description: 'Contrato ativado e integrado com reserva e financeiro.',
        tone: 'success',
      });
      setTab('document');
    },
    onError: (err: Error) => {
      showToast({title: 'Erro no upload físico', description: err.message, tone: 'error'});
    },
  });

  const addendumMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/contracts/${contractId}/addenda`, {
        method: 'POST',
        body: {
          title: addTitle,
          reason: addReason,
          newPickupDate: addPickupDate || null,
          newReturnDate: addReturnDate || null,
          depositCents: Math.max(0, parseBRLToCents(addDepositText || '0')),
          installmentCount: addInstallments,
          extraClauseText: addExtraClause || null,
        },
      }),
    onSuccess: () => {
      setAddTitle('');
      setAddReason('');
      setAddExtraClause('');
      invalidateAll();
      showToast({
        title: 'Aditivo aplicado!',
        description: 'Totais, parcelas e reservas recalculados automaticamente.',
        tone: 'success',
      });
    },
    onError: (err: Error) => {
      showToast({title: 'Erro ao aplicar aditivo', description: err.message, tone: 'error'});
    },
  });

  const completeMutation = useMutation({
    mutationFn: () => apiFetch(`/api/v1/contracts/${contractId}/complete`, {method: 'POST'}),
    onSuccess: () => {
      invalidateAll();
      showToast({title: 'Contrato marcado como concluído', tone: 'success'});
    },
    onError: (err: Error) => {
      showToast({title: 'Erro ao concluir', description: err.message, tone: 'error'});
    },
  });

  const cancelMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/contracts/${contractId}/cancel`, {
        method: 'POST',
        body: {
          reason: cancelReason,
          cancellationFeeCents: Math.max(0, parseBRLToCents(cancelFeeText || '0')),
          distratoNotes: distratoNotes || null,
          cancelOpenInstallments: cancelOpenInst,
          releaseRentalOrder: releaseRental,
        },
      }),
    onSuccess: () => {
      invalidateAll();
      showToast({
        title: 'Contrato cancelado (distrato registrado)',
        tone: 'success',
      });
      setTab('document');
    },
    onError: (err: Error) => {
      showToast({title: 'Erro ao cancelar contrato', description: err.message, tone: 'error'});
    },
  });

  if (!contractId) return null;

  const handlePhysicalFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    uploadPhysicalMutation.mutate(file);
    e.target.value = '';
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
      <div className="flex max-h-[94vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        {/* Cabeçalho */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                {contract ? `${contract.code} — ${contract.customerName}` : 'Carregando contrato...'}
              </h2>
              {contract && (
                <>
                  <StatusBadge
                    tone={CONTRACT_STATUS_META[contract.status]?.tone ?? 'neutral'}
                    label={CONTRACT_STATUS_META[contract.status]?.label ?? contract.status}
                  />
                  <span className="font-mono text-xs text-slate-400">
                    v{contract.versionNumber}
                  </span>
                </>
              )}
            </div>
            {contract && (
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {CONTRACT_TYPE_LABELS[contract.contractType]} · Total:{' '}
                <strong className="tabular-nums">{formatBRL(contract.totalCents)}</strong> · Caução:{' '}
                <strong className="tabular-nums">{formatBRL(contract.depositCents)}</strong>
                {contract.rentalOrder ? ` · Locação ${contract.rentalOrder.code}` : ''}
                {contract.financeEntry ? ` · Financeiro ${contract.financeEntry.code}` : ''}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {contract && (
              <>
                <button
                  type="button"
                  onClick={() => void downloadContractPdf(contract.id, contract.code)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5 text-violet-600" />
                  Baixar PDF
                </button>
                <button
                  type="button"
                  onClick={() => void printContractPdf(contract.id)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Printer className="h-3.5 w-3.5" />
                  Imprimir
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Abas internas */}
        {contract && (
          <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 bg-slate-50 px-6 py-2.5 dark:border-slate-800 dark:bg-slate-950">
            {(
              [
                ['document', 'Minuta, Itens & Parcelas', FileSignature],
                ['sign', 'Assinatura Digital & Física', ShieldCheck],
                ['addenda', `Aditivos & Versões (${contract.addendaCount})`, History],
                ['cancel', 'Conclusão / Distrato', XCircle],
              ] as const
            ).map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  tab === key
                    ? 'bg-white text-violet-700 shadow-2xs dark:bg-slate-900 dark:text-violet-300'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-6 py-5">
          {detailQuery.isLoading || !contract ? (
            <div className="py-12 text-center text-sm text-slate-500">Carregando contrato...</div>
          ) : tab === 'document' ? (
            <div className="space-y-5">
              {/* Prova de assinatura se já assinado */}
              {contract.signedAt && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 dark:border-emerald-900/60 dark:bg-emerald-950/30">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="space-y-1 text-xs">
                      <p className="flex items-center gap-1.5 font-bold text-emerald-800 dark:text-emerald-300">
                        <CheckCircle2 className="h-4 w-4" />
                        Contrato Assinado —{' '}
                        {contract.signatureMethod
                          ? CONTRACT_SIGNATURE_METHOD_LABELS[contract.signatureMethod]
                          : 'Confirmado'}
                      </p>
                      <p className="text-emerald-700 dark:text-emerald-200">
                        Assinante: <strong>{contract.signerName}</strong>
                        {contract.signerDocument ? ` (${contract.signerDocument})` : ''} · IP:{' '}
                        {contract.signedIp || '-'} · Data:{' '}
                        {new Date(contract.signedAt).toLocaleString('pt-BR')}
                      </p>
                      {contract.physicalAttachmentName && (
                        <p className="text-emerald-700 dark:text-emerald-200">
                          Arquivo físico anexado: <strong>{contract.physicalAttachmentName}</strong>
                        </p>
                      )}
                      {contract.signedDocumentHash && (
                        <p className="font-mono text-[11px] text-emerald-700/80 dark:text-emerald-300/80">
                          SHA-256: {contract.signedDocumentHash}
                        </p>
                      )}
                    </div>
                    {contract.signatureImageDataUrl && (
                      <div className="rounded-lg border border-emerald-200 bg-white p-1.5">
                        <img
                          src={contract.signatureImageDataUrl}
                          alt="Assinatura coletada"
                          className="h-14 w-auto object-contain"
                        />
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Aviso jurídico */}
              <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/30 dark:text-amber-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <span>{CONTRACT_LEGAL_REVIEW_NOTICE}</span>
              </div>

              {/* Resumo Logístico & Itens */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                <div className="rounded-xl border border-slate-200 p-4 text-xs dark:border-slate-800">
                  <p className="font-bold text-slate-800 dark:text-white">Partes e Período</p>
                  <div className="mt-2 space-y-1 text-slate-600 dark:text-slate-300">
                    <p>
                      Cliente: <strong>{contract.customerName}</strong>
                    </p>
                    <p>CPF/CNPJ: {contract.customerDocument || '-'}</p>
                    <p>
                      Retirada: {contract.pickupDate || '-'} {contract.pickupTime || ''}
                    </p>
                    <p>
                      Devolução: {contract.returnDate || '-'} {contract.returnTime || ''}
                    </p>
                    <p>
                      Modalidade:{' '}
                      {RENTAL_DELIVERY_MODE_LABELS[
                        (contract.deliveryMode as RentalDeliveryMode) ?? 'PICKUP_STORE'
                      ] ?? contract.deliveryMode}
                    </p>
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 p-4 text-xs dark:border-slate-800 lg:col-span-2">
                  <p className="font-bold text-slate-800 dark:text-white">
                    Itens do Contrato ({contract.items.length})
                  </p>
                  <div className="mt-2 max-h-36 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                    {contract.items.map((it, idx) => (
                      <div key={idx} className="flex items-center justify-between py-1.5">
                        <div>
                          <span className="font-semibold text-slate-900 dark:text-white">
                            {it.quantity}x {it.name}
                          </span>
                          <span className="ml-2 font-mono text-[11px] text-slate-400">
                            {it.code}
                          </span>
                        </div>
                        <span className="font-semibold tabular-nums text-slate-800 dark:text-slate-200">
                          {formatBRL(it.totalCents)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Texto integral / edição se DRAFT */}
              <div className="space-y-2 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold text-slate-800 dark:text-white">
                    Texto Renderizado do Contrato (v{contract.versionNumber})
                  </p>
                  {canEdit &&
                    ['DRAFT', 'AWAITING_SIGNATURE'].includes(contract.status) &&
                    (!isEditingText ? (
                      <button
                        type="button"
                        onClick={() => setIsEditingText(true)}
                        className="rounded-lg border border-slate-200 px-3 py-1 text-xs font-semibold text-violet-700 hover:bg-violet-50 dark:border-slate-700 dark:text-violet-300 cursor-pointer"
                      >
                        Editar texto da minuta
                      </button>
                    ) : (
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingBody(contract.renderedBody);
                            setIsEditingText(false);
                          }}
                          className="rounded-lg border border-slate-200 px-3 py-1 text-xs font-semibold text-slate-600 cursor-pointer"
                        >
                          Descartar
                        </button>
                        <button
                          type="button"
                          disabled={saveDraftMutation.isPending}
                          onClick={() => saveDraftMutation.mutate()}
                          className="rounded-lg bg-violet-600 px-3 py-1 text-xs font-semibold text-white hover:bg-violet-700 cursor-pointer"
                        >
                          Salvar minuta
                        </button>
                      </div>
                    ))}
                </div>

                {isEditingText ? (
                  <textarea
                    rows={14}
                    value={editingBody}
                    onChange={(e) => setEditingBody(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white p-3 font-mono text-xs leading-relaxed text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                  />
                ) : (
                  <pre className="max-h-72 overflow-y-auto whitespace-pre-wrap rounded-xl bg-slate-50 p-4 font-sans text-xs leading-relaxed text-slate-700 dark:bg-slate-950 dark:text-slate-300">
                    {contract.renderedBody}
                  </pre>
                )}
              </div>

              {/* Cronograma Financeiro */}
              {contract.financeEntry && contract.financeEntry.installments.length > 0 && (
                <div className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                  <p className="mb-2 text-xs font-bold text-slate-800 dark:text-white">
                    Parcelas Financeiras Vinculadas ({contract.financeEntry.code})
                  </p>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    {contract.financeEntry.installments.map((inst) => (
                      <div
                        key={inst.id}
                        className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-800"
                      >
                        <div>
                          <p className="font-semibold text-slate-800 dark:text-slate-200">
                            Parcela {inst.installmentNumber}/{inst.totalInstallments}
                          </p>
                          <p className="font-mono text-[11px] text-slate-500">Venc: {inst.dueDate}</p>
                        </div>
                        <div className="text-right">
                          <p className="font-bold tabular-nums text-slate-900 dark:text-white">
                            {formatBRL(inst.amountCents)}
                          </p>
                          <p className="text-[11px] font-semibold text-slate-500">{inst.status}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : tab === 'sign' ? (
            <div className="space-y-6">
              {!['DRAFT', 'AWAITING_SIGNATURE'].includes(contract.status) && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300">
                  Este contrato está no status <strong>{CONTRACT_STATUS_META[contract.status]?.label}</strong>.
                  {contract.status === 'ACTIVE' &&
                    ' Você ainda pode anexar uma via física digitalizada abaixo se precisar substituir o comprovante.'}
                </div>
              )}

              {/* Opção 1: Enviar link + código de confirmação */}
              {canEdit && ['DRAFT', 'AWAITING_SIGNATURE'].includes(contract.status) && (
                <div className="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                        1. Enviar para Assinatura via Link + Código de Confirmação
                      </h3>
                      <p className="text-xs text-slate-500">
                        Gera um link exclusivo e um código de confirmação de 8 caracteres para enviar
                        no WhatsApp ou e-mail do cliente.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <select
                        value={sendChannel}
                        onChange={(e) =>
                          setSendChannel(e.target.value as 'WHATSAPP' | 'EMAIL' | 'LINK')
                        }
                        className="rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      >
                        <option value="WHATSAPP">WhatsApp</option>
                        <option value="EMAIL">E-mail</option>
                        <option value="LINK">Link avulso</option>
                      </select>
                      <button
                        type="button"
                        disabled={sendLinkMutation.isPending}
                        onClick={() => sendLinkMutation.mutate()}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-700 cursor-pointer"
                      >
                        <Send className="h-3.5 w-3.5" />
                        {sendLinkMutation.isPending ? 'Gerando...' : 'Gerar Link e Código'}
                      </button>
                    </div>
                  </div>

                  {sentLinkInfo && (
                    <div className="space-y-2 rounded-xl border border-violet-200 bg-violet-50/70 p-3.5 text-xs dark:border-violet-800 dark:bg-violet-950/40">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span>
                          Código de confirmação:{' '}
                          <strong className="font-mono text-sm text-violet-700 dark:text-violet-300">
                            {sentLinkInfo.confirmationCode}
                          </strong>
                        </span>
                        <a
                          href={sentLinkInfo.whatsappUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-700"
                        >
                          <MessageCircle className="h-3.5 w-3.5" />
                          Enviar no WhatsApp
                        </a>
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          readOnly
                          value={sentLinkInfo.signUrl}
                          className="w-full rounded-lg border border-violet-200 bg-white px-2.5 py-1.5 font-mono text-[11px] dark:border-violet-800 dark:bg-slate-950"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard.writeText(
                              `${sentLinkInfo.signUrl}\nCódigo: ${sentLinkInfo.confirmationCode}`,
                            );
                            showToast({title: 'Link e código copiados', tone: 'success'});
                          }}
                          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-violet-300 bg-white px-2.5 py-1.5 font-semibold text-violet-700 hover:bg-violet-50 cursor-pointer"
                        >
                          <Copy className="h-3.5 w-3.5" />
                          Copiar
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Opção 2: Assinatura presencial na tela */}
              {canEdit && ['DRAFT', 'AWAITING_SIGNATURE'].includes(contract.status) && (
                <div className="space-y-4 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      2. Assinar na Tela (Balcão / Tablet)
                    </h3>
                    <p className="text-xs text-slate-500">
                      Coleta a assinatura no balcão, registra IP/data/hash SHA-256 e ativa o contrato
                      imediatamente.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                        Nome completo do assinante
                      </label>
                      <input
                        type="text"
                        value={signerName}
                        onChange={(e) => setSignerName(e.target.value)}
                        className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                        CPF / CNPJ do assinante
                      </label>
                      <input
                        type="text"
                        value={signerDoc}
                        onChange={(e) => setSignerDoc(e.target.value)}
                        className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                        Baixar sinal na conta (opcional)
                      </label>
                      <select
                        value={signalAccountId}
                        onChange={(e) => setSignalAccountId(e.target.value)}
                        className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      >
                        <option value="">Não baixar sinal agora</option>
                        {(accountsQuery.data?.accounts ?? [])
                          .filter((a) => a.active)
                          .map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name}
                            </option>
                          ))}
                      </select>
                    </div>
                  </div>

                  <SignaturePadCanvas onChange={setSignaturePng} />

                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={!signaturePng || !signerName.trim() || signInPersonMutation.isPending}
                      onClick={() => signInPersonMutation.mutate()}
                      className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      {signInPersonMutation.isPending
                        ? 'Registrando assinatura...'
                        : 'Confirmar Assinatura e Ativar Contrato'}
                    </button>
                  </div>
                </div>
              )}

              {/* Opção 3: Upload físico */}
              {canEdit && ['DRAFT', 'AWAITING_SIGNATURE', 'ACTIVE'].includes(contract.status) && (
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      3. Anexar Contrato Físico Assinado
                    </h3>
                    <p className="text-xs text-slate-500">
                      Envie a foto ou PDF digitalizado com assinatura manuscrita (até 5 MB).
                    </p>
                  </div>
                  <label className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 cursor-pointer">
                    <Upload className="h-4 w-4 text-violet-600" />
                    {uploadPhysicalMutation.isPending ? 'Enviando...' : 'Selecionar PDF / Foto'}
                    <input
                      type="file"
                      accept="application/pdf,image/png,image/jpeg"
                      onChange={handlePhysicalFileChange}
                      className="hidden"
                    />
                  </label>
                </div>
              )}
            </div>
          ) : tab === 'addenda' ? (
            <div className="space-y-6">
              {canEdit && ['ACTIVE', 'AWAITING_SIGNATURE'].includes(contract.status) && (
                <div className="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                  <div className="flex items-center gap-2">
                    <FilePlus2 className="h-4 w-4 text-violet-600" />
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Criar Aditivo Contratual (recalcula parcelas e datas no acervo)
                    </h3>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <input
                      type="text"
                      placeholder="Título do aditivo (ex: Prorrogação de data)"
                      value={addTitle}
                      onChange={(e) => setAddTitle(e.target.value)}
                      className="rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                    <input
                      type="text"
                      placeholder="Motivo / justificativa"
                      value={addReason}
                      onChange={(e) => setAddReason(e.target.value)}
                      className="rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-500">
                        Nova Retirada
                      </label>
                      <input
                        type="date"
                        value={addPickupDate}
                        onChange={(e) => setAddPickupDate(e.target.value)}
                        className="w-full rounded-xl border border-slate-200 px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-500">
                        Nova Devolução
                      </label>
                      <input
                        type="date"
                        value={addReturnDate}
                        onChange={(e) => setAddReturnDate(e.target.value)}
                        className="w-full rounded-xl border border-slate-200 px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-500">
                        Nova Caução (R$)
                      </label>
                      <input
                        type="text"
                        value={addDepositText}
                        onChange={(e) => setAddDepositText(e.target.value)}
                        className="w-full rounded-xl border border-slate-200 px-2.5 py-2 text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-500">
                        Total de Parcelas
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={24}
                        value={addInstallments}
                        onChange={(e) =>
                          setAddInstallments(Math.max(1, Number(e.target.value) || 1))
                        }
                        className="w-full rounded-xl border border-slate-200 px-2.5 py-2 text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      />
                    </div>
                  </div>

                  <textarea
                    rows={2}
                    placeholder="Condição adicional do aditivo (opcional)"
                    value={addExtraClause}
                    onChange={(e) => setAddExtraClause(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />

                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={
                        addTitle.trim().length < 3 ||
                        addReason.trim().length < 3 ||
                        addendumMutation.isPending
                      }
                      onClick={() => addendumMutation.mutate()}
                      className="min-h-[38px] rounded-xl bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-700 disabled:opacity-50 cursor-pointer"
                    >
                      {addendumMutation.isPending ? 'Aplicando aditivo...' : 'Emitir Aditivo'}
                    </button>
                  </div>
                </div>
              )}

              {/* Lista de Aditivos */}
              <div className="space-y-2">
                <h4 className="text-xs font-bold text-slate-800 dark:text-white">
                  Aditivos Registrados ({contract.addenda.length})
                </h4>
                {contract.addenda.length === 0 ? (
                  <p className="text-xs text-slate-500">Nenhum aditivo emitido neste contrato.</p>
                ) : (
                  contract.addenda.map((a) => (
                    <div
                      key={a.id}
                      className="rounded-xl border border-slate-200 p-3 text-xs dark:border-slate-800"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-slate-900 dark:text-white">
                          {a.code} — {a.title}
                        </span>
                        <span className="text-slate-400">
                          {new Date(a.createdAt).toLocaleString('pt-BR')} · {a.actorName}
                        </span>
                      </div>
                      <p className="mt-1 text-slate-600 dark:text-slate-300">{a.reason}</p>
                      <p className="mt-1 font-mono text-[11px] text-slate-500">
                        Total: {formatBRL(a.previousTotalCents)} → {formatBRL(a.newTotalCents)} ·
                        Caução: {formatBRL(a.previousDepositCents)} → {formatBRL(a.newDepositCents)}
                      </p>
                    </div>
                  ))
                )}
              </div>

              {/* Histórico de Versões */}
              <div className="space-y-2">
                <h4 className="text-xs font-bold text-slate-800 dark:text-white">
                  Histórico de Versões ({contract.versions.length})
                </h4>
                <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                  {contract.versions.map((v) => (
                    <div key={v.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-xs">
                      <div>
                        <span className="font-bold text-slate-900 dark:text-white">
                          v{v.versionNumber} ({v.changeType})
                        </span>
                        <span className="ml-2 text-slate-600 dark:text-slate-300">{v.reason}</span>
                      </div>
                      <span className="font-mono text-[11px] text-slate-400">
                        {v.contentHashSha256.slice(0, 14)}... ·{' '}
                        {new Date(v.createdAt).toLocaleDateString('pt-BR')}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              {canEdit && contract.status === 'ACTIVE' && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 dark:border-emerald-900/50 dark:bg-emerald-950/30">
                  <div>
                    <h3 className="text-sm font-bold text-emerald-900 dark:text-emerald-200">
                      Concluir Contrato
                    </h3>
                    <p className="text-xs text-emerald-700 dark:text-emerald-300">
                      Encerra o contrato normalmente após devolução ou entrega finalizada.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={completeMutation.isPending}
                    onClick={() => completeMutation.mutate()}
                    className="min-h-[38px] rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                  >
                    Marcar como Concluído
                  </button>
                </div>
              )}

              {canEdit && !['CANCELLED', 'COMPLETED'].includes(contract.status) ? (
                <div className="space-y-3 rounded-xl border border-rose-200 p-4 dark:border-rose-900/60">
                  <h3 className="text-sm font-bold text-rose-700 dark:text-rose-300">
                    Cancelar Contrato / Registrar Distrato
                  </h3>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                        Motivo do cancelamento / distrato *
                      </label>
                      <input
                        type="text"
                        value={cancelReason}
                        onChange={(e) => setCancelReason(e.target.value)}
                        placeholder="Ex: Desistência do evento pelo cliente"
                        className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                        Multa rescisória / taxa de distrato (R$)
                      </label>
                      <input
                        type="text"
                        value={cancelFeeText}
                        onChange={(e) => setCancelFeeText(e.target.value)}
                        className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      />
                    </div>
                  </div>
                  <textarea
                    rows={2}
                    placeholder="Observações do termo de distrato"
                    value={distratoNotes}
                    onChange={(e) => setDistratoNotes(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                  <div className="flex flex-wrap gap-4 text-xs text-slate-700 dark:text-slate-300">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={releaseRental}
                        onChange={(e) => setReleaseRental(e.target.checked)}
                      />
                      Cancelar reserva e liberar peças ainda não retiradas
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={cancelOpenInst}
                        onChange={(e) => setCancelOpenInst(e.target.checked)}
                      />
                      Cancelar parcelas financeiras em aberto
                    </label>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={cancelReason.trim().length < 3 || cancelMutation.isPending}
                      onClick={() => cancelMutation.mutate()}
                      className="min-h-[38px] rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
                    >
                      {cancelMutation.isPending ? 'Processando...' : 'Confirmar Distrato / Cancelamento'}
                    </button>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-500">
                  Status atual ({CONTRACT_STATUS_META[contract.status]?.label}) não permite novo
                  distrato.
                  {contract.cancellationReason ? ` Motivo registrado: ${contract.cancellationReason}` : ''}
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
