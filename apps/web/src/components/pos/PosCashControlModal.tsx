import {
  formatBRL,
  parseBRLToCents,
  POS_PAYMENT_METHOD_OPTIONS,
  type PosPaymentMethodCode,
} from '@zinc/shared';
import {
  ArrowDownCircle,
  ArrowUpCircle,
  Calculator,
  FileDown,
  Lock,
  Unlock,
  X,
} from 'lucide-react';
import {useEffect, useState} from 'react';
import {StatusBadge, useToast} from '../ui/index.js';
import {apiFetch, ApiClientError, fetchAuthenticatedBlob} from '../../lib/api.js';
import type {PosBootstrapPayload, PosClosingReport, PosFinanceAccount} from './pos-types.js';

export function PosCashControlModal({
  open,
  initialMode,
  openSession,
  accounts,
  onClose,
  onChanged,
}: {
  open: boolean;
  initialMode: 'OPEN' | 'MOVEMENT' | 'CLOSE';
  openSession: PosBootstrapPayload['openSession'];
  accounts: PosFinanceAccount[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const {showToast} = useToast();
  const [tab, setTab] = useState<'OPEN' | 'MOVEMENT' | 'CLOSE'>(initialMode);
  const [submitting, setSubmitting] = useState(false);

  // Abrir caixa
  const safeAccounts = accounts ?? [];
  const preferredAccount =
    safeAccounts.find((a) => a.accountType === 'POS_DRAWER') ??
    safeAccounts.find((a) => a.isDefault) ??
    safeAccounts[0];
  const [accountId, setAccountId] = useState(preferredAccount?.id ?? '');
  const [registerName, setRegisterName] = useState('Caixa Balcão 01');
  const [openingFloatStr, setOpeningFloatStr] = useState('0,00');
  const [openingNotes, setOpeningNotes] = useState('');

  // Sangria / Suprimento
  const [movementType, setMovementType] = useState<'SANGRIA' | 'SUPRIMENTO'>('SANGRIA');
  const [movAmountStr, setMovAmountStr] = useState('');
  const [movDesc, setMovDesc] = useState('');

  // Fechamento cego
  const [countedInputs, setCountedInputs] = useState<Partial<Record<PosPaymentMethodCode, string>>>({
    DINHEIRO: '',
    PIX: '',
    CARTAO_DEBITO: '',
    CARTAO_CREDITO: '',
    VALE_TROCA: '',
    CREDIARIO: '',
    TRANSFERENCIA: '',
  });
  const [closingNotes, setClosingNotes] = useState('');
  const [zReportResult, setZReportResult] = useState<PosClosingReport | null>(null);

  useEffect(() => {
    if (open) {
      setTab(openSession ? (initialMode === 'OPEN' ? 'MOVEMENT' : initialMode) : 'OPEN');
      if (!accountId && preferredAccount) setAccountId(preferredAccount.id);
      setZReportResult(null);
      setMovAmountStr('');
      setMovDesc('');
    }
  }, [open, initialMode, openSession, accountId, preferredAccount]);

  if (!open) return null;

  const handleOpenSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accountId) {
      showToast({tone: 'warning', title: 'Selecione a conta financeira da gaveta.'});
      return;
    }
    setSubmitting(true);
    try {
      const openingFloatCents = parseBRLToCents(openingFloatStr);
      await apiFetch('/api/v1/pos/sessions/open', {
        method: 'POST',
        body: {
          accountId,
          registerName: registerName.trim() || 'Caixa Balcão 01',
          openingFloatCents,
          openingNotes: openingNotes.trim() || null,
        },
      });
      showToast({
        tone: 'success',
        title: 'Caixa aberto com sucesso',
        description: `Fundo de troco: ${formatBRL(openingFloatCents)}.`,
      });
      onChanged();
      onClose();
    } catch (err) {
      showToast({
        tone: 'error',
        title: 'Não foi possível abrir o caixa',
        description: err instanceof ApiClientError ? err.message : 'Erro desconhecido.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleCashMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!openSession) return;
    const amountCents = parseBRLToCents(movAmountStr);
    if (amountCents <= 0) {
      showToast({tone: 'warning', title: 'Informe um valor maior que zero.'});
      return;
    }
    setSubmitting(true);
    try {
      await apiFetch(`/api/v1/pos/sessions/${openSession.id}/movements`, {
        method: 'POST',
        body: {
          movementType,
          amountCents,
          description: movDesc.trim(),
        },
      });
      showToast({
        tone: 'success',
        title: movementType === 'SANGRIA' ? 'Sangria registrada' : 'Suprimento registrado',
        description: `${formatBRL(amountCents)} — ${movDesc.trim()}`,
      });
      setMovAmountStr('');
      setMovDesc('');
      onChanged();
    } catch (err) {
      showToast({
        tone: 'error',
        title: 'Erro ao registrar movimentação',
        description: err instanceof ApiClientError ? err.message : 'Erro desconhecido.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleBlindClose = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!openSession) return;
    const countedByMethod: Record<string, number> = {};
    for (const opt of POS_PAYMENT_METHOD_OPTIONS) {
      countedByMethod[opt.code] = parseBRLToCents(countedInputs[opt.code] ?? '0');
    }

    setSubmitting(true);
    try {
      const res = await apiFetch<{zReport: PosClosingReport}>(
        `/api/v1/pos/sessions/${openSession.id}/close`,
        {
          method: 'POST',
          body: {
            countedByMethod,
            closingNotes: closingNotes.trim() || null,
          },
        },
      );
      setZReportResult(res.zReport);
      showToast({
        tone: 'success',
        title: 'Caixa fechado (Relatório Z gerado)',
      });
      onChanged();
    } catch (err) {
      showToast({
        tone: 'error',
        title: 'Erro ao fechar o caixa',
        description: err instanceof ApiClientError ? err.message : 'Erro desconhecido.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDownloadReportPdf = async (kind: 'x' | 'z') => {
    if (!openSession) return;
    try {
      const url =
        kind === 'x'
          ? `/api/v1/pos/sessions/${openSession.id}/x-report?format=pdf`
          : `/api/v1/pos/sessions/${openSession.id}/z-report.pdf`;
      const blob = await fetchAuthenticatedBlob(url);
      const objUrl = URL.createObjectURL(blob);
      window.open(objUrl, '_blank', 'noopener,noreferrer');
    } catch {
      showToast({tone: 'error', title: 'Falha ao gerar PDF do relatório.'});
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Controle de Caixa PDV"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
    >
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              {openSession
                ? `Controle do Caixa ${openSession.code}`
                : 'Abertura de Caixa PDV'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {openSession
                ? `Terminal: ${openSession.registerName} · Operador: ${openSession.operatorName}`
                : 'Vincule uma conta/gaveta e informe o fundo de troco inicial.'}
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

        {openSession && !zReportResult && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50 px-6 py-2.5 dark:border-slate-800 dark:bg-slate-950">
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => setTab('MOVEMENT')}
                className={`min-h-[38px] rounded-xl px-4 text-xs font-bold cursor-pointer ${
                  tab === 'MOVEMENT'
                    ? 'bg-violet-600 text-white'
                    : 'text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                Sangria / Suprimento (F9)
              </button>
              <button
                type="button"
                onClick={() => setTab('CLOSE')}
                className={`min-h-[38px] rounded-xl px-4 text-xs font-bold cursor-pointer ${
                  tab === 'CLOSE'
                    ? 'bg-rose-600 text-white'
                    : 'text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                Fechamento Cego (Z)
              </button>
            </div>

            <button
              type="button"
              onClick={() => void handleDownloadReportPdf('x')}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 cursor-pointer"
            >
              <FileDown className="h-4 w-4" />
              Relatório X (Parcial)
            </button>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-6">
          {!openSession && !zReportResult && (
            <form onSubmit={handleOpenSession} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Conta / Gaveta vinculada *
                  </label>
                  <select
                    required
                    value={accountId}
                    onChange={(e) => setAccountId(e.target.value)}
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  >
                    <option value="">Selecione a conta do caixa</option>
                    {safeAccounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.name} (Saldo atual: {formatBRL(acc.balanceCents)})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Nome do terminal / caixa
                  </label>
                  <input
                    type="text"
                    value={registerName}
                    onChange={(e) => setRegisterName(e.target.value)}
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Fundo de troco inicial em dinheiro (R$)
                  </label>
                  <input
                    type="text"
                    value={openingFloatStr}
                    onChange={(e) => setOpeningFloatStr(e.target.value)}
                    placeholder="Ex.: 200,00"
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-base font-bold text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Observações de abertura
                  </label>
                  <input
                    type="text"
                    value={openingNotes}
                    onChange={(e) => setOpeningNotes(e.target.value)}
                    placeholder="Notas conferidas na gaveta..."
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[44px] rounded-xl border border-slate-300 px-4 text-xs font-bold text-slate-700 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-emerald-600 px-6 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-60 cursor-pointer"
                >
                  <Unlock className="h-4 w-4" />
                  {submitting ? 'Abrindo...' : 'Abrir Caixa Agora'}
                </button>
              </div>
            </form>
          )}

          {openSession && tab === 'MOVEMENT' && !zReportResult && (
            <form onSubmit={handleCashMovement} className="space-y-4">
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-slate-600 dark:text-slate-300">
                    Dinheiro esperado na gaveta agora:
                  </span>
                  <span className="font-mono text-lg font-extrabold text-emerald-700 tabular-nums dark:text-emerald-300">
                    {formatBRL(openSession.liveSummary?.expectedCashCents ?? openSession.expectedCashCents)}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setMovementType('SANGRIA')}
                  className={`flex min-h-[52px] items-center justify-center gap-2 rounded-xl border text-xs font-bold cursor-pointer ${
                    movementType === 'SANGRIA'
                      ? 'border-rose-500 bg-rose-50 text-rose-800 dark:border-rose-700 dark:bg-rose-950/50 dark:text-rose-200'
                      : 'border-slate-200 text-slate-600 dark:border-slate-800 dark:text-slate-300'
                  }`}
                >
                  <ArrowUpCircle className="h-4 w-4" />
                  Sangria (Retirada de dinheiro)
                </button>
                <button
                  type="button"
                  onClick={() => setMovementType('SUPRIMENTO')}
                  className={`flex min-h-[52px] items-center justify-center gap-2 rounded-xl border text-xs font-bold cursor-pointer ${
                    movementType === 'SUPRIMENTO'
                      ? 'border-emerald-500 bg-emerald-50 text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-200'
                      : 'border-slate-200 text-slate-600 dark:border-slate-800 dark:text-slate-300'
                  }`}
                >
                  <ArrowDownCircle className="h-4 w-4" />
                  Suprimento (Reforço de troco)
                </button>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Valor (R$) *
                  </label>
                  <input
                    type="text"
                    required
                    value={movAmountStr}
                    onChange={(e) => setMovAmountStr(e.target.value)}
                    placeholder="0,00"
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-base font-bold text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Motivo / Descrição *
                  </label>
                  <input
                    type="text"
                    required
                    value={movDesc}
                    onChange={(e) => setMovDesc(e.target.value)}
                    placeholder={
                      movementType === 'SANGRIA'
                        ? 'Ex.: Recolhimento para cofre'
                        : 'Ex.: Troco adicional de moedas e notas'
                    }
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="submit"
                  disabled={submitting}
                  className="min-h-[44px] rounded-xl bg-violet-600 px-6 text-xs font-bold text-white hover:bg-violet-700 disabled:opacity-60 cursor-pointer"
                >
                  {submitting ? 'Salvando...' : 'Registrar Movimentação'}
                </button>
              </div>
            </form>
          )}

          {openSession && tab === 'CLOSE' && !zReportResult && (
            <form onSubmit={handleBlindClose} className="space-y-4">
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                <strong>Fechamento Cego:</strong> conte os valores físicos da gaveta e comprovantes
                das maquininhas/Pix abaixo sem consulta prévia. A diferença será calculada após
                confirmar.
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {POS_PAYMENT_METHOD_OPTIONS.map((opt) => (
                  <div key={opt.code}>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      {opt.label} (R$)
                    </label>
                    <input
                      type="text"
                      value={countedInputs[opt.code] ?? ''}
                      onChange={(e) =>
                        setCountedInputs((prev) => ({...prev, [opt.code]: e.target.value}))
                      }
                      placeholder="0,00"
                      className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm font-bold text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </div>
                ))}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Observações de fechamento
                </label>
                <textarea
                  rows={2}
                  value={closingNotes}
                  onChange={(e) => setClosingNotes(e.target.value)}
                  placeholder="Ocorrências do turno..."
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white p-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-rose-600 px-6 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-60 cursor-pointer"
                >
                  <Lock className="h-4 w-4" />
                  {submitting ? 'Encerrando...' : 'Encerrar Caixa e Gerar Relatório Z'}
                </button>
              </div>
            </form>
          )}

          {zReportResult && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
                <div className="flex items-center gap-2">
                  <Calculator className="h-5 w-5 text-violet-600" />
                  <div>
                    <p className="text-sm font-bold text-slate-900 dark:text-white">
                      Relatório Z Concluído
                    </p>
                    <p className="text-xs text-slate-500">
                      Vendas: {zReportResult.salesCount} · Canceladas: {zReportResult.cancelledCount} · Líquido:{' '}
                      {formatBRL(zReportResult.netSalesCents)}
                    </p>
                  </div>
                </div>
                <StatusBadge
                  tone={
                    (zReportResult.closingSummary?.totalDifferenceCents ?? 0) === 0
                      ? 'success'
                      : (zReportResult.closingSummary?.totalDifferenceCents ?? 0) > 0
                        ? 'info'
                        : 'danger'
                  }
                  label={
                    (zReportResult.closingSummary?.totalDifferenceCents ?? 0) === 0
                      ? 'Caixa batido (R$ 0,00)'
                      : `Diferença: ${formatBRL(zReportResult.closingSummary?.totalDifferenceCents ?? 0)}`
                  }
                />
              </div>

              <div className="max-h-64 overflow-auto rounded-xl border border-slate-200 dark:border-slate-800">
                <table className="w-full min-w-[480px] text-left text-xs">
                  <thead className="sticky top-0 z-10 bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                    <tr>
                      <th className="px-3 py-2">Forma</th>
                      <th className="px-3 py-2 text-right">Esperado</th>
                      <th className="px-3 py-2 text-right">Contado</th>
                      <th className="px-3 py-2 text-right">Diferença</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {(zReportResult.closingSummary?.methodBreakdown ?? []).map((row) => (
                      <tr key={row.method}>
                        <td className="px-3 py-2 font-semibold">{row.label}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {formatBRL(row.expectedCents)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {formatBRL(row.countedCents)}
                        </td>
                        <td
                          className={`px-3 py-2 text-right font-mono font-bold tabular-nums ${
                            row.differenceCents === 0
                              ? 'text-emerald-600'
                              : row.differenceCents < 0
                                ? 'text-rose-600'
                                : 'text-sky-600'
                          }`}
                        >
                          {row.differenceCents >= 0 ? '+' : ''}
                          {formatBRL(row.differenceCents)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => void handleDownloadReportPdf('z')}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-violet-300 bg-violet-50 px-4 text-xs font-bold text-violet-700 hover:bg-violet-100 dark:border-violet-800 dark:bg-violet-950/50 dark:text-violet-300 cursor-pointer"
                >
                  <FileDown className="h-4 w-4" />
                  Imprimir Relatório Z (PDF)
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[44px] rounded-xl bg-violet-600 px-5 text-xs font-bold text-white hover:bg-violet-700 cursor-pointer"
                >
                  Concluir
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
