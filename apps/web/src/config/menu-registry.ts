import {
  BarChart3,
  Boxes,
  Briefcase,
  Building,
  Building2,
  CalendarCheck,
  CalendarDays,
  ClipboardList,
  Compass,
  CreditCard,
  FileSignature,
  FileText,
  FolderKanban,
  HardDrive,
  HelpCircle,
  Home,
  Landmark,
  Layers,
  Monitor,
  Package,
  Palette,
  Receipt,
  Settings,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  Truck,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';

export type MenuGroupId =
  | 'inicio'
  | 'pdv'
  | 'comercial'
  | 'acervo'
  | 'operacao'
  | 'financeiro'
  | 'agenda'
  | 'administracao';

export type MenuBadgeKey = 'todayPickupsReturns' | 'overdueReturns' | 'pendingApprovals';

export interface MenuGroupMeta {
  id: MenuGroupId;
  label: string;
  route: string;
  icon: LucideIcon;
  description: string;
  order: number;
  badgeKeys?: MenuBadgeKey[];
}

export interface MenuEntry {
  id: string;
  label: string;
  tabLabel: string;
  group: MenuGroupId;
  route: string;
  icon: LucideIcon;
  permission: string;
  description: string;
  keywords: string[];
  stageLabel: string;
  badgeKey?: MenuBadgeKey;
}

/**
 * Exatamente 8 itens principais no menu lateral (aberto e recolhido),
 * cada um com ícone exclusivo e distinto para evitar repetições visuais.
 */
export const MENU_GROUPS: MenuGroupMeta[] = [
  {
    id: 'inicio',
    label: 'Início',
    route: '/',
    icon: Home,
    description: 'Visão rápida do dia na loja e guia para encontrar qualquer função.',
    order: 1,
  },
  {
    id: 'pdv',
    label: 'Caixa PDV',
    route: '/pdv',
    icon: ShoppingCart,
    description: 'Atendimento rápido no balcão para vendas, orçamentos e locações.',
    order: 2,
  },
  {
    id: 'comercial',
    label: 'Clientes e Comercial',
    route: '/comercial',
    icon: Users,
    description: 'Clientes, orçamentos, contratos de locação/encomenda e funil de vendas.',
    order: 3,
  },
  {
    id: 'acervo',
    label: 'Acervo e Estoque',
    route: '/acervo',
    icon: Package,
    description: 'Produtos de venda, peças físicas de locação, kits, compras e patrimônio.',
    order: 4,
  },
  {
    id: 'operacao',
    label: 'Operação',
    route: '/operacao',
    icon: Truck,
    description: 'Locações em andamento, encomendas sob medida, entregas e montagem.',
    order: 5,
    badgeKeys: ['overdueReturns', 'todayPickupsReturns'],
  },
  {
    id: 'financeiro',
    label: 'Financeiro',
    route: '/financeiro',
    icon: Wallet,
    description: 'Contas a receber/pagar, fluxo de caixa, Pix, maquininhas e DRE.',
    order: 6,
  },
  {
    id: 'agenda',
    label: 'Agenda e Relatórios',
    route: '/agenda-relatorios',
    icon: CalendarDays,
    description: 'Calendário de retiradas/devoluções, indicadores da loja e aprovações.',
    order: 7,
    badgeKeys: ['pendingApprovals'],
  },
  {
    id: 'administracao',
    label: 'Administração',
    route: '/administracao',
    icon: Settings,
    description: 'Dados da empresa, equipe e perfis, diagnóstico, backups e Design System.',
    order: 8,
  },
];

export const MENU_REGISTRY: MenuEntry[] = [
  // 1. Início
  {
    id: 'home',
    label: 'Hoje na Loja',
    tabLabel: 'Hoje na Loja',
    group: 'inicio',
    route: '/',
    icon: Home,
    permission: 'dashboard:view',
    description: 'Painel inicial com atalhos rápidos, favoritos e resumo operacional da loja.',
    keywords: ['inicio', 'painel', 'hoje', 'atalhos', 'favoritos', 'resumo'],
    stageLabel: 'Etapa 2',
  },
  {
    id: 'onde-fica',
    label: 'Onde fica cada função?',
    tabLabel: 'Onde fica cada função?',
    group: 'inicio',
    route: '/ajuda/onde-fica',
    icon: HelpCircle,
    permission: 'dashboard:view',
    description: 'Índice pesquisável de todas as telas e tour guiado por perfil de trabalho.',
    keywords: ['ajuda', 'procurar', 'onde fica', 'guia', 'tour', 'menu', 'funcoes'],
    stageLabel: 'Etapa 2',
  },

  // 2. Caixa PDV
  {
    id: 'pdv-caixa',
    label: 'Abrir Caixa PDV',
    tabLabel: 'Caixa PDV',
    group: 'pdv',
    route: '/pdv',
    icon: ShoppingCart,
    permission: 'pos:operate',
    description: 'Caixa estilo supermercado para vendas rápidas, orçamentos e locação no balcão.',
    keywords: ['caixa', 'pdv', 'vender', 'balcao', 'codigo de barras', 'troco', 'frente de caixa'],
    stageLabel: 'Etapa 11',
  },
  {
    id: 'pdv-orcamentos',
    label: 'Central Comercial',
    tabLabel: 'Central Comercial',
    group: 'pdv',
    route: '/comercial/central',
    icon: ClipboardList,
    permission: 'sales:view',
    description: 'Visão única de orçamentos, reservas, locações e encomendas prontos para converter.',
    keywords: ['central', 'orcamento', 'converter', 'pedido', 'reserva', 'vendas'],
    stageLabel: 'Etapa 9',
  },

  // 3. Clientes e Comercial
  {
    id: 'clientes',
    label: 'Clientes',
    tabLabel: 'Clientes',
    group: 'comercial',
    route: '/clientes',
    icon: Users,
    permission: 'customers:view',
    description: 'Cadastro de pessoas físicas e jurídicas, telefones WhatsApp, endereços e histórico.',
    keywords: ['clientes', 'cpf', 'cnpj', 'whatsapp', 'endereco', 'limite', 'historico', 'importacao', 'anexos'],
    stageLabel: 'Etapa 5',
  },
  {
    id: 'fornecedores',
    label: 'Fornecedores',
    tabLabel: 'Fornecedores',
    group: 'comercial',
    route: '/fornecedores',
    icon: Building,
    permission: 'suppliers:view',
    description: 'Atacadistas de balões, descartáveis, fabricantes de painéis, avaliação e condições de pagamento.',
    keywords: ['fornecedores', 'atacadista', 'baloes', 'descartaveis', 'fabricante', 'cnpj', 'importacao'],
    stageLabel: 'Etapa 5',
  },
  {
    id: 'equipe-comissoes',
    label: 'Equipe e Comissões',
    tabLabel: 'Equipe e Comissões',
    group: 'comercial',
    route: '/equipe',
    icon: Briefcase,
    permission: 'staff:view',
    description: 'Decoradores, montadores, motoristas, diárias (CLT/MEI/Diarista), disponibilidade e comissões.',
    keywords: ['equipe', 'montadores', 'decorador', 'motorista', 'diaria', 'comissao', 'vendedores'],
    stageLabel: 'Etapa 5',
  },
  {
    id: 'orcamentos',
    label: 'Orçamentos',
    tabLabel: 'Orçamentos',
    group: 'comercial',
    route: '/orcamentos',
    icon: FileText,
    permission: 'quotes:view',
    description: 'Propostas de venda e locação em PDF ou WhatsApp sem bloquear o acervo.',
    keywords: ['orcamento', 'proposta', 'pdf', 'whatsapp', 'aprovacao'],
    stageLabel: 'Etapa 9',
  },
  {
    id: 'contratos',
    label: 'Contratos',
    tabLabel: 'Contratos',
    group: 'comercial',
    route: '/contratos',
    icon: FileSignature,
    permission: 'contracts:view',
    description: 'Modelos com variáveis da ZiNC, assinatura digital na tela e aditivos.',
    keywords: ['contrato', 'assinatura', 'clausula', 'aditivo', 'pdf', 'caucao'],
    stageLabel: 'Etapa 10',
  },
  {
    id: 'crm-leads',
    label: 'CRM e Funil de Vendas',
    tabLabel: 'CRM e Funil',
    group: 'comercial',
    route: '/crm',
    icon: Compass,
    permission: 'crm:view',
    description: 'Kanban de contatos do Instagram/WhatsApp, follow-up, cupons e fidelidade.',
    keywords: ['crm', 'leads', 'funil', 'kanban', 'instagram', 'fidelidade', 'cupom'],
    stageLabel: 'Etapa 15',
  },

  // 4. Acervo e Estoque
  {
    id: 'produtos-venda',
    label: 'Produtos de Venda',
    tabLabel: 'Produtos de Venda',
    group: 'acervo',
    route: '/catalogo/produtos',
    icon: Package,
    permission: 'catalog:view',
    description: 'Artigos de festa, descartáveis, balões, velas e variações com código de barras.',
    keywords: ['produtos', 'venda', 'baloes', 'descartaveis', 'sku', 'etiqueta', 'preco'],
    stageLabel: 'Etapa 6',
  },
  {
    id: 'acervo-locacao',
    label: 'Acervo de Locação',
    tabLabel: 'Acervo de Locação',
    group: 'acervo',
    route: '/catalogo/acervo',
    icon: Sparkles,
    permission: 'rentals:catalog',
    description: 'Peças físicas, painéis, cilindros, código patrimonial com QR Code e valor de reposição.',
    keywords: ['acervo', 'locacao', 'aluguel', 'pecas', 'painel', 'cilindro', 'qr code', 'patrimonio'],
    stageLabel: 'Etapa 6',
  },
  {
    id: 'kits-pegue-monte',
    label: 'Kits Pegue e Monte',
    tabLabel: 'Kits',
    group: 'acervo',
    route: '/catalogo/kits',
    icon: Layers,
    permission: 'catalog:view',
    description: 'Combos por tema com verificação automática de disponibilidade de todas as peças.',
    keywords: ['kit', 'combo', 'pegue e monte', 'tema', 'pacote'],
    stageLabel: 'Etapa 6',
  },
  {
    id: 'servicos-decoracao',
    label: 'Serviços da Loja',
    tabLabel: 'Serviços',
    group: 'acervo',
    route: '/catalogo/servicos',
    icon: ClipboardList,
    permission: 'catalog:view',
    description: 'Montagem no local, desmontagem, frete por bairro/km e consultoria de decorador.',
    keywords: ['servico', 'montagem', 'desmontagem', 'frete', 'consultoria', 'decorador'],
    stageLabel: 'Etapa 6',
  },
  {
    id: 'catalogo-visual',
    label: 'Catálogo Visual para Atendimento',
    tabLabel: 'Catálogo Visual',
    group: 'acervo',
    route: '/catalogo/visual',
    icon: Palette,
    permission: 'catalog:view',
    description: 'Vitrine limpa por tema, cor e personagem para mostrar ao cliente no balcão ou tablet.',
    keywords: ['catalogo visual', 'vitrine', 'tema', 'cor', 'personagem', 'atendimento', 'tablet'],
    stageLabel: 'Etapa 6',
  },
  {
    id: 'estoque-compras',
    label: 'Estoque e Compras',
    tabLabel: 'Estoque',
    group: 'acervo',
    route: '/estoque',
    icon: Boxes,
    permission: 'inventory:view',
    description: 'Movimentações, fornecedores, pedidos de compra, validade e contagem de estoque.',
    keywords: ['estoque', 'compra', 'fornecedor', 'inventario', 'xml', 'validade', 'reposicao'],
    stageLabel: 'Etapa 8',
  },
  {
    id: 'patrimonio-loja',
    label: 'Patrimônio da Loja',
    tabLabel: 'Patrimônio',
    group: 'acervo',
    route: '/patrimonio',
    icon: Monitor,
    permission: 'assets:view',
    description: 'Bens de uso próprio (computadores, impressoras, veículos) e depreciação.',
    keywords: ['patrimonio', 'bens', 'computador', 'impressora', 'depreciacao', 'inventario'],
    stageLabel: 'Etapa 8',
  },

  // 5. Operação
  {
    id: 'locacoes',
    label: 'Locações e Devoluções',
    tabLabel: 'Locações',
    group: 'operacao',
    route: '/locacoes',
    icon: CalendarCheck,
    permission: 'rentals:view',
    description: 'Reservas, retiradas, conferência de devolução, avarias, multas e manutenção.',
    keywords: ['locacao', 'aluguel', 'devolucao', 'retirada', 'conferencia', 'avaria', 'atraso'],
    stageLabel: 'Etapa 9',
    badgeKey: 'overdueReturns',
  },
  {
    id: 'encomendas',
    label: 'Encomendas Sob Medida',
    tabLabel: 'Encomendas',
    group: 'operacao',
    route: '/encomendas',
    icon: FolderKanban,
    permission: 'orders:view',
    description: 'Kanban de arcos de balões, painéis personalizados, materiais consumíveis e prazos.',
    keywords: ['encomenda', 'arco de baloes', 'painel personalizado', 'producao', 'kanban'],
    stageLabel: 'Etapa 12',
  },
  {
    id: 'logistica-entregas',
    label: 'Entregas e Montagem',
    tabLabel: 'Entregas',
    group: 'operacao',
    route: '/logistica',
    icon: Truck,
    permission: 'logistics:view',
    description: 'Agenda de entregas/retiradas, veículos da loja, escalas de montadores e comprovante.',
    keywords: ['entrega', 'frete', 'montagem', 'motorista', 'veiculo', 'escala', 'rota'],
    stageLabel: 'Etapa 16',
    badgeKey: 'todayPickupsReturns',
  },

  // 6. Financeiro
  {
    id: 'financeiro-fluxo',
    label: 'Contas e Fluxo',
    tabLabel: 'Contas e Fluxo',
    group: 'financeiro',
    route: '/financeiro/fluxo',
    icon: Wallet,
    permission: 'finance:view',
    description: 'Visão de entradas, saídas, saldos das contas bancárias/caixas e conciliação.',
    keywords: ['financeiro', 'fluxo de caixa', 'saldo', 'banco', 'extrato', 'conciliacao'],
    stageLabel: 'Etapa 7',
  },
  {
    id: 'contas-receber-pagar',
    label: 'Receber e Pagar',
    tabLabel: 'Receber/Pagar',
    group: 'financeiro',
    route: '/financeiro/contas',
    icon: Receipt,
    permission: 'finance:view',
    description: 'Parcelas, juros e multa, baixas parciais, comprovantes anexados e despesas.',
    keywords: ['contas a receber', 'contas a pagar', 'parcela', 'juros', 'multa', 'despesa', 'inadimplente'],
    stageLabel: 'Etapa 7',
  },
  {
    id: 'maquininhas-pix',
    label: 'Pix e Maquininhas',
    tabLabel: 'Pix/Maquininhas',
    group: 'financeiro',
    route: '/financeiro/pagamentos',
    icon: CreditCard,
    permission: 'payments:manage',
    description: 'Cadastro de maquininhas (SumUp e outras), taxas, Pix BR Code e notas fiscais.',
    keywords: ['pix', 'cartao', 'maquininha', 'sumup', 'mercado pago', 'nfce', 'nota fiscal'],
    stageLabel: 'Etapa 13',
  },
  {
    id: 'relatorios-financeiros',
    label: 'DRE e Payback do Acervo',
    tabLabel: 'DRE/Payback',
    group: 'financeiro',
    route: '/financeiro/relatorios',
    icon: Landmark,
    permission: 'finance:reports',
    description: 'DRE por categoria, comissões, fechamento mensal e retorno financeiro por peça.',
    keywords: ['dre', 'payback', 'lucro', 'comissao', 'balancete', 'fechamento mensal'],
    stageLabel: 'Etapa 14',
  },

  // 7. Agenda e Relatórios
  {
    id: 'agenda-loja',
    label: 'Agenda e Linha do Tempo',
    tabLabel: 'Agenda',
    group: 'agenda',
    route: '/agenda',
    icon: CalendarDays,
    permission: 'agenda:view',
    description: 'Calendário de retiradas, montagens, devoluções e disponibilidade por peça.',
    keywords: ['agenda', 'calendario', 'gantt', 'disponibilidade', 'retiradas', 'devolucoes'],
    stageLabel: 'Etapa 9',
  },
  {
    id: 'painel-dono',
    label: 'Painel de Indicadores',
    tabLabel: 'Indicadores',
    group: 'agenda',
    route: '/relatorios/painel',
    icon: BarChart3,
    permission: 'reports:view',
    description: 'Gráficos 2D de faturamento, comparativos, ocupação do acervo e aprovações.',
    keywords: ['indicadores', 'graficos', 'painel do dono', 'aprovacoes', 'meta', 'ranking'],
    stageLabel: 'Etapa 2 / 17',
    badgeKey: 'pendingApprovals',
  },

  // 8. Administração
  {
    id: 'dados-empresa',
    label: 'Dados da Empresa',
    tabLabel: 'Empresa',
    group: 'administracao',
    route: '/admin/empresa',
    icon: Building2,
    permission: 'admin:company',
    description: 'Cadastro exclusivo da ZiNC Decorações & Festas (CNPJ, endereço, logo e chave Pix).',
    keywords: ['empresa', 'cnpj', 'razao social', 'logo', 'pix', 'cadastro'],
    stageLabel: 'Etapa 3',
  },
  {
    id: 'equipe-permissoes',
    label: 'Funcionários e Perfis',
    tabLabel: 'Perfis',
    group: 'administracao',
    route: '/admin/usuarios',
    icon: ShieldCheck,
    permission: 'admin:users',
    description: 'Funcionários, logins individuais, perfis de acesso, PIN do PDV e auditoria.',
    keywords: ['usuarios', 'funcionarios', 'perfis', 'permissoes', 'auditoria', 'senha', 'pin'],
    stageLabel: 'Etapa 3',
  },
  {
    id: 'sistema-diagnostico',
    label: 'Sistema, Rede e Diagnóstico',
    tabLabel: 'Diagnóstico',
    group: 'administracao',
    route: '/configuracoes/sistema',
    icon: Settings,
    permission: 'admin:settings',
    description: 'Status do servidor SQLite, modo Servidor/Cliente, testador base e suporte.',
    keywords: ['sistema', 'servidor', 'cliente', 'diagnostico', 'erro', 'copiar para ia', 'rede'],
    stageLabel: 'Etapa 1 / 4',
  },
  {
    id: 'backup-seguranca',
    label: 'Backup e Segurança',
    tabLabel: 'Backup',
    group: 'administracao',
    route: '/admin/backup',
    icon: HardDrive,
    permission: 'admin:backup',
    description: 'Backup diário automático, restauração guiada, atualizações e ferramentas LGPD.',
    keywords: ['backup', 'restaurar', 'lgpd', 'seguranca', 'atualizacao'],
    stageLabel: 'Etapa 19',
  },
  {
    id: 'design-system',
    label: 'Design System ZiNC',
    tabLabel: 'Design System',
    group: 'administracao',
    route: '/design-system',
    icon: Palette,
    permission: 'admin:settings',
    description: 'Biblioteca visual de componentes reutilizáveis, acessibilidade e gráficos 2D.',
    keywords: ['design system', 'componentes', 'graficos', 'cores', 'paleta', 'botoes'],
    stageLabel: 'Etapa 2',
  },
];

export interface RoleTourProfile {
  id: string;
  title: string;
  summary: string;
  allowedPermissions: string[] | '*';
  recommendedMenuIds: string[];
}

export const ROLE_TOURS: RoleTourProfile[] = [
  {
    id: 'dono',
    title: 'Dono / Administrador',
    summary: 'Acesso completo à loja, configurações da ZiNC, aprovações, financeiro e backups.',
    allowedPermissions: '*',
    recommendedMenuIds: [
      'dados-empresa',
      'equipe-permissoes',
      'painel-dono',
      'pdv-caixa',
      'backup-seguranca',
    ],
  },
  {
    id: 'caixa',
    title: 'Operador de Caixa (PDV)',
    summary: 'Foco em abertura/fechamento de caixa, vendas rápidas, orçamentos e devoluções no balcão.',
    allowedPermissions: [
      'dashboard:view',
      'pos:operate',
      'sales:view',
      'customers:view',
      'quotes:view',
      'rentals:view',
    ],
    recommendedMenuIds: ['pdv-caixa', 'clientes', 'orcamentos', 'locacoes'],
  },
  {
    id: 'vendedor',
    title: 'Vendedor / Atendimento',
    summary: 'Atendimento de clientes, leads do WhatsApp/Instagram, orçamentos, contratos e encomendas.',
    allowedPermissions: [
      'dashboard:view',
      'sales:view',
      'customers:view',
      'quotes:view',
      'contracts:view',
      'crm:view',
      'catalog:view',
      'rentals:catalog',
      'rentals:view',
      'orders:view',
      'agenda:view',
    ],
    recommendedMenuIds: ['crm-leads', 'orcamentos', 'contratos', 'encomendas', 'acervo-locacao'],
  },
  {
    id: 'estoquista',
    title: 'Estoquista / Acervo',
    summary: 'Conferência de peças de locação, manutenção, produtos de venda, compras e patrimônio.',
    allowedPermissions: [
      'dashboard:view',
      'catalog:view',
      'rentals:catalog',
      'inventory:view',
      'assets:view',
      'rentals:view',
      'agenda:view',
    ],
    recommendedMenuIds: [
      'acervo-locacao',
      'produtos-venda',
      'kits-pegue-monte',
      'estoque-compras',
      'fornecedores',
      'patrimonio-loja',
    ],
  },
  {
    id: 'logistica',
    title: 'Montagem e Logística',
    summary: 'Agenda de entregas e retiradas, escalas de montagem e produção de encomendas.',
    allowedPermissions: ['dashboard:view', 'logistics:view', 'orders:view', 'rentals:view', 'agenda:view'],
    recommendedMenuIds: ['logistica-entregas', 'encomendas', 'locacoes', 'agenda-loja'],
  },
];

export function filterMenuForProfile(profileId: string): MenuEntry[] {
  const profile = ROLE_TOURS.find((p) => p.id === profileId);
  if (!profile || profile.allowedPermissions === '*') {
    return MENU_REGISTRY;
  }
  const allowed = new Set(profile.allowedPermissions);
  return MENU_REGISTRY.filter((entry) => allowed.has(entry.permission));
}

export function filterMenuForPermissions(
  permissions: string[],
  isOwner = false,
): MenuEntry[] {
  if (isOwner) return MENU_REGISTRY;
  const allowed = new Set(permissions);
  return MENU_REGISTRY.filter((entry) => allowed.has(entry.permission));
}

export function getPrimaryNavigationForPermissions(
  permissions: string[],
  isOwner = false,
): Array<{
  group: MenuGroupMeta;
  tabs: MenuEntry[];
}> {
  const allowedEntries = filterMenuForPermissions(permissions, isOwner);
  return [...MENU_GROUPS]
    .sort((a, b) => a.order - b.order)
    .map((group) => ({
      group,
      tabs: allowedEntries.filter((entry) => entry.group === group.id),
    }))
    .filter((section) => section.tabs.length > 0);
}

export function getPrimaryNavigationForProfile(profileId: string): Array<{
  group: MenuGroupMeta;
  tabs: MenuEntry[];
}> {
  const allowedEntries = filterMenuForProfile(profileId);
  return [...MENU_GROUPS]
    .sort((a, b) => a.order - b.order)
    .map((group) => ({
      group,
      tabs: allowedEntries.filter((entry) => entry.group === group.id),
    }))
    .filter((section) => section.tabs.length > 0);
}

export function getGroupById(groupId: MenuGroupId): MenuGroupMeta {
  return MENU_GROUPS.find((g) => g.id === groupId) ?? MENU_GROUPS[0]!;
}

export function searchMenuRegistry(query: string, entries: MenuEntry[] = MENU_REGISTRY): MenuEntry[] {
  const term = query.trim().toLowerCase();
  if (!term) return entries;
  return entries.filter((item) => {
    const groupLabel = getGroupById(item.group).label.toLowerCase();
    return (
      item.label.toLowerCase().includes(term) ||
      item.tabLabel.toLowerCase().includes(term) ||
      groupLabel.includes(term) ||
      item.description.toLowerCase().includes(term) ||
      item.route.toLowerCase().includes(term) ||
      item.keywords.some((kw) => kw.toLowerCase().includes(term))
    );
  });
}
