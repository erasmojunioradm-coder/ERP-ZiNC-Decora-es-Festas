import {ShoppingCart, Sparkles} from 'lucide-react';
import {useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {
  CustomerQuickSearch,
  type QuickCustomerResult,
} from '../components/people/CustomerQuickSearch.js';
import {PageHeader, SectionCard} from '../components/ui/index.js';

export function PosQuickCustomerPreviewPage() {
  const navigate = useNavigate();
  const [selectedCustomer, setSelectedCustomer] = useState<QuickCustomerResult | null>(null);

  return (
    <div className="w-full min-w-0 space-y-4">
      <PageHeader
        kicker="Caixa PDV"
        title="Frente de Caixa — Identificação Rápida de Cliente"
        subtitle="A busca rápida de cliente por nome, telefone ou CPF/CNPJ já está integrada ao Caixa PDV com alertas de inadimplência e avarias. O lançamento completo de vendas e recebimentos será ativado na Etapa 11."
      />

      <SectionCard
        title="1. Selecionar Cliente no Balcão"
        description="Digite o nome, telefone WhatsApp ou documento para identificar o cliente instantaneamente."
      >
        <CustomerQuickSearch
          selectedCustomer={selectedCustomer}
          onSelectCustomer={(customer) => setSelectedCustomer(customer)}
          onOpenNewCustomer={() => navigate('/clientes')}
        />
      </SectionCard>

      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-violet-200 bg-violet-50/60 p-4 text-xs text-violet-950 dark:border-violet-900 dark:bg-violet-950/30 dark:text-violet-200">
        <ShoppingCart className="h-5 w-5 shrink-0 text-violet-600" />
        <div className="flex-1">
          <p className="font-bold">Caixa PDV estilo supermercado (Etapa 11)</p>
          <p className="mt-0.5 text-slate-600 dark:text-slate-300">
            Aqui ficarão a leitura de código de barras, atalhos de teclado (F2–F12), carrinho com
            venda + locação + encomenda, Pix QR Code, maquininhas e emissão de comprovante.
          </p>
        </div>
        <span className="inline-flex items-center gap-1 rounded-xl bg-white px-3 py-1.5 font-bold text-violet-700 shadow-2xs dark:bg-slate-900 dark:text-violet-300">
          <Sparkles className="h-3.5 w-3.5" />
          Busca rápida ativa
        </span>
      </div>
    </div>
  );
}
