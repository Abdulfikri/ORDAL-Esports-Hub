import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  ArrowRight,
  CalendarClock,
  ChevronDown,
  CreditCard,
  Mic,
  ShieldCheck,
  Swords,
  Trophy,
  Users,
} from 'lucide-react';
import heroArenaImg from '../assets/images/hero_esports_arena_1795821151682.jpg';
import scrimRoomImg from '../assets/images/scrim_tactical_room_1795821151691.jpg';
import casterDeskImg from '../assets/images/caster_broadcast_desk_1795821152300.jpg';
import { getEffectiveLobbyFeeFromSettings } from '../lib/lobbyFee';
import type { AuthUser, GameTitle, OrdalDatabase, ScrimGame, Tournament, UserRole } from '../types';
import { formatRupiah } from './ScrimArena';

export type ServiceCategoryId = 'tournaments' | 'scrim' | 'casters' | 'payments';

interface ServiceDetailsSectionProps {
  db: OrdalDatabase;
  currentUser: AuthUser | null;
  onRegisterTournament: (tournamentId?: string) => void;
  onSelectTournamentHub?: (tournament: Tournament) => void;
  onSelectCasterSchedule?: (casterId: string) => void;
  onJumpToEcosystemTab: (tab: 'scrim' | 'kalender' | 'casters') => void;
  onNavigateTurnamen?: () => void;
  onOpenAuth: (role?: UserRole, options?: { mode?: 'login' | 'register' }) => void;
  onOpenRolePortal: (role: UserRole) => void;
  onOpenAdminPortal?: () => void;
}

interface ServiceItem {
  id: ServiceCategoryId;
  number: string;
  label: string;
  headline: string;
  summary: string;
  imageSrc: string;
  imageAlt: string;
  icon: React.ComponentType<{ className?: string; style?: React.CSSProperties }>;
  accentHex: string;
  deliverables: string[];
  workflowSteps: { step: string; title: string; detail: string }[];
  ctaLabel: string;
  onAction: () => void;
}

interface FaqItem {
  id: string;
  question: string;
  answer: string;
}

const PAYMENT_CHANNELS_INFO = [
  {
    id: 'QRIS',
    label: 'QRIS Dinamis',
    settlement: 'Verifikasi Instan / Unggah Bukti',
    detail:
      'Mendukung pembayaran lintas dompet digital dan mobile banking nasional dengan kode QR unik per transaksi sesi.',
  },
  {
    id: 'VA_BCA',
    label: 'VA BCA',
    settlement: 'Nomor VA Khusus Sesi',
    detail:
      'Transfer virtual account Bank Central Asia dengan identifikasi tagihan otomatis dan invoice PDF terlampir.',
  },
  {
    id: 'VA_MANDIRI',
    label: 'VA Mandiri',
    settlement: 'Nomor VA Khusus Sesi',
    detail:
      'Pembayaran melalui Livin / ATM Mandiri dengan pencatatan status escrow hingga sesi scrim terkonfirmasi.',
  },
  {
    id: 'VA_BNI_BRI',
    label: 'VA BNI & BRI',
    settlement: 'Nomor VA Khusus Sesi',
    detail:
      'Alternatif transfer virtual account BNI dan BRI untuk memastikan kedua tim dapat menyelesaikan tagihan tepat waktu.',
  },
] as const;

export const ServiceDetailsSection: React.FC<ServiceDetailsSectionProps> = ({
  db,
  currentUser,
  onRegisterTournament,
  onSelectTournamentHub,
  onSelectCasterSchedule,
  onJumpToEcosystemTab,
  onNavigateTurnamen,
  onOpenAuth,
  onOpenRolePortal,
  onOpenAdminPortal,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [activeServiceId, setActiveServiceId] = useState<ServiceCategoryId>('tournaments');
  const [selectedGameBranch, setSelectedGameBranch] = useState<'ALL' | GameTitle>('ALL');
  const [selectedPaymentChannelId, setSelectedPaymentChannelId] = useState<string>('QRIS');
  const [openFaqId, setOpenFaqId] = useState<string>('faq-pricing');

  const isAdminRole = currentUser?.role === 'SUPER_ADMIN';

  const branchTournaments = useMemo(() => {
    const base = db.tournaments.filter((t) => t.status === 'OPEN' || t.status === 'ONGOING');
    if (selectedGameBranch === 'ALL') return base;
    return base.filter((t) => t.game === selectedGameBranch);
  }, [db.tournaments, selectedGameBranch]);

  const branchScrims = useMemo(() => {
    const base = (db.scrims || []).filter((s) => s.status !== 'CANCELLED');
    if (selectedGameBranch === 'ALL') return base;
    return base.filter((s) => s.game === selectedGameBranch);
  }, [db.scrims, selectedGameBranch]);

  const branchOpenLobbies = useMemo(
    () => branchScrims.filter((s) => s.status === 'OPEN_LOBBY'),
    [branchScrims]
  );

  const branchCasters = useMemo(() => {
    const base = (db.casters || []).filter((c) => c.status !== 'INACTIVE');
    if (selectedGameBranch === 'ALL') return base;
    return base.filter((c) => c.specialtyGames.includes(selectedGameBranch));
  }, [db.casters, selectedGameBranch]);

  const lobbyFeesByGame = useMemo(() => {
    const games: ScrimGame[] =
      selectedGameBranch === 'ALL'
        ? ['POINT BLANK', 'FREE FIRE', 'EFOOTBALL']
        : [selectedGameBranch];
    return games.map((game) => ({
      game,
      fee: getEffectiveLobbyFeeFromSettings(db.scrimSettings, game),
    }));
  }, [db.scrimSettings, selectedGameBranch]);

  const activePaymentChannel =
    PAYMENT_CHANNELS_INFO.find((c) => c.id === selectedPaymentChannelId) ||
    PAYMENT_CHANNELS_INFO[0];

  const services: ServiceItem[] = [
    {
      id: 'tournaments',
      number: '01',
      label: 'Turnamen Kompetitif',
      headline: 'Manajemen Turnamen & Bagan Otomatis Multi-Cabang',
      summary:
        'Penyelenggaraan kompetisi resmi untuk Point Blank, Free Fire, dan eFootball dengan pendaftaran squad terverifikasi, validasi divisi game, serta pembaruan bagan pertandingan langsung.',
      imageSrc: heroArenaImg,
      imageAlt: 'Panggung utama turnamen esports ORDAL',
      icon: Trophy,
      accentHex: '#00F0FF',
      deliverables: [
        'Format Single & Double Elimination dengan penentuan unggulan otomatis',
        'Validasi roster inti dan cadangan serta status check-in terpantau',
        'Live Match Ticker, papan skor langsung, halaman highlight, dan tautan siaran',
        'Pendaftaran cepat untuk tim baru maupun akun Team terdaftar',
      ],
      workflowSteps: [
        {
          step: '01',
          title: 'Pilih Cabang & Daftar Squad',
          detail: 'Daftarkan nama tim, tag, kontak kapten, serta susunan roster sesuai cabang turnamen.',
        },
        {
          step: '02',
          title: 'Verifikasi & Check-In League Ops',
          detail: 'Tim operasional memeriksa kelengkapan roster dan mengirim notifikasi status ke akun tim.',
        },
        {
          step: '03',
          title: 'Bertanding & Pantau Bagan Langsung',
          detail: 'Skor dan pemenang setiap ronde langsung mendorong tim ke babak berikutnya di bagan.',
        },
      ],
      ctaLabel: 'Lihat & Daftar Turnamen',
      onAction: () => {
        if (currentUser?.role === 'CASTER') {
          if (onNavigateTurnamen) {
            onNavigateTurnamen();
          } else {
            document.getElementById('turnamen')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
          return;
        }
        onRegisterTournament(branchTournaments[0]?.id);
      },
    },
    {
      id: 'scrim',
      number: '02',
      label: 'Scrim Arena & Lobby',
      headline: 'Latih Tanding Terjadwal dengan Lobby Fee Transparan',
      summary:
        'Fasilitas matchmaking latihan antar tim kompetitif melalui Open Lobby maupun Direct Challenge. Penjadwalan dilengkapi proteksi slot H-2, batas kuota harian, dan privasi kontak kapten.',
      imageSrc: scrimRoomImg,
      imageAlt: 'Ruang latihan dan scrim kompetitif tim esports',
      icon: Swords,
      accentHex: '#FF2E5B',
      deliverables: [
        'Dua mode tanding: Open Lobby terbuka dan Direct Challenge langsung ke lawan',
        'Slot jam tetap (20:00 WIB & 22:00 WIB) dengan pencegahan bentrok jadwal H-2',
        'Kontak kapten tim hanya dibuka bagi pihak yang terlibat dalam sesi tanding',
        'Rincian lengkap Lobby Fee, tarif Shoutcaster, dan pembagian split-bill ditampilkan secara detail pada tahap pembayaran',
      ],
      workflowSteps: [
        {
          step: '01',
          title: 'Tentukan Cabang, Jadwal & Lawan',
          detail: 'Buat lobby terbuka atau tantang tim tertentu pada tanggal dan jam latihan yang tersedia.',
        },
        {
          step: '02',
          title: 'Konfirmasi Match & Persetujuan Caster',
          detail: 'Saat lawan bergabung atau menerima tantangan, jadwal diproses bersama ketersediaan Shoutcaster.',
        },
        {
          step: '03',
          title: 'Selesaikan Pembayaran di Payment Form',
          detail: 'Rincian lengkap komponen tagihan termasuk tarif Shoutcaster ditampilkan secara utuh saat masuk form pembayaran.',
        },
      ],
      ctaLabel: 'Buka Scrim Arena',
      onAction: () => onJumpToEcosystemTab('scrim'),
    },
    {
      id: 'casters',
      number: '03',
      label: 'Official Shoutcaster',
      headline: 'Talent Shoutcaster Resmi & Siaran Langsung Terintegrasi',
      summary:
        'Setiap sesi scrim dan pertandingan penting dapat dipandu oleh Official Shoutcaster terverifikasi lengkap dengan integrasi jadwal, pengajuan reschedule dua arah, dan tautan YouTube Live.',
      imageSrc: casterDeskImg,
      imageAlt: 'Meja siaran studio Official Shoutcaster ORDAL',
      icon: Mic,
      accentHex: '#CCFF00',
      deliverables: [
        'Daftar talent kurasi admin dengan lencana Verified dan Top Caster',
        'Pengaturan kalender libur harian maupun per jam (20:00 / 22:00 WIB)',
        'Batas maksimal sesi per hari agar kualitas siaran dan ketepatan waktu terjaga',
        'Penyematan tautan YouTube Live Stream dan pengajuan reschedule langsung dari portal',
      ],
      workflowSteps: [
        {
          step: '01',
          title: 'Cek Spesialisasi & Jadwal Kosong',
          detail: 'Telusuri profil Shoutcaster berdasarkan spesialisasi game dan kalender ketersediaan resmi.',
        },
        {
          step: '02',
          title: 'Ajukan Penjadwalan Sesi',
          detail: 'Caster menerima atau meninjau jadwal melalui dashboard khusus tanpa risiko tumpang tindih jam.',
        },
        {
          step: '03',
          title: 'Siaran Langsung & Arsip Pertandingan',
          detail: 'Tautan YouTube Live disematkan pada detail sesi dan hasil skor dicatat ke leaderboard.',
        },
      ],
      ctaLabel: 'Jelajahi Official Casters',
      onAction: () => onJumpToEcosystemTab('casters'),
    },
    {
      id: 'payments',
      number: '04',
      label: 'Escrow & Pembayaran',
      headline: 'Pembayaran QRIS, Virtual Account, Escrow & Refund Aman',
      summary:
        'Sistem pembayaran terstruktur untuk sesi scrim dan pencairan honor talent. Dana ditahan aman hingga sesi terkonfirmasi, dilengkapi validasi bukti transfer, faktur PDF, dan jalur refund.',
      imageSrc: heroArenaImg,
      imageAlt: 'Infrastruktur kompetisi dan pembayaran ORDAL Esports Hub',
      icon: CreditCard,
      accentHex: '#00F0FF',
      deliverables: [
        'Metode pembayaran QRIS Dinamis dan Virtual Account (BCA, Mandiri, BNI, BRI)',
        'Rincian tagihan transparan di tahap payment form serta unduhan invoice PDF resmi',
        'Validasi admin untuk setiap bukti pembayaran, pencairan dana caster, dan audit ledger',
        'Pengajuan dan pelacakan refund otomatis apabila sesi scrim dibatalkan atau ditolak',
      ],
      workflowSteps: [
        {
          step: '01',
          title: 'Buka Form Pembayaran Sesi',
          detail: 'Masuk ke langkah pembayaran untuk melihat rincian biaya lengkap dan memilih metode bayar.',
        },
        {
          step: '02',
          title: 'Unggah Bukti & Validasi Admin',
          detail: 'Bukti transaksi diperiksa tim admin dengan status terpantau langsung di dashboard.',
        },
        {
          step: '03',
          title: 'Sesi Terkonfirmasi atau Refund Aman',
          detail: 'Status lunas mengunci jadwal tanding; jika batal, tim dapat mengajukan refund ke rekening tujuan.',
        },
      ],
      ctaLabel: currentUser ? 'Buka Portal Akun Anda' : 'Masuk atau Buat Akun',
      onAction: () => {
        if (currentUser) {
          onOpenRolePortal(currentUser.role);
        } else {
          onOpenAuth('TEAM', { mode: 'login' });
        }
      },
    },
  ];

  const activeService = services.find((s) => s.id === activeServiceId) || services[0];
  const ActiveIcon = activeService.icon;

  const rolePortals: {
    role: UserRole;
    title: string;
    subtitle: string;
    capabilities: string[];
    actionLabel: string;
  }[] = [
    {
      role: 'TEAM',
      title: 'Portal Tim & Kapten',
      subtitle: 'Untuk skuad kompetitif Point Blank, Free Fire & eFootball',
      capabilities: [
        'Kelola roster inti & cadangan serta profil divisi cabang game',
        'Daftar turnamen resmi dan pantau notifikasi verifikasi check-in',
        'Buat atau ikuti Scrim Arena serta kelola pembayaran dan refund',
      ],
      actionLabel:
        currentUser?.role === 'TEAM' ? 'Masuk Dashboard Team' : 'Daftar / Masuk Akun Team',
    },
    {
      role: 'CASTER',
      title: 'Portal Shoutcaster',
      subtitle: 'Untuk talent siaran dan analis pertandingan resmi',
      capabilities: [
        'Atur tanggal libur penuh atau blokir slot jam tertentu',
        'Terima atau tolak jadwal scrim serta usulkan reschedule',
        'Input tautan YouTube Live dan ajukan pencairan honor match',
      ],
      actionLabel:
        currentUser?.role === 'CASTER' ? 'Masuk Dashboard Caster' : 'Daftar / Masuk Akun Caster',
    },
    {
      role: 'LEAGUE_OPS',
      title: 'Portal League Ops',
      subtitle: 'Untuk penyelenggara turnamen dan wasit pertandingan',
      capabilities: [
        'Buat turnamen baru dengan bagan Single atau Double Elimination',
        'Setujui atau tolak check-in peserta dan perbarui skor pertandingan',
        'Publikasikan berita meta, rekap turnamen, serta highlight siaran',
      ],
      actionLabel:
        currentUser?.role === 'LEAGUE_OPS' ? 'Buka League Ops' : 'Akses Khusus League Ops',
    },
    {
      role: 'SUPER_ADMIN',
      title: 'Portal Super Admin',
      subtitle: 'Untuk pengelolaan operasional, verifikasi pembayaran & audit',
      capabilities: [
        'Validasi pembayaran scrim, pengajuan refund, dan payout caster',
        'Kelola pengaturan Lobby Fee cabang game dan lencana Shoutcaster',
        'Kelola akses akun operasional serta catatan audit sistem',
      ],
      actionLabel:
        currentUser?.role === 'SUPER_ADMIN' ? 'Buka Super Admin' : 'Akses Khusus Admin',
    },
  ];

  const faqs: FaqItem[] = [
    {
      id: 'faq-pricing',
      question: 'Bagaimana skema biaya Scrim Arena dan kapan rincian tarif ditampilkan?',
      answer:
        'Skema biaya Scrim Arena terdiri atas Lobby Fee cabang game dan tarif Shoutcaster yang dibagi rata 50:50 antara kedua tim. Rincian lengkap Lobby Fee (Platform Fee, Reward Event, Reward Top Leaderboard) beserta tarif Shoutcaster dan total tagihan baru ditampilkan secara detail saat masuk ke tahap pembayaran (step payment).',
    },
    {
      id: 'faq-tournament',
      question: 'Apakah satu akun Tim bisa mendaftar di semua cabang game?',
      answer:
        'Setiap akun Tim terikat pada satu cabang divisi utama (Point Blank, Free Fire, atau eFootball) guna menjaga integritas roster dan klasemen. Tim dapat mendaftar ke seluruh turnamen dan sesi Scrim yang sesuai dengan cabang game terdaftarnya, atau mendaftar sebagai peserta tamu pada turnamen terbuka lalu mengonversi data tersebut menjadi akun Tim.',
    },
    {
      id: 'faq-reschedule',
      question: 'Bagaimana jika jadwal Scrim bentrok atau Shoutcaster berhalangan?',
      answer:
        'Sistem menerapkan aturan pemesanan minimal H-2 dan validasi kuota harian caster secara otomatis. Apabila terjadi kendala mendadak pada sesi aktif, pihak terkait dapat mengajukan usulan reschedule dua arah ke tanggal dan slot jam baru, atau mengajukan pengembalian dana (refund) apabila sesi dibatalkan.',
    },
    {
      id: 'faq-security',
      question: 'Bagaimana perlindungan kontak kapten dan keamanan transaksi di platform ini?',
      answer:
        'Nomor kontak kapten disimpan terpisah dan hanya dapat diakses oleh pihak yang sah terlibat pada sesi terkait serta pengelola resmi. Setiap transaksi pembayaran dilengkapi verifikasi bukti transfer, pembuatan faktur PDF, serta pencatatan audit status pembayaran dan refund.',
    },
  ];

  return (
    <section
      id="layanan"
      className="scroll-mt-20 border-b border-white/[0.08] bg-[#0A0C10]"
    >
      <div className="max-w-[1440px] mx-auto px-4 sm:px-8 py-14 sm:py-20">
        {/* Section Header + Live Branch Filter + Live Capacity Metrics */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 pb-8 border-b border-white/[0.08]">
          <div className="max-w-3xl">
            <p className="font-telemetry text-xs font-semibold uppercase tracking-[0.1em] text-[#00F0FF]">
              INFORMASI LAYANAN PLATFORM · ORDAL ESPORTS HUB
            </p>
            <h2 className="mt-2 font-display text-3xl sm:text-5xl font-bold uppercase tracking-[0.01em] text-[#F8FAFC] leading-[1.06] text-balance">
              Layanan Lengkap untuk Kompetisi, Latihan &amp; Siaran Esports
            </h2>
            <p className="mt-3 text-sm sm:text-base text-[#94A3B8] leading-relaxed">
              Pilih cabang game atau kategori layanan di bawah ini untuk melihat detail alur kerja, jadwal aktif, serta akses langsung ke fitur yang Anda butuhkan.
            </p>

            {/* Interactive Game Branch Selector */}
            <div className="mt-5 overflow-x-auto no-scrollbar">
              <div
                role="tablist"
                aria-label="Filter cabang game layanan"
                className="inline-flex items-center gap-1 p-1 bg-[#12161F] border border-white/[0.08] rounded-[4px] min-w-max"
              >
                {(['ALL', 'POINT BLANK', 'FREE FIRE', 'EFOOTBALL'] as const).map((branch) => {
                  const active = selectedGameBranch === branch;
                  return (
                    <button
                      key={branch}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setSelectedGameBranch(branch)}
                      className={`min-h-[38px] px-3.5 py-1.5 rounded-[3px] font-telemetry text-xs font-semibold uppercase tracking-[0.06em] transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-[#00F0FF] text-[#0A0C10]'
                          : 'text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-white/[0.04]'
                      }`}
                    >
                      {branch === 'ALL' ? 'Semua Cabang' : branch}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-4 sm:gap-6 px-4 sm:px-6 py-4 bg-[#12161F] border border-white/[0.08] rounded-[6px] shrink-0 font-telemetry tabular-nums">
            <div>
              <div className="text-[10px] uppercase tracking-[0.08em] text-[#94A3B8]">
                TURNAMEN AKTIF
              </div>
              <div className="mt-1 text-xl sm:text-2xl font-bold text-[#00F0FF]">
                {branchTournaments.length}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-[0.08em] text-[#94A3B8]">
                SESI SCRIM
              </div>
              <div className="mt-1 text-xl sm:text-2xl font-bold text-[#FF2E5B]">
                {branchScrims.length}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-[0.08em] text-[#94A3B8]">
                OFFICIAL CASTER
              </div>
              <div className="mt-1 text-xl sm:text-2xl font-bold text-[#CCFF00]">
                {branchCasters.length}
              </div>
            </div>
          </div>
        </div>

        {/* Interactive Service Explorer: Asymmetric 4-col Index + 8-col Deep Detail */}
        <div className="mt-8 grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {/* Left Selector List */}
          <div
            role="tablist"
            aria-label="Daftar layanan utama ORDAL Esports Hub"
            className="lg:col-span-4 flex flex-col gap-3"
          >
            {services.map((service) => {
              const Icon = service.icon;
              const isSelected = service.id === activeService.id;
              return (
                <button
                  key={service.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => setActiveServiceId(service.id)}
                  className={`w-full text-left p-5 rounded-[6px] border transition-all duration-200 cursor-pointer ${
                    isSelected
                      ? 'bg-[#12161F] border-[#00F0FF] shadow-[0_0_24px_-8px_rgba(0,240,255,0.28)] -translate-y-[1px]'
                      : 'bg-[#12161F]/60 border-white/[0.08] hover:border-white/25 hover:bg-[#12161F] hover:-translate-y-[1px]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <span
                        className="font-telemetry text-xs font-bold tracking-[0.1em] tabular-nums"
                        style={{ color: isSelected ? service.accentHex : '#94A3B8' }}
                      >
                        {service.number}
                      </span>
                      <span className="font-display text-lg sm:text-xl font-bold uppercase text-[#F8FAFC]">
                        {service.label}
                      </span>
                    </div>
                    <Icon
                      className="w-5 h-5 shrink-0 mt-0.5 transition-transform duration-200"
                      style={{ color: isSelected ? service.accentHex : '#64748B' }}
                    />
                  </div>
                  <p className="mt-2 text-xs sm:text-sm text-[#94A3B8] leading-relaxed line-clamp-2">
                    {service.summary}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Right Detailed Spec Card with Live Interactive Preview */}
          <div
            role="tabpanel"
            aria-label={activeService.label}
            className="lg:col-span-8 bg-[#12161F] border border-white/[0.08] rounded-[6px] p-6 sm:p-8 flex flex-col justify-between gap-6"
          >
            <AnimatePresence mode="wait">
              <motion.div
                key={`${activeService.id}-${selectedGameBranch}`}
                initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={prefersReducedMotion ? undefined : { opacity: 0, y: -6 }}
                transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                className="space-y-6"
              >
                {/* Visual Stage Header Banner */}
                <div className="relative h-44 sm:h-52 rounded-[6px] overflow-hidden border border-white/[0.08] bg-[#0A0C10]">
                  <img
                    src={activeService.imageSrc}
                    alt={activeService.imageAlt}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover opacity-55"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#0A0C10] via-[#0A0C10]/65 to-transparent" />
                  <div className="absolute inset-x-0 bottom-0 p-4 sm:p-6 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <div
                        className="w-10 h-10 rounded-[4px] border border-white/15 bg-[#12161F]/90 flex items-center justify-center shrink-0"
                        style={{ color: activeService.accentHex }}
                      >
                        <ActiveIcon className="w-5 h-5" />
                      </div>
                      <div>
                        <div
                          className="font-telemetry text-[11px] font-bold uppercase tracking-[0.1em]"
                          style={{ color: activeService.accentHex }}
                        >
                          LAYANAN {activeService.number} · {activeService.label}
                          {selectedGameBranch !== 'ALL' ? ` · ${selectedGameBranch}` : ''}
                        </div>
                        <h3 className="font-display text-2xl sm:text-3xl font-bold uppercase text-[#F8FAFC] leading-tight">
                          {activeService.headline}
                        </h3>
                      </div>
                    </div>
                  </div>
                </div>

                <p className="text-sm sm:text-base text-[#E2E2E8] leading-relaxed">
                  {activeService.summary}
                </p>

                {/* Deliverables + Workflow Steps */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  <div className="p-5 bg-[#0A0C10] border border-white/[0.08] rounded-[6px]">
                    <div className="font-telemetry text-[11px] font-bold uppercase tracking-[0.08em] text-[#00F0FF] pb-3 border-b border-white/[0.08]">
                      Cakupan &amp; Fitur Layanan
                    </div>
                    <ul className="mt-4 space-y-3 text-sm text-[#CBD5E1]">
                      {activeService.deliverables.map((item) => (
                        <li key={item} className="flex items-start gap-2.5 leading-relaxed">
                          <ShieldCheck className="w-4 h-4 text-[#CCFF00] shrink-0 mt-1" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="p-5 bg-[#0A0C10] border border-white/[0.08] rounded-[6px]">
                    <div className="font-telemetry text-[11px] font-bold uppercase tracking-[0.08em] text-[#CCFF00] pb-3 border-b border-white/[0.08]">
                      Alur Penggunaan
                    </div>
                    <ol className="mt-4 space-y-3.5">
                      {activeService.workflowSteps.map((step) => (
                        <li key={step.step} className="flex items-start gap-3">
                          <span className="font-telemetry text-xs font-bold text-[#00F0FF] tabular-nums shrink-0 mt-0.5">
                            {step.step}
                          </span>
                          <div>
                            <div className="font-display text-sm font-bold uppercase text-[#F8FAFC]">
                              {step.title}
                            </div>
                            <p className="mt-0.5 text-xs text-[#94A3B8] leading-relaxed">
                              {step.detail}
                            </p>
                          </div>
                        </li>
                      ))}
                    </ol>
                  </div>
                </div>

                {/* Live Interactive Context Preview per Service */}
                {activeService.id === 'tournaments' && branchTournaments.length > 0 && (
                  <div className="p-4 sm:p-5 bg-[#0A0C10] border border-white/[0.08] rounded-[6px]">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/[0.08]">
                      <span className="font-telemetry text-xs font-bold uppercase tracking-[0.08em] text-[#F8FAFC]">
                        Turnamen Aktif Tersedia ({branchTournaments.length})
                      </span>
                      {onNavigateTurnamen ? (
                        <button
                          type="button"
                          onClick={onNavigateTurnamen}
                          className="font-telemetry text-[11px] font-bold uppercase tracking-[0.06em] text-[#00F0FF] hover:underline inline-flex items-center gap-1 cursor-pointer"
                        >
                          <span>Lihat Semua Turnamen</span>
                          <ArrowRight className="w-3 h-3" />
                        </button>
                      ) : (
                        <span className="font-telemetry text-[11px] text-[#94A3B8]">
                          Klik turnamen untuk melihat bagan &amp; detail
                        </span>
                      )}
                    </div>
                    <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {branchTournaments.slice(0, 2).map((trn) => (
                        <button
                          key={trn.id}
                          type="button"
                          onClick={() =>
                            onSelectTournamentHub
                              ? onSelectTournamentHub(trn)
                              : onRegisterTournament(trn.id)
                          }
                          className="p-3.5 bg-[#12161F] border border-white/[0.08] hover:border-[#00F0FF]/60 rounded-[4px] text-left transition-colors cursor-pointer"
                        >
                          <div className="flex items-center justify-between gap-2 font-telemetry text-[10px] uppercase tracking-[0.08em]">
                            <span className="text-[#00F0FF]">{trn.game}</span>
                            <span className="text-[#CCFF00] font-bold tabular-nums">
                              {trn.registeredTeams}/{trn.maxTeams} TIM
                            </span>
                          </div>
                          <div className="mt-1 font-display text-base font-bold uppercase text-[#F8FAFC] truncate">
                            {trn.name}
                          </div>
                          <div className="mt-1 font-telemetry text-[11px] text-[#94A3B8]">
                            Hadiah: {trn.prizePool} · {trn.startDate}
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {activeService.id === 'casters' && branchCasters.length > 0 && (
                  <div className="p-4 sm:p-5 bg-[#0A0C10] border border-white/[0.08] rounded-[6px]">
                    <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/[0.08]">
                      <span className="font-telemetry text-xs font-bold uppercase tracking-[0.08em] text-[#F8FAFC]">
                        Cuplikan Official Shoutcaster ({branchCasters.length})
                      </span>
                      <span className="font-telemetry text-[11px] text-[#94A3B8]">
                        {!isAdminRole
                          ? 'Tarif tampil detail saat tahap pembayaran · Klik talent untuk cek jadwal'
                          : 'Klik talent untuk cek kalender jadwal'}
                      </span>
                    </div>
                    <div className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-3">
                      {branchCasters.slice(0, 3).map((caster) => (
                        <button
                          key={caster.id}
                          type="button"
                          onClick={() =>
                            onSelectCasterSchedule
                              ? onSelectCasterSchedule(caster.id)
                              : onJumpToEcosystemTab('casters')
                          }
                          className="p-3 bg-[#12161F] border border-white/[0.08] hover:border-[#CCFF00]/60 rounded-[4px] text-left transition-colors cursor-pointer"
                        >
                          <div className="font-telemetry text-[10px] uppercase tracking-[0.08em] text-[#CCFF00]">
                            @{caster.alias}
                          </div>
                          <div className="mt-0.5 font-display text-sm font-bold uppercase text-[#F8FAFC] truncate">
                            {caster.name}
                          </div>
                          <div className="mt-1 font-telemetry text-[10px] text-[#94A3B8] truncate">
                            {caster.specialtyGames.join(' · ')}
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Dynamic Scrim Lobby Fee + Interactive Payment Method Inspector */}
                {(activeService.id === 'scrim' || activeService.id === 'payments') && (
                  <div className="space-y-4">
                    {activeService.id === 'payments' && (
                      <div className="p-4 sm:p-5 bg-[#0A0C10] border border-white/[0.08] rounded-[6px]">
                        <div className="font-telemetry text-xs font-bold uppercase tracking-[0.08em] text-[#F8FAFC]">
                          Eksplorasi Metode Pembayaran Didukung
                        </div>
                        <div className="mt-3 flex flex-wrap gap-2">
                          {PAYMENT_CHANNELS_INFO.map((channel) => {
                            const selected = channel.id === activePaymentChannel.id;
                            return (
                              <button
                                key={channel.id}
                                type="button"
                                onClick={() => setSelectedPaymentChannelId(channel.id)}
                                className={`min-h-[38px] px-3.5 py-1.5 rounded-[4px] border font-telemetry text-xs font-bold uppercase tracking-[0.05em] transition-colors cursor-pointer whitespace-nowrap ${
                                  selected
                                    ? 'bg-[#00F0FF] border-[#00F0FF] text-[#0A0C10]'
                                    : 'bg-[#12161F] border-white/10 text-[#94A3B8] hover:text-[#F8FAFC]'
                                }`}
                              >
                                {channel.label}
                              </button>
                            );
                          })}
                        </div>
                        <div className="mt-3 pt-3 border-t border-white/[0.06] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                          <span className="text-[#CBD5E1]">{activePaymentChannel.detail}</span>
                          <span className="font-telemetry text-[11px] font-semibold uppercase text-[#CCFF00] shrink-0">
                            {activePaymentChannel.settlement}
                          </span>
                        </div>
                      </div>
                    )}

                    {isAdminRole ? (
                      <div className="p-4 sm:p-5 bg-[#0A0C10] border border-white/[0.08] rounded-[6px]">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-white/[0.08]">
                          <span className="font-telemetry text-xs font-bold uppercase tracking-[0.08em] text-[#F8FAFC]">
                            Tarif Lobby Fee Dasar ({branchOpenLobbies.length} Open Lobby Aktif)
                          </span>
                          <span className="font-telemetry text-[11px] text-[#94A3B8]">
                            Mode Admin · Tarif final sesi menyesuaikan pilihan Shoutcaster saat pembayaran
                          </span>
                        </div>
                        <div className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-3 font-telemetry tabular-nums">
                          {lobbyFeesByGame.map((item) => (
                            <div
                              key={item.game}
                              className="px-3.5 py-2.5 bg-[#12161F] border border-white/[0.06] rounded-[4px] flex items-center justify-between gap-2"
                            >
                              <span className="text-[11px] font-semibold uppercase text-[#94A3B8]">
                                {item.game}
                              </span>
                              <span className="text-sm font-bold text-[#00F0FF]">
                                {formatRupiah(item.fee)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <div className="p-4 sm:p-5 bg-[#0A0C10] border border-white/[0.08] rounded-[6px] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <span className="font-telemetry text-xs font-bold uppercase tracking-[0.08em] text-[#F8FAFC]">
                          Open Lobby Aktif ({branchOpenLobbies.length} Sesi)
                        </span>
                        <span className="font-telemetry text-[11px] text-[#94A3B8]">
                          Rincian Lobby Fee &amp; tarif Shoutcaster ditampilkan secara detail saat masuk tahap pembayaran (Step Payment)
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </motion.div>
            </AnimatePresence>

            {/* Single Primary CTA Footer inside Active Panel */}
            <div className="pt-5 border-t border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-telemetry text-xs text-[#94A3B8]">
                <span className="inline-flex items-center gap-1.5">
                  <CalendarClock className="w-3.5 h-3.5 text-[#00F0FF]" />
                  Kalender &amp; Slot Real-Time
                </span>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-[#CCFF00]" />
                  Multi-Role Portal Terpisah
                </span>
              </div>

              <button
                type="button"
                onClick={activeService.onAction}
                className="min-h-[44px] px-6 py-2.5 bg-[#00F0FF] text-[#0A0C10] font-display text-sm font-bold uppercase tracking-[0.05em] rounded-[4px] hover:shadow-[0_0_20px_rgba(0,240,255,0.4)] hover:-translate-y-[1px] transition-all inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
              >
                <span>{activeService.ctaLabel}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Role Portal Matrix */}
        <div className="mt-12 pt-10 border-t border-white/[0.08]">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div>
              <p className="font-telemetry text-xs font-semibold uppercase tracking-[0.1em] text-[#CCFF00]">
                AKSES BERDASARKAN PERAN PENGGUNA
              </p>
              <h3 className="mt-1 font-display text-2xl sm:text-3xl font-bold uppercase text-[#F8FAFC]">
                Portal Kerja Khusus Setiap Role
              </h3>
            </div>
            <p className="text-xs sm:text-sm text-[#94A3B8] max-w-md">
              Setiap peran memiliki ruang kerja terpisah agar pengelolaan roster tim, jadwal talent, pertandingan liga, dan validasi keuangan tetap terstruktur.
            </p>
          </div>

          <div className="mt-6 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
            {rolePortals.map((portal) => {
              const isCurrentRole = currentUser?.role === portal.role;
              return (
                <article
                  key={portal.role}
                  className={`p-5 rounded-[6px] border flex flex-col justify-between gap-5 transition-all duration-200 hover:-translate-y-0.5 ${
                    isCurrentRole
                      ? 'bg-[#12161F] border-[#00F0FF]/70'
                      : 'bg-[#12161F]/70 border-white/[0.08] hover:border-white/25'
                  }`}
                >
                  <div>
                    <div className="font-telemetry text-[10px] font-bold uppercase tracking-[0.1em] text-[#00F0FF]">
                      {isCurrentRole ? 'AKUN AKTIF ANDA' : portal.role.replace('_', ' ')}
                    </div>
                    <h4 className="mt-1.5 font-display text-xl font-bold uppercase text-[#F8FAFC]">
                      {portal.title}
                    </h4>
                    <p className="mt-1 text-xs text-[#94A3B8] leading-relaxed">
                      {portal.subtitle}
                    </p>
                    <ul className="mt-4 pt-4 border-t border-white/[0.06] space-y-2 text-xs text-[#CBD5E1]">
                      {portal.capabilities.map((cap) => (
                        <li key={cap} className="leading-relaxed">
                          • {cap}
                        </li>
                      ))}
                    </ul>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      if (isCurrentRole) {
                        onOpenRolePortal(portal.role);
                      } else if (portal.role === 'SUPER_ADMIN' && onOpenAdminPortal) {
                        onOpenAdminPortal();
                      } else {
                        onOpenAuth(portal.role, { mode: 'login' });
                      }
                    }}
                    className={`w-full min-h-[42px] px-4 py-2 rounded-[4px] border font-display text-xs sm:text-sm font-bold uppercase tracking-[0.05em] transition-colors cursor-pointer whitespace-nowrap ${
                      isCurrentRole
                        ? 'bg-[#00F0FF] border-[#00F0FF] text-[#0A0C10]'
                        : 'bg-[#0A0C10] border-white/15 text-[#F8FAFC] hover:border-[#00F0FF] hover:text-[#00F0FF]'
                    }`}
                  >
                    {portal.actionLabel}
                  </button>
                </article>
              );
            })}
          </div>
        </div>

        {/* Service FAQ Accordion */}
        <div className="mt-12 pt-10 border-t border-white/[0.08] grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-4">
            <p className="font-telemetry text-xs font-semibold uppercase tracking-[0.1em] text-[#00F0FF]">
              PANDUAN &amp; KEBIJAKAN LAYANAN
            </p>
            <h3 className="mt-1 font-display text-2xl sm:text-3xl font-bold uppercase text-[#F8FAFC]">
              Pertanyaan Umum Operasional
            </h3>
            <p className="mt-2 text-sm text-[#94A3B8] leading-relaxed">
              Ringkasan aturan pendaftaran turnamen, mekanisme biaya Scrim Arena, penjadwalan ulang, serta keamanan transaksi pengguna.
            </p>
            <button
              type="button"
              onClick={() => onJumpToEcosystemTab('kalender')}
              className="mt-5 min-h-[42px] px-4 py-2 border border-white/20 hover:border-[#00F0FF] text-[#F8FAFC] hover:text-[#00F0FF] font-display text-xs sm:text-sm font-semibold uppercase tracking-[0.05em] rounded-[4px] inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <span>Buka Kalender Jadwal</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          <div className="lg:col-span-8 space-y-3">
            {faqs.map((faq) => {
              const isOpen = openFaqId === faq.id;
              return (
                <div
                  key={faq.id}
                  className="bg-[#12161F] border border-white/[0.08] rounded-[6px] overflow-hidden"
                >
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setOpenFaqId(isOpen ? '' : faq.id)}
                    className="w-full min-h-[54px] px-5 py-4 flex items-center justify-between gap-4 text-left hover:bg-white/[0.02] transition-colors cursor-pointer"
                  >
                    <span className="font-display text-base sm:text-lg font-bold uppercase text-[#F8FAFC]">
                      {faq.question}
                    </span>
                    <ChevronDown
                      className={`w-5 h-5 text-[#00F0FF] shrink-0 transition-transform duration-200 ${
                        isOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                  <AnimatePresence initial={false}>
                    {isOpen && (
                      <motion.div
                        key="answer"
                        initial={prefersReducedMotion ? false : { opacity: 0, y: -4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={prefersReducedMotion ? undefined : { opacity: 0, y: -4 }}
                        transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                        className="px-5 pb-5 pt-1 text-sm text-[#94A3B8] leading-relaxed border-t border-white/[0.06]"
                      >
                        {faq.answer}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
};
