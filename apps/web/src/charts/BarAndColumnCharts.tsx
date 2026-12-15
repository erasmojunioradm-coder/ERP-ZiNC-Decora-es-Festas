import {useState} from 'react';
import {CHART_PALETTE, ChartCard} from './ChartCard.js';

export interface SimpleChartPoint {
  label: string;
  value: number;
  formattedValue?: string;
}

export function BarChart2D({
  title,
  subtitle,
  data,
  valueFormatter = (v) => String(v),
  fileName = 'barras-zinc.png',
}: {
  title: string;
  subtitle?: string;
  data: SimpleChartPoint[];
  valueFormatter?: (value: number) => string;
  fileName?: string;
}) {
  const safeData = (Array.isArray(data) ? data : []).map((d) => ({
    ...d,
    value: Number.isFinite(d?.value) ? Math.max(0, d.value) : 0,
  }));
  const [hovered, setHovered] = useState<number | null>(null);
  const maxVal = Math.max(1, ...safeData.map((d) => d.value));
  const width = 560;
  const height = 240;
  const padX = 36;
  const padTop = 28;
  const padBottom = 38;
  const plotW = width - padX * 2;
  const plotH = height - padTop - padBottom;
  const slotW = plotW / Math.max(1, safeData.length);
  const barW = Math.min(48, slotW * 0.62);

  return (
    <ChartCard
      title={title}
      subtitle={subtitle}
      fileName={fileName}
      tableColumns={[
        {key: 'label', label: 'Categoria'},
        {key: 'value', label: 'Valor', align: 'right'},
      ]}
      tableRows={safeData.map((d) => ({
        label: d.label,
        value: d.formattedValue ?? valueFormatter(d.value),
      }))}
    >
      {(svgRef) => (
        <div className="relative">
          {hovered !== null && safeData[hovered] && (
            <div className="mb-2 flex items-center justify-between rounded-xl border border-violet-200 bg-violet-50/80 px-3 py-1.5 text-xs text-violet-950 dark:border-violet-800 dark:bg-violet-950/60 dark:text-violet-100">
              <span className="font-semibold">{safeData[hovered].label}</span>
              <span className="font-mono font-bold tabular-nums">
                {safeData[hovered].formattedValue ?? valueFormatter(safeData[hovered].value)}
              </span>
            </div>
          )}
          <svg
            ref={svgRef}
            viewBox={`0 0 ${width} ${height}`}
            role="img"
            aria-label={title}
            className="h-auto w-full select-none"
          >
            <line
              x1={padX}
              y1={padTop + plotH}
              x2={width - padX}
              y2={padTop + plotH}
              stroke="#CBD5E1"
              strokeWidth="1"
            />
            {safeData.map((item, idx) => {
              const barH = Math.max(4, (item.value / maxVal) * plotH);
              const x = padX + idx * slotW + (slotW - barW) / 2;
              const y = padTop + plotH - barH;
              const fill = CHART_PALETTE[idx % CHART_PALETTE.length] ?? '#7C3AED';
              return (
                <g
                  key={`${item.label}-${idx}`}
                  onMouseEnter={() => setHovered(idx)}
                  onMouseLeave={() => setHovered(null)}
                  className="cursor-pointer"
                >
                  <rect
                    x={x}
                    y={y}
                    width={barW}
                    height={barH}
                    rx={8}
                    fill={fill}
                    opacity={hovered === null || hovered === idx ? 0.95 : 0.45}
                  />
                  <text
                    x={x + barW / 2}
                    y={y - 7}
                    textAnchor="middle"
                    fontSize="11"
                    fontWeight="600"
                    fill="currentColor"
                    className="fill-slate-700 dark:fill-slate-200 tabular-nums"
                  >
                    {item.formattedValue ?? valueFormatter(item.value)}
                  </text>
                  <text
                    x={x + barW / 2}
                    y={height - 12}
                    textAnchor="middle"
                    fontSize="11"
                    className="fill-slate-500 dark:fill-slate-400"
                  >
                    {item.label}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      )}
    </ChartCard>
  );
}

export interface StackedSeriesDef {
  key: string;
  label: string;
  color?: string;
}

export interface StackedColumnDatum {
  label: string;
  values: Record<string, number>;
}

export function StackedColumnChart2D({
  title,
  subtitle,
  data,
  series,
  valueFormatter = (v) => String(v),
  fileName = 'colunas-empilhadas-zinc.png',
}: {
  title: string;
  subtitle?: string;
  data: StackedColumnDatum[];
  series: StackedSeriesDef[];
  valueFormatter?: (value: number) => string;
  fileName?: string;
}) {
  const safeData = Array.isArray(data) ? data : [];
  const safeSeries = Array.isArray(series) ? series : [];
  const [hovered, setHovered] = useState<number | null>(null);

  const totals = safeData.map((row) =>
    safeSeries.reduce((sum, s) => {
      const val = row?.values?.[s.key] ?? 0;
      return sum + (Number.isFinite(val) ? Math.max(0, val) : 0);
    }, 0),
  );
  const maxTotal = Math.max(1, ...totals);

  const width = 560;
  const height = 250;
  const padX = 36;
  const padTop = 28;
  const padBottom = 38;
  const plotW = width - padX * 2;
  const plotH = height - padTop - padBottom;
  const slotW = plotW / Math.max(1, safeData.length);
  const barW = Math.min(44, slotW * 0.58);

  return (
    <ChartCard
      title={title}
      subtitle={subtitle}
      fileName={fileName}
      tableColumns={[
        {key: 'label', label: 'Período'},
        ...safeSeries.map((s) => ({key: s.key, label: s.label, align: 'right' as const})),
        {key: 'total', label: 'Total', align: 'right'},
      ]}
      tableRows={safeData.map((row, idx) => {
        const mapped: Record<string, string | number> = {
          label: row.label,
          total: valueFormatter(totals[idx] ?? 0),
        };
        for (const s of safeSeries) {
          const val = row?.values?.[s.key] ?? 0;
          mapped[s.key] = valueFormatter(Number.isFinite(val) ? val : 0);
        }
        return mapped;
      })}
    >
      {(svgRef) => (
        <div className="space-y-3">
          {/* Legenda */}
          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-slate-300">
            {safeSeries.map((s, sIdx) => (
              <span key={s.key} className="inline-flex items-center gap-1.5">
                <span
                  className="h-3 w-3 rounded-sm"
                  style={{backgroundColor: s.color ?? CHART_PALETTE[sIdx % CHART_PALETTE.length]}}
                />
                <span>{s.label}</span>
              </span>
            ))}
          </div>

          {hovered !== null && safeData[hovered] && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-violet-200 bg-violet-50/80 px-3 py-1.5 text-xs dark:border-violet-800 dark:bg-violet-950/60">
              <span className="font-semibold">{safeData[hovered].label}</span>
              <span className="font-mono tabular-nums">
                {safeSeries
                  .map((s) => `${s.label}: ${valueFormatter(safeData[hovered]?.values?.[s.key] ?? 0)}`)
                  .join(' · ')}
              </span>
            </div>
          )}

          <svg
            ref={svgRef}
            viewBox={`0 0 ${width} ${height}`}
            role="img"
            aria-label={title}
            className="h-auto w-full select-none"
          >
            <line
              x1={padX}
              y1={padTop + plotH}
              x2={width - padX}
              y2={padTop + plotH}
              stroke="#CBD5E1"
              strokeWidth="1"
            />
            {safeData.map((row, idx) => {
              const x = padX + idx * slotW + (slotW - barW) / 2;
              let currentBottom = padTop + plotH;
              const total = totals[idx] ?? 0;

              return (
                <g
                  key={`${row.label}-${idx}`}
                  onMouseEnter={() => setHovered(idx)}
                  onMouseLeave={() => setHovered(null)}
                  className="cursor-pointer"
                >
                  {safeSeries.map((s, sIdx) => {
                    const rawVal = row?.values?.[s.key] ?? 0;
                    const val = Number.isFinite(rawVal) ? Math.max(0, rawVal) : 0;
                    const segH = (val / maxTotal) * plotH;
                    currentBottom -= segH;
                    const fill = s.color ?? CHART_PALETTE[sIdx % CHART_PALETTE.length] ?? '#7C3AED';
                    return (
                      <rect
                        key={s.key}
                        x={x}
                        y={currentBottom}
                        width={barW}
                        height={Math.max(0, segH)}
                        fill={fill}
                        opacity={hovered === null || hovered === idx ? 0.95 : 0.45}
                      />
                    );
                  })}
                  <text
                    x={x + barW / 2}
                    y={currentBottom - 6}
                    textAnchor="middle"
                    fontSize="11"
                    fontWeight="600"
                    className="fill-slate-700 dark:fill-slate-200 tabular-nums"
                  >
                    {valueFormatter(total)}
                  </text>
                  <text
                    x={x + barW / 2}
                    y={height - 12}
                    textAnchor="middle"
                    fontSize="11"
                    className="fill-slate-500 dark:fill-slate-400"
                  >
                    {row.label}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      )}
    </ChartCard>
  );
}
