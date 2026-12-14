import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {
  CONTRACT_LEGAL_REVIEW_NOTICE,
  CONTRACT_TYPE_LABELS,
  FINANCE_PAYMENT_METHOD_LABELS,
  formatBRL,
  parseBRLToCents,
  todayIsoDateSP,
  type ContractType,
  type FinancePaymentMethod,
} from '@zinc/shared';
import {AlertTriangle, FileSignature, Plus, Trash2, X} from 'lucide-react';
import {useEffect, useState} from 'react';
import {apiFetch} from '../../lib/api.js';
import {useToast} from '../ui/index.js';
import type {CustomerQuickRef, RentalOrderRecord, RentalQuoteRecord} from '../rentals/rental-types.js';
import type {ContractClauseRecord, ContractTemplateRecord} from './contract-types.js';

interface ContractFormModalProps {
  open: boolean;
  onClose: () => void;
  initialQuoteId?: string | null;
  initialRentalOrderId?: string | null;
  onCreated?: (contractId: string) => void;
}

interface CustomDirectLine {
  key: string;
  name: string;
  code: string;
  quantity: number;
  unitPriceText: string;
}

export function ContractFormModal({
  open,
  onClose,
  initialQuoteId,
  initialRentalOrderId,
  onCreated,
}: ContractFormModalProps) {
  const {showToast} = useToast();
  const queryClient = useQueryClient();

  const [originMode, setOriginMode] = useState<'QUOTE' | 'RENTAL' | 'DIRECT'>('QUOTE');
  const [contractType, setContractType] = useState<ContractType>('RENTAL');
  const [selectedQuoteId, setSelectedQuoteId] = useState('');
  const [selectedRentalId, setSelectedRentalId] = useState('');
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [customerSearch, setCustomerSearch] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [pickupDate, setPickupDate] = useState(todayIsoDateSP());
  const [pickupTime, setPickupTime] = useState('09:00');
  const [returnDate, setReturnDate] = useState(todayIsoDateSP());
  const [returnTime, setReturnTime] = useState('18:00');
  const [depositText, setDepositText] = useState('');
  const [signalText, setSignalText] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<FinancePaymentMethod>('PIX');
  const [installmentCount, setInstallmentCount] = useState(1);
  const [selectedClauseIds, setSelectedClauseIds] = useState<string[]>([]);
  const [directLines, setDirectLines] = useState<CustomDirectLine[]>([
    {key: '1', name: '', code: 'ENC-01', quantity: 1, unitPriceText: '0,00'},
  ]);

  useEffect(() => {
    if (!open) return;
    if (initialRentalOrderId) {
      setOriginMode('RENTAL');
      setSelectedRentalId(initialRentalOrderId);
      setContractType('RENTAL');
    } else if (initialQuoteId) {
      setOriginMode('QUOTE');
      setSelectedQuoteId(initialQuoteId);
    }
  }, [open, initialQuoteId, initialRentalOrderId]);

  const templatesQuery = useQuery({
    queryKey: ['contract-templates-list'],
    enabled: open,
    queryFn: () => apiFetch<{templates: ContractTemplateRecord[]}>('/api/v1/contracts/templates'),
  });

  const clausesQuery = useQuery({
    queryKey: ['contract-clauses-list'],
    enabled: open,
    queryFn: () => apiFetch<{clauses: ContractClauseRecord[]}>('/api/v1/contracts/clauses'),
  });

  const quotesQuery = useQuery({
    queryKey: ['quotes-for-contract-picker'],
    enabled: open && originMode === 'QUOTE',
    queryFn: () => apiFetch<{quotes: RentalQuoteRecord[]}>('/api/v1/quotes'),
  });

  const rentalsQuery = useQuery({
    queryKey: ['rentals-for-contract-picker'],
    enabled: open && originMode === 'RENTAL',
    queryFn: () => apiFetch<{rentals: RentalOrderRecord[]}>('/api/v1/rentals'),
  });

  const customersQuery = useQuery({
    queryKey: ['customers-for-contract-picker', customerSearch],
    enabled: open && originMode === 'DIRECT' && customerSearch.trim().length >= 2,
    queryFn: () =>
      apiFetch<{customers: CustomerQuickRef[]}>(
        `/api/v1/customers/quick-search?q=${encodeURIComponent(customerSearch.trim())}&limit=8`,
      ),
  });

  const templates = (templatesQuery.data?.templates ?? []).filter(
    (t) => t.active && t.contractType === contractType,
  );
  const clauses = (clausesQuery.data?.clauses ?? []).filter((c) => c.active);
  const quotes = (quotesQuery.data?.quotes ?? []).filter(
    (q) => q.status !== 'LOST' && Boolean(q.customerId),
  );
  const rentals = (rentalsQuery.data?.rentals ?? []).filter((r) => r.status !== 'CANCELLED');

  useEffect(() => {
    if (templates.length > 0 && !templates.some((t) => t.id === templateId)) {
      const def = templates.find((t) => t.isDefault) ?? templates[0]!;
      setTemplateId(def.id);
    }
  }, [contractType, templates.length]);

  const selectedQuote = quotes.find((q) => q.id === selectedQuoteId);
  const selectedRental = rentals.find((r) => r.id === selectedRentalId);

  useEffect(() => {
    if (originMode === 'QUOTE' && selectedQuote) {
      setContractType(selectedQuote.kind === 'SALE' ? 'CUSTOM_SALE' : 'RENTAL');
      setPickupDate(selectedQuote.pickupDate);
      setPickupTime(selectedQuote.pickupTime);
      setReturnDate(selectedQuote.returnDate);
      setReturnTime(selectedQuote.returnTime);
      setDepositText((selectedQuote.depositCents / 100).toFixed(2).replace('.', ','));
      setSignalText((selectedQuote.suggestedSignalCents / 100).toFixed(2).replace('.', ','));
    }
  }, [originMode, selectedQuote?.id]);

  useEffect(() => {
    if (originMode === 'RENTAL' && selectedRental) {
      setContractType('RENTAL');
      setPickupDate(selectedRental.pickupDate);
      setPickupTime(selectedRental.pickupTime);
      setReturnDate(selectedRental.returnDate);
      setReturnTime(selectedRental.returnTime);
      setDepositText((selectedRental.depositRequiredCents / 100).toFixed(2).replace('.', ','));
      setSignalText(
        ((selectedRental.signalPaidCents || selectedRental.signalRequiredCents) / 100)
          .toFixed(2)
          .replace('.', ','),
      );
      setInstallmentCount(selectedRental.installmentCount || 1);
    }
  }, [originMode, selectedRental?.id]);

  const createMutation = useMutation({
    mutationFn: async () => {
      const payload: Record<string, unknown> = {
        contractType,
        templateId: templateId || null,
        paymentMethod,
        installmentCount,
        extraClauseIds: selectedClauseIds,
      };

      if (depositText.trim()) {
        payload.depositCents = Math.max(0, parseBRLToCents(depositText));
      }
      if (signalText.trim()) {
        payload.signalCents = Math.max(0, parseBRLToCents(signalText));
      }

      if (originMode === 'QUOTE') {
        if (!selectedQuoteId) throw new Error('Selecione um orçamento com cliente vinculado.');
        payload.quoteId = selectedQuoteId;
      } else if (originMode === 'RENTAL') {
        if (!selectedRentalId) throw new Error('Selecione uma locação.');
        payload.rentalOrderId = selectedRentalId;
      } else {
        if (!selectedCustomerId) throw new Error('Selecione o cliente para o contrato.');
        const validLines = directLines.filter((l) => l.name.trim().length >= 2);
        if (validLines.length === 0) {
          throw new Error('Informe ao menos um item no contrato.');
        }
        payload.customerId = selectedCustomerId;
        payload.pickupDate = pickupDate;
        payload.pickupTime = pickupTime;
        payload.returnDate = returnDate;
        payload.returnTime = returnTime;
        payload.items = validLines.map((l) => ({
          itemType: 'CUSTOM',
          code: l.code.trim() || 'ITEM',
          name: l.name.trim(),
          quantity: Math.max(1, l.quantity),
          unitPriceCents: Math.max(0, parseBRLToCents(l.unitPriceText || '0')),
          discountCents: 0,
        }));
      }

      return apiFetch<{contract: {id: string; code: string}}>('/api/v1/contracts', {
        method: 'POST',
        body: payload,
      });
    },
    onSuccess: (res) => {
      showToast({
        title: `Contrato ${res.contract.code} emitido`,
        description: 'Texto preenchido automaticamente sem redigitação.',
        tone: 'success',
      });
      void queryClient.invalidateQueries({queryKey: ['contracts-list']});
      void queryClient.invalidateQueries({queryKey: ['rental-operational-summary']});
      onCreated?.(res.contract.id);
      onClose();
    },
    onError: (err: Error) => {
      showToast({title: 'Erro ao gerar contrato', description: err.message, tone: 'error'});
    },
  });

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
      <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <FileSignature className="h-5 w-5 text-violet-600 dark:text-violet-400" />
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Emitir Novo Contrato
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Puxa dados de cliente, itens, datas e valores automaticamente sem redigitar.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {/* Aviso jurídico obrigatório */}
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>{CONTRACT_LEGAL_REVIEW_NOTICE}</span>
          </div>

          {/* Origem dos dados */}
          <div className="space-y-2">
            <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Origem dos dados do contrato
            </label>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {(
                [
                  ['QUOTE', 'De Orçamento'],
                  ['RENTAL', 'De Locação / Reserva'],
                  ['DIRECT', 'Novo / Encomenda Direta'],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setOriginMode(mode)}
                  className={`min-h-[42px] rounded-xl border px-3 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                    originMode === mode
                      ? 'border-violet-500 bg-violet-50 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {originMode === 'QUOTE' && (
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Orçamento de origem (com cliente cadastrado)
              </label>
              <select
                value={selectedQuoteId}
                onChange={(e) => setSelectedQuoteId(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                <option value="">Selecione um orçamento...</option>
                {quotes.map((q) => (
                  <option key={q.id} value={q.id}>
                    {q.code} — {q.customerName} ({q.pickupDate} a {q.returnDate}) ·{' '}
                    {formatBRL(q.totalCents)}
                  </option>
                ))}
              </select>
            </div>
          )}

          {originMode === 'RENTAL' && (
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Locação / Reserva de origem
              </label>
              <select
                value={selectedRentalId}
                onChange={(e) => setSelectedRentalId(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                <option value="">Selecione uma locação...</option>
                {rentals.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.code} — {r.customerName} ({r.pickupDate} a {r.returnDate}) ·{' '}
                    {formatBRL(r.totalCents)}
                  </option>
                ))}
              </select>
            </div>
          )}

          {originMode === 'DIRECT' && (
            <div className="space-y-4 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Buscar cliente (mín. 2 letras)
                </label>
                <input
                  type="text"
                  value={customerSearch}
                  onChange={(e) => setCustomerSearch(e.target.value)}
                  placeholder="Nome ou CPF/CNPJ..."
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
                {(customersQuery.data?.customers ?? []).length > 0 && (
                  <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {customersQuery.data!.customers.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setSelectedCustomerId(c.id)}
                        className={`rounded-lg border px-3 py-2 text-left text-xs cursor-pointer ${
                          selectedCustomerId === c.id
                            ? 'border-violet-500 bg-violet-50 font-semibold text-violet-800 dark:bg-violet-950/60 dark:text-violet-200'
                            : 'border-slate-200 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800'
                        }`}
                      >
                        <p className="truncate font-semibold">{c.name}</p>
                        <p className="text-[11px] text-slate-500">{c.document || 'Sem CPF/CNPJ'}</p>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Retirada/Entrega
                  </label>
                  <input
                    type="date"
                    value={pickupDate}
                    onChange={(e) => setPickupDate(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Hora Retirada
                  </label>
                  <input
                    type="time"
                    value={pickupTime}
                    onChange={(e) => setPickupTime(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Devolução/Evento
                  </label>
                  <input
                    type="date"
                    value={returnDate}
                    onChange={(e) => setReturnDate(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Hora Devolução
                  </label>
                  <input
                    type="time"
                    value={returnTime}
                    onChange={(e) => setReturnTime(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Itens / Descrição da Encomenda
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setDirectLines((prev) => [
                        ...prev,
                        {
                          key: String(Date.now()),
                          name: '',
                          code: `ITEM-${prev.length + 1}`,
                          quantity: 1,
                          unitPriceText: '0,00',
                        },
                      ])
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-violet-700 hover:bg-violet-50 dark:border-slate-700 dark:text-violet-300 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Adicionar item
                  </button>
                </div>
                {directLines.map((line, idx) => (
                  <div key={line.key} className="grid grid-cols-12 gap-2">
                    <input
                      type="text"
                      placeholder="Descrição do item / pacote"
                      value={line.name}
                      onChange={(e) =>
                        setDirectLines((prev) =>
                          prev.map((p, i) => (i === idx ? {...p, name: e.target.value} : p)),
                        )
                      }
                      className="col-span-6 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                    <input
                      type="number"
                      min={1}
                      value={line.quantity}
                      onChange={(e) =>
                        setDirectLines((prev) =>
                          prev.map((p, i) =>
                            i === idx ? {...p, quantity: Number(e.target.value) || 1} : p,
                          ),
                        )
                      }
                      className="col-span-2 rounded-lg border border-slate-200 px-2 py-1.5 text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                    <input
                      type="text"
                      placeholder="Valor R$"
                      value={line.unitPriceText}
                      onChange={(e) =>
                        setDirectLines((prev) =>
                          prev.map((p, i) =>
                            i === idx ? {...p, unitPriceText: e.target.value} : p,
                          ),
                        )
                      }
                      className="col-span-3 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setDirectLines((prev) =>
                          prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev,
                        )
                      }
                      className="col-span-1 flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Tipo & Modelo */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Modalidade do Contrato
              </label>
              <select
                value={contractType}
                onChange={(e) => setContractType(e.target.value as ContractType)}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                {Object.entries(CONTRACT_TYPE_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Modelo Base da Loja
              </label>
              <select
                value={templateId}
                onChange={(e) => setTemplateId(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Condições financeiras */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                Caução (R$)
              </label>
              <input
                type="text"
                value={depositText}
                onChange={(e) => setDepositText(e.target.value)}
                placeholder="Automático"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                Sinal (R$)
              </label>
              <input
                type="text"
                value={signalText}
                onChange={(e) => setSignalText(e.target.value)}
                placeholder="0,00"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                Pagamento
              </label>
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as FinancePaymentMethod)}
                className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                {Object.entries(FINANCE_PAYMENT_METHOD_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                Parcelas
              </label>
              <input
                type="number"
                min={1}
                max={24}
                value={installmentCount}
                onChange={(e) => setInstallmentCount(Math.max(1, Number(e.target.value) || 1))}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>
          </div>

          {/* Cláusulas extras da biblioteca */}
          {clauses.length > 0 && (
            <div className="space-y-2">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Anexar cláusulas da biblioteca (opcional)
              </label>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {clauses.map((cl) => {
                  const checked = selectedClauseIds.includes(cl.id);
                  return (
                    <label
                      key={cl.id}
                      className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs cursor-pointer ${
                        checked
                          ? 'border-violet-400 bg-violet-50/70 dark:border-violet-700 dark:bg-violet-950/40'
                          : 'border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setSelectedClauseIds((prev) =>
                            prev.includes(cl.id)
                              ? prev.filter((x) => x !== cl.id)
                              : [...prev, cl.id],
                          )
                        }
                        className="mt-0.5"
                      />
                      <span className="font-medium text-slate-700 dark:text-slate-200">
                        {cl.title}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 px-6 py-4 dark:border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={createMutation.isPending}
            onClick={() => createMutation.mutate()}
            className="min-h-[40px] rounded-xl bg-violet-600 px-5 py-2 text-xs font-semibold text-white hover:bg-violet-700 disabled:opacity-50 cursor-pointer"
          >
            {createMutation.isPending ? 'Gerando contrato...' : 'Gerar Minuta de Contrato'}
          </button>
        </div>
      </div>
    </div>
  );
}
