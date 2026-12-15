import {Download, Table2, BarChart3} from 'lucide-react';
import {useRef, useState, type ReactNode} from 'react';

export const CHART_PALETTE = [
  '#7C3AED', // Violeta ZiNC
  '#EC4899', // Rosa de apoio
  '#0EA5E9', // Azul claro acessível
  '#10B981', // Esmeralda
  '#F59E0B', // Âmbar
  '#6366F1', // Índigo
] as const;

export interface ChartTableColumn {
  key: string;
  label: string;
  align?: 'left' | 'right';
}

export interface ChartTableRow {
  [key: string]: string | number;
}

export interface ChartCardProps {
  title: string;
  subtitle?: string;
  fileName?: string;
  tableColumns: ChartTableColumn[];
  tableRows: ChartTableRow[];
  children: (svgRef: React.RefObject<SVGSVGElement | null>) => ReactNode;
}

export async function exportSvgElementToPng(
  svgEl: SVGSVGElement,
  fileName: string,
  title: string,
): Promise<void> {
  const clone = svgEl.cloneNode(true) as SVGSVGElement;
  const rawWidth = Number(svgEl.getAttribute('viewBox')?.split(/\s+/)[2]);
  const rawHeight = Number(svgEl.getAttribute('viewBox')?.split(/\s+/)[3]);
  const width = Number.isFinite(rawWidth) && rawWidth > 0 ? rawWidth : svgEl.clientWidth || 640;
  const height = Number.isFinite(rawHeight) && rawHeight > 0 ? rawHeight : svgEl.clientHeight || 320;

  clone.setAttribute('width', String(width));
  clone.setAttribute('height', String(height));
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');

  const serialized = new XMLSerializer().serializeToString(clone);
  const svgBlob = new Blob([serialized], {type: 'image/svg+xml;charset=utf-8'});
  const url = URL.createObjectURL(svgBlob);

  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Falha ao renderizar imagem do gráfico.'));
      img.src = url;
    });

    const scale = 2;
    const canvas = document.createElement('canvas');
    canvas.width = width * scale;
    canvas.height = (height + 40) * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.scale(scale, scale);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height + 40);
    ctx.fillStyle = '#0F172A';
    ctx.font = '600 14px sans-serif';
    ctx.fillText(title, 16, 24);
    ctx.drawImage(img, 0, 32, width, height);

    const pngUrl = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = pngUrl;
    a.download = fileName.endsWith('.png') ? fileName : `${fileName}.png`;
    a.click();
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function ChartCard({
  title,
  subtitle,
  fileName = 'grafico-zinc.png',
  tableColumns,
  tableRows,
  children,
}: ChartCardProps) {
  const [showTable, setShowTable] = useState(false);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const handleDownload = () => {
    if (!svgRef.current) return;
    void exportSvgElementToPng(svgRef.current, fileName, title);
  };

  return (
    <article className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs sm:p-5 dark:border-slate-800 dark:bg-slate-900">
      <header className="mb-3.5 flex flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h3 className="text-base font-semibold text-slate-900 dark:text-white">{title}</h3>
          {subtitle && (
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowTable((prev) => !prev)}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap cursor-pointer"
          >
            {showTable ? (
              <>
                <BarChart3 className="h-3.5 w-3.5" />
                Ver como gráfico
              </>
            ) : (
              <>
                <Table2 className="h-3.5 w-3.5" />
                Ver como tabela
              </>
            )}
          </button>

          {!showTable && (
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              Baixar imagem
            </button>
          )}
        </div>
      </header>

      {showTable ? (
        <div className="max-h-72 overflow-auto rounded-xl border border-slate-200 dark:border-slate-800">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="sticky top-0 z-10 bg-slate-50/95 text-slate-600 backdrop-blur dark:bg-slate-950/95 dark:text-slate-300">
              <tr>
                {tableColumns.map((col) => (
                  <th
                    key={col.key}
                    className={`border-b border-slate-200 px-3.5 py-2.5 font-semibold whitespace-nowrap dark:border-slate-800 ${
                      col.align === 'right' ? 'text-right' : 'text-left'
                    }`}
                  >
                    {col.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {(tableRows ?? []).map((row, idx) => (
                <tr key={idx}>
                  {tableColumns.map((col) => (
                    <td
                      key={col.key}
                      className={`px-3.5 py-2 text-slate-700 dark:text-slate-200 ${
                        col.align === 'right' ? 'text-right font-mono tabular-nums' : 'text-left'
                      }`}
                    >
                      {row?.[col.key] ?? ''}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div>{children(svgRef)}</div>
      )}
    </article>
  );
}
