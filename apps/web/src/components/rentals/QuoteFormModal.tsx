import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {
  calculateRentalPeriodDays,
  calculateRentalPeriodUnitPriceCents,
  formatBRL,
  parseBRLToCents,
  shiftIsoDateDays,
  todayIsoDateSP,
  type QuoteKind,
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
  RentalQuoteRecord,
} from './rental-types.js';

interface DraftLine {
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
  dailyPriceCents: number;
  weekendPriceCents: number | null;
  weekPriceCents: number | null;
  unitPriceCents: number;
  discountCents: number;
  depositPerUnitCents: number;
}

interface QuoteFormModalProps {
  open: boolean;
  editingQuote?: RentalQuoteRecord | null;
  onClose: () => void;
  onSaved?: (quote: RentalQuoteRecord) => void;
}

export function QuoteFormModal({open, editingQuote, onClose, onSaved}: QuoteFormModalProps) {
  const {showToast} = useToast();
  const {user, hasPermission} = useAuth();
  const queryClient = useQueryClient();

  const canDiscount =
    Boolean(user?.isOwner) ||
    hasPermission('pos:discount') ||
    hasPermission('quotes:approve') ||
    hasPermission('approvals:manage');

  const todayIso = todayIsoDateSP();
  const [kind, setKind] = useState<QuoteKind>('RENTAL');
  const [customerSearch, setCustomerSearch] = useState('');
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');

  const [eventDate, setEventDate] = useState('');
  const [pickupDate, setPickupDate] = useState(shiftIsoDateDays(todayIso, 2));
  const [pickupTime, setPickupTime] = useState('09:00');
  const [returnDate, setReturnDate] = useState(shiftIsoDateDays(todayIso, 4));
  const [returnTime, setReturnTime] = useState('18:00');
  const [deliveryMode, setDeliveryMode] = useState<RentalDeliveryMode>('PICKUP_STORE');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [eventTheme, setEventTheme] = useState('');
  const [validUntil, setValidUntil] = useState(shiftIsoDateDays(todayIso, 7));
  const [provisionalHoldEnabled, setProvisionalHoldEnabled] = useState(false);

  const [catalogSearch, setCatalogSearch] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [serviceFeeText, setServiceFeeText] = useState('0,00');
  const [discountText, setDiscountText] = useState('0,00');
  const [discountReason, setDiscountReason] = useState('');
  const [paymentTerms, setPaymentTerms] = useState('30% de sinal na reserva e saldo na retirada');
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (!open) return;
    if (editingQuote) {
      setKind(editingQuote.kind);
      setCustomerId(editingQuote.customerId);
      setCustomerName(editingQuote.customerName);
      setCustomerPhone(editingQuote.customerPhone ?? '');
      setCustomerEmail(editingQuote.customerEmail ?? '');
      setEventDate(editingQuote.eventDate ?? '');
      setPickupDate(editingQuote.pickupDate);
      setPickupTime(editingQuote.pickupTime);
      setReturnDate(editingQuote.returnDate);
      setReturnTime(editingQuote.returnTime);
      setDeliveryMode(editingQuote.deliveryMode);
      setDeliveryAddress(editingQuote.deliveryAddress ?? '');
      setEventTheme(editingQuote.eventTheme ?? '');
      setValidUntil(editingQuote.validUntil);
      setProvisionalHoldEnabled(editingQuote.provisionalHoldEnabled);
      setServiceFeeText((editingQuote.serviceFeeCents / 100).toFixed(2).replace('.', ','));
      setDiscountText((editingQuote.discountCents / 100).toFixed(2).replace('.', ','));
      setDiscountReason(editingQuote.discountReason ?? '');
      setPaymentTerms(editingQuote.paymentTerms ?? '');
      setNotes(editingQuote.notes ?? '');
      setLines(
        (editingQuote.items ?? []).map((it, idx) => ({
          key: `${it.id}-${idx}`,
          itemType: it.itemType,
          rentalModelId: it.rentalModelId,
          kitId: it.kitId,
          productId: it.productId,
          serviceId: it.serviceId,
          code: it.code,
          name: it.name,
          photoDataUrl: it.photoDataUrl,
          quantity: Math.max(1, it.quantity || 1),
          dailyPriceCents: Math.round((it.unitPriceCents || 0) / Math.max(1, it.days || 1)),
          weekendPriceCents: null,
          weekPriceCents: null,
          unitPriceCents: it.unitPriceCents || 0,
          discountCents: it.discountCents || 0,
          depositPerUnitCents: Math.round((it.depositCents || 0) / Math.max(1, it.quantity || 1)),
        })),
      );
    } else {
      setKind('RENTAL');
      setCustomerId(null);
      setCustomerName('');
      setCustomerPhone('');
      setCustomerEmail('');
      setCustomerSearch('');
      setEventDate('');
      setPickupDate(shiftIsoDateDays(todayIso, 2));
      setPickupTime('09:00');
      setReturnDate(shiftIsoDateDays(todayIso, 4));
      setReturnTime('18:00');
      setDeliveryMode('PICKUP_STORE');
      setDeliveryAddress('');
      setEventTheme('');
      setValidUntil(shiftIsoDateDays(todayIso, 7));
      setProvisionalHoldEnabled(false);
      setLines([]);
      setServiceFeeText('0,00');
      setDiscountText('0,00');
      setDiscountReason('');
      setPaymentTerms('30% de sinal na reserva e saldo na retirada');
      setNotes('');
    }
  }, [open, editingQuote, todayIso]);

  const customersQuery = useQuery({
    queryKey: ['quote-customer-search', customerSearch],
    enabled: open && customerSearch.trim().length >= 2,
    queryFn: () =>
      apiFetch<{customers: CustomerQuickRef[]}>(
        `/api/v1/customers/quick-search?q=${encodeURIComponent(customerSearch.trim())}&limit=8`,
      ),
  });

  const catalogQuery = useQuery({
    queryKey: ['quote-catalog-search', catalogSearch],
    enabled: open,
    queryFn: () =>
      apiFetch<{items: CatalogSearchResultItem[]}>(
        `/api/v1/quotes/catalog-search?q=${encodeURIComponent(catalogSearch.trim())}&limit=10`,
      ),
  });

  const availabilityQuery = useQuery({
    queryKey: [
      'quote-live-availability',
      pickupDate,
      pickupTime,
      returnDate,
      returnTime,
      editingQuote?.id ?? 'new',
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
          excludeQuoteId: editingQuote?.id ?? null,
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
    const subtotalCents = lines.reduce(
      (acc, l) => acc + Math.max(0, l.unitPriceCents * l.quantity - l.discountCents),
      0,
    );
    const depositCents = lines.reduce((acc, l) => acc + l.depositPerUnitCents * l.quantity, 0);
    const serviceFeeCents = (() => {
      try {
        return Math.max(0, parseBRLToCents(serviceFeeText || '0'));
      } catch {
        return 0;
      }
    })();
    const discountCents = (() => {
      try {
        return canDiscount ? Math.max(0, parseBRLToCents(discountText || '0')) : 0;
      } catch {
        return 0;
      }
    })();
    const totalCents = Math.max(0, subtotalCents - Math.min(subtotalCents, discountCents) + serviceFeeCents);
    return {
      subtotalCents,
      depositCents,
      serviceFeeCents,
      discountCents,
      totalCents,
      suggestedSignalCents: Math.round(totalCents * 0.3),
    };
  }, [lines, serviceFeeText, discountText, canDiscount]);

  const handleSelectCustomer = (c: CustomerQuickRef) => {
    const phones = c.phones ?? [];
    const emails = c.emails ?? [];
    const addresses = c.addresses ?? [];
    const primaryPhone = phones.find((p) => p.isPrimary) ?? phones[0];
    const primaryEmail = emails.find((e) => e.isPrimary) ?? emails[0];
    const primaryAddr = addresses.find((a) => a.isPrimary) ?? addresses[0];
    setCustomerId(c.id);
    setCustomerName(c.name);
    setCustomerPhone(primaryPhone?.phone ?? '');
    setCustomerEmail(primaryEmail?.email ?? '');
    if (primaryAddr && !deliveryAddress) {
      setDeliveryAddress(
        `${primaryAddr.street}, ${primaryAddr.number} - ${primaryAddr.neighborhood}, ${primaryAddr.city}/${primaryAddr.state}`,
      );
    }
    setCustomerSearch('');
  };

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
        return prev.map((row, i) => (i === idx ? {...row, quantity: row.quantity + 1} : row));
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
          dailyPriceCents: item.priceCents,
          weekendPriceCents: item.weekendPriceCents,
          weekPriceCents: item.weekPriceCents,
          unitPriceCents,
          discountCents: 0,
          depositPerUnitCents: item.depositCents,
        },
      ];
    });
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        kind,
        customerId,
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim() || null,
        customerEmail: customerEmail.trim() || null,
        eventDate: eventDate || null,
        pickupDate,
        pickupTime,
        returnDate,
        returnTime,
        deliveryMode,
        deliveryAddress: deliveryAddress.trim() || null,
        eventTheme: eventTheme.trim() || null,
        provisionalHoldEnabled,
        validUntil,
        discountCents: totals.discountCents,
        discountReason: discountReason.trim() || null,
        serviceFeeCents: totals.serviceFeeCents,
        suggestedSignalCents: totals.suggestedSignalCents,
        paymentTerms: paymentTerms.trim() || null,
        notes: notes.trim() || null,
        items: lines.map((l) => ({
          itemType: l.itemType,
          rentalModelId: l.rentalModelId ?? null,
          kitId: l.kitId ?? null,
          productId: l.productId ?? null,
          serviceId: l.serviceId ?? null,
          quantity: l.quantity,
          unitPriceCents: l.unitPriceCents,
          discountCents: canDiscount ? l.discountCents : 0,
        })),
      };

      if (editingQuote) {
        return apiFetch<{quote: RentalQuoteRecord}>(`/api/v1/quotes/${editingQuote.id}`, {
          method: 'PUT',
          body: payload,
        });
      }
      return apiFetch<{quote: RentalQuoteRecord}>('/api/v1/quotes', {
        method: 'POST',
        body: payload,
      });
    },
    onSuccess: (res) => {
      showToast({
        title: editingQuote ? 'Orçamento atualizado' : 'Orçamento salvo',
        description: `${res.quote.code} · ${formatBRL(res.quote.totalCents)}`,
        tone: 'success',
      });
      void queryClient.invalidateQueries({queryKey: ['quotes-list']});
      void queryClient.invalidateQueries({queryKey: ['commercial-central']});
      void queryClient.invalidateQueries({queryKey: ['rental-agenda']});
      onSaved?.(res.quote);
      onClose();
    },
    onError: (err: Error) => {
      showToast({title: 'Erro ao salvar orçamento', description: err.message, tone: 'error'});
    },
  });

  if (!open) return null;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (customerName.trim().length < 2) {
      showToast({title: 'Informe o nome do cliente', tone: 'warning'});
      return;
    }
    if (returnDate < pickupDate) {
      showToast({title: 'Data de devolução não pode ser anterior à retirada', tone: 'warning'});
      return;
    }
    if (lines.length === 0) {
      showToast({title: 'Inclua ao menos um item no orçamento', tone: 'warning'});
      return;
    }
    saveMutation.mutate();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="quote-form-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
    >
      <div className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            <h2 id="quote-form-title" className="text-lg font-bold text-slate-900 dark:text-white">
              {editingQuote ? `Editar Orçamento ${editingQuote.code}` : 'Novo Orçamento de Locação e Venda'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Por padrão, orçamentos não bloqueiam o acervo até confirmação e sinal (ou reserva provisória opcional).
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar orçamento"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Cliente e Tipo */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="lg:col-span-5 space-y-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Buscar cliente cadastrado (opcional)
              </label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  value={customerSearch}
                  onChange={(e) => setCustomerSearch(e.target.value)}
                  placeholder="Nome, CPF/CNPJ ou WhatsApp..."
                  className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-white pl-9 pr-3 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              {customerSearch.trim().length >= 2 && (customersQuery.data?.customers?.length ?? 0) > 0 && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 divide-y divide-slate-200 dark:border-slate-700 dark:bg-slate-950 dark:divide-slate-800">
                  {(customersQuery.data?.customers ?? []).map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => handleSelectCustomer(c)}
                      className="flex w-full items-center justify-between px-3 py-2 text-left text-xs hover:bg-violet-50 dark:hover:bg-violet-950/40 cursor-pointer"
                    >
                      <span className="font-semibold text-slate-900 dark:text-white">{c.name}</span>
                      <span className="text-slate-500">{c.phones?.[0]?.phone ?? c.document ?? 'Selecionar'}</span>
                    </button>
                  ))}
                </div>
              )}
              <div className="grid grid-cols-2 gap-2 pt-1">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Nome do cliente *
                  </label>
                  <input
                    type="text"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Nome completo"
                    className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    WhatsApp / Telefone
                  </label>
                  <input
                    type="text"
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="(11) 99999-9999"
                    className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
              </div>
            </div>

            <div className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Tipo de proposta
                </label>
                <select
                  value={kind}
                  onChange={(e) => setKind(e.target.value as QuoteKind)}
                  className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="RENTAL">Locação</option>
                  <option value="MIXED">Locação + Venda</option>
                  <option value="SALE">Venda</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Data do evento
                </label>
                <input
                  type="date"
                  value={eventDate}
                  onChange={(e) => setEventDate(e.target.value)}
                  className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Validade da proposta
                </label>
                <input
                  type="date"
                  value={validUntil}
                  onChange={(e) => setValidUntil(e.target.value)}
                  className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Retirada / Entrega *
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="date"
                    value={pickupDate}
                    onChange={(e) => setPickupDate(e.target.value)}
                    className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-950"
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
                  Devolução prevista * ({periodDays}d)
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="date"
                    value={returnDate}
                    onChange={(e) => setReturnDate(e.target.value)}
                    className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-950"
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
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Tema / Decoração
              </label>
              <input
                type="text"
                value={eventTheme}
                onChange={(e) => setEventTheme(e.target.value)}
                placeholder="Ex.: Jardim Encantado, Safari, Pegue e Monte Rose..."
                className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Endereço de entrega/montagem (se aplicável)
              </label>
              <input
                type="text"
                value={deliveryAddress}
                onChange={(e) => setDeliveryAddress(e.target.value)}
                placeholder="Rua, número, bairro, salão de festas..."
                className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
          </div>

          {/* Busca rápida no catálogo com fotos */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3 dark:border-slate-800 dark:bg-slate-950/50">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Adicionar Peças, Kits, Produtos e Serviços
              </h3>
              <div className="relative w-full sm:w-80">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  value={catalogSearch}
                  onChange={(e) => setCatalogSearch(e.target.value)}
                  placeholder="Buscar painel, cilindro, kit, balão, frete..."
                  className="w-full min-h-[38px] rounded-xl border border-slate-200 bg-white pl-9 pr-3 text-xs dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 max-h-48 overflow-y-auto pr-1">
              {(catalogQuery.data?.items ?? []).map((item) => (
                <button
                  key={`${item.itemType}-${item.id}`}
                  type="button"
                  onClick={() => handleAddCatalogItem(item)}
                  className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-white p-2 text-left hover:border-violet-400 dark:border-slate-800 dark:bg-slate-900 cursor-pointer"
                >
                  {item.photoDataUrl ? (
                    <img
                      src={item.photoDataUrl}
                      alt={item.name}
                      className="h-10 w-10 shrink-0 rounded-lg object-cover"
                    />
                  ) : (
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300">
                      <Package className="h-4 w-4" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                      {item.name}
                    </p>
                    <p className="truncate text-[11px] text-slate-500">
                      {item.code} · {formatBRL(item.priceCents)}
                    </p>
                  </div>
                  <Plus className="h-4 w-4 shrink-0 text-violet-600" />
                </button>
              ))}
            </div>
          </div>

          {/* Itens selecionados + checagem de disponibilidade */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Itens do Orçamento ({lines.length})
              </h3>
              {lines.length > 0 && availabilityQuery.data && (
                <StatusBadge
                  tone={availabilityQuery.data.allAvailable ? 'success' : 'warning'}
                  label={
                    availabilityQuery.data.allAvailable
                      ? 'Acervo 100% disponível no período'
                      : 'Há conflito de disponibilidade em 1+ item(ns)'
                  }
                />
              )}
            </div>

            {lines.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-300 p-4 text-center text-xs text-slate-500 dark:border-slate-700">
                Clique nos itens acima para montar o orçamento.
              </p>
            ) : (
              <div className="divide-y divide-slate-200 rounded-2xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                {lines.map((line, idx) => {
                  const availRow = availabilityQuery.data?.items?.[idx];
                  const firstConflict = availRow?.conflicts?.[0];
                  const lineTotal = Math.max(0, line.unitPriceCents * line.quantity - line.discountCents);
                  return (
                    <div key={line.key} className="flex flex-wrap items-center justify-between gap-3 p-3 text-xs">
                      <div className="flex min-w-[220px] flex-1 items-center gap-3">
                        {line.photoDataUrl ? (
                          <img
                            src={line.photoDataUrl}
                            alt={line.name}
                            className="h-11 w-11 shrink-0 rounded-lg object-cover"
                          />
                        ) : (
                          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500 dark:bg-slate-800">
                            <Package className="h-4 w-4" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 dark:text-white">{line.name}</p>
                          <p className="text-[11px] text-slate-500">
                            {line.code} · {line.itemType}
                            {availRow && (
                              <span className={availRow.isAvailable ? ' text-emerald-600' : ' text-rose-600 font-semibold'}>
                                {' '}
                                · {availRow.isAvailable ? `Disponível (${availRow.availableQty})` : `Conflito (disp. ${availRow.availableQty})`}
                              </span>
                            )}
                          </p>
                          {availRow && !availRow.isAvailable && firstConflict && (
                            <p className="mt-0.5 flex items-center gap-1 text-[11px] text-rose-600">
                              <AlertTriangle className="h-3 w-3 shrink-0" />
                              {firstConflict.description}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <label className="text-[11px] text-slate-500">Qtd:</label>
                        <input
                          type="number"
                          min={1}
                          max={200}
                          value={line.quantity}
                          onChange={(e) => {
                            const val = Math.max(1, Number(e.target.value) || 1);
                            setLines((prev) => prev.map((r) => (r.key === line.key ? {...r, quantity: val} : r)));
                          }}
                          className="w-16 min-h-[36px] rounded-lg border border-slate-200 px-2 text-center font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                        />
                        <label className="text-[11px] text-slate-500">Unit.:</label>
                        <input
                          type="text"
                          value={(line.unitPriceCents / 100).toFixed(2).replace('.', ',')}
                          onChange={(e) => {
                            try {
                              const cents = Math.max(0, parseBRLToCents(e.target.value || '0'));
                              setLines((prev) =>
                                prev.map((r) => (r.key === line.key ? {...r, unitPriceCents: cents} : r)),
                              );
                            } catch {
                              // aguarda digitação completa
                            }
                          }}
                          className="w-24 min-h-[36px] rounded-lg border border-slate-200 px-2 text-right font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                        />
                        <span className="w-24 text-right font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                          {formatBRL(lineTotal)}
                        </span>
                        <button
                          type="button"
                          onClick={() => setLines((prev) => prev.filter((r) => r.key !== line.key))}
                          aria-label={`Remover ${line.name}`}
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950 cursor-pointer"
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

          {/* Condições comerciais e Hold provisório */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
            <div className="lg:col-span-7 space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Taxa de entrega / montagem (R$)
                  </label>
                  <input
                    type="text"
                    value={serviceFeeText}
                    onChange={(e) => setServiceFeeText(e.target.value)}
                    className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Desconto geral (R$) {!canDiscount && '(sem permissão)'}
                  </label>
                  <input
                    type="text"
                    disabled={!canDiscount}
                    value={discountText}
                    onChange={(e) => setDiscountText(e.target.value)}
                    className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 font-mono text-sm disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Condições de pagamento / observações
                </label>
                <input
                  type="text"
                  value={paymentTerms}
                  onChange={(e) => setPaymentTerms(e.target.value)}
                  className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </div>

              <label className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={provisionalHoldEnabled}
                  onChange={(e) => setProvisionalHoldEnabled(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded accent-violet-600"
                />
                <span>
                  <strong>Ativar reserva provisória temporária (hold)</strong> — quando marcado, trava a capacidade das peças durante o prazo configurado da loja enquanto o cliente decide.
                </span>
              </label>
            </div>

            <div className="lg:col-span-5 flex flex-col justify-between rounded-xl bg-slate-50 p-4 text-sm dark:bg-slate-950">
              <div className="space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-500">Subtotal itens:</span>
                  <span className="font-mono tabular-nums">{formatBRL(totals.subtotalCents)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Serviços (frete/montagem):</span>
                  <span className="font-mono tabular-nums">{formatBRL(totals.serviceFeeCents)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Desconto:</span>
                  <span className="font-mono tabular-nums text-rose-600">- {formatBRL(totals.discountCents)}</span>
                </div>
                <div className="flex justify-between border-t border-slate-200 pt-2 text-base font-bold dark:border-slate-800">
                  <span>Total da Proposta:</span>
                  <span className="font-mono tabular-nums text-violet-700 dark:text-violet-300">
                    {formatBRL(totals.totalCents)}
                  </span>
                </div>
                <div className="flex justify-between pt-1 text-slate-600 dark:text-slate-400">
                  <span>Caução estimada:</span>
                  <span className="font-mono tabular-nums">{formatBRL(totals.depositCents)}</span>
                </div>
                <div className="flex justify-between text-slate-600 dark:text-slate-400">
                  <span>Sinal sugerido (30%):</span>
                  <span className="font-mono tabular-nums">{formatBRL(totals.suggestedSignalCents)}</span>
                </div>
              </div>

              <div className="mt-4 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[42px] rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saveMutation.isPending}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-violet-600 px-5 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-50 cursor-pointer"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  {saveMutation.isPending ? 'Salvando...' : 'Salvar Orçamento'}
                </button>
              </div>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
