import {formatBRL, type ParsedNfeDocument, type PurchaseClassification} from '@zinc/shared';
import {FileCode2, Upload, X} from 'lucide-react';
import {useState, type ChangeEvent} from 'react';
import {FormField, StatusBadge, useToast} from '../ui/index.js';
import {apiFetch} from '../../lib/api.js';
import type {PurchaseOrderInitialDraft} from './PurchaseOrderModal.js';

interface ParsedNfePreviewResponse {
  nfe: Omit<ParsedNfeDocument, 'items'> & {
    matchedSupplier: {id: string; name: string; document: string | null} | null;
    items: Array<
      ParsedNfeDocument['items'][number] & {
        suggestedClassification: PurchaseClassification;
        matchedProductId: string | null;
        matchedProductName: string | null;
        matchedConsumableId: string | null;
        matchedConsumableName: string | null;
      }
    >;
  };
}

interface NfeImportModalProps {
  open: boolean;
  onClose: () => void;
  onConvertToOrder: (draft: PurchaseOrderInitialDraft) => void;
}

export function NfeImportModal({open, onClose, onConvertToOrder}: NfeImportModalProps) {
  const {showToast} = useToast();
  const [xmlContent, setXmlContent] = useState('');
  const [parsing, setParsing] = useState(false);
  const [preview, setPreview] = useState<ParsedNfePreviewResponse['nfe'] | null>(null);
  const [classification, setClassification] = useState<PurchaseClassification>('RESALE_PRODUCT');

  if (!open) return null;

  const handleFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const text = await file.text();
    setXmlContent(text);
  };

  const handleParse = async () => {
    setParsing(true);
    try {
      const resp = await apiFetch<ParsedNfePreviewResponse>('/api/v1/purchases/parse-nfe-xml', {
        method: 'POST',
        body: {xmlContent},
      });
      setPreview(resp.nfe);
      showToast({title: `NF-e ${resp.nfe.invoiceNumber} lida com sucesso`, tone: 'success'});
    } catch (err) {
      showToast({
        title: 'Falha ao ler XML da NF-e',
        description: err instanceof Error ? err.message : 'Verifique o conteúdo XML.',
        tone: 'error',
      });
    } finally {
      setParsing(false);
    }
  };

  const handleProceed = () => {
    if (!preview) return;
    onConvertToOrder({
      supplierId: preview.matchedSupplier?.id ?? '',
      supplierName: preview.matchedSupplier?.name ?? preview.supplierName,
      classification,
      nfeNumber: preview.invoiceNumber,
      nfeSeries: preview.series,
      nfeAccessKey: preview.accessKey,
      orderDate: preview.issueDate,
      items: preview.items.map((item) => ({
        classification,
        productId: item.matchedProductId ?? '',
        consumableId: item.matchedConsumableId ?? '',
        description: item.matchedProductName || item.matchedConsumableName || item.description,
        skuOrCode: item.supplierSku,
        unit: item.unit || 'UNIDADE',
        orderedQty: Math.max(1, Math.round(item.quantity)),
        unitCostCents: item.unitCostCents,
      })),
    });
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="nfe-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs"
    >
      <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <FileCode2 className="h-5 w-5 text-violet-600" />
            <div>
              <h2 id="nfe-modal-title" className="text-lg font-bold text-slate-900 dark:text-white">
                Importar XML de NF-e de Entrada
              </h2>
              <p className="text-xs text-slate-500">
                Leitura 100% offline dos itens, custos, fornecedor e chave fiscal para gerar pedido de compra.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-6">
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200">
              <Upload className="h-4 w-4 text-violet-600" />
              Selecionar arquivo .xml
              <input type="file" accept=".xml,text/xml,application/xml" className="sr-only" onChange={handleFile} />
            </label>
            <button
              type="button"
              disabled={!xmlContent.trim() || parsing}
              onClick={handleParse}
              className="min-h-[40px] rounded-xl bg-violet-600 px-4 text-xs font-semibold text-white hover:bg-violet-700 disabled:opacity-50 cursor-pointer"
            >
              {parsing ? 'Lendo XML...' : 'Analisar NF-e'}
            </button>
          </div>

          <FormField label="Ou cole o XML completo da NF-e abaixo">
            <textarea
              rows={5}
              value={xmlContent}
              onChange={(e) => setXmlContent(e.target.value)}
              placeholder="<nfeProc>...</nfeProc>"
              className="w-full rounded-xl border border-slate-300 bg-white p-3 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </FormField>

          {preview && (
            <div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-bold text-slate-900 dark:text-white">
                    NF {preview.invoiceNumber} · {preview.supplierName}
                  </p>
                  <p className="font-mono text-xs text-slate-500">
                    CNPJ {preview.supplierCnpj || 'não informado'} · Total {formatBRL(preview.totalCents)}
                  </p>
                </div>
                <StatusBadge
                  label={preview.matchedSupplier ? 'Fornecedor cadastrado' : 'Fornecedor novo'}
                  tone={preview.matchedSupplier ? 'success' : 'info'}
                />
              </div>

              <FormField label="Classificar esta compra como">
                <select
                  value={classification}
                  onChange={(e) => setClassification(e.target.value as PurchaseClassification)}
                  className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                >
                  <option value="RESALE_PRODUCT">Mercadoria para revenda</option>
                  <option value="CONSUMABLE">Material consumível / embalagem</option>
                  <option value="RENTAL_ASSET_ACQUISITION">Aquisição de acervo de locação</option>
                  <option value="FIXED_ASSET">Patrimônio de uso próprio</option>
                  <option value="OPERATIONAL_EXPENSE">Despesa operacional avulsa</option>
                </select>
              </FormField>

              <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
                {preview.items.map((it) => (
                  <div key={it.lineNumber} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-slate-900 dark:text-white">
                        {it.description}
                      </p>
                      <p className="font-mono text-[11px] text-slate-500">
                        Cód: {it.supplierSku || '-'} · {it.quantity} {it.unit} ×{' '}
                        {formatBRL(it.unitCostCents)}
                      </p>
                    </div>
                    <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                      {formatBRL(it.totalCents)}
                    </span>
                  </div>
                ))}
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleProceed}
                  className="min-h-[42px] rounded-xl bg-emerald-600 px-5 text-sm font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                >
                  Converter em Pedido de Compra ({preview.items.length} itens)
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
