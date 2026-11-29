import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  ArrowRight,
  ArrowUp,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Copy,
  LogOut,
  Menu,
  Mic,
  Radio,
  Search,
  Swords,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import heroArenaImg from '../assets/images/hero_esports_arena_1795821151682.jpg';
import { api } from '../api';
import {
  PUBLIC_PAGE_LABELS,
  PUBLIC_PAGE_PATHS,
  type PublicPage,
  sectionIdToPublicPage,
} from '../lib/publicRoutes';
import type {
  AuthUser,
  GameTitle,
  InAppNotification,
  Match,
  MatchStatus,
  NewsArticle,
  NewsCategory,
  OrdalDatabase,
  Tournament,
  TournamentStatus,
  UserRole,
} from '../types';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { useMatchNotifications } from '../hooks/useMatchNotifications';
import { sanitizeImageSrc, sanitizeSafeHref } from '../lib/urlSafety';
import type { TeamAuthPrefill } from './AuthGate';
import {
  NewsCardArtwork,
  OrdalWordmark,
} from './BrandAssets';
import { CasterBadges } from './CasterBadges';
import { CasterScheduleModal } from './CasterScheduleModal';
import { FeatureTournamentCountdown } from './FeatureTournamentCountdown';
import { LiveMatchTicker } from './LiveMatchTicker';
import { MatchNotificationButton } from './MatchNotificationButton';
import { MatchDetailModal, RegisterSquadModal } from './Modals';
import { formatRupiah, ScrimArena } from './ScrimArena';
import { ServiceDetailsSection } from './ServiceDetailsSection';
import { SquadProfileModal, type SquadProfileTarget } from './SquadProfileModal';
import { TeamNotificationBell } from './TeamNotificationBell';
import { TournamentCalendar } from './TournamentCalendar';
import {
  TournamentDetailHub,
  type TournamentDetailTab,
} from './TournamentDetailHub';
import { TournamentHighlightModal } from './TournamentHighlightModal';
import { TournamentLiveStreamModal } from './TournamentLiveStreamModal';

interface PublicWebsiteProps {
  db: OrdalDatabase;
  activePage: PublicPage;
  onNavigatePage: (page: PublicPage, options?: { replace?: boolean; preserveQuery?: boolean }) => void;
  currentUser: AuthUser | null;
  teamNotifications?: InAppNotification[];
  onMarkNotificationRead?: (id: string) => void | Promise<void>;
  onMarkAllNotificationsRead?: () => void | Promise<void>;
  onDeleteNotification?: (id: string) => void | Promise<void>;
  onOpenAuth: (
    role?: UserRole,
    options?: { mode?: 'login' | 'register'; prefillTeam?: TeamAuthPrefill }
  ) => void;
  onOpenRolePortal: (role: UserRole) => void;
  onOpenAdminPortal?: () => void;
  onLogout: () => void;
  onCreateSquad: (payload: {
    name: string;
    tag: string;
    logoUrl: string;
    tournamentId: string;
    captainIgn: string;
    captainContact: string;
    roster: string[];
    captchaToken?: string;
  }) => Promise<void>;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export const PublicWebsite: React.FC<PublicWebsiteProps> = ({
  db,
  activePage,
  onNavigatePage,
  currentUser,
  teamNotifications = [],
  onMarkNotificationRead,
  onMarkAllNotificationsRead,
  onDeleteNotification,
  onOpenAuth,
  onOpenRolePortal,
  onOpenAdminPortal,
  onLogout,
  onCreateSquad,
  onRefresh,
  onNotify,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const teamPrimaryGame =
    currentUser?.role === 'TEAM' ? currentUser.teamProfile?.primaryGame : undefined;
  const [gameFilter, setGameFilter] = useState<'ALL' | GameTitle>(teamPrimaryGame || 'ALL');
  useEffect(() => {
    setGameFilter(teamPrimaryGame || 'ALL');
  }, [currentUser?.id, teamPrimaryGame]);
  const [heroGameFilter, setHeroGameFilter] = useState<'ALL' | GameTitle>('ALL');
  const [tournamentStatusFilter, setTournamentStatusFilter] = useState<'ALL' | TournamentStatus>('ALL');
  const [tournamentSearch, setTournamentSearch] = useState('');
  const [newsCategoryFilter, setNewsCategoryFilter] = useState<'ALL' | NewsCategory>('ALL');
  const [newsSearch, setNewsSearch] = useState('');
  const [showBackToTop, setShowBackToTop] = useState(false);
  const [activeTournamentHub, setActiveTournamentHub] = useState<{
    tournament: Tournament;
    initialTab: TournamentDetailTab;
  } | null>(null);
  const [selectedMatch, setSelectedMatch] = useState<Match | null>(null);
  const [selectedSquad, setSelectedSquad] = useState<SquadProfileTarget | null>(null);
  const [highlightTournament, setHighlightTournament] = useState<Tournament | null>(null);
  const [liveStreamTournament, setLiveStreamTournament] = useState<Tournament | null>(null);
  const [registerModalOpen, setRegisterModalOpen] = useState(false);
  const [registerTournamentId, setRegisterTournamentId] = useState<string | undefined>(undefined);
  const [activeArticle, setActiveArticle] = useState<NewsArticle | null>(null);
  const [casterFilter, setCasterFilter] = useState<'ALL' | 'TOP_CASTER' | 'VERIFIED'>('ALL');
  const [publicCasterModalTarget, setPublicCasterModalTarget] = useState<string | null>(null);
  const [guestRegisteredDraft, setGuestRegisteredDraft] = useState<TeamAuthPrefill | null>(null);
  const [externalScrimBooking, setExternalScrimBooking] = useState<{
    casterId: string;
    date: string;
    nonce: number;
  } | null>(null);

  useEffect(() => {
    const onScroll = () => {
      setShowBackToTop(window.scrollY > 560);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEscapeKey(Boolean(activeArticle), () => handleCloseArticle());

  const updateUrlParams = (mutator: (params: URLSearchParams) => void) => {
    const params = new URLSearchParams(window.location.search);
    mutator(params);
    const search = params.toString();
    const nextUrl = `${window.location.pathname}${search ? `?${search}` : ''}`;
    window.history.replaceState(null, '', nextUrl);
  };

  const handleCloseArticle = () => {
    setActiveArticle(null);
    updateUrlParams((params) => {
      params.delete('news');
    });
  };

  const handleOpenArticle = (article: NewsArticle) => {
    setActiveArticle(article);
    updateUrlParams((params) => {
      params.set('news', article.id);
    });
  };

  const handlePageLinkClick = (
    e: React.MouseEvent<HTMLAnchorElement>,
    targetPage: PublicPage
  ) => {
    if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.button === 0) {
      e.preventDefault();
      setMobileMenuOpen(false);
      onNavigatePage(targetPage);
    }
  };

  const jumpToPage = (targetPage: PublicPage) => {
    setMobileMenuOpen(false);
    onNavigatePage(targetPage);
  };

  const initialDeepLinkHandledRef = useRef(false);

  useEffect(() => {
    if (initialDeepLinkHandledRef.current) return;
    initialDeepLinkHandledRef.current = true;
    const VALID_TRN_TABS = new Set<TournamentDetailTab>([
      'overview',
      'bracket',
      'participants',
      'matches',
      'rules',
    ]);
    const params = new URLSearchParams(window.location.search);
    const trnParam = params.get('trn');
    const tabParam = params.get('tab') as TournamentDetailTab | null;
    const newsParam = params.get('news');

    if (trnParam) {
      const matchedTrn = db.tournaments.find((t) => t.id === trnParam);
      if (matchedTrn) {
        const safeTab: TournamentDetailTab =
          tabParam && VALID_TRN_TABS.has(tabParam) ? tabParam : 'overview';
        setActiveTournamentHub({ tournament: matchedTrn, initialTab: safeTab });
      }
    }

    if (newsParam) {
      const matchedArticle = db.news.find((n) => n.id === newsParam);
      if (matchedArticle) {
        setActiveArticle(matchedArticle);
      }
    }
  }, [db.tournaments, db.news]);

  const hero = db.heroSettings;

  const featuredTournament: Tournament | undefined = useMemo(() => {
    if (hero?.featuredTournamentId) {
      const matched = db.tournaments.find((t) => t.id === hero.featuredTournamentId);
      if (matched) return matched;
    }
    return db.tournaments.find((t) => t.status === 'ONGOING') || db.tournaments[0];
  }, [db.tournaments, hero?.featuredTournamentId]);

  const heroEyebrowPrimary = hero?.eyebrowPrimary?.trim() || 'ORDAL ESPORTS HUB';
  const heroEyebrowSecondary =
    hero?.eyebrowSecondary !== undefined
      ? hero.eyebrowSecondary.trim()
      : 'POINT BLANK · FREE FIRE · EFOOTBALL';
  const heroHeadline =
    hero?.headline?.trim() ||
    featuredTournament?.name ||
    'ARENA TURNAMEN POINT BLANK, FREE FIRE & EFOOTBALL';
  const heroSubtitle =
    hero?.subtitle?.trim() ||
    featuredTournament?.description ||
    'Ikuti turnamen resmi, pantau bagan pertandingan secara langsung, dan jadwalkan latihan scrim ber-shoutcaster untuk tim Point Blank, Free Fire, dan eFootball Anda.';
  const heroPrimaryCtaLabel = hero?.primaryCtaLabel?.trim() || 'Daftar Turnamen';
  const heroSecondaryCtaLabel = hero?.secondaryCtaLabel?.trim() || 'Lihat Jadwal';
  const heroSecondaryCtaHref = sanitizeSafeHref(hero?.secondaryCtaHref, '/turnamen');
  const heroSecondaryIsExternal = /^https?:\/\//i.test(heroSecondaryCtaHref);
  const heroSecondaryTargetPage: PublicPage = heroSecondaryIsExternal
    ? 'turnamen'
    : sectionIdToPublicPage(heroSecondaryCtaHref);
  const heroSecondaryResolvedHref = heroSecondaryIsExternal
    ? heroSecondaryCtaHref
    : PUBLIC_PAGE_PATHS[heroSecondaryTargetPage];
  const heroBackgroundImageUrl = sanitizeImageSrc(hero?.backgroundImageUrl) || heroArenaImg;

  const gameFilteredMatches = useMemo(() => {
    if (heroGameFilter === 'ALL') return db.matches;
    return db.matches.filter((m) => m.game === heroGameFilter);
  }, [db.matches, heroGameFilter]);

  const liveMatches = useMemo(
    () => gameFilteredMatches.filter((m) => m.status === 'LIVE'),
    [gameFilteredMatches]
  );

  const upcomingMatches = useMemo(
    () => gameFilteredMatches.filter((m) => m.status === 'UPCOMING'),
    [gameFilteredMatches]
  );

  const finishedMatches = useMemo(
    () => gameFilteredMatches.filter((m) => m.status === 'FINISHED'),
    [gameFilteredMatches]
  );

  const [matchStatusFilter, setMatchStatusFilter] = useState<'ALL' | MatchStatus>('ALL');

  const filteredHeroMatches = useMemo(() => {
    if (matchStatusFilter === 'LIVE') return liveMatches;
    if (matchStatusFilter === 'UPCOMING') return upcomingMatches;
    if (matchStatusFilter === 'FINISHED') return finishedMatches;
    return [...liveMatches, ...upcomingMatches, ...finishedMatches];
  }, [matchStatusFilter, liveMatches, upcomingMatches, finishedMatches]);

  const { isNotified, toggleMatchNotification } = useMatchNotifications(onNotify);

  const filteredTournaments = useMemo(() => {
    const query = tournamentSearch.trim().toLowerCase();
    return db.tournaments.filter((t) => {
      if (gameFilter !== 'ALL' && t.game !== gameFilter) return false;
      if (tournamentStatusFilter !== 'ALL' && t.status !== tournamentStatusFilter) return false;
      if (
        query &&
        !t.name.toLowerCase().includes(query) &&
        !t.region.toLowerCase().includes(query) &&
        !t.game.toLowerCase().includes(query)
      ) {
        return false;
      }
      return true;
    });
  }, [db.tournaments, gameFilter, tournamentStatusFilter, tournamentSearch]);

  const filteredNews = useMemo(() => {
    const query = newsSearch.trim().toLowerCase();
    return db.news.filter((article) => {
      if (newsCategoryFilter !== 'ALL' && article.category !== newsCategoryFilter) return false;
      if (
        query &&
        !article.title.toLowerCase().includes(query) &&
        !article.excerpt.toLowerCase().includes(query) &&
        !article.author.toLowerCase().includes(query)
      ) {
        return false;
      }
      return true;
    });
  }, [db.news, newsCategoryFilter, newsSearch]);

  const handleOpenTournamentHub = (
    tournament: Tournament,
    initialTab: TournamentDetailTab = 'overview'
  ) => {
    setActiveTournamentHub({ tournament, initialTab });
    updateUrlParams((params) => {
      params.set('trn', tournament.id);
      params.set('tab', initialTab);
    });
  };

  const handleCloseTournamentHub = () => {
    setActiveTournamentHub(null);
    updateUrlParams((params) => {
      params.delete('trn');
      params.delete('tab');
    });
  };

  const handleOpenRegister = (tournamentId?: string) => {
    if (currentUser?.role === 'CASTER') {
      onNotify('Akun Shoutcaster tidak dapat mendaftar sebagai peserta turnamen.');
      return;
    }
    if (teamPrimaryGame) {
      if (tournamentId) {
        const target = db.tournaments.find((t) => t.id === tournamentId);
        if (target && target.game !== teamPrimaryGame) {
          onNotify(
            `Tim Anda terdaftar di cabang ${teamPrimaryGame}. Hanya tim ${target.game} yang dapat mendaftar turnamen ini.`
          );
          return;
        }
      }
      const matchingOpen = db.tournaments.find(
        (t) =>
          t.game === teamPrimaryGame &&
          t.status === 'OPEN' &&
          t.registeredTeams < t.maxTeams
      );
      const fallbackMatching = db.tournaments.find((t) => t.game === teamPrimaryGame);
      setRegisterTournamentId(tournamentId || matchingOpen?.id || fallbackMatching?.id);
      setRegisterModalOpen(true);
      return;
    }
    setRegisterTournamentId(tournamentId || featuredTournament?.id);
    setRegisterModalOpen(true);
  };

  return (
    <div className="min-h-screen bg-[#0A0C10] text-[#F8FAFC] flex flex-col">
      {/* Global Sticky Top Navigation (Clean 3-Zone Contract) */}
      <header className="sticky top-0 z-40 glass-shield border-b border-white/[0.06]">
        <div className="max-w-[1440px] mx-auto px-3 sm:px-8 h-16 flex items-center justify-between gap-2 sm:gap-8">
          {/* Zone 1: Brand Wordmark */}
          <a
            href={PUBLIC_PAGE_PATHS.home}
            onClick={(e) => handlePageLinkClick(e, 'home')}
            aria-label="ORDAL Esports Hub — Home"
            className="flex items-center shrink-0 focus-visible:outline-none max-w-[148px] sm:max-w-none overflow-hidden"
          >
            <OrdalWordmark height={36} />
          </a>

          {/* Zone 2: Concise Single-Line Multi-Page Nav Links */}
          <nav
            aria-label="Navigasi halaman utama"
            className="hidden md:flex items-center gap-6 font-telemetry text-xs font-semibold uppercase tracking-[0.08em] text-[#94A3B8]"
          >
            {(
              [
                { page: 'home', label: 'Home' },
                { page: 'turnamen', label: 'Turnamen' },
                { page: 'scrim', label: 'Scrim' },
                { page: 'casters', label: 'Casters' },
                { page: 'berita', label: 'Berita' },
              ] as const
            ).map((navItem) => {
              const isActive =
                activePage === navItem.page ||
                (navItem.page === 'scrim' && activePage === 'kalender');
              return (
                <a
                  key={navItem.page}
                  href={PUBLIC_PAGE_PATHS[navItem.page]}
                  aria-current={isActive ? 'page' : undefined}
                  onClick={(e) => handlePageLinkClick(e, navItem.page)}
                  className={`py-1.5 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'border-[#00F0FF] text-[#00F0FF]'
                      : 'border-transparent hover:border-[#00F0FF] hover:text-[#00F0FF]'
                  }`}
                >
                  {navItem.label}
                </a>
              );
            })}
          </nav>

          {/* Zone 3: Role-Aware Auth / Dashboard CTA */}
          <div className="flex items-center gap-2 shrink-0">
            {currentUser ? (
              <>
                {currentUser.role === 'TEAM' && (
                  <TeamNotificationBell
                    notifications={teamNotifications}
                    onMarkRead={(id) => onMarkNotificationRead?.(id)}
                    onMarkAllRead={() => onMarkAllNotificationsRead?.()}
                    onDeleteNotification={(id) => onDeleteNotification?.(id)}
                    onInspectNotification={() => onOpenRolePortal('TEAM')}
                  />
                )}
                <button
                  type="button"
                  onClick={() => onOpenRolePortal(currentUser.role)}
                  className="px-3 sm:px-4 min-h-[40px] sm:min-h-[42px] bg-[#00F0FF] text-[#0A0C10] font-display text-xs sm:text-sm font-bold uppercase tracking-[0.05em] rounded-[4px] hover:shadow-[0_0_20px_rgba(0,240,255,0.45)] hover:-translate-y-[1px] transition-all whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {currentUser.role === 'TEAM'
                    ? 'Dashboard Team'
                    : currentUser.role === 'CASTER'
                      ? 'Dashboard Caster'
                      : currentUser.role === 'LEAGUE_OPS'
                        ? 'League Ops'
                        : 'Super Admin'}
                </button>
                <button
                  type="button"
                  onClick={onLogout}
                  title="Keluar akun"
                  aria-label="Keluar akun"
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center border border-white/15 text-[#94A3B8] hover:text-[#FF2E5B] hover:border-[#FF2E5B]/50 rounded-[4px] transition-colors cursor-pointer"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => onOpenAuth()}
                className="px-3.5 sm:px-4 min-h-[40px] sm:min-h-[42px] bg-[#00F0FF] text-[#0A0C10] font-display text-xs sm:text-sm font-bold uppercase tracking-[0.05em] rounded-[4px] hover:shadow-[0_0_20px_rgba(0,240,255,0.45)] hover:-translate-y-[1px] transition-all whitespace-nowrap shrink-0 cursor-pointer"
              >
                Masuk / Daftar
              </button>
            )}
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label="Menu navigasi"
              className="md:hidden min-h-[44px] min-w-[44px] flex items-center justify-center text-[#F8FAFC] border border-white/10 rounded-[4px] cursor-pointer"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Multi-Page Nav Drawer */}
        {mobileMenuOpen && (
          <div className="md:hidden px-4 py-3 bg-[#12161F] border-t border-white/[0.08] flex flex-col gap-1 font-telemetry text-xs font-semibold uppercase tracking-[0.08em] text-[#F8FAFC]">
            {(
              [
                { page: 'home', label: 'Home' },
                { page: 'turnamen', label: 'Turnamen' },
                { page: 'kalender', label: 'Kalender & Jadwal' },
                { page: 'scrim', label: 'Scrim Arena' },
                { page: 'casters', label: 'Official Casters' },
                { page: 'berita', label: 'Berita' },
              ] as const
            ).map((item) => {
              const isActive = activePage === item.page;
              return (
                <a
                  key={item.page}
                  href={PUBLIC_PAGE_PATHS[item.page]}
                  aria-current={isActive ? 'page' : undefined}
                  onClick={(e) => handlePageLinkClick(e, item.page)}
                  className={`min-h-[44px] px-3 flex items-center justify-between rounded-[4px] transition-colors ${
                    isActive
                      ? 'bg-[#00F0FF]/12 text-[#00F0FF] border border-[#00F0FF]/35'
                      : 'hover:bg-white/[0.04] hover:text-[#00F0FF]'
                  }`}
                >
                  <span>{item.label}</span>
                  <ChevronRight className="w-3.5 h-3.5 opacity-60" />
                </a>
              );
            })}
          </div>
        )}
      </header>

      {/* P0 - CRITICAL: Live Match Ticker pinned directly below Navbar */}
      <LiveMatchTicker matches={db.matches} onSelectMatch={setSelectedMatch} />

      <main id="top" className="flex-1">
        {(() => {
          const openLobbyCount = (db.scrims || []).filter((s) => s.status === 'OPEN_LOBBY').length;
          const activeCasters = (db.casters || []).filter((c) => c.status !== 'INACTIVE');

          const renderPageBreadcrumb = (page: Exclude<PublicPage, 'home'>) => (
            <div className="border-b border-white/[0.08] bg-[#12161F]/55">
              <div className="max-w-[1440px] mx-auto px-4 sm:px-8 py-3 flex flex-wrap items-center justify-between gap-3">
                <nav
                  aria-label="Breadcrumb halaman"
                  className="flex items-center gap-2 font-telemetry text-[11px] font-semibold uppercase tracking-[0.08em] text-[#94A3B8]"
                >
                  <a
                    href={PUBLIC_PAGE_PATHS.home}
                    onClick={(e) => handlePageLinkClick(e, 'home')}
                    className="hover:text-[#00F0FF] transition-colors"
                  >
                    Home
                  </a>
                  <ChevronRight className="w-3.5 h-3.5 text-[#64748B]" />
                  <span className="text-[#00F0FF]">{PUBLIC_PAGE_LABELS[page]}</span>
                </nav>
                <a
                  href={PUBLIC_PAGE_PATHS.home}
                  onClick={(e) => handlePageLinkClick(e, 'home')}
                  className="font-telemetry text-[11px] font-semibold uppercase tracking-[0.08em] text-[#94A3B8] hover:text-[#F8FAFC] transition-colors"
                >
                  ← Kembali ke Home
                </a>
              </div>
            </div>
          );

          const renderTournamentCard = (trn: Tournament) => {
            const slotPercent = Math.min(
              100,
              Math.round((trn.registeredTeams / Math.max(1, trn.maxTeams)) * 100)
            );
            return (
              <article
                key={trn.id}
                className="bg-[#12161F] border border-white/[0.08] hover:border-[#00F0FF]/45 rounded-[6px] p-6 flex flex-col justify-between transition-colors"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 font-telemetry text-[11px] font-semibold uppercase tracking-[0.08em]">
                    <span className="text-[#00F0FF]">
                      {trn.game} · {trn.format}
                    </span>
                    <span
                      className={
                        trn.status === 'ONGOING'
                          ? 'text-[#FF2E5B] font-bold'
                          : trn.status === 'OPEN'
                            ? 'text-[#CCFF00] font-bold'
                            : 'text-[#94A3B8]'
                      }
                    >
                      {trn.status === 'OPEN'
                        ? 'Pendaftaran Dibuka'
                        : trn.status === 'ONGOING'
                          ? 'Sedang Berlangsung'
                          : 'Selesai'}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleOpenTournamentHub(trn, 'overview')}
                    className="mt-3 text-left font-display text-2xl font-bold uppercase tracking-[0.01em] text-[#F8FAFC] hover:text-[#00F0FF] leading-tight transition-colors cursor-pointer"
                  >
                    {trn.name}
                  </button>

                  <p className="mt-2.5 text-sm text-[#94A3B8] leading-relaxed">
                    {trn.description}
                  </p>

                  <div className="mt-5 pt-4 border-t border-white/[0.06] space-y-2 font-telemetry text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-[#94A3B8] inline-flex items-center gap-1.5">
                        <Trophy className="w-3.5 h-3.5 text-[#CCFF00]" /> TOTAL HADIAH
                      </span>
                      <span className="font-bold text-[#CCFF00]">{trn.prizePool}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[#94A3B8] inline-flex items-center gap-1.5">
                        <Calendar className="w-3.5 h-3.5 text-[#00F0FF]" /> JADWAL MULAI
                      </span>
                      <span className="text-[#F8FAFC]">{trn.startDate}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[#94A3B8] inline-flex items-center gap-1.5">
                        <Users className="w-3.5 h-3.5 text-[#94A3B8]" /> KUOTA TIM
                      </span>
                      <span className="text-[#F8FAFC]">
                        {trn.registeredTeams} / {trn.maxTeams} TIM
                      </span>
                    </div>
                  </div>

                  <div className="mt-3 h-1.5 w-full bg-[#0A0C10] rounded-[2px] overflow-hidden">
                    <div
                      className="h-full bg-[#00F0FF]"
                      style={{ width: `${slotPercent}%` }}
                    />
                  </div>
                </div>

                <div className="mt-6 pt-3.5 border-t border-white/[0.06] space-y-3">
                  <button
                    type="button"
                    onClick={() => handleOpenTournamentHub(trn, 'overview')}
                    className="inline-flex items-center gap-1.5 font-telemetry text-xs font-semibold uppercase tracking-[0.06em] text-[#94A3B8] hover:text-[#00F0FF] transition-colors cursor-pointer"
                  >
                    Detail Turnamen, Peserta &amp; Aturan
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 sm:gap-3">
                    {trn.status === 'COMPLETED' ? (
                      <button
                        type="button"
                        onClick={() => setHighlightTournament(trn)}
                        className="flex-1 min-h-[44px] py-2.5 px-4 bg-[#CCFF00] text-[#0A0C10] font-display text-sm font-bold uppercase tracking-[0.05em] rounded-[4px] hover:shadow-[0_0_16px_rgba(204,255,0,0.35)] transition-all cursor-pointer whitespace-nowrap inline-flex items-center justify-center gap-1.5"
                      >
                        <Trophy className="w-4 h-4" />
                        Lihat Highlight &amp; Replay
                      </button>
                    ) : trn.status === 'ONGOING' ? (
                      <button
                        type="button"
                        onClick={() => setLiveStreamTournament(trn)}
                        className="flex-1 min-h-[44px] py-2.5 px-4 bg-[#FF2E5B] text-white font-display text-sm font-bold uppercase tracking-[0.05em] rounded-[4px] hover:shadow-[0_0_18px_rgba(255,46,91,0.45)] transition-all cursor-pointer whitespace-nowrap inline-flex items-center justify-center gap-1.5"
                      >
                        <Radio className="w-4 h-4" />
                        Tonton Siaran Langsung
                      </button>
                    ) : currentUser?.role === 'TEAM' &&
                      currentUser.teamProfile?.primaryGame &&
                      currentUser.teamProfile.primaryGame !== trn.game ? (
                      <button
                        type="button"
                        onClick={() =>
                          onNotify(
                            `Tim Anda terdaftar di cabang ${currentUser.teamProfile?.primaryGame}. Hanya tim ${trn.game} yang dapat mendaftar turnamen ini.`
                          )
                        }
                        className="flex-1 min-h-[44px] py-2.5 px-4 bg-white/[0.04] border border-white/15 text-[#94A3B8] font-display text-xs sm:text-sm font-semibold uppercase tracking-[0.05em] rounded-[4px] hover:border-[#FF2E5B]/50 hover:text-[#F8FAFC] transition-colors cursor-pointer whitespace-nowrap"
                      >
                        Khusus Tim {trn.game}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleOpenRegister(trn.id)}
                        className="flex-1 min-h-[44px] py-2.5 px-4 bg-[#00F0FF] text-[#0A0C10] font-display text-sm font-bold uppercase tracking-[0.05em] rounded-[4px] hover:shadow-[0_0_16px_rgba(0,240,255,0.4)] transition-all cursor-pointer whitespace-nowrap"
                      >
                        Daftar Tim
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleOpenTournamentHub(trn, 'bracket')}
                      className="min-h-[44px] py-2.5 px-4 border border-white/20 text-[#F8FAFC] font-display text-sm font-semibold uppercase tracking-[0.05em] rounded-[4px] hover:border-[#00F0FF] hover:bg-[#00F0FF]/[0.06] transition-colors whitespace-nowrap cursor-pointer"
                    >
                      {trn.status === 'COMPLETED' ? 'Hasil Bagan' : 'Lihat Bagan'}
                    </button>
                  </div>
                </div>
              </article>
            );
          };

          const renderNewsCard = (article: NewsArticle) => (
            <article
              key={article.id}
              role="button"
              tabIndex={0}
              aria-label={`Baca artikel: ${article.title}`}
              onClick={() => handleOpenArticle(article)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  handleOpenArticle(article);
                }
              }}
              className="group bg-[#12161F] border border-white/[0.08] hover:border-[#00F0FF]/50 hover:-translate-y-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00F0FF] rounded-[6px] overflow-hidden flex flex-col cursor-pointer transition-all duration-200"
            >
              <NewsCardArtwork article={article} />
              <div className="p-5 flex-1 flex flex-col justify-between">
                <div>
                  <h3 className="font-display text-xl font-bold uppercase leading-snug text-[#F8FAFC] group-hover:text-[#00F0FF] transition-colors">
                    {article.title}
                  </h3>
                  <p className="mt-2.5 text-sm text-[#94A3B8] leading-relaxed">
                    {article.excerpt}
                  </p>
                </div>
                <div className="mt-4 pt-3 border-t border-white/[0.06] flex items-center justify-between font-telemetry text-[11px] uppercase tracking-[0.06em] text-[#94A3B8]">
                  <span>{article.author}</span>
                  <span>{article.publishedAt}</span>
                </div>
              </div>
            </article>
          );

          const renderArenaHeaderAndSubNav = (currentArenaPage: 'scrim' | 'kalender' | 'casters') => (
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-5 pb-6 mb-8 border-b border-white/[0.08]">
              <div>
                <p className="font-telemetry text-xs font-semibold uppercase tracking-[0.1em] text-[#00F0FF]">
                  OPERASIONAL KOMUNITAS &amp; TELEMETRI
                </p>
                <h1 className="mt-1 font-display text-3xl sm:text-4xl font-bold uppercase tracking-[0.01em] text-[#F8FAFC]">
                  {currentArenaPage === 'scrim'
                    ? 'Scrim Arena & Matchmaking'
                    : currentArenaPage === 'kalender'
                      ? 'Kalender Turnamen & Jadwal'
                      : 'Official Shoutcaster Roster'}
                </h1>
                <p className="mt-1.5 text-sm text-[#94A3B8] max-w-2xl">
                  {currentArenaPage === 'scrim'
                    ? 'Jadwalkan Open Lobby atau Direct Challenge bersama Official Shoutcaster untuk persiapan tim kompetitif Anda.'
                    : currentArenaPage === 'kalender'
                      ? 'Pantau seluruh jadwal turnamen resmi dan pertandingan mendatang lintas cabang Point Blank, Free Fire, dan eFootball.'
                      : 'Jelajahi profil Official Shoutcaster terkurasi ORDAL Esports Hub dan cek ketersediaan jadwal siaran.'}
                </p>
              </div>

              <div className="w-full lg:w-auto overflow-x-auto no-scrollbar">
                <nav
                  aria-label="Sub-halaman Arena dan Ekosistem Hub"
                  className="inline-flex items-center gap-1.5 p-1 bg-[#12161F] border border-white/[0.08] rounded-[4px] min-w-max"
                >
                  {(
                    [
                      {
                        page: 'scrim',
                        label: `Scrim Arena (${openLobbyCount} Open)`,
                        icon: Swords,
                      },
                      {
                        page: 'kalender',
                        label: 'Kalender & Jadwal',
                        icon: Calendar,
                      },
                      {
                        page: 'casters',
                        label: `Official Casters (${activeCasters.length})`,
                        icon: Mic,
                      },
                    ] as const
                  ).map((item) => {
                    const Icon = item.icon;
                    const active = currentArenaPage === item.page;
                    return (
                      <a
                        key={item.page}
                        href={PUBLIC_PAGE_PATHS[item.page]}
                        aria-current={active ? 'page' : undefined}
                        onClick={(e) => handlePageLinkClick(e, item.page)}
                        className={`min-h-[40px] px-3.5 py-2 rounded-[3px] inline-flex items-center gap-2 font-telemetry text-xs font-bold uppercase tracking-[0.05em] whitespace-nowrap shrink-0 tabular-nums transition-colors ${
                          active
                            ? 'bg-[#00F0FF] text-[#0A0C10]'
                            : 'text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-white/[0.04]'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5 shrink-0" />
                        <span>{item.label}</span>
                      </a>
                    );
                  })}
                </nav>
              </div>
            </div>
          );

          const renderActivePage = () => {
            if (activePage === 'turnamen') {
              return (
                <>
                  {renderPageBreadcrumb('turnamen')}
                  <section id="turnamen" className="max-w-[1440px] mx-auto px-4 sm:px-8 py-12 sm:py-16">
                    <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b border-white/[0.08]">
                      <div>
                        <p className="font-telemetry text-xs font-semibold uppercase tracking-[0.1em] text-[#00F0FF]">
                          TURNAMEN RESMI · POINT BLANK · FREE FIRE · EFOOTBALL
                        </p>
                        <h1 className="mt-1 font-display text-3xl sm:text-5xl font-bold uppercase tracking-[0.01em] text-[#F8FAFC]">
                          Daftar Turnamen Kompetitif
                        </h1>
                      </div>

                      <div className="w-full md:w-auto overflow-x-auto no-scrollbar">
                        <div className="inline-flex items-center gap-1 p-1 bg-[#12161F] border border-white/[0.08] rounded-[4px] min-w-max">
                          {(['ALL', 'POINT BLANK', 'FREE FIRE', 'EFOOTBALL'] as const).map((game) => (
                            <button
                              key={game}
                              type="button"
                              onClick={() => setGameFilter(game)}
                              className={`min-h-[38px] px-3 py-1.5 font-telemetry text-xs font-semibold uppercase tracking-[0.06em] rounded-[2px] transition-colors cursor-pointer whitespace-nowrap ${
                                gameFilter === game
                                  ? 'bg-[#00F0FF] text-[#0A0C10]'
                                  : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                              }`}
                            >
                              {game === 'ALL' ? 'Semua Game' : game}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="mt-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="relative flex-1 max-w-md">
                        <Search className="w-4 h-4 text-[#94A3B8] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="search"
                          value={tournamentSearch}
                          onChange={(e) => setTournamentSearch(e.target.value)}
                          placeholder="Cari nama turnamen atau region..."
                          aria-label="Cari turnamen"
                          className="w-full min-h-[42px] pl-10 pr-9 py-2 bg-[#12161F] border border-white/[0.1] focus:border-[#00F0FF] rounded-[4px] text-sm text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none transition-colors"
                        />
                        {tournamentSearch && (
                          <button
                            type="button"
                            onClick={() => setTournamentSearch('')}
                            aria-label="Bersihkan pencarian turnamen"
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      <div className="overflow-x-auto no-scrollbar">
                        <div className="inline-flex items-center gap-1 p-1 bg-[#12161F] border border-white/[0.08] rounded-[4px] min-w-max">
                          {(
                            [
                              { id: 'ALL', label: 'Semua Status' },
                              { id: 'OPEN', label: 'Dibuka' },
                              { id: 'ONGOING', label: 'Berlangsung' },
                              { id: 'COMPLETED', label: 'Selesai' },
                            ] as const
                          ).map((st) => (
                            <button
                              key={st.id}
                              type="button"
                              onClick={() => setTournamentStatusFilter(st.id)}
                              className={`min-h-[34px] px-3 py-1 rounded-[2px] font-telemetry text-[11px] font-semibold uppercase tracking-[0.05em] transition-colors cursor-pointer whitespace-nowrap ${
                                tournamentStatusFilter === st.id
                                  ? 'bg-[#CCFF00] text-[#0A0C10]'
                                  : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                              }`}
                            >
                              {st.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    {teamPrimaryGame && (
                      <div className="mt-4 px-4 py-2.5 bg-[#00F0FF]/8 border border-[#00F0FF]/25 rounded-[4px] flex flex-wrap items-center justify-between gap-2 font-telemetry text-xs text-[#E2E2E8]">
                        <span>
                          Divisi Tim Aktif: <strong className="text-[#00F0FF]">{teamPrimaryGame}</strong> ·
                          Anda hanya dapat mendaftar turnamen cabang <strong>{teamPrimaryGame}</strong>.
                        </span>
                        {gameFilter !== teamPrimaryGame && (
                          <button
                            type="button"
                            onClick={() => setGameFilter(teamPrimaryGame)}
                            className="text-[#CCFF00] font-bold uppercase hover:underline cursor-pointer"
                          >
                            Fokus ke {teamPrimaryGame} →
                          </button>
                        )}
                      </div>
                    )}

                    {!currentUser && guestRegisteredDraft && (
                      <div
                        role="status"
                        className="mt-5 p-4 sm:p-5 bg-[#12161F] border border-[#CCFF00]/45 rounded-[6px] flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                      >
                        <div className="flex items-start gap-3">
                          <CheckCircle2 className="w-5 h-5 text-[#CCFF00] shrink-0 mt-0.5" />
                          <div>
                            <p className="font-display text-base sm:text-lg font-bold uppercase text-[#F8FAFC]">
                              Squad [{guestRegisteredDraft.teamTag}] Berhasil Terdaftar!
                            </p>
                            <p className="text-xs sm:text-sm text-[#94A3B8] mt-0.5">
                              Buat akun Tim ORDAL sekarang dengan data yang barusan Anda isi agar dapat mengelola roster inti, memantau invoice, dan booking Scrim Arena.
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              onOpenAuth('TEAM', {
                                mode: 'register',
                                prefillTeam: guestRegisteredDraft,
                              })
                            }
                            className="px-4 min-h-[40px] bg-[#CCFF00] text-[#0A0C10] font-display text-xs font-bold uppercase tracking-[0.05em] rounded-[4px] hover:brightness-110 cursor-pointer whitespace-nowrap"
                          >
                            Buat Akun Tim [{guestRegisteredDraft.teamTag}] →
                          </button>
                          <button
                            type="button"
                            aria-label="Tutup banner konversi akun"
                            onClick={() => setGuestRegisteredDraft(null)}
                            className="p-2 text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    )}

                    <FeatureTournamentCountdown
                      tournaments={db.tournaments}
                      activeTeamGame={teamPrimaryGame}
                      onRegister={handleOpenRegister}
                      onOpenBracket={(trn) => handleOpenTournamentHub(trn, 'bracket')}
                    />

                    {filteredTournaments.length === 0 ? (
                      <div className="mt-8 p-10 bg-[#12161F] border border-white/[0.08] rounded-[6px] text-center">
                        <p className="font-display text-xl uppercase text-[#F8FAFC]">
                          Tidak Ada Turnamen yang Cocok dengan Filter
                        </p>
                        <p className="mt-1 text-sm text-[#94A3B8]">
                          Coba ubah cabang game, status pendaftaran, atau kata kunci pencarian untuk melihat turnamen tersedia.
                        </p>
                        {(gameFilter !== 'ALL' || tournamentStatusFilter !== 'ALL' || tournamentSearch) && (
                          <button
                            type="button"
                            onClick={() => {
                              setGameFilter('ALL');
                              setTournamentStatusFilter('ALL');
                              setTournamentSearch('');
                            }}
                            className="mt-4 min-h-[40px] px-4 py-2 bg-[#00F0FF]/15 border border-[#00F0FF]/50 text-[#00F0FF] font-telemetry text-xs font-bold uppercase tracking-[0.06em] rounded-[4px] hover:bg-[#00F0FF] hover:text-[#0A0C10] transition-colors cursor-pointer"
                          >
                            Reset Filter Turnamen
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="mt-8 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                        {filteredTournaments.map((trn) => renderTournamentCard(trn))}
                      </div>
                    )}
                  </section>
                </>
              );
            }

            if (activePage === 'scrim') {
              return (
                <>
                  {renderPageBreadcrumb('scrim')}
                  <section className="max-w-[1440px] mx-auto px-4 sm:px-8 py-12 sm:py-16">
                    {renderArenaHeaderAndSubNav('scrim')}
                    <ScrimArena
                      embedded
                      scrims={db.scrims || []}
                      casters={db.casters || []}
                      payments={db.payments || []}
                      scrimSettings={db.scrimSettings}
                      currentUser={currentUser}
                      teamProfile={currentUser?.role === 'TEAM' ? currentUser.teamProfile : undefined}
                      externalBookingRequest={externalScrimBooking}
                      onRefresh={onRefresh}
                      onNotify={onNotify}
                    />
                  </section>
                </>
              );
            }

            if (activePage === 'kalender') {
              return (
                <>
                  {renderPageBreadcrumb('kalender')}
                  <section className="max-w-[1440px] mx-auto px-4 sm:px-8 py-12 sm:py-16">
                    {renderArenaHeaderAndSubNav('kalender')}
                    <TournamentCalendar
                      embedded
                      tournaments={db.tournaments}
                      matches={db.matches}
                      activeTeamGame={teamPrimaryGame}
                      onRegisterTournament={handleOpenRegister}
                      onSelectMatch={setSelectedMatch}
                      onOpenBracket={(trn) => handleOpenTournamentHub(trn, 'bracket')}
                      onNotify={onNotify}
                    />
                  </section>
                </>
              );
            }

            if (activePage === 'casters') {
              const sortedCasters = [...activeCasters].sort((a, b) => {
                const scoreA = (a.isTopCaster ? 2 : 0) + (a.isVerified ? 1 : 0);
                const scoreB = (b.isTopCaster ? 2 : 0) + (b.isVerified ? 1 : 0);
                return scoreB - scoreA;
              });
              const displayedCasters = sortedCasters.filter((c) => {
                if (casterFilter === 'TOP_CASTER') return Boolean(c.isTopCaster);
                if (casterFilter === 'VERIFIED') return Boolean(c.isVerified);
                return true;
              });
              const verifiedCount = activeCasters.filter((c) => Boolean(c.isVerified)).length;
              const topCount = activeCasters.filter((c) => Boolean(c.isTopCaster)).length;

              return (
                <>
                  {renderPageBreadcrumb('casters')}
                  <section className="max-w-[1440px] mx-auto px-4 sm:px-8 py-12 sm:py-16">
                    {renderArenaHeaderAndSubNav('casters')}

                    <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-6 border-b border-white/[0.08]">
                      <div>
                        <p className="font-telemetry text-xs font-semibold uppercase tracking-[0.1em] text-[#00F0FF]">
                          TALENT RESMI ORDAL · PROFIL SHOUTCASTER
                        </p>
                        <h2 className="mt-1 font-display text-2xl sm:text-3xl font-bold uppercase tracking-[0.01em] text-[#F8FAFC]">
                          Direktori Talent Terverifikasi
                        </h2>
                        <p className="mt-2 text-sm text-[#94A3B8] max-w-2xl">
                          Pilih caster resmi untuk memandu pertandingan scrim atau turnamen tim Anda. Lencana{' '}
                          <span className="text-[#00F0FF] font-semibold">Verified</span> dan{' '}
                          <span className="text-[#CCFF00] font-semibold">Top Caster</span> dikelola dan diverifikasi langsung oleh admin ORDAL.
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {(
                          [
                            { id: 'ALL', label: `Semua Talent (${activeCasters.length})` },
                            { id: 'TOP_CASTER', label: `Top Caster (${topCount})` },
                            { id: 'VERIFIED', label: `Verified (${verifiedCount})` },
                          ] as const
                        ).map((tab) => {
                          const active = casterFilter === tab.id;
                          return (
                            <button
                              key={tab.id}
                              type="button"
                              onClick={() => setCasterFilter(tab.id)}
                              className={`min-h-[38px] px-3.5 py-1.5 rounded-[4px] border font-telemetry text-xs font-bold uppercase tracking-[0.06em] transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                                active
                                  ? 'bg-[#00F0FF]/15 border-[#00F0FF] text-[#00F0FF]'
                                  : 'bg-[#12161F] border-white/12 text-[#94A3B8] hover:text-[#F8FAFC]'
                              }`}
                            >
                              {tab.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {displayedCasters.length === 0 ? (
                      <div className="mt-8 p-8 bg-[#12161F] border border-white/[0.08] rounded-[6px] text-center font-telemetry text-sm text-[#94A3B8]">
                        Belum ada Shoutcaster pada kategori badge ini.
                      </div>
                    ) : (
                      <div className="mt-8 grid grid-cols-1 md:grid-cols-3 gap-6">
                        {displayedCasters.map((caster) => {
                          const approvedCount = (db.scrims || []).filter(
                            (s) =>
                              s.casterId === caster.id &&
                              s.casterApprovalStatus === 'APPROVED' &&
                              s.status !== 'CANCELLED'
                          ).length;
                          const initials = (caster.alias || caster.name)
                            .split(/\s+/)
                            .map((w) => w[0])
                            .join('')
                            .slice(0, 2)
                            .toUpperCase();

                          return (
                            <article
                              key={caster.id}
                              className={`bg-[#12161F] border rounded-[6px] p-6 flex flex-col justify-between gap-5 transition-colors ${
                                caster.isTopCaster
                                  ? 'border-[#CCFF00]/35 hover:border-[#CCFF00]/70'
                                  : caster.isVerified
                                    ? 'border-[#00F0FF]/25 hover:border-[#00F0FF]/60'
                                    : 'border-white/[0.08] hover:border-white/25'
                              }`}
                            >
                              <div className="space-y-4">
                                <div className="flex items-start justify-between gap-3">
                                  <div className="flex items-center gap-3.5 min-w-0">
                                    <div
                                      className={`w-12 h-12 rounded-[6px] border flex items-center justify-center font-display text-lg font-bold uppercase shrink-0 ${
                                        caster.isTopCaster
                                          ? 'bg-[#CCFF00]/12 border-[#CCFF00]/50 text-[#CCFF00]'
                                          : caster.isVerified
                                            ? 'bg-[#00F0FF]/12 border-[#00F0FF]/50 text-[#00F0FF]'
                                            : 'bg-[#0A0C10] border-white/15 text-[#F8FAFC]'
                                      }`}
                                    >
                                      {initials}
                                    </div>
                                    <div className="min-w-0">
                                      <div className="font-telemetry text-[10px] font-bold uppercase tracking-[0.1em] text-[#94A3B8]">
                                        @{caster.alias}
                                      </div>
                                      <h3 className="font-display text-xl font-bold uppercase text-[#F8FAFC] truncate">
                                        {caster.name}
                                      </h3>
                                    </div>
                                  </div>
                                  <Mic className="w-4 h-4 text-[#94A3B8] shrink-0 mt-1" />
                                </div>

                                <CasterBadges
                                  isVerified={caster.isVerified}
                                  isTopCaster={caster.isTopCaster}
                                  size="sm"
                                  showEmptyLabel
                                />

                                <p className="text-sm text-[#94A3B8] leading-relaxed line-clamp-3">
                                  {caster.bio}
                                </p>

                                <div className="font-telemetry text-[11px] font-semibold uppercase tracking-[0.06em] text-[#00F0FF]">
                                  <span className="text-[#94A3B8] mr-1.5">Spesialisasi:</span>
                                  {caster.specialtyGames.join(' · ')}
                                </div>
                              </div>

                              <div className="pt-4 border-t border-white/[0.08] space-y-3">
                                <div className="flex items-center justify-between gap-3 font-telemetry text-xs">
                                  {currentUser?.role === 'SUPER_ADMIN' ? (
                                    <div>
                                      <div className="text-[10px] uppercase text-[#94A3B8]">Ratecard</div>
                                      <div className="font-bold text-[#CCFF00] tabular-nums">
                                        {formatRupiah(caster.rateCard)} / Match
                                      </div>
                                    </div>
                                  ) : (
                                    <div>
                                      <div className="text-[10px] uppercase text-[#94A3B8]">Biaya</div>
                                      <div className="font-bold text-[#94A3B8]">
                                        Detail di step payment
                                      </div>
                                    </div>
                                  )}
                                  <div className="text-right">
                                    <div className="text-[10px] uppercase text-[#94A3B8]">
                                      Match Dipandu
                                    </div>
                                    <div className="font-bold text-[#F8FAFC] tabular-nums">
                                      {approvedCount} Scrim
                                    </div>
                                  </div>
                                </div>

                                <button
                                  type="button"
                                  onClick={() => setPublicCasterModalTarget(caster.id)}
                                  className="w-full min-h-[42px] px-4 py-2.5 bg-[#00F0FF]/12 border border-[#00F0FF]/45 hover:bg-[#00F0FF] text-[#00F0FF] hover:text-[#0A0C10] font-display text-sm font-bold uppercase tracking-[0.05em] rounded-[4px] transition-colors cursor-pointer whitespace-nowrap"
                                >
                                  Lihat Jadwal &amp; Booking →
                                </button>
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    )}
                  </section>
                </>
              );
            }

            if (activePage === 'berita') {
              return (
                <>
                  {renderPageBreadcrumb('berita')}
                  <section id="news" className="max-w-[1440px] mx-auto px-4 sm:px-8 py-12 sm:py-16">
                    <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-6 border-b border-white/[0.08]">
                      <div>
                        <p className="font-telemetry text-xs font-semibold uppercase tracking-[0.1em] text-[#CCFF00]">
                          BERITA &amp; ANALISIS KOMUNITAS
                        </p>
                        <h1 className="mt-1 font-display text-3xl sm:text-5xl font-bold uppercase tracking-[0.01em] text-[#F8FAFC]">
                          Berita, Meta &amp; Rekap Turnamen
                        </h1>
                      </div>

                      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                        <div className="relative sm:w-60">
                          <Search className="w-4 h-4 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="search"
                            value={newsSearch}
                            onChange={(e) => setNewsSearch(e.target.value)}
                            placeholder="Cari berita..."
                            aria-label="Cari berita komunitas"
                            className="w-full min-h-[38px] pl-9 pr-8 py-1.5 bg-[#12161F] border border-white/[0.1] focus:border-[#00F0FF] rounded-[4px] text-xs text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none"
                          />
                          {newsSearch && (
                            <button
                              type="button"
                              onClick={() => setNewsSearch('')}
                              aria-label="Bersihkan pencarian berita"
                              className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>

                        <div className="overflow-x-auto no-scrollbar">
                          <div className="inline-flex items-center gap-1 p-1 bg-[#12161F] border border-white/[0.08] rounded-[4px] min-w-max">
                            {(
                              [
                                { id: 'ALL', label: 'Semua' },
                                { id: 'META UPDATE', label: 'Meta Update' },
                                { id: 'ROSTER LEAKS', label: 'Roster Leaks' },
                                { id: 'TOURNAMENT RECAP', label: 'Recap' },
                                { id: 'PATCH NOTES', label: 'Patch Notes' },
                              ] as const
                            ).map((cat) => (
                              <button
                                key={cat.id}
                                type="button"
                                onClick={() => setNewsCategoryFilter(cat.id)}
                                className={`min-h-[34px] px-3 py-1 rounded-[2px] font-telemetry text-[11px] font-semibold uppercase tracking-[0.05em] transition-colors cursor-pointer whitespace-nowrap ${
                                  newsCategoryFilter === cat.id
                                    ? 'bg-[#CCFF00] text-[#0A0C10]'
                                    : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                                }`}
                              >
                                {cat.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>

                    {filteredNews.length === 0 ? (
                      <div className="mt-8 p-10 bg-[#12161F] border border-white/[0.08] rounded-[6px] text-center">
                        <p className="font-display text-xl uppercase text-[#F8FAFC]">
                          Artikel Tidak Ditemukan
                        </p>
                        <p className="mt-1 text-sm text-[#94A3B8]">
                          Belum ada artikel yang sesuai dengan kategori atau kata kunci pencarian saat ini.
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            setNewsCategoryFilter('ALL');
                            setNewsSearch('');
                          }}
                          className="mt-4 min-h-[40px] px-4 py-2 bg-[#CCFF00]/15 border border-[#CCFF00]/50 text-[#CCFF00] font-telemetry text-xs font-bold uppercase tracking-[0.06em] rounded-[4px] hover:bg-[#CCFF00] hover:text-[#0A0C10] transition-colors cursor-pointer"
                        >
                          Tampilkan Semua Berita
                        </button>
                      </div>
                    ) : (
                      <div className="mt-8 grid grid-cols-1 md:grid-cols-3 gap-6">
                        {filteredNews.map((article) => renderNewsCard(article))}
                      </div>
                    )}
                  </section>
                </>
              );
            }

            // DEFAULT: HOME PAGE (/) — Hero + Live Telemetry Spotlight + Detail Layanan Platform
            return (
              <>
                {/* HERO SECTION */}
                <section className="relative ordal-tactical-grid border-b border-white/[0.08] overflow-hidden">
                  {heroBackgroundImageUrl && (
                    <img
                      src={heroBackgroundImageUrl}
                      alt=""
                      aria-hidden="true"
                      referrerPolicy="no-referrer"
                      className="absolute inset-0 w-full h-full object-cover opacity-35 pointer-events-none"
                    />
                  )}
                  <div className="absolute inset-0 bg-gradient-to-b from-[#0A0C10]/60 via-[#0A0C10]/80 to-[#0A0C10] pointer-events-none" />
                  <div className="relative max-w-[1440px] mx-auto px-4 sm:px-8 py-14 lg:py-20">
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-stretch">
                      {/* Left Focal Headline */}
                      <div className="lg:col-span-7 flex flex-col justify-center">
                        <div className="flex flex-wrap items-center gap-2 sm:gap-3 font-telemetry text-[11px] sm:text-xs font-semibold uppercase tracking-[0.1em] text-[#94A3B8]">
                          <span className="text-[#00F0FF]">{heroEyebrowPrimary}</span>
                          {heroEyebrowSecondary && (
                            <>
                              <span aria-hidden="true" className="hidden sm:inline">·</span>
                              <span>{heroEyebrowSecondary}</span>
                            </>
                          )}
                        </div>

                        <h1 className="mt-4 font-display text-3xl sm:text-5xl lg:text-[56px] font-bold uppercase leading-[1.08] tracking-[0.02em] text-[#F8FAFC] text-balance max-w-2xl">
                          {heroHeadline}
                        </h1>

                        <p className="mt-4 sm:mt-5 text-sm sm:text-lg text-[#CBD5E1] leading-relaxed max-w-xl">
                          {heroSubtitle}
                        </p>

                        <div className="mt-7 sm:mt-8 flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-3 sm:gap-4">
                          <button
                            type="button"
                            onClick={() => handleOpenRegister()}
                            className="w-full sm:w-auto min-h-[46px] px-6 py-3 bg-[#FF2E5B] text-white font-display text-base font-bold uppercase tracking-[0.05em] rounded-[4px] hover:brightness-110 hover:-translate-y-[1px] glow-crimson transition-all cursor-pointer whitespace-nowrap"
                          >
                            {heroPrimaryCtaLabel}
                          </button>
                          <a
                            href={heroSecondaryResolvedHref}
                            target={heroSecondaryIsExternal ? '_blank' : undefined}
                            rel={heroSecondaryIsExternal ? 'noopener noreferrer' : undefined}
                            onClick={(e) => {
                              if (!heroSecondaryIsExternal) {
                                handlePageLinkClick(e, heroSecondaryTargetPage);
                              }
                            }}
                            className="w-full sm:w-auto min-h-[46px] inline-flex items-center justify-center gap-2 px-6 py-3 border border-white/25 bg-[#0A0C10]/55 text-[#F8FAFC] font-display text-base font-semibold uppercase tracking-[0.05em] rounded-[4px] hover:border-[#00F0FF] hover:bg-[#00F0FF]/[0.08] transition-all whitespace-nowrap"
                          >
                            {heroSecondaryCtaLabel}
                            <ArrowRight className="w-4 h-4 text-[#00F0FF]" />
                          </a>
                        </div>

                        {/* Quick-Nav Links to Services & Dedicated Pages */}
                        <div className="mt-6 pt-5 border-t border-white/[0.1] flex flex-wrap items-center gap-x-6 gap-y-2 font-telemetry text-xs font-semibold uppercase tracking-[0.06em] text-[#94A3B8]">
                          <a
                            href="#layanan"
                            onClick={(e) => {
                              e.preventDefault();
                              document.getElementById('layanan')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                            }}
                            className="inline-flex items-center gap-1.5 hover:text-[#00F0FF] transition-colors py-1"
                          >
                            <span>Detail Layanan</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </a>
                          <a
                            href={PUBLIC_PAGE_PATHS.turnamen}
                            onClick={(e) => handlePageLinkClick(e, 'turnamen')}
                            className="inline-flex items-center gap-1.5 hover:text-[#00F0FF] transition-colors py-1"
                          >
                            <Trophy className="w-3.5 h-3.5 text-[#00F0FF]" />
                            <span>Daftar Turnamen</span>
                          </a>
                          <a
                            href={PUBLIC_PAGE_PATHS.scrim}
                            onClick={(e) => handlePageLinkClick(e, 'scrim')}
                            className="inline-flex items-center gap-1.5 hover:text-[#FF2E5B] transition-colors py-1"
                          >
                            <Swords className="w-3.5 h-3.5 text-[#FF2E5B]" />
                            <span>Booking Scrim</span>
                          </a>
                          <a
                            href={PUBLIC_PAGE_PATHS.casters}
                            onClick={(e) => handlePageLinkClick(e, 'casters')}
                            className="inline-flex items-center gap-1.5 hover:text-[#CCFF00] transition-colors py-1"
                          >
                            <Mic className="w-3.5 h-3.5 text-[#CCFF00]" />
                            <span>Official Casters</span>
                          </a>
                        </div>
                      </div>

                      {/* Right Live Telemetry Spotlight Card */}
                      <div className="lg:col-span-5 flex flex-col">
                        <div className="h-full bg-[#12161F]/95 border border-white/[0.1] rounded-[6px] p-4 sm:p-6 flex flex-col justify-between">
                          <div>
                            <div className="flex flex-wrap items-center justify-between gap-2 pb-3.5 border-b border-white/[0.08]">
                              <div className="flex items-center gap-2 font-telemetry text-xs font-bold uppercase tracking-[0.08em] text-[#FF2E5B]">
                                <span className="w-2 h-2 rounded-full bg-[#FF2E5B] live-dot-pulse" />
                                <span>{liveMatches.length} MATCH LIVE SEKARANG</span>
                              </div>
                              <span className="font-telemetry text-xs font-bold uppercase tracking-[0.08em] text-[#CCFF00]">
                                {featuredTournament?.prizePool || 'Rp 25.000.000'}
                              </span>
                            </div>

                            {/* Interactive Game Branch Mini-Selector inside Spotlight */}
                            <div className="mt-3 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                              {(
                                [
                                  { id: 'ALL', label: 'Semua' },
                                  { id: 'POINT BLANK', label: 'Point Blank' },
                                  { id: 'FREE FIRE', label: 'Free Fire' },
                                  { id: 'EFOOTBALL', label: 'eFootball' },
                                ] as const
                              ).map((g) => {
                                const active = heroGameFilter === g.id;
                                return (
                                  <button
                                    key={g.id}
                                    type="button"
                                    onClick={() => setHeroGameFilter(g.id)}
                                    className={`min-h-[30px] px-2.5 py-1 rounded-[3px] border font-telemetry text-[10px] font-bold uppercase tracking-[0.05em] transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                                      active
                                        ? 'bg-[#00F0FF]/15 border-[#00F0FF] text-[#00F0FF]'
                                        : 'bg-[#0A0C10] border-white/[0.08] text-[#94A3B8] hover:text-[#F8FAFC]'
                                    }`}
                                  >
                                    {g.label}
                                  </button>
                                );
                              })}
                            </div>

                            {/* Interactive Match Status Filter */}
                            <div
                              role="tablist"
                              aria-label="Filter status pertandingan"
                              className="mt-2.5 grid grid-cols-4 gap-1 p-1 bg-[#0A0C10] border border-white/[0.08] rounded-[4px]"
                            >
                              {(
                                [
                                  { id: 'ALL', label: 'Semua', count: gameFilteredMatches.length },
                                  { id: 'UPCOMING', label: 'Upcoming', count: upcomingMatches.length },
                                  { id: 'LIVE', label: 'Live', count: liveMatches.length },
                                  { id: 'FINISHED', label: 'Finished', count: finishedMatches.length },
                                ] as const
                              ).map((tab) => {
                                const isActive = matchStatusFilter === tab.id;
                                return (
                                  <button
                                    key={tab.id}
                                    type="button"
                                    role="tab"
                                    aria-selected={isActive}
                                    onClick={() => setMatchStatusFilter(tab.id)}
                                    className={`min-h-[34px] px-2 py-1 rounded-[3px] font-telemetry text-[10px] font-bold uppercase tracking-[0.04em] transition-colors cursor-pointer whitespace-nowrap truncate tabular-nums ${
                                      isActive
                                        ? tab.id === 'LIVE'
                                          ? 'bg-[#FF2E5B] text-white'
                                          : tab.id === 'UPCOMING'
                                            ? 'bg-[#CCFF00] text-[#0A0C10]'
                                            : 'bg-[#00F0FF] text-[#0A0C10]'
                                        : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                                    }`}
                                  >
                                    {tab.label} ({tab.count})
                                  </button>
                                );
                              })}
                            </div>

                            <div className="mt-3.5 max-h-[256px] overflow-y-auto space-y-2.5 pr-1">
                              <AnimatePresence mode="wait">
                                <motion.div
                                  key={`${heroGameFilter}-${matchStatusFilter}`}
                                  initial={prefersReducedMotion ? false : { opacity: 0, y: 4 }}
                                  animate={{ opacity: 1, y: 0 }}
                                  exit={prefersReducedMotion ? undefined : { opacity: 0, y: -4 }}
                                  transition={{ duration: 0.15 }}
                                  className="space-y-2.5"
                                >
                                  {filteredHeroMatches.length === 0 ? (
                                    <div className="p-6 bg-[#0A0C10] border border-white/[0.08] rounded-[4px] text-center">
                                      <p className="font-telemetry text-xs font-semibold uppercase tracking-[0.06em] text-[#94A3B8]">
                                        Tidak ada match sesuai filter saat ini.
                                      </p>
                                    </div>
                                  ) : (
                                    filteredHeroMatches.map((m) => {
                                      const isUpcoming = m.status === 'UPCOMING';
                                      const isLive = m.status === 'LIVE';
                                      const isFinished = m.status === 'FINISHED';
                                      return (
                                        <div
                                          key={m.id}
                                          role="button"
                                          tabIndex={0}
                                          onClick={() => setSelectedMatch(m)}
                                          onKeyDown={(e) => {
                                            if (e.key === 'Enter' || e.key === ' ') {
                                              e.preventDefault();
                                              setSelectedMatch(m);
                                            }
                                          }}
                                          className="w-full text-left p-3.5 sm:p-4 bg-[#0A0C10] border border-white/[0.08] hover:border-[#00F0FF]/50 hover:-translate-y-[1px] rounded-[4px] transition-all cursor-pointer"
                                        >
                                          <div className="flex items-center justify-between gap-2 font-telemetry text-[11px] uppercase tracking-[0.08em] text-[#94A3B8]">
                                            <span className="truncate">
                                              {m.game} · {m.round}
                                            </span>
                                            <div className="flex items-center gap-2 shrink-0">
                                              <span
                                                className={
                                                  isLive
                                                    ? 'text-[#FF2E5B] font-bold'
                                                    : isUpcoming
                                                      ? 'text-[#CCFF00] font-bold'
                                                      : isFinished
                                                        ? 'text-[#94A3B8] font-semibold'
                                                        : 'text-[#00F0FF]'
                                                }
                                              >
                                                {isLive ? 'LIVE' : isUpcoming ? 'UPCOMING' : 'FINISHED'}
                                              </span>
                                              {isUpcoming && (
                                                <MatchNotificationButton
                                                  compact
                                                  active={isNotified(m.id)}
                                                  matchLabel={`${m.teamATag} vs ${m.teamBTag}`}
                                                  onToggle={() => toggleMatchNotification(m)}
                                                />
                                              )}
                                            </div>
                                          </div>
                                          <div className="mt-2.5 grid grid-cols-[1fr_auto_1fr] items-center gap-2">
                                            <span className="font-display text-sm sm:text-lg font-bold uppercase text-[#F8FAFC] truncate">
                                              {m.teamA}
                                            </span>
                                            <span className="font-telemetry text-base sm:text-lg font-bold text-[#00F0FF] tabular-nums whitespace-nowrap px-1">
                                              {m.scoreA} - {m.scoreB}
                                            </span>
                                            <span className="font-display text-sm sm:text-lg font-bold uppercase text-[#F8FAFC] text-right truncate">
                                              {m.teamB}
                                            </span>
                                          </div>
                                        </div>
                                      );
                                    })
                                  )}
                                </motion.div>
                              </AnimatePresence>
                            </div>
                          </div>

                          {/* Key Metrics Strip inside spotlight footer */}
                          <div className="mt-5 pt-4 border-t border-white/[0.08] grid grid-cols-3 gap-4 font-telemetry tabular-nums">
                            <div>
                              <div className="text-[10px] uppercase tracking-[0.1em] text-[#94A3B8]">
                                TURNAMEN
                              </div>
                              <div className="text-xl font-bold text-[#F8FAFC] mt-0.5 tabular-nums">
                                {db.tournaments.length}
                              </div>
                            </div>
                            <div>
                              <div className="text-[10px] uppercase tracking-[0.1em] text-[#94A3B8]">
                                SQUAD AKTIF
                              </div>
                              <div className="text-xl font-bold text-[#00F0FF] mt-0.5 tabular-nums">
                                {db.squads.length}
                              </div>
                            </div>
                            <div>
                              <div className="text-[10px] uppercase tracking-[0.1em] text-[#94A3B8]">
                                BERITA TERKINI
                              </div>
                              <div className="text-xl font-bold text-[#CCFF00] mt-0.5 tabular-nums">
                                {db.news.length}
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </section>

                {/* HOME CORE: SERVICE DETAILS, ROLE PORTALS & FAQ */}
                <ServiceDetailsSection
                  db={db}
                  currentUser={currentUser}
                  onRegisterTournament={(trnId) => handleOpenRegister(trnId)}
                  onSelectTournamentHub={(trn) => handleOpenTournamentHub(trn, 'bracket')}
                  onSelectCasterSchedule={(casterId) => setPublicCasterModalTarget(casterId)}
                  onJumpToEcosystemTab={(tab) => jumpToPage(tab)}
                  onNavigateTurnamen={() => jumpToPage('turnamen')}
                  onOpenAuth={(role, options) => onOpenAuth(role, options)}
                  onOpenRolePortal={onOpenRolePortal}
                  onOpenAdminPortal={onOpenAdminPortal}
                />
              </>
            );
          };

          return (
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={activePage}
                initial={prefersReducedMotion ? false : { opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={prefersReducedMotion ? undefined : { opacity: 0, y: -8 }}
                transition={{
                  duration: prefersReducedMotion ? 0 : 0.2,
                  ease: [0.16, 1, 0.3, 1],
                }}
              >
                {renderActivePage()}
              </motion.div>
            </AnimatePresence>
          );
        })()}
      </main>

      {/* Clean Footer */}
      <footer className="border-t border-white/[0.08] bg-[#0A0C10]">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-8 py-10 flex flex-col md:flex-row items-center justify-between gap-6 text-center md:text-left">
          <a
            href={PUBLIC_PAGE_PATHS.home}
            onClick={(e) => handlePageLinkClick(e, 'home')}
            aria-label="ORDAL Esports Hub — Home"
          >
            <OrdalWordmark height={36} />
          </a>
          <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-3 font-telemetry text-xs uppercase tracking-[0.08em] text-[#94A3B8]">
            {(
              [
                { page: 'home', label: 'Home' },
                { page: 'turnamen', label: 'Turnamen' },
                { page: 'kalender', label: 'Kalender' },
                { page: 'scrim', label: 'Scrim Arena' },
                { page: 'casters', label: 'Caster' },
                { page: 'berita', label: 'Berita' },
              ] as const
            ).map((footerLink) => (
              <a
                key={footerLink.page}
                href={PUBLIC_PAGE_PATHS[footerLink.page]}
                onClick={(e) => handlePageLinkClick(e, footerLink.page)}
                className={`py-1 transition-colors ${
                  activePage === footerLink.page ? 'text-[#00F0FF]' : 'hover:text-[#F8FAFC]'
                }`}
              >
                {footerLink.label}
              </a>
            ))}
            {currentUser ? (
              <button
                type="button"
                onClick={() => onOpenRolePortal(currentUser.role)}
                className="text-[#00F0FF] hover:underline cursor-pointer py-1"
              >
                {currentUser.role === 'TEAM'
                  ? 'Dashboard Tim'
                  : currentUser.role === 'CASTER'
                    ? 'Dashboard Caster'
                    : currentUser.role === 'LEAGUE_OPS'
                      ? 'Dashboard League Ops'
                      : 'Dashboard Admin'}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => onOpenAuth()}
                  className="text-[#00F0FF] hover:underline cursor-pointer py-1"
                >
                  Masuk / Daftar
                </button>
                {onOpenAdminPortal && (
                  <button
                    type="button"
                    onClick={onOpenAdminPortal}
                    className="text-[#94A3B8] hover:text-[#FF2E5B] hover:underline cursor-pointer py-1"
                  >
                    Halaman Admin
                  </button>
                )}
              </>
            )}
          </div>
          <p className="font-telemetry text-xs text-[#94A3B8]">
            © 2026 ORDAL ESPORTS HUB
          </p>
        </div>
      </footer>

      {/* Quick Back-to-Top Floating Action */}
      {showBackToTop && (
        <button
          type="button"
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          aria-label="Kembali ke atas halaman"
          className="fixed bottom-5 right-5 z-30 w-11 h-11 rounded-[4px] bg-[#12161F]/95 border border-[#00F0FF]/45 text-[#00F0FF] hover:bg-[#00F0FF] hover:text-[#0A0C10] shadow-lg flex items-center justify-center transition-colors cursor-pointer"
        >
          <ArrowUp className="w-4 h-4" />
        </button>
      )}

      {/* Fastur.gg-style Tournament Detail Hub (Overview, Bracket, Peserta, Jadwal & Match, Peraturan) */}
      {activeTournamentHub && (
        <TournamentDetailHub
          tournament={activeTournamentHub.tournament}
          initialTab={activeTournamentHub.initialTab}
          matches={db.matches}
          squads={db.squads}
          activeTeamGame={teamPrimaryGame}
          onClose={handleCloseTournamentHub}
          onTabChange={(nextTab) => {
            if (!activeTournamentHub) return;
            setActiveTournamentHub((prev) =>
              prev ? { ...prev, initialTab: nextTab } : prev
            );
            updateUrlParams((params) => {
              params.set('trn', activeTournamentHub.tournament.id);
              params.set('tab', nextTab);
            });
          }}
          onRegister={(trnId) => {
            handleCloseTournamentHub();
            handleOpenRegister(trnId);
          }}
          onSelectMatch={setSelectedMatch}
          onSelectSquad={setSelectedSquad}
          onNotify={onNotify}
          canEditBracket={
            currentUser?.role === 'SUPER_ADMIN' || currentUser?.role === 'LEAGUE_OPS'
          }
          onUpdateMatch={
            currentUser?.role === 'SUPER_ADMIN' || currentUser?.role === 'LEAGUE_OPS'
              ? async (matchId, patch) => {
                  try {
                    await api.updateMatch(matchId, patch);
                    await onRefresh();
                    onNotify(
                      patch.status === 'FINISHED'
                        ? 'Match selesai! Pemenang otomatis lolos ke babak berikutnya.'
                        : 'Skor & status bagan diperbarui.'
                    );
                  } catch (err) {
                    onNotify(
                      err instanceof Error ? err.message : 'Gagal memperbarui data pertandingan.'
                    );
                  }
                }
              : undefined
          }
        />
      )}

      {/* Squad Profile Analytics Modal (accessible from Tournament Bracket & Participants) */}
      <SquadProfileModal
        target={selectedSquad}
        squads={db.squads}
        matches={db.matches}
        tournaments={db.tournaments}
        scrims={db.scrims}
        onClose={() => setSelectedSquad(null)}
        onSelectOpponent={setSelectedSquad}
        onSelectMatch={(match) => {
          setSelectedSquad(null);
          setSelectedMatch(match);
        }}
      />

      {/* Tournament Highlight Modal (for Completed Tournaments) */}
      <TournamentHighlightModal
        tournament={highlightTournament}
        matches={db.matches}
        squads={db.squads}
        news={db.news}
        onClose={() => setHighlightTournament(null)}
        onOpenBracket={(trn) => handleOpenTournamentHub(trn, 'bracket')}
        onOpenOverview={(trn) => handleOpenTournamentHub(trn, 'overview')}
        onSelectMatch={(match) => {
          setHighlightTournament(null);
          setSelectedMatch(match);
        }}
        onSelectSquad={(sq) => {
          setHighlightTournament(null);
          setSelectedSquad(sq);
        }}
        onSelectArticle={(article) => {
          setHighlightTournament(null);
          handleOpenArticle(article);
        }}
      />

      {/* Tournament Live Stream Modal (for Ongoing Tournaments · Team Users) */}
      <TournamentLiveStreamModal
        tournament={liveStreamTournament}
        matches={db.matches}
        currentUser={currentUser}
        onClose={() => setLiveStreamTournament(null)}
        onOpenBracket={(trn) => handleOpenTournamentHub(trn, 'bracket')}
        onOpenOverview={(trn) => handleOpenTournamentHub(trn, 'overview')}
        onSelectMatch={(match) => {
          setLiveStreamTournament(null);
          setSelectedMatch(match);
        }}
        onSelectSquad={(sq) => {
          setLiveStreamTournament(null);
          setSelectedSquad(sq);
        }}
      />

      {/* Match Telemetry Modal */}
      <MatchDetailModal
        match={selectedMatch}
        onClose={() => setSelectedMatch(null)}
        onNotify={onNotify}
      />

      {/* Register Squad Modal */}
      <RegisterSquadModal
        isOpen={registerModalOpen}
        tournaments={db.tournaments}
        defaultTournamentId={registerTournamentId}
        teamProfile={currentUser?.role === 'TEAM' ? currentUser.teamProfile : undefined}
        onClose={() => setRegisterModalOpen(false)}
        onSubmit={async (payload) => {
          await onCreateSquad(payload);
          if (!currentUser) {
            setGuestRegisteredDraft({
              teamName: payload.name,
              teamTag: payload.tag,
              captainIgn: payload.captainIgn,
              captainContact: payload.captainContact,
            });
          }
        }}
      />

      {/* Public Caster Profile & Schedule Modal */}
      <CasterScheduleModal
        open={publicCasterModalTarget !== null}
        onClose={() => setPublicCasterModalTarget(null)}
        casters={db.casters || []}
        scrims={db.scrims || []}
        initialCasterId={publicCasterModalTarget}
        hideCasterRate={currentUser?.role !== 'SUPER_ADMIN'}
        onBookWithCaster={(casterId, pickedDate) => {
          setPublicCasterModalTarget(null);
          setExternalScrimBooking({ casterId, date: pickedDate, nonce: Date.now() });
          onNavigatePage('scrim');
          onNotify(`Tanggal ${pickedDate} & caster terpilih siap di Form Booking Scrim.`);
        }}
      />

      {/* Editorial Article Reader Drawer (max-w-680px per DESIGN.md) */}
      {activeArticle && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-[#0A0C10]/80 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label={activeArticle.title}
          onClick={handleCloseArticle}
        >
          <div
            className="w-full max-w-2xl bg-[#12161F] border-l border-white/10 h-full overflow-y-auto p-6 sm:p-10"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 pb-4 border-b border-white/[0.08]">
              <span className="font-telemetry text-xs font-bold uppercase tracking-[0.1em] text-[#CCFF00]">
                {activeArticle.category} · {activeArticle.readTime}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const shareUrl = `${window.location.origin}${PUBLIC_PAGE_PATHS.berita}?news=${encodeURIComponent(activeArticle.id)}`;
                      await navigator.clipboard.writeText(shareUrl);
                      onNotify('Link artikel berhasil disalin ke clipboard.');
                    } catch {
                      onNotify('Gagal menyalin link artikel.');
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-white/15 bg-white/[0.04] hover:border-[#00F0FF]/60 rounded-[4px] font-telemetry text-[11px] font-semibold uppercase text-[#F8FAFC] cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5 text-[#00F0FF]" />
                  Bagikan
                </button>
                <button
                  type="button"
                  onClick={handleCloseArticle}
                  aria-label="Tutup artikel"
                  className="p-1.5 text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="mt-6 max-w-[680px]">
              <h2 className="font-display text-3xl sm:text-4xl font-bold uppercase leading-tight text-[#F8FAFC]">
                {activeArticle.title}
              </h2>
              <div className="mt-3 font-telemetry text-xs uppercase tracking-[0.06em] text-[#94A3B8]">
                Oleh {activeArticle.author} · {activeArticle.publishedAt}
              </div>

              {(() => {
                const safeArticleThumb = sanitizeImageSrc(activeArticle.thumbnailUrl);
                if (!safeArticleThumb) return null;
                return (
                  <div className="mt-6 w-full max-w-[360px] aspect-[4/5] rounded-[6px] overflow-hidden border border-white/10 bg-[#0A0C10]">
                    <img
                      src={safeArticleThumb}
                      alt={activeArticle.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  </div>
                );
              })()}

              <div className="mt-6 space-y-4 text-base text-[#E2E2E8] leading-7 whitespace-pre-line">
                {activeArticle.content}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
