import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {parseBRLToCents, todayIsoDateSP, type RentalMaintenanceKind} from '@zinc/shared';
import {Wrench, X} from 'lucide-react';
import {useState, type FormEvent} from 'react';
import {apiFetch} from '../../lib/api.js';
import {useToast} from '../ui/index.js';

interface MaintenanceOrderModalProps {
  open: boolean;
  initialUnitId?: string;
  onClose: () => void;
  onCreated?: () => void;
}

interface CatalogRentalUnitRow {
  id: string;
  assetCode: string;
  status: string;
  rentalModel: {id: string; code: string; name: string};
}

export function MaintenanceOrderModal({
  open,
  initialUnitId,
  onClose,
  onCreated,
}: MaintenanceOrderModalProps) {
  const {showToast} = useToast();
  const queryClient = useQueryClient();

  const [rentalUnitId, setRentalUnitId] = useState(initialUnitId ?? '');
  const [serviceKind, setServiceKind] = useState<RentalMaintenanceKind>('MAINTENANCE');
  const [priority, setPriority] = useState<'LOW' | 'NORMAL' | 'HIGH' | 'URGENT'>('NORMAL');
  const [description, setDescription] = useState('');
  const [startDate, setStartDate] = useState(todayIsoDateSP());
  const [expectedEndDate, setExpectedEndDate] = useState('');
  const [costText, setCostText] = useState('0,00');
  const [providerName, setProviderName] = useState('');
  const [createFinancePayable, setCreateFinancePayable] = useState(false);

  const unitsQuery = useQuery({
    queryKey: ['rental-units-for-maint'],
    enabled: open,
    queryFn: async () => {
      const res = await apiFetch<{
        rentalModels: Array<{
          id: string;
          code: string;
          name: string;
          units: Array<{id: string; assetCode: string; status: string}>;
        }>;
      }>('/api/v1/catalog/rentals');
      const flat: CatalogRentalUnitRow[] = [];
      for (const m of res.rentalModels) {
        for (const u of m.units) {
          flat.push({
            id: u.id,
            assetCode: u.assetCode,
            status: u.status,
            rentalModel: {id: m.id, code: m.code, name: m.name},
          });
        }
      }
      return flat.sort((a, b) => a.assetCode.localeCompare(b.assetCode));
    },
  });

  const createMutation = useMutation({
    mutationFn: async () => {
      const costCents = Math.max(0, parseBRLToCents(costText || '0'));
      return apiFetch('/api/v1/rentals/maintenance', {
        method: 'POST',
        body: {
          rentalUnitId,
          serviceKind,
          priority,
          description: description.trim(),
          startDate,
          expectedEndDate: expectedEndDate || null,
          costCents,
          providerName: providerName.trim() || null,
          createFinancePayable: costCents > 0 && createFinancePayable,
        },
      });
    },
    onSuccess: () => {
      showToast({
        title: 'Ordem de manutenção/limpeza aberta',
        description: 'A unidade foi bloqueada na disponibilidade até conclusão.',
        tone: 'success',
      });
      void queryClient.invalidateQueries({queryKey: ['rental-maintenance']});
      void queryClient.invalidateQueries({queryKey: ['rental-agenda']});
      void queryClient.invalidateQueries({queryKey: ['rental-operational-summary']});
      setDescription('');
      setCostText('0,00');
      onCreated?.();
      onClose();
    },
    onError: (err: Error) => {
      showToast({title: 'Erro ao abrir ordem', description: err.message, tone: 'error'});
    },
  });

  if (!open) return null;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!rentalUnitId) {
      showToast({title: 'Selecione a peça do acervo', tone: 'warning'});
      return;
    }
    if (description.trim().length < 3) {
      showToast({title: 'Descreva o serviço de manutenção ou limpeza', tone: 'warning'});
      return;
    }
    createMutation.mutate();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="maint-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <Wrench className="h-5 w-5 text-amber-600" />
            <h2 id="maint-modal-title" className="text-lg font-bold text-slate-900 dark:text-white">
              Abrir Manutenção ou Limpeza do Acervo
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar janela"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-6">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Peça / Unidade física do acervo *
            </label>
            <select
              value={rentalUnitId}
              onChange={(e) => setRentalUnitId(e.target.value)}
              className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="">Selecione a unidade...</option>
              {(unitsQuery.data ?? []).map((u) => (
                <option key={u.id} value={u.id}>
                  {u.assetCode} — {u.rentalModel.name} ({u.status})
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Tipo de ordem
              </label>
              <select
                value={serviceKind}
                onChange={(e) => setServiceKind(e.target.value as RentalMaintenanceKind)}
                className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="MAINTENANCE">Manutenção estrutural</option>
                <option value="CLEANING">Limpeza / higienização</option>
                <option value="REPAIR">Reparo pós-avaria</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Prioridade
              </label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT')}
                className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="LOW">Baixa</option>
                <option value="NORMAL">Normal</option>
                <option value="HIGH">Alta</option>
                <option value="URGENT">Urgente</option>
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Descrição do problema / serviço *
            </label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Ex.: Pintura descascada na base do cilindro, lavagem da capa sublimada..."
              className="w-full rounded-xl border border-slate-200 bg-white p-3 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Data de início
              </label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Previsão de liberação
              </label>
              <input
                type="date"
                value={expectedEndDate}
                onChange={(e) => setExpectedEndDate(e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Custo estimado (R$)
              </label>
              <input
                type="text"
                value={costText}
                onChange={(e) => setCostText(e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-white px-3 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Responsável / oficina
              </label>
              <input
                type="text"
                value={providerName}
                onChange={(e) => setProviderName(e.target.value)}
                placeholder="Marcenaria / Lavanderia..."
                className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={createFinancePayable}
              onChange={(e) => setCreateFinancePayable(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 accent-violet-600"
            />
            Lançar custo automaticamente no Contas a Pagar
          </label>

          <div className="flex justify-end gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={createMutation.isPending}
              className="min-h-[42px] rounded-xl bg-amber-600 px-5 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
            >
              {createMutation.isPending ? 'Salvando...' : 'Bloquear & Abrir Ordem'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
