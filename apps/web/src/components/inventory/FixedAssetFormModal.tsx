import {
  DEPRECIATION_METHOD_LABELS,
  FIXED_ASSET_CATEGORY_LABELS,
  FIXED_ASSET_CONSERVATION_LABELS,
  todayIsoDateSP,
  type DepreciationMethod,
  type FixedAssetCategory,
  type FixedAssetConservation,
} from '@zinc/shared';
import {ImagePlus, Trash2, X} from 'lucide-react';
import {useEffect, useState, type ChangeEvent, type FormEvent} from 'react';
import {DatePicker, FormField, MoneyInput, useToast} from '../ui/index.js';
import {apiFetch} from '../../lib/api.js';
import {compressSingleRasterPhoto, type FixedAssetRecord} from './inventory-types.js';

interface FixedAssetFormModalProps {
  open: boolean;
  editingAsset: FixedAssetRecord | null;
  suppliers: Array<{id: string; name: string}>;
  employees: Array<{id: string; name: string; jobTitle: string}>;
  onClose: () => void;
  onSaved: () => void;
}

export function FixedAssetFormModal({
  open,
  editingAsset,
  suppliers,
  employees,
  onClose,
  onSaved,
}: FixedAssetFormModalProps) {
  const {showToast} = useToast();
  const [submitting, setSubmitting] = useState(false);

  const [assetCode, setAssetCode] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<FixedAssetCategory>('MOVEL_EXPOSITOR');
  const [brand, setBrand] = useState('');
  const [modelName, setModelName] = useState('');
  const [serialNumber, setSerialNumber] = useState('');
  const [photoDataUrl, setPhotoDataUrl] = useState<string | null>(null);
  const [acquiredAt, setAcquiredAt] = useState(todayIsoDateSP());
  const [supplierId, setSupplierId] = useState('');
  const [supplierName, setSupplierName] = useState('');
  const [purchaseDocument, setPurchaseDocument] = useState('');
  const [acquisitionCostCents, setAcquisitionCostCents] = useState(0);
  const [residualValueCents, setResidualValueCents] = useState(0);
  const [usefulLifeMonths, setUsefulLifeMonths] = useState(60);
  const [depreciationMethod, setDepreciationMethod] = useState<DepreciationMethod>('LINEAR');
  const [location, setLocation] = useState('Salão / Caixa');
  const [responsibleEmployeeId, setResponsibleEmployeeId] = useState('');
  const [responsibleName, setResponsibleName] = useState('');
  const [conservationState, setConservationState] = useState<FixedAssetConservation>('NOVO');
  const [warrantyUntil, setWarrantyUntil] = useState('');
  const [insurancePolicy, setInsurancePolicy] = useState('');
  const [insuranceCompany, setInsuranceCompany] = useState('');
  const [insuranceExpiresAt, setInsuranceExpiresAt] = useState('');
  const [insuredValueCents, setInsuredValueCents] = useState(0);
  const [nextReviewDate, setNextReviewDate] = useState('');
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (!open) return;
    if (editingAsset) {
      setAssetCode(editingAsset.assetCode);
      setDescription(editingAsset.description);
      setCategory(editingAsset.category);
      setBrand(editingAsset.brand ?? '');
      setModelName(editingAsset.modelName ?? '');
      setSerialNumber(editingAsset.serialNumber ?? '');
      setPhotoDataUrl(editingAsset.photoDataUrl ?? null);
      setAcquiredAt(editingAsset.acquiredAt);
      setSupplierId(editingAsset.supplierId ?? '');
      setSupplierName(editingAsset.supplierName ?? '');
      setPurchaseDocument(editingAsset.purchaseDocument ?? '');
      setAcquisitionCostCents(editingAsset.acquisitionCostCents);
      setResidualValueCents(editingAsset.residualValueCents);
      setUsefulLifeMonths(editingAsset.usefulLifeMonths);
      setDepreciationMethod(editingAsset.depreciationMethod);
      setLocation(editingAsset.location);
      setResponsibleEmployeeId(editingAsset.responsibleEmployeeId ?? '');
      setResponsibleName(editingAsset.responsibleName ?? '');
      setConservationState(editingAsset.conservationState);
      setWarrantyUntil(editingAsset.warrantyUntil ?? '');
      setInsurancePolicy(editingAsset.insurancePolicy ?? '');
      setInsuranceCompany(editingAsset.insuranceCompany ?? '');
      setInsuranceExpiresAt(editingAsset.insuranceExpiresAt ?? '');
      setInsuredValueCents(editingAsset.insuredValueCents ?? 0);
      setNextReviewDate(editingAsset.nextReviewDate ?? '');
      setNotes(editingAsset.notes ?? '');
    } else {
      setAssetCode('');
      setDescription('');
      setCategory('MOVEL_EXPOSITOR');
      setBrand('');
      setModelName('');
      setSerialNumber('');
      setPhotoDataUrl(null);
      setAcquiredAt(todayIsoDateSP());
      setSupplierId('');
      setSupplierName('');
      setPurchaseDocument('');
      setAcquisitionCostCents(0);
      setResidualValueCents(0);
      setUsefulLifeMonths(60);
      setDepreciationMethod('LINEAR');
      setLocation('Balcão da Loja');
      setResponsibleEmployeeId('');
      setResponsibleName('');
      setConservationState('NOVO');
      setWarrantyUntil('');
      setInsurancePolicy('');
      setInsuranceCompany('');
      setInsuranceExpiresAt('');
      setInsuredValueCents(0);
      setNextReviewDate('');
      setNotes('');
    }
  }, [open, editingAsset]);

  if (!open) return null;

  const handlePhotoUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const compressed = await compressSingleRasterPhoto(file);
      setPhotoDataUrl(compressed);
    } catch (err) {
      showToast({
        title: 'Falha na foto do bem',
        description: err instanceof Error ? err.message : 'Tente outra imagem.',
        tone: 'error',
      });
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const payload = {
        assetCode: editingAsset ? undefined : assetCode.trim() || undefined,
        description: description.trim(),
        category,
        brand: brand.trim() || null,
        modelName: modelName.trim() || null,
        serialNumber: serialNumber.trim() || null,
        photoDataUrl,
        acquiredAt,
        supplierId: supplierId || null,
        supplierName: supplierName.trim() || null,
        purchaseDocument: purchaseDocument.trim() || null,
        acquisitionCostCents,
        residualValueCents,
        usefulLifeMonths,
        depreciationMethod,
        location: location.trim(),
        responsibleEmployeeId: responsibleEmployeeId || null,
        responsibleName: responsibleName.trim() || null,
        conservationState,
        warrantyUntil: warrantyUntil || null,
        insurancePolicy: insurancePolicy.trim() || null,
        insuranceCompany: insuranceCompany.trim() || null,
        insuranceExpiresAt: insuranceExpiresAt || null,
        insuredValueCents: insuredValueCents > 0 ? insuredValueCents : null,
        nextReviewDate: nextReviewDate || null,
        notes: notes.trim() || null,
      };

      if (editingAsset) {
        await apiFetch(`/api/v1/fixed-assets/${editingAsset.id}`, {
          method: 'PATCH',
          body: payload,
        });
        showToast({title: 'Ficha patrimonial atualizada', tone: 'success'});
      } else {
        await apiFetch('/api/v1/fixed-assets', {
          method: 'POST',
          body: payload,
        });
        showToast({title: 'Bem patrimonial cadastrado na loja', tone: 'success'});
      }
      onSaved();
      onClose();
    } catch (err) {
      showToast({
        title: 'Não foi possível salvar o bem',
        description: err instanceof Error ? err.message : 'Verifique os dados informados.',
        tone: 'error',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="fixed-asset-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs"
    >
      <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            <h2
              id="fixed-asset-modal-title"
              className="text-lg font-bold text-slate-900 dark:text-white"
            >
              {editingAsset
                ? `Editar ficha — ${editingAsset.assetCode}`
                : 'Novo Bem Patrimonial de Uso Próprio'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Bens de uso interno da loja (nunca misturados com mercadorias de venda nem acervo de locação).
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar janela"
            className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 space-y-5 overflow-y-auto p-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <FormField
              label="Código Patrimonial"
              hint={editingAsset ? 'Código fixo do bem' : 'Vazio gera BEM-0001 automaticamente'}
            >
              <input
                type="text"
                disabled={Boolean(editingAsset)}
                value={assetCode}
                onChange={(e) => setAssetCode(e.target.value.toUpperCase())}
                placeholder="BEM-0001"
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 font-mono text-sm text-slate-900 uppercase disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>

            <FormField label="Descrição do Bem" required className="sm:col-span-2">
              <input
                type="text"
                required
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Ex.: Balcão Caixa Principal ou Impressora Térmica Elgin"
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
            <FormField label="Categoria" required className="sm:col-span-2">
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as FixedAssetCategory)}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                {Object.entries(FIXED_ASSET_CATEGORY_LABELS).map(([k, lbl]) => (
                  <option key={k} value={k}>
                    {lbl}
                  </option>
                ))}
              </select>
            </FormField>

            <FormField label="Marca">
              <input
                type="text"
                value={brand}
                onChange={(e) => setBrand(e.target.value)}
                placeholder="Ex.: Elgin / Dell"
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>

            <FormField label="Modelo / Nº Série">
              <input
                type="text"
                value={serialNumber}
                onChange={(e) => setSerialNumber(e.target.value)}
                placeholder="S/N ou modelo"
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
            <FormField label="Data Aquisição">
              <DatePicker value={acquiredAt} onChange={setAcquiredAt} />
            </FormField>
            <FormField label="Fornecedor">
              <select
                value={supplierId}
                onChange={(e) => {
                  const sid = e.target.value;
                  setSupplierId(sid);
                  const found = suppliers.find((s) => s.id === sid);
                  if (found) setSupplierName(found.name);
                }}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                <option value="">Outro / informar manual</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </FormField>
            <FormField label="Nome Fornecedor (se manual)">
              <input
                type="text"
                value={supplierName}
                onChange={(e) => setSupplierName(e.target.value)}
                placeholder="Fornecedor"
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>
            <FormField label="Nota Fiscal / Doc.">
              <input
                type="text"
                value={purchaseDocument}
                onChange={(e) => setPurchaseDocument(e.target.value)}
                placeholder="NF 001234"
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>
          </div>

          <div className="grid grid-cols-1 gap-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4 sm:grid-cols-4 dark:border-slate-800 dark:bg-slate-950/60">
            <FormField label="Custo de Aquisição">
              <MoneyInput
                valueCents={acquisitionCostCents}
                onChangeCents={setAcquisitionCostCents}
                disabled={Boolean(editingAsset)}
              />
            </FormField>
            <FormField label="Valor Residual">
              <MoneyInput
                valueCents={residualValueCents}
                onChangeCents={setResidualValueCents}
                disabled={Boolean(editingAsset)}
              />
            </FormField>
            <FormField label="Vida Útil (meses)">
              <input
                type="number"
                min={1}
                max={600}
                disabled={Boolean(editingAsset)}
                value={usefulLifeMonths}
                onChange={(e) => setUsefulLifeMonths(Math.max(1, Number(e.target.value) || 60))}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm tabular-nums text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>
            <FormField label="Método Depreciação">
              <select
                disabled={Boolean(editingAsset)}
                value={depreciationMethod}
                onChange={(e) => setDepreciationMethod(e.target.value as DepreciationMethod)}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                {Object.entries(DEPRECIATION_METHOD_LABELS).map(([k, lbl]) => (
                  <option key={k} value={k}>
                    {lbl}
                  </option>
                ))}
              </select>
            </FormField>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <FormField label="Localização na Loja" required>
              <input
                type="text"
                required
                disabled={Boolean(editingAsset)}
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="Ex.: Caixa 1 / Estoque Fundo / Escritório"
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>
            <FormField label="Responsável Interno">
              <select
                disabled={Boolean(editingAsset)}
                value={responsibleEmployeeId}
                onChange={(e) => {
                  const id = e.target.value;
                  setResponsibleEmployeeId(id);
                  const emp = employees.find((item) => item.id === id);
                  if (emp) setResponsibleName(emp.name);
                }}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                <option value="">Sem responsável vinculado</option>
                {employees.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.name} ({emp.jobTitle})
                  </option>
                ))}
              </select>
            </FormField>
            <FormField label="Estado de Conservação">
              <select
                disabled={Boolean(editingAsset)}
                value={conservationState}
                onChange={(e) => setConservationState(e.target.value as FixedAssetConservation)}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                {Object.entries(FIXED_ASSET_CONSERVATION_LABELS).map(([k, lbl]) => (
                  <option key={k} value={k}>
                    {lbl}
                  </option>
                ))}
              </select>
            </FormField>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
            <FormField label="Garantia até">
              <DatePicker value={warrantyUntil} onChange={setWarrantyUntil} />
            </FormField>
            <FormField label="Apólice de Seguro">
              <input
                type="text"
                value={insurancePolicy}
                onChange={(e) => setInsurancePolicy(e.target.value)}
                placeholder="Nº Apólice"
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>
            <FormField label="Vencimento Seguro">
              <DatePicker value={insuranceExpiresAt} onChange={setInsuranceExpiresAt} />
            </FormField>
            <FormField label="Próxima Revisão">
              <DatePicker value={nextReviewDate} onChange={setNextReviewDate} />
            </FormField>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <FormField label="Foto do Bem (opcional)">
              <div className="flex items-center gap-3">
                {photoDataUrl ? (
                  <img
                    src={photoDataUrl}
                    alt="Foto do bem"
                    className="h-14 w-14 rounded-xl border border-slate-200 object-cover dark:border-slate-700"
                  />
                ) : null}
                <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200">
                  <ImagePlus className="h-4 w-4 text-violet-600" />
                  <span>{photoDataUrl ? 'Trocar foto' : 'Enviar foto'}</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="sr-only"
                    onChange={handlePhotoUpload}
                  />
                </label>
                {photoDataUrl && (
                  <button
                    type="button"
                    onClick={() => setPhotoDataUrl(null)}
                    aria-label="Remover foto"
                    className="rounded-lg p-2 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950 cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            </FormField>
            <FormField label="Observações" className="sm:col-span-2">
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Detalhes adicionais para seguradora, contabilidade ou manutenção"
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>
          </div>

          <div className="flex items-center justify-end gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[44px] rounded-xl bg-violet-600 px-5 py-2 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-60 cursor-pointer"
            >
              {submitting ? 'Salvando...' : editingAsset ? 'Salvar alterações' : 'Cadastrar bem'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
