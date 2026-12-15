import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {
  calculateRentalPeriodDays,
  calculateRentalPeriodUnitPriceCents,
  formatBRL,
  parseBRLToCents,
  shiftIsoDateDays,
  todayIsoDateSP,
  type FinancePaymentMethod,
  type RentalDeliveryMode,
} from '@zinc/shared';
import {AlertTriangle, CheckCircle2, Package, Plus, Search, Trash2, X} from 'lucide-react';
import {useEffect, useMemo, useState, type FormEvent} from 'react';
import {useAuth} from '../../context/AuthContext.js';
import {apiFetch} from '../../lib/api.js';
import {StatusBadge, useToast} from '../ui/index.js';
import type {
  AvailabilityCheckResponse,
  CatalogSearchResultItem,
  CustomerQuickRef,
} from './rental-types.js';

interface RentalDraftLine {
  key: string;
  itemType: 'RENTAL_MODEL' | 'KIT' | 'PRODUCT' | 'SERVICE';
  rentalModelId?: string | null;
  kitId?: string | null;
  productId?: string | null;
  serviceId?: string | null;
  code: string;
  name: string;
  photoDataUrl: string | null;
  quantity: number;
  unitPriceCents: number;
  depositPerUnitCents: number;
}

interface RentalFormModalProps {
  open: boolean;
  onClose: () => void;
  onCreated?: (rentalOrderId: string) => void;
}

export function RentalFormModal({open, onClose, onCreated}: RentalFormModalProps) {
  const {showToast} = useToast();
  const {user, hasPermission} = useAuth();
  const queryClient = useQueryClient();

  const canBypassSignal =
    Boolean(user?.isOwner) || hasPermission('approvals:manage') || hasPermission('quotes:approve');

  const todayIso = todayIsoDateSP();
  const [customerSearch, setCustomerSearch] = useState('');
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerQuickRef | null>(null);
  const [pickupDate, setPickupDate] = useState(todayIso);
  const [pickupTime, setPickupTime] = useState('09:00');
  const [returnDate, setReturnDate] = useState(shiftIsoDateDays(todayIso, 2));
  const [returnTime, setReturnTime] = useState('18:00');
  const [deliveryMode, setDeliveryMode] = useState<RentalDeliveryMode>('PICKUP_STORE');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [eventTheme, setEventTheme] = useState('');

  const [catalogSearch, setCatalogSearch] = useState('');
  const [lines, setLines] = useState<RentalDraftLine[]>([]);
  const [serviceFeeText, setServiceFeeText] = useState('0,00');
  const [signalText, setSignalText] = useState('0,00');
  const [signalMethod, setSignalMethod] = useState<FinancePaymentMethod>('PIX');
  const [accountId, setAccountId] = useState('');
  const [balanceMethod, setBalanceMethod] = useState<FinancePaymentMethod>('PIX');
  const [installmentCount, setInstallmentCount] = useState(1);
  const [depositHeldText, setDepositHeldText] = useState('0,00');
  const [confirmWithoutSignal, setConfirmWithoutSignal] = useState(false);
  const [notes, setNotes] = useState('');

  const customersQuery = useQuery({
    queryKey: ['rental-customer-search', customerSearch],
    enabled: open && customerSearch.trim().length >= 2,
    queryFn: () =>
      apiFetch<{customers: CustomerQuickRef[]}>(
        `/api/v1/customers/quick-search?q=${encodeURIComponent(customerSearch.trim())}&limit=8`,
      ),
  });

  const catalogQuery = useQuery({
    queryKey: ['rental-catalog-search', catalogSearch],
    enabled: open,
    queryFn: () =>
      apiFetch<{items: CatalogSearchResultItem[]}>(
        `/api/v1/quotes/catalog-search?q=${encodeURIComponent(catalogSearch.trim())}&limit=10`,
      ),
  });

  const accountsQuery = useQuery({
    queryKey: ['finance-accounts-for-rental-form'],
    enabled: open,
    queryFn: () =>
      apiFetch<{accounts: Array<{id: string; name: string; isDefault: boolean; active: boolean}>}>(
        '/api/v1/finance/accounts',
      ),
  });

  useEffect(() => {
    const accs = (accountsQuery.data?.accounts ?? []).filter((a) => a.active);
    if (!accountId && accs.length > 0) {
      const def = accs.find((a) => a.isDefault) ?? accs[0]!;
      setAccountId(def.id);
    }
  }, [accountsQuery.data, accountId]);

  const availabilityQuery = useQuery({
    queryKey: [
      'rental-live-availability',
      pickupDate,
      pickupTime,
      returnDate,
      returnTime,
      lines.map((l) => `${l.itemType}:${l.rentalModelId ?? l.kitId ?? l.productId ?? l.serviceId}:${l.quantity}`).join('|'),
    ],
    enabled: open && lines.length > 0 && Boolean(pickupDate && returnDate && returnDate >= pickupDate),
    queryFn: () =>
      apiFetch<AvailabilityCheckResponse>('/api/v1/rentals/availability/check', {
        method: 'POST',
        body: {
          pickupDate,
          pickupTime,
          returnDate,
          returnTime,
          items: lines.map((l) => ({
            itemType: l.itemType,
            rentalModelId: l.rentalModelId ?? null,
            kitId: l.kitId ?? null,
            productId: l.productId ?? null,
            serviceId: l.serviceId ?? null,
            quantity: l.quantity,
          })),
        },
      }),
  });

  const periodDays = useMemo(
    () => (pickupDate && returnDate && returnDate >= pickupDate ? calculateRentalPeriodDays(pickupDate, returnDate) : 1),
    [pickupDate, returnDate],
  );

  const totals = useMemo(() => {
    const subtotalCents = lines.reduce((acc, l) => acc + l.unitPriceCents * l.quantity, 0);
    const depositRequiredCents = lines.reduce((acc, l) => acc + l.depositPerUnitCents * l.quantity, 0);
    const serviceFeeCents = (() => {
      try {
        return Math.max(0, parseBRLToCents(serviceFeeText || '0'));
      } catch {
        return 0;
      }
    })();
    return {
      subtotalCents,
      depositRequiredCents,
      serviceFeeCents,
      totalCents: subtotalCents + serviceFeeCents,
    };
  }, [lines, serviceFeeText]);

  const handleAddCatalogItem = (item: CatalogSearchResultItem) => {
    let unitPriceCents = item.priceCents;
    if (item.itemType === 'RENTAL_MODEL' && pickupDate && returnDate && returnDate >= pickupDate) {
      unitPriceCents = calculateRentalPeriodUnitPriceCents({
        dailyPriceCents: item.priceCents,
        weekendPriceCents: item.weekendPriceCents,
        weekPriceCents: item.weekPriceCents,
        pickupDate,
        returnDate,
      }).unitPriceCents;
    }
    setLines((prev) => {
      const idx = prev.findIndex(
        (l) =>
          l.itemType === item.itemType &&
          ((item.itemType === 'RENTAL_MODEL' && l.rentalModelId === item.id) ||
            (item.itemType === 'KIT' && l.kitId === item.id) ||
            (item.itemType === 'PRODUCT' && l.productId === item.id) ||
            (item.itemType === 'SERVICE' && l.serviceId === item.id)),
      );
      if (idx >= 0) {
        return prev.map((r, i) => (i === idx ? {...r, quantity: r.quantity + 1} : r));
      }
      return [
        ...prev,
        {
          key: `${item.itemType}-${item.id}-${Date.now()}`,
          itemType: item.itemType,
          rentalModelId: item.itemType === 'RENTAL_MODEL' ? item.id : null,
          kitId: item.itemType === 'KIT' ? item.id : null,
          productId: item.itemType === 'PRODUCT' ? item.id : null,
          serviceId: item.itemType === 'SERVICE' ? item.id : null,
          code: item.code,
          name: item.name,
          photoDataUrl: item.photoDataUrl,
          quantity: 1,
          unitPriceCents,
          depositPerUnitCents: item.depositCents,
        },
      ];
    });
  };

  const createMutation = useMutation({
    mutationFn: async () => {
      const signalPaidCents = Math.max(0, parseBRLToCents(signalText || '0'));
      const depositHeldCents = Math.max(0, parseBRLToCents(depositHeldText || '0'));
      return apiFetch<{rentalOrder: {id: string; code: string}}>('/api/v1/rentals', {
        method: 'POST',
        body: {
          customerId: selectedCustomer!.id,
          pickupDate,
          pickupTime,
          returnDate,
          returnTime,
          deliveryMode,
          deliveryAddress: deliveryAddress.trim() || null,
          eventTheme: eventTheme.trim() || null,
          serviceFeeCents: totals.serviceFeeCents,
          signalPaidCents,
          signalPaymentMethod: signalMethod,
          accountId: signalPaidCents > 0 ? accountId || null : null,
          balancePaymentMethod: balanceMethod,
          installmentCount,
          depositHeldCents,
          confirmWithoutSignal,
          notes: notes.trim() || null,
          items: lines.map((l) => ({
            itemType: l.itemType,
            rentalModelId: l.rentalModelId ?? null,
            kitId: l.kitId ?? null,
            productId: l.productId ?? null,
            serviceId: l.serviceId ?? null,
            quantity: l.quantity,
            unitPriceCents: l.unitPriceCents,
          })),
        },
      });
    },
    onSuccess: (res) => {
      showToast({
        title: 'Reserva / Locação confirmada',
        description: `${res.rentalOrder.code} criada com unidades alocadas.`,
        tone: 'success',
      });
      void queryClient.invalidateQueries({queryKey: ['rentals-list']});
      void queryClient.invalidateQueries({queryKey: ['rental-agenda']});
      void queryClient.invalidateQueries({queryKey: ['commercial-central']});
      void queryClient.invalidateQueries({queryKey: ['rental-operational-summary']});
      setLines([]);
      setSelectedCustomer(null);
      setCustomerSearch('');
      onCreated?.(res.rentalOrder.id);
      onClose();
    },
    onError: (err: Error) => {
      showToast({title: 'Não foi possível criar locação', description: err.message, tone: 'error'});
    },
  });

  if (!open) return null;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!selectedCustomer) {
      showToast({title: 'Selecione um cliente cadastrado', tone: 'warning'});
      return;
    }
    if (lines.length === 0) {
      showToast({title: 'Adicione ao menos um item na locação', tone: 'warning'});
      return;
    }
    createMutation.mutate();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="rental-form-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
    >
      <div className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            <h2 id="rental-form-title" className="text-lg font-bold text-slate-900 dark:text-white">
              Nova Reserva / Locação Direta
            </h2>
            <p className="text-xs text-slate-500">
              Bloqueia as peças físicas na Agenda, calcula sinal/saldo e integra com Contas a Receber.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar janela"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* Cliente & Datas */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="lg:col-span-5 space-y-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Cliente cadastrado *
              </label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  value={customerSearch}
                  onChange={(e) => setCustomerSearch(e.target.value)}
                  placeholder="Buscar cliente por nome, CPF/CNPJ ou telefone..."
                  className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-white pl-9 pr-3 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              {selectedCustomer && (
                <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs dark:border-emerald-900/40 dark:bg-emerald-950/30">
                  <span className="font-semibold text-emerald-900 dark:text-emerald-200">
                    {selectedCustomer.name}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedCustomer(null)}
                    className="text-xs font-semibold text-rose-600 hover:underline cursor-pointer"
                  >
                    Trocar
                  </button>
                </div>
              )}
              {!selectedCustomer &&
                customerSearch.trim().length >= 2 &&
                (customersQuery.data?.customers?.length ?? 0) > 0 && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 divide-y divide-slate-200 dark:border-slate-700 dark:bg-slate-950 dark:divide-slate-800">
                    {(customersQuery.data?.customers ?? []).map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setSelectedCustomer(c);
                          const addresses = c.addresses ?? [];
                          const addr = addresses.find((a) => a.isPrimary) ?? addresses[0];
                          if (addr && !deliveryAddress) {
                            setDeliveryAddress(
                              `${addr.street}, ${addr.number} - ${addr.neighborhood}, ${addr.city}/${addr.state}`,
                            );
                          }
                        }}
                        className="flex w-full items-center justify-between px-3 py-2 text-left text-xs hover:bg-violet-50 dark:hover:bg-violet-950/40 cursor-pointer"
                      >
                        <span className="font-semibold">{c.name}</span>
                        <span className="text-slate-500">{c.phones?.[0]?.phone ?? c.document ?? ''}</span>
                      </button>
                    ))}
                  </div>
                )}
            </div>

            <div className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Retirada / Entrega *
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="date"
                    value={pickupDate}
                    onChange={(e) => setPickupDate(e.target.value)}
                    className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                  <input
                    type="time"
                    value={pickupTime}
                    onChange={(e) => setPickupTime(e.target.value)}
                    className="w-24 min-h-[40px] rounded-xl border border-slate-200 bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Devolução * ({periodDays}d)
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="date"
                    value={returnDate}
                    onChange={(e) => setReturnDate(e.target.value)}
                    className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                  <input
                    type="time"
                    value={returnTime}
                    onChange={(e) => setReturnTime(e.target.value)}
                    className="w-24 min-h-[40px] rounded-xl border border-slate-200 bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Modalidade
                </label>
                <select
                  value={deliveryMode}
                  onChange={(e) => setDeliveryMode(e.target.value as RentalDeliveryMode)}
                  className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="PICKUP_STORE">Pegue e Monte (Loja)</option>
                  <option value="DELIVERY_ONLY">Entrega e Coleta</option>
                  <option value="DELIVERY_MOUNT">Entrega + Montagem</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Tema do evento
                </label>
                <input
                  type="text"
                  value={eventTheme}
                  onChange={(e) => setEventTheme(e.target.value)}
                  placeholder="Tema..."
                  className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Endereço de entrega / local do evento
                </label>
                <input
                  type="text"
                  value={deliveryAddress}
                  onChange={(e) => setDeliveryAddress(e.target.value)}
                  placeholder="Endereço..."
                  className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
            </div>
          </div>

          {/* Catálogo */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3 dark:border-slate-800 dark:bg-slate-950/50">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Selecionar Peças, Kits, Produtos ou Serviços
              </h3>
              <div className="relative w-full sm:w-80">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  value={catalogSearch}
                  onChange={(e) => setCatalogSearch(e.target.value)}
                  placeholder="Buscar peça, kit, produto..."
                  className="w-full min-h-[38px] rounded-xl border border-slate-200 bg-white pl-9 pr-3 text-xs dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 max-h-44 overflow-y-auto pr-1">
              {(catalogQuery.data?.items ?? []).map((item) => (
                <button
                  key={`${item.itemType}-${item.id}`}
                  type="button"
                  onClick={() => handleAddCatalogItem(item)}
                  className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-white p-2 text-left hover:border-violet-400 dark:border-slate-800 dark:bg-slate-900 cursor-pointer"
                >
                  {item.photoDataUrl ? (
                    <img src={item.photoDataUrl} alt={item.name} className="h-9 w-9 rounded-lg object-cover" />
                  ) : (
                    <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300">
                      <Package className="h-4 w-4" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-slate-900 dark:text-white">{item.name}</p>
                    <p className="truncate text-[11px] text-slate-500">
                      {item.code} · {formatBRL(item.priceCents)}
                    </p>
                  </div>
                  <Plus className="h-4 w-4 shrink-0 text-violet-600" />
                </button>
              ))}
            </div>
          </div>

          {/* Itens selecionados */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Itens Selecionados ({lines.length})
              </h3>
              {lines.length > 0 && availabilityQuery.data && (
                <StatusBadge
                  tone={availabilityQuery.data.allAvailable ? 'success' : 'danger'}
                  label={
                    availabilityQuery.data.allAvailable
                      ? 'Unidades disponíveis no período'
                      : 'Conflito de disponibilidade detectado'
                  }
                />
              )}
            </div>
            {lines.length > 0 && (
              <div className="divide-y divide-slate-200 rounded-2xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                {lines.map((line, idx) => {
                  const avail = availabilityQuery.data?.items?.[idx];
                  const firstConflict = avail?.conflicts?.[0];
                  return (
                    <div key={line.key} className="flex flex-wrap items-center justify-between gap-3 p-3 text-xs">
                      <div className="min-w-[220px] flex-1">
                        <p className="font-semibold text-slate-900 dark:text-white">{line.name}</p>
                        {avail && !avail.isAvailable && firstConflict && (
                          <p className="mt-0.5 flex items-center gap-1 text-[11px] text-rose-600">
                            <AlertTriangle className="h-3 w-3" />
                            {firstConflict.description}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min={1}
                          value={line.quantity}
                          onChange={(e) => {
                            const val = Math.max(1, Number(e.target.value) || 1);
                            setLines((prev) => prev.map((r) => (r.key === line.key ? {...r, quantity: val} : r)));
                          }}
                          className="w-16 min-h-[34px] rounded-lg border border-slate-200 px-2 text-center font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                        />
                        <span className="w-24 text-right font-mono font-bold tabular-nums">
                          {formatBRL(line.unitPriceCents * line.quantity)}
                        </span>
                        <button
                          type="button"
                          onClick={() => setLines((prev) => prev.filter((r) => r.key !== line.key))}
                          className="rounded-lg p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Financeiro, Sinal e Caução */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-5 rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Taxa entrega/mont. (R$)
              </label>
              <input
                type="text"
                value={serviceFeeText}
                onChange={(e) => setServiceFeeText(e.target.value)}
                className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Sinal recebido (R$) / Meio
              </label>
              <div className="flex gap-1">
                <input
                  type="text"
                  value={signalText}
                  onChange={(e) => setSignalText(e.target.value)}
                  className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-white px-2.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                />
                <select
                  value={signalMethod}
                  onChange={(e) => setSignalMethod(e.target.value as FinancePaymentMethod)}
                  aria-label="Forma de pagamento do sinal"
                  className="w-24 min-h-[40px] rounded-xl border border-slate-200 bg-white px-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="PIX">Pix</option>
                  <option value="DINHEIRO">Dinheiro</option>
                  <option value="CARTAO_DEBITO">Débito</option>
                  <option value="CARTAO_CREDITO">Crédito</option>
                  <option value="TRANSFERENCIA">Transf.</option>
                </select>
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Conta / Caixa do sinal
              </label>
              <select
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="">Sem baixa imediata</option>
                {(accountsQuery.data?.accounts ?? [])
                  .filter((a) => a.active)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Pagamento saldo
              </label>
              <div className="flex gap-1">
                <select
                  value={balanceMethod}
                  onChange={(e) => setBalanceMethod(e.target.value as FinancePaymentMethod)}
                  className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="PIX">Pix</option>
                  <option value="CARTAO_CREDITO">Cartão Créd.</option>
                  <option value="DINHEIRO">Dinheiro</option>
                  <option value="BOLETO">Boleto</option>
                </select>
                <select
                  value={installmentCount}
                  onChange={(e) => setInstallmentCount(Number(e.target.value) || 1)}
                  className="w-14 min-h-[40px] rounded-xl border border-slate-200 bg-white px-1 text-xs dark:border-slate-700 dark:bg-slate-950"
                >
                  {[1, 2, 3, 4, 6, 10, 12].map((n) => (
                    <option key={n} value={n}>
                      {n}x
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Caução retida (R$)
              </label>
              <input
                type="text"
                value={depositHeldText}
                onChange={(e) => setDepositHeldText(e.target.value)}
                className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Observações operacionais da locação
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Instruções de retirada, montagem ou cuidados especiais..."
              className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-200 pt-4 dark:border-slate-800">
            <div className="space-y-1 text-xs">
              <p className="font-bold text-base text-slate-900 dark:text-white">
                Total: <span className="font-mono text-violet-700 dark:text-violet-300">{formatBRL(totals.totalCents)}</span>
                <span className="ml-3 text-xs font-normal text-slate-500">
                  (Caução sugerida: {formatBRL(totals.depositRequiredCents)})
                </span>
              </p>
              {canBypassSignal && (
                <label className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={confirmWithoutSignal}
                    onChange={(e) => setConfirmWithoutSignal(e.target.checked)}
                    className="h-4 w-4 rounded accent-violet-600"
                  />
                  Confirmar reserva sem sinal (liberação gerencial)
                </label>
              )}
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[42px] rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={createMutation.isPending || (availabilityQuery.data && !availabilityQuery.data.allAvailable)}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-violet-600 px-5 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-50 cursor-pointer"
              >
                <CheckCircle2 className="h-4 w-4" />
                {createMutation.isPending ? 'Confirmando...' : 'Confirmar Reserva'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
