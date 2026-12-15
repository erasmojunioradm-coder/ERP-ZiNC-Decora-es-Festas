import {useState} from 'react';
import {CHART_PALETTE, ChartCard} from './ChartCard.js';
import type {SimpleChartPoint} from './BarAndColumnCharts.js';

export function DonutChart2D({
  title,
  subtitle,
  data,
  variant = 'donut',
  valueFormatter = (v) => String(v),
  fileName = 'rosca-zinc.png',
}: {
  title: string;
  subtitle?: string;
  data: SimpleChartPoint[];
  variant?: 'donut' | 'pie';
  valueFormatter?: (value: number) => string;
  fileName?: string;
}) {
  const safeData = (Array.isArray(data) ? data : []).map((item) => ({
    ...item,
    value: Number.isFinite(item?.value) ? Math.max(0, item.value) : 0,
  }));
  const [hovered, setHovered] = useState<number | null>(null);
  const rawTotal = safeData.reduce((sum, item) => sum + item.value, 0);
  const total = Math.max(1, rawTotal);

  const cx = 110;
  const cy = 110;
  const r = 82;
  const innerR = variant === 'donut' ? 48 : 0;

  let currentAngle = -Math.PI / 2;
  const slices = safeData.map((item, idx) => {
    const rawAngle = (item.value / total) * Math.PI * 2;
    const angle = rawAngle >= Math.PI * 2 - 0.0001 ? Math.PI * 2 - 0.0001 : rawAngle;
    const startAngle = currentAngle;
    const endAngle = currentAngle + angle;
    currentAngle += rawAngle;

    const x1 = cx + r * Math.cos(startAngle);
    const y1 = cy + r * Math.sin(startAngle);
    const x2 = cx + r * Math.cos(endAngle);
    const y2 = cy + r * Math.sin(endAngle);

    const largeArc = angle > Math.PI ? 1 : 0;

    let pathD: string;
    if (angle <= 0) {
      pathD = '';
    } else if (innerR > 0) {
      const ix1 = cx + innerR * Math.cos(endAngle);
      const iy1 = cy + innerR * Math.sin(endAngle);
      const ix2 = cx + innerR * Math.cos(startAngle);
      const iy2 = cy + innerR * Math.sin(startAngle);
      pathD = `M ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 1 ${x2} ${y2} L ${ix1} ${iy1} A ${innerR} ${innerR} 0 ${largeArc} 0 ${ix2} ${iy2} Z`;
    } else {
      pathD = `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 1 ${x2} ${y2} Z`;
    }

    return {
      ...item,
      pathD,
      pct: rawTotal > 0 ? Math.round((item.value / rawTotal) * 100) : 0,
      color: CHART_PALETTE[idx % CHART_PALETTE.length] ?? '#7C3AED',
    };
  });

  return (
    <ChartCard
      title={title}
      subtitle={subtitle}
      fileName={fileName}
      tableColumns={[
        {key: 'label', label: 'Segmento'},
        {key: 'pct', label: '%', align: 'right'},
        {key: 'value', label: 'Valor', align: 'right'},
      ]}
      tableRows={slices.map((s) => ({
        label: s.label,
        pct: `${s.pct}%`,
        value: s.formattedValue ?? valueFormatter(s.value),
      }))}
    >
      {(svgRef) => (
        <div className="flex flex-col items-center gap-6 sm:flex-row">
          <svg
            ref={svgRef}
            viewBox="0 0 220 220"
            role="img"
            aria-label={title}
            className="h-52 w-52 shrink-0 select-none"
          >
            {slices.map((slice, idx) =>
              slice.pathD ? (
                <path
                  key={`${slice.label}-${idx}`}
                  d={slice.pathD}
                  fill={slice.color}
                  stroke="#FFFFFF"
                  strokeWidth="2"
                  opacity={hovered === null || hovered === idx ? 1 : 0.45}
                  onMouseEnter={() => setHovered(idx)}
                  onMouseLeave={() => setHovered(null)}
                  className="cursor-pointer transition-opacity"
                />
              ) : null,
            )}
            {variant === 'donut' && (
              <text
                x={cx}
                y={cy + 4}
                textAnchor="middle"
                fontSize="13"
                fontWeight="700"
                className="fill-slate-900 dark:fill-white tabular-nums"
              >
                {hovered !== null && slices[hovered]
                  ? `${slices[hovered].pct}%`
                  : valueFormatter(rawTotal)}
              </text>
            )}
          </svg>

          <ul className="w-full space-y-2 text-xs">
            {slices.map((slice, idx) => (
              <li
                key={slice.label}
                onMouseEnter={() => setHovered(idx)}
                onMouseLeave={() => setHovered(null)}
                className={`flex items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 transition-colors cursor-pointer ${
                  hovered === idx ? 'bg-slate-100 dark:bg-slate-800' : ''
                }`}
              >
                <span className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
                  <span
                    className="h-3 w-3 shrink-0 rounded-sm"
                    style={{backgroundColor: slice.color}}
                  />
                  <span className="font-medium">{slice.label}</span>
                </span>
                <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                  {slice.formattedValue ?? valueFormatter(slice.value)} ({slice.pct}%)
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </ChartCard>
  );
}

export function LineChart2D({
  title,
  subtitle,
  data,
  areaGradient = false,
  valueFormatter = (v) => String(v),
  fileName = 'linha-zinc.png',
}: {
  title: string;
  subtitle?: string;
  data: SimpleChartPoint[];
  areaGradient?: boolean;
  valueFormatter?: (value: number) => string;
  fileName?: string;
}) {
  const safeData = (Array.isArray(data) ? data : []).map((d) => ({
    ...d,
    value: Number.isFinite(d?.value) ? Math.max(0, d.value) : 0,
  }));
  const [hovered, setHovered] = useState<number | null>(null);
  const width = 560;
  const height = 230;
  const padX = 42;
  const padTop = 28;
  const padBottom = 36;
  const plotW = width - padX * 2;
  const plotH = height - padTop - padBottom;
  const maxVal = Math.max(1, ...safeData.map((d) => d.value));

  const coords = safeData.map((d, idx) => {
    const x =
      safeData.length <= 1 ? padX + plotW / 2 : padX + (idx / (safeData.length - 1)) * plotW;
    const y = padTop + plotH - (d.value / maxVal) * plotH;
    return {...d, x, y};
  });

  const linePoints = coords.map((p) => `${p.x},${p.y}`).join(' ');
  const areaPath =
    coords.length > 0
      ? `M ${coords[0]!.x} ${padTop + plotH} L ${coords.map((p) => `${p.x} ${p.y}`).join(' L ')} L ${coords[coords.length - 1]!.x} ${padTop + plotH} Z`
      : '';

  const gradId = `zinc-area-grad-${areaGradient ? 'fill' : 'line'}`;

  return (
    <ChartCard
      title={title}
      subtitle={subtitle}
      fileName={fileName}
      tableColumns={[
        {key: 'label', label: 'Período'},
        {key: 'value', label: 'Valor', align: 'right'},
      ]}
      tableRows={safeData.map((d) => ({
        label: d.label,
        value: d.formattedValue ?? valueFormatter(d.value),
      }))}
    >
      {(svgRef) => (
        <div>
          {hovered !== null && coords[hovered] && (
            <div className="mb-2 flex items-center justify-between rounded-xl border border-violet-200 bg-violet-50/80 px-3 py-1.5 text-xs dark:border-violet-800 dark:bg-violet-950/60">
              <span className="font-semibold">{coords[hovered].label}</span>
              <span className="font-mono font-bold tabular-nums">
                {coords[hovered].formattedValue ?? valueFormatter(coords[hovered].value)}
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
            <defs>
              <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#7C3AED" stopOpacity="0.35" />
                <stop offset="100%" stopColor="#EC4899" stopOpacity="0.03" />
              </linearGradient>
            </defs>
            <line
              x1={padX}
              y1={padTop + plotH}
              x2={width - padX}
              y2={padTop + plotH}
              stroke="#CBD5E1"
              strokeWidth="1"
            />
            {areaGradient && areaPath && <path d={areaPath} fill={`url(#${gradId})`} />}
            {coords.length > 1 && (
              <polyline
                fill="none"
                stroke="#7C3AED"
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
                points={linePoints}
              />
            )}
            {coords.map((pt, idx) => (
              <g
                key={pt.label}
                onMouseEnter={() => setHovered(idx)}
                onMouseLeave={() => setHovered(null)}
                className="cursor-pointer"
              >
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r={hovered === idx ? 6 : 4.5}
                  fill="#EC4899"
                  stroke="#FFFFFF"
                  strokeWidth="2"
                />
                <text
                  x={pt.x}
                  y={pt.y - 10}
                  textAnchor="middle"
                  fontSize="11"
                  fontWeight="600"
                  className="fill-slate-700 dark:fill-slate-200 tabular-nums"
                >
                  {pt.formattedValue ?? valueFormatter(pt.value)}
                </text>
                <text
                  x={pt.x}
                  y={height - 12}
                  textAnchor="middle"
                  fontSize="11"
                  className="fill-slate-500 dark:fill-slate-400"
                >
                  {pt.label}
                </text>
              </g>
            ))}
          </svg>
        </div>
      )}
    </ChartCard>
  );
}

export function AreaChart2D(props: {
  title: string;
  subtitle?: string;
  data: SimpleChartPoint[];
  valueFormatter?: (value: number) => string;
  fileName?: string;
}) {
  return <LineChart2D {...props} areaGradient />;
}

export function HorizontalRankingChart2D({
  title,
  subtitle,
  data,
  valueFormatter = (v) => String(v),
  fileName = 'ranking-zinc.png',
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
    label: String(d?.label ?? ''),
  }));
  const [hovered, setHovered] = useState<number | null>(null);
  const maxVal = Math.max(1, ...safeData.map((d) => d.value));
  const rowH = 38;
  const width = 560;
  const height = Math.max(120, safeData.length * rowH + 20);
  const labelW = 165;
  const valueW = 90;
  const barMaxW = width - labelW - valueW - 24;

  return (
    <ChartCard
      title={title}
      subtitle={subtitle}
      fileName={fileName}
      tableColumns={[
        {key: 'rank', label: '#'},
        {key: 'label', label: 'Item'},
        {key: 'value', label: 'Total', align: 'right'},
      ]}
      tableRows={safeData.map((d, idx) => ({
        rank: `${idx + 1}º`,
        label: d.label,
        value: d.formattedValue ?? valueFormatter(d.value),
      }))}
    >
      {(svgRef) => (
        <svg
          ref={svgRef}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={title}
          className="h-auto w-full select-none"
        >
          {safeData.map((item, idx) => {
            const y = 14 + idx * rowH;
            const barW = Math.max(8, (item.value / maxVal) * barMaxW);
            const fill = CHART_PALETTE[idx % CHART_PALETTE.length] ?? '#7C3AED';
            return (
              <g
                key={`${item.label}-${idx}`}
                onMouseEnter={() => setHovered(idx)}
                onMouseLeave={() => setHovered(null)}
                className="cursor-pointer"
              >
                <text
                  x={4}
                  y={y + 16}
                  fontSize="12"
                  fontWeight="600"
                  className="fill-slate-700 dark:fill-slate-200"
                >
                  {idx + 1}. {item.label.slice(0, 22)}
                </text>
                <rect
                  x={labelW}
                  y={y + 3}
                  width={barMaxW}
                  height={18}
                  rx={6}
                  className="fill-slate-100 dark:fill-slate-800"
                />
                <rect
                  x={labelW}
                  y={y + 3}
                  width={barW}
                  height={18}
                  rx={6}
                  fill={fill}
                  opacity={hovered === null || hovered === idx ? 0.95 : 0.45}
                />
                <text
                  x={width - 4}
                  y={y + 16}
                  textAnchor="end"
                  fontSize="12"
                  fontWeight="700"
                  className="fill-slate-900 dark:fill-white tabular-nums"
                >
                  {item.formattedValue ?? valueFormatter(item.value)}
                </text>
              </g>
            );
          })}
        </svg>
      )}
    </ChartCard>
  );
}

export function GoalGaugeChart2D({
  title,
  subtitle,
  current,
  target,
  valueFormatter = (v) => String(v),
  fileName = 'meta-zinc.png',
}: {
  title: string;
  subtitle?: string;
  current: number;
  target: number;
  valueFormatter?: (value: number) => string;
  fileName?: string;
}) {
  const safeCurrent = Number.isFinite(current) ? Math.max(0, current) : 0;
  const safeTarget = Number.isFinite(target) ? Math.max(0, target) : 0;
  const pct = safeTarget > 0 ? Math.min(100, Math.round((safeCurrent / safeTarget) * 100)) : 0;
  const cx = 160;
  const cy = 140;
  const r = 100;
  const arcLen = Math.PI * r;
  const filledLen = (pct / 100) * arcLen;

  return (
    <ChartCard
      title={title}
      subtitle={subtitle}
      fileName={fileName}
      tableColumns={[
        {key: 'metric', label: 'Indicador'},
        {key: 'value', label: 'Valor', align: 'right'},
      ]}
      tableRows={[
        {metric: 'Realizado', value: valueFormatter(safeCurrent)},
        {metric: 'Meta', value: valueFormatter(safeTarget)},
        {metric: 'Atingimento', value: `${pct}%`},
      ]}
    >
      {(svgRef) => (
        <div className="flex flex-col items-center">
          <svg
            ref={svgRef}
            viewBox="0 0 320 175"
            role="img"
            aria-label={title}
            className="h-44 w-full max-w-xs select-none"
          >
            <defs>
              <linearGradient id="zinc-gauge-grad" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#7C3AED" />
                <stop offset="100%" stopColor="#EC4899" />
              </linearGradient>
            </defs>
            <path
              d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
              fill="none"
              stroke="#E2E8F0"
              strokeWidth="22"
              strokeLinecap="round"
            />
            <path
              d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
              fill="none"
              stroke="url(#zinc-gauge-grad)"
              strokeWidth="22"
              strokeLinecap="round"
              strokeDasharray={`${filledLen} ${arcLen}`}
            />
            <text
              x={cx}
              y={cy - 18}
              textAnchor="middle"
              fontSize="28"
              fontWeight="800"
              className="fill-slate-900 dark:fill-white tabular-nums"
            >
              {pct}%
            </text>
            <text
              x={cx}
              y={cy + 6}
              textAnchor="middle"
              fontSize="12"
              className="fill-slate-500 dark:fill-slate-400 tabular-nums"
            >
              {valueFormatter(safeCurrent)} de {valueFormatter(safeTarget)}
            </text>
          </svg>
        </div>
      )}
    </ChartCard>
  );
}

export function SparklineChart2D({
  values,
  label,
  color = '#7C3AED',
}: {
  values: number[];
  label: string;
  color?: string;
}) {
  const safeValues = (Array.isArray(values) ? values : []).filter((v) => Number.isFinite(v));
  const width = 140;
  const height = 42;
  const pad = 4;

  if (safeValues.length === 0) {
    return (
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={label}
        className="h-10 w-36 select-none"
      >
        <line
          x1={pad}
          y1={height / 2}
          x2={width - pad}
          y2={height / 2}
          stroke={color}
          strokeOpacity="0.35"
          strokeWidth="2"
          strokeDasharray="4 4"
        />
      </svg>
    );
  }

  const min = Math.min(...safeValues);
  const max = Math.max(...safeValues);
  const span = Math.max(1, max - min);

  const pts = safeValues
    .map((v, i) => {
      const x =
        safeValues.length <= 1
          ? width / 2
          : pad + (i / (safeValues.length - 1)) * (width - pad * 2);
      const y = pad + (1 - (v - min) / span) * (height - pad * 2);
      return `${x},${y}`;
    })
    .join(' ');

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={label}
      className="h-10 w-36 select-none"
    >
      <polyline
        fill="none"
        stroke={color}
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={pts}
      />
    </svg>
  );
}
