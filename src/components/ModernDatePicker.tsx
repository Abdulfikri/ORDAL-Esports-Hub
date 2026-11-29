import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Calendar, ChevronDown, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { addDaysToIsoDate, getWibTodayIso } from '../lib/scrimDate';

const MONTH_NAMES_ID = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

const MONTH_SHORT_ID = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
];

const WEEKDAY_SHORT_ID = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];

export interface DateCellMeta {
  disabled?: boolean;
  tone?: 'neutral' | 'partial' | 'blocked';
  note?: string;
}

interface ModernDatePickerProps {
  value: string;
  onChange: (isoDate: string) => void;
  minDate?: string;
  maxDate?: string;
  invalid?: boolean;
  placeholder?: string;
  ariaLabel?: string;
  quickPresetLabel?: string;
  getDateMeta?: (isoDate: string) => DateCellMeta | undefined;
  clearable?: boolean;
  compact?: boolean;
}

function parseIsoParts(iso: string): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]) - 1;
  const day = Number(m[3]);
  const check = new Date(Date.UTC(year, month, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

function toIsoDate(year: number, month: number, day: number): string {
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function formatIndonesianDateLabel(iso: string): string {
  const parts = parseIsoParts(iso);
  if (!parts) return '';
  const d = new Date(Date.UTC(parts.year, parts.month, parts.day));
  const weekday = WEEKDAY_SHORT_ID[d.getUTCDay()];
  return `${weekday}, ${parts.day} ${MONTH_SHORT_ID[parts.month]} ${parts.year}`;
}

export const ModernDatePicker: React.FC<ModernDatePickerProps> = ({
  value,
  onChange,
  minDate,
  maxDate,
  invalid = false,
  placeholder = 'Pilih tanggal',
  ariaLabel = 'Pilih tanggal',
  quickPresetLabel,
  getDateMeta,
  clearable = false,
  compact = false,
}) => {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; width: number }>({
    top: 0,
    left: 0,
    width: 316,
  });

  const todayIso = useMemo(() => getWibTodayIso(), []);
  const anchorParts = useMemo(
    () =>
      parseIsoParts(value) ||
      (minDate ? parseIsoParts(minDate) : null) ||
      parseIsoParts(todayIso) || { year: 2026, month: 0, day: 1 },
    [value, minDate, todayIso]
  );

  const [viewYear, setViewYear] = useState(anchorParts.year);
  const [viewMonth, setViewMonth] = useState(anchorParts.month);

  const updatePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const popoverWidth = Math.min(324, window.innerWidth - 24);
    const estimatedHeight = 376;
    const spaceBelow = window.innerHeight - rect.bottom;
    const openAbove = spaceBelow < estimatedHeight && rect.top > spaceBelow;
    const top = openAbove
      ? Math.max(12, rect.top - estimatedHeight - 8)
      : Math.min(window.innerHeight - estimatedHeight - 12, rect.bottom + 8);
    const left = Math.max(
      12,
      Math.min(rect.left, window.innerWidth - popoverWidth - 12)
    );
    setCoords({ top, left, width: popoverWidth });
  }, []);

  useEffect(() => {
    if (open) {
      setViewYear(anchorParts.year);
      setViewMonth(anchorParts.month);
      updatePosition();
    }
  }, [open, anchorParts.year, anchorParts.month, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current?.contains(target) ||
        popoverRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    const handleReposition = () => updatePosition();
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
  }, [open, updatePosition]);

  const calendarCells = useMemo(() => {
    const firstWeekday = new Date(Date.UTC(viewYear, viewMonth, 1)).getUTCDay();
    const daysInMonth = new Date(Date.UTC(viewYear, viewMonth + 1, 0)).getUTCDate();
    const prevMonthDays = new Date(Date.UTC(viewYear, viewMonth, 0)).getUTCDate();

    const cells: Array<{
      iso: string;
      day: number;
      inCurrentMonth: boolean;
    }> = [];

    for (let i = firstWeekday - 1; i >= 0; i--) {
      const day = prevMonthDays - i;
      const prevMonth = viewMonth === 0 ? 11 : viewMonth - 1;
      const prevYear = viewMonth === 0 ? viewYear - 1 : viewYear;
      cells.push({
        iso: toIsoDate(prevYear, prevMonth, day),
        day,
        inCurrentMonth: false,
      });
    }

    for (let day = 1; day <= daysInMonth; day++) {
      cells.push({
        iso: toIsoDate(viewYear, viewMonth, day),
        day,
        inCurrentMonth: true,
      });
    }

    const remaining = 42 - cells.length;
    for (let day = 1; day <= remaining; day++) {
      const nextMonth = viewMonth === 11 ? 0 : viewMonth + 1;
      const nextYear = viewMonth === 11 ? viewYear + 1 : viewYear;
      cells.push({
        iso: toIsoDate(nextYear, nextMonth, day),
        day,
        inCurrentMonth: false,
      });
    }

    return cells;
  }, [viewYear, viewMonth]);

  const handlePrevMonth = () => {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const handleSelectDate = (iso: string) => {
    onChange(iso);
    setOpen(false);
  };

  const displayLabel = formatIndonesianDateLabel(value);
  const presetDates = useMemo(() => {
    const base = minDate || todayIso;
    return [
      {
        label: quickPresetLabel || (minDate ? 'Terawal' : 'Hari Ini'),
        iso: base,
      },
      {
        label: '+3 Hari',
        iso: addDaysToIsoDate(base, 3),
      },
      {
        label: '+7 Hari',
        iso: addDaysToIsoDate(base, 7),
      },
    ];
  }, [minDate, todayIso, quickPresetLabel]);

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className={`w-full ${
          compact ? 'min-h-[38px] px-3 py-2 text-xs' : 'min-h-[44px] px-3.5 py-2.5 text-sm'
        } bg-[#0B0E14] border rounded-lg flex items-center justify-between gap-2 text-left transition-all cursor-pointer focus:outline-none focus-visible:ring-2 ${
          invalid
            ? 'border-[#FF2E5B] focus-visible:ring-[#FF2E5B]/25'
            : open
              ? 'border-[#00F0FF] ring-2 ring-[#00F0FF]/20'
              : 'border-white/12 hover:border-white/25 focus-visible:border-[#00F0FF] focus-visible:ring-[#00F0FF]/20'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <Calendar
            className={`${compact ? 'w-3.5 h-3.5' : 'w-4 h-4'} shrink-0 ${
              invalid ? 'text-[#FF2E5B]' : 'text-[#00F0FF]'
            }`}
          />
          <span
            className={`font-telemetry truncate tabular-nums ${
              displayLabel ? 'text-[#F8FAFC] font-medium' : 'text-[#64748B]'
            }`}
          >
            {displayLabel || placeholder}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {clearable && value && (
            <span
              role="button"
              tabIndex={0}
              aria-label="Hapus tanggal"
              onClick={(e) => {
                e.stopPropagation();
                onChange('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  e.stopPropagation();
                  onChange('');
                }
              }}
              className="p-0.5 rounded text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-white/10"
            >
              <X className="w-3.5 h-3.5" />
            </span>
          )}
          <ChevronDown
            className={`w-4 h-4 text-[#94A3B8] transition-transform duration-150 ${
              open ? 'rotate-180 text-[#00F0FF]' : ''
            }`}
          />
        </div>
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-label="Kalender Pilih Tanggal"
            style={{ top: coords.top, left: coords.left, width: coords.width }}
            className="fixed z-[120] bg-[#12161F] border border-white/[0.14] rounded-xl shadow-[0_24px_60px_rgba(0,0,0,0.82)] p-4 space-y-3.5"
          >
            {/* Quick Date Presets */}
            <div className="grid grid-cols-3 gap-1.5">
              {presetDates.map((preset) => {
                const isActive = value === preset.iso;
                const disabled = Boolean(
                  (minDate && preset.iso < minDate) || (maxDate && preset.iso > maxDate)
                );
                return (
                  <button
                    key={preset.label}
                    type="button"
                    disabled={disabled}
                    onClick={() => handleSelectDate(preset.iso)}
                    className={`py-1.5 px-2 rounded-md font-telemetry text-[11px] font-medium transition-colors whitespace-nowrap truncate ${
                      isActive
                        ? 'bg-[#00F0FF]/15 text-[#00F0FF] border border-[#00F0FF]/60'
                        : disabled
                          ? 'bg-[#0B0E14] text-[#475569] opacity-50 cursor-not-allowed border border-transparent'
                          : 'bg-[#0B0E14] text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-white/[0.05] border border-white/[0.06] cursor-pointer'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>

            {/* Month & Year Navigation */}
            <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-white/[0.08]">
              <button
                type="button"
                onClick={handlePrevMonth}
                aria-label="Bulan sebelumnya"
                className="w-8 h-8 rounded-lg bg-[#0B0E14] border border-white/[0.08] text-[#94A3B8] hover:text-[#F8FAFC] hover:border-[#00F0FF]/60 flex items-center justify-center transition-colors cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              <div className="font-display text-base font-bold uppercase tracking-[0.03em] text-[#F8FAFC]">
                {MONTH_NAMES_ID[viewMonth]} {viewYear}
              </div>

              <button
                type="button"
                onClick={handleNextMonth}
                aria-label="Bulan berikutnya"
                className="w-8 h-8 rounded-lg bg-[#0B0E14] border border-white/[0.08] text-[#94A3B8] hover:text-[#F8FAFC] hover:border-[#00F0FF]/60 flex items-center justify-center transition-colors cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            {/* Weekday Headers */}
            <div className="grid grid-cols-7 gap-1 text-center font-telemetry text-[11px] font-semibold text-[#64748B]">
              {WEEKDAY_SHORT_ID.map((w) => (
                <div key={w} className="py-1">
                  {w}
                </div>
              ))}
            </div>

            {/* Day Grid */}
            <div className="grid grid-cols-7 gap-1">
              {calendarCells.map((cell) => {
                const outOfRange = Boolean(
                  (minDate && cell.iso < minDate) || (maxDate && cell.iso > maxDate)
                );
                const meta = !outOfRange && getDateMeta ? getDateMeta(cell.iso) : undefined;
                const isDisabled = outOfRange || Boolean(meta?.disabled);
                const isSelected = value === cell.iso;
                const isToday = todayIso === cell.iso;
                const isBlockedTone = meta?.tone === 'blocked';
                const isPartialTone = meta?.tone === 'partial';

                return (
                  <button
                    key={cell.iso}
                    type="button"
                    disabled={isDisabled}
                    title={meta?.note || cell.iso}
                    onClick={() => handleSelectDate(cell.iso)}
                    className={`relative h-9 rounded-lg font-telemetry text-xs tabular-nums flex flex-col items-center justify-center transition-all ${
                      isSelected
                        ? 'bg-[#00F0FF] text-[#0A0C10] font-bold shadow-[0_0_16px_rgba(0,240,255,0.38)] cursor-pointer'
                        : isDisabled
                          ? 'text-[#475569]/55 cursor-not-allowed line-through'
                          : !cell.inCurrentMonth
                            ? 'text-[#64748B]/45 hover:bg-white/[0.04] hover:text-[#94A3B8] cursor-pointer'
                            : isBlockedTone
                              ? 'bg-[#FF2E5B]/10 text-[#FF7A95] hover:bg-[#FF2E5B]/20 border border-[#FF2E5B]/30 cursor-pointer'
                              : isPartialTone
                                ? 'bg-[#0B0E14] text-[#F8FAFC] hover:bg-white/[0.08] border border-[#CCFF00]/35 cursor-pointer'
                                : isToday
                                  ? 'bg-[#0B0E14] text-[#00F0FF] font-semibold ring-1 ring-[#00F0FF]/40 hover:bg-white/[0.06] cursor-pointer'
                                  : 'text-[#E2E8F0] hover:bg-white/[0.07] hover:text-[#F8FAFC] cursor-pointer'
                    }`}
                  >
                    <span>{cell.day}</span>
                    {!isSelected && !isDisabled && (isPartialTone || isBlockedTone) && (
                      <span
                        aria-hidden="true"
                        className={`absolute bottom-1 w-3 h-[2px] rounded-full ${
                          isBlockedTone ? 'bg-[#FF2E5B]' : 'bg-[#CCFF00]'
                        }`}
                      />
                    )}
                  </button>
                );
              })}
            </div>

            {/* Footer */}
            <div className="pt-2.5 border-t border-white/[0.08] flex items-center justify-between gap-2 font-telemetry text-[11px]">
              <span className="text-[#94A3B8] tabular-nums">
                {value ? value : 'Belum dipilih'}
              </span>
              {getDateMeta ? (
                <div className="flex items-center gap-2.5 text-[10px] text-[#94A3B8]">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-[2px] bg-[#CCFF00] inline-block rounded-full" />
                    Terisi
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-[2px] bg-[#FF2E5B] inline-block rounded-full" />
                    Penuh/Off
                  </span>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="text-[#00F0FF] font-semibold hover:underline cursor-pointer"
                >
                  Tutup
                </button>
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
