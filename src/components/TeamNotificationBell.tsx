import React, { useEffect, useRef, useState } from 'react';
import { Bell, BellRing, CheckCheck, CheckCircle2, Trash2, XCircle } from 'lucide-react';
import { useEscapeKey } from '../hooks/useEscapeKey';
import type { InAppNotification } from '../types';

interface TeamNotificationBellProps {
  notifications: InAppNotification[];
  onMarkRead: (id: string) => void | Promise<void>;
  onMarkAllRead: () => void | Promise<void>;
  onDeleteNotification: (id: string) => void | Promise<void>;
  onInspectNotification?: (notif: InAppNotification) => void;
}

function formatNotifTime(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return iso;
  return (
    new Date(ts).toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }) + ' WIB'
  );
}

export const TeamNotificationBell: React.FC<TeamNotificationBellProps> = ({
  notifications,
  onMarkRead,
  onMarkAllRead,
  onDeleteNotification,
  onInspectNotification,
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const unreadCount = notifications.filter((n) => !n.read).length;

  useEscapeKey(open, () => setOpen(false));

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={
          unreadCount > 0
            ? `Notifikasi tim (${unreadCount} belum dibaca)`
            : 'Notifikasi tim'
        }
        title="Notifikasi Status Pendaftaran Turnamen"
        className={`relative min-h-[40px] min-w-[40px] px-2.5 flex items-center justify-center gap-1.5 rounded-[4px] border transition-colors cursor-pointer ${
          unreadCount > 0
            ? 'bg-[#00F0FF]/12 border-[#00F0FF]/50 text-[#00F0FF] hover:bg-[#00F0FF]/20'
            : 'bg-[#12161F] border-white/15 text-[#94A3B8] hover:text-[#F8FAFC] hover:border-white/30'
        }`}
      >
        {unreadCount > 0 ? (
          <BellRing className="w-4 h-4 shrink-0" />
        ) : (
          <Bell className="w-4 h-4 shrink-0" />
        )}
        {unreadCount > 0 && (
          <span className="px-1.5 py-0.5 bg-[#FF2E5B] text-white font-telemetry text-[10px] font-bold leading-none rounded-[2px] tabular-nums">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Pusat Notifikasi Tim"
          className="fixed sm:absolute right-3 sm:right-0 left-3 sm:left-auto top-[68px] sm:top-[calc(100%+8px)] sm:w-[400px] max-h-[78vh] flex flex-col bg-[#12161F] border border-white/15 rounded-[6px] shadow-[0_20px_60px_rgba(0,0,0,0.75)] z-50 overflow-hidden"
        >
          <div className="px-4 py-3 bg-[#0A0C10] border-b border-white/[0.08] flex items-center justify-between gap-2">
            <div>
              <div className="font-display text-sm font-bold uppercase tracking-[0.04em] text-[#F8FAFC]">
                Notifikasi Turnamen
              </div>
              <div className="font-telemetry text-[10px] uppercase tracking-[0.06em] text-[#94A3B8] tabular-nums">
                {unreadCount > 0
                  ? `${unreadCount} pemberitahuan belum dibaca`
                  : 'Semua notifikasi telah dibaca'}
              </div>
            </div>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={() => void onMarkAllRead()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white/[0.05] hover:bg-[#00F0FF]/15 border border-white/15 hover:border-[#00F0FF]/40 rounded-[4px] font-telemetry text-[10px] font-bold uppercase text-[#00F0FF] transition-colors cursor-pointer whitespace-nowrap"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                Tandai Dibaca
              </button>
            )}
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-white/[0.06]">
            {notifications.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <Bell className="w-7 h-7 text-[#64748B] mx-auto" />
                <p className="font-telemetry text-xs text-[#94A3B8]">
                  Belum ada notifikasi status pendaftaran turnamen.
                </p>
                <p className="text-[11px] text-[#64748B]">
                  Anda akan mendapat pemberitahuan instan saat admin menerima atau menolak pendaftaran tim.
                </p>
              </div>
            ) : (
              notifications.map((notif) => {
                const isAccepted = notif.decision === 'DITERIMA';
                return (
                  <div
                    key={notif.id}
                    className={`p-4 transition-colors ${
                      notif.read ? 'bg-[#12161F]' : 'bg-[#00F0FF]/[0.04]'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <div
                        className={`mt-0.5 p-1.5 rounded-[4px] border shrink-0 ${
                          isAccepted
                            ? 'bg-[#CCFF00]/12 border-[#CCFF00]/40 text-[#CCFF00]'
                            : 'bg-[#FF2E5B]/12 border-[#FF2E5B]/40 text-[#FF2E5B]'
                        }`}
                      >
                        {isAccepted ? (
                          <CheckCircle2 className="w-4 h-4" />
                        ) : (
                          <XCircle className="w-4 h-4" />
                        )}
                      </div>

                      <div className="flex-1 min-w-0 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`inline-flex items-center px-1.5 py-0.5 rounded-[2px] border font-telemetry text-[10px] font-bold uppercase ${
                              isAccepted
                                ? 'bg-[#CCFF00]/15 border-[#CCFF00]/40 text-[#CCFF00]'
                                : 'bg-[#FF2E5B]/15 border-[#FF2E5B]/40 text-[#FF2E5B]'
                            }`}
                          >
                            {notif.decision}
                          </span>
                          <span className="font-telemetry text-[10px] text-[#64748B] tabular-nums">
                            {formatNotifTime(notif.createdAt)}
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            if (!notif.read) void onMarkRead(notif.id);
                            if (onInspectNotification) {
                              onInspectNotification(notif);
                              setOpen(false);
                            }
                          }}
                          className="w-full text-left group cursor-pointer"
                        >
                          <div className="font-display text-sm font-bold uppercase text-[#F8FAFC] group-hover:text-[#00F0FF] transition-colors flex items-center gap-1.5">
                            {!notif.read && (
                              <span
                                className="w-1.5 h-1.5 rounded-full bg-[#00F0FF] shrink-0"
                                aria-hidden="true"
                              />
                            )}
                            <span className="truncate">{notif.title}</span>
                          </div>
                          <p className="mt-1 text-xs text-[#CBD5E1] leading-relaxed">
                            {notif.message}
                          </p>
                          <div className="mt-1.5 font-telemetry text-[10px] uppercase text-[#94A3B8]">
                            [{notif.squadTag}] {notif.squadName} · {notif.tournamentName}
                          </div>
                        </button>

                        <div className="flex items-center justify-between pt-1">
                          {!notif.read ? (
                            <button
                              type="button"
                              onClick={() => void onMarkRead(notif.id)}
                              className="font-telemetry text-[10px] font-bold uppercase text-[#00F0FF] hover:underline cursor-pointer"
                            >
                              Tandai sudah dibaca
                            </button>
                          ) : (
                            <span className="font-telemetry text-[10px] uppercase text-[#64748B]">
                              Sudah dibaca
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => void onDeleteNotification(notif.id)}
                            aria-label={`Hapus notifikasi ${notif.title}`}
                            className="p-1 text-[#64748B] hover:text-[#FF2E5B] transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
