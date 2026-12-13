import {
  DEPRECIATION_METHOD_LABELS,
  FIXED_ASSET_CONSERVATION_LABELS,
  FIXED_ASSET_STATUS_META,
  formatBRL,
  formatIsoDateBR,
  type DepreciationMethod,
  type FixedAssetConservation,
  type FixedAssetStatus,
} from '@zinc/shared';
import {AlertTriangle, ArrowRightLeft, QrCode, ShieldAlert, Wrench, X} from 'lucide-react';
import {useEffect, useState, type FormEvent} from 'react';
import {FormField, MoneyInput, StatusBadge, useToast} from '../ui/index.js';
import {apiFetch} from '../../lib/api.js';
import type {FixedAssetRecord} from './inventory-types.js';

interface FixedAssetDetailModalProps {
  assetId: string | null;
  canEdit: boolean;
  canAdjust: boolean;
  employees: Array<{id: string; name: string; jobTitle: string}>;
  onClose: () => void;
  onUpdated: () => void;
}

export function FixedAssetDetailModal({
  assetId,
  canEdit,
  canAdjust,
  employees,
  onClose,
  onUpdated,
}: FixedAssetDetailModalProps) {
  const {showToast} = useToast();
  const [asset, setAsset] = useState<FixedAssetRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [panelMode, setPanelMode] = useState<'NONE' | 'MOVE' | 'ADJUST'>('NONE');
  const [saving, setSaving] = useState(false);

  // Move / Maintenance fields
  const [moveEventType, setMoveEventType] = useState<
    'MOVEMENT_LOCATION' | 'CHANGE_RESPONSIBLE' | 'MAINTENANCE_START' | 'MAINTENANCE_RETURN'
  >('MOVEMENT_LOCATION');
  const [toLocation, setToLocation] = useState('');
  const [toResponsibleId, setToResponsibleId] = useState('');
  const [moveConservation, setMoveConservation] = useState<FixedAssetConservation>('BOM');
  const [moveCostCents, setMoveCostCents] = useState(0);
  const [moveJustification, setMoveJustification] = useState('');

  // Adjust / Write-off fields (authorized)
  const [adjustStatus, setAdjustStatus] = useState<FixedAssetStatus>('IN_USE');
  const [adjustConservation, setAdjustConservation] = useState<FixedAssetConservation>('BOM');
  const [adjustMethod, setAdjustMethod] = useState<DepreciationMethod>('LINEAR');
  const [adjustUsefulLife, setAdjustUsefulLife] = useState(60);
  const [adjustJustification, setAdjustJustification] = useState('');

  const loadDetail = async () => {
    if (!assetId) return;
    setLoading(true);
    try {
      const resp = await apiFetch<{asset: FixedAssetRecord}>(`/api/v1/fixed-assets/${assetId}`);
      setAsset(resp.asset);
      setToLocation(resp.asset.location);
      setToResponsibleId(resp.asset.responsibleEmployeeId ?? '');
      setMoveConservation(resp.asset.conservationState);
      setAdjustStatus(resp.asset.status);
      setAdjustConservation(resp.asset.conservationState);
      setAdjustMethod(resp.asset.depreciationMethod);
      setAdjustUsefulLife(resp.asset.usefulLifeMonths);
    } catch (err) {
      showToast({
        title: 'Erro ao carregar detalhes do patrimônio',
        description: err instanceof Error ? err.message : 'Tente novamente.',
        tone: 'error',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setPanelMode('NONE');
    setMoveJustification('');
    setAdjustJustification('');
    setMoveCostCents(0);
    if (assetId) {
      void loadDetail();
    } else {
      setAsset(null);
    }
  }, [assetId]);

  if (!assetId) return null;

  const handleMoveSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!asset) return;
    setSaving(true);
    try {
      await apiFetch(`/api/v1/fixed-assets/${asset.id}/move`, {
        method: 'POST',
        body: {
          eventType: moveEventType,
          toLocation: toLocation.trim() || null,
          responsibleEmployeeId: toResponsibleId || null,
          conservationState: moveConservation,
          costCents: moveCostCents,
          justification: moveJustification.trim(),
        },
      });
      showToast({title: 'Movimentação patrimonial registrada', tone: 'success'});
      setPanelMode('NONE');
      setMoveJustification('');
      await loadDetail();
      onUpdated();
    } catch (err) {
      showToast({
        title: 'Falha ao movimentar bem',
        description: err instanceof Error ? err.message : 'Confira os dados.',
        tone: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleAdjustSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!asset) return;
    setSaving(true);
    try {
      await apiFetch(`/api/v1/fixed-assets/${asset.id}/adjust`, {
        method: 'POST',
        body: {
          status: adjustStatus,
          conservationState: adjustConservation,
          depreciationMethod: adjustMethod,
          usefulLifeMonths: adjustUsefulLife,
          justification: adjustJustification.trim(),
        },
      });
      showToast({title: 'Ajuste/baixa patrimonial autorizado e registrado', tone: 'success'});
      setPanelMode('NONE');
      setAdjustJustification('');
      await loadDetail();
      onUpdated();
    } catch (err) {
      showToast({
        title: 'Ajuste não permitido ou inválido',
        description: err instanceof Error ? err.message : 'Verifique sua permissão e justificativa.',
        tone: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  const statusMeta = asset
    ? (FIXED_ASSET_STATUS_META[asset.status] ?? FIXED_ASSET_STATUS_META.IN_USE)
    : FIXED_ASSET_STATUS_META.IN_USE;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="fixed-asset-detail-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs"
    >
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div className="flex min-w-0 items-center gap-3">
            <span className="rounded-lg bg-slate-900 px-2.5 py-1 font-mono text-xs font-bold text-white dark:bg-slate-800">
              {asset?.assetCode ?? 'BEM'}
            </span>
            <h2
              id="fixed-asset-detail-title"
              className="truncate text-lg font-bold text-slate-900 dark:text-white"
            >
              {asset?.description ?? 'Carregando ficha patrimonial...'}
            </h2>
            {asset && <StatusBadge label={statusMeta.label} tone={statusMeta.tone} />}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar ficha patrimonial"
            className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto p-6">
          {loading || !asset ? (
            <p className="text-sm text-slate-500">Carregando dados detalhados...</p>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
                <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/50">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-500 uppercase">Identificação</span>
                    <span className="inline-flex items-center gap-1 font-mono text-xs text-slate-600 dark:text-slate-300">
                      <QrCode className="h-3.5 w-3.5 text-violet-600" />
                      {asset.qrCodePayload}
                    </span>
                  </div>
                  {asset.photoDataUrl && (
                    <img
                      src={asset.photoDataUrl}
                      alt={asset.description}
                      className="h-36 w-full rounded-xl object-cover"
                    />
                  )}
                  <dl className="space-y-1.5 text-xs">
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-500">Local:</dt>
                      <dd className="font-semibold text-slate-900 dark:text-white">{asset.location}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-500">Responsável:</dt>
                      <dd className="font-medium text-slate-800 dark:text-slate-200">
                        {asset.responsibleName || 'Não definido'}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-500">Conservação:</dt>
                      <dd className="font-medium text-slate-800 dark:text-slate-200">
                        {FIXED_ASSET_CONSERVATION_LABELS[asset.conservationState]}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-500">Aquisição:</dt>
                      <dd className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                        {formatIsoDateBR(asset.acquiredAt)}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-500">NF / Fornecedor:</dt>
                      <dd className="truncate text-slate-700 dark:text-slate-300">
                        {[asset.purchaseDocument, asset.supplierName].filter(Boolean).join(' · ') || '-'}
                      </dd>
                    </div>
                  </dl>
                </div>

                {/* Memória de cálculo demonstrativa de depreciação */}
                <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 md:col-span-2 dark:border-slate-800 dark:bg-slate-900">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Memória de Cálculo de Depreciação (Demonstrativo)
                    </h3>
                    <span className="font-mono text-xs font-semibold text-violet-700 dark:text-violet-300">
                      Valor Contábil: {formatBRL(asset.depreciation.bookValueCents)}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-3 rounded-xl bg-slate-50 p-3 dark:bg-slate-950">
                    <div>
                      <p className="text-[11px] text-slate-500">Custo Aquisição</p>
                      <p className="font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                        {formatBRL(asset.depreciation.acquisitionCostCents)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-500">Depreciação Acum.</p>
                      <p className="font-mono text-sm font-bold tabular-nums text-amber-700 dark:text-amber-300">
                        {formatBRL(asset.depreciation.accumulatedDepreciationCents)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-500">Quota Mensal</p>
                      <p className="font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                        {formatBRL(asset.depreciation.monthlyQuotaCents)}
                      </p>
                    </div>
                  </div>

                  <ul className="space-y-1 text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                    {asset.depreciation.memorySteps.map((step) => (
                      <li key={step} className="font-mono text-[11.5px] tabular-nums">
                        {step}
                      </li>
                    ))}
                  </ul>

                  <p className="rounded-lg bg-amber-50 p-2.5 text-[11px] leading-relaxed text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                    {asset.depreciation.accountingNotice}
                  </p>
                </div>
              </div>

              {asset.alerts.length > 0 && (
                <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/70 p-4 dark:border-amber-900/60 dark:bg-amber-950/30">
                  <div className="flex items-center gap-2 text-xs font-bold text-amber-900 dark:text-amber-200">
                    <AlertTriangle className="h-4 w-4" />
                    <span>Alertas de Garantia, Seguro e Revisão</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {asset.alerts.map((al, i) => (
                      <StatusBadge
                        key={`${al.kind}-${i}`}
                        label={al.title}
                        tone={al.severity === 'danger' ? 'danger' : al.severity === 'warning' ? 'warning' : 'info'}
                      />
                    ))}
                  </div>
                </div>
              )}

              {/* Ações operacionais & Ajuste autorizado */}
              <div className="flex flex-wrap items-center gap-2">
                {canEdit && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setPanelMode('MOVE');
                        setMoveEventType('MOVEMENT_LOCATION');
                      }}
                      className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 cursor-pointer"
                    >
                      <ArrowRightLeft className="h-4 w-4 text-violet-600" />
                      Movimentar / Trocar Responsável
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPanelMode('MOVE');
                        setMoveEventType(
                          asset.status === 'MAINTENANCE' ? 'MAINTENANCE_RETURN' : 'MAINTENANCE_START',
                        );
                      }}
                      className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 cursor-pointer"
                    >
                      <Wrench className="h-4 w-4 text-amber-600" />
                      {asset.status === 'MAINTENANCE' ? 'Retornar de Manutenção' : 'Enviar para Manutenção'}
                    </button>
                  </>
                )}

                {canAdjust && (
                  <button
                    type="button"
                    onClick={() => setPanelMode('ADJUST')}
                    className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-rose-300 bg-rose-50 px-4 py-2 text-xs font-semibold text-rose-800 hover:bg-rose-100 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200 cursor-pointer"
                  >
                    <ShieldAlert className="h-4 w-4" />
                    Baixa / Ajuste Patrimonial Autorizado
                  </button>
                )}
              </div>

              {panelMode === 'MOVE' && (
                <form
                  onSubmit={handleMoveSubmit}
                  className="space-y-4 rounded-xl border border-violet-200 bg-violet-50/40 p-4 dark:border-violet-900/50 dark:bg-violet-950/20"
                >
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                    Registrar Movimentação ou Manutenção
                  </h4>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <FormField label="Novo Local na Loja">
                      <input
                        type="text"
                        value={toLocation}
                        onChange={(e) => setToLocation(e.target.value)}
                        className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      />
                    </FormField>
                    <FormField label="Responsável">
                      <select
                        value={toResponsibleId}
                        onChange={(e) => setToResponsibleId(e.target.value)}
                        className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      >
                        <option value="">Sem alteração / sem vínculo</option>
                        {employees.map((emp) => (
                          <option key={emp.id} value={emp.id}>
                            {emp.name}
                          </option>
                        ))}
                      </select>
                    </FormField>
                    <FormField label="Custo de Manutenção (se houver)">
                      <MoneyInput valueCents={moveCostCents} onChangeCents={setMoveCostCents} />
                    </FormField>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <FormField label="Estado de Conservação">
                      <select
                        value={moveConservation}
                        onChange={(e) => setMoveConservation(e.target.value as FixedAssetConservation)}
                        className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      >
                        {Object.entries(FIXED_ASSET_CONSERVATION_LABELS).map(([k, lbl]) => (
                          <option key={k} value={k}>
                            {lbl}
                          </option>
                        ))}
                      </select>
                    </FormField>
                    <FormField label="Motivo / Justificativa" required className="sm:col-span-2">
                      <input
                        type="text"
                        required
                        minLength={3}
                        value={moveJustification}
                        onChange={(e) => setMoveJustification(e.target.value)}
                        placeholder="Ex.: Transferido do Caixa 2 para o Escritório ou revisão preventiva"
                        className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      />
                    </FormField>
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setPanelMode('NONE')}
                      className="min-h-[40px] rounded-xl border border-slate-300 px-3 text-xs font-semibold cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={saving}
                      className="min-h-[40px] rounded-xl bg-violet-600 px-4 text-xs font-semibold text-white hover:bg-violet-700 cursor-pointer"
                    >
                      {saving ? 'Registrando...' : 'Confirmar movimentação'}
                    </button>
                  </div>
                </form>
              )}

              {panelMode === 'ADJUST' && (
                <form
                  onSubmit={handleAdjustSubmit}
                  className="space-y-4 rounded-xl border border-rose-200 bg-rose-50/50 p-4 dark:border-rose-900/50 dark:bg-rose-950/20"
                >
                  <h4 className="text-sm font-bold text-rose-900 dark:text-rose-200">
                    Ajuste Contábil ou Baixa Patrimonial (Aprovação Autorizada)
                  </h4>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                    <FormField label="Nova Situação">
                      <select
                        value={adjustStatus}
                        onChange={(e) => setAdjustStatus(e.target.value as FixedAssetStatus)}
                        className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      >
                        {Object.entries(FIXED_ASSET_STATUS_META).map(([k, meta]) => (
                          <option key={k} value={k}>
                            {meta.label}
                          </option>
                        ))}
                      </select>
                    </FormField>
                    <FormField label="Conservação">
                      <select
                        value={adjustConservation}
                        onChange={(e) => setAdjustConservation(e.target.value as FixedAssetConservation)}
                        className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      >
                        {Object.entries(FIXED_ASSET_CONSERVATION_LABELS).map(([k, lbl]) => (
                          <option key={k} value={k}>
                            {lbl}
                          </option>
                        ))}
                      </select>
                    </FormField>
                    <FormField label="Método Depreciação">
                      <select
                        value={adjustMethod}
                        onChange={(e) => setAdjustMethod(e.target.value as DepreciationMethod)}
                        className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      >
                        {Object.entries(DEPRECIATION_METHOD_LABELS).map(([k, lbl]) => (
                          <option key={k} value={k}>
                            {lbl}
                          </option>
                        ))}
                      </select>
                    </FormField>
                    <FormField label="Vida Útil (meses)">
                      <input
                        type="number"
                        min={1}
                        max={600}
                        value={adjustUsefulLife}
                        onChange={(e) => setAdjustUsefulLife(Math.max(1, Number(e.target.value) || 60))}
                        className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      />
                    </FormField>
                  </div>
                  <FormField label="Justificativa Obrigatória para Auditoria" required>
                    <input
                      type="text"
                      required
                      minLength={5}
                      value={adjustJustification}
                      onChange={(e) => setAdjustJustification(e.target.value)}
                      placeholder="Descreva o motivo oficial do descarte, venda, perda ou reavaliação contábil"
                      className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </FormField>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setPanelMode('NONE')}
                      className="min-h-[40px] rounded-xl border border-slate-300 px-3 text-xs font-semibold cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={saving}
                      className="min-h-[40px] rounded-xl bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-700 cursor-pointer"
                    >
                      {saving ? 'Aplicando...' : 'Autorizar e gravar ajuste'}
                    </button>
                  </div>
                </form>
              )}

              {/* Histórico completo de eventos */}
              <div className="space-y-2">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Histórico de Movimentações, Inventários e Ajustes
                </h3>
                {(asset.events ?? []).length === 0 ? (
                  <p className="text-xs text-slate-500">Nenhum evento registrado até o momento.</p>
                ) : (
                  <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                    {(asset.events ?? []).map((ev) => (
                      <div key={ev.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs">
                        <div className="space-y-0.5">
                          <p className="font-semibold text-slate-900 dark:text-white">
                            {ev.eventType} · {ev.justification || 'Sem observação'}
                          </p>
                          <p className="text-slate-500">
                            Por {ev.actorName}
                            {ev.authorizedByName ? ` · Autorizado por ${ev.authorizedByName}` : ''}
                            {ev.fromLocation || ev.toLocation
                              ? ` · Local: ${ev.fromLocation || '-'} → ${ev.toLocation || '-'}`
                              : ''}
                          </p>
                        </div>
                        <span className="font-mono text-[11px] tabular-nums text-slate-500">
                          {new Date(ev.createdAt).toLocaleString('pt-BR')}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
