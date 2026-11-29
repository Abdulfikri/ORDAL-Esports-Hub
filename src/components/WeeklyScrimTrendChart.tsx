import React, { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { CalendarDays, Clock, RotateCcw, Swords } from 'lucide-react';
import type { ScrimGame, ScrimSession } from '../types';

interface WeeklyScrimTrendChartProps {
  scrims: ScrimSession[];
}

type ChartMode = 'weekday' | 'weekly';
type GameFilter = 'ALL' | ScrimGame;

const BASE_TIME_SLOTS = ['20:00 WIB', '22:00 WIB'];

const SLOT_COLORS = ['#00F0FF', '#CCFF00', '#F59E0B', '#FB7185', '#A78BFA'];

const WEEKDAYS_ORDERED = [
  { dayIndex: 1, short: 'Sen', full: 'Senin' },
  { dayIndex: 2, short: 'Sel', full: 'Selasa' },
  { dayIndex: 3, short: 'Rab', full: 'Rabu' },
  { dayIndex: 4, short: 'Kam', full: 'Kamis' },
  { dayIndex: 5, short: 'Jum', full: 'Jumat' },
  { dayIndex: 6, short: 'Sab', full: 'Sabtu' },
  { dayIndex: 0, short: 'Min', full: 'Minggu' },
];

const SHORT_MONTHS_ID = [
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

function parseIsoDateLocal(iso?: string): Date | null {
  if (!iso) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return null;
  return new Date(year, month - 1, day);
}

function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getMondayStart(d: Date): Date {
  const copy = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const jsDay = copy.getDay(); // 0=Sun..6=Sat
  const diff = jsDay === 0 ? -6 : 1 - jsDay;
  copy.setDate(copy.getDate() + diff);
  return copy;
}

function formatWeekShortLabel(monday: Date): string {
  return `${monday.getDate()} ${SHORT_MONTHS_ID[monday.getMonth()]}`;
}

function formatWeekFullRange(monday: Date): string {
  const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6);
  if (monday.getMonth() === sunday.getMonth() && monday.getFullYear() === sunday.getFullYear()) {
    return `${monday.getDate()}–${sunday.getDate()} ${SHORT_MONTHS_ID[monday.getMonth()]} ${monday.getFullYear()}`;
  }
  return `${monday.getDate()} ${SHORT_MONTHS_ID[monday.getMonth()]} – ${sunday.getDate()} ${SHORT_MONTHS_ID[sunday.getMonth()]} ${sunday.getFullYear()}`;
}

function sortTimeSlotLabel(a: string, b: string): number {
  const extractMinutes = (s: string) => {
    const m = /(\d{1,2})[:.](\d{2})/.exec(s);
    if (!m) return 9999;
    return Number(m[1]) * 60 + Number(m[2]);
  };
  return extractMinutes(a) - extractMinutes(b) || a.localeCompare(b);
}

interface ChartDatum {
  key: string;
  label: string;
  fullLabel: string;
  total: number;
  [slot: string]: string | number;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{
    dataKey?: string;
    name?: string;
    value?: number;
    color?: string;
    payload?: ChartDatum;
  }>;
}

const ScrimTrendTooltip: React.FC<CustomTooltipProps> = ({ active, payload }) => {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0]?.payload;
  if (!point) return null;

  return (
    <div className="bg-[#0A0C10]/95 border border-white/15 rounded-[6px] p-3.5 shadow-[0_12px_32px_rgba(0,0,0,0.65)] min-w-[210px]">
      <div className="font-telemetry text-[11px] font-bold uppercase tracking-[0.06em] text-[#F8FAFC] pb-2 mb-2 border-b border-white/[0.08]">
        {point.fullLabel}
      </div>
      <div className="space-y-1.5 font-telemetry text-xs">
        {payload.map((entry) => (
          <div key={String(entry.dataKey)} className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-2 text-[#CBD5E1]">
              <span
                className="w-2 h-2 rounded-xs shrink-0"
                style={{ backgroundColor: entry.color }}
              />
              {entry.name}
            </span>
            <span className="font-bold tabular-nums" style={{ color: entry.color }}>
              {entry.value ?? 0} Scrim
            </span>
          </div>
        ))}
        <div className="flex items-center justify-between gap-4 pt-1.5 mt-1 border-t border-white/[0.08]">
          <span className="text-[#94A3B8]">Total Sesi</span>
          <span className="font-bold text-[#F8FAFC] tabular-nums">{point.total} Scrim</span>
        </div>
      </div>
    </div>
  );
};

export const WeeklyScrimTrendChart: React.FC<WeeklyScrimTrendChartProps> = ({ scrims }) => {
  const [chartMode, setChartMode] = useState<ChartMode>('weekday');
  const [gameFilter, setGameFilter] = useState<GameFilter>('ALL');
  const [excludeCancelled, setExcludeCancelled] = useState(true);
  const [hiddenSlots, setHiddenSlots] = useState<Record<string, boolean>>({});

  const allTimeSlots = useMemo(() => {
    const slotSet = new Set<string>(BASE_TIME_SLOTS);
    for (const s of scrims) {
      const slot = (s.timeSlot || '').trim();
      if (slot) slotSet.add(slot);
    }
    return Array.from(slotSet).sort(sortTimeSlotLabel);
  }, [scrims]);

  const filteredScrims = useMemo(() => {
    return scrims.filter((s) => {
      if (excludeCancelled && s.status === 'CANCELLED') return false;
      if (gameFilter !== 'ALL' && s.game !== gameFilter) return false;
      return Boolean(parseIsoDateLocal(s.date));
    });
  }, [scrims, excludeCancelled, gameFilter]);

  const activeSlots = useMemo(
    () => allTimeSlots.filter((slot) => !hiddenSlots[slot]),
    [allTimeSlots, hiddenSlots]
  );

  const weekdayData = useMemo<ChartDatum[]>(() => {
    return WEEKDAYS_ORDERED.map(({ dayIndex, short, full }) => {
      const row: ChartDatum = {
        key: String(dayIndex),
        label: short,
        fullLabel: full,
        total: 0,
      };
      for (const slot of allTimeSlots) {
        row[slot] = 0;
      }
      for (const sc of filteredScrims) {
        const d = parseIsoDateLocal(sc.date);
        if (!d || d.getDay() !== dayIndex) continue;
        const slot = (sc.timeSlot || BASE_TIME_SLOTS[0]).trim();
        row[slot] = Number(row[slot] || 0) + 1;
      }
      row.total = activeSlots.reduce((acc, slot) => acc + Number(row[slot] || 0), 0);
      return row;
    });
  }, [filteredScrims, allTimeSlots, activeSlots]);

  const weeklySeriesData = useMemo<ChartDatum[]>(() => {
    const weekMap = new Map<string, { monday: Date; counts: Record<string, number> }>();
    for (const sc of filteredScrims) {
      const d = parseIsoDateLocal(sc.date);
      if (!d) continue;
      const monday = getMondayStart(d);
      const key = toIsoDate(monday);
      let entry = weekMap.get(key);
      if (!entry) {
        entry = { monday, counts: {} };
        for (const slot of allTimeSlots) entry.counts[slot] = 0;
        weekMap.set(key, entry);
      }
      const slot = (sc.timeSlot || BASE_TIME_SLOTS[0]).trim();
      entry.counts[slot] = (entry.counts[slot] || 0) + 1;
    }

    return Array.from(weekMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-8)
      .map(([key, entry]) => {
        const row: ChartDatum = {
          key,
          label: `Mg ${formatWeekShortLabel(entry.monday)}`,
          fullLabel: `Minggu ${formatWeekFullRange(entry.monday)}`,
          total: 0,
        };
        for (const slot of allTimeSlots) {
          row[slot] = entry.counts[slot] || 0;
        }
        row.total = activeSlots.reduce((acc, slot) => acc + Number(row[slot] || 0), 0);
        return row;
      });
  }, [filteredScrims, allTimeSlots, activeSlots]);

  const chartData = chartMode === 'weekday' ? weekdayData : weeklySeriesData;

  const summary = useMemo(() => {
    const slotCounts = new Map<string, number>();
    for (const slot of allTimeSlots) slotCounts.set(slot, 0);
    for (const sc of filteredScrims) {
      const slot = (sc.timeSlot || BASE_TIME_SLOTS[0]).trim();
      slotCounts.set(slot, (slotCounts.get(slot) || 0) + 1);
    }

    let peakSlot = allTimeSlots[0] || '20:00 WIB';
    let peakSlotCount = 0;
    for (const [slot, count] of slotCounts.entries()) {
      if (count > peakSlotCount) {
        peakSlotCount = count;
        peakSlot = slot;
      }
    }

    const total = filteredScrims.length;
    const peakSlotShare = total > 0 ? Math.round((peakSlotCount / total) * 100) : 0;

    let peakDayLabel = '—';
    let peakDayCount = 0;
    for (const day of weekdayData) {
      const dayAllSlotsTotal = allTimeSlots.reduce((sum, slot) => sum + Number(day[slot] || 0), 0);
      if (dayAllSlotsTotal > peakDayCount) {
        peakDayCount = dayAllSlotsTotal;
        peakDayLabel = day.fullLabel;
      }
    }

    return {
      total,
      peakSlot,
      peakSlotCount,
      peakSlotShare,
      peakDayLabel,
      peakDayCount,
      slotCounts,
    };
  }, [filteredScrims, allTimeSlots, weekdayData]);

  const toggleSlotVisibility = (slot: string) => {
    setHiddenSlots((prev) => {
      const next = { ...prev, [slot]: !prev[slot] };
      const remaining = allTimeSlots.filter((s) => !next[s]);
      if (remaining.length === 0) return prev;
      return next;
    });
  };

  return (
    <section
      aria-label="Tren Pendaftaran Scrim Mingguan & Jam Operasional Terpadat"
      className="bg-[#12161F] border border-white/[0.08] rounded-[6px] p-5 sm:p-6 space-y-5"
    >
      {/* Header & Mode Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-white/[0.08]">
        <div>
          <h2 className="font-display text-xl font-bold uppercase text-[#F8FAFC] flex items-center gap-2">
            <Clock className="w-5 h-5 text-[#00F0FF] shrink-0" />
            <span>Tren Pendaftaran Scrim Mingguan &amp; Jam Operasional</span>
          </h2>
          <p className="text-xs text-[#94A3B8] mt-1">
            Distribusi jadwal booking scrim per hari dan slot jam operasional untuk memantau jam terpadat.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {/* Chart Mode Switcher */}
          <div className="inline-flex items-center p-1 bg-[#0A0C10] border border-white/[0.08] rounded-[4px]">
            <button
              type="button"
              onClick={() => setChartMode('weekday')}
              className={`min-h-[34px] px-3 py-1 font-telemetry text-[11px] font-bold uppercase rounded-[3px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                chartMode === 'weekday'
                  ? 'bg-[#00F0FF] text-[#0A0C10]'
                  : 'text-[#94A3B8] hover:text-[#F8FAFC]'
              }`}
            >
              Pola Hari (Sen–Min)
            </button>
            <button
              type="button"
              onClick={() => setChartMode('weekly')}
              className={`min-h-[34px] px-3 py-1 font-telemetry text-[11px] font-bold uppercase rounded-[3px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                chartMode === 'weekly'
                  ? 'bg-[#00F0FF] text-[#0A0C10]'
                  : 'text-[#94A3B8] hover:text-[#F8FAFC]'
              }`}
            >
              Tren Per Minggu
            </button>
          </div>
        </div>
      </div>

      {/* Filters & Interactive Slot Legend */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: 'ALL', label: 'Semua Game' },
              { id: 'POINT BLANK', label: 'Point Blank' },
              { id: 'FREE FIRE', label: 'Free Fire' },
              { id: 'EFOOTBALL', label: 'eFootball' },
            ] as const
          ).map((g) => {
            const active = gameFilter === g.id;
            return (
              <button
                key={g.id}
                type="button"
                onClick={() => setGameFilter(g.id)}
                className={`min-h-[34px] px-3 py-1 rounded-[4px] border font-telemetry text-[11px] font-semibold uppercase transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-[#CCFF00]/15 border-[#CCFF00] text-[#CCFF00]'
                    : 'bg-[#0A0C10] border-white/10 text-[#94A3B8] hover:text-[#F8FAFC]'
                }`}
              >
                {g.label}
              </button>
            );
          })}

          <label className="inline-flex items-center gap-2 px-3 min-h-[34px] bg-[#0A0C10] border border-white/10 rounded-[4px] font-telemetry text-[11px] text-[#CBD5E1] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={excludeCancelled}
              onChange={(e) => setExcludeCancelled(e.target.checked)}
              className="accent-[#00F0FF] cursor-pointer"
            />
            <span>Kecualikan Batal</span>
          </label>
        </div>

        {/* Interactive Operational Hour Legend */}
        <div className="flex flex-wrap items-center gap-2">
          {allTimeSlots.map((slot, idx) => {
            const color = SLOT_COLORS[idx % SLOT_COLORS.length];
            const isHidden = Boolean(hiddenSlots[slot]);
            const count = summary.slotCounts.get(slot) || 0;
            return (
              <button
                key={slot}
                type="button"
                aria-pressed={!isHidden}
                onClick={() => toggleSlotVisibility(slot)}
                className={`min-h-[34px] px-3 py-1 rounded-[4px] border inline-flex items-center gap-2 font-telemetry text-[11px] font-bold uppercase transition-opacity whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                  isHidden
                    ? 'bg-[#0A0C10] border-white/10 text-[#64748B] opacity-55'
                    : 'bg-[#0A0C10] border-white/15 text-[#F8FAFC] hover:border-white/30'
                }`}
              >
                <span
                  className="w-2.5 h-2.5 rounded-xs shrink-0"
                  style={{ backgroundColor: color }}
                />
                <span>{slot}</span>
                <span className="text-[#94A3B8]">({count})</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Summary Strip (Flat hairline layout, zero nested card clutter) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 py-3.5 border-y border-white/[0.08]">
        <div>
          <div className="font-telemetry text-[11px] uppercase tracking-[0.06em] text-[#94A3B8] flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-[#00F0FF]" />
            Jam Operasional Terpadat
          </div>
          <div className="mt-1 font-display text-2xl font-bold text-[#00F0FF] tabular-nums">
            {summary.total > 0 ? summary.peakSlot : '—'}
          </div>
          <div className="font-telemetry text-[11px] text-[#CBD5E1] tabular-nums mt-0.5">
            {summary.total > 0
              ? `${summary.peakSlotCount} sesi (${summary.peakSlotShare}% dari total pendaftaran)`
              : 'Belum ada sesi scrim pada filter ini'}
          </div>
        </div>

        <div className="sm:border-l sm:border-white/[0.08] sm:pl-4">
          <div className="font-telemetry text-[11px] uppercase tracking-[0.06em] text-[#94A3B8] flex items-center gap-1.5">
            <CalendarDays className="w-3.5 h-3.5 text-[#CCFF00]" />
            Hari Terpadat Mingguan
          </div>
          <div className="mt-1 font-display text-2xl font-bold text-[#CCFF00] tabular-nums">
            {summary.peakDayLabel}
          </div>
          <div className="font-telemetry text-[11px] text-[#CBD5E1] tabular-nums mt-0.5">
            {summary.peakDayCount > 0
              ? `${summary.peakDayCount} pendaftaran scrim terjadwal`
              : 'Belum ada hari puncak'}
          </div>
        </div>

        <div className="sm:border-l sm:border-white/[0.08] sm:pl-4">
          <div className="font-telemetry text-[11px] uppercase tracking-[0.06em] text-[#94A3B8] flex items-center gap-1.5">
            <Swords className="w-3.5 h-3.5 text-[#F8FAFC]" />
            Total Scrim Terpantau
          </div>
          <div className="mt-1 font-display text-2xl font-bold text-[#F8FAFC] tabular-nums">
            {summary.total} Sesi
          </div>
          <div className="font-telemetry text-[11px] text-[#94A3B8] tabular-nums mt-0.5">
            {allTimeSlots
              .map((slot) => `${slot}: ${summary.slotCounts.get(slot) || 0}`)
              .join(' · ')}
          </div>
        </div>
      </div>

      {/* Recharts Bar Chart Viewport */}
      {filteredScrims.length === 0 ? (
        <div className="h-[260px] flex flex-col items-center justify-center text-center gap-3 bg-[#0A0C10] border border-white/[0.06] rounded-[4px] p-6">
          <p className="font-telemetry text-xs text-[#94A3B8]">
            Tidak ada data pendaftaran scrim untuk filter game/status yang dipilih.
          </p>
          <button
            type="button"
            onClick={() => {
              setGameFilter('ALL');
              setExcludeCancelled(false);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white/[0.06] hover:bg-white/[0.1] border border-white/15 rounded-[4px] font-telemetry text-xs font-semibold uppercase text-[#F8FAFC] cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Filter
          </button>
        </div>
      ) : (
        <div className="h-[280px] w-full min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData} margin={{ top: 10, right: 12, left: -16, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.07)" vertical={false} />
              <XAxis
                dataKey="label"
                stroke="#94A3B8"
                tick={{ fill: '#94A3B8', fontSize: 11 }}
                tickLine={false}
                axisLine={{ stroke: 'rgba(255,255,255,0.12)' }}
              />
              <YAxis
                allowDecimals={false}
                stroke="#94A3B8"
                tick={{ fill: '#94A3B8', fontSize: 11 }}
                tickLine={false}
                axisLine={false}
              />
              <Tooltip
                cursor={{ fill: 'rgba(255,255,255,0.04)' }}
                content={<ScrimTrendTooltip />}
              />
              {activeSlots.map((slot) => {
                const idx = allTimeSlots.indexOf(slot);
                const color = SLOT_COLORS[(idx >= 0 ? idx : 0) % SLOT_COLORS.length];
                return (
                  <Bar
                    key={slot}
                    dataKey={slot}
                    name={slot}
                    stackId="scrim"
                    fill={color}
                    maxBarSize={44}
                    radius={
                      activeSlots[activeSlots.length - 1] === slot ? [4, 4, 0, 0] : [0, 0, 0, 0]
                    }
                  />
                );
              })}
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
};
