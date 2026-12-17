import {useMutation, useQuery} from '@tanstack/react-query';
import {
  CONTRACT_LEGAL_REVIEW_NOTICE,
  formatBRL,
  RENTAL_DELIVERY_MODE_LABELS,
  type RentalDeliveryMode,
} from '@zinc/shared';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSignature,
  ShieldCheck,
} from 'lucide-react';
import {useEffect, useState, type FormEvent} from 'react';
import {useParams} from 'react-router-dom';
import {SignaturePadCanvas} from '../../components/contracts/SignaturePadCanvas.js';

interface PublicContractResponse {
  company: {
    tradeName: string;
    legalName: string | null;
    cnpj: string | null;
    phone: string | null;
    address: string;
    logoDataUrl: string | null;
  };
  contract: {
    code: string;
    contractType: string;
    contractTypeLabel: string;
    status: string;
    versionNumber: number;
    customerName: string;
    customerDocument: string | null;
    pickupDate: string | null;
    pickupTime: string | null;
    returnDate: string | null;
    returnTime: string | null;
    deliveryMode: string;
    totalCents: number;
    depositCents: number;
    signalCents: number;
    paymentSummary: string | null;
    renderedBody: string;
    items: Array<{
      code: string;
      name: string;
      quantity: number;
      days: number;
      totalCents: number;
    }>;
    installments: Array<{
      installmentNumber: number;
      totalInstallments: number;
      dueDate: string;
      amountCents: number;
      status: string;
    }>;
    alreadySigned: boolean;
    signedAt: string | null;
    signerName: string | null;
    signedDocumentHash: string | null;
    expiresAt: string | null;
  };
  legalReviewNotice: string;
}

interface PublicSignResult {
  ok: boolean;
  contract: {
    code: string;
    status: string;
    signedAt: string | null;
    signerName: string | null;
    signedIp: string | null;
    signedDocumentHash: string | null;
  };
}

export function PublicContractSignPage() {
  const {token = ''} = useParams<{token: string}>();

  const [confirmationCode, setConfirmationCode] = useState('');
  const [signerName, setSignerName] = useState('');
  const [signerDocument, setSignerDocument] = useState('');
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [signatureDataUrl, setSignatureDataUrl] = useState<string | null>(null);
  const [signResult, setSignResult] = useState<PublicSignResult['contract'] | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const contractQuery = useQuery({
    queryKey: ['public-contract-sign', token],
    enabled: Boolean(token),
    retry: false,
    queryFn: async () => {
      const res = await fetch(`/api/v1/public/contracts/${encodeURIComponent(token)}`, {
        cache: 'no-store',
      });
      const json = (await res.json().catch(() => ({}))) as PublicContractResponse & {
        error?: {message?: string};
      };
      if (!res.ok) {
        throw new Error(json.error?.message ?? 'Não foi possível localizar o link do contrato.');
      }
      return json;
    },
  });

  useEffect(() => {
    const loaded = contractQuery.data?.contract;
    if (!loaded) return;
    setSignerName((prev) => prev || loaded.customerName);
    setSignerDocument((prev) => prev || loaded.customerDocument || '');
  }, [contractQuery.data?.contract]);

  const signMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/v1/public/contracts/${encodeURIComponent(token)}/sign`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          confirmationCode: confirmationCode.trim().toUpperCase(),
          signerName: signerName.trim(),
          signerDocument: signerDocument.trim() || null,
          acceptTerms,
          signatureImageDataUrl: signatureDataUrl,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as PublicSignResult & {
        error?: {message?: string};
      };
      if (!res.ok) {
        throw new Error(json.error?.message ?? 'Não foi possível registrar sua assinatura.');
      }
      return json;
    },
    onSuccess: (res) => {
      setFormError(null);
      setSignResult(res.contract);
      void contractQuery.refetch();
    },
    onError: (err: Error) => {
      setFormError(err.message);
    },
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!confirmationCode.trim() || confirmationCode.trim().length < 8) {
      setFormError('Informe o código de confirmação de 8 caracteres enviado pela loja.');
      return;
    }
    if (signerName.trim().length < 2) {
      setFormError('Informe seu nome completo.');
      return;
    }
    if (!acceptTerms) {
      setFormError('Marque a caixa declarando que leu e concorda com o contrato.');
      return;
    }
    signMutation.mutate();
  };

  if (contractQuery.isLoading) {
    return (
      <div className="flex min-h-full items-center justify-center bg-slate-50 p-6 dark:bg-slate-950">
        <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
          Carregando documento para assinatura...
        </p>
      </div>
    );
  }

  if (contractQuery.isError || !contractQuery.data) {
    return (
      <div className="flex min-h-full items-center justify-center bg-slate-50 p-6 dark:bg-slate-950">
        <div className="w-full max-w-md rounded-2xl border border-rose-200 bg-white p-6 text-center shadow-sm dark:border-rose-900/60 dark:bg-slate-900">
          <AlertTriangle className="mx-auto h-10 w-10 text-rose-600" />
          <h1 className="mt-3 text-lg font-bold text-slate-900 dark:text-white">
            Link indisponível ou expirado
          </h1>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
            {(contractQuery.error as Error)?.message ??
              'Solicite um novo link de assinatura para a ZiNC Decorações & Festas.'}
          </p>
        </div>
      </div>
    );
  }

  const {company, contract} = contractQuery.data;
  const pdfHref = `/api/v1/public/contracts/${encodeURIComponent(token)}/pdf`;
  const effectiveSigned = contract.alreadySigned || Boolean(signResult);
  const receiptSigner = signResult?.signerName ?? contract.signerName;
  const receiptDate = signResult?.signedAt ?? contract.signedAt;
  const receiptHash = signResult?.signedDocumentHash ?? contract.signedDocumentHash;

  return (
    <div className="min-h-full bg-slate-50 py-6 px-4 dark:bg-slate-950">
      <div className="mx-auto max-w-4xl space-y-6">
        {/* Cabeçalho da Loja */}
        <header className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-3.5">
            {company.logoDataUrl ? (
              <img
                src={company.logoDataUrl}
                alt={company.tradeName}
                className="h-12 w-12 rounded-xl border border-slate-200 object-contain p-1 dark:border-slate-700"
              />
            ) : (
              <div
                className="flex h-12 w-12 items-center justify-center rounded-xl text-lg font-bold text-white"
                style={{background: 'linear-gradient(135deg, #7C3AED 0%, #EC4899 100%)'}}
              >
                Z
              </div>
            )}
            <div>
              <h1 className="text-base font-bold text-slate-900 dark:text-white">
                {company.tradeName}
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {company.legalName ? `${company.legalName} · ` : ''}
                {company.cnpj ? `CNPJ ${company.cnpj}` : company.address}
              </p>
            </div>
          </div>

          <a
            href={pdfHref}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
          >
            <Download className="h-4 w-4 text-violet-600" />
            Baixar PDF do Contrato
          </a>
        </header>

        {/* Aviso jurídico obrigatório */}
        <div className="flex items-start gap-2.5 rounded-2xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/35 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <span>{contractQuery.data.legalReviewNotice || CONTRACT_LEGAL_REVIEW_NOTICE}</span>
        </div>

        {/* Comprovante se já assinado */}
        {effectiveSigned && (
          <div className="rounded-2xl border border-emerald-300 bg-emerald-50 p-5 dark:border-emerald-900/60 dark:bg-emerald-950/30">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1.5 text-xs">
                <p className="flex items-center gap-2 text-sm font-bold text-emerald-800 dark:text-emerald-300">
                  <CheckCircle2 className="h-5 w-5" />
                  Assinatura registrada com sucesso!
                </p>
                <p className="text-emerald-800 dark:text-emerald-200">
                  Contrato <strong>{contract.code}</strong> confirmado por{' '}
                  <strong>{receiptSigner}</strong>
                  {receiptDate ? ` em ${new Date(receiptDate).toLocaleString('pt-BR')}` : ''}.
                </p>
                {receiptHash && (
                  <p className="font-mono text-[11px] text-emerald-700 dark:text-emerald-300">
                    Código de integridade SHA-256: {receiptHash}
                  </p>
                )}
              </div>
              <a
                href={pdfHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <Download className="h-4 w-4" />
                Baixar PDF Assinado
              </a>
            </div>
          </div>
        )}

        {/* Resumo Contratual e Itens */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <FileSignature className="h-5 w-5 text-violet-600" />
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                {contract.code} — {contract.contractTypeLabel}
              </h2>
            </div>
            <span className="font-mono text-xs text-slate-400">v{contract.versionNumber}</span>
          </div>

          <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-4">
            <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
              <p className="text-slate-500">Contratante</p>
              <p className="mt-0.5 font-bold text-slate-900 dark:text-white">
                {contract.customerName}
              </p>
              {contract.customerDocument && (
                <p className="font-mono text-[11px] text-slate-500">{contract.customerDocument}</p>
              )}
            </div>
            <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
              <p className="text-slate-500">Período &amp; Entrega</p>
              <p className="mt-0.5 font-semibold text-slate-900 dark:text-white">
                {contract.pickupDate || '-'} a {contract.returnDate || '-'}
              </p>
              <p className="text-[11px] text-slate-500">
                {RENTAL_DELIVERY_MODE_LABELS[
                  (contract.deliveryMode as RentalDeliveryMode) ?? 'PICKUP_STORE'
                ] ?? contract.deliveryMode}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
              <p className="text-slate-500">Valor Total</p>
              <p className="mt-0.5 text-base font-bold tabular-nums text-violet-700 dark:text-violet-300">
                {formatBRL(contract.totalCents)}
              </p>
              <p className="text-[11px] text-slate-500">
                {contract.paymentSummary || 'Conforme condições'}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
              <p className="text-slate-500">Caução / Garantia</p>
              <p className="mt-0.5 text-base font-bold tabular-nums text-slate-900 dark:text-white">
                {formatBRL(contract.depositCents)}
              </p>
              <p className="text-[11px] text-slate-500">Sinal: {formatBRL(contract.signalCents)}</p>
            </div>
          </div>

          {(contract.items?.length ?? 0) > 0 && (
            <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 text-xs dark:divide-slate-800 dark:border-slate-800">
              {(contract.items ?? []).map((it, i) => (
                <div key={i} className="flex items-center justify-between px-3.5 py-2.5">
                  <span>
                    <strong>
                      {it.quantity}x {it.name}
                    </strong>{' '}
                    <span className="font-mono text-[11px] text-slate-400">({it.code})</span>
                  </span>
                  <span className="font-semibold tabular-nums">{formatBRL(it.totalCents)}</span>
                </div>
              ))}
            </div>
          )}

          {/* Texto integral do contrato */}
          <div>
            <p className="mb-1.5 text-xs font-bold text-slate-700 dark:text-slate-200">
              Cláusulas e Condições Contratuais
            </p>
            <pre className="max-h-96 overflow-y-auto whitespace-pre-wrap rounded-xl border border-slate-200 bg-slate-50 p-4 font-sans text-xs leading-relaxed text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200">
              {contract.renderedBody}
            </pre>
          </div>
        </section>

        {/* Formulário de Assinatura Remota */}
        {!effectiveSigned && (
          <form
            onSubmit={handleSubmit}
            className="rounded-2xl border border-violet-200 bg-white p-6 shadow-xs space-y-5 dark:border-violet-900/60 dark:bg-slate-900"
          >
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-violet-600" />
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Confirmar e Assinar Contrato
                </h2>
                <p className="text-xs text-slate-500">
                  Digite o código de confirmação de 8 caracteres enviado pela loja no seu
                  WhatsApp/e-mail e assine abaixo.
                </p>
              </div>
            </div>

            {formError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300">
                {formError}
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Código de confirmação (8 caracteres) *
                </label>
                <input
                  type="text"
                  autoCapitalize="characters"
                  autoComplete="one-time-code"
                  maxLength={12}
                  value={confirmationCode}
                  onChange={(e) => setConfirmationCode(e.target.value.toUpperCase())}
                  placeholder="Ex: 4K9M7P2X"
                  className="w-full min-h-[42px] rounded-xl border border-slate-200 px-3 font-mono text-sm uppercase tracking-widest dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Nome completo do assinante *
                </label>
                <input
                  type="text"
                  value={signerName}
                  onChange={(e) => setSignerName(e.target.value)}
                  className="w-full min-h-[42px] rounded-xl border border-slate-200 px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  CPF / CNPJ
                </label>
                <input
                  type="text"
                  value={signerDocument}
                  onChange={(e) => setSignerDocument(e.target.value)}
                  className="w-full min-h-[42px] rounded-xl border border-slate-200 px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </div>
            </div>

            <SignaturePadCanvas onChange={setSignatureDataUrl} />

            <label className="flex items-start gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={acceptTerms}
                onChange={(e) => setAcceptTerms(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-violet-600"
              />
              <span>
                Declaro que li integralmente todas as cláusulas, itens, datas e condições financeiras
                deste contrato e aceito sua validade eletrônica mediante registro de data, IP e
                código de confirmação.
              </span>
            </label>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={signMutation.isPending}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-emerald-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
              >
                <CheckCircle2 className="h-4 w-4" />
                {signMutation.isPending ? 'Validando assinatura...' : 'Assinar Contrato Agora'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
