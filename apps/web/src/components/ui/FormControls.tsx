import {formatBRL, parseBRLToCents} from '@zinc/shared';
import {Calendar} from 'lucide-react';
import {useEffect, useId, useState, type ReactNode} from 'react';

export interface FormFieldProps {
  label: string;
  required?: boolean;
  hint?: string;
  error?: string;
  children: ReactNode;
  htmlFor?: string;
  className?: string;
}

export function FormField({
  label,
  required,
  hint,
  error,
  children,
  htmlFor,
  className = '',
}: FormFieldProps) {
  return (
    <div className={`space-y-1.5 ${className}`.trim()}>
      <label
        htmlFor={htmlFor}
        className="flex items-center gap-1 text-xs font-semibold text-slate-700 dark:text-slate-200"
      >
        <span>{label}</span>
        {required && (
          <span className="text-rose-600 dark:text-rose-400" aria-hidden="true">
            *
          </span>
        )}
      </label>
      {children}
      {error ? (
        <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
          {error}
        </p>
      ) : hint ? (
        <p className="text-xs text-slate-500 dark:text-slate-400">{hint}</p>
      ) : null}
    </div>
  );
}

export interface MoneyInputProps {
  valueCents: number;
  onChangeCents: (cents: number) => void;
  id?: string;
  disabled?: boolean;
  placeholder?: string;
}

export function MoneyInput({
  valueCents,
  onChangeCents,
  id,
  disabled = false,
  placeholder = '0,00',
}: MoneyInputProps) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const safeCents = Number.isFinite(valueCents) ? valueCents : 0;
  const [text, setText] = useState<string>(() => (safeCents / 100).toFixed(2).replace('.', ','));

  useEffect(() => {
    setText((safeCents / 100).toFixed(2).replace('.', ','));
  }, [safeCents]);

  const handleBlur = () => {
    try {
      const parsed = parseBRLToCents(text || '0');
      const finalCents = Number.isFinite(parsed) ? parsed : safeCents;
      onChangeCents(finalCents);
      setText((finalCents / 100).toFixed(2).replace('.', ','));
    } catch {
      setText((safeCents / 100).toFixed(2).replace('.', ','));
    }
  };

  return (
    <div className="relative">
      <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 font-mono text-xs font-semibold text-slate-500 dark:text-slate-400">
        R$
      </span>
      <input
        id={inputId}
        type="text"
        inputMode="decimal"
        disabled={disabled}
        value={text}
        placeholder={placeholder}
        onChange={(e) => setText(e.target.value)}
        onBlur={handleBlur}
        aria-label={`Valor em reais (${formatBRL(safeCents)})`}
        className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white pl-10 pr-3.5 font-mono text-sm tabular-nums text-slate-900 focus:border-violet-600 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
      />
    </div>
  );
}

export interface DatePickerProps {
  value: string;
  onChange: (isoDate: string) => void;
  id?: string;
  min?: string;
  max?: string;
  label?: string;
}

export function DatePicker({value, onChange, id, min, max, label}: DatePickerProps) {
  const autoId = useId();
  const inputId = id ?? autoId;
  return (
    <div className="relative">
      <Calendar
        className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
        aria-hidden="true"
      />
      <input
        id={inputId}
        type="date"
        value={value}
        min={min}
        max={max}
        aria-label={label ?? 'Selecionar data'}
        onChange={(e) => onChange(e.target.value)}
        className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white pl-10 pr-3.5 font-mono text-sm tabular-nums text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
      />
    </div>
  );
}

export interface DateRangeValue {
  start: string;
  end: string;
}

export interface RangePickerProps {
  value: DateRangeValue;
  onChange: (next: DateRangeValue) => void;
}

export function RangePicker({value, onChange}: RangePickerProps) {
  const applyPreset = (days: number) => {
    const end = new Date();
    const start = new Date();
    start.setDate(end.getDate() - days);
    onChange({
      start: start.toISOString().slice(0, 10),
      end: end.toISOString().slice(0, 10),
    });
  };

  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <DatePicker
          label="Data inicial"
          value={value.start}
          max={value.end || undefined}
          onChange={(start) => onChange({...value, start})}
        />
        <DatePicker
          label="Data final"
          value={value.end}
          min={value.start || undefined}
          onChange={(end) => onChange({...value, end})}
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => applyPreset(0)}
          className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
        >
          Hoje
        </button>
        <button
          type="button"
          onClick={() => applyPreset(7)}
          className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
        >
          Últimos 7 dias
        </button>
        <button
          type="button"
          onClick={() => applyPreset(30)}
          className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
        >
          Últimos 30 dias
        </button>
      </div>
    </div>
  );
}
