import {Check} from 'lucide-react';
import {useState, type ReactNode} from 'react';

export interface TabItem {
  id: string;
  label: string;
  content: ReactNode;
}

export function Tabs({items, defaultTab}: {items: TabItem[]; defaultTab?: string}) {
  const [active, setActive] = useState<string>(defaultTab ?? items[0]?.id ?? '');
  const current = items.find((t) => t.id === active) ?? items[0];

  return (
    <div className="space-y-4">
      <div
        role="tablist"
        className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 bg-slate-100/80 p-1 dark:border-slate-800 dark:bg-slate-950"
      >
        {items.map((item) => {
          const isSelected = item.id === current?.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => setActive(item.id)}
              className={`min-h-[40px] rounded-lg px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isSelected
                  ? 'bg-white text-violet-700 shadow-sm dark:bg-slate-900 dark:text-violet-300'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </div>
      {current && <div role="tabpanel">{current.content}</div>}
    </div>
  );
}

export interface StepperStep {
  id: string;
  label: string;
  description?: string;
}

export function Stepper({
  steps,
  currentStep,
}: {
  steps: StepperStep[];
  currentStep: number;
}) {
  return (
    <ol className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      {steps.map((step, index) => {
        const done = index < currentStep;
        const active = index === currentStep;
        return (
          <li key={step.id} className="flex items-center gap-3">
            <span
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold tabular-nums ${
                done
                  ? 'bg-emerald-600 text-white'
                  : active
                    ? 'bg-violet-600 text-white'
                    : 'border border-slate-300 bg-white text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400'
              }`}
            >
              {done ? <Check className="h-4 w-4" /> : index + 1}
            </span>
            <div className="min-w-0">
              <p
                className={`text-xs font-semibold ${
                  active
                    ? 'text-violet-700 dark:text-violet-300'
                    : 'text-slate-700 dark:text-slate-200'
                }`}
              >
                {step.label}
              </p>
              {step.description && (
                <p className="text-xs text-slate-500 dark:text-slate-400">{step.description}</p>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export interface WizardStep {
  id: string;
  title: string;
  description?: string;
  content: ReactNode;
}

export function Wizard({
  steps,
  onComplete,
  completeLabel = 'Concluir',
}: {
  steps: WizardStep[];
  onComplete: () => void;
  completeLabel?: string;
}) {
  const [stepIndex, setStepIndex] = useState(0);
  const current = steps[stepIndex];
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === steps.length - 1;

  if (!current) return null;

  return (
    <div className="space-y-6 rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
      <Stepper
        steps={steps.map((s) => ({id: s.id, label: s.title, description: s.description}))}
        currentStep={stepIndex}
      />

      <div className="border-t border-slate-100 pt-5 dark:border-slate-800">{current.content}</div>

      <div className="flex items-center justify-between gap-3 border-t border-slate-100 pt-4 dark:border-slate-800">
        <button
          type="button"
          disabled={isFirst}
          onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
          className="min-h-[44px] rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
        >
          Voltar
        </button>

        {isLast ? (
          <button
            type="button"
            onClick={onComplete}
            className="min-h-[44px] rounded-xl bg-violet-600 px-5 py-2 text-sm font-semibold text-white hover:bg-violet-700 cursor-pointer"
          >
            {completeLabel}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setStepIndex((i) => Math.min(steps.length - 1, i + 1))}
            className="min-h-[44px] rounded-xl bg-violet-600 px-5 py-2 text-sm font-semibold text-white hover:bg-violet-700 cursor-pointer"
          >
            Avançar
          </button>
        )}
      </div>
    </div>
  );
}

export interface TimelineEntry {
  id: string;
  title: string;
  timestamp: string;
  actor?: string;
  detail?: string;
  status?: 'done' | 'current' | 'pending';
}

export function Timeline({items}: {items: TimelineEntry[]}) {
  return (
    <ol className="space-y-4">
      {items.map((item, idx) => {
        const isLast = idx === items.length - 1;
        const markerClass =
          item.status === 'done'
            ? 'bg-emerald-600 border-emerald-600'
            : item.status === 'current'
              ? 'bg-violet-600 border-violet-600'
              : 'bg-white border-slate-300 dark:bg-slate-900 dark:border-slate-600';
        return (
          <li key={item.id} className="relative flex gap-4">
            <div className="flex flex-col items-center">
              <span className={`mt-1 h-3 w-3 shrink-0 rounded-full border-2 ${markerClass}`} />
              {!isLast && <span className="mt-1 w-px flex-1 bg-slate-200 dark:bg-slate-800" />}
            </div>
            <div className="pb-2">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span className="font-mono tabular-nums">{item.timestamp}</span>
                {item.actor && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{item.actor}</span>
                  </>
                )}
              </div>
              <p className="mt-0.5 text-sm font-semibold text-slate-900 dark:text-white">
                {item.title}
              </p>
              {item.detail && (
                <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">{item.detail}</p>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
