/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ArrowRight, CheckCircle2, LogOut, RefreshCw, Shield, ShieldAlert, X } from 'lucide-react';
import {
  api,
  broadcastSessionSync,
  getClientCsrfToken,
  markSessionActive,
  recordLastActivityAt,
  SESSION_EXPIRED_EVENT,
} from './api';
import { AUTH_USER_UPDATED_EVENT } from './lib/firestoreStore';
import { AdminDashboard } from './components/AdminDashboard';
import { AuthGate, type TeamAuthPrefill } from './components/AuthGate';
import {
  BrandSettingsProvider,
  isSafeLogoSrc,
  ORDAL_LOGOS,
  OrdalMonogram,
} from './components/BrandAssets';
import { CasterDashboard } from './components/CasterDashboard';
import { IdleSessionMonitor, DEFAULT_INACTIVITY_TIMEOUT_MS } from './components/IdleSessionMonitor';
import { LeagueOpsDashboard } from './components/LeagueOpsDashboard';
import { PublicHubSkeleton } from './components/LoadingSkeletons';
import { PublicWebsite } from './components/PublicWebsite';
import { SuperAdminPortal } from './components/SuperAdminPortal';
import {
  PUBLIC_PAGE_PATHS,
  PUBLIC_PAGE_TITLES,
  type PublicPage,
  resolvePublicPageFromLocation,
  sectionIdToPublicPage,
} from './lib/publicRoutes';
import { TeamDashboard } from './components/TeamDashboard';
import type { AuthUser, InAppNotification, OrdalDatabase, UserRole } from './types';

type AppView = 'website' | 'auth' | 'team' | 'caster' | 'league_ops' | 'admin' | 'super_admin';

function roleToView(role: UserRole): AppView {
  if (role === 'TEAM') return 'team';
  if (role === 'CASTER') return 'caster';
  if (role === 'LEAGUE_OPS') return 'league_ops';
  if (role === 'SUPER_ADMIN') return 'super_admin';
  return 'admin';
}

function roleLabel(role: UserRole): string {
  if (role === 'SUPER_ADMIN') return 'Super Admin';
  if (role === 'LEAGUE_OPS') return 'League Ops';
  if (role === 'CASTER') return 'Shoutcaster';
  return 'Tim / Squad';
}

function viewToPath(view: AppView): string {
  if (view === 'super_admin') return '/super-admin';
  if (view === 'admin') return '/admin';
  if (view === 'league_ops') return '/league-ops';
  if (view === 'caster') return '/caster';
  if (view === 'team') return '/team';
  if (view === 'auth') return '/login';
  return '/';
}

function resolveViewFromLocation(): AppView {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  if (path === '/super-admin') return 'super_admin';
  if (path === '/admin') return 'admin';
  if (path === '/league-ops') return 'league_ops';
  if (path === '/caster') return 'caster';
  if (path === '/team') return 'team';
  if (path === '/login') return 'auth';

  const h = window.location.hash;
  if (h === '#super-admin') return 'super_admin';
  if (h === '#admin') return 'admin';
  if (h === '#league-ops') return 'league_ops';
  if (h === '#caster') return 'caster';
  if (h === '#team') return 'team';
  if (h === '#login') return 'auth';
  return 'website';
}

export default function App() {
  const prefersReducedMotion = useReducedMotion();
  const [view, setView] = useState<AppView>(() => resolveViewFromLocation());
  const [publicPage, setPublicPage] = useState<PublicPage>(() => resolvePublicPageFromLocation());
  const [requestedRole, setRequestedRole] = useState<UserRole | undefined>(undefined);
  const [authInitialMode, setAuthInitialMode] = useState<'login' | 'register'>('login');
  const [authPrefillTeam, setAuthPrefillTeam] = useState<TeamAuthPrefill | undefined>(undefined);
  const [adminInitialTab, setAdminInitialTab] = useState<'overview' | 'casters'>('overview');
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [idleTimeoutMs, setIdleTimeoutMs] = useState<number>(DEFAULT_INACTIVITY_TIMEOUT_MS);
  const [authChecked, setAuthChecked] = useState(false);

  const [db, setDb] = useState<OrdalDatabase | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toasts, setToasts] = useState<{ id: number; message: string }[]>([]);
  const [teamNotifications, setTeamNotifications] = useState<InAppNotification[]>([]);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const logoutInFlightRef = useRef(false);
  const currentUserRef = useRef<AuthUser | null>(null);
  const nextToastIdRef = useRef(1);
  const recentDecisionToastsRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    currentUserRef.current = currentUser;
  }, [currentUser]);

  useEffect(() => {
    const handleAuthUserUpdated = (e: Event) => {
      const nextUser = (e as CustomEvent<AuthUser>)?.detail;
      if (nextUser) {
        setCurrentUser(nextUser);
      }
    };
    window.addEventListener(AUTH_USER_UPDATED_EVENT, handleAuthUserUpdated);
    return () => window.removeEventListener(AUTH_USER_UPDATED_EVENT, handleAuthUserUpdated);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const showToast = useCallback((message: string) => {
    const id = nextToastIdRef.current++;
    setToasts((prev) => [...prev.filter((item) => item.message !== message).slice(-2), { id, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 3800);
  }, []);

  const loadState = useCallback(async () => {
    try {
      setError('');
      const data = await api.getState();
      setDb(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat data ORDAL Esports Hub.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadState();
  }, [loadState]);

  useEffect(() => {
    const customFavicon =
      isSafeLogoSrc(db?.brandSettings?.faviconUrl) ||
      isSafeLogoSrc(db?.brandSettings?.monogramUrl);
    const nextHref = customFavicon || ORDAL_LOGOS.monogramDark;
    let link = document.querySelector<HTMLLinkElement>("link[rel~='icon']");
    if (!link) {
      link = document.createElement('link');
      link.rel = 'icon';
      document.head.appendChild(link);
    }
    if (link.getAttribute('href') !== nextHref) {
      link.setAttribute('href', nextHref);
    }
  }, [db?.brandSettings?.faviconUrl, db?.brandSettings?.monogramUrl]);

  useEffect(() => {
    const syncFromLocation = () => {
      setView(resolveViewFromLocation());
      setPublicPage(resolvePublicPageFromLocation());
    };
    window.addEventListener('popstate', syncFromLocation);
    window.addEventListener('hashchange', syncFromLocation);
    return () => {
      window.removeEventListener('popstate', syncFromLocation);
      window.removeEventListener('hashchange', syncFromLocation);
    };
  }, []);

  useEffect(() => {
    if (view === 'website') {
      document.title = PUBLIC_PAGE_TITLES[publicPage];
    } else if (view === 'auth') {
      document.title = 'Masuk Portal — ORDAL Esports Hub';
    } else if (view === 'team') {
      document.title = 'Dashboard Tim — ORDAL Esports Hub';
    } else if (view === 'caster') {
      document.title = 'Dashboard Shoutcaster — ORDAL Esports Hub';
    } else if (view === 'league_ops') {
      document.title = 'Dashboard League Ops — ORDAL Esports Hub';
    } else if (view === 'admin') {
      document.title = 'Admin Dashboard — ORDAL Esports Hub';
    } else if (view === 'super_admin') {
      document.title = 'Super Admin Portal — ORDAL Esports Hub';
    }
  }, [view, publicPage]);

  useEffect(() => {
    const initAuth = async () => {
      if (api.isPendingMagicEmailLink()) {
        const storedEmail = api.getStoredMagicLinkEmail();
        if (storedEmail) {
          try {
            const res = await api.authCompleteMagicEmailLink(storedEmail);
            if (typeof res.idleTimeoutMs === 'number' && res.idleTimeoutMs > 0) {
              setIdleTimeoutMs(res.idleTimeoutMs);
            }
            setCurrentUser(res.user);
            void loadState();
            const currentResolved = resolveViewFromLocation();
            const targetView =
              res.user.role === 'SUPER_ADMIN' && currentResolved === 'admin'
                ? 'admin'
                : roleToView(res.user.role);
            setView(targetView);
            window.history.replaceState(null, '', viewToPath(targetView));
            showToast(`Selamat datang, ${res.user.displayName} (${res.user.role}).`);
            return;
          } catch (err) {
            const currentResolved = resolveViewFromLocation();
            setView(
              currentResolved === 'admin' || currentResolved === 'super_admin'
                ? currentResolved
                : 'auth'
            );
            showToast(
              err instanceof Error ? err.message : 'Tautan masuk email gagal diverifikasi.'
            );
          }
        } else {
          const currentResolved = resolveViewFromLocation();
          setView(
            currentResolved === 'admin' || currentResolved === 'super_admin'
              ? currentResolved
              : 'auth'
          );
        }
      }

      try {
        const res = await api.authMe();
        if (typeof res.idleTimeoutMs === 'number' && res.idleTimeoutMs > 0) {
          setIdleTimeoutMs(res.idleTimeoutMs);
        }
        if (res.authenticated && res.user) {
          setCurrentUser(res.user);
        } else {
          setCurrentUser(null);
        }
      } catch {
        markSessionActive(false);
        setCurrentUser(null);
      }
    };

    void initAuth().finally(() => setAuthChecked(true));
  }, [loadState, showToast]);

  useEffect(() => {
    if (!authChecked || !currentUser || currentUser.role !== 'TEAM') {
      setTeamNotifications([]);
      return;
    }

    const uid = currentUser.id;
    let initialNotifsLoaded = false;
    const seenNotifIds = new Set<string>();
    const pendingFallbackTimers: number[] = [];

    const unsubNotifs = api.subscribeTeamNotifications(uid, (items) => {
      setTeamNotifications(items);

      if (!initialNotifsLoaded) {
        for (const item of items) {
          seenNotifIds.add(item.id);
        }
        initialNotifsLoaded = true;
        return;
      }

      const newlyArrived = items.filter((item) => !seenNotifIds.has(item.id));
      for (const item of newlyArrived) {
        seenNotifIds.add(item.id);
        if (!item.read) {
          const transitionKey = `${item.squadId}:${item.decision}`;
          recentDecisionToastsRef.current.set(transitionKey, Date.now());
          showToast(
            `${item.title}: [${item.squadTag}] ${item.squadName} (${item.decision}) · ${item.tournamentName}`
          );
        }
      }
    });

    const unsubSquads = api.subscribeTeamSquads(uid, (liveSquads, transitions) => {
      setDb((prev) => {
        if (!prev) return prev;
        const liveById = new Map(liveSquads.map((sq) => [sq.id, sq]));
        const seenIds = new Set<string>();
        const updatedSquads = prev.squads.map((existingSq) => {
          const live = liveById.get(existingSq.id);
          if (!live) return existingSq;
          seenIds.add(existingSq.id);
          return {
            ...live,
            captainContact: existingSq.captainContact || live.captainContact || '',
          };
        });
        for (const live of liveSquads) {
          if (!seenIds.has(live.id)) {
            updatedSquads.push(live);
          }
        }
        return { ...prev, squads: updatedSquads };
      });

      for (const { squad, decision } of transitions) {
        const transitionKey = `${squad.id}:${decision}`;
        const timerId = window.setTimeout(() => {
          const lastAt = recentDecisionToastsRef.current.get(transitionKey) || 0;
          if (Date.now() - lastAt > 5000) {
            recentDecisionToastsRef.current.set(transitionKey, Date.now());
            showToast(
              decision === 'DITERIMA'
                ? `Pendaftaran Turnamen Diterima: [${squad.tag}] ${squad.name} berstatus CHECKED IN.`
                : `Pendaftaran Turnamen Ditolak: [${squad.tag}] ${squad.name} tidak lolos verifikasi.`
            );
          }
        }, 400);
        pendingFallbackTimers.push(timerId);
      }
    });

    return () => {
      unsubNotifs();
      unsubSquads();
      for (const t of pendingFallbackTimers) {
        window.clearTimeout(t);
      }
    };
  }, [authChecked, currentUser, showToast]);

  const handleMarkNotificationRead = useCallback(
    async (notificationId: string) => {
      setTeamNotifications((prev) =>
        prev.map((n) =>
          n.id === notificationId ? { ...n, read: true, readAt: new Date().toISOString() } : n
        )
      );
      try {
        await api.markNotificationRead(notificationId);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Gagal menandai notifikasi dibaca.');
      }
    },
    [showToast]
  );

  const handleMarkAllNotificationsRead = useCallback(async () => {
    const unreadIds = teamNotifications.filter((n) => !n.read).map((n) => n.id);
    if (unreadIds.length === 0) return;
    const nowIso = new Date().toISOString();
    setTeamNotifications((prev) =>
      prev.map((n) => (n.read ? n : { ...n, read: true, readAt: nowIso }))
    );
    try {
      await api.markAllNotificationsRead(unreadIds);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Gagal menandai semua notifikasi.');
    }
  }, [teamNotifications, showToast]);

  const handleDeleteNotification = useCallback(
    async (notificationId: string) => {
      setTeamNotifications((prev) => prev.filter((n) => n.id !== notificationId));
      try {
        await api.deleteNotification(notificationId);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Gagal menghapus notifikasi.');
      }
    },
    [showToast]
  );

  const navigatePublicPage = useCallback(
    (page: PublicPage, options?: { replace?: boolean; preserveQuery?: boolean }) => {
      setView('website');
      setPublicPage(page);
      setAdminInitialTab('overview');
      const targetPath = PUBLIC_PAGE_PATHS[page];
      const search = options?.preserveQuery ? window.location.search : '';
      const targetUrl = `${targetPath}${search}`;
      if (`${window.location.pathname}${window.location.search}${window.location.hash}` !== targetUrl) {
        if (options?.replace) {
          window.history.replaceState(null, '', targetUrl);
        } else {
          window.history.pushState(null, '', targetUrl);
        }
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    []
  );

  const navigateView = useCallback((next: AppView, sectionId?: string) => {
    setView(next);
    if (next !== 'admin') {
      setAdminInitialTab('overview');
    }
    if (next === 'website') {
      const nextPage = sectionIdToPublicPage(sectionId);
      setPublicPage(nextPage);
      const targetUrl = PUBLIC_PAGE_PATHS[nextPage];
      if (`${window.location.pathname}${window.location.search}${window.location.hash}` !== targetUrl) {
        window.history.pushState(null, '', targetUrl);
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const targetPath = viewToPath(next);
    if (`${window.location.pathname}${window.location.search}${window.location.hash}` !== targetPath) {
      window.history.pushState(null, '', targetPath);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleOpenAuth = useCallback(
    (
      role?: UserRole,
      options?: { mode?: 'login' | 'register'; prefillTeam?: TeamAuthPrefill }
    ) => {
      if (role === 'SUPER_ADMIN') {
        setRequestedRole('SUPER_ADMIN');
        setAuthInitialMode(options?.mode || 'login');
        setAuthPrefillTeam(undefined);
        navigateView('admin');
        return;
      }
      setRequestedRole(role);
      setAuthInitialMode(options?.mode || 'login');
      setAuthPrefillTeam(options?.prefillTeam);
      navigateView('auth');
    },
    [navigateView]
  );

  const handleOpenRolePortal = useCallback(
    (role: UserRole) => {
      if (role === 'SUPER_ADMIN') {
        navigateView(currentUser?.role === 'SUPER_ADMIN' ? 'super_admin' : 'admin');
        return;
      }
      if (currentUser && currentUser.role === role) {
        navigateView(roleToView(role));
        return;
      }
      if (currentUser && currentUser.role !== role) {
        navigateView(roleToView(role));
        return;
      }
      setRequestedRole(role);
      setAuthInitialMode('login');
      setAuthPrefillTeam(undefined);
      navigateView('auth');
    },
    [currentUser, navigateView]
  );

  const handleAuthSuccess = useCallback(
    (user: AuthUser, serverIdleTimeoutMs?: number) => {
      if (typeof serverIdleTimeoutMs === 'number' && serverIdleTimeoutMs > 0) {
        setIdleTimeoutMs(serverIdleTimeoutMs);
      }
      recordLastActivityAt(Date.now());
      setSessionNotice(null);
      setCurrentUser(user);
      setRequestedRole(undefined);
      setAuthInitialMode('login');
      setAuthPrefillTeam(undefined);
      void loadState();
      const currentResolved = resolveViewFromLocation();
      const targetView =
        user.role === 'SUPER_ADMIN' && (view === 'admin' || currentResolved === 'admin')
          ? 'admin'
          : roleToView(user.role);
      navigateView(targetView);
      showToast(`Selamat datang, ${user.displayName} (${user.role}).`);
    },
    [loadState, navigateView, showToast, view]
  );

  const performLogout = useCallback(
    async (
      reason: 'manual' | 'inactivity' | 'expired' = 'manual',
      customMessage?: string,
      afterNavigateView: AppView = 'website'
    ) => {
      if (logoutInFlightRef.current) return;
      logoutInFlightRef.current = true;
      try {
        // 1. Capture CSRF token for server revocation, then synchronously purge client session & sensitive memory
        const csrfForLogout = getClientCsrfToken();
        const hadUser = Boolean(currentUserRef.current);
        markSessionActive(false);
        currentUserRef.current = null;
        setCurrentUser(null);
        setTeamNotifications([]);
        setAdminInitialTab('overview');
        setRequestedRole(undefined);
        setAuthInitialMode('login');
        setAuthPrefillTeam(undefined);
        setDb((prev) =>
          prev
            ? {
                ...prev,
                payments: [],
                ledger: [],
                auditLogs: [],
              }
            : prev
        );
        navigateView(afterNavigateView);
        if (hadUser) {
          broadcastSessionSync({ type: 'LOGOUT' });
        }

        // 2. Notify server to revoke hashed session & clear HttpOnly cookie (keepalive survives tab close)
        if (reason !== 'expired') {
          try {
            await api.authLogout(csrfForLogout);
          } catch {
            // ignore logout network errors
          }
        }

        // 3. Reload unauthenticated public state
        void loadState();

        if (reason === 'inactivity') {
          const mins = Math.round(idleTimeoutMs / 60000);
          const msg = `Sesi Anda diakhiri otomatis karena tidak ada aktivitas selama ${mins} menit demi keamanan pada komputer bersama.`;
          setSessionNotice(msg);
          showToast(`Auto-logout aktif: sesi berakhir setelah ${mins} menit tidak aktif.`);
        } else if (reason === 'expired') {
          const msg =
            customMessage ||
            'Sesi Anda telah berakhir atau dicabut oleh sistem keamanan. Silakan login kembali.';
          setSessionNotice(msg);
          showToast('Sesi berakhir. Silakan login kembali.');
        } else {
          setSessionNotice(null);
          showToast('Anda telah keluar dari akun.');
        }
      } finally {
        logoutInFlightRef.current = false;
      }
    },
    [idleTimeoutMs, loadState, navigateView, showToast]
  );

  const handleLogout = useCallback(() => performLogout('manual'), [performLogout]);

  useEffect(() => {
    const handleSessionExpired = (e: Event) => {
      const detailMsg = (e as CustomEvent<{ message?: string }>)?.detail?.message;
      if (currentUserRef.current) {
        void performLogout('expired', detailMsg);
      }
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, handleSessionExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, handleSessionExpired);
  }, [performLogout]);

  const handlePublicCreateSquad = async (payload: {
    name: string;
    tag: string;
    logoUrl: string;
    tournamentId: string;
    captainIgn: string;
    captainContact: string;
    roster: string[];
    captchaToken?: string;
  }) => {
    await api.createSquad(payload);
    await loadState();
    showToast(`Squad [${payload.tag}] berhasil didaftarkan ke turnamen.`);
  };

  if (loading || !authChecked) {
    return <PublicHubSkeleton />;
  }

  if (error || !db) {
    return (
      <div className="min-h-screen bg-[#0A0C10] flex flex-col items-center justify-center p-6 text-center">
        <OrdalMonogram size={52} />
        <h1 className="mt-4 font-display text-2xl font-bold uppercase text-[#F8FAFC]">
          Koneksi Server Terputus
        </h1>
        <p className="mt-2 text-sm text-[#94A3B8] max-w-md">{error}</p>
        <button
          type="button"
          onClick={loadState}
          className="mt-6 inline-flex items-center gap-2 px-5 py-2.5 bg-[#00F0FF] text-[#0A0C10] font-display text-sm font-bold uppercase rounded-[4px] cursor-pointer"
        >
          <RefreshCw className="w-4 h-4" />
          Muat Ulang
        </button>
      </div>
    );
  }

  const renderRoleBoundary = (expectedRole: UserRole, targetView: AppView, pageTitle: string) => {
    if (!currentUser) return null;
    const ownView = roleToView(currentUser.role);
    const isAdminTarget = expectedRole === 'SUPER_ADMIN';
    return (
      <div className="min-h-screen bg-[#0A0C10] text-[#F8FAFC] ordal-tactical-grid flex items-center justify-center p-6">
        <div
          className={`max-w-lg w-full bg-[#12161F] rounded-[8px] p-6 sm:p-7 space-y-5 shadow-2xl border ${
            isAdminTarget ? 'border-[#FF2E5B]/45' : 'border-[#00F0FF]/35'
          }`}
        >
          <div className="flex items-start gap-3">
            <div
              className={`w-11 h-11 rounded-[6px] flex items-center justify-center shrink-0 border ${
                isAdminTarget
                  ? 'bg-[#FF2E5B]/15 border-[#FF2E5B]/45 text-[#FF2E5B]'
                  : 'bg-[#00F0FF]/15 border-[#00F0FF]/45 text-[#00F0FF]'
              }`}
            >
              <Shield className="w-5 h-5" />
            </div>
            <div>
              <div
                className={`font-telemetry text-[10px] font-bold uppercase tracking-[0.12em] ${
                  isAdminTarget ? 'text-[#FF2E5B]' : 'text-[#00F0FF]'
                }`}
              >
                Pemisahan Halaman Berdasarkan Role
              </div>
              <h1 className="mt-1 font-display text-xl sm:text-2xl font-bold uppercase text-[#F8FAFC]">
                {pageTitle}
              </h1>
            </div>
          </div>

          <p className="text-sm text-[#CBD5E1] leading-relaxed">
            Halaman ini terisolasi khusus untuk role{' '}
            <strong className="text-[#F8FAFC]">{roleLabel(expectedRole)}</strong>. Akun Anda yang
            sedang login (<span className="font-telemetry text-[#00F0FF]">{currentUser.email}</span>)
            terdaftar sebagai{' '}
            <strong className="text-[#CCFF00]">{roleLabel(currentUser.role)}</strong>.
          </p>

          <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => navigateView(ownView)}
              className="flex-1 inline-flex items-center justify-center gap-2 min-h-[42px] px-4 bg-[#00F0FF] text-[#0A0C10] font-display text-sm font-bold uppercase tracking-[0.04em] rounded-[4px] cursor-pointer"
            >
              <span>Buka Dashboard {roleLabel(currentUser.role)}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => void performLogout('manual', undefined, targetView)}
              className="inline-flex items-center justify-center gap-2 min-h-[42px] px-4 bg-[#FF2E5B]/15 hover:bg-[#FF2E5B]/25 border border-[#FF2E5B]/45 text-[#FDA4AF] font-telemetry text-xs font-bold uppercase rounded-[4px] cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Keluar &amp; Ganti Akun</span>
            </button>
          </div>

          <div className="pt-3 border-t border-white/[0.08] flex justify-between items-center text-xs">
            <button
              type="button"
              onClick={() => navigateView('website')}
              className="font-telemetry uppercase text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
            >
              ← Kembali ke Website
            </button>
          </div>
        </div>
      </div>
    );
  };

  // Strictly gate each separate dashboard by its authenticated role
  const renderView = () => {
    if (view === 'auth') {
      if (currentUser) {
        return renderRoleBoundary(
          requestedRole && requestedRole !== 'SUPER_ADMIN' ? requestedRole : currentUser.role,
          roleToView(currentUser.role),
          'Sesi Portal Aktif'
        );
      }
      return (
        <AuthGate
          requestedRole={requestedRole === 'SUPER_ADMIN' ? 'TEAM' : requestedRole}
          initialMode={authInitialMode}
          prefillTeam={authPrefillTeam}
          onSuccess={handleAuthSuccess}
          onOpenAdminPage={() => navigateView('admin')}
          onBackToSite={() => {
            setAuthInitialMode('login');
            setAuthPrefillTeam(undefined);
            navigateView('website');
          }}
        />
      );
    }

    if (view === 'team') {
      if (!currentUser) {
        return (
          <AuthGate
            requestedRole="TEAM"
            onSuccess={handleAuthSuccess}
            onOpenAdminPage={() => navigateView('admin')}
            onBackToSite={() => navigateView('website')}
          />
        );
      }
      if (currentUser.role !== 'TEAM') {
        return renderRoleBoundary('TEAM', 'team', 'Halaman Khusus Portal Tim');
      }
      return (
        <TeamDashboard
          user={currentUser}
          db={db}
          notifications={teamNotifications}
          onMarkNotificationRead={handleMarkNotificationRead}
          onMarkAllNotificationsRead={handleMarkAllNotificationsRead}
          onDeleteNotification={handleDeleteNotification}
          onUserUpdated={setCurrentUser}
          onRefresh={loadState}
          onCreateSquad={handlePublicCreateSquad}
          onBackToSite={(sectionId) => navigateView('website', sectionId)}
          onLogout={handleLogout}
          onNotify={showToast}
        />
      );
    }

    if (view === 'caster') {
      if (!currentUser) {
        return (
          <AuthGate
            requestedRole="CASTER"
            onSuccess={handleAuthSuccess}
            onOpenAdminPage={() => navigateView('admin')}
            onBackToSite={() => navigateView('website')}
          />
        );
      }
      if (currentUser.role !== 'CASTER') {
        return renderRoleBoundary('CASTER', 'caster', 'Halaman Khusus Portal Shoutcaster');
      }
      return (
        <CasterDashboard
          user={currentUser}
          db={db}
          onRefresh={loadState}
          onBackToSite={() => navigateView('website')}
          onLogout={handleLogout}
          onNotify={showToast}
        />
      );
    }

    if (view === 'league_ops') {
      if (!currentUser) {
        return (
          <AuthGate
            requestedRole="LEAGUE_OPS"
            onSuccess={handleAuthSuccess}
            onOpenAdminPage={() => navigateView('admin')}
            onBackToSite={() => navigateView('website')}
          />
        );
      }
      if (currentUser.role !== 'LEAGUE_OPS') {
        return renderRoleBoundary('LEAGUE_OPS', 'league_ops', 'Halaman Khusus League Ops');
      }
      return (
        <LeagueOpsDashboard
          user={currentUser}
          db={db}
          onUserUpdated={setCurrentUser}
          onRefresh={loadState}
          onBackToSite={() => navigateView('website')}
          onLogout={handleLogout}
          onNotify={showToast}
        />
      );
    }

    if (view === 'super_admin') {
      if (!currentUser) {
        return (
          <AuthGate
            adminOnly
            requestedRole="SUPER_ADMIN"
            onSuccess={handleAuthSuccess}
            onOpenStandardLogin={() => handleOpenAuth('TEAM')}
            onBackToSite={() => navigateView('website')}
          />
        );
      }
      if (currentUser.role !== 'SUPER_ADMIN') {
        return renderRoleBoundary('SUPER_ADMIN', 'super_admin', 'Halaman Khusus Super Admin');
      }
      return (
        <SuperAdminPortal
          user={currentUser}
          db={db}
          onRefresh={loadState}
          onOpenAdminDashboard={(initialTab) => {
            setAdminInitialTab(initialTab || 'overview');
            navigateView('admin');
          }}
          onBackToSite={() => navigateView('website')}
          onLogout={handleLogout}
          onNotify={showToast}
        />
      );
    }

    if (view === 'admin') {
      if (!currentUser) {
        return (
          <AuthGate
            adminOnly
            requestedRole="SUPER_ADMIN"
            onSuccess={handleAuthSuccess}
            onOpenStandardLogin={() => handleOpenAuth('TEAM')}
            onBackToSite={() => navigateView('website')}
          />
        );
      }
      if (currentUser.role !== 'SUPER_ADMIN') {
        return renderRoleBoundary('SUPER_ADMIN', 'admin', 'Halaman Khusus Admin Dashboard');
      }
      return (
        <AdminDashboard
          user={currentUser}
          db={db}
          initialTab={adminInitialTab}
          onUserUpdated={setCurrentUser}
          onRefresh={loadState}
          onOpenSuperAdminPortal={() => navigateView('super_admin')}
          onBackToSite={() => navigateView('website')}
          onLogout={handleLogout}
          onNotify={showToast}
        />
      );
    }

    return (
      <PublicWebsite
        db={db}
        activePage={publicPage}
        onNavigatePage={navigatePublicPage}
        currentUser={currentUser}
        teamNotifications={teamNotifications}
        onMarkNotificationRead={handleMarkNotificationRead}
        onMarkAllNotificationsRead={handleMarkAllNotificationsRead}
        onDeleteNotification={handleDeleteNotification}
        onOpenAuth={handleOpenAuth}
        onOpenRolePortal={handleOpenRolePortal}
        onOpenAdminPortal={() => navigateView('admin')}
        onLogout={handleLogout}
        onCreateSquad={handlePublicCreateSquad}
        onRefresh={loadState}
        onNotify={showToast}
      />
    );
  };

  const viewTransitionKey = `${view}:${currentUser ? `${currentUser.id}:${currentUser.role}` : 'guest'}`;

  return (
    <BrandSettingsProvider settings={db?.brandSettings}>
      <div className="min-h-screen bg-[#0A0C10]">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={viewTransitionKey}
            initial={prefersReducedMotion ? false : { opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? undefined : { opacity: 0, y: -8 }}
            transition={{
              duration: prefersReducedMotion ? 0 : 0.22,
              ease: [0.16, 1, 0.3, 1],
            }}
            className="min-h-screen"
          >
            {renderView()}
          </motion.div>
        </AnimatePresence>
      </div>

      <IdleSessionMonitor
        user={currentUser}
        idleTimeoutMs={idleTimeoutMs}
        onAutoLogout={(reason) => {
          void performLogout(reason);
        }}
        onNotify={showToast}
      />

      <AnimatePresence>
        {sessionNotice && !currentUser && (
          <motion.div
            key="session-notice"
            role="alert"
            initial={prefersReducedMotion ? false : { opacity: 0, y: -10, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={prefersReducedMotion ? undefined : { opacity: 0, y: -8, scale: 0.98 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="fixed top-4 right-4 z-[70] max-w-md bg-[#12161F] border border-[#FACC15]/50 rounded-[6px] p-4 shadow-2xl flex items-start gap-3"
          >
            <ShieldAlert className="w-4 h-4 text-[#FACC15] shrink-0 mt-0.5" />
            <div className="flex-1 space-y-2">
              <p className="text-xs font-semibold text-[#F8FAFC]">Sesi Diakhiri Secara Otomatis</p>
              <p className="text-xs leading-relaxed text-[#CBD5E1]">{sessionNotice}</p>
              <div className="flex items-center gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setSessionNotice(null);
                    handleOpenAuth();
                  }}
                  className="px-3 py-1.5 bg-[#00F0FF] text-[#0A0C10] rounded-[4px] font-display text-[11px] font-bold uppercase tracking-[0.06em] cursor-pointer"
                >
                  Login Ulang
                </button>
                <button
                  type="button"
                  onClick={() => setSessionNotice(null)}
                  className="px-2.5 py-1.5 bg-white/[0.06] hover:bg-white/[0.1] text-[#CBD5E1] rounded-[4px] text-[11px] font-medium cursor-pointer"
                >
                  Tutup
                </button>
              </div>
            </div>
            <button
              type="button"
              aria-label="Tutup pemberitahuan sesi"
              onClick={() => setSessionNotice(null)}
              className="text-[#94A3B8] hover:text-[#F8FAFC] p-1 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Toast Notification Queue */}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 flex flex-col items-end gap-2 max-w-[calc(100vw-2.5rem)] sm:max-w-md pointer-events-none"
        >
          <AnimatePresence>
            {toasts.map((item) => (
              <motion.div
                key={item.id}
                role="status"
                initial={prefersReducedMotion ? false : { opacity: 0, y: 12, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={prefersReducedMotion ? undefined : { opacity: 0, y: 8, scale: 0.97 }}
                transition={{ duration: prefersReducedMotion ? 0 : 0.18, ease: [0.16, 1, 0.3, 1] }}
                className="pointer-events-auto flex items-center gap-2.5 px-4 py-3 bg-[#1A202C] border border-[#00F0FF]/50 rounded-[4px] glow-cyan text-xs font-telemetry uppercase tracking-[0.06em] text-[#F8FAFC]"
              >
                <CheckCircle2 className="w-4 h-4 text-[#00F0FF] shrink-0" />
                <span className="flex-1">{item.message}</span>
                <button
                  type="button"
                  aria-label="Tutup notifikasi"
                  onClick={() => dismissToast(item.id)}
                  className="p-0.5 text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      )}
    </BrandSettingsProvider>
  );
}
