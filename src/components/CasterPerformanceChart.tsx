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
import { Award, CheckCircle2, Mic, RotateCcw } from 'lucide-react';
import type { ScrimGame, ScrimSession, Shoutcaster } from '../types';
import { formatRupiah } from './ScrimArena';

interface CasterPerformanceChartProps {
  casters: Shoutcaster[];
  scrims: ScrimSession[];
  compact?: boolean;
}

type GameFilter = 'ALL' | ScrimGame;
type StatusScope = 'ALL' | 'ACTIVE_ONLY';
type SortMode = 'MOST_GUIDED' | 'APPROVAL_RATE' | 'NAME';

interface CasterChartRow {
  id: string;
  name: string;
  alias: string;
  shortLabel: string;
  status: 'ACTIVE' | 'INACTIVE';
  rateCard: number;
  specialtyGames: ScrimGame[];
  confirmedMatches: number;
  scheduledMatches: number;
  pendingMatches: number;
  rejectedOrCancelled: number;
  guidedMatches: number;
  approvalRate: number;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{
    payload?: CasterChartRow;
  }>;
}

const CasterTooltip: React.FC<CustomTooltipProps> = ({ active, payload }) => {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0]?.payload;
  if (!row) return null;

  return (
    <div className="bg-[#0A0C10]/95 border border-white/15 rounded-[6px] p-3.5 shadow-[0_12px_32px_rgba(0,0,0,0.65)] min-w-[235px]">
      <div className="flex items-center justify-between gap-3 pb-2 mb-2 border-b border-white/[0.08]">
        <div>
          <div className="font-display text-sm font-bold uppercase text-[#F8FAFC] leading-tight">
            {row.name}
          </div>
          <div className="font-telemetry text-[10px] text-[#94A3B8] mt-0.5">
            @{row.alias} · {formatRupiah(row.rateCard)}/match
          </div>
        </div>
        <span
          className={`font-telemetry text-[10px] font-bold uppercase ${
            row.status === 'INACTIVE' ? 'text-[#FF2E5B]' : 'text-[#22C55E]'
          }`}
        >
          {row.status === 'INACTIVE' ? 'NONAKTIF' : 'AKTIF'}
        </span>
      </div>

      <div className="space-y-1.5 font-telemetry text-xs">
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-2 text-[#CBD5E1]">
            <span className="w-2 h-2 rounded-xs bg-[#00F0FF] shrink-0" />
            Match Selesai (Confirmed)
          </span>
          <span className="font-bold text-[#00F0FF] tabular-nums">{row.confirmedMatches}</span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-2 text-[#CBD5E1]">
            <span className="w-2 h-2 rounded-xs bg-[#CCFF00] shrink-0" />
            Terjadwal (Approved)
          </span>
          <span className="font-bold text-[#CCFF00] tabular-nums">{row.scheduledMatches}</span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-2 text-[#CBD5E1]">
            <span className="w-2 h-2 rounded-xs bg-[#FACC15] shrink-0" />
            Menunggu Approval
          </span>
          <span className="font-bold text-[#FACC15] tabular-nums">{row.pendingMatches}</span>
        </div>
        <div className="flex items-center justify-between gap-4 pt-1.5 mt-1 border-t border-white/[0.08]">
          <span className="text-[#94A3B8]">Total Match Dipandu</span>
          <span className="font-bold text-[#F8FAFC] tabular-nums">{row.guidedMatches} Match</span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-[#94A3B8]">Approval Rate</span>
          <span className="font-bold text-[#CBD5E1] tabular-nums">{row.approvalRate}%</span>
        </div>
        {row.rejectedOrCancelled > 0 && (
          <div className="flex items-center justify-between gap-4">
            <span className="text-[#94A3B8]">Ditolak / Dibatalkan</span>
            <span className="font-bold text-[#FF2E5B] tabular-nums">{row.rejectedOrCancelled}</span>
          </div>
        )}
      </div>
    </div>
  );
};

export const CasterPerformanceChart: React.FC<CasterPerformanceChartProps> = ({
  casters,
  scrims,
  compact = false,
}) => {
  const [gameFilter, setGameFilter] = useState<GameFilter>('ALL');
  const [statusScope, setStatusScope] = useState<StatusScope>('ALL');
  const [sortMode, setSortMode] = useState<SortMode>('MOST_GUIDED');
  const [visibleSeries, setVisibleSeries] = useState({
    confirmedMatches: true,
    scheduledMatches: true,
    pendingMatches: true,
  });

  const rows = useMemo<CasterChartRow[]>(() => {
    const relevantCasters = casters.filter((c) => {
      if (statusScope === 'ACTIVE_ONLY' && c.status === 'INACTIVE') return false;
      if (gameFilter !== 'ALL' && !c.specialtyGames.includes(gameFilter)) {
        const hasMatchInGame = scrims.some(
          (s) => s.casterId === c.id && s.game === gameFilter
        );
        if (!hasMatchInGame) return false;
      }
      return true;
    });

    const mapped = relevantCasters.map((c) => {
      const casterScrims = scrims.filter((s) => {
        if (s.casterId !== c.id) return false;
        if (gameFilter !== 'ALL' && s.game !== gameFilter) return false;
        return true;
      });

      let confirmedMatches = 0;
      let scheduledMatches = 0;
      let pendingMatches = 0;
      let rejectedOrCancelled = 0;

      for (const s of casterScrims) {
        if (s.status === 'CANCELLED' || s.casterApprovalStatus === 'REJECTED') {
          rejectedOrCancelled += 1;
          continue;
        }
        if (s.casterApprovalStatus === 'APPROVED') {
          if (s.status === 'CONFIRMED' || s.resultRecorded) {
            confirmedMatches += 1;
          } else {
            scheduledMatches += 1;
          }
        } else if (s.casterApprovalStatus === 'PENDING') {
          pendingMatches += 1;
        }
      }

      const guidedMatches = confirmedMatches + scheduledMatches;
      const decidedTotal = guidedMatches + rejectedOrCancelled;
      const approvalRate =
        decidedTotal > 0 ? Math.round((guidedMatches / decidedTotal) * 100) : 100;

      const shortLabel =
        c.name.length > 18 ? `${c.alias || c.name.slice(0, 15)}` : c.name;

      return {
        id: c.id,
        name: c.name,
        alias: c.alias || c.name,
        shortLabel,
        status: c.status,
        rateCard: c.rateCard,
        specialtyGames: c.specialtyGames,
        confirmedMatches,
        scheduledMatches,
        pendingMatches,
        rejectedOrCancelled,
        guidedMatches,
        approvalRate,
      };
    });

    return mapped.sort((a, b) => {
      if (sortMode === 'NAME') return a.name.localeCompare(b.name);
      if (sortMode === 'APPROVAL_RATE') {
        return b.approvalRate - a.approvalRate || b.guidedMatches - a.guidedMatches;
      }
      return (
        b.guidedMatches - a.guidedMatches ||
        b.confirmedMatches - a.confirmedMatches ||
        b.pendingMatches - a.pendingMatches ||
        a.name.localeCompare(b.name)
      );
    });
  }, [casters, scrims, gameFilter, statusScope, sortMode]);

  const summary = useMemo(() => {
    const totalGuided = rows.reduce((sum, r) => sum + r.guidedMatches, 0);
    const totalConfirmed = rows.reduce((sum, r) => sum + r.confirmedMatches, 0);
    const totalScheduled = rows.reduce((sum, r) => sum + r.scheduledMatches, 0);
    const totalPending = rows.reduce((sum, r) => sum + r.pendingMatches, 0);
    const avgGuided = rows.length > 0 ? (totalGuided / rows.length).toFixed(1) : '0.0';

    const topByGuided = [...rows].sort(
      (a, b) =>
        b.guidedMatches - a.guidedMatches || b.confirmedMatches - a.confirmedMatches
    )[0];

    const topShare =
      totalGuided > 0 && topByGuided
        ? Math.round((topByGuided.guidedMatches / totalGuided) * 100)
        : 0;

    return {
      totalGuided,
      totalConfirmed,
      totalScheduled,
      totalPending,
      avgGuided,
      topByGuided,
      topShare,
    };
  }, [rows]);

  const toggleSeries = (key: keyof typeof visibleSeries) => {
    setVisibleSeries((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      if (!next.confirmedMatches && !next.scheduledMatches && !next.pendingMatches) {
        return prev;
      }
      return next;
    });
  };

  const chartHeight = Math.max(compact ? 230 : 260, rows.length * 52 + 36);

  return (
    <section
      aria-label="Perbandingan Performa Caster Berdasarkan Jumlah Match"
      className="bg-[#12161F] border border-white/[0.08] rounded-[6px] p-5 sm:p-6 space-y-5"
    >
      {/* Header & Sort Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-white/[0.08]">
        <div>
          <h2 className="font-display text-xl font-bold uppercase text-[#F8FAFC] flex items-center gap-2">
            <Mic className="w-5 h-5 text-[#CCFF00] shrink-0" />
            <span>Perbandingan Performa Caster</span>
          </h2>
          <p className="text-xs text-[#94A3B8] mt-1">
            Perbandingan jumlah match yang dipandu antar shoutcaster berdasarkan status selesai, terjadwal, dan antrean approval.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="inline-flex items-center p-1 bg-[#0A0C10] border border-white/[0.08] rounded-[4px]">
            {(
              [
                { id: 'MOST_GUIDED', label: 'Match Terbanyak' },
                { id: 'APPROVAL_RATE', label: 'Approval Rate' },
                { id: 'NAME', label: 'Nama A–Z' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSortMode(opt.id)}
                className={`min-h-[34px] px-3 py-1 font-telemetry text-[11px] font-bold uppercase rounded-[3px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  sortMode === opt.id
                    ? 'bg-[#00F0FF] text-[#0A0C10]'
                    : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Filters & Interactive Series Legend */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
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

          <button
            type="button"
            onClick={() =>
              setStatusScope((prev) => (prev === 'ALL' ? 'ACTIVE_ONLY' : 'ALL'))
            }
            className={`min-h-[34px] px-3 py-1 rounded-[4px] border font-telemetry text-[11px] font-semibold uppercase transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              statusScope === 'ACTIVE_ONLY'
                ? 'bg-[#22C55E]/15 border-[#22C55E]/60 text-[#86EFAC]'
                : 'bg-[#0A0C10] border-white/10 text-[#CBD5E1] hover:text-[#F8FAFC]'
            }`}
          >
            {statusScope === 'ACTIVE_ONLY' ? 'Hanya Caster Aktif' : 'Semua Status Caster'}
          </button>
        </div>

        {/* Interactive Legend */}
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              {
                key: 'confirmedMatches',
                label: 'Selesai',
                color: '#00F0FF',
                count: summary.totalConfirmed,
              },
              {
                key: 'scheduledMatches',
                label: 'Terjadwal',
                color: '#CCFF00',
                count: summary.totalScheduled,
              },
              {
                key: 'pendingMatches',
                label: 'Pending',
                color: '#FACC15',
                count: summary.totalPending,
              },
            ] as const
          ).map((item) => {
            const active = visibleSeries[item.key];
            return (
              <button
                key={item.key}
                type="button"
                aria-pressed={active}
                onClick={() => toggleSeries(item.key)}
                className={`min-h-[34px] px-3 py-1 rounded-[4px] border inline-flex items-center gap-2 font-telemetry text-[11px] font-bold uppercase transition-opacity whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                  active
                    ? 'bg-[#0A0C10] border-white/15 text-[#F8FAFC] hover:border-white/30'
                    : 'bg-[#0A0C10] border-white/10 text-[#64748B] opacity-55'
                }`}
              >
                <span
                  className="w-2.5 h-2.5 rounded-xs shrink-0"
                  style={{ backgroundColor: item.color }}
                />
                <span>{item.label}</span>
                <span className="text-[#94A3B8]">({item.count})</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 py-3.5 border-y border-white/[0.08]">
        <div>
          <div className="font-telemetry text-[11px] uppercase tracking-[0.06em] text-[#94A3B8] flex items-center gap-1.5">
            <Award className="w-3.5 h-3.5 text-[#CCFF00]" />
            Caster Paling Produktif
          </div>
          <div className="mt-1 font-display text-2xl font-bold text-[#CCFF00] truncate">
            {summary.topByGuided && summary.totalGuided > 0
              ? summary.topByGuided.name
              : '—'}
          </div>
          <div className="font-telemetry text-[11px] text-[#CBD5E1] tabular-nums mt-0.5">
            {summary.topByGuided && summary.totalGuided > 0
              ? `${summary.topByGuided.guidedMatches} match dipandu (${summary.topShare}% kontribusi)`
              : 'Belum ada match terpandu pada filter ini'}
          </div>
        </div>

        <div className="sm:border-l sm:border-white/[0.08] sm:pl-4">
          <div className="font-telemetry text-[11px] uppercase tracking-[0.06em] text-[#94A3B8] flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-[#00F0FF]" />
            Total Match Dipandu
          </div>
          <div className="mt-1 font-display text-2xl font-bold text-[#00F0FF] tabular-nums">
            {summary.totalGuided} Match
          </div>
          <div className="font-telemetry text-[11px] text-[#CBD5E1] tabular-nums mt-0.5">
            {summary.totalConfirmed} selesai · {summary.totalScheduled} terjadwal
          </div>
        </div>

        <div className="sm:border-l sm:border-white/[0.08] sm:pl-4">
          <div className="font-telemetry text-[11px] uppercase tracking-[0.06em] text-[#94A3B8] flex items-center gap-1.5">
            <Mic className="w-3.5 h-3.5 text-[#F8FAFC]" />
            Rata-Rata Beban Caster
          </div>
          <div className="mt-1 font-display text-2xl font-bold text-[#F8FAFC] tabular-nums">
            {summary.avgGuided} Match
          </div>
          <div className="font-telemetry text-[11px] text-[#94A3B8] tabular-nums mt-0.5">
            {rows.length} shoutcaster ditampilkan · {summary.totalPending} menunggu approval
          </div>
        </div>
      </div>

      {/* Horizontal Comparison BarChart */}
      {rows.length === 0 ? (
        <div className="h-[230px] flex flex-col items-center justify-center text-center gap-3 bg-[#0A0C10] border border-white/[0.06] rounded-[4px] p-6">
          <p className="font-telemetry text-xs text-[#94A3B8]">
            Tidak ada data caster yang sesuai dengan filter game/status saat ini.
          </p>
          <button
            type="button"
            onClick={() => {
              setGameFilter('ALL');
              setStatusScope('ALL');
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white/[0.06] hover:bg-white/[0.1] border border-white/15 rounded-[4px] font-telemetry text-xs font-semibold uppercase text-[#F8FAFC] cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Filter
          </button>
        </div>
      ) : (
        <div style={{ height: chartHeight }} className="w-full min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={rows}
              layout="vertical"
              margin={{ top: 6, right: 20, left: 10, bottom: 4 }}
            >
              <CartesianGrid
                strokeDasharray="3 3"
                stroke="rgba(255,255,255,0.07)"
                horizontal={false}
              />
              <XAxis
                type="number"
                allowDecimals={false}
                stroke="#94A3B8"
                tick={{ fill: '#94A3B8', fontSize: 11 }}
                tickLine={false}
                axisLine={{ stroke: 'rgba(255,255,255,0.12)' }}
              />
              <YAxis
                type="category"
                dataKey="shortLabel"
                width={132}
                stroke="#94A3B8"
                tick={{ fill: '#E2E8F0', fontSize: 11 }}
                tickLine={false}
                axisLine={false}
              />
              <Tooltip
                cursor={{ fill: 'rgba(255,255,255,0.04)' }}
                content={<CasterTooltip />}
              />
              {visibleSeries.confirmedMatches && (
                <Bar
                  dataKey="confirmedMatches"
                  name="Match Selesai"
                  stackId="perf"
                  fill="#00F0FF"
                  barSize={24}
                  radius={
                    !visibleSeries.scheduledMatches && !visibleSeries.pendingMatches
                      ? [0, 4, 4, 0]
                      : [0, 0, 0, 0]
                  }
                />
              )}
              {visibleSeries.scheduledMatches && (
                <Bar
                  dataKey="scheduledMatches"
                  name="Terjadwal (Approved)"
                  stackId="perf"
                  fill="#CCFF00"
                  barSize={24}
                  radius={!visibleSeries.pendingMatches ? [0, 4, 4, 0] : [0, 0, 0, 0]}
                />
              )}
              {visibleSeries.pendingMatches && (
                <Bar
                  dataKey="pendingMatches"
                  name="Menunggu Approval"
                  stackId="perf"
                  fill="#FACC15"
                  barSize={24}
                  radius={[0, 4, 4, 0]}
                />
              )}
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
};
