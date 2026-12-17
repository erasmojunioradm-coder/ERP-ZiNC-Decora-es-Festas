import {useQuery, useQueryClient} from '@tanstack/react-query';
import {
  calculatePosCartTotals,
  calculateRentalPeriodDays,
  calculateRentalPeriodUnitPriceCents,
  CUSTOMER_STATUS_META,
  formatBRL,
  formatDateTimeBR,
  parseBRLToCents,
  POS_CART_ITEM_TYPE_META,
  POS_SALE_KIND_LABELS,
  POS_SALE_STATUS_META,
  shiftIsoDateDays,
  todayIsoDateSP,
  type PosPaymentMethodCode,
} from '@zinc/shared';
import {
  Barcode,
  CalendarRange,
  CheckCircle2,
  ClipboardList,
  DollarSign,
  FileDown,
  FileText,
  HelpCircle,
  History,
  Minus,
  Package,
  PauseCircle,
  Percent,
  PlayCircle,
  Plus,
  PlusCircle,
  QrCode,
  Receipt,
  Search,
  ShoppingCart,
  Sparkles,
  Star,
  Trash2,
  Unlock,
  UserCheck,
  UserPlus,
  Users,
  Wallet,
  WifiOff,
  Wrench,
  X,
} from 'lucide-react';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  CustomerQuickSearch,
  type QuickCustomerResult,
} from '../../components/people/CustomerQuickSearch.js';
import {PosCashControlModal} from '../../components/pos/PosCashControlModal.js';
import {PosCheckoutModal} from '../../components/pos/PosCheckoutModal.js';
import {
  PosManagerOverrideModal,
  PosOperatorSwitchModal,
} from '../../components/pos/PosManagerOverrideModal.js';
import {PosQuoteResumeModal} from '../../components/pos/PosQuoteResumeModal.js';
import {PosReceiptAndSaleDetailModal} from '../../components/pos/PosReceiptAndSaleDetailModal.js';
import {PosRentalReturnModal} from '../../components/pos/PosRentalReturnModal.js';
import {
  playPosBeep,
  type PosBootstrapPayload,
  type PosCartItem,
  type PosCatalogKit,
  type PosCatalogProduct,
  type PosCatalogRentalModel,
  type PosCatalogService,
  type PosSaleRecord,
  type PosSessionRecord,
  type SupervisorAuthPayload,
} from '../../components/pos/pos-types.js';
import {StatusBadge, useToast} from '../../components/ui/index.js';
import {useAuth, type AuthUser} from '../../context/AuthContext.js';
import {apiFetch, ApiClientError, fetchAuthenticatedBlob} from '../../lib/api.js';

const DRAFT_STORAGE_KEY = 'zinc_pdv_draft_cart_v1';
const FAVORITES_STORAGE_KEY = 'zinc_pdv_favorites_v1';

interface SavedDraftPayload {
  items: PosCartItem[];
  customer: QuickCustomerResult | null;
  isRentalMode: boolean;
  pickupDate: string;
  returnDate: string;
  globalDiscountCents: number;
  linkedQuoteId: string | null;
}

export function CaixaPdvPage() {
  const {user, hasPermission, applySession} = useAuth();
  const {showToast} = useToast();
  const queryClient = useQueryClient();

  const canDiscountDirectly = Boolean(
    user?.isOwner || hasPermission('pos:discount') || hasPermission('approvals:manage'),
  );
  const canCancelDirectly = Boolean(
    user?.isOwner || hasPermission('pos:cancel') || hasPermission('approvals:manage'),
  );

  const [mainTab, setMainTab] = useState<'POS' | 'SALES' | 'SESSIONS'>('POS');
  const [isBrowserOffline, setIsBrowserOffline] = useState(
    typeof navigator !== 'undefined' ? !navigator.onLine : false,
  );

  // Estado do carrinho salvo localmente contra quedas de rede
  const [cartItems, setCartItems] = useState<PosCartItem[]>(() => {
    try {
      const raw = localStorage.getItem(DRAFT_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<SavedDraftPayload>;
        return Array.isArray(parsed.items) ? parsed.items : [];
      }
    } catch {
      // ignorar JSON invalido
    }
    return [];
  });
  const [selectedCustomer, setSelectedCustomer] = useState<QuickCustomerResult | null>(() => {
    try {
      const raw = localStorage.getItem(DRAFT_STORAGE_KEY);
      if (raw) return (JSON.parse(raw) as Partial<SavedDraftPayload>).customer ?? null;
    } catch {
      // ignore
    }
    return null;
  });
  const [isRentalMode, setIsRentalMode] = useState<boolean>(() => {
    try {
      const raw = localStorage.getItem(DRAFT_STORAGE_KEY);
      if (raw) return Boolean((JSON.parse(raw) as Partial<SavedDraftPayload>).isRentalMode);
    } catch {
      // ignore
    }
    return false;
  });
  const todayIso = todayIsoDateSP();
  const [pickupDate, setPickupDate] = useState<string>(todayIso);
  const [returnDate, setReturnDate] = useState<string>(shiftIsoDateDays(todayIso, 1));
  const [globalDiscountCents, setGlobalDiscountCents] = useState<number>(0);
  const [linkedQuoteId, setLinkedQuoteId] = useState<string | null>(null);
  const [supervisorAuth, setSupervisorAuth] = useState<SupervisorAuthPayload | null>(null);

  // Favoritos locais do operador
  const [favorites, setFavorites] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(FAVORITES_STORAGE_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
    } catch {
      return [];
    }
  });

  // Grade & Scanner
  const scanInputRef = useRef<HTMLInputElement | null>(null);
  const pendingClientRequestIdRef = useRef<string | null>(null);
  const [scanText, setScanText] = useState('');
  const [catalogFilter, setCatalogFilter] = useState<string>('ALL');
  const [qrReturnHint, setQrReturnHint] = useState<{
    qrPayload: string;
    assetCode: string;
    modelName: string;
    rentalOrderCode: string;
    customerName: string;
  } | null>(null);

  // Modais
  const [cashModalMode, setCashModalMode] = useState<'OPEN' | 'MOVEMENT' | 'CLOSE' | null>(null);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [submittingSale, setSubmittingSale] = useState(false);
  const [resumeOpen, setResumeOpen] = useState(false);
  const [customerModalOpen, setCustomerModalOpen] = useState(false);
  const [quickCreateCustOpen, setQuickCreateCustOpen] = useState(false);
  const [quickCustName, setQuickCustName] = useState('');
  const [quickCustPhone, setQuickCustPhone] = useState('');
  const [quickCustDoc, setQuickCustDoc] = useState('');
  const [qrReturnModal, setQrReturnModal] = useState<{open: boolean; initialCode?: string}>({
    open: false,
  });
  const [switchOperatorOpen, setSwitchOperatorOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [customOrderModalOpen, setCustomOrderModalOpen] = useState(false);
  const [selectedCustomOrderIdPos, setSelectedCustomOrderIdPos] = useState('');
  const [customOrderPayAmountStr, setCustomOrderPayAmountStr] = useState('');
  const [customOrderPayMethod, setCustomOrderPayMethod] = useState<
    'DINHEIRO' | 'PIX' | 'CARTAO_DEBITO' | 'CARTAO_CREDITO' | 'TRANSFERENCIA'
  >('PIX');
  const [customOrderPayNotes, setCustomOrderPayNotes] = useState('');
  const [settlingCustomOrder, setSettlingCustomOrder] = useState(false);
  const [receiptSale, setReceiptSale] = useState<PosSaleRecord | null>(null);
  const [variantPickerProduct, setVariantPickerProduct] = useState<PosCatalogProduct | null>(null);

  // Modais de desconto, item avulso e autorizacao gerencial
  const [discountModalOpen, setDiscountModalOpen] = useState(false);
  const [discountTargetLocalId, setDiscountTargetLocalId] = useState<string | null>(null);
  const [discountStr, setDiscountStr] = useState('0,00');
  const [customItemModalOpen, setCustomItemModalOpen] = useState(false);
  const [customItemName, setCustomItemName] = useState('');
  const [customItemPriceStr, setCustomItemPriceStr] = useState('');
  const [suspendModalOpen, setSuspendModalOpen] = useState(false);
  const [suspendLabel, setSuspendLabel] = useState('');
  const [pendingOverride, setPendingOverride] = useState<{
    action: 'DISCOUNT' | 'CUSTOM_VALUE';
    title: string;
    description: string;
    onSuccess: (auth: SupervisorAuthPayload) => void;
  } | null>(null);

  // Filtros do historico de vendas
  const [salesSearch, setSalesSearch] = useState('');
  const [salesStatusFilter, setSalesStatusFilter] = useState('ALL');

  // Sempre que o carrinho ou seus parâmetros mudarem, renova a chave para a próxima tentativa
  useEffect(() => {
    pendingClientRequestIdRef.current = null;
  }, [cartItems, selectedCustomer?.id, isRentalMode, pickupDate, returnDate, globalDiscountCents, linkedQuoteId]);

  // Persistir rascunho localmente sempre que carrinho mudar
  useEffect(() => {
    try {
      const payload: SavedDraftPayload = {
        items: cartItems,
        customer: selectedCustomer,
        isRentalMode,
        pickupDate,
        returnDate,
        globalDiscountCents,
        linkedQuoteId,
      };
      localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // ignorar quota error
    }
  }, [
    cartItems,
    selectedCustomer,
    isRentalMode,
    pickupDate,
    returnDate,
    globalDiscountCents,
    linkedQuoteId,
  ]);

  useEffect(() => {
    const onOnline = () => setIsBrowserOffline(false);
    const onOffline = () => setIsBrowserOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const bootstrapQuery = useQuery({
    queryKey: ['pos-bootstrap'],
    queryFn: () => apiFetch<PosBootstrapPayload>('/api/v1/pos/bootstrap'),
    retry: 1,
  });

  const salesQuery = useQuery({
    queryKey: ['pos-sales', salesSearch, salesStatusFilter],
    enabled: mainTab === 'SALES',
    queryFn: () =>
      apiFetch<{sales: PosSaleRecord[]}>(
        `/api/v1/pos/sales?status=${encodeURIComponent(salesStatusFilter)}&q=${encodeURIComponent(salesSearch)}`,
      ),
  });

  const sessionsQuery = useQuery({
    queryKey: ['pos-sessions'],
    enabled: mainTab === 'SESSIONS',
    queryFn: () => apiFetch<{sessions: PosSessionRecord[]}>('/api/v1/pos/sessions'),
  });

  const bootstrap = bootstrapQuery.data;
  const openSession = bootstrap?.openSession ?? null;

  const totals = useMemo(
    () =>
      calculatePosCartTotals({
        items: cartItems.map((i) => ({
          itemType: i.itemType,
          quantity: i.quantity,
          unitPriceCents: i.unitPriceCents,
          discountCents: i.discountCents,
          depositUnitCents: i.depositUnitCents,
        })),
        globalDiscountCents,
      }),
    [cartItems, globalDiscountCents],
  );

  const hasRentalItemsInCart = isRentalMode || totals.hasRentalItems;
  const rentalDays = Math.max(1, calculateRentalPeriodDays(pickupDate, returnDate));

  const toggleFavorite = (key: string) => {
    setFavorites((prev) => {
      const next = prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key];
      try {
        localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const resetCart = useCallback(() => {
    pendingClientRequestIdRef.current = null;
    setCartItems([]);
    setSelectedCustomer(null);
    setGlobalDiscountCents(0);
    setLinkedQuoteId(null);
    setSupervisorAuth(null);
    setIsRentalMode(false);
    setQrReturnHint(null);
    setTimeout(() => scanInputRef.current?.focus(), 40);
  }, []);

  const addProductToCart = useCallback(
    (prod: PosCatalogProduct, qty = 1, variant?: PosCatalogProduct['variants'][number]) => {
      if (!variant && prod.variants.length > 0) {
        setVariantPickerProduct(prod);
        return;
      }
      const unitPrice = variant?.salePriceOverrideCents ?? prod.salePriceCents;
      const code = variant?.sku ?? prod.sku;
      const variantLabel = variant
        ? [variant.color, variant.size].filter(Boolean).join(' / ') || variant.sku
        : null;

      setCartItems((prev) => {
        const idx = prev.findIndex(
          (i) =>
            i.itemType === 'PRODUCT' &&
            i.productId === prod.id &&
            (i.productVariantId ?? null) === (variant?.id ?? null),
        );
        if (idx >= 0) {
          return prev.map((row, k) =>
            k === idx ? {...row, quantity: row.quantity + qty} : row,
          );
        }
        return [
          ...prev,
          {
            localId: `prd-${prod.id}-${variant?.id ?? 'base'}-${Date.now()}`,
            itemType: 'PRODUCT',
            productId: prod.id,
            productVariantId: variant?.id ?? null,
            code,
            name: prod.name,
            variantLabel,
            quantity: qty,
            unitPriceCents: unitPrice,
            discountCents: 0,
            photoDataUrl: prod.photoDataUrl,
            isRental: false,
          },
        ];
      });
      playPosBeep('ok');
    },
    [],
  );

  const addRentalModelToCart = useCallback(
    (rm: PosCatalogRentalModel, qty = 1) => {
      const price = calculateRentalPeriodUnitPriceCents({
        dailyPriceCents: rm.dailyPriceCents,
        weekendPriceCents: rm.weekendPriceCents,
        weekPriceCents: rm.weeklyPriceCents,
        pickupDate,
        returnDate,
      }).unitPriceCents;
      setIsRentalMode(true);
      setCartItems((prev) => {
        const idx = prev.findIndex(
          (i) => i.itemType === 'RENTAL_MODEL' && i.rentalModelId === rm.id,
        );
        if (idx >= 0) {
          return prev.map((row, k) =>
            k === idx ? {...row, quantity: row.quantity + qty, unitPriceCents: price} : row,
          );
        }
        return [
          ...prev,
          {
            localId: `rm-${rm.id}-${Date.now()}`,
            itemType: 'RENTAL_MODEL',
            rentalModelId: rm.id,
            code: rm.code,
            name: rm.name,
            variantLabel: `${rentalDays} dia(s)`,
            quantity: qty,
            unitPriceCents: price,
            discountCents: 0,
            depositUnitCents: rm.depositCents,
            photoDataUrl: rm.photoDataUrl,
            isRental: true,
          },
        ];
      });
      playPosBeep('ok');
    },
    [rentalDays, pickupDate],
  );

  const addKitToCart = useCallback(
    (kit: PosCatalogKit, qty = 1) => {
      const useRental = isRentalMode || kit.kitType !== 'SALE';
      const price = useRental
        ? kit.rentalPriceCents > 0
          ? kit.rentalPriceCents
          : kit.salePriceCents
        : kit.salePriceCents > 0
          ? kit.salePriceCents
          : kit.rentalPriceCents;
      setCartItems((prev) => [
        ...prev,
        {
          localId: `kit-${kit.id}-${Date.now()}`,
          itemType: 'KIT',
          kitId: kit.id,
          code: kit.code,
          name: kit.name,
          variantLabel: useRental ? 'Kit Locação' : 'Kit Venda',
          quantity: qty,
          unitPriceCents: price,
          discountCents: 0,
          depositUnitCents: useRental ? kit.depositCents : 0,
          photoDataUrl: kit.photoDataUrl,
          isRental: useRental,
        },
      ]);
      playPosBeep('ok');
    },
    [isRentalMode],
  );

  const addServiceToCart = useCallback((srv: PosCatalogService, qty = 1) => {
    setCartItems((prev) => [
      ...prev,
      {
        localId: `srv-${srv.id}-${Date.now()}`,
        itemType: 'SERVICE',
        serviceId: srv.id,
        code: srv.code,
        name: srv.name,
        quantity: qty,
        unitPriceCents: srv.priceCents,
        discountCents: 0,
        isRental: false,
      },
    ]);
    playPosBeep('ok');
  }, []);

  // Recalcular diarias dos modelos de locacao se as datas mudarem
  useEffect(() => {
    if (!bootstrap?.catalog.rentalModels) return;
    const modelMap = new Map(bootstrap.catalog.rentalModels.map((m) => [m.id, m]));
    setCartItems((prev) =>
      prev.map((item) => {
        if (item.itemType !== 'RENTAL_MODEL' || !item.rentalModelId) return item;
        const rm = modelMap.get(item.rentalModelId);
        if (!rm) return item;
        const nextPrice = calculateRentalPeriodUnitPriceCents({
          dailyPriceCents: rm.dailyPriceCents,
          weekendPriceCents: rm.weekendPriceCents,
          weekPriceCents: rm.weeklyPriceCents,
          pickupDate,
          returnDate,
        }).unitPriceCents;
        return {
          ...item,
          unitPriceCents: nextPrice,
          variantLabel: `${rentalDays} dia(s)`,
        };
      }),
    );
  }, [rentalDays, pickupDate, returnDate, bootstrap?.catalog.rentalModels]);

  // Leitura de codigo de barras, 3*codigo e ZINC-PAT:
  const handleScanEnter = async () => {
    const raw = scanText.trim();
    if (!raw) return;
    try {
      const res = await apiFetch<{
        parsedScan: {quantity: number; isQrPatrimony: boolean; qrPayload: string | null};
        exactMatch: {
          itemType: 'PRODUCT' | 'RENTAL_MODEL';
          productId?: string;
          productVariantId?: string | null;
          rentalModelId?: string;
          code: string;
          name: string;
          variantLabel?: string | null;
          unitPriceCents: number;
          depositCents?: number;
          photoDataUrl?: string | null;
          hasVariants?: boolean;
        } | null;
        rentalUnitMatch: {
          assetCode: string;
          qrCodePayload: string;
          modelName: string;
          activeAllocation: {
            rentalOrderCode: string;
            customerName: string;
          } | null;
        } | null;
      }>(`/api/v1/pos/search?q=${encodeURIComponent(raw)}`);

      if (res.rentalUnitMatch?.activeAllocation && res.parsedScan.isQrPatrimony) {
        setQrReturnHint({
          qrPayload: res.rentalUnitMatch.qrCodePayload,
          assetCode: res.rentalUnitMatch.assetCode,
          modelName: res.rentalUnitMatch.modelName,
          rentalOrderCode: res.rentalUnitMatch.activeAllocation.rentalOrderCode,
          customerName: res.rentalUnitMatch.activeAllocation.customerName,
        });
        playPosBeep('warn');
        setScanText('');
        return;
      }

      if (res.exactMatch) {
        const qty = res.parsedScan.quantity || 1;
        if (res.exactMatch.itemType === 'PRODUCT') {
          const catalogProd = bootstrap?.catalog?.products?.find(
            (p) => p.id === res.exactMatch!.productId,
          );
          if (catalogProd && res.exactMatch.hasVariants && !res.exactMatch.productVariantId) {
            setVariantPickerProduct(catalogProd);
          } else {
            setCartItems((prev) => [
              ...prev,
              {
                localId: `scan-${Date.now()}`,
                itemType: 'PRODUCT',
                productId: res.exactMatch!.productId,
                productVariantId: res.exactMatch!.productVariantId ?? null,
                code: res.exactMatch!.code,
                name: res.exactMatch!.name,
                variantLabel: res.exactMatch!.variantLabel ?? null,
                quantity: qty,
                unitPriceCents: res.exactMatch!.unitPriceCents,
                discountCents: 0,
                photoDataUrl: res.exactMatch!.photoDataUrl ?? null,
                isRental: false,
              },
            ]);
          }
        } else {
          setIsRentalMode(true);
          setCartItems((prev) => [
            ...prev,
            {
              localId: `scan-rm-${Date.now()}`,
              itemType: 'RENTAL_MODEL',
              rentalModelId: res.exactMatch!.rentalModelId,
              code: res.exactMatch!.code,
              name: res.exactMatch!.name,
              variantLabel: `${rentalDays} dia(s)`,
              quantity: qty,
              unitPriceCents: res.exactMatch!.unitPriceCents,
              discountCents: 0,
              depositUnitCents: res.exactMatch!.depositCents ?? 0,
              photoDataUrl: res.exactMatch!.photoDataUrl ?? null,
              isRental: true,
            },
          ]);
        }
        playPosBeep('ok');
        setScanText('');
      } else {
        playPosBeep('warn');
      }
    } catch {
      playPosBeep('error');
    }
  };

  // Salvar carrinho como Orcamento (F11)
  const handleSaveAsQuote = useCallback(async () => {
    if (cartItems.length === 0) {
      showToast({tone: 'warning', title: 'Adicione itens ao carrinho antes de gerar orçamento.'});
      return;
    }
    const quoteCompatible = cartItems.filter((i) => i.itemType !== 'CUSTOM_VALUE');
    if (quoteCompatible.length === 0) {
      showToast({
        tone: 'warning',
        title: 'Itens de valor livre não entram em orçamento formal',
        description: 'Inclua produtos, peças de acervo, kits ou serviços.',
      });
      return;
    }
    try {
      const kind =
        totals.derivedKind === 'MIXED'
          ? 'MIXED'
          : totals.derivedKind === 'RENTAL'
            ? 'RENTAL'
            : 'SALE';
      const res = await apiFetch<{quote: {id: string; code: string; totalCents: number}}>(
        '/api/v1/quotes',
        {
          method: 'POST',
          body: {
            kind,
            customerId: selectedCustomer?.id ?? null,
            customerName: selectedCustomer?.name ?? 'Cliente Balcão',
            customerPhone: selectedCustomer?.phones[0]?.phone ?? null,
            customerEmail: selectedCustomer?.emails[0]?.email ?? null,
            pickupDate,
            pickupTime: '09:00',
            returnDate,
            returnTime: '18:00',
            deliveryMode: 'PICKUP_STORE',
            discountCents: globalDiscountCents,
            items: quoteCompatible.map((it) => ({
              itemType: it.itemType,
              productId: it.productId ?? null,
              productVariantId: it.productVariantId ?? null,
              rentalModelId: it.rentalModelId ?? null,
              kitId: it.kitId ?? null,
              serviceId: it.serviceId ?? null,
              quantity: it.quantity,
              unitPriceCents: it.unitPriceCents,
              discountCents: it.discountCents,
            })),
          },
        },
      );
      playPosBeep('ok');
      showToast({
        tone: 'success',
        title: `Orçamento ${res.quote.code} salvo (${formatBRL(res.quote.totalCents)})`,
        description: 'Disponível na Central Comercial e no atalho F6 do PDV.',
      });
      resetCart();
      void queryClient.invalidateQueries({queryKey: ['pos-bootstrap']});
    } catch (err) {
      playPosBeep('error');
      showToast({
        tone: 'error',
        title: 'Erro ao salvar orçamento',
        description: err instanceof ApiClientError ? err.message : 'Erro desconhecido.',
      });
    }
  }, [
    cartItems,
    totals.derivedKind,
    selectedCustomer,
    pickupDate,
    returnDate,
    globalDiscountCents,
    showToast,
    resetCart,
    queryClient,
  ]);

  const handleOpenDiscount = useCallback(
    (localId: string | null) => {
      if (cartItems.length === 0) return;
      const openDialog = () => {
        setDiscountTargetLocalId(localId);
        const cur = localId
          ? cartItems.find((i) => i.localId === localId)?.discountCents ?? 0
          : globalDiscountCents;
        setDiscountStr((cur / 100).toFixed(2).replace('.', ','));
        setDiscountModalOpen(true);
      };
      if (canDiscountDirectly || supervisorAuth) {
        openDialog();
      } else {
        setPendingOverride({
          action: 'DISCOUNT',
          title: 'Autorizar Desconto no Caixa',
          description: 'Seu perfil exige PIN ou senha de um Gerente/Dono para aplicar descontos.',
          onSuccess: (auth) => {
            setSupervisorAuth(auth);
            openDialog();
          },
        });
      }
    },
    [cartItems, globalDiscountCents, canDiscountDirectly, supervisorAuth],
  );

  const handleOpenCustomItem = useCallback(() => {
    const openDialog = () => {
      setCustomItemName('');
      setCustomItemPriceStr('');
      setCustomItemModalOpen(true);
    };
    if (canDiscountDirectly || supervisorAuth) {
      openDialog();
    } else {
      setPendingOverride({
        action: 'CUSTOM_VALUE',
        title: 'Autorizar Item de Valor Livre',
        description: 'Lançar item avulso com preço livre requer autorização gerencial.',
        onSuccess: (auth) => {
          setSupervisorAuth(auth);
          openDialog();
        },
      });
    }
  }, [canDiscountDirectly, supervisorAuth]);

  const handleOpenCheckout = useCallback(() => {
    if (!openSession) {
      showToast({
        tone: 'warning',
        title: 'Abra o caixa antes de receber pagamentos',
      });
      setCashModalMode('OPEN');
      return;
    }
    if (cartItems.length === 0) {
      showToast({tone: 'warning', title: 'O carrinho está vazio.'});
      return;
    }
    setCheckoutOpen(true);
  }, [openSession, cartItems.length, showToast]);

  // Atalhos de teclado F1-F11 e Esc
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F1') {
        e.preventDefault();
        setHelpOpen((v) => !v);
      } else if (e.key === 'F2') {
        e.preventDefault();
        setMainTab('POS');
        setTimeout(() => scanInputRef.current?.focus(), 20);
      } else if (e.key === 'F3') {
        e.preventDefault();
        setCustomerModalOpen(true);
      } else if (e.key === 'F4') {
        e.preventDefault();
        handleOpenDiscount(null);
      } else if (e.key === 'F5') {
        e.preventDefault();
        if (cartItems.length > 0) {
          setSuspendLabel(selectedCustomer?.name ?? `Espera ${new Date().toLocaleTimeString('pt-BR')}`);
          setSuspendModalOpen(true);
        }
      } else if (e.key === 'F6') {
        e.preventDefault();
        setResumeOpen(true);
      } else if (e.key === 'F7') {
        e.preventDefault();
        setIsRentalMode((v) => !v);
      } else if (e.key === 'F8') {
        e.preventDefault();
        setCartItems((prev) => prev.slice(0, -1));
      } else if (e.key === 'F9') {
        e.preventDefault();
        setCashModalMode(openSession ? 'MOVEMENT' : 'OPEN');
      } else if (e.key === 'F10') {
        e.preventDefault();
        handleOpenCheckout();
      } else if (e.key === 'F11') {
        e.preventDefault();
        void handleSaveAsQuote();
      } else if (e.key === 'Escape') {
        setCheckoutOpen(false);
        setCustomerModalOpen(false);
        setResumeOpen(false);
        setHelpOpen(false);
        setCashModalMode(null);
        setDiscountModalOpen(false);
        setCustomItemModalOpen(false);
        setSuspendModalOpen(false);
        setVariantPickerProduct(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    cartItems.length,
    selectedCustomer?.name,
    openSession,
    handleOpenDiscount,
    handleOpenCheckout,
    handleSaveAsQuote,
  ]);

  const handleConfirmSale = async (checkoutData: {
    tenders: Array<{
      paymentMethod: PosPaymentMethodCode;
      amountCents: number;
      installments: number;
      terminalId?: string | null;
      cardBrand?: string | null;
      authorizationCode?: string | null;
    }>;
    depositHeldCents: number;
    checkoutImmediately: boolean;
    emitContract: boolean;
    crediarioInstallments: number;
    notes: string;
    allowRestrictedCustomer: boolean;
  }) => {
    if (!openSession || submittingSale) return;
    if (!pendingClientRequestIdRef.current) {
      pendingClientRequestIdRef.current =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `pdv-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
    }
    const clientRequestId = pendingClientRequestIdRef.current;
    setSubmittingSale(true);
    try {
      const res = await apiFetch<{sale: PosSaleRecord}>('/api/v1/pos/sales', {
        method: 'POST',
        body: {
          clientRequestId,
          sessionId: openSession.id,
          customerId: selectedCustomer?.id ?? null,
          customerName: selectedCustomer?.name ?? 'Consumidor Balcão',
          quoteId: linkedQuoteId,
          isRentalMode: hasRentalItemsInCart,
          pickupDate,
          pickupTime: '09:00',
          returnDate,
          returnTime: '18:00',
          checkoutImmediately: checkoutData.checkoutImmediately,
          emitContract: checkoutData.emitContract,
          depositHeldCents: checkoutData.depositHeldCents,
          globalDiscountCents,
          allowRestrictedCustomer: checkoutData.allowRestrictedCustomer,
          crediarioInstallments: checkoutData.crediarioInstallments,
          notes: checkoutData.notes || null,
          supervisorAuth,
          items: cartItems.map((it) => ({
            itemType: it.itemType,
            productId: it.productId ?? null,
            productVariantId: it.productVariantId ?? null,
            rentalModelId: it.rentalModelId ?? null,
            kitId: it.kitId ?? null,
            serviceId: it.serviceId ?? null,
            customName: it.itemType === 'CUSTOM_VALUE' ? it.name : null,
            customUnitPriceCents: it.itemType === 'CUSTOM_VALUE' ? it.unitPriceCents : null,
            quantity: it.quantity,
            discountCents: it.discountCents,
          })),
          tenders: checkoutData.tenders,
        },
      });

      playPosBeep('ok');
      setCheckoutOpen(false);
      resetCart();
      setReceiptSale(res.sale);
      showToast({
        tone: 'success',
        title: `Operação ${res.sale.code} concluída!`,
        description: `Total: ${formatBRL(res.sale.totalCents)}${res.sale.changeCents > 0 ? ` · Troco: ${formatBRL(res.sale.changeCents)}` : ''}`,
      });
      void queryClient.invalidateQueries({queryKey: ['pos-bootstrap']});
      void queryClient.invalidateQueries({queryKey: ['pos-sales']});
    } catch (err) {
      playPosBeep('error');
      showToast({
        tone: 'error',
        title: 'Erro ao finalizar operação',
        description: err instanceof ApiClientError ? err.message : 'Verifique os dados informados.',
      });
    } finally {
      setSubmittingSale(false);
    }
  };

  const handleQuickCreateCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (quickCustName.trim().length < 2) return;
    try {
      const res = await apiFetch<{customer: QuickCustomerResult}>('/api/v1/customers', {
        method: 'POST',
        body: {
          personType: 'PF',
          name: quickCustName.trim(),
          document: quickCustDoc.trim() || null,
          phones: quickCustPhone.trim()
            ? [{phone: quickCustPhone.trim(), label: 'WhatsApp', isWhatsapp: true, isPrimary: true}]
            : [],
          emails: [],
          addresses: [],
          status: 'ACTIVE',
        },
      });
      setSelectedCustomer(res.customer);
      setQuickCreateCustOpen(false);
      setCustomerModalOpen(false);
      setQuickCustName('');
      setQuickCustPhone('');
      setQuickCustDoc('');
      showToast({tone: 'success', title: `Cliente ${res.customer.name} cadastrado e vinculado.`});
    } catch (err) {
      showToast({
        tone: 'error',
        title: 'Erro ao cadastrar cliente',
        description: err instanceof ApiClientError ? err.message : 'Verifique CPF ou dados.',
      });
    }
  };

  // Filtragem dos tiles do catalogo
  const catalogTiles = useMemo(() => {
    if (!bootstrap) return [];
    const term = scanText.trim().toLowerCase().replace(/^\d+[*x]\s*/, '');
    type TileEntry =
      | {kind: 'PRODUCT'; key: string; name: string; code: string; price: number; data: PosCatalogProduct}
      | {kind: 'RENTAL_MODEL'; key: string; name: string; code: string; price: number; data: PosCatalogRentalModel}
      | {kind: 'KIT'; key: string; name: string; code: string; price: number; data: PosCatalogKit}
      | {kind: 'SERVICE'; key: string; name: string; code: string; price: number; data: PosCatalogService};

    const all: TileEntry[] = [
      ...(bootstrap.catalog?.products ?? []).map((p) => ({
        kind: 'PRODUCT' as const,
        key: `PRODUCT:${p.id}`,
        name: p.name,
        code: p.sku,
        price: p.salePriceCents,
        data: p,
      })),
      ...(bootstrap.catalog?.rentalModels ?? []).map((rm) => ({
        kind: 'RENTAL_MODEL' as const,
        key: `RENTAL_MODEL:${rm.id}`,
        name: rm.name,
        code: rm.code,
        price: calculateRentalPeriodUnitPriceCents({
          dailyPriceCents: rm.dailyPriceCents,
          weekendPriceCents: rm.weekendPriceCents,
          weekPriceCents: rm.weeklyPriceCents,
          pickupDate,
          returnDate,
        }).unitPriceCents,
        data: rm,
      })),
      ...(bootstrap.catalog?.kits ?? []).map((k) => ({
        kind: 'KIT' as const,
        key: `KIT:${k.id}`,
        name: k.name,
        code: k.code,
        price:
          isRentalMode || k.kitType !== 'SALE'
            ? k.rentalPriceCents || k.salePriceCents
            : k.salePriceCents || k.rentalPriceCents,
        data: k,
      })),
      ...(bootstrap.catalog?.services ?? []).map((s) => ({
        kind: 'SERVICE' as const,
        key: `SERVICE:${s.id}`,
        name: s.name,
        code: s.code,
        price: s.priceCents,
        data: s,
      })),
    ];

    return all.filter((tile) => {
      if (catalogFilter === 'FAVORITES' && !favorites.includes(tile.key)) return false;
      if (catalogFilter === 'PRODUCTS' && tile.kind !== 'PRODUCT') return false;
      if (catalogFilter === 'RENTALS' && tile.kind !== 'RENTAL_MODEL') return false;
      if (catalogFilter === 'KITS' && tile.kind !== 'KIT') return false;
      if (catalogFilter === 'SERVICES' && tile.kind !== 'SERVICE') return false;
      if (catalogFilter.startsWith('CAT:')) {
        const catId = catalogFilter.slice(4);
        if (tile.kind === 'PRODUCT' && tile.data.categoryId !== catId) return false;
        if (tile.kind === 'RENTAL_MODEL' && tile.data.categoryId !== catId) return false;
        if (tile.kind === 'KIT' || tile.kind === 'SERVICE') return false;
      }
      if (!term) return true;
      return (
        tile.name.toLowerCase().includes(term) ||
        tile.code.toLowerCase().includes(term) ||
        (tile.kind === 'PRODUCT' &&
          (tile.data.barcodes ?? []).some((b) => b.toLowerCase().includes(term)))
      );
    });
  }, [bootstrap, catalogFilter, favorites, scanText, rentalDays, pickupDate, isRentalMode]);

  return (
    <div className="w-full min-w-0 space-y-3">
      {/* Barra superior do PDV (sem graficos, foco em velocidade e clareza) */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-slate-200 bg-white px-4 py-2.5 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-3">
          {openSession ? (
            <button
              type="button"
              onClick={() => setCashModalMode('MOVEMENT')}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 text-xs font-bold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200 cursor-pointer"
            >
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              <span>
                {openSession.code} · {openSession.registerName}
              </span>
              <span aria-hidden="true" className="text-emerald-400">
                ·
              </span>
              <span className="font-mono tabular-nums">
                Gaveta {formatBRL(openSession.liveSummary?.expectedCashCents ?? openSession.expectedCashCents)}
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setCashModalMode('OPEN')}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-amber-500 px-4 text-xs font-bold text-white hover:bg-amber-600 cursor-pointer"
            >
              <Unlock className="h-4 w-4" />
              Caixa Fechado — Abrir Caixa (F9)
            </button>
          )}

          <button
            type="button"
            onClick={() => setSwitchOperatorOpen(true)}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 cursor-pointer"
          >
            <UserCheck className="h-4 w-4 text-violet-600" />
            <span>{user?.name}</span>
            <span className="text-slate-400">· Trocar (PIN)</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-slate-800 dark:bg-slate-950">
            {[
              {id: 'POS' as const, label: 'Caixa', icon: ShoppingCart},
              {id: 'SALES' as const, label: 'Vendas e Trocas', icon: History},
              {id: 'SESSIONS' as const, label: 'Caixas X / Z', icon: ClipboardList},
            ].map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setMainTab(t.id)}
                  className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3 text-xs font-bold cursor-pointer ${
                    mainTab === t.id
                      ? 'bg-white text-violet-700 shadow-2xs dark:bg-slate-900 dark:text-violet-300'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {t.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => {
              const firstOrder = bootstrap?.pendingCustomOrders?.[0] ?? null;
              setSelectedCustomOrderIdPos(firstOrder?.id ?? '');
              setCustomOrderPayAmountStr(
                firstOrder
                  ? (firstOrder.remainingCents / 100).toFixed(2).replace('.', ',')
                  : '',
              );
              setCustomOrderPayMethod('PIX');
              setCustomOrderPayNotes('');
              setCustomOrderModalOpen(true);
            }}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 text-xs font-bold text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200 cursor-pointer"
          >
            <Receipt className="h-4 w-4" />
            Encomenda ({bootstrap?.pendingCustomOrders?.length ?? 0})
          </button>

          <button
            type="button"
            onClick={() => setQrReturnModal({open: true})}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 text-xs font-bold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200 cursor-pointer"
          >
            <QrCode className="h-4 w-4" />
            Devolver Locação QR
          </button>

          <button
            type="button"
            onClick={() => setHelpOpen(true)}
            title="Atalhos F1–F11"
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 cursor-pointer"
          >
            <HelpCircle className="h-4 w-4 text-violet-600" />
            F1 Ajuda
          </button>
        </div>
      </div>

      {/* Aviso de resiliencia offline preservando carrinho local */}
      {(isBrowserOffline || bootstrapQuery.isError) && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-100"
        >
          <div className="flex items-center gap-2">
            <WifiOff className="h-4 w-4 text-amber-700" />
            <span>
              <strong>Sem resposta do servidor local neste momento.</strong> Seu carrinho atual está
              protegido no navegador ({cartItems.length} item(ns)). Reconecte antes de concluir o
              pagamento.
            </span>
          </div>
          <button
            type="button"
            onClick={() => void bootstrapQuery.refetch()}
            className="rounded-lg bg-amber-700 px-3 py-1.5 font-bold text-white hover:bg-amber-800 cursor-pointer"
          >
            Tentar reconectar
          </button>
        </div>
      )}

      {/* Aviso rapido quando um QR Code patrimonial alugado eh bipado */}
      {qrReturnHint && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-100">
          <div className="flex items-center gap-2">
            <QrCode className="h-4 w-4 text-emerald-700" />
            <span>
              Peça alugada bipada: <strong>{qrReturnHint.assetCode}</strong> ({qrReturnHint.modelName}
              ) — Locação <strong>{qrReturnHint.rentalOrderCode}</strong> ({qrReturnHint.customerName})
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setQrReturnModal({open: true, initialCode: qrReturnHint.qrPayload});
                setQrReturnHint(null);
              }}
              className="rounded-xl bg-emerald-600 px-3.5 py-2 font-bold text-white hover:bg-emerald-700 cursor-pointer"
            >
              Conferir Devolução Agora
            </button>
            <button
              type="button"
              onClick={() => setQrReturnHint(null)}
              className="rounded-lg p-1 text-emerald-700 hover:bg-emerald-200/50 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* ABA PRINCIPAL: FRENTE DE CAIXA ESTILO SUPERMERCADO */}
      {mainTab === 'POS' && (
        <>
          <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-[minmax(360px,430px)_1fr]">
            {/* COLUNA ESQUERDA: CARRINHO + CLIENTE + DATAS ALUGUEL + TOTAL */}
            <section
              aria-label="Carrinho do Caixa PDV"
              className="flex min-h-0 min-w-0 flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="space-y-3">
                {/* Cliente selecionado (F3) */}
                <button
                  type="button"
                  onClick={() => setCustomerModalOpen(true)}
                  className="flex w-full items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-left hover:border-violet-400 dark:border-slate-800 dark:bg-slate-950 cursor-pointer"
                >
                  <div className="min-w-0">
                    <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                      Cliente (F3)
                    </p>
                    <p className="truncate text-sm font-bold text-slate-900 dark:text-white">
                      {selectedCustomer?.name ?? 'Consumidor Balcão (Sem vínculo)'}
                    </p>
                    {selectedCustomer && (
                      <p className="text-[11px] text-slate-500">
                        {selectedCustomer.document || 'Sem CPF/CNPJ'}
                        {(selectedCustomer.creditBalanceCents ?? 0) > 0 && (
                          <span className="ml-2 font-bold text-emerald-700 dark:text-emerald-300">
                            · Vale-Troca {formatBRL(selectedCustomer.creditBalanceCents ?? 0)}
                          </span>
                        )}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {selectedCustomer && selectedCustomer.status !== 'ACTIVE' && (
                      <StatusBadge
                        label={CUSTOMER_STATUS_META[selectedCustomer.status]?.label ?? selectedCustomer.status}
                        tone={CUSTOMER_STATUS_META[selectedCustomer.status]?.tone ?? 'warning'}
                      />
                    )}
                    <Users className="h-4 w-4 text-violet-600" />
                  </div>
                </button>

                {/* Alternancia Modo Venda vs Modo Locacao (F7) */}
                <div className="rounded-xl border border-slate-200 p-2.5 dark:border-slate-800">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-200">
                      <CalendarRange className="h-4 w-4 text-violet-600" />
                      {hasRentalItemsInCart ? 'Locação no Caixa Ativa' : 'Venda Direta no Balcão'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setIsRentalMode((v) => !v)}
                      className={`min-h-[34px] rounded-lg px-3 text-xs font-bold cursor-pointer ${
                        isRentalMode
                          ? 'bg-violet-600 text-white'
                          : 'border border-slate-300 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {isRentalMode ? 'Desativar Locação (F7)' : 'Ativar Locação (F7)'}
                    </button>
                  </div>

                  {hasRentalItemsInCart && (
                    <div className="mt-2.5 grid grid-cols-2 gap-2 text-xs">
                      <label className="block">
                        <span className="text-[11px] font-semibold text-slate-500">Retirada</span>
                        <input
                          type="date"
                          value={pickupDate}
                          onChange={(e) => {
                            const val = e.target.value;
                            setPickupDate(val);
                            if (returnDate < val) setReturnDate(val);
                          }}
                          className="mt-0.5 min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                        />
                      </label>
                      <label className="block">
                        <span className="text-[11px] font-semibold text-slate-500">
                          Devolução ({rentalDays}d)
                        </span>
                        <input
                          type="date"
                          min={pickupDate}
                          value={returnDate}
                          onChange={(e) => setReturnDate(e.target.value)}
                          className="mt-0.5 min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                        />
                      </label>
                    </div>
                  )}
                </div>

                {/* Lista do Carrinho */}
                <div className="max-h-[340px] min-h-[190px] space-y-2 overflow-y-auto pr-1">
                  {cartItems.length === 0 ? (
                    <div className="flex h-48 flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 p-4 text-center text-xs text-slate-500 dark:border-slate-700">
                      <Barcode className="mb-2 h-7 w-7 text-slate-400" />
                      <p className="font-semibold text-slate-700 dark:text-slate-200">
                        Caixa pronto para bipar!
                      </p>
                      <p className="mt-1">
                        Passe o leitor ao lado, digite <span className="font-mono">3*codigo</span>{' '}
                        ou toque nos itens da grade.
                      </p>
                    </div>
                  ) : (
                    cartItems.map((item) => {
                      const lineTotal = Math.max(
                        0,
                        item.unitPriceCents * item.quantity - item.discountCents,
                      );
                      const typeMeta = POS_CART_ITEM_TYPE_META[item.itemType] ?? {
                        shortLabel: item.itemType,
                        tone: 'neutral' as const,
                      };
                      return (
                        <div
                          key={item.localId}
                          className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 dark:border-slate-800 dark:bg-slate-950/70"
                        >
                          <div className="flex items-start gap-2.5">
                            {item.photoDataUrl ? (
                              <img
                                src={item.photoDataUrl}
                                alt={item.name}
                                className="h-11 w-11 shrink-0 rounded-lg object-cover border border-slate-200 dark:border-slate-800"
                              />
                            ) : (
                              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300">
                                <Package className="h-5 w-5" />
                              </div>
                            )}

                            <div className="min-w-0 flex-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className="truncate text-xs font-bold text-slate-900 dark:text-white">
                                  {item.name}
                                </span>
                                <span className="font-mono text-xs font-extrabold text-slate-900 tabular-nums dark:text-white">
                                  {formatBRL(lineTotal)}
                                </span>
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                                <StatusBadge label={typeMeta.shortLabel} tone={typeMeta.tone} />
                                {item.variantLabel && <span>{item.variantLabel}</span>}
                                <span className="font-mono">
                                  {formatBRL(item.unitPriceCents)} un.
                                </span>
                                {item.discountCents > 0 && (
                                  <span className="font-semibold text-amber-700">
                                    (-{formatBRL(item.discountCents)})
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="mt-2 flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() =>
                                  setCartItems((prev) =>
                                    prev
                                      .map((row) =>
                                        row.localId === item.localId
                                          ? {...row, quantity: row.quantity - 1}
                                          : row,
                                      )
                                      .filter((row) => row.quantity > 0),
                                  )
                                }
                                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 cursor-pointer"
                              >
                                <Minus className="h-3.5 w-3.5" />
                              </button>
                              <span className="min-w-[2.2rem] text-center font-mono text-xs font-bold tabular-nums">
                                {item.quantity}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  setCartItems((prev) =>
                                    prev.map((row) =>
                                      row.localId === item.localId
                                        ? {...row, quantity: row.quantity + 1}
                                        : row,
                                    ),
                                  )
                                }
                                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 cursor-pointer"
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </button>
                            </div>

                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleOpenDiscount(item.localId)}
                                title="Desconto neste item"
                                className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-[11px] font-bold text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 cursor-pointer"
                              >
                                <Percent className="h-3.5 w-3.5" />
                                Desc.
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setCartItems((prev) =>
                                    prev.filter((row) => row.localId !== item.localId),
                                  )
                                }
                                title="Remover item (F8)"
                                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-rose-200 bg-white text-rose-600 hover:bg-rose-50 dark:border-rose-900 dark:bg-slate-900 cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* TOTALIZADOR & ACOES PRINCIPAIS */}
              <div className="mt-4 space-y-3 border-t border-slate-200 pt-3 dark:border-slate-800">
                <div className="space-y-1 text-xs">
                  <div className="flex justify-between text-slate-500">
                    <span>Subtotal ({cartItems.reduce((a, b) => a + b.quantity, 0)} un.)</span>
                    <span className="font-mono tabular-nums">{formatBRL(totals.subtotalCents)}</span>
                  </div>
                  <div className="flex items-center justify-between text-slate-600 dark:text-slate-300">
                    <button
                      type="button"
                      onClick={() => handleOpenDiscount(null)}
                      className="inline-flex items-center gap-1 font-semibold text-violet-700 hover:underline dark:text-violet-300 cursor-pointer"
                    >
                      <Percent className="h-3.5 w-3.5" />
                      Desconto total (F4)
                    </button>
                    <span className="font-mono font-bold text-amber-700 tabular-nums dark:text-amber-300">
                      -{formatBRL(totals.totalDiscountCents)}
                    </span>
                  </div>
                  {totals.depositSuggestedCents > 0 && (
                    <div className="flex justify-between text-slate-500">
                      <span>Caução sugerida das peças</span>
                      <span className="font-mono tabular-nums">
                        {formatBRL(totals.depositSuggestedCents)}
                      </span>
                    </div>
                  )}
                </div>

                <div className="flex items-baseline justify-between rounded-2xl bg-slate-900 px-4 py-3 text-white dark:bg-slate-950 dark:border dark:border-slate-800">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-300">
                    Total a Pagar
                  </span>
                  <span className="font-mono text-3xl font-extrabold tabular-nums">
                    {formatBRL(totals.totalCents)}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={handleOpenCheckout}
                    className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 text-sm font-extrabold text-white hover:bg-emerald-700 cursor-pointer"
                  >
                    <Wallet className="h-4 w-4" />
                    Pagar (F10)
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSaveAsQuote()}
                    className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-violet-300 bg-violet-50 px-4 text-xs font-extrabold text-violet-800 hover:bg-violet-100 dark:border-violet-800 dark:bg-violet-950/60 dark:text-violet-200 cursor-pointer"
                  >
                    <FileText className="h-4 w-4" />
                    Salvar Orçamento (F11)
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (cartItems.length === 0) return;
                      setSuspendLabel(
                        selectedCustomer?.name ?? `Espera ${new Date().toLocaleTimeString('pt-BR')}`,
                      );
                      setSuspendModalOpen(true);
                    }}
                    disabled={cartItems.length === 0}
                    className="inline-flex min-h-[40px] items-center justify-center gap-1 rounded-xl border border-slate-300 bg-white px-2 text-[11px] font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 cursor-pointer"
                  >
                    <PauseCircle className="h-3.5 w-3.5" />
                    Suspender (F5)
                  </button>
                  <button
                    type="button"
                    onClick={() => setResumeOpen(true)}
                    className="inline-flex min-h-[40px] items-center justify-center gap-1 rounded-xl border border-slate-300 bg-white px-2 text-[11px] font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 cursor-pointer"
                  >
                    <PlayCircle className="h-3.5 w-3.5 text-violet-600" />
                    Retomar (F6)
                  </button>
                  <button
                    type="button"
                    onClick={resetCart}
                    disabled={cartItems.length === 0}
                    className="inline-flex min-h-[40px] items-center justify-center gap-1 rounded-xl border border-rose-200 bg-white px-2 text-[11px] font-bold text-rose-600 hover:bg-rose-50 disabled:opacity-40 dark:border-rose-900 dark:bg-slate-950 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Limpar
                  </button>
                </div>
              </div>
            </section>

            {/* COLUNA DIREITA: LEITOR DE BARRAS + CATEGORIAS + GRADE ESTILO SUPERMERCADO */}
            <section
              aria-label="Busca e catálogo rápido"
              className="flex min-h-0 min-w-0 flex-col space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-slate-900"
            >
              {/* Campo sempre pronto de scanner e busca omnibox (F2) */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[240px] flex-1">
                  <Barcode className="pointer-events-none absolute top-1/2 left-3.5 h-5 w-5 -translate-y-1/2 text-violet-600" />
                  <input
                    ref={scanInputRef}
                    type="search"
                    autoFocus
                    value={scanText}
                    onChange={(e) => setScanText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleScanEnter();
                      }
                    }}
                    placeholder="Bipe o código de barras, digite 3*codigo, QR ZINC-PAT:... ou nome do item (F2)"
                    className="min-h-[48px] w-full rounded-xl border-2 border-violet-300 bg-white pr-4 pl-11 text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:border-violet-600 focus:outline-none dark:border-violet-800 dark:bg-slate-950 dark:text-white"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleOpenCustomItem}
                  className="inline-flex min-h-[48px] items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-4 text-xs font-bold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 cursor-pointer"
                >
                  <PlusCircle className="h-4 w-4 text-violet-600" />
                  Item Valor Livre
                </button>
              </div>

              {/* Abas de categoria e favoritos */}
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {[
                  {id: 'ALL', label: 'Todos'},
                  {id: 'FAVORITES', label: `Favoritos (${favorites.length})`},
                  {id: 'PRODUCTS', label: 'Produtos'},
                  {id: 'RENTALS', label: 'Acervo Locação'},
                  {id: 'KITS', label: 'Kits Pegue e Monte'},
                  {id: 'SERVICES', label: 'Serviços'},
                  ...(bootstrap?.categories ?? []).slice(0, 6).map((c) => ({
                    id: `CAT:${c.id}`,
                    label: c.name,
                  })),
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setCatalogFilter(tab.id)}
                    className={`min-h-[38px] shrink-0 rounded-xl px-3.5 text-xs font-bold whitespace-nowrap transition-colors cursor-pointer ${
                      catalogFilter === tab.id
                        ? 'bg-violet-600 text-white'
                        : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {/* Grade de blocos clicaveis de alta velocidade */}
              {catalogTiles.length === 0 ? (
                <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 py-14 text-center text-sm text-slate-500 dark:border-slate-700">
                  <Search className="mb-2 h-7 w-7 text-slate-400" />
                  Nenhum item encontrado com esse filtro.
                </div>
              ) : (
                <div className="grid max-h-[calc(100vh-340px)] min-h-[260px] grid-cols-2 gap-3 overflow-y-auto pr-1 sm:grid-cols-3 xl:grid-cols-4">
                  {catalogTiles.map((tile) => {
                    const isFav = favorites.includes(tile.key);
                    const photo =
                      tile.kind === 'SERVICE' ? null : tile.data.photoDataUrl;
                    const typeMeta = POS_CART_ITEM_TYPE_META[tile.kind] ?? {
                      shortLabel: tile.kind,
                      tone: 'neutral' as const,
                    };

                    const handleAdd = () => {
                      if (tile.kind === 'PRODUCT') addProductToCart(tile.data, 1);
                      else if (tile.kind === 'RENTAL_MODEL') addRentalModelToCart(tile.data, 1);
                      else if (tile.kind === 'KIT') addKitToCart(tile.data, 1);
                      else addServiceToCart(tile.data, 1);
                    };

                    return (
                      <div
                        key={tile.key}
                        className="group relative flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-3 transition-all hover:border-violet-400 hover:shadow-sm dark:border-slate-800 dark:bg-slate-950"
                      >
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleFavorite(tile.key);
                          }}
                          aria-label="Fixar favorito no PDV"
                          className={`absolute top-2.5 right-2.5 z-10 rounded-lg p-1.5 cursor-pointer ${
                            isFav
                              ? 'text-amber-500'
                              : 'text-slate-300 hover:text-amber-500 dark:text-slate-600'
                          }`}
                        >
                          <Star className={`h-4 w-4 ${isFav ? 'fill-amber-400' : ''}`} />
                        </button>

                        <button
                          type="button"
                          onClick={handleAdd}
                          className="flex flex-1 flex-col items-start text-left cursor-pointer"
                        >
                          <div className="mb-2 flex w-full items-center gap-2">
                            {photo ? (
                              <img
                                src={photo}
                                alt={tile.name}
                                className="h-12 w-12 shrink-0 rounded-xl object-cover border border-slate-200 dark:border-slate-800"
                              />
                            ) : (
                              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300">
                                {tile.kind === 'RENTAL_MODEL' ? (
                                  <Sparkles className="h-5 w-5" />
                                ) : tile.kind === 'SERVICE' ? (
                                  <Wrench className="h-5 w-5" />
                                ) : (
                                  <Package className="h-5 w-5" />
                                )}
                              </div>
                            )}
                            <div className="min-w-0 pr-5">
                              <StatusBadge label={typeMeta.shortLabel} tone={typeMeta.tone} />
                              <p className="mt-1 truncate font-mono text-[10px] text-slate-400">
                                {tile.code}
                              </p>
                            </div>
                          </div>

                          <p className="line-clamp-2 text-xs font-bold text-slate-900 dark:text-white">
                            {tile.name}
                          </p>
                        </button>

                        <button
                          type="button"
                          onClick={handleAdd}
                          className="mt-3 flex w-full items-end justify-between border-t border-slate-100 pt-2 text-left dark:border-slate-800 cursor-pointer"
                        >
                          <span className="font-mono text-sm font-extrabold text-violet-700 tabular-nums dark:text-violet-300">
                            {formatBRL(tile.price)}
                          </span>
                          <span className="text-[10px] font-semibold text-slate-500">
                            {tile.kind === 'PRODUCT'
                              ? `Est: ${tile.data.currentStockQty}`
                              : tile.kind === 'RENTAL_MODEL'
                                ? `${tile.data.availableUnitsNow}/${tile.data.totalUnits} disp.`
                                : tile.kind === 'KIT'
                                  ? `${tile.data.itemsCount} itens`
                                  : 'Serviço'}
                          </span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          {/* Barra inferior de atalhos de teclado */}
          <footer className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 rounded-2xl border border-slate-200 bg-white px-4 py-2.5 text-[11px] font-semibold text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
            <span><strong className="font-mono text-violet-700 dark:text-violet-300">F1</strong> Ajuda</span>
            <span><strong className="font-mono text-violet-700 dark:text-violet-300">F2</strong> Buscar/Bipar</span>
            <span><strong className="font-mono text-violet-700 dark:text-violet-300">F3</strong> Cliente</span>
            <span><strong className="font-mono text-violet-700 dark:text-violet-300">F4</strong> Desconto</span>
            <span><strong className="font-mono text-violet-700 dark:text-violet-300">F5</strong> Suspender</span>
            <span><strong className="font-mono text-violet-700 dark:text-violet-300">F6</strong> Retomar/Orçamento</span>
            <span><strong className="font-mono text-violet-700 dark:text-violet-300">F7</strong> Locação</span>
            <span><strong className="font-mono text-violet-700 dark:text-violet-300">F8</strong> Remover último</span>
            <span><strong className="font-mono text-violet-700 dark:text-violet-300">F9</strong> Sangria/Caixa</span>
            <span><strong className="font-mono text-emerald-700 dark:text-emerald-300">F10</strong> Pagar</span>
            <span><strong className="font-mono text-violet-700 dark:text-violet-300">F11</strong> Salvar Orçamento</span>
          </footer>
        </>
      )}

      {/* ABA HISTORICO DE VENDAS E DEVOLUCOES / TROCAS */}
      {mainTab === 'SALES' && (
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative min-w-[260px] flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={salesSearch}
                onChange={(e) => setSalesSearch(e.target.value)}
                placeholder="Buscar venda por código PDV-, cliente ou operador..."
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white pr-3 pl-9 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <select
              value={salesStatusFilter}
              onChange={(e) => setSalesStatusFilter(e.target.value)}
              className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="ALL">Todos os status</option>
              <option value="COMPLETED">Concluídas</option>
              <option value="PARTIALLY_RETURNED">Devolução Parcial</option>
              <option value="RETURNED">Devolvidas</option>
              <option value="CANCELLED">Canceladas</option>
            </select>
          </div>

          <div className="max-h-[54vh] overflow-auto rounded-xl border border-slate-200 dark:border-slate-800">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 z-10 bg-slate-50/95 text-slate-600 backdrop-blur-xs dark:bg-slate-950/95 dark:text-slate-300">
                <tr className="border-b border-slate-200 dark:border-slate-800">
                  <th className="px-4 py-3">Código</th>
                  <th className="px-4 py-3">Tipo</th>
                  <th className="px-4 py-3">Cliente</th>
                  <th className="px-4 py-3">Data / Operador</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Total</th>
                  <th className="px-4 py-3 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {(salesQuery.data?.sales ?? []).map((s) => {
                  const st = POS_SALE_STATUS_META[s.status] ?? POS_SALE_STATUS_META.COMPLETED;
                  return (
                    <tr key={s.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-3 font-mono font-bold text-violet-700 dark:text-violet-300">
                        {s.code}
                      </td>
                      <td className="px-4 py-3">{POS_SALE_KIND_LABELS[s.kind] ?? s.kind}</td>
                      <td className="px-4 py-3 font-semibold">{s.customerName}</td>
                      <td className="px-4 py-3 text-slate-500">
                        {formatDateTimeBR(s.createdAt)} · {s.operatorName || '-'}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge label={st.label} tone={st.tone} />
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-bold tabular-nums">
                        {formatBRL(s.totalCents)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => setReceiptSale(s)}
                          className="min-h-[34px] rounded-lg border border-violet-300 bg-violet-50 px-3 font-bold text-violet-700 hover:bg-violet-100 dark:border-violet-800 dark:bg-violet-950/50 dark:text-violet-300 cursor-pointer"
                        >
                          Cupom / Troca / Cancelar
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {(salesQuery.data?.sales ?? []).length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                      Nenhuma venda registrada ainda neste filtro.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ABA HISTORICO DE SESSOES DE CAIXA E RELATORIOS X/Z */}
      {mainTab === 'SESSIONS' && (
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Sessões de Caixa (Abertura, Fechamento Cego e Relatórios X / Z)
            </h2>
            <button
              type="button"
              onClick={() => setCashModalMode(openSession ? 'MOVEMENT' : 'OPEN')}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-violet-600 px-4 text-xs font-bold text-white hover:bg-violet-700 cursor-pointer"
            >
              <DollarSign className="h-4 w-4" />
              {openSession ? 'Gerenciar Caixa Aberto' : 'Abrir Novo Caixa'}
            </button>
          </div>

          <div className="max-h-[54vh] overflow-auto rounded-xl border border-slate-200 dark:border-slate-800">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 z-10 bg-slate-50/95 text-slate-600 backdrop-blur-xs dark:bg-slate-950/95 dark:text-slate-300">
                <tr className="border-b border-slate-200 dark:border-slate-800">
                  <th className="px-4 py-3">Sessão</th>
                  <th className="px-4 py-3">Conta Financeira</th>
                  <th className="px-4 py-3">Operador</th>
                  <th className="px-4 py-3">Abertura / Fechamento</th>
                  <th className="px-4 py-3 text-right">Troco Inicial</th>
                  <th className="px-4 py-3 text-right">Diferença</th>
                  <th className="px-4 py-3 text-right">Relatório</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {(sessionsQuery.data?.sessions ?? []).map((sess) => (
                  <tr key={sess.id}>
                    <td className="px-4 py-3">
                      <span className="font-mono font-bold text-violet-700 dark:text-violet-300">
                        {sess.code}
                      </span>{' '}
                      <StatusBadge
                        label={sess.status === 'OPEN' ? 'Aberto' : 'Fechado'}
                        tone={sess.status === 'OPEN' ? 'success' : 'neutral'}
                      />
                    </td>
                    <td className="px-4 py-3">{sess.account.name}</td>
                    <td className="px-4 py-3">{sess.operatorName}</td>
                    <td className="px-4 py-3 text-slate-500">
                      {formatDateTimeBR(sess.openedAt)}
                      {sess.closedAt ? ` → ${formatDateTimeBR(sess.closedAt)}` : ''}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      {formatBRL(sess.openingFloatCents)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-bold tabular-nums">
                      {sess.status === 'CLOSED' ? formatBRL(sess.differenceCents) : '-'}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={async () => {
                          const blob = await fetchAuthenticatedBlob(
                            `/api/v1/pos/sessions/${sess.id}/z-report.pdf`,
                          );
                          window.open(URL.createObjectURL(blob), '_blank', 'noopener,noreferrer');
                        }}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-300 px-3 font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
                      >
                        <FileDown className="h-3.5 w-3.5" />
                        Relatório {sess.status === 'OPEN' ? 'X' : 'Z'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* MODAIS OPERACIONAIS */}
      <PosCashControlModal
        open={cashModalMode !== null}
        initialMode={cashModalMode ?? 'OPEN'}
        openSession={openSession}
        accounts={bootstrap?.accounts ?? []}
        onClose={() => setCashModalMode(null)}
        onChanged={() => {
          void queryClient.invalidateQueries({queryKey: ['pos-bootstrap']});
          void queryClient.invalidateQueries({queryKey: ['pos-sessions']});
        }}
      />

      <PosCheckoutModal
        open={checkoutOpen}
        totalCents={totals.totalCents}
        depositSuggestedCents={totals.depositSuggestedCents}
        hasRentalItems={totals.hasRentalItems}
        selectedCustomer={selectedCustomer}
        terminals={bootstrap?.terminals ?? []}
        company={bootstrap?.company ?? null}
        onClose={() => setCheckoutOpen(false)}
        onConfirmSale={(payload) => void handleConfirmSale(payload)}
        submitting={submittingSale}
      />

      <PosQuoteResumeModal
        open={resumeOpen}
        pendingQuotes={bootstrap?.pendingQuotes ?? []}
        onClose={() => setResumeOpen(false)}
        onResumeSuspended={async (cart) => {
          setCartItems(cart.items);
          setIsRentalMode(cart.isRentalMode);
          if (cart.pickupDate) setPickupDate(cart.pickupDate);
          if (cart.returnDate) setReturnDate(cart.returnDate);
          setGlobalDiscountCents(cart.globalDiscountCents);
          if (cart.customerId) {
            try {
              const res = await apiFetch<{customer: QuickCustomerResult}>(
                `/api/v1/customers/${cart.customerId}`,
              );
              setSelectedCustomer(res.customer);
            } catch {
              setSelectedCustomer(null);
            }
          }
          await apiFetch(`/api/v1/pos/suspended/${cart.id}`, {method: 'DELETE'});
          setResumeOpen(false);
          showToast({tone: 'success', title: 'Carrinho retomado no PDV.'});
        }}
        onPullQuote={(q) => {
          setLinkedQuoteId(q.id);
          setIsRentalMode(q.kind === 'RENTAL' || q.kind === 'MIXED');
          setPickupDate(q.pickupDate);
          setReturnDate(q.returnDate);
          setGlobalDiscountCents(q.discountCents);
          if (q.customer) {
            setSelectedCustomer({
              id: q.customer.id,
              personType: 'PF',
              name: q.customer.name,
              tradeName: null,
              document: q.customer.document,
              creditLimitCents: q.customer.creditLimitCents,
              creditBalanceCents: q.customer.creditBalanceCents,
              status: q.customer.status as QuickCustomerResult['status'],
              phones: q.customerPhone
                ? [{id: 'q', phone: q.customerPhone, isWhatsapp: true, isPrimary: true}]
                : [],
              emails: [],
              addresses: [],
            });
          }
          setCartItems(
            (q.items ?? []).map((it) => ({
              localId: `qt-${it.id}-${Date.now()}`,
              itemType: it.itemType,
              productId: it.productId,
              productVariantId: it.productVariantId,
              rentalModelId: it.rentalModelId,
              kitId: it.kitId,
              serviceId: it.serviceId,
              code: it.code,
              name: it.name,
              quantity: it.quantity,
              unitPriceCents: it.unitPriceCents,
              discountCents: it.discountCents,
              depositUnitCents: it.depositCents,
              photoDataUrl: it.photoDataUrl,
              isRental: it.itemType === 'RENTAL_MODEL' || (it.itemType === 'KIT' && q.kind !== 'SALE'),
            })),
          );
          playPosBeep('ok');
          showToast({tone: 'success', title: `Orçamento ${q.code} carregado no PDV!`});
        }}
      />

      <PosRentalReturnModal
        open={qrReturnModal.open}
        initialQrCode={qrReturnModal.initialCode}
        openSessionId={openSession?.id ?? null}
        onClose={() => setQrReturnModal({open: false})}
        onCompleted={() => void queryClient.invalidateQueries({queryKey: ['pos-bootstrap']})}
      />

      <PosReceiptAndSaleDetailModal
        sale={receiptSale}
        canCancelDirectly={canCancelDirectly}
        openSessionId={openSession?.id ?? null}
        onClose={() => setReceiptSale(null)}
        onUpdated={() => {
          void queryClient.invalidateQueries({queryKey: ['pos-bootstrap']});
          void queryClient.invalidateQueries({queryKey: ['pos-sales']});
        }}
      />

      <PosOperatorSwitchModal
        open={switchOperatorOpen}
        onClose={() => setSwitchOperatorOpen(false)}
        onSwitchSuccess={(data) => {
          applySession(data.user as AuthUser, data.sessionToken);
          void queryClient.invalidateQueries({queryKey: ['pos-bootstrap']});
        }}
      />

      <PosManagerOverrideModal
        open={pendingOverride !== null}
        title={pendingOverride?.title ?? 'Autorização Gerencial'}
        description={pendingOverride?.description ?? ''}
        actionType={pendingOverride?.action ?? 'DISCOUNT'}
        onClose={() => setPendingOverride(null)}
        onAuthorized={(auth) => {
          pendingOverride?.onSuccess(auth);
          setPendingOverride(null);
        }}
      />

      {/* Modal Selecionar / Cadastrar Cliente (F3) */}
      {customerModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
        >
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                Identificar Cliente no Balcão (F3)
              </h3>
              <button
                type="button"
                onClick={() => setCustomerModalOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {!quickCreateCustOpen ? (
              <div className="space-y-4">
                <CustomerQuickSearch
                  selectedCustomer={selectedCustomer}
                  onSelectCustomer={(c) => {
                    setSelectedCustomer(c);
                    setCustomerModalOpen(false);
                  }}
                  onOpenNewCustomer={() => setQuickCreateCustOpen(true)}
                />
                {selectedCustomer && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedCustomer(null);
                      setCustomerModalOpen(false);
                    }}
                    className="text-xs font-bold text-rose-600 hover:underline cursor-pointer"
                  >
                    Remover vínculo (usar Consumidor Balcão)
                  </button>
                )}
              </div>
            ) : (
              <form onSubmit={handleQuickCreateCustomer} className="space-y-3">
                <p className="text-xs font-bold text-violet-700 dark:text-violet-300">
                  Cadastro relâmpago no balcão
                </p>
                <input
                  type="text"
                  required
                  autoFocus
                  value={quickCustName}
                  onChange={(e) => setQuickCustName(e.target.value)}
                  placeholder="Nome completo *"
                  className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <input
                    type="text"
                    value={quickCustPhone}
                    onChange={(e) => setQuickCustPhone(e.target.value)}
                    placeholder="WhatsApp / Telefone"
                    className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                  <input
                    type="text"
                    value={quickCustDoc}
                    onChange={(e) => setQuickCustDoc(e.target.value)}
                    placeholder="CPF ou CNPJ (opcional)"
                    className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setQuickCreateCustOpen(false)}
                    className="min-h-[42px] rounded-xl border border-slate-300 px-4 text-xs font-bold dark:border-slate-700 cursor-pointer"
                  >
                    Voltar
                  </button>
                  <button
                    type="submit"
                    className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-violet-600 px-5 text-xs font-bold text-white hover:bg-violet-700 cursor-pointer"
                  >
                    <UserPlus className="h-4 w-4" />
                    Salvar e Selecionar
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Modal Selecionar Variacao de Produto */}
      {variantPickerProduct && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
        >
          <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Escolha a variação — {variantPickerProduct.name}
              </h3>
              <button
                type="button"
                onClick={() => setVariantPickerProduct(null)}
                className="rounded-lg p-1 text-slate-400 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-2">
              {variantPickerProduct.variants.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => {
                    addProductToCart(variantPickerProduct, 1, v);
                    setVariantPickerProduct(null);
                  }}
                  className="flex w-full items-center justify-between rounded-xl border border-slate-200 p-3 text-left text-xs hover:border-violet-400 hover:bg-violet-50/50 dark:border-slate-800 cursor-pointer"
                >
                  <div>
                    <p className="font-bold text-slate-900 dark:text-white">
                      {[v.color, v.size].filter(Boolean).join(' / ') || v.sku}
                    </p>
                    <p className="text-slate-500">
                      SKU: {v.sku} · Estoque: {v.currentStockQty}
                    </p>
                  </div>
                  <span className="font-mono font-bold text-violet-700 dark:text-violet-300">
                    {formatBRL(v.salePriceOverrideCents ?? variantPickerProduct.salePriceCents)}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Modal Desconto (F4) */}
      {discountModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const cents = parseBRLToCents(discountStr);
              if (discountTargetLocalId) {
                setCartItems((prev) =>
                  prev.map((row) =>
                    row.localId === discountTargetLocalId ? {...row, discountCents: cents} : row,
                  ),
                );
              } else {
                setGlobalDiscountCents(cents);
              }
              setDiscountModalOpen(false);
            }}
            className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900"
          >
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              {discountTargetLocalId ? 'Desconto no item (R$)' : 'Desconto geral no pedido (R$)'}
            </h3>
            <input
              type="text"
              autoFocus
              value={discountStr}
              onChange={(e) => setDiscountStr(e.target.value)}
              className="mt-3 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-lg font-bold dark:border-slate-700 dark:bg-slate-950"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDiscountModalOpen(false)}
                className="min-h-[40px] rounded-xl border border-slate-300 px-4 text-xs font-bold dark:border-slate-700 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="min-h-[40px] rounded-xl bg-violet-600 px-5 text-xs font-bold text-white cursor-pointer"
              >
                Aplicar Desconto
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Item Valor Livre */}
      {customItemModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const cents = parseBRLToCents(customItemPriceStr);
              if (customItemName.trim().length < 2 || cents <= 0) {
                showToast({tone: 'warning', title: 'Informe descrição e valor válido.'});
                return;
              }
              setCartItems((prev) => [
                ...prev,
                {
                  localId: `custom-${Date.now()}`,
                  itemType: 'CUSTOM_VALUE',
                  code: 'AVULSO',
                  name: customItemName.trim(),
                  variantLabel: 'Valor livre',
                  quantity: 1,
                  unitPriceCents: cents,
                  discountCents: 0,
                  isRental: false,
                },
              ]);
              playPosBeep('ok');
              setCustomItemModalOpen(false);
            }}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900"
          >
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Lançar Item de Valor Livre
            </h3>
            <div className="mt-3 space-y-3">
              <input
                type="text"
                required
                autoFocus
                value={customItemName}
                onChange={(e) => setCustomItemName(e.target.value)}
                placeholder="Descrição (ex.: Ajuste especial balões)"
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
              <input
                type="text"
                required
                value={customItemPriceStr}
                onChange={(e) => setCustomItemPriceStr(e.target.value)}
                placeholder="Valor unitário (R$)"
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-base font-bold dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCustomItemModalOpen(false)}
                className="min-h-[40px] rounded-xl border border-slate-300 px-4 text-xs font-bold dark:border-slate-700 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="min-h-[40px] rounded-xl bg-violet-600 px-5 text-xs font-bold text-white cursor-pointer"
              >
                Adicionar ao Carrinho
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Suspender Carrinho (F5) */}
      {suspendModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await apiFetch('/api/v1/pos/suspended', {
                method: 'POST',
                body: {
                  label: suspendLabel.trim() || 'Atendimento suspenso',
                  customerId: selectedCustomer?.id ?? null,
                  customerName: selectedCustomer?.name ?? 'Consumidor Balcão',
                  isRentalMode: hasRentalItemsInCart,
                  pickupDate,
                  returnDate,
                  globalDiscountCents,
                  items: cartItems,
                },
              });
              setSuspendModalOpen(false);
              resetCart();
              showToast({tone: 'success', title: 'Carrinho suspenso! Retome em F6 quando precisar.'});
            }}
            className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900"
          >
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Suspender Atendimento (F5)
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              Identifique este atendimento em espera para liberá-lo no F6:
            </p>
            <input
              type="text"
              required
              autoFocus
              value={suspendLabel}
              onChange={(e) => setSuspendLabel(e.target.value)}
              className="mt-3 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSuspendModalOpen(false)}
                className="min-h-[40px] rounded-xl border border-slate-300 px-4 text-xs font-bold dark:border-slate-700 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="min-h-[40px] rounded-xl bg-violet-600 px-5 text-xs font-bold text-white cursor-pointer"
              >
                Suspender agora
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Ajuda (F1) */}
      {helpOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
        >
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Atalhos do Caixa PDV — ZiNC Decorações & Festas
              </h3>
              <button
                type="button"
                onClick={() => setHelpOpen(false)}
                className="rounded-lg p-1 text-slate-400 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-4 grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
              {[
                ['F1', 'Abrir/fechar esta ajuda'],
                ['F2', 'Focar no leitor de código de barras'],
                ['F3', 'Selecionar ou cadastrar cliente'],
                ['F4', 'Aplicar desconto total'],
                ['F5', 'Suspender carrinho em espera'],
                ['F6', 'Retomar carrinho ou puxar orçamento'],
                ['F7', 'Alternar Modo Locação + Datas'],
                ['F8', 'Remover último item do carrinho'],
                ['F9', 'Sangria, Suprimento ou Fechamento Cego'],
                ['F10', 'Ir para Pagamento e Finalizar'],
                ['F11', 'Salvar carrinho como Orçamento'],
                ['3*codigo', 'Adicionar 3 unidades do código bipado'],
              ].map(([key, desc]) => (
                <div
                  key={key}
                  className="flex items-center gap-2 rounded-xl border border-slate-200 p-2.5 dark:border-slate-800"
                >
                  <span className="rounded-md bg-violet-100 px-2 py-0.5 font-mono font-bold text-violet-700 dark:bg-violet-950 dark:text-violet-300">
                    {key}
                  </span>
                  <span>{desc}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
      {/* Modal Receber Sinal / Saldo de Encomenda no Caixa PDV */}
      {customOrderModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Receber encomenda no Caixa PDV"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!openSession) {
                showToast({tone: 'warning', title: 'Abra o Caixa (F9) antes de receber encomendas.'});
                return;
              }
              const amountCents = parseBRLToCents(customOrderPayAmountStr);
              if (!selectedCustomOrderIdPos || amountCents <= 0) {
                showToast({tone: 'warning', title: 'Selecione a encomenda e informe um valor válido.'});
                return;
              }
              setSettlingCustomOrder(true);
              try {
                const res = await apiFetch<{
                  sale: PosSaleRecord;
                  customOrder: {id: string; code: string; signalPaidCents: number; remainingCents: number};
                }>('/api/v1/pos/settle-custom-order', {
                  method: 'POST',
                  body: {
                    clientRequestId: crypto.randomUUID(),
                    customOrderId: selectedCustomOrderIdPos,
                    sessionId: openSession.id,
                    notes: customOrderPayNotes.trim() || null,
                    tenders: [{paymentMethod: customOrderPayMethod, amountCents}],
                  },
                });
                playPosBeep('ok');
                setCustomOrderModalOpen(false);
                setReceiptSale(res.sale);
                showToast({
                  tone: 'success',
                  title: `Recebimento da encomenda ${res.customOrder.code} lançado no Caixa!`,
                });
                await Promise.all([
                  bootstrapQuery.refetch(),
                  queryClient.invalidateQueries({queryKey: ['custom-orders-list']}),
                ]);
              } catch (err) {
                playPosBeep('error');
                showToast({
                  tone: 'error',
                  title:
                    err instanceof ApiClientError
                      ? err.message
                      : 'Falha ao receber encomenda no Caixa PDV.',
                });
              } finally {
                setSettlingCustomOrder(false);
              }
            }}
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Receber Encomenda no Caixa PDV
              </h3>
              <button
                type="button"
                onClick={() => setCustomOrderModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Baixe o sinal complementar ou saldo restante de uma encomenda diretamente na gaveta aberta do PDV.
            </p>

            {(bootstrap?.pendingCustomOrders?.length ?? 0) === 0 ? (
              <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300">
                Nenhuma encomenda com saldo pendente no momento.
              </div>
            ) : (
              <div className="mt-4 space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Encomenda com Saldo em Aberto
                  </label>
                  <select
                    value={selectedCustomOrderIdPos}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setSelectedCustomOrderIdPos(nextId);
                      const found = bootstrap?.pendingCustomOrders?.find((c) => c.id === nextId);
                      if (found) {
                        setCustomOrderPayAmountStr(
                          (found.remainingCents / 100).toFixed(2).replace('.', ','),
                        );
                      }
                    }}
                    className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
                  >
                    {(bootstrap?.pendingCustomOrders ?? []).map((co) => (
                      <option key={co.id} value={co.id}>
                        {co.code} · {co.customerName} — {co.title} (Resta {formatBRL(co.remainingCents)})
                      </option>
                    ))}
                  </select>
                </div>

                {(() => {
                  const chosen = bootstrap?.pendingCustomOrders?.find(
                    (c) => c.id === selectedCustomOrderIdPos,
                  );
                  if (!chosen) return null;
                  return (
                    <div className="grid grid-cols-3 gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs font-mono tabular-nums dark:border-slate-800 dark:bg-slate-950">
                      <div>
                        <span className="block font-sans text-[10px] text-slate-500">Total</span>
                        <strong>{formatBRL(chosen.totalCents)}</strong>
                      </div>
                      <div>
                        <span className="block font-sans text-[10px] text-slate-500">Já Pago</span>
                        <strong className="text-emerald-600 dark:text-emerald-400">
                          {formatBRL(chosen.signalPaidCents)}
                        </strong>
                      </div>
                      <div>
                        <span className="block font-sans text-[10px] text-slate-500">Restante</span>
                        <strong className="text-amber-600 dark:text-amber-400">
                          {formatBRL(chosen.remainingCents)}
                        </strong>
                      </div>
                    </div>
                  );
                })()}

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Valor Recebido (R$)
                    </label>
                    <input
                      type="text"
                      required
                      value={customOrderPayAmountStr}
                      onChange={(e) => setCustomOrderPayAmountStr(e.target.value)}
                      className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm font-bold tabular-nums dark:border-slate-700 dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Forma de Recebimento
                    </label>
                    <select
                      value={customOrderPayMethod}
                      onChange={(e) =>
                        setCustomOrderPayMethod(
                          e.target.value as
                            | 'DINHEIRO'
                            | 'PIX'
                            | 'CARTAO_DEBITO'
                            | 'CARTAO_CREDITO'
                            | 'TRANSFERENCIA',
                        )
                      }
                      className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
                    >
                      <option value="PIX">Pix</option>
                      <option value="DINHEIRO">Dinheiro (Gaveta)</option>
                      <option value="CARTAO_DEBITO">Cartão de Débito</option>
                      <option value="CARTAO_CREDITO">Cartão de Crédito</option>
                      <option value="TRANSFERENCIA">Transferência</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Observação (opcional)
                  </label>
                  <input
                    type="text"
                    value={customOrderPayNotes}
                    onChange={(e) => setCustomOrderPayNotes(e.target.value)}
                    placeholder="Ex.: Retirada do arco no balcão"
                    className="min-h-[38px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
              </div>
            )}

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCustomOrderModalOpen(false)}
                className="min-h-[40px] rounded-xl border border-slate-300 px-4 text-xs font-bold dark:border-slate-700 cursor-pointer"
              >
                Fechar
              </button>
              {(bootstrap?.pendingCustomOrders?.length ?? 0) > 0 && (
                <button
                  type="submit"
                  disabled={settlingCustomOrder || !openSession}
                  className="min-h-[40px] rounded-xl bg-emerald-600 px-5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                >
                  {settlingCustomOrder ? 'Recebendo...' : 'Confirmar Recebimento'}
                </button>
              )}
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
