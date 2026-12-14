import {formatBRL} from './money.js';

export type ContractType = 'RENTAL' | 'CUSTOM_SALE';

export type ContractStatus =
  | 'DRAFT'
  | 'AWAITING_SIGNATURE'
  | 'ACTIVE'
  | 'COMPLETED'
  | 'CANCELLED';

export type ContractSignatureMethod = 'SCREEN_PAD' | 'LINK_TOKEN' | 'PHYSICAL_UPLOAD';

export type ContractClauseCategory =
  | 'CONSERVATION'
  | 'DAMAGES_REPLACEMENT'
  | 'LATE_FEE'
  | 'CANCELLATION_RESCHEDULE'
  | 'DEPOSIT_CAUCAO'
  | 'MISUSE'
  | 'JURISDICTION'
  | 'GENERAL';

export type ContractOriginType = 'RENTAL_QUOTE' | 'RENTAL_ORDER' | 'CUSTOM_ORDER' | 'DIRECT';

export const CONTRACT_LEGAL_REVIEW_NOTICE =
  'Aviso importante: o texto deste contrato é um modelo inicial e deve ser revisado por um advogado de sua confiança antes do uso definitivo.';

export const CONTRACT_TYPE_LABELS: Record<ContractType, string> = {
  RENTAL: 'Locação de Artigos e Kits de Decoração',
  CUSTOM_SALE: 'Encomenda Personalizada e Venda Parcelada',
};

export const CONTRACT_STATUS_META: Record<
  ContractStatus,
  {label: string; tone: 'neutral' | 'warning' | 'success' | 'info' | 'danger'}
> = {
  DRAFT: {label: 'Rascunho', tone: 'neutral'},
  AWAITING_SIGNATURE: {label: 'Aguardando assinatura', tone: 'warning'},
  ACTIVE: {label: 'Ativo / Assinado', tone: 'success'},
  COMPLETED: {label: 'Concluído', tone: 'info'},
  CANCELLED: {label: 'Cancelado / Distrato', tone: 'danger'},
};

export const CONTRACT_SIGNATURE_METHOD_LABELS: Record<ContractSignatureMethod, string> = {
  SCREEN_PAD: 'Assinatura na tela (balcão/tablet)',
  LINK_TOKEN: 'Assinatura via link e código de confirmação',
  PHYSICAL_UPLOAD: 'Upload de contrato físico assinado',
};

export const CONTRACT_CLAUSE_CATEGORY_LABELS: Record<ContractClauseCategory, string> = {
  CONSERVATION: 'Conservação e Cuidados',
  DAMAGES_REPLACEMENT: 'Danos, Avarias e Reposição',
  LATE_FEE: 'Multa e Juros por Atraso',
  CANCELLATION_RESCHEDULE: 'Cancelamento e Reagendamento',
  DEPOSIT_CAUCAO: 'Caução e Garantia',
  MISUSE: 'Proibição de Sublocação / Mau Uso',
  JURISDICTION: 'Foro e Disposições Gerais',
  GENERAL: 'Cláusula Geral',
};

export interface ContractVariableDefinition {
  key: string;
  placeholder: string;
  label: string;
  example: string;
}

export const CONTRACT_VARIABLE_CATALOG: ContractVariableDefinition[] = [
  {
    key: 'contrato.codigo',
    placeholder: '{{contrato.codigo}}',
    label: 'Código do contrato',
    example: 'CTR-000001',
  },
  {
    key: 'contrato.data_emissao',
    placeholder: '{{contrato.data_emissao}}',
    label: 'Data de emissão',
    example: '2026-10-15',
  },
  {
    key: 'cliente.nome',
    placeholder: '{{cliente.nome}}',
    label: 'Nome do cliente',
    example: 'Mariana Silva Eventos',
  },
  {
    key: 'cliente.cpf_cnpj',
    placeholder: '{{cliente.cpf_cnpj}}',
    label: 'CPF/CNPJ do cliente',
    example: '123.456.789-00',
  },
  {
    key: 'cliente.telefone',
    placeholder: '{{cliente.telefone}}',
    label: 'Telefone/WhatsApp do cliente',
    example: '(11) 99999-0000',
  },
  {
    key: 'cliente.endereco',
    placeholder: '{{cliente.endereco}}',
    label: 'Endereço do cliente / evento',
    example: 'Rua das Flores, 120 - Centro',
  },
  {
    key: 'itens',
    placeholder: '{{itens}}',
    label: 'Lista detalhada dos itens',
    example: '1x Kit Painel Redondo (R$ 450,00)',
  },
  {
    key: 'periodo',
    placeholder: '{{periodo}}',
    label: 'Período completo da locação/entrega',
    example: '18/10/2026 09:00 até 20/10/2026 18:00 (3 dias)',
  },
  {
    key: 'data_retirada',
    placeholder: '{{data_retirada}}',
    label: 'Data/hora de retirada ou entrega',
    example: '18/10/2026 às 09:00',
  },
  {
    key: 'data_devolucao',
    placeholder: '{{data_devolucao}}',
    label: 'Data/hora de devolução ou conclusão',
    example: '20/10/2026 às 18:00',
  },
  {
    key: 'valor_total',
    placeholder: '{{valor_total}}',
    label: 'Valor total contratado',
    example: 'R$ 850,00',
  },
  {
    key: 'caucao',
    placeholder: '{{caucao}}',
    label: 'Valor da caução / garantia',
    example: 'R$ 200,00',
  },
  {
    key: 'forma_pagamento',
    placeholder: '{{forma_pagamento}}',
    label: 'Forma e condições de pagamento',
    example: 'PIX (sinal de R$ 250,00 + 2x de R$ 300,00)',
  },
  {
    key: 'multa_atraso',
    placeholder: '{{multa_atraso}}',
    label: 'Regra / valor de multa por atraso',
    example: '20% da diária por dia de atraso + juros/multa financeira',
  },
  {
    key: 'empresa.razao_social',
    placeholder: '{{empresa.razao_social}}',
    label: 'Razão Social / Nome da ZiNC',
    example: 'ZiNC Decorações & Festas LTDA',
  },
  {
    key: 'empresa.cnpj',
    placeholder: '{{empresa.cnpj}}',
    label: 'CNPJ da ZiNC',
    example: '00.000.000/0001-00',
  },
  {
    key: 'empresa.endereco',
    placeholder: '{{empresa.endereco}}',
    label: 'Endereço da loja ZiNC',
    example: 'Av. Principal, 500 - Centro',
  },
  {
    key: 'empresa.responsavel_nome',
    placeholder: '{{empresa.responsavel_nome}}',
    label: 'Responsável legal da loja',
    example: 'Responsável ZiNC',
  },
  {
    key: 'empresa.responsavel_cpf',
    placeholder: '{{empresa.responsavel_cpf}}',
    label: 'CPF do responsável legal',
    example: '000.000.000-00',
  },
];

export interface InitialContractClauseSeed {
  code: string;
  title: string;
  category: ContractClauseCategory;
  body: string;
  sortOrder: number;
}

export const INITIAL_CONTRACT_CLAUSES: InitialContractClauseSeed[] = [
  {
    code: 'CLS-CONSERVACAO',
    title: 'Cláusula de Conservação, Limpeza e Manuseio',
    category: 'CONSERVATION',
    sortOrder: 10,
    body: 'O(A) CONTRATANTE obriga-se a zelar pela integridade, limpeza básica e proteção contra chuva, umidade excessiva, fogo, faíscas, cola quente, tintas ou fita adesiva incompatível em todas as peças locadas, devolvendo-as exatamente nas mesmas condições em que foram conferidas e retiradas conforme checklist.',
  },
  {
    code: 'CLS-AVARIAS',
    title: 'Cláusula de Danos, Avarias, Extravio e Valor de Reposição',
    category: 'DAMAGES_REPLACEMENT',
    sortOrder: 20,
    body: 'Em caso de dano reparável, mancha permanente, quebra parcial ou necessidade de higienização especial fora do padrão normal de uso, o(a) CONTRATANTE arcará com o custo integral do reparo ou restauração. Em caso de perda total, extravio ou dano irreparável, será cobrado o valor de reposição integral da peça vigente no catálogo da {{empresa.razao_social}}.',
  },
  {
    code: 'CLS-ATRASO',
    title: 'Cláusula de Multa por Atraso na Devolução',
    category: 'LATE_FEE',
    sortOrder: 30,
    body: 'A não devolução dos itens na data e horário limite estipulados ({{data_devolucao}}) sujeitará o(a) CONTRATANTE ao pagamento de multa diária de atraso conforme regra contratada ({{multa_atraso}}), sem prejuízo de perdas e danos caso o atraso comprometa reservas subsequentes de outros clientes da loja.',
  },
  {
    code: 'CLS-CANCELAMENTO',
    title: 'Cláusula de Cancelamento, Reagendamento e Distrato',
    category: 'CANCELLATION_RESCHEDULE',
    sortOrder: 40,
    body: 'O reagendamento de data está sujeito à disponibilidade prévia do acervo da ZiNC Decorações & Festas com aviso mínimo de 7 (sete) dias úteis de antecedência. Em caso de cancelamento ou distrato por iniciativa do(a) CONTRATANTE a menos de 7 dias da retirada ou entrega, o sinal pago será retido para cobertura de bloqueio de agenda e reserva do acervo.',
  },
  {
    code: 'CLS-CAUCAO',
    title: 'Cláusula de Caução e Garantia Financeira',
    category: 'DEPOSIT_CAUCAO',
    sortOrder: 50,
    body: 'A título de garantia caução para eventuais avarias, faltas ou atrasos, fica ajustado o valor de {{caucao}}, o qual será restituído ou baixado integralmente ao(à) CONTRATANTE após a conferência física completa de devolução na loja sem ressalvas, podendo ser abatido em caso de danos ou taxas apuradas.',
  },
  {
    code: 'CLS-MAU-USO',
    title: 'Cláusula de Proibição de Sublocação e Uso Exclusivo',
    category: 'MISUSE',
    sortOrder: 60,
    body: 'Os artigos e kits objeto deste contrato destinam-se exclusivamente ao evento declarado pelo(a) CONTRATANTE no endereço informado, sendo expressamente vedada a sublocação, empréstimo a terceiros, cessão ou alteração estrutural (perfuração, corte ou pintura) das peças sem autorização formal da loja.',
  },
  {
    code: 'CLS-FORO',
    title: 'Cláusula de Proteção de Dados (LGPD) e Foro',
    category: 'JURISDICTION',
    sortOrder: 70,
    body: 'Os dados pessoais informados serão utilizados estritamente para execução deste contrato, cobrança e controle operacional da ZiNC Decorações & Festas. As partes elegem o foro da comarca da sede da CONTRATADA para dirimir eventuais controvérsias oriundas deste instrumento.',
  },
];

export interface InitialContractTemplateSeed {
  code: string;
  name: string;
  contractType: ContractType;
  description: string;
  isDefault: boolean;
  body: string;
}

export const INITIAL_CONTRACT_TEMPLATES: InitialContractTemplateSeed[] = [
  {
    code: 'TPL-LOCACAO',
    name: 'Contrato de Locação de Artigos e Kits de Decoração',
    contractType: 'RENTAL',
    description:
      'Modelo padrão da ZiNC Decorações & Festas para locação de acervo, kits Pegue e Monte e serviços de montagem.',
    isDefault: true,
    body: [
      'CONTRATO DE LOCACAO DE ARTIGOS E KITS DE DECORACAO - {{contrato.codigo}}',
      '',
      'CONTRATADA: {{empresa.razao_social}}, inscrita no CNPJ sob nº {{empresa.cnpj}}, com sede em {{empresa.endereco}}, neste ato representada por {{empresa.responsavel_nome}} (CPF {{empresa.responsavel_cpf}}).',
      'CONTRATANTE: {{cliente.nome}}, inscrito(a) no CPF/CNPJ sob nº {{cliente.cpf_cnpj}}, telefone {{cliente.telefone}}, residente/local do evento em {{cliente.endereco}}.',
      '',
      '1. OBJETO DA LOCACAO',
      'A CONTRATADA loca ao(a) CONTRATANTE os seguintes artigos, kits e/ou servicos de decoracao de propriedade da ZiNC Decoracoes & Festas:',
      '{{itens}}',
      '',
      '2. PERIODO, RETIRADA E DEVOLUCAO',
      'Periodo contratado: {{periodo}}.',
      'Retirada/Entrega prevista: {{data_retirada}}.',
      'Devolucao prevista: {{data_devolucao}}.',
      '',
      '3. VALOR, CAUCAO E PAGAMENTO',
      'Valor total do contrato: {{valor_total}}.',
      'Caucao de garantia: {{caucao}}.',
      'Condicoes de pagamento: {{forma_pagamento}}.',
      '',
      '4. CONSERVACAO, LIMPEZA E CUIDADOS',
      'O(A) CONTRATANTE obriga-se a zelar pela integridade das pecas locadas, protegendo-as contra chuva, umidade, fogo, colas inadequadas e perfuracoes, devendo devolve-las nas condicoes do checklist de conferencia.',
      '',
      '5. AVARIAS, EXTRAVIO E MULTA POR ATRASO',
      'Em caso de dano reparavel sera cobrado o conserto; em caso de extravio ou perda total sera cobrado o valor de reposicao vigente de cada peca. O atraso na devolucao gera cobranca conforme regra: {{multa_atraso}}.',
      '',
      '6. CANCELAMENTO, REAGENDAMENTO E SUBLOCACAO',
      'E vedada a sublocacao ou cessao das pecas a terceiros. Cancelamentos e reagendamentos seguem as politicas de aviso previo e retencao de sinal da loja para cobertura de reserva de agenda.',
      '',
      '7. FORO E ASSINATURA',
      'Data de emissao: {{contrato.data_emissao}}. Fica eleito o foro da sede da CONTRATADA para dirimir quaisquer duvidas deste instrumento.',
    ].join('\n'),
  },
  {
    code: 'TPL-ENCOMENDA',
    name: 'Contrato de Encomenda Personalizada e Venda Parcelada',
    contractType: 'CUSTOM_SALE',
    description:
      'Modelo padrão da ZiNC Decorações & Festas para produção sob medida (arcos, painéis personalizados, lembrancinhas) e vendas parceladas.',
    isDefault: true,
    body: [
      'CONTRATO DE ENCOMENDA PERSONALIZADA E VENDA PARCELADA - {{contrato.codigo}}',
      '',
      'CONTRATADA: {{empresa.razao_social}}, CNPJ {{empresa.cnpj}}, endereco {{empresa.endereco}}, representada por {{empresa.responsavel_nome}} (CPF {{empresa.responsavel_cpf}}).',
      'CONTRATANTE: {{cliente.nome}}, CPF/CNPJ {{cliente.cpf_cnpj}}, telefone {{cliente.telefone}}, endereco {{cliente.endereco}}.',
      '',
      '1. OBJETO DA ENCOMENDA / VENDA',
      'Producao sob medida e/ou fornecimento dos seguintes itens personalizados pela ZiNC Decoracoes & Festas:',
      '{{itens}}',
      '',
      '2. PRAZOS DE PRODUCAO E ENTREGA',
      'Janela prevista de execucao/entrega: {{periodo}}.',
      'Entrega / Retirada agendada: {{data_retirada}}. Conclusao do evento / referencia: {{data_devolucao}}.',
      '',
      '3. PRECO E CONDICOES DE PARCELAMENTO',
      'Valor total: {{valor_total}}. Garantia/Sinal: {{caucao}}.',
      'Forma de pagamento e parcelas: {{forma_pagamento}}.',
      '',
      '4. APROVACAO DE ARTE E ALTERACOES',
      'Apos aprovacao do tema, paleta de cores e layout pelo(a) CONTRATANTE, alteracoes de ultima hora podem gerar custos adicionais de insumos e ajuste de prazo. Itens personalizados produzidos sob encomenda nao sao passiveis de devolucao por arrependimento apos inicio da confeccao.',
      '',
      '5. INADIMPLENCIA E CANCELAMENTO',
      'O atraso no pagamento de parcelas sujeita o saldo a multa/encargos financeiros ({{multa_atraso}}). Em caso de cancelamento com producao iniciada, serao retidos os valores correspondentes aos materiais adquiridos e mao de obra ja executada.',
      '',
      '6. DISPOSICOES GERAIS',
      'Emitido em {{contrato.data_emissao}}. As partes assinam de comum acordo em via digital ou fisica.',
    ].join('\n'),
  },
];

export interface ContractTemplateVariables {
  'contrato.codigo'?: string;
  'contrato.data_emissao'?: string;
  'cliente.nome'?: string;
  'cliente.cpf_cnpj'?: string;
  'cliente.telefone'?: string;
  'cliente.endereco'?: string;
  itens?: string;
  periodo?: string;
  data_retirada?: string;
  data_devolucao?: string;
  valor_total?: string;
  caucao?: string;
  forma_pagamento?: string;
  multa_atraso?: string;
  'empresa.razao_social'?: string;
  'empresa.nome_fantasia'?: string;
  'empresa.cnpj'?: string;
  'empresa.endereco'?: string;
  'empresa.responsavel_nome'?: string;
  'empresa.responsavel_cpf'?: string;
  [key: string]: string | undefined;
}

export function interpolateContractTemplate(
  templateBody: string,
  variables: ContractTemplateVariables,
): string {
  const normalizedMap = new Map<string, string>();
  for (const [k, v] of Object.entries(variables)) {
    normalizedMap.set(k.trim().toLowerCase(), v ?? '');
  }

  return templateBody.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_full, rawKey: string) => {
    const key = rawKey.trim().toLowerCase();
    const resolved = normalizedMap.get(key);
    if (resolved === undefined || resolved === '') {
      return '-';
    }
    return resolved;
  });
}

export function formatContractItemsBlock(
  items: Array<{
    code: string;
    name: string;
    quantity: number;
    days?: number;
    totalCents: number;
    replacementValueCents?: number;
  }>,
): string {
  if (items.length === 0) {
    return '- Nenhum item listado.';
  }
  return items
    .map((item) => {
      const daysPart = item.days && item.days > 1 ? ` · ${item.days} dia(s)` : '';
      const replPart =
        item.replacementValueCents && item.replacementValueCents > 0
          ? ` (reposicao unit.: ${formatBRL(item.replacementValueCents)})`
          : '';
      return `- ${item.quantity}x [${item.code}] ${item.name}${daysPart} — ${formatBRL(item.totalCents)}${replPart}`;
    })
    .join('\n');
}

export function buildWhatsAppContractSignUrl(params: {
  phone?: string | null;
  customerName: string;
  companyName: string;
  contractCode: string;
  signUrl: string;
  confirmationCode: string;
}): string {
  const lines = [
    `Olá, ${params.customerName}!`,
    `Segue o contrato *${params.contractCode}* da *${params.companyName}* para sua conferência e assinatura digital:`,
    `Link: ${params.signUrl}`,
    `Código de confirmação: *${params.confirmationCode}*`,
    `Qualquer dúvida, estamos à disposição!`,
  ];
  const encoded = encodeURIComponent(lines.join('\n'));
  const digits = (params.phone ?? '').replace(/\D/g, '');
  const withCountry =
    digits.length >= 10 && digits.length <= 11 ? `55${digits}` : digits;
  return withCountry ? `https://wa.me/${withCountry}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}
