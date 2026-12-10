import {formatBRL} from '@zinc/shared';
import {
  AreaChart2D,
  BarChart2D,
  DonutChart2D,
  GoalGaugeChart2D,
  HorizontalRankingChart2D,
  LineChart2D,
  SparklineChart2D,
  StackedColumnChart2D,
} from '../charts/index.js';
import {SectionCard} from '../components/ui/index.js';

const SAMPLE_WEEKLY_BARS = [
  {label: 'Seg', value: 145000},
  {label: 'Ter', value: 189000},
  {label: 'Qua', value: 162000},
  {label: 'Qui', value: 234000},
  {label: 'Sex', value: 389000},
  {label: 'Sáb', value: 512000},
];

const SAMPLE_STACKED = [
  {label: 'Jul', values: {vendas: 420000, locacoes: 580000, encomendas: 260000}},
  {label: 'Ago', values: {vendas: 460000, locacoes: 620000, encomendas: 310000}},
  {label: 'Set', values: {vendas: 510000, locacoes: 690000, encomendas: 340000}},
  {label: 'Out', values: {vendas: 590000, locacoes: 740000, encomendas: 410000}},
];

const SAMPLE_DONUT = [
  {label: 'Locações de Acervo e Kits', value: 740000},
  {label: 'Vendas no Caixa PDV', value: 590000},
  {label: 'Encomendas de Balões', value: 410000},
  {label: 'Frete e Montagem', value: 160000},
];

const SAMPLE_TREND = [
  {label: 'Jan', value: 1120000},
  {label: 'Fev', value: 1240000},
  {label: 'Mar', value: 1380000},
  {label: 'Abr', value: 1310000},
  {label: 'Mai', value: 1590000},
  {label: 'Jun', value: 1740000},
];

const SAMPLE_RANKING = [
  {label: 'Kit Pegue e Monte Boho', value: 28},
  {label: 'Painel Redondo 1,5m', value: 24},
  {label: 'Arco Orgânico 3m', value: 19},
  {label: 'Trio Cilindros Brancos', value: 17},
  {label: 'Mesa Cavalete Madeira', value: 12},
];

export default function ChartsShowcaseSection() {
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <BarChart2D
          title="1. Gráfico de Barras — Movimento da Semana (Exemplo)"
          subtitle="Passe o mouse para destacar ou alterne para tabela"
          data={SAMPLE_WEEKLY_BARS}
          valueFormatter={(v) => formatBRL(v)}
          fileName="exemplo-barras-semana.png"
        />

        <StackedColumnChart2D
          title="2. Colunas Empilhadas — Vendas x Locações x Encomendas"
          subtitle="Composição mensal exclusiva da ZiNC Decorações & Festas"
          data={SAMPLE_STACKED}
          series={[
            {key: 'vendas', label: 'Vendas Loja', color: '#7C3AED'},
            {key: 'locacoes', label: 'Locações', color: '#EC4899'},
            {key: 'encomendas', label: 'Encomendas', color: '#0EA5E9'},
          ]}
          valueFormatter={(v) => formatBRL(v)}
          fileName="exemplo-colunas-empilhadas.png"
        />

        <DonutChart2D
          title="3. Rosca — Participação por Operação"
          subtitle="Distribuição percentual da receita"
          data={SAMPLE_DONUT}
          variant="donut"
          valueFormatter={(v) => formatBRL(v)}
          fileName="exemplo-rosca.png"
        />

        <DonutChart2D
          title="4. Pizza — Participação por Operação"
          subtitle="Mesmo componente com variante em pizza fechada"
          data={SAMPLE_DONUT}
          variant="pie"
          valueFormatter={(v) => formatBRL(v)}
          fileName="exemplo-pizza.png"
        />

        <LineChart2D
          title="5. Linhas — Evolução Semestral"
          subtitle="Série temporal com marcadores interativos"
          data={SAMPLE_TREND}
          valueFormatter={(v) => formatBRL(v)}
          fileName="exemplo-linhas.png"
        />

        <AreaChart2D
          title="6. Área com Gradiente — Evolução Semestral"
          subtitle="Área preenchida com gradiente violeta e rosa"
          data={SAMPLE_TREND}
          valueFormatter={(v) => formatBRL(v)}
          fileName="exemplo-area.png"
        />

        <HorizontalRankingChart2D
          title="7. Ranking Horizontal — Peças Mais Alugadas"
          subtitle="Quantidade de locações no mês (exemplo)"
          data={SAMPLE_RANKING}
          valueFormatter={(v) => `${v} loc.`}
          fileName="exemplo-ranking.png"
        />

        <GoalGaugeChart2D
          title="8. Medidor de Meta — Faturamento Mensal"
          subtitle="Progresso em direção à meta definida da loja"
          current={1740000}
          target={2200000}
          valueFormatter={(v) => formatBRL(v)}
          fileName="exemplo-meta.png"
        />
      </div>

      <SectionCard
        title="9. Mini-gráficos (Sparklines)"
        description="Tendência compacta para cartões de indicadores sem sobrecarregar a tela."
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="flex items-center justify-between rounded-xl border border-slate-200 p-4 dark:border-slate-800">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Vendas PDV (7d)</p>
              <p className="text-lg font-bold tabular-nums">R$ 8.420,00</p>
            </div>
            <SparklineChart2D values={[9, 14, 11, 16, 18, 22, 25]} label="Tendência de vendas" />
          </div>

          <div className="flex items-center justify-between rounded-xl border border-slate-200 p-4 dark:border-slate-800">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Locações (7d)</p>
              <p className="text-lg font-bold tabular-nums">18 contratos</p>
            </div>
            <SparklineChart2D
              values={[4, 6, 5, 8, 12, 15, 18]}
              label="Tendência de locações"
              color="#EC4899"
            />
          </div>

          <div className="flex items-center justify-between rounded-xl border border-slate-200 p-4 dark:border-slate-800">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Encomendas (7d)</p>
              <p className="text-lg font-bold tabular-nums">11 pedidos</p>
            </div>
            <SparklineChart2D
              values={[3, 4, 4, 6, 7, 9, 11]}
              label="Tendência de encomendas"
              color="#0EA5E9"
            />
          </div>
        </div>
      </SectionCard>
    </div>
  );
}
