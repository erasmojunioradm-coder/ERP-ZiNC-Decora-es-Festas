import {
  generateCsvText,
  generateXlsxBytes,
  isValidCNPJ,
  isValidCPF,
  parseCsvText,
  parseXlsxBytes,
  stripDocument,
} from '@zinc/shared';
import {AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Upload, X} from 'lucide-react';
import {useMemo, useState, type ChangeEvent} from 'react';
import {Stepper, useToast} from '../ui/index.js';
import {apiFetch, ApiClientError} from '../../lib/api.js';

export type ImportTargetKind = 'customers' | 'suppliers';

interface TargetFieldDef {
  key: string;
  label: string;
  required?: boolean;
  aliases: string[];
}

const CUSTOMER_FIELDS: TargetFieldDef[] = [
  {key: 'name', label: 'Nome / Razão Social', required: true, aliases: ['nome', 'razao social', 'cliente', 'name']},
  {key: 'personType', label: 'Tipo (PF ou PJ)', aliases: ['tipo', 'pf/pj', 'persontype']},
  {key: 'tradeName', label: 'Nome Fantasia / Apelido', aliases: ['nome fantasia', 'apelido', 'tradename']},
  {key: 'document', label: 'CPF / CNPJ', aliases: ['cpf', 'cnpj', 'cpf / cnpj', 'documento']},
  {key: 'rgIe', label: 'RG / IE', aliases: ['rg', 'ie', 'rg / ie']},
  {key: 'birthDate', label: 'Nascimento (AAAA-MM-DD)', aliases: ['nascimento', 'data nascimento', 'birthdate']},
  {key: 'email', label: 'E-mail', aliases: ['email', 'e-mail']},
  {key: 'phone', label: 'Telefone / WhatsApp', aliases: ['telefone', 'whatsapp', 'celular', 'fone', 'phone']},
  {key: 'zipCode', label: 'CEP', aliases: ['cep', 'zipcode']},
  {key: 'street', label: 'Logradouro / Rua', aliases: ['rua', 'logradouro', 'endereco', 'street']},
  {key: 'number', label: 'Número', aliases: ['numero', 'nº', 'number']},
  {key: 'neighborhood', label: 'Bairro', aliases: ['bairro', 'neighborhood']},
  {key: 'city', label: 'Cidade', aliases: ['cidade', 'municipio', 'city']},
  {key: 'state', label: 'UF', aliases: ['uf', 'estado', 'state']},
  {key: 'origin', label: 'Origem', aliases: ['origem', 'origin']},
  {key: 'tags', label: 'Tags (separadas por vírgula)', aliases: ['tags', 'etiquetas']},
  {key: 'creditLimit', label: 'Limite de Crédito (R$)', aliases: ['limite', 'limite de credito', 'creditlimit']},
  {key: 'notes', label: 'Observações', aliases: ['observacoes', 'obs', 'notes']},
];

const SUPPLIER_FIELDS: TargetFieldDef[] = [
  {key: 'name', label: 'Razão Social / Nome', required: true, aliases: ['razao social', 'nome', 'fornecedor', 'name']},
  {key: 'personType', label: 'Tipo (PJ ou PF)', aliases: ['tipo', 'pj/pf', 'persontype']},
  {key: 'tradeName', label: 'Nome Fantasia', aliases: ['nome fantasia', 'fantasia', 'tradename']},
  {key: 'document', label: 'CNPJ / CPF', aliases: ['cnpj', 'cpf', 'cnpj / cpf', 'documento']},
  {key: 'contactName', label: 'Contato Principal', aliases: ['contato', 'contato principal', 'vendedor']},
  {key: 'phone', label: 'Telefone', aliases: ['telefone', 'fone', 'phone']},
  {key: 'whatsapp', label: 'WhatsApp', aliases: ['whatsapp', 'zap', 'celular']},
  {key: 'email', label: 'E-mail', aliases: ['email', 'e-mail']},
  {key: 'paymentTerms', label: 'Condições de Pagamento', aliases: ['pagamento', 'condicoes de pagamento', 'prazo']},
  {key: 'categories', label: 'Categorias (vírgula)', aliases: ['categorias', 'categoria', 'categories']},
  {key: 'rating', label: 'Avaliação (1 a 5)', aliases: ['avaliacao', 'nota', 'rating']},
  {key: 'suppliedItemsText', label: 'Produtos que Fornece', aliases: ['produtos', 'itens', 'produtos que fornece']},
  {key: 'city', label: 'Cidade', aliases: ['cidade', 'city']},
  {key: 'state', label: 'UF', aliases: ['uf', 'estado', 'state']},
];

interface ImportResponse {
  totalRows: number;
  importedCount: number;
  errorCount: number;
  errors: Array<{rowNumber: number; name: string; reason: string}>;
}

function normalizeHeader(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function ImportWizardModal({
  kind,
  open,
  onClose,
  onImported,
}: {
  kind: ImportTargetKind;
  open: boolean;
  onClose: () => void;
  onImported: () => void;
}) {
  const {showToast} = useToast();
  const [step, setStep] = useState(0);
  const [fileName, setFileName] = useState('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<Record<string, string>[]>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<ImportResponse | null>(null);

  const fields = kind === 'customers' ? CUSTOMER_FIELDS : SUPPLIER_FIELDS;

  const downloadTemplate = (format: 'xlsx' | 'csv') => {
    const templateHeaders = fields.map((f) => f.label);
    const sampleRow =
      kind === 'customers'
        ? [
            'Maria Clara Festas',
            'PF',
            'Clara',
            '529.982.247-25',
            '12.345.678-9',
            '1990-05-14',
            'maria@exemplo.com',
            '(11) 99999-8888',
            '01310-100',
            'Av. Paulista',
            '500',
            'Bela Vista',
            'São Paulo',
            'SP',
            'Instagram',
            'VIP, Infantil',
            '1500,00',
            'Prefere entrega pela manhã',
          ]
        : [
            'Distribuidora Balões & Alegria LTDA',
            'PJ',
            'Balões & Alegria',
            '11.222.333/0001-81',
            'Carlos Eduardo',
            '(11) 3333-2222',
            '(11) 98888-7777',
            'vendas@baloesalegria.local',
            'Pix à vista ou 28 dias',
            'Balões e Gás Hélio, Descartáveis e Embalagens',
            '5',
            'Balões látex 9", gás hélio, fitilhos e suportes',
            'São Paulo',
            'SP',
          ];

    if (format === 'csv') {
      const csv = generateCsvText(templateHeaders, [sampleRow]);
      const blob = new Blob([csv], {type: 'text/csv;charset=utf-8;'});
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `modelo-importacao-${kind === 'customers' ? 'clientes' : 'fornecedores'}-zinc.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } else {
      const bytes = generateXlsxBytes(
        kind === 'customers' ? 'Clientes' : 'Fornecedores',
        templateHeaders,
        [sampleRow],
      );
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const blob = new Blob([copy.buffer], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `modelo-importacao-${kind === 'customers' ? 'clientes' : 'fornecedores'}-zinc.xlsx`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    try {
      const lowerName = file.name.toLowerCase();
      const parsed = lowerName.endsWith('.xlsx')
        ? parseXlsxBytes(new Uint8Array(await file.arrayBuffer()))
        : parseCsvText(await file.text());

      if (parsed.headers.length === 0 || parsed.rows.length === 0) {
        throw new Error('A planilha está vazia ou não possui linhas de dados após o cabeçalho.');
      }

      // Mapeamento automático inteligente
      const autoMap: Record<string, string> = {};
      const normalizedFileHeaders = parsed.headers.map((h) => ({
        original: h,
        norm: normalizeHeader(h),
      }));

      for (const field of fields) {
        const match = normalizedFileHeaders.find(
          (fh) =>
            fh.norm === normalizeHeader(field.label) ||
            fh.norm === normalizeHeader(field.key) ||
            field.aliases.some((alias) => fh.norm === normalizeHeader(alias) || fh.norm.includes(normalizeHeader(alias))),
        );
        if (match) {
          autoMap[field.key] = match.original;
        }
      }

      setFileName(file.name);
      setHeaders(parsed.headers);
      setRawRows(parsed.rows);
      setMapping(autoMap);
      setResult(null);
      setStep(1);
    } catch (err) {
      showToast({
        title: 'Não foi possível ler a planilha',
        description: err instanceof Error ? err.message : 'Verifique se o arquivo é .xlsx ou .csv válido.',
        tone: 'error',
      });
    }
  };

  type MappedImportRow = {
    rowNumber: number;
    name?: string;
    personType?: string;
    document?: string;
    phone?: string;
    email?: string;
  } & Record<string, string | number | undefined>;

  const mappedRows = useMemo<MappedImportRow[]>(() => {
    return rawRows.map((row, idx): MappedImportRow => {
      const obj: Record<string, string> = {};
      for (const field of fields) {
        const col = mapping[field.key];
        obj[field.key] = col ? (row[col] ?? '').trim() : '';
      }
      return {
        ...obj,
        rowNumber: idx + 2,
      };
    });
  }, [rawRows, mapping, fields]);

  const localValidationWarnings = useMemo(() => {
    const warnings: Array<{rowNumber: number; name: string; reason: string}> = [];
    for (const r of mappedRows) {
      const name = String(r.name ?? '');
      if (name.length < 2) {
        warnings.push({rowNumber: r.rowNumber, name: name || '-', reason: 'Nome obrigatório'});
        continue;
      }
      const docDigits = stripDocument(String(r.document ?? ''));
      if (docDigits) {
        const isPj = r.personType === 'PJ' || docDigits.length === 14;
        const ok = isPj ? isValidCNPJ(docDigits) : isValidCPF(docDigits);
        if (!ok) {
          warnings.push({
            rowNumber: r.rowNumber,
            name,
            reason: `${isPj ? 'CNPJ' : 'CPF'} inválido (${String(r.document ?? '')})`,
          });
        }
      }
    }
    return warnings;
  }, [mappedRows]);

  const handleConfirmImport = async () => {
    setSubmitting(true);
    try {
      const payloadRows = mappedRows.map((r) => ({
        ...r,
        personType:
          r.personType === 'PF' || r.personType === 'PJ' ? r.personType : undefined,
      }));

      const endpoint =
        kind === 'customers' ? '/api/v1/customers/import' : '/api/v1/suppliers/import';
      const resp = await apiFetch<ImportResponse>(endpoint, {
        method: 'POST',
        body: {
          rows: payloadRows,
          skipDuplicates,
        },
      });
      setResult(resp);
      setStep(3);
      onImported();
    } catch (err) {
      showToast({
        title: 'Falha na importação',
        description: err instanceof ApiClientError ? err.message : 'Erro desconhecido.',
        tone: 'error',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const downloadErrorReport = () => {
    if (!result || result.errors.length === 0) return;
    const csv = generateCsvText(
      ['Linha da Planilha', 'Nome', 'Motivo da Rejeição'],
      result.errors.map((e) => [e.rowNumber, e.name, e.reason]),
    );
    const blob = new Blob([csv], {type: 'text/csv;charset=utf-8;'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `relatorio-erros-importacao-${kind}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  if (!open) return null;

  const titleLabel = kind === 'customers' ? 'Importar Clientes (CSV ou Excel)' : 'Importar Fornecedores (CSV ou Excel)';

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
    >
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <FileSpreadsheet className="h-5 w-5 text-violet-600" />
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">{titleLabel}</h2>
              <p className="text-xs text-slate-500">
                Assistente guiado em 4 passos · aceita planilhas .xlsx (Excel) e .csv
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="border-b border-slate-100 px-6 py-3 dark:border-slate-800">
          <Stepper
            currentStep={step}
            steps={[
              {id: 'upload', label: '1. Planilha'},
              {id: 'map', label: '2. Colunas'},
              {id: 'preview', label: '3. Pré-visualização'},
              {id: 'done', label: '4. Resultado'},
            ]}
          />
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-6">
          {step === 0 && (
            <div className="space-y-5">
              <div className="rounded-2xl border border-violet-200 bg-violet-50/50 p-4 dark:border-violet-900 dark:bg-violet-950/20">
                <p className="text-sm font-bold text-slate-900 dark:text-white">
                  Passo 1 — Baixe o modelo ou envie sua planilha pronta
                </p>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                  Você pode baixar a planilha modelo preenchida com um exemplo real e preencher seus
                  dados no Excel ou LibreOffice.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => downloadTemplate('xlsx')}
                    className="inline-flex min-h-[38px] items-center gap-2 rounded-xl border border-violet-300 bg-white px-3.5 text-xs font-bold text-violet-700 hover:bg-violet-50 dark:border-violet-800 dark:bg-slate-900 dark:text-violet-300 cursor-pointer"
                  >
                    <Download className="h-4 w-4" />
                    Baixar planilha modelo (.xlsx)
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadTemplate('csv')}
                    className="inline-flex min-h-[38px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 cursor-pointer"
                  >
                    <Download className="h-4 w-4" />
                    Baixar planilha modelo (.csv)
                  </button>
                </div>
              </div>

              <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50 p-8 text-center transition-colors hover:border-violet-500 hover:bg-violet-50/30 dark:border-slate-700 dark:bg-slate-950">
                <Upload className="h-8 w-8 text-violet-600" />
                <span className="text-sm font-bold text-slate-900 dark:text-white">
                  Clique para selecionar o arquivo .xlsx ou .csv
                </span>
                <span className="text-xs text-slate-500">Até 1.000 registros por importação</span>
                <input
                  type="file"
                  accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  onChange={(e) => void handleFileChange(e)}
                  className="hidden"
                />
              </label>
            </div>
          )}

          {step === 1 && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Mapeamento de colunas ({fileName})
                  </h3>
                  <p className="text-xs text-slate-500">
                    {rawRows.length} linha(s) encontrada(s). Confira a correspondência de cada coluna.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {fields.map((field) => (
                  <div
                    key={field.key}
                    className="flex flex-col gap-1 rounded-xl border border-slate-200 p-3 dark:border-slate-800"
                  >
                    <label className="text-xs font-bold text-slate-700 dark:text-slate-200">
                      {field.label} {field.required && <span className="text-rose-500">*</span>}
                    </label>
                    <select
                      value={mapping[field.key] ?? ''}
                      onChange={(e) => setMapping({...mapping, [field.key]: e.target.value})}
                      className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    >
                      <option value="">-- Não importar / Em branco --</option>
                      {headers.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950">
                <div className="text-xs">
                  <p className="font-bold text-slate-900 dark:text-white">
                    {mappedRows.length} linha(s) pronta(s) para importar
                  </p>
                  <p className="text-slate-600 dark:text-slate-400">
                    {localValidationWarnings.length === 0
                      ? 'Nenhum erro estrutural detectado na pré-validação.'
                      : `${localValidationWarnings.length} linha(s) com alerta de validação (serão listadas no relatório final se recusadas).`}
                  </p>
                </div>
                <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={skipDuplicates}
                    onChange={(e) => setSkipDuplicates(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-violet-600"
                  />
                  Pular registros duplicados (mesmo CPF/CNPJ ou telefone)
                </label>
              </div>

              {localValidationWarnings.length > 0 && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                  <div className="flex items-center gap-2 font-bold">
                    <AlertTriangle className="h-4 w-4" />
                    Pré-checagem encontrou {localValidationWarnings.length} alerta(s):
                  </div>
                  <ul className="mt-1.5 list-disc space-y-0.5 pl-5">
                    {localValidationWarnings.slice(0, 5).map((w) => (
                      <li key={`${w.rowNumber}-${w.name}`}>
                        Linha {w.rowNumber} ({w.name}): {w.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="max-h-56 overflow-auto rounded-xl border border-slate-200 dark:border-slate-800">
                <table className="w-full min-w-[560px] text-left text-xs">
                  <thead className="sticky top-0 z-10 bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                    <tr>
                      <th className="px-3 py-2">Linha</th>
                      <th className="px-3 py-2">Nome</th>
                      <th className="px-3 py-2">Documento</th>
                      <th className="px-3 py-2">Telefone</th>
                      <th className="px-3 py-2">E-mail</th>
                    </tr>
                  </thead>
                  <tbody>
                    {mappedRows.slice(0, 12).map((row) => (
                      <tr
                        key={row.rowNumber}
                        className="border-t border-slate-100 dark:border-slate-800"
                      >
                        <td className="px-3 py-2 font-mono">{row.rowNumber}</td>
                        <td className="px-3 py-2 font-semibold">{row.name || '-'}</td>
                        <td className="px-3 py-2 font-mono">{row.document || '-'}</td>
                        <td className="px-3 py-2">{row.phone || '-'}</td>
                        <td className="px-3 py-2">{row.email || '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {step === 3 && result && (
            <div className="space-y-4">
              <div className="flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 dark:border-emerald-900 dark:bg-emerald-950/30">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
                <div>
                  <h3 className="text-sm font-bold text-emerald-950 dark:text-emerald-100">
                    Importação finalizada
                  </h3>
                  <p className="mt-0.5 text-xs text-emerald-800 dark:text-emerald-300">
                    <strong>{result.importedCount}</strong> de {result.totalRows} registro(s)
                    importado(s) com sucesso · <strong>{result.errorCount}</strong> linha(s) com
                    alerta ou duplicidade.
                  </p>
                </div>
              </div>

              {(result.errors ?? []).length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-bold text-slate-700 dark:text-slate-200">
                      Relatório de linhas não importadas
                    </p>
                    <button
                      type="button"
                      onClick={downloadErrorReport}
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Baixar relatório de erros (.csv)
                    </button>
                  </div>
                  <div className="max-h-56 overflow-auto rounded-xl border border-slate-200 dark:border-slate-800">
                    <table className="w-full min-w-[460px] text-left text-xs">
                      <thead className="sticky top-0 z-10 bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                        <tr>
                          <th className="px-3 py-2">Linha</th>
                          <th className="px-3 py-2">Nome</th>
                          <th className="px-3 py-2">Motivo</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(result.errors ?? []).map((err, idx) => (
                          <tr
                            key={`${err.rowNumber}-${idx}`}
                            className="border-t border-slate-100 dark:border-slate-800"
                          >
                            <td className="px-3 py-2 font-mono">{err.rowNumber}</td>
                            <td className="px-3 py-2 font-semibold">{err.name}</td>
                            <td className="px-3 py-2 text-rose-700 dark:text-rose-300">
                              {err.reason}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-slate-200 px-6 py-4 dark:border-slate-800">
          {step < 3 ? (
            <>
              <button
                type="button"
                onClick={() => (step === 0 ? onClose() : setStep((s) => s - 1))}
                className="min-h-[40px] rounded-xl border border-slate-300 px-4 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
              >
                {step === 0 ? 'Cancelar' : 'Voltar'}
              </button>
              {step === 1 && (
                <button
                  type="button"
                  disabled={!mapping.name}
                  onClick={() => setStep(2)}
                  className="min-h-[40px] rounded-xl bg-violet-600 px-5 text-xs font-bold text-white hover:bg-violet-700 disabled:opacity-40 cursor-pointer"
                >
                  Pré-visualizar importação
                </button>
              )}
              {step === 2 && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleConfirmImport()}
                  className="min-h-[40px] rounded-xl bg-violet-600 px-5 text-xs font-bold text-white hover:bg-violet-700 disabled:opacity-60 cursor-pointer"
                >
                  {submitting ? 'Importando registros...' : `Importar ${mappedRows.length} linha(s)`}
                </button>
              )}
            </>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="ml-auto min-h-[40px] rounded-xl bg-violet-600 px-6 text-xs font-bold text-white hover:bg-violet-700 cursor-pointer"
            >
              Concluir
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
