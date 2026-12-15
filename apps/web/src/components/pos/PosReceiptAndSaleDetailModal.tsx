import {useQuery} from '@tanstack/react-query';
import {
  buildWhatsAppPosReceiptUrl,
  formatBRL,
  formatDateTimeBR,
  POS_PAYMENT_METHOD_OPTIONS,
  POS_SALE_KIND_LABELS,
  POS_SALE_STATUS_META,
  type PosReceiptInput,
} from '@zinc/shared';
import {
  Ban,
  FileDown,
  FileText,
  MessageCircle,
  Printer,
  RefreshCcw,
  X,
} from 'lucide-react';
import {useEffect, useState} from 'react';
import {StatusBadge, useToast} from '../ui/index.js';
import {apiFetch, ApiClientError, fetchAuthenticatedBlob} from '../../lib/api.js';
import {PosManagerOverrideModal} from './PosManagerOverrideModal.js';
import type {PosSaleRecord, SupervisorAuthPayload} from './pos-types.js';

export function PosReceiptAndSaleDetailModal({
  sale,
  canCancelDirectly,
  openSessionId,
  onClose,
  onUpdated,
}: {
  sale: PosSaleRecord | null;
  canCancelDirectly: boolean;
  openSessionId?: string | null;
  onClose: () => void;
  onUpdated: () => void;
}) {
  const {showToast} = useToast();
  const [paperWidth, setPaperWidth] = useState<'80mm' | '58mm'>('80mm');
  const [kickDrawer, setKickDrawer] = useState(true);

  const [mode, setMode] = useState<'RECEIPT' | 'RETURN' | 'CANCEL'>('RECEIPT');
  const [cancelReason, setCancelReason] = useState('');
  const [overrideOpen, setOverrideOpen] = useState(false);

  const [returnReason, setReturnReason] = useState('');
  const [refundMode, setRefundMode] = useState<'STORE_CREDIT' | 'CASH_REFUND'>('STORE_CREDIT');
  const [returnQtys, setReturnQtys] = useState<Record<string, number>>({});
  const [submitting, setSubmitting] = useState(false);
  const [issuingFiscal, setIssuingFiscal] = useState(false);
  const [localFiscalDocs, setLocalFiscalDocs] = useState<NonNullable<PosSaleRecord['fiscalDocuments']>>([]);

  useEffect(() => {
    setLocalFiscalDocs(sale?.fiscalDocuments ?? []);
  }, [sale]);

  const escposQuery = useQuery({
    queryKey: ['pos-sale-escpos', sale?.id, paperWidth, kickDrawer],
    enabled: Boolean(sale),
    queryFn: () =>
      apiFetch<{
        saleCode: string;
        paperWidth: '58mm' | '80mm';
        columns: number;
        base64: string;
        textPreview: string;
        receiptInput: PosReceiptInput;
      }>(
        `/api/v1/pos/sales/${sale!.id}/escpos?paperWidth=${paperWidth}&kickDrawer=${kickDrawer ? 'true' : 'false'}`,
      ),
  });

  if (!sale) return null;

  const statusMeta = POS_SALE_STATUS_META[sale.status] ?? POS_SALE_STATUS_META.COMPLETED;
  const activeFiscalDoc = localFiscalDocs.find((d) => d.status !== 'CANCELLED') ?? null;

  const handleIssueNfce = async () => {
    setIssuingFiscal(true);
    try {
      const res = await apiFetch<{
        document: {
          id: string;
          code: string;
          model: string;
          environment: string;
          status: string;
          series: number;
          documentNumber: number;
          accessKey: string;
          issuedAt: string;
        };
      }>('/api/v1/fiscal/documents', {
        method: 'POST',
        body: {
          posSaleId: sale.id,
          model: 'NFCE',
        },
      });
      setLocalFiscalDocs((prev) => [res.document, ...prev]);
      showToast({
        tone: 'success',
        title: `NFC-e ${res.document.code} emitida`,
        description: `Nº ${res.document.documentNumber} · Série ${res.document.series}.`,
      });
      onUpdated();
    } catch (err) {
      showToast({
        tone: 'error',
        title: 'Erro ao emitir NFC-e',
        description: err instanceof ApiClientError ? err.message : 'Erro desconhecido.',
      });
    } finally {
      setIssuingFiscal(false);
    }
  };

  const openDanfePdf = async (docId: string) => {
    try {
      const blob = await fetchAuthenticatedBlob(`/api/v1/fiscal/documents/${docId}/danfe.pdf`);
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch {
      showToast({tone: 'error', title: 'Falha ao abrir DANFE Auxiliar.'});
    }
  };

  const openReceiptPdf = async (fmt: 'A4' | 'THERMAL_80MM') => {
    try {
      const blob = await fetchAuthenticatedBlob(
        `/api/v1/pos/sales/${sale.id}/receipt.pdf?format=${fmt}`,
      );
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch {
      showToast({tone: 'error', title: 'Falha ao abrir comprovante em PDF.'});
    }
  };

  const downloadEscPosBin = () => {
    const b64 = escposQuery.data?.base64;
    if (!b64) return;
    const binStr = atob(b64);
    const arr = new Uint8Array(binStr.length);
    for (let i = 0; i < binStr.length; i++) arr[i] = binStr.charCodeAt(i);
    const blob = new Blob([arr], {type: 'application/octet-stream'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `cupom-${sale.code}-${paperWidth}.escpos`;
    a.click();
    URL.revokeObjectURL(url);
    showToast({
      tone: 'success',
      title: `Arquivo ESC/POS (${paperWidth}) gerado`,
      description: kickDrawer
        ? 'Inclui pulso de abertura de gaveta (ESC p).'
        : 'Pronto para envio à impressora térmica.',
    });
  };

  const openWhatsApp = () => {
    if (!escposQuery.data?.receiptInput) return;
    const url = buildWhatsAppPosReceiptUrl(escposQuery.data.receiptInput);
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const executeCancel = async (supAuth?: SupervisorAuthPayload) => {
    setSubmitting(true);
    try {
      await apiFetch(`/api/v1/pos/sales/${sale.id}/cancel`, {
        method: 'POST',
        body: {
          reason: cancelReason.trim(),
          supervisorAuth: supAuth ?? null,
        },
      });
      showToast({tone: 'success', title: `Venda ${sale.code} cancelada e estornada.`});
      onUpdated();
      onClose();
    } catch (err) {
      showToast({
        tone: 'error',
        title: 'Não foi possível cancelar',
        description: err instanceof ApiClientError ? err.message : 'Erro desconhecido.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (cancelReason.trim().length < 3) {
      showToast({tone: 'warning', title: 'Informe o motivo do cancelamento.'});
      return;
    }
    if (!canCancelDirectly) {
      setOverrideOpen(true);
      return;
    }
    await executeCancel();
  };

  const handleReturnSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const lines = sale.items
      .map((it) => ({
        saleItemId: it.id,
        quantity: returnQtys[it.id] ?? 0,
      }))
      .filter((x) => x.quantity > 0);
    if (lines.length === 0) {
      showToast({tone: 'warning', title: 'Selecione a quantidade de ao menos um item.'});
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch<{saleReturn: {code: string; totalRefundCents: number}}>(
        `/api/v1/pos/sales/${sale.id}/return`,
        {
          method: 'POST',
          body: {
            sessionId: openSessionId ?? null,
            customerId: sale.customerId,
            reason: returnReason.trim(),
            refundMode,
            items: lines,
          },
        },
      );
      showToast({
        tone: 'success',
        title: `Devolução ${res.saleReturn.code} registrada`,
        description:
          refundMode === 'STORE_CREDIT'
            ? `Vale-Troca de ${formatBRL(res.saleReturn.totalRefundCents)} creditado ao cliente.`
            : `Estorno em dinheiro de ${formatBRL(res.saleReturn.totalRefundCents)} lançado.`,
      });
      onUpdated();
      onClose();
    } catch (err) {
      showToast({
        tone: 'error',
        title: 'Erro na troca / devolução',
        description: err instanceof ApiClientError ? err.message : 'Erro desconhecido.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Comprovante e detalhes ${sale.code}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4"
    >
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                {sale.code} — {POS_SALE_KIND_LABELS[sale.kind]}
              </h2>
              <StatusBadge label={statusMeta.label} tone={statusMeta.tone} />
            </div>
            <p className="text-xs text-slate-500">
              Cliente: {sale.customerName} · {formatDateTimeBR(sale.createdAt)} · Operador:{' '}
              {sale.operatorName || '-'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50 px-6 py-2.5 dark:border-slate-800 dark:bg-slate-950">
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => setMode('RECEIPT')}
              className={`min-h-[38px] rounded-xl px-3.5 text-xs font-bold cursor-pointer ${
                mode === 'RECEIPT'
                  ? 'bg-violet-600 text-white'
                  : 'text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              Cupom / Impressão / WhatsApp
            </button>
            {sale.status !== 'CANCELLED' &&
              sale.items.some((i) => i.itemType === 'PRODUCT' && i.quantity > i.returnedQty) && (
                <button
                  type="button"
                  onClick={() => setMode('RETURN')}
                  className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-bold cursor-pointer ${
                    mode === 'RETURN'
                      ? 'bg-amber-600 text-white'
                      : 'text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  <RefreshCcw className="h-3.5 w-3.5" />
                  Troca / Devolução (Vale-Troca)
                </button>
              )}
            {sale.status === 'COMPLETED' && (
              <button
                type="button"
                onClick={() => setMode('CANCEL')}
                className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-bold cursor-pointer ${
                  mode === 'CANCEL'
                    ? 'bg-rose-600 text-white'
                    : 'text-rose-700 hover:bg-rose-100/70 dark:text-rose-300 dark:hover:bg-rose-950/50'
                }`}
              >
                <Ban className="h-3.5 w-3.5" />
                Cancelar Venda
              </button>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-6">
          {mode === 'RECEIPT' && (
            <div className="grid grid-cols-1 gap-6 md:grid-cols-[1.2fr_1fr]">
              <div className="space-y-4">
                <div className="rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
                    Resumo e Pagamentos
                  </h3>
                  <div className="mt-3 space-y-2 text-xs">
                    {sale.items.map((it) => (
                      <div key={it.id} className="flex justify-between gap-2">
                        <span className="text-slate-700 dark:text-slate-200">
                          {it.quantity}x {it.name}
                          {it.returnedQty > 0 && (
                            <span className="ml-1 text-amber-600">
                              ({it.returnedQty} devolvido(s))
                            </span>
                          )}
                        </span>
                        <span className="font-mono font-bold tabular-nums">
                          {formatBRL(it.totalCents)}
                        </span>
                      </div>
                    ))}
                  </div>
                  <div className="mt-3 border-t border-slate-200 pt-3 text-xs dark:border-slate-800">
                    <div className="flex justify-between">
                      <span>Subtotal</span>
                      <span className="font-mono tabular-nums">{formatBRL(sale.subtotalCents)}</span>
                    </div>
                    {sale.discountCents > 0 && (
                      <div className="flex justify-between text-amber-700">
                        <span>Descontos</span>
                        <span className="font-mono tabular-nums">
                          -{formatBRL(sale.discountCents)}
                        </span>
                      </div>
                    )}
                    <div className="mt-1 flex justify-between text-base font-extrabold text-slate-900 dark:text-white">
                      <span>TOTAL</span>
                      <span className="font-mono tabular-nums">{formatBRL(sale.totalCents)}</span>
                    </div>
                    {sale.changeCents > 0 && (
                      <div className="flex justify-between text-violet-700 dark:text-violet-300">
                        <span>Troco</span>
                        <span className="font-mono font-bold tabular-nums">
                          {formatBRL(sale.changeCents)}
                        </span>
                      </div>
                    )}
                  </div>
                  <div className="mt-3 border-t border-slate-100 pt-2 text-xs dark:border-slate-800">
                    {sale.payments.map((p) => (
                      <div key={p.id} className="flex justify-between gap-2 text-slate-600 dark:text-slate-300">
                        <span>
                          {POS_PAYMENT_METHOD_OPTIONS.find((m) => m.code === p.paymentMethod)?.label ??
                            p.paymentMethod}
                          {p.installments > 1 ? ` (${p.installments}x)` : ''}
                          {p.terminalName ? ` · ${p.terminalName}` : ''}
                          {(p.feeCents ?? 0) > 0 ? ` · Taxa ${formatBRL(p.feeCents ?? 0)}` : ''}
                        </span>
                        <span className="font-mono tabular-nums">{formatBRL(p.amountCents)}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Documento Fiscal (NFC-e / DANFE Auxiliar) */}
                {sale.status !== 'CANCELLED' && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-3.5 text-xs dark:border-slate-800 dark:bg-slate-950">
                    {activeFiscalDoc ? (
                      <>
                        <div className="min-w-0">
                          <p className="font-bold text-slate-900 dark:text-white">
                            {activeFiscalDoc.model} {activeFiscalDoc.code} · Nº{' '}
                            {activeFiscalDoc.documentNumber} (Série {activeFiscalDoc.series})
                          </p>
                          <p className="truncate font-mono text-[11px] text-slate-500">
                            Chave: {activeFiscalDoc.accessKey}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void openDanfePdf(activeFiscalDoc.id)}
                          className="inline-flex min-h-[38px] whitespace-nowrap shrink-0 items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 text-xs font-bold text-white hover:bg-slate-800 dark:bg-violet-600 dark:hover:bg-violet-700 cursor-pointer"
                        >
                          <FileText className="h-3.5 w-3.5" />
                          Baixar DANFE (PDF)
                        </button>
                      </>
                    ) : (
                      <>
                        <div>
                          <p className="font-bold text-slate-900 dark:text-white">
                            Documento Fiscal (NFC-e Offline)
                          </p>
                          <p className="text-[11px] text-slate-500">
                            Gera XML, Chave de Acesso e DANFE Auxiliar em PDF.
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={issuingFiscal}
                          onClick={() => void handleIssueNfce()}
                          className="inline-flex min-h-[38px] whitespace-nowrap shrink-0 items-center gap-1.5 rounded-xl border border-violet-300 bg-violet-50 px-3.5 text-xs font-bold text-violet-700 hover:bg-violet-100 disabled:opacity-50 dark:border-violet-800 dark:bg-violet-950/60 dark:text-violet-300 cursor-pointer"
                        >
                          <FileText className="h-3.5 w-3.5" />
                          {issuingFiscal ? 'Emitindo...' : 'Emitir NFC-e'}
                        </button>
                      </>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => void openReceiptPdf('THERMAL_80MM')}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-violet-600 px-4 text-xs font-bold text-white hover:bg-violet-700 cursor-pointer"
                  >
                    <Printer className="h-4 w-4" />
                    Imprimir Cupom 80mm (PDF)
                  </button>
                  <button
                    type="button"
                    onClick={() => void openReceiptPdf('A4')}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-xs font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 cursor-pointer"
                  >
                    <FileDown className="h-4 w-4" />
                    Comprovante A4 (PDF)
                  </button>
                  <button
                    type="button"
                    onClick={downloadEscPosBin}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-violet-300 bg-violet-50 px-4 text-xs font-bold text-violet-700 hover:bg-violet-100 dark:border-violet-800 dark:bg-violet-950/50 dark:text-violet-300 cursor-pointer"
                  >
                    <Printer className="h-4 w-4" />
                    Baixar ESC/POS ({paperWidth})
                  </button>
                  <button
                    type="button"
                    onClick={openWhatsApp}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 text-xs font-bold text-white hover:bg-emerald-700 cursor-pointer"
                  >
                    <MessageCircle className="h-4 w-4" />
                    Enviar WhatsApp
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-slate-300">
                  <label className="flex items-center gap-1.5 font-semibold">
                    Largura bobina:
                    <select
                      value={paperWidth}
                      onChange={(e) => setPaperWidth(e.target.value as '58mm' | '80mm')}
                      className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-950"
                    >
                      <option value="80mm">80mm (42 colunas)</option>
                      <option value="58mm">58mm (32 colunas)</option>
                    </select>
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5 font-semibold">
                    <input
                      type="checkbox"
                      checked={kickDrawer}
                      onChange={(e) => setKickDrawer(e.target.checked)}
                      className="h-4 w-4 rounded text-violet-600"
                    />
                    Enviar pulso de abertura de gaveta
                  </label>
                </div>
              </div>

              <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 dark:border-slate-700 dark:bg-slate-950">
                <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                  Prévia térmica ({paperWidth})
                </p>
                <pre className="max-h-96 overflow-y-auto whitespace-pre-wrap font-mono text-[11px] leading-snug text-slate-800 dark:text-slate-200">
                  {escposQuery.data?.textPreview || 'Carregando prévia térmica...'}
                </pre>
              </div>
            </div>
          )}

          {mode === 'RETURN' && (
            <form onSubmit={handleReturnSubmit} className="space-y-4">
              <div className="space-y-2">
                <p className="text-xs font-bold text-slate-700 dark:text-slate-200">
                  Selecione as quantidades a devolver:
                </p>
                {sale.items
                  .filter((i) => i.itemType === 'PRODUCT' && i.quantity > i.returnedQty)
                  .map((it) => {
                    const max = it.quantity - it.returnedQty;
                    return (
                      <div
                        key={it.id}
                        className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-3 text-xs dark:border-slate-800"
                      >
                        <div>
                          <p className="font-bold text-slate-900 dark:text-white">{it.name}</p>
                          <p className="text-slate-500">
                            Disponível para troca/devolução: {max} · Líquido unitário:{' '}
                            {formatBRL(Math.round(it.totalCents / Math.max(1, it.quantity)))}
                          </p>
                        </div>
                        <input
                          type="number"
                          min={0}
                          max={max}
                          value={returnQtys[it.id] ?? 0}
                          onChange={(e) =>
                            setReturnQtys((prev) => ({
                              ...prev,
                              [it.id]: Math.max(0, Math.min(max, Number(e.target.value) || 0)),
                            }))
                          }
                          className="min-h-[40px] w-20 rounded-xl border border-slate-300 bg-white px-2 text-center font-mono font-bold dark:border-slate-700 dark:bg-slate-950"
                        />
                      </div>
                    );
                  })}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Forma de devolução / crédito
                  </label>
                  <select
                    value={refundMode}
                    onChange={(e) =>
                      setRefundMode(e.target.value as 'STORE_CREDIT' | 'CASH_REFUND')
                    }
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold dark:border-slate-700 dark:bg-slate-950"
                  >
                    <option value="STORE_CREDIT" disabled={!sale.customerId}>
                      Vale-Troca (Crédito na ficha do cliente)
                      {!sale.customerId ? ' — exige cliente vinculado' : ''}
                    </option>
                    <option value="CASH_REFUND">Estorno em dinheiro (sai da gaveta)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Motivo da troca / devolução *
                  </label>
                  <input
                    type="text"
                    required
                    value={returnReason}
                    onChange={(e) => setReturnReason(e.target.value)}
                    placeholder="Ex.: Cliente trocou por outra cor..."
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="submit"
                  disabled={submitting}
                  className="min-h-[44px] rounded-xl bg-amber-600 px-6 text-xs font-bold text-white hover:bg-amber-700 cursor-pointer"
                >
                  {submitting ? 'Processando...' : 'Confirmar Troca / Devolução'}
                </button>
              </div>
            </form>
          )}

          {mode === 'CANCEL' && (
            <form onSubmit={handleCancelSubmit} className="space-y-4">
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-900 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200">
                <strong>Atenção:</strong> o cancelamento devolve os produtos ao estoque, estorna o
                título financeiro e registra saída na gaveta se foi pago em dinheiro.
                {!canCancelDirectly && (
                  <> Como seu perfil não tem cancelamento direto, será solicitado PIN gerencial.</>
                )}
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Motivo do cancelamento *
                </label>
                <input
                  type="text"
                  required
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  placeholder="Ex.: Erro de lançamento / desistência no balcão..."
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="submit"
                  disabled={submitting}
                  className="min-h-[44px] rounded-xl bg-rose-600 px-6 text-xs font-bold text-white hover:bg-rose-700 cursor-pointer"
                >
                  {submitting ? 'Cancelando...' : 'Confirmar Cancelamento'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>

      <PosManagerOverrideModal
        open={overrideOpen}
        title="Autorizar Cancelamento de Venda"
        description="Informe o PIN ou senha de um Gerente ou Dono para concluir o cancelamento."
        actionType="CANCEL"
        onClose={() => setOverrideOpen(false)}
        onAuthorized={(auth) => void executeCancel(auth)}
      />
    </div>
  );
}
