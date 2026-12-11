import {
  generateCsvText,
  generateXlsxBytes,
  parseCsvText,
  parseXlsxBytes,
} from '@zinc/shared';
import {AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Upload, X} from 'lucide-react';
import {useMemo, useState, type ChangeEvent} from 'react';
import {Stepper, useToast} from '../ui/index.js';
import {apiFetch, ApiClientError} from '../../lib/api.js';

export type CatalogImportTarget = 'products' | 'rentals';

interface FieldDef {
  key: string;
  label: string;
  required?: boolean;
  aliases: string[];
}

const PRODUCT_IMPORT_FIELDS: FieldDef[] = [
  {key: 'name', label: 'Nome do produto', required: true, aliases: ['nome', 'produto', 'name']},
  {key: 'sku', label: 'SKU / Código interno', aliases: ['sku', 'codigo']},
  {key: 'barcode', label: 'Código de barras', aliases: ['codigo de barras', 'ean', 'barcode']},
  {key: 'categoryName', label: 'Categoria', aliases: ['categoria', 'category']},
  {key: 'brand', label: 'Marca', aliases: ['marca', 'brand']},
  {key: 'unit', label: 'Unidade (UNIDADE/PAR/PACOTE/METRO)', aliases: ['unidade', 'un', 'unit']},
  {key: 'cost', label: 'Custo (R$)', aliases: ['custo', 'preco custo', 'cost']},
  {key: 'salePrice', label: 'Preço de Venda (R$)', aliases: ['preco', 'venda', 'preco de venda', 'saleprice']},
  {key: 'currentStockQty', label: 'Estoque Atual', aliases: ['estoque', 'estoque atual', 'qtd']},
  {key: 'minStockQty', label: 'Estoque Mínimo', aliases: ['estoque minimo', 'minimo']},
  {key: 'storeLocation', label: 'Localização na loja', aliases: ['local', 'localizacao', 'prateleira']},
  {key: 'theme', label: 'Tema', aliases: ['tema', 'theme']},
  {key: 'color', label: 'Cor', aliases: ['cor', 'color']},
  {key: 'ncm', label: 'NCM', aliases: ['ncm']},
];

const RENTAL_IMPORT_FIELDS: FieldDef[] = [
  {key: 'name', label: 'Nome da peça', required: true, aliases: ['nome', 'peca', 'modelo', 'name']},
  {key: 'code', label: 'Código do modelo', aliases: ['codigo', 'code']},
  {key: 'categoryName', label: 'Categoria', aliases: ['categoria', 'category']},
  {key: 'theme', label: 'Tema', aliases: ['tema', 'theme']},
  {key: 'characterOrPrint', label: 'Personagem / Estampa', aliases: ['personagem', 'estampa']},
  {key: 'color', label: 'Cor', aliases: ['cor', 'color']},
  {key: 'dimensions', label: 'Dimensões', aliases: ['dimensoes', 'tamanho', 'medidas']},
  {key: 'material', label: 'Material', aliases: ['material']},
  {key: 'cost', label: 'Custo de aquisição (R$)', aliases: ['custo', 'cost']},
  {key: 'dailyPrice', label: 'Valor da Diária (R$)', aliases: ['diaria', 'valor diaria', 'locacao']},
  {key: 'replacementValue', label: 'Valor de Reposição (R$)', aliases: ['reposicao', 'valor reposicao']},
  {key: 'unitsCount', label: 'Qtd. de Unidades Físicas', aliases: ['unidades', 'qtd', 'quantidade']},
  {key: 'warehouseLocation', label: 'Localização no galpão', aliases: ['local', 'galpao', 'localizacao']},
];

function normalizeHeader(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function CatalogImportModal({
  target,
  open,
  onClose,
  onImported,
}: {
  target: CatalogImportTarget;
  open: boolean;
  onClose: () => void;
  onImported: () => void;
}) {
  const {showToast} = useToast();
  const fields = target === 'products' ? PRODUCT_IMPORT_FIELDS : RENTAL_IMPORT_FIELDS;

  const [stepIndex, setStepIndex] = useState(0);
  const [fileName, setFileName] = useState('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<Array<Record<string, string>>>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<{
    totalRows: number;
    importedCount: number;
    errorCount: number;
    errors: Array<{rowNumber: number; name: string; reason: string}>;
  } | null>(null);

  const mappedRows = useMemo(() => {
    return rawRows.map((row, idx) => {
      const entry: Record<string, string | number> = {rowNumber: idx + 2};
      for (const f of fields) {
        const hdr = mapping[f.key];
        if (hdr) {
          entry[f.key] = (row[hdr] ?? '').trim();
        }
      }
      return entry;
    });
  }, [rawRows, fields, mapping]);

  if (!open) return null;

  const triggerDownload = (filename: string, data: BlobPart, mime: string) => {
    const blob = new Blob([data], {type: mime});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleDownloadTemplate = (ext: 'csv' | 'xlsx') => {
    const headersRow = fields.map((f) => f.label);
    const sampleRow =
      target === 'products'
        ? [
            'Balão Látex Liso Nº 9 (Pacote 50 un)',
            '',
            '7891234560001',
            'Balões e Látex',
            'São Roque',
            'PACOTE',
            '12,90',
            '24,90',
            '20',
            '5',
            'Corredor A - Prateleira 2',
            'Festa Clássica',
            'Lilás',
            '95059000',
          ]
        : [
            'Painel Redondo Sublimado 1,50m',
            '',
            'Arcos e Painéis',
            'Jardim Encantado',
            'Borboletas',
            'Lavanda',
            '1,50m diâmetro',
            'MDF + Tecido',
            '280,00',
            '85,00',
            '300,00',
            '2',
            'Galpão B - Rack 1',
          ];

    if (ext === 'csv') {
      const csv = generateCsvText(headersRow, [sampleRow]);
      triggerDownload(`modelo-importacao-${target}-zinc.csv`, csv, 'text/csv;charset=utf-8;');
    } else {
      const bytes = generateXlsxBytes(
        target === 'products' ? 'Produtos' : 'Acervo',
        headersRow,
        [sampleRow],
      );
      triggerDownload(
        `modelo-importacao-${target}-zinc.xlsx`,
        bytes as unknown as BlobPart,
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
    }
  };

  const handleFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const parsed = file.name.toLowerCase().endsWith('.xlsx')
        ? parseXlsxBytes(new Uint8Array(await file.arrayBuffer()))
        : parseCsvText(await file.text());

      if (parsed.headers.length === 0 || parsed.rows.length === 0) {
        showToast({title: 'A planilha precisa de cabeçalho e ao menos 1 linha.', tone: 'warning'});
        return;
      }

      const autoMap: Record<string, string> = {};
      for (const f of fields) {
        const normLabel = normalizeHeader(f.label);
        const matchedHeader = parsed.headers.find((h) => {
          const nh = normalizeHeader(h);
          return nh === normLabel || f.aliases.some((a) => nh.includes(a));
        });
        autoMap[f.key] = matchedHeader ?? '';
      }

      setFileName(file.name);
      setHeaders(parsed.headers);
      setRawRows(parsed.rows);
      setMapping(autoMap);
      setResult(null);
      setStepIndex(1);
    } catch (err) {
      showToast({
        title: 'Erro ao ler planilha',
        description: err instanceof Error ? err.message : 'Verifique se é CSV ou XLSX válido.',
        tone: 'error',
      });
    }
  };

  const handleConfirmImport = async () => {
    if (!mapping.name) {
      showToast({title: 'Mapeie a coluna obrigatória de Nome.', tone: 'warning'});
      return;
    }

    setImporting(true);
    try {
      const endpoint =
        target === 'products' ? '/api/v1/catalog/products/import' : '/api/v1/catalog/rentals/import';
      const res = await apiFetch<{
        totalRows: number;
        importedCount: number;
        errorCount: number;
        errors: Array<{rowNumber: number; name: string; reason: string}>;
      }>(endpoint, {
        method: 'POST',
        body: {rows: mappedRows, skipDuplicates: true},
      });
      setResult(res);
      setStepIndex(2);
      onImported();
    } catch (err) {
      showToast({
        title: 'Falha na importação',
        description: err instanceof ApiClientError ? err.message : 'Verifique os dados.',
        tone: 'error',
      });
    } finally {
      setImporting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
    >
      <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300">
              <FileSpreadsheet className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Importar {target === 'products' ? 'Produtos de Venda' : 'Acervo de Locação'} (CSV /
                Excel)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Baixe a planilha modelo, envie seu arquivo e confira o mapeamento antes de salvar.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-4">
          <Stepper
            steps={[
              {id: 'upload', label: '1. Planilha'},
              {id: 'map', label: '2. Colunas e Prévia'},
              {id: 'done', label: '3. Resultado'},
            ]}
            currentStep={stepIndex}
          />
        </div>

        {stepIndex === 0 && (
          <div className="mt-6 space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleDownloadTemplate('xlsx')}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-slate-300 px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Download className="h-4 w-4" />
                <span>Baixar modelo Excel (.xlsx)</span>
              </button>
              <button
                type="button"
                onClick={() => handleDownloadTemplate('csv')}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-slate-300 px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Download className="h-4 w-4" />
                <span>Baixar modelo CSV (.csv)</span>
              </button>
            </div>

            <label className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50 p-8 text-center hover:border-violet-500 dark:border-slate-700 dark:bg-slate-950/60">
              <Upload className="h-8 w-8 text-violet-600 dark:text-violet-400" />
              <p className="mt-2 text-sm font-semibold text-slate-800 dark:text-white">
                Clique para selecionar sua planilha (.csv ou .xlsx)
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Limite recomendado de até 500 linhas por envio.
              </p>
              <input
                type="file"
                accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                onChange={(e) => void handleFileUpload(e)}
                className="sr-only"
              />
            </label>
          </div>
        )}

        {stepIndex === 1 && (
          <div className="mt-6 space-y-4">
            <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
              Arquivo: <strong>{fileName}</strong> · {rawRows.length} linha(s) encontrada(s).
            </p>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {fields.map((f) => (
                <div
                  key={f.key}
                  className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-800"
                >
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    {f.label}
                    {f.required ? ' *' : ''}
                  </span>
                  <select
                    value={mapping[f.key] ?? ''}
                    onChange={(e) =>
                      setMapping((prev) => ({
                        ...prev,
                        [f.key]: e.target.value,
                      }))
                    }
                    className="max-w-[180px] rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  >
                    <option value="">Ignorar</option>
                    {headers.map((h, idx) => (
                      <option key={`${h}-${idx}`} value={h}>
                        {h || `Coluna ${idx + 1}`}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                onClick={() => setStepIndex(0)}
                className="min-h-[40px] rounded-xl border border-slate-200 px-4 text-xs font-semibold text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 cursor-pointer"
              >
                Trocar arquivo
              </button>
              <button
                type="button"
                disabled={importing}
                onClick={() => void handleConfirmImport()}
                className="min-h-[40px] rounded-xl bg-violet-600 px-5 text-xs font-semibold text-white hover:bg-violet-700 disabled:opacity-60 cursor-pointer"
              >
                {importing ? 'Importando...' : `Importar ${rawRows.length} linha(s)`}
              </button>
            </div>
          </div>
        )}

        {stepIndex === 2 && result && (
          <div className="mt-6 space-y-4">
            <div className="flex items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 dark:border-emerald-900/50 dark:bg-emerald-950/30">
              <CheckCircle2 className="h-6 w-6 text-emerald-600 dark:text-emerald-400" />
              <div>
                <p className="text-sm font-bold text-emerald-900 dark:text-emerald-200">
                  {result.importedCount} registro(s) importado(s) com sucesso
                </p>
                <p className="text-xs text-emerald-700 dark:text-emerald-300">
                  Total analisado: {result.totalRows} · Ignorados/Erros: {result.errorCount}
                </p>
              </div>
            </div>

            {result.errors.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300">
                    <AlertTriangle className="h-4 w-4" />
                    Ocorrências ({result.errors.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const csv = generateCsvText(
                        ['Linha', 'Item', 'Motivo'],
                        result.errors.map((er) => [String(er.rowNumber), er.name, er.reason]),
                      );
                      triggerDownload(
                        `erros-importacao-${target}.csv`,
                        csv,
                        'text/csv;charset=utf-8;',
                      );
                    }}
                    className="text-xs font-semibold text-violet-700 hover:underline dark:text-violet-300 cursor-pointer"
                  >
                    Baixar relatório de erros (.csv)
                  </button>
                </div>
                <div className="max-h-48 overflow-y-auto rounded-xl border border-slate-200 text-xs dark:border-slate-800">
                  {result.errors.map((er, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between gap-2 border-b border-slate-100 px-3 py-2 last:border-b-0 dark:border-slate-800"
                    >
                      <span className="font-mono text-slate-500">Linha {er.rowNumber}</span>
                      <span className="flex-1 truncate font-medium text-slate-800 dark:text-slate-200">
                        {er.name}
                      </span>
                      <span className="text-amber-700 dark:text-amber-300">{er.reason}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[40px] rounded-xl bg-violet-600 px-5 text-xs font-semibold text-white hover:bg-violet-700 cursor-pointer"
              >
                Concluir
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
