import {lazy, Suspense} from 'react';
import {PageHeader, SectionCard, Skeleton} from '../components/ui/index.js';

const LazyChartsShowcase = lazy(() => import('../components/ChartsShowcaseSection.js'));

export function PainelIndicadoresPage() {
  return (
    <div className="space-y-8">
      <PageHeader
        kicker="Agenda e Relatórios · Kit de Gráficos 2D"
        title="Painel de Indicadores"
        subtitle="Visualização de gráficos 2D carregados sob demanda com alternância para tabela e exportação em imagem PNG."
      />

      <SectionCard
        title="Modo demonstrativo do layout de gráficos"
        description="Os dados exibidos abaixo são apenas exemplos visuais do kit de gráficos da Etapa 2. Os números reais serão alimentados a partir das vendas, locações e encomendas nas próximas etapas."
      >
        <Suspense
          fallback={
            <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
              <Skeleton className="h-72 w-full" />
              <Skeleton className="h-72 w-full" />
            </div>
          }
        >
          <LazyChartsShowcase />
        </Suspense>
      </SectionCard>
    </div>
  );
}
