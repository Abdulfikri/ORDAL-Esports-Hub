import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Calendar,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  Download,
  ExternalLink,
  Lock,
  Mic,
  QrCode,
  RotateCcw,
  ShieldCheck,
  Swords,
  Upload,
  Users,
  X,
  Youtube,
  Zap,
} from 'lucide-react';
import QRCode from 'qrcode';
import { api } from '../api';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { compressImageDataUrl } from '../lib/imageUpload';
import { computeLobbyFeeBreakdown, DEFAULT_LOBBY_FEE } from '../lib/lobbyFee';
import {
  getMinScrimBookingDateIso,
  MIN_SCRIM_BOOKING_LEAD_DAYS,
  validateScrimBookingDate,
} from '../lib/scrimDate';
import { sanitizeImageSrc, sanitizeYouTubeUrl } from '../lib/urlSafety';
import type {
  AuthUser,
  GatewayChannel,
  PaymentMethod,
  PaymentRecord,
  ScrimGame,
  ScrimMode,
  ScrimSession,
  ScrimSettings,
  Shoutcaster,
  TeamProfile,
} from '../types';
import { CasterBadges } from './CasterBadges';
import { CasterScheduleModal } from './CasterScheduleModal';
import { ModernDatePicker } from './ModernDatePicker';
import { generateInvoicePdf } from '../utils/invoicePdf';
import {
  formatPaymentMethodLabel,
  GATEWAY_CHANNEL_OPTIONS,
  PAYMENT_METHOD_OPTIONS,
} from './PaymentDetailCenter';
import { ScrimLeaderboard } from './ScrimLeaderboard';

export const PLATFORM_LOBBY_FEE = DEFAULT_LOBBY_FEE;

export const SCRIM_GAMES: ScrimGame[] = [
  'POINT BLANK',
  'FREE FIRE',
  'EFOOTBALL',
];

export const SCRIM_CASTERS = [
  { name: 'Yosafat Putra Asa', rate: 150000, label: 'Yosafat Putra Asa (+Rp150.000)' },
  { name: 'Aldin "Rymot" Endaryan', rate: 125000, label: 'Aldin "Rymot" Endaryan (+Rp125.000)' },
  { name: 'Raka "Vortex" Pratama', rate: 100000, label: 'Raka "Vortex" Pratama (+Rp100.000)' },
];

export const TIME_SLOTS = [
  '20:00 WIB',
  '22:00 WIB',
];

export function formatRupiah(amount: number): string {
  return `Rp ${amount.toLocaleString('id-ID')}`;
}

function TeamAvatar({ name, logo }: { name: string; logo?: string }) {
  const safeLogo = sanitizeImageSrc(logo);
  if (safeLogo) {
    return (
      <img
        src={safeLogo}
        alt={name}
        referrerPolicy="no-referrer"
        className="w-11 h-11 rounded-full object-cover border border-white/15 bg-[#0A0C10] shrink-0"
      />
    );
  }
  const initials = (name || '?')
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .slice(0, 3)
    .toUpperCase();
  return (
    <div className="w-11 h-11 rounded-full bg-[#0A0C10] border border-white/15 flex items-center justify-center font-telemetry text-xs font-bold text-[#00F0FF] shrink-0">
      {initials || '?'}
    </div>
  );
}

interface ScrimArenaProps {
  scrims: ScrimSession[];
  casters: Shoutcaster[];
  payments?: PaymentRecord[];
  scrimSettings?: ScrimSettings;
  currentUser?: AuthUser | null;
  teamProfile?: TeamProfile;
  externalBookingRequest?: { casterId: string; date: string; nonce: number } | null;
  embedded?: boolean;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export const ScrimArena: React.FC<ScrimArenaProps> = ({
  scrims,
  casters,
  payments = [],
  scrimSettings,
  currentUser,
  teamProfile,
  externalBookingRequest,
  embedded = false,
  onRefresh,
  onNotify,
}) => {
  const [gameFilter, setGameFilter] = useState<'ALL' | ScrimGame>('ALL');
  const [statusQuickFilter, setStatusQuickFilter] = useState<
    'ALL' | 'OPEN_LOBBY' | 'PAYMENT' | 'CONFIRMED'
  >('ALL');
  const [showBookingForm, setShowBookingForm] = useState(false);
  const [casterScheduleOpen, setCasterScheduleOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [nowTs, setNowTs] = useState(() => Date.now());
  const [bookingError, setBookingError] = useState('');

  // Reschedule modal state (CASTER only)
  const [rescheduleTarget, setRescheduleTarget] = useState<ScrimSession | null>(null);
  const [rescheduleDate, setRescheduleDate] = useState('');
  const [rescheduleTimeSlot, setRescheduleTimeSlot] = useState(TIME_SLOTS[0]);
  const [rescheduleReason, setRescheduleReason] = useState('');
  const [submittingReschedule, setSubmittingReschedule] = useState(false);

  // Refund modal state (TEAM only, when scrim is rejected/cancelled)
  const [refundTarget, setRefundTarget] = useState<ScrimSession | null>(null);
  const [refundBank, setRefundBank] = useState('BCA');
  const [refundAccountNumber, setRefundAccountNumber] = useState('');
  const [refundAccountName, setRefundAccountName] = useState(teamProfile?.teamName || '');
  const [refundReason, setRefundReason] = useState('');
  const [submittingRefund, setSubmittingRefund] = useState(false);

  // Split-bill Invoice Checkout Modal state (TEAM)
  const [checkoutTarget, setCheckoutTarget] = useState<{
    scrim: ScrimSession;
    side: 'host' | 'challenger';
    payment: PaymentRecord;
  } | null>(null);
  const [payCheckoutTab, setPayCheckoutTab] = useState<'GATEWAY' | 'MANUAL'>('GATEWAY');
  const [payGatewayChannel, setPayGatewayChannel] = useState<GatewayChannel>('QRIS_DINAMIS');
  const [payCreatingGateway, setPayCreatingGateway] = useState(false);
  const [paySimulatingSandbox, setPaySimulatingSandbox] = useState(false);
  const [payQrDataUrl, setPayQrDataUrl] = useState('');
  const [payCopiedVa, setPayCopiedVa] = useState(false);
  const [payMethod, setPayMethod] = useState<PaymentMethod>('QRIS');
  const [payReference, setPayReference] = useState('');
  const [payProofNote, setPayProofNote] = useState('');
  const [payProofImage, setPayProofImage] = useState('');
  const [payError, setPayError] = useState('');
  const [submittingPay, setSubmittingPay] = useState(false);

  const activeCasters = useMemo(
    () => casters.filter((c) => c.status !== 'INACTIVE'),
    [casters]
  );

  // Module 1: Booking Form state (auto-filled when logged in as TEAM)
  const [hostTeamName, setHostTeamName] = useState(teamProfile?.teamName || '');
  const [hostTeamLogo, setHostTeamLogo] = useState(teamProfile?.teamLogo || '');
  const [hostCaptainContact, setHostCaptainContact] = useState(
    teamProfile?.captainContact || ''
  );
  const [game, setGame] = useState<ScrimGame>(teamProfile?.primaryGame || 'POINT BLANK');
  const [date, setDate] = useState(() => getMinScrimBookingDateIso());
  const [timeSlot, setTimeSlot] = useState(TIME_SLOTS[0]);
  const [selectedCasterId, setSelectedCasterId] = useState<string>(activeCasters[0]?.id || '');
  const [mode, setMode] = useState<ScrimMode>('OPEN_LOBBY');
  const [directTeamName, setDirectTeamName] = useState('');
  const [directTeamLogo, setDirectTeamLogo] = useState('');
  const [directCaptainContact, setDirectCaptainContact] = useState('');
  const [submittingBooking, setSubmittingBooking] = useState(false);

  // Module 2: Challenger Modal ("AJUKAN SCRIM")
  const [challengeTarget, setChallengeTarget] = useState<ScrimSession | null>(null);
  const [chTeamName, setChTeamName] = useState('');
  const [chTeamLogo, setChTeamLogo] = useState('');
  const [chCaptainContact, setChCaptainContact] = useState('');
  const [chNote, setChNote] = useState('');
  const [chError, setChError] = useState('');
  const [submittingChallenge, setSubmittingChallenge] = useState(false);

  // Team & Scrim Detail Inspector Modal
  const [inspectScrim, setInspectScrim] = useState<ScrimSession | null>(null);
  const hasSyncedTeamProfile = Boolean(
    currentUser?.role === 'TEAM' &&
      teamProfile &&
      teamProfile.teamName.trim() &&
      teamProfile.teamLogo.trim() &&
      teamProfile.captainContact.trim()
  );
  const [editingHostInfo, setEditingHostInfo] = useState(!hasSyncedTeamProfile);
  const [editingChInfo, setEditingChInfo] = useState(!hasSyncedTeamProfile);

  useEscapeKey(
    Boolean(checkoutTarget || refundTarget || rescheduleTarget || inspectScrim || challengeTarget),
    () => {
      if (checkoutTarget) {
        if (!submittingPay && !payCreatingGateway && !paySimulatingSandbox) setCheckoutTarget(null);
      } else if (refundTarget) {
        if (!submittingRefund) setRefundTarget(null);
      } else if (rescheduleTarget) {
        if (!submittingReschedule) setRescheduleTarget(null);
      } else if (inspectScrim) {
        setInspectScrim(null);
      } else if (challengeTarget && !submittingChallenge) {
        setChallengeTarget(null);
      }
    }
  );

  // Sync booking, filter & challenge forms with logged-in TeamProfile
  useEffect(() => {
    if (teamProfile) {
      setHostTeamName(teamProfile.teamName);
      setHostTeamLogo(teamProfile.teamLogo);
      setHostCaptainContact(teamProfile.captainContact || '');
      setGame(teamProfile.primaryGame);
      setGameFilter(teamProfile.primaryGame);
      setEditingHostInfo(
        !(teamProfile.teamName.trim() && teamProfile.teamLogo.trim() && teamProfile.captainContact.trim())
      );
    } else {
      setGameFilter('ALL');
      setEditingHostInfo(true);
    }
  }, [currentUser?.id, teamProfile]);

  useEffect(() => {
    if (challengeTarget && teamProfile) {
      setChTeamName(teamProfile.teamName);
      setChTeamLogo(teamProfile.teamLogo);
      setChCaptainContact(teamProfile.captainContact || '');
      setChError('');
      setEditingChInfo(
        !(teamProfile.teamName.trim() && teamProfile.teamLogo.trim() && teamProfile.captainContact.trim())
      );
    } else if (challengeTarget) {
      setChError('');
      setEditingChInfo(true);
    }
  }, [challengeTarget, teamProfile]);

  useEffect(() => {
    if (!selectedCasterId || !activeCasters.some((c) => c.id === selectedCasterId)) {
      setSelectedCasterId(activeCasters[0]?.id || '');
    }
  }, [activeCasters, selectedCasterId]);

  useEffect(() => {
    if (!externalBookingRequest) return;
    const targetIsActive = activeCasters.some((c) => c.id === externalBookingRequest.casterId);
    setSelectedCasterId(targetIsActive ? externalBookingRequest.casterId : activeCasters[0]?.id || '');
    setDate(externalBookingRequest.date);
    setShowBookingForm(true);
    setBookingError('');
  }, [externalBookingRequest, activeCasters]);

  // Tick every second for 15-minute split-bill payment countdown
  useEffect(() => {
    const timer = window.setInterval(() => setNowTs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let active = true;
    const payload = checkoutTarget?.payment?.qrPayload;
    if (!payload) {
      setPayQrDataUrl('');
      return;
    }
    QRCode.toDataURL(payload, {
      width: 240,
      margin: 2,
      color: { dark: '#0A0C10', light: '#FFFFFF' },
    })
      .then((url) => {
        if (active) setPayQrDataUrl(url);
      })
      .catch(() => {
        if (active) setPayQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [checkoutTarget?.payment?.qrPayload]);

  const getCasterAvailability = (
    caster: Shoutcaster,
    targetDate: string,
    targetSlot?: string
  ) => {
    const isDayOff = caster.dayOffDates.includes(targetDate);
    const offSlotsOnDate = caster.dayOffSlots?.[targetDate] || [];
    const hasPartialDayOff = !isDayOff && offSlotsOnDate.length > 0;
    const isSlotDayOff = Boolean(
      !isDayOff && targetSlot && offSlotsOnDate.includes(targetSlot)
    );
    const activeDayScrims = scrims.filter(
      (s) =>
        s.casterId === caster.id &&
        s.date === targetDate &&
        s.status !== 'CANCELLED' &&
        s.casterApprovalStatus !== 'REJECTED'
    );
    const bookedCount = activeDayScrims.length;
    const bookedSlots = activeDayScrims.map((s) => s.timeSlot);
    const conflictMatch = targetSlot
      ? activeDayScrims.find((s) => s.timeSlot === targetSlot)
      : undefined;
    const isSlotConflict = Boolean(conflictMatch);
    const baseLimit = caster.maxMatchesPerDay || 2;
    const limit = hasPartialDayOff ? Math.max(1, baseLimit - 1) : baseLimit;
    const isFullBook = bookedCount >= limit;
    return {
      isDayOff,
      isSlotDayOff,
      hasPartialDayOff,
      offSlotsOnDate,
      isFullBook,
      isSlotConflict,
      conflictMatch,
      bookedSlots,
      bookedCount,
      limit,
    };
  };

  const selectedCaster = activeCasters.find((c) => c.id === selectedCasterId) || null;
  const isCasterGameUnsupported = Boolean(
    selectedCaster && !selectedCaster.specialtyGames.includes(game)
  );
  const selectedCasterAvailability = selectedCaster
    ? getCasterAvailability(selectedCaster, date, timeSlot)
    : null;
  const isSelectedCasterUnavailable = Boolean(
    isCasterGameUnsupported ||
      selectedCasterAvailability?.isDayOff ||
      selectedCasterAvailability?.isSlotDayOff ||
      selectedCasterAvailability?.isFullBook ||
      selectedCasterAvailability?.isSlotConflict
  );

  const minBookingDate = getMinScrimBookingDateIso();
  const dateValidation = validateScrimBookingDate(date);
  const selectedCasterRate = selectedCaster ? selectedCaster.rateCard : 0;
  const perGameOverride = scrimSettings?.lobbyFeeByGame?.[game];
  const platformFee =
    typeof perGameOverride === 'number'
      ? perGameOverride
      : typeof scrimSettings?.defaultLobbyFee === 'number'
        ? scrimSettings.defaultLobbyFee
        : PLATFORM_LOBBY_FEE;
  const lobbyBreakdown = computeLobbyFeeBreakdown(platformFee, scrimSettings);
  const previewTotal = selectedCasterRate + platformFee;
  const previewSplit = Math.round(previewTotal / 2);

  const filteredScrims = useMemo(() => {
    return scrims.filter((s) => {
      if (gameFilter !== 'ALL' && s.game !== gameFilter) return false;
      if (statusQuickFilter === 'OPEN_LOBBY' && s.status !== 'OPEN_LOBBY') return false;
      if (
        statusQuickFilter === 'PAYMENT' &&
        s.status !== 'AWAITING_PAYMENT' &&
        s.status !== 'PARTIALLY_PAID' &&
        s.status !== 'WAITING_APPROVAL'
      ) {
        return false;
      }
      if (statusQuickFilter === 'CONFIRMED' && s.status !== 'CONFIRMED') return false;
      return true;
    });
  }, [scrims, gameFilter, statusQuickFilter]);

  const readImageFile = (file: File | undefined, cb: (dataUrl: string) => void) => {
    if (!file) return;
    compressImageDataUrl(file)
      .then((dataUrl) => cb(dataUrl))
      .catch(() => {
        onNotify('Gagal memproses file logo tim.');
      });
  };

  const handleBookingSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hostTeamName.trim()) {
      setBookingError('Nama tim wajib diisi.');
      return;
    }
    if (!hostTeamLogo.trim()) {
      setBookingError('Logo tim wajib diunggah sebelum membuat jadwal scrim.');
      return;
    }
    if (!hostCaptainContact.trim()) {
      setBookingError('Kontak kapten tim (WhatsApp/Discord) wajib diisi.');
      return;
    }
    if (mode === 'DIRECT_CHALLENGE' && !directTeamName.trim()) {
      setBookingError('Nama Tim B (lawan) wajib diisi pada mode Direct Challenge.');
      return;
    }
    if (mode === 'DIRECT_CHALLENGE' && !directCaptainContact.trim()) {
      setBookingError('Kontak kapten Tim B wajib diisi pada mode Direct Challenge.');
      return;
    }
    if (
      currentUser?.role === 'TEAM' &&
      teamProfile?.primaryGame &&
      teamProfile.primaryGame !== game
    ) {
      setBookingError(
        `Akun tim Anda terdaftar di cabang ${teamProfile.primaryGame}. Anda hanya dapat membuat jadwal scrim ${teamProfile.primaryGame}.`
      );
      return;
    }
    if (!dateValidation.valid) {
      setBookingError(
        dateValidation.message ||
          `Proses booking scrim minimal H-${MIN_SCRIM_BOOKING_LEAD_DAYS} sebelum tanggal scrim dimulai (paling awal ${minBookingDate}).`
      );
      return;
    }
    if (!selectedCaster) {
      setBookingError('Silakan pilih Shoutcaster resmi yang tersedia untuk jadwal ini.');
      return;
    }
    if (isSelectedCasterUnavailable) {
      setBookingError(
        isCasterGameUnsupported
          ? `${selectedCaster.name} tidak memiliki spesialisasi di cabang ${game}. Pilih caster lain.`
          : selectedCasterAvailability?.isDayOff
            ? `${selectedCaster.name} sedang FULL DAY OFF pada tanggal ${date}. Pilih tanggal atau caster lain.`
            : selectedCasterAvailability?.isSlotDayOff
              ? `${selectedCaster.name} sedang DAY OFF pada ${date} jam ${timeSlot}. Pilih slot jam atau caster lain.`
              : selectedCasterAvailability?.isSlotConflict
                ? `BENTROK JADWAL: ${selectedCaster.name} sudah memiliki match pada ${date} jam ${timeSlot}. Pilih slot jam atau caster lain.`
                : `${selectedCaster.name} sudah FULL BOOK (${selectedCasterAvailability?.bookedCount}/${selectedCasterAvailability?.limit} match) pada tanggal ${date}. Pilih tanggal atau caster lain.`
      );
      return;
    }

    setBookingError('');
    setSubmittingBooking(true);
    try {
      await api.createScrim({
        game,
        date,
        timeSlot,
        mode,
        casterId: selectedCaster.id,
        casterName: selectedCaster.name,
        casterRate: selectedCasterRate,
        hostTeamName: hostTeamName.trim(),
        hostTeamLogo,
        hostCaptainContact: hostCaptainContact.trim(),
        hostRosterCore: [],
        hostRosterSub: [],
        challengerTeamName: mode === 'DIRECT_CHALLENGE' ? directTeamName.trim() : '',
        challengerTeamLogo: mode === 'DIRECT_CHALLENGE' ? directTeamLogo : '',
        challengerCaptainContact:
          mode === 'DIRECT_CHALLENGE' ? directCaptainContact.trim() : undefined,
        challengerRosterCore: [],
      });
      await onRefresh();
      if (!teamProfile) {
        setHostTeamName('');
        setHostTeamLogo('');
        setHostCaptainContact('');
      }
      setDirectTeamName('');
      setDirectTeamLogo('');
      setDirectCaptainContact('');
      setShowBookingForm(false);
      onNotify(
        mode === 'OPEN_LOBBY'
          ? 'Slot Open Scrim berhasil dipublikasikan ke Public Scrim Lobby.'
          : 'Undangan Direct Challenge dikirim. Menunggu persetujuan jadwal dan pembayaran kedua tim.'
      );
    } catch (err) {
      setBookingError(err instanceof Error ? err.message : 'Gagal membuat booking scrim.');
    } finally {
      setSubmittingBooking(false);
    }
  };

  const handleChallengeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!challengeTarget) return;
    if (!chTeamName.trim()) {
      setChError('Nama tim penantang wajib diisi.');
      return;
    }
    if (!chTeamLogo.trim()) {
      setChError('Logo tim wajib diunggah sebelum mengajukan scrim.');
      return;
    }
    if (!chCaptainContact.trim()) {
      setChError('Kontak kapten tim (WhatsApp/Discord) wajib diisi.');
      return;
    }
    setChError('');
    setSubmittingChallenge(true);
    try {
      await api.challengeScrim(challengeTarget.id, {
        challengerTeamName: chTeamName.trim(),
        challengerTeamLogo: chTeamLogo,
        challengerCaptainContact: chCaptainContact.trim(),
        note: chNote.trim() || undefined,
      });
      await onRefresh();
      onNotify(
        `Pengajuan scrim dari ${chTeamName.toUpperCase()} terkirim! Menunggu pilihan Team Leader ${challengeTarget.hostTeamName}.`
      );
      setChallengeTarget(null);
      if (!teamProfile) {
        setChTeamName('');
        setChTeamLogo('');
        setChCaptainContact('');
      }
      setChNote('');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal mengirim pengajuan scrim.';
      setChError(msg);
      onNotify(msg);
    } finally {
      setSubmittingChallenge(false);
    }
  };

  const isCasterRole = currentUser?.role === 'CASTER';
  const isTeamRole = currentUser?.role === 'TEAM';
  const isAdminRole = currentUser?.role === 'SUPER_ADMIN';

  const isHostTeam = (scrim: ScrimSession): boolean => {
    if (!isTeamRole || !currentUser) return false;
    if (scrim.hostUserId && scrim.hostUserId === currentUser.id) return true;
    if (
      scrim.hostUserEmail &&
      scrim.hostUserEmail.toLowerCase() === currentUser.email.toLowerCase()
    ) {
      return true;
    }
    const myTeamName = (teamProfile?.teamName || currentUser.displayName || '').trim().toLowerCase();
    return Boolean(myTeamName) && scrim.hostTeamName.trim().toLowerCase() === myTeamName;
  };

  const isChallengerTeam = (scrim: ScrimSession): boolean => {
    if (!isTeamRole || !currentUser) return false;
    if (scrim.challengerUserId && scrim.challengerUserId === currentUser.id) return true;
    if (
      scrim.challengerUserEmail &&
      scrim.challengerUserEmail.toLowerCase() === currentUser.email.toLowerCase()
    ) {
      return true;
    }
    const myTeamName = (teamProfile?.teamName || currentUser.displayName || '').trim().toLowerCase();
    return Boolean(myTeamName) && scrim.challengerTeamName.trim().toLowerCase() === myTeamName;
  };

  const handleSelectChallenger = async (
    scrim: ScrimSession,
    applicationId: string,
    applicantTeamName: string,
    action: 'SELECT' | 'REJECT'
  ) => {
    setBusyId(scrim.id);
    try {
      await api.selectScrimChallenger(scrim.id, applicationId, action);
      await onRefresh();
      onNotify(
        action === 'SELECT'
          ? `${applicantTeamName} dipilih sebagai lawan! ${
              scrim.casterId && scrim.casterId !== 'none'
                ? 'Menunggu approval Caster.'
                : 'Tagihan Split-Bill dibuka.'
            }`
          : `Pengajuan dari ${applicantTeamName} ditolak.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memproses pilihan lawan.');
    } finally {
      setBusyId(null);
    }
  };

  const canCasterManageScrim = (scrim: ScrimSession): boolean => {
    if (!isCasterRole) return false;
    if (!scrim.casterId || scrim.casterId === 'none') return true;
    return currentUser?.casterId === scrim.casterId;
  };

  const handleApprove = async (scrim: ScrimSession) => {
    setBusyId(scrim.id);
    try {
      await api.approveScrim(scrim.id);
      await onRefresh();
      onNotify(`Scrim disetujui oleh Caster! Tagihan Split-Bill dibuka (batas 15 menit).`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menyetujui scrim.');
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async (scrim: ScrimSession) => {
    setBusyId(scrim.id);
    try {
      await api.rejectScrim(scrim.id);
      await onRefresh();
      onNotify('Scrim ditolak oleh Caster. Tim dapat mengajukan refund dana.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menolak scrim.');
    } finally {
      setBusyId(null);
    }
  };

  const openRescheduleModal = (scrim: ScrimSession) => {
    setRescheduleTarget(scrim);
    setRescheduleDate(scrim.date);
    setRescheduleTimeSlot(
      TIME_SLOTS.includes(scrim.timeSlot) ? scrim.timeSlot : TIME_SLOTS[0]
    );
    setRescheduleReason('');
  };

  const handleRescheduleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rescheduleTarget) return;
    setSubmittingReschedule(true);
    try {
      await api.proposeScrimReschedule(rescheduleTarget.id, {
        proposedDate: rescheduleDate,
        proposedTimeSlot: rescheduleTimeSlot,
        reason: rescheduleReason.trim() || undefined,
      });
      await onRefresh();
      onNotify(
        `Usulan reschedule (${rescheduleDate} · ${rescheduleTimeSlot}) berhasil dikirim ke Tim.`
      );
      setRescheduleTarget(null);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal mengajukan reschedule.');
    } finally {
      setSubmittingReschedule(false);
    }
  };

  const handleRescheduleResponse = async (
    scrim: ScrimSession,
    decision: 'ACCEPTED' | 'DECLINED'
  ) => {
    setBusyId(scrim.id);
    try {
      await api.respondScrimReschedule(scrim.id, decision);
      await onRefresh();
      onNotify(
        decision === 'ACCEPTED'
          ? 'Jadwal reschedule disetujui! Jadwal scrim telah diperbarui.'
          : 'Usulan reschedule dari Caster ditolak.'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal merespons reschedule.');
    } finally {
      setBusyId(null);
    }
  };

  const openRefundModal = (scrim: ScrimSession) => {
    setRefundTarget(scrim);
    setRefundBank('BCA');
    setRefundAccountNumber('');
    setRefundAccountName(teamProfile?.teamName || currentUser?.displayName || '');
    setRefundReason('Scrim ditolak oleh Caster');
  };

  const handleRefundSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!refundTarget) return;
    setSubmittingRefund(true);
    try {
      await api.requestScrimRefund(refundTarget.id, {
        bankOrWallet: refundBank,
        accountNumber: refundAccountNumber.trim(),
        accountName: refundAccountName.trim(),
        reason: refundReason.trim() || undefined,
      });
      await onRefresh();
      onNotify(
        `Pengajuan refund ${formatRupiah(refundTarget.splitCostPerTeam)} berhasil dikirim untuk diproses.`
      );
      setRefundTarget(null);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal mengajukan refund dana.');
    } finally {
      setSubmittingRefund(false);
    }
  };

  const handlePay = async (scrim: ScrimSession, side: 'host' | 'challenger') => {
    const linkedPayment = payments.find(
      (p) => p.scrimId === scrim.id && p.category === 'SCRIM_SPLIT_BILL' && p.scrimSide === side
    );

    if (currentUser?.role === 'TEAM' && linkedPayment) {
      setPayCheckoutTab('GATEWAY');
      setPayGatewayChannel(linkedPayment.gatewayChannel || 'QRIS_DINAMIS');
      setPayCopiedVa(false);
      setPayMethod(linkedPayment.paymentMethod || 'QRIS');
      setPayReference(linkedPayment.referenceCode || '');
      setPayProofNote(linkedPayment.proofNote || '');
      setPayProofImage(linkedPayment.proofImageUrl || '');
      setPayError('');
      setCheckoutTarget({ scrim, side, payment: linkedPayment });
      return;
    }

    setBusyId(scrim.id);
    try {
      const updated = await api.payScrim(scrim.id, side);
      await onRefresh();
      onNotify(
        updated.status === 'CONFIRMED'
          ? `Pembayaran kedua tim lunas! Jadwal & caster ${updated.casterName} terkunci.`
          : `Pembayaran ${side === 'host' ? updated.hostTeamName : updated.challengerTeamName} terverifikasi (Partially Paid).`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memproses pembayaran.');
    } finally {
      setBusyId(null);
    }
  };

  const handleScrimGenerateGateway = async () => {
    if (!checkoutTarget) return;
    setPayError('');
    setPayCreatingGateway(true);
    try {
      const res = await api.createGatewayCheckout(checkoutTarget.payment.id, payGatewayChannel);
      setCheckoutTarget((prev) => (prev ? { ...prev, payment: res.payment } : null));
      await onRefresh();
      onNotify(
        `Kode ${payGatewayChannel === 'QRIS_DINAMIS' ? 'QRIS Dinamis' : payGatewayChannel.replace('_', ' ')} siap dibayar.`
      );
    } catch (err) {
      setPayError(err instanceof Error ? err.message : 'Gagal menerbitkan kode Payment Gateway.');
    } finally {
      setPayCreatingGateway(false);
    }
  };

  const handleScrimSimulateSandbox = async () => {
    if (!checkoutTarget) return;
    setPayError('');
    setPaySimulatingSandbox(true);
    try {
      const res = await api.simulateSandboxPayment(checkoutTarget.payment.id);
      await onRefresh();
      onNotify(
        res.payment.status === 'VERIFIED'
          ? `Settlement otomatis ${checkoutTarget.payment.invoiceNumber} lunas! Status scrim diperbarui.`
          : `Pembayaran sandbox ${checkoutTarget.payment.invoiceNumber} tercatat! Menunggu validasi Super Admin.`
      );
      setCheckoutTarget(null);
    } catch (err) {
      setPayError(err instanceof Error ? err.message : 'Gagal menyimulasikan settlement gateway.');
    } finally {
      setPaySimulatingSandbox(false);
    }
  };

  const handleScrimCopyVa = async (vaNum: string) => {
    try {
      await navigator.clipboard.writeText(vaNum);
      setPayCopiedVa(true);
      window.setTimeout(() => setPayCopiedVa(false), 2000);
    } catch {
      onNotify(`Nomor Virtual Account: ${vaNum}`);
    }
  };

  const handleCheckoutSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!checkoutTarget) return;
    const ref = payReference.trim();
    if (ref.length < 4) {
      setPayError('Masukkan kode referensi / nomor transaksi minimal 4 karakter.');
      return;
    }
    setPayError('');
    setSubmittingPay(true);
    try {
      await api.submitPayment(checkoutTarget.payment.id, {
        paymentMethod: payMethod,
        referenceCode: ref,
        proofNote: payProofNote.trim() || undefined,
        proofImageUrl: payProofImage || undefined,
      });
      await onRefresh();
      onNotify(
        `Konfirmasi bayar ${checkoutTarget.payment.invoiceNumber} terkirim! Menunggu validasi Super Admin.`
      );
      setCheckoutTarget(null);
    } catch (err) {
      setPayError(err instanceof Error ? err.message : 'Gagal mengirim bukti pembayaran.');
    } finally {
      setSubmittingPay(false);
    }
  };

  const handleRelease = async (scrim: ScrimSession) => {
    setBusyId(scrim.id);
    try {
      await api.releaseScrim(scrim.id);
      await onRefresh();
      onNotify('Slot scrim berhasil dikembalikan ke Public Scrim Lobby.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal me-release slot scrim.');
    } finally {
      setBusyId(null);
    }
  };

  const getRemainingTimer = (deadline?: string): { text: string; expired: boolean } | null => {
    if (!deadline) return null;
    const diffMs = new Date(deadline).getTime() - nowTs;
    if (diffMs <= 0) return { text: '00:00', expired: true };
    const totalSec = Math.floor(diffMs / 1000);
    const mm = String(Math.floor(totalSec / 60)).padStart(2, '0');
    const ss = String(totalSec % 60).padStart(2, '0');
    return { text: `${mm}:${ss}`, expired: false };
  };

  return (
    <section
      id={embedded ? undefined : 'scrim'}
      className={embedded ? '' : 'scroll-mt-20 border-t border-white/[0.08] bg-[#0A0C10]'}
    >
      <div className={embedded ? 'space-y-0' : 'max-w-[1440px] mx-auto px-4 sm:px-8 py-16'}>
        {/* Section Header */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-5 pb-6 border-b border-white/[0.08]">
          <div>
            <p className="font-telemetry text-xs font-semibold uppercase tracking-[0.1em] text-[#00F0FF]">
              SCRIM BER-SHOUTCASTER · POINT BLANK · FREE FIRE · EFOOTBALL
            </p>
            <h2 className="mt-1 font-display text-3xl sm:text-4xl font-bold uppercase tracking-[0.01em] text-[#F8FAFC]">
              Arena Scrim &amp; Patungan Biaya
            </h2>
            <p className="mt-2 text-sm text-[#94A3B8] max-w-2xl">
              Jadwalkan latihan tanding melawan tim lain bersama Shoutcaster resmi ORDAL. Total biaya lobby dan caster dibagi rata (50:50) antara kedua tim.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setCasterScheduleOpen(true)}
              className="inline-flex items-center justify-center gap-2 px-4 min-h-[44px] border border-white/20 text-[#F8FAFC] font-display text-sm font-semibold uppercase tracking-[0.05em] rounded-[4px] hover:border-[#CCFF00] hover:text-[#CCFF00] transition-colors cursor-pointer whitespace-nowrap"
            >
              <Calendar className="w-4 h-4 text-[#CCFF00]" />
              Cek Jadwal Caster
            </button>
            <button
              type="button"
              onClick={() => setShowBookingForm((v) => !v)}
              className="inline-flex items-center justify-center gap-2 px-5 min-h-[44px] bg-[#00F0FF] text-[#0A0C10] font-display text-sm font-bold uppercase tracking-[0.05em] rounded-[4px] hover:shadow-[0_0_20px_rgba(0,240,255,0.45)] transition-all cursor-pointer whitespace-nowrap"
            >
              <Swords className="w-4 h-4" />
              {showBookingForm ? 'Tutup Form Scrim' : 'Buat Jadwal Scrim'}
            </button>
          </div>
        </div>

        {currentUser?.role === 'TEAM' && teamProfile?.primaryGame && (
          <div className="mt-4 px-4 py-2.5 bg-[#00F0FF]/8 border border-[#00F0FF]/25 rounded-[4px] flex flex-wrap items-center justify-between gap-2 font-telemetry text-xs text-[#E2E2E8]">
            <span>
              Divisi Tim Aktif: <strong className="text-[#00F0FF]">{teamProfile.primaryGame}</strong>{' '}
              · Pembuatan jadwal dan pengajuan tantangan scrim terkunci khusus cabang{' '}
              <strong>{teamProfile.primaryGame}</strong>.
            </span>
            {gameFilter !== teamProfile.primaryGame && (
              <button
                type="button"
                onClick={() => setGameFilter(teamProfile.primaryGame)}
                className="text-[#CCFF00] font-bold uppercase hover:underline cursor-pointer"
              >
                Fokus ke {teamProfile.primaryGame} →
              </button>
            )}
          </div>
        )}

        {/* MODULE 1: SCRIM BOOKING FORM (.scrim-booking-card) */}
        {showBookingForm && (
          <form
            onSubmit={handleBookingSubmit}
            className="scrim-booking-card mt-8 bg-[#12161F] border border-white/[0.1] rounded-xl overflow-hidden shadow-[0_24px_64px_rgba(0,0,0,0.45)]"
          >
            {/* Form Top Bar */}
            <div className="px-6 sm:px-8 py-5 bg-[#0E1219] border-b border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 font-telemetry text-xs font-medium text-[#00F0FF]">
                  <Calendar className="w-3.5 h-3.5" />
                  <span>Penjadwalan Scrim</span>
                  <span aria-hidden="true" className="text-white/25">·</span>
                  <span className="text-[#94A3B8]">Minimal H-{MIN_SCRIM_BOOKING_LEAD_DAYS} sebelum match</span>
                </div>
                <h3 className="mt-1 font-display text-2xl sm:text-[28px] font-bold uppercase tracking-[0.01em] text-[#F8FAFC] leading-tight">
                  Buat Jadwal Scrim Baru
                </h3>
                <p className="text-xs sm:text-sm text-[#94A3B8] mt-1 max-w-2xl">
                  {isAdminRole
                    ? 'Pilih mode lawan, atur jadwal tanding, dan pilih shoutcaster resmi. Patungan biaya 50:50 dihitung otomatis.'
                    : 'Pilih mode lawan, atur jadwal tanding, dan pilih shoutcaster resmi. Rincian Lobby Fee dan tarif caster baru ditampilkan secara detail saat step pembayaran.'}
                </p>
              </div>
              <div className="sm:text-right shrink-0">
                <div className="font-telemetry text-[11px] uppercase tracking-[0.06em] text-[#94A3B8]">
                  {isAdminRole ? 'Estimasi Patungan' : 'Rincian Biaya'}
                </div>
                {isAdminRole ? (
                  <div className="mt-0.5 font-display text-2xl font-bold text-[#CCFF00] tabular-nums">
                    {formatRupiah(previewSplit)}
                    <span className="ml-1.5 font-telemetry text-xs font-medium text-[#94A3B8]">
                      / tim
                    </span>
                  </div>
                ) : (
                  <div className="mt-0.5 font-display text-lg font-bold uppercase text-[#00F0FF]">
                    Tampil di Step Payment
                  </div>
                )}
              </div>
            </div>

            <div className="p-6 sm:p-8 space-y-8">
              {/* Step 1: Mode Pertandingan (Segmented Matchmaking Selector) */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-3">
                  <span className="font-telemetry text-xs font-semibold uppercase tracking-[0.08em] text-[#94A3B8]">
                    01. Mode Pertandingan
                  </span>
                  <span className="font-telemetry text-xs text-[#64748B]">
                    Sistem Split-Bill 50:50
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setMode('OPEN_LOBBY')}
                    className={`group p-4 sm:p-5 text-left rounded-lg border transition-all duration-150 cursor-pointer min-h-[44px] flex items-start justify-between gap-4 ${
                      mode === 'OPEN_LOBBY'
                        ? 'bg-[#00F0FF]/[0.08] border-[#00F0FF] text-[#F8FAFC]'
                        : 'bg-[#0B0E14] border-white/[0.08] text-[#94A3B8] hover:border-white/20 hover:text-[#E2E8F0]'
                    }`}
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 font-display text-base font-bold uppercase tracking-[0.02em] text-[#F8FAFC]">
                        <Users
                          className={`w-4 h-4 ${
                            mode === 'OPEN_LOBBY' ? 'text-[#00F0FF]' : 'text-[#64748B]'
                          }`}
                        />
                        Cari Lawan · Open Lobby
                      </div>
                      <p className="text-xs text-[#94A3B8] leading-relaxed">
                        Publikasikan jadwal ke Public Lobby agar tim lain dapat mengajukan tantangan, lalu pilih lawan Anda.
                      </p>
                    </div>
                    <span
                      className={`mt-0.5 w-5 h-5 rounded-full border flex items-center justify-center shrink-0 transition-colors ${
                        mode === 'OPEN_LOBBY'
                          ? 'bg-[#00F0FF] border-[#00F0FF] text-[#0A0C10]'
                          : 'border-white/20 text-transparent'
                      }`}
                    >
                      <Check className="w-3 h-3 stroke-[3]" />
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setMode('DIRECT_CHALLENGE')}
                    className={`group p-4 sm:p-5 text-left rounded-lg border transition-all duration-150 cursor-pointer min-h-[44px] flex items-start justify-between gap-4 ${
                      mode === 'DIRECT_CHALLENGE'
                        ? 'bg-[#00F0FF]/[0.08] border-[#00F0FF] text-[#F8FAFC]'
                        : 'bg-[#0B0E14] border-white/[0.08] text-[#94A3B8] hover:border-white/20 hover:text-[#E2E8F0]'
                    }`}
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 font-display text-base font-bold uppercase tracking-[0.02em] text-[#F8FAFC]">
                        <Swords
                          className={`w-4 h-4 ${
                            mode === 'DIRECT_CHALLENGE' ? 'text-[#00F0FF]' : 'text-[#64748B]'
                          }`}
                        />
                        Sudah Punya Lawan · Direct Challenge
                      </div>
                      <p className="text-xs text-[#94A3B8] leading-relaxed">
                        Undang tim lawan yang sudah sepakat bertanding untuk langsung mengunci jadwal dan split-bill.
                      </p>
                    </div>
                    <span
                      className={`mt-0.5 w-5 h-5 rounded-full border flex items-center justify-center shrink-0 transition-colors ${
                        mode === 'DIRECT_CHALLENGE'
                          ? 'bg-[#00F0FF] border-[#00F0FF] text-[#0A0C10]'
                          : 'border-white/20 text-transparent'
                      }`}
                    >
                      <Check className="w-3 h-3 stroke-[3]" />
                    </span>
                  </button>
                </div>
              </div>

              {/* Main 12-Column Workspace: Form Inputs (7 cols) + Live Summary (5 cols) */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
                {/* Left Column: Inputs */}
                <div className="lg:col-span-7 space-y-7">
                  {/* Section 02: Host Team Info */}
                  <section className="space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-telemetry text-xs font-semibold uppercase tracking-[0.08em] text-[#94A3B8]">
                        02. Identitas Tim Host (Tim A)
                      </span>
                      {hasSyncedTeamProfile && (
                        <button
                          type="button"
                          onClick={() => setEditingHostInfo((prev) => !prev)}
                          className="font-telemetry text-xs font-semibold text-[#00F0FF] hover:underline cursor-pointer"
                        >
                          {editingHostInfo ? 'Gunakan Data Profil' : 'Ubah Data Tim'}
                        </button>
                      )}
                    </div>

                    {hasSyncedTeamProfile && !editingHostInfo ? (
                      <div className="p-4 bg-[#0B0E14] border border-white/[0.1] rounded-lg flex items-center justify-between gap-4">
                        <div className="flex items-center gap-3.5 min-w-0">
                          {hostTeamLogo ? (
                            <img
                              src={hostTeamLogo}
                              alt={hostTeamName}
                              referrerPolicy="no-referrer"
                              className="w-12 h-12 rounded-lg object-cover border border-white/15 bg-[#12161F] shrink-0"
                            />
                          ) : (
                            <TeamAvatar name={hostTeamName} />
                          )}
                          <div className="min-w-0">
                            <div className="font-display text-lg font-bold uppercase text-[#F8FAFC] truncate">
                              {hostTeamName}
                            </div>
                            <div className="font-telemetry text-xs text-[#94A3B8] truncate">
                              Kontak Kapten: <span className="text-[#E2E8F0]">{hostCaptainContact}</span>
                              <span aria-hidden="true" className="mx-1.5 text-white/25">·</span>
                              <span className="text-[#CCFF00]">Tersinkron Profil</span>
                            </div>
                          </div>
                        </div>
                        <CheckCircle2 className="w-5 h-5 text-[#00F0FF] shrink-0" />
                      </div>
                    ) : (
                      <div className="flex flex-col sm:flex-row items-stretch sm:items-start gap-4">
                        {/* Logo Upload Dropzone */}
                        <div className="shrink-0">
                          <label className="block font-telemetry text-xs text-[#94A3B8] mb-1.5">
                            Logo Tim <span className="text-[#FF2E5B]">*</span>
                          </label>
                          <label className="w-full sm:w-28 h-24 px-2 bg-[#0B0E14] border border-dashed border-white/20 hover:border-[#00F0FF] rounded-lg flex flex-col items-center justify-center gap-1.5 text-center transition-colors cursor-pointer group">
                            {hostTeamLogo ? (
                              <>
                                <img
                                  src={hostTeamLogo}
                                  alt="Preview logo"
                                  referrerPolicy="no-referrer"
                                  className="w-11 h-11 rounded-lg object-cover border border-white/15"
                                />
                                <span className="font-telemetry text-[11px] text-[#00F0FF] group-hover:underline">
                                  Ganti Logo
                                </span>
                              </>
                            ) : (
                              <>
                                <Upload className="w-4 h-4 text-[#00F0FF]" />
                                <span className="font-telemetry text-[11px] text-[#94A3B8] group-hover:text-[#F8FAFC]">
                                  Upload Logo
                                </span>
                              </>
                            )}
                            <input
                              type="file"
                              accept="image/*"
                              onChange={(e) => {
                                setBookingError('');
                                readImageFile(e.target.files?.[0], setHostTeamLogo);
                              }}
                              className="hidden"
                            />
                          </label>
                        </div>

                        {/* Team Name & Captain Contact */}
                        <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                          <div>
                            <label className="block font-telemetry text-xs text-[#94A3B8] mb-1.5">
                              Nama Tim <span className="text-[#FF2E5B]">*</span>
                            </label>
                            <input
                              type="text"
                              required
                              value={hostTeamName}
                              onChange={(e) => {
                                setHostTeamName(e.target.value);
                                setBookingError('');
                              }}
                              placeholder="Contoh: ORDAL VANGUARD"
                              className="w-full min-h-[44px] px-3.5 py-2.5 bg-[#0B0E14] border border-white/12 rounded-lg font-telemetry text-sm text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#00F0FF] focus:ring-2 focus:ring-[#00F0FF]/20 transition-all"
                            />
                          </div>
                          <div>
                            <label className="block font-telemetry text-xs text-[#94A3B8] mb-1.5">
                              Kontak Kapten Tim <span className="text-[#FF2E5B]">*</span>
                            </label>
                            <input
                              type="text"
                              required
                              value={hostCaptainContact}
                              onChange={(e) => {
                                setHostCaptainContact(e.target.value);
                                setBookingError('');
                              }}
                              placeholder="WA 0812xxxx / Discord"
                              className="w-full min-h-[44px] px-3.5 py-2.5 bg-[#0B0E14] border border-white/12 rounded-lg font-telemetry text-sm text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#00F0FF] focus:ring-2 focus:ring-[#00F0FF]/20 transition-all"
                            />
                          </div>
                        </div>
                      </div>
                    )}
                  </section>

                  {/* Section 03: Game, Date & Time Slot */}
                  <section className="pt-6 border-t border-white/[0.08] space-y-4">
                    <span className="block font-telemetry text-xs font-semibold uppercase tracking-[0.08em] text-[#94A3B8]">
                      03. Cabang Game &amp; Waktu Tanding
                    </span>

                    {/* Interactive Game Segmented Tabs */}
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <label className="font-telemetry text-xs text-[#94A3B8]">
                          Cabang Game
                        </label>
                        {currentUser?.role === 'TEAM' && teamProfile?.primaryGame && (
                          <span className="inline-flex items-center gap-1 font-telemetry text-[11px] text-[#00F0FF]">
                            <Lock className="w-3 h-3" />
                            Terkunci di {teamProfile.primaryGame}
                          </span>
                        )}
                      </div>
                      <div className="grid grid-cols-3 gap-2 p-1 bg-[#0B0E14] border border-white/[0.08] rounded-lg">
                        {SCRIM_GAMES.map((g) => {
                          const lockedOut = Boolean(
                            currentUser?.role === 'TEAM' &&
                              teamProfile?.primaryGame &&
                              teamProfile.primaryGame !== g
                          );
                          const isActive = game === g;
                          return (
                            <button
                              key={g}
                              type="button"
                              disabled={lockedOut}
                              onClick={() => {
                                setGame(g);
                                setBookingError('');
                              }}
                              className={`min-h-[40px] px-2.5 py-2 rounded-md font-telemetry text-xs font-semibold uppercase tracking-[0.04em] transition-all whitespace-nowrap truncate ${
                                isActive
                                  ? 'bg-[#00F0FF] text-[#0A0C10] shadow-sm'
                                  : lockedOut
                                    ? 'text-[#475569] opacity-50 cursor-not-allowed'
                                    : 'text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-white/[0.04] cursor-pointer'
                              }`}
                            >
                              {g}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Date Picker + Interactive Time Slot Buttons */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block font-telemetry text-xs text-[#94A3B8] mb-1.5">
                          Tanggal Scrim (Min. H-{MIN_SCRIM_BOOKING_LEAD_DAYS}) <span className="text-[#FF2E5B]">*</span>
                        </label>
                        <ModernDatePicker
                          value={date}
                          minDate={minBookingDate}
                          invalid={!dateValidation.valid}
                          ariaLabel="Tanggal Scrim"
                          quickPresetLabel={`Terawal (H-${MIN_SCRIM_BOOKING_LEAD_DAYS})`}
                          onChange={(nextIso) => {
                            setDate(nextIso);
                            setBookingError('');
                          }}
                          getDateMeta={(iso) => {
                            if (!selectedCaster) return undefined;
                            const avail = getCasterAvailability(selectedCaster, iso);
                            if (avail.isDayOff) {
                              return {
                                tone: 'blocked',
                                note: `${selectedCaster.name} Full Day Off`,
                              };
                            }
                            if (avail.isFullBook) {
                              return {
                                tone: 'blocked',
                                note: `${selectedCaster.name} Full Book (${avail.bookedCount}/${avail.limit})`,
                              };
                            }
                            if (avail.bookedCount > 0 || avail.hasPartialDayOff) {
                              return {
                                tone: 'partial',
                                note: avail.hasPartialDayOff
                                  ? `Sebagian slot off (${avail.bookedCount}/${avail.limit} terisi)`
                                  : `${avail.bookedCount}/${avail.limit} slot terisi`,
                              };
                            }
                            return undefined;
                          }}
                        />
                        <p
                          className={`mt-1.5 font-telemetry text-[11px] ${
                            !dateValidation.valid ? 'text-[#FF2E5B] font-medium' : 'text-[#64748B]'
                          }`}
                        >
                          {!dateValidation.valid
                            ? dateValidation.message
                            : `Booking tersedia mulai ${minBookingDate}`}
                        </p>
                      </div>

                      <div>
                        <label className="block font-telemetry text-xs text-[#94A3B8] mb-1.5">
                          Pilih Slot Jam <span className="text-[#FF2E5B]">*</span>
                        </label>
                        <div className="grid grid-cols-2 gap-2">
                          {TIME_SLOTS.map((slot) => {
                            const isOccupied = Boolean(
                              selectedCasterAvailability?.bookedSlots.includes(slot)
                            );
                            const isActive = timeSlot === slot;
                            return (
                              <button
                                key={slot}
                                type="button"
                                disabled={isOccupied}
                                onClick={() => {
                                  setTimeSlot(slot);
                                  setBookingError('');
                                }}
                                className={`min-h-[44px] px-3 py-2 rounded-lg border font-telemetry text-xs font-semibold flex items-center justify-center gap-1.5 transition-all whitespace-nowrap ${
                                  isOccupied
                                    ? 'bg-[#0B0E14] border-white/[0.06] text-[#475569] opacity-60 cursor-not-allowed line-through'
                                    : isActive
                                      ? 'bg-[#00F0FF]/12 border-[#00F0FF] text-[#F8FAFC] cursor-pointer'
                                      : 'bg-[#0B0E14] border-white/12 text-[#94A3B8] hover:border-white/25 hover:text-[#F8FAFC] cursor-pointer'
                                }`}
                              >
                                <Clock
                                  className={`w-3.5 h-3.5 ${
                                    isActive && !isOccupied ? 'text-[#00F0FF]' : 'text-current'
                                  }`}
                                />
                                <span>{slot}</span>
                              </button>
                            );
                          })}
                        </div>
                        <p className="mt-1.5 font-telemetry text-[11px] text-[#64748B]">
                          Waktu Indonesia Barat (WIB)
                        </p>
                      </div>
                    </div>
                  </section>

                  {/* Section 04: Visual Shoutcaster Selector */}
                  <section className="pt-6 border-t border-white/[0.08] space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-telemetry text-xs font-semibold uppercase tracking-[0.08em] text-[#94A3B8]">
                        04. Pilih Shoutcaster Resmi
                      </span>
                      <span className="font-telemetry text-[11px] text-[#64748B]">
                        Maks 2 Match/Hari · Anti Bentrok
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {activeCasters.map((c) => {
                        const avail = getCasterAvailability(c, date, timeSlot);
                        const unsupportedGame = !c.specialtyGames.includes(game);
                        const disabled =
                          unsupportedGame ||
                          avail.isDayOff ||
                          avail.isSlotDayOff ||
                          avail.isFullBook ||
                          avail.isSlotConflict;
                        const isSelected = selectedCasterId === c.id;
                        const statusLabel = unsupportedGame
                          ? `Spesialisasi ${c.specialtyGames.join(', ')}`
                          : avail.isDayOff
                            ? 'Full Day Off'
                            : avail.isSlotDayOff
                              ? `Off Jam ${timeSlot}`
                              : avail.isFullBook
                                ? `Full Book (${avail.bookedCount}/${avail.limit})`
                                : avail.isSlotConflict
                                  ? `Bentrok ${timeSlot}`
                                  : `Tersedia (${avail.bookedCount}/${avail.limit} match)`;

                        return (
                          <button
                            key={c.id}
                            type="button"
                            disabled={disabled}
                            onClick={() => {
                              setSelectedCasterId(c.id);
                              setBookingError('');
                            }}
                            className={`p-3.5 rounded-lg border text-left transition-all flex items-start justify-between gap-3 ${
                              isSelected
                                ? 'bg-[#00F0FF]/10 border-[#00F0FF] text-[#F8FAFC] cursor-pointer'
                                : disabled
                                  ? 'bg-[#0B0E14]/70 border-white/[0.05] text-[#64748B] opacity-55 cursor-not-allowed'
                                  : 'bg-[#0B0E14] border-white/[0.09] text-[#E2E8F0] hover:border-white/25 cursor-pointer'
                            }`}
                          >
                            <div className="min-w-0 space-y-1">
                              <div className="flex items-center gap-1.5 font-display text-sm font-bold uppercase tracking-[0.02em] text-[#F8FAFC] truncate">
                                <Mic
                                  className={`w-3.5 h-3.5 shrink-0 ${
                                    isSelected ? 'text-[#00F0FF]' : 'text-[#94A3B8]'
                                  }`}
                                />
                                <span className="truncate">{c.name}</span>
                              </div>
                              <div className="font-telemetry text-[11px] text-[#94A3B8] truncate">
                                {c.isTopCaster && <span className="text-[#CCFF00]">Top Caster</span>}
                                {c.isTopCaster && c.isVerified && <span className="mx-1.5 text-white/25">·</span>}
                                {c.isVerified && <span className="text-[#00F0FF]">Verified</span>}
                                {(c.isTopCaster || c.isVerified) && (
                                  <span className="mx-1.5 text-white/25">·</span>
                                )}
                                <span className={disabled ? 'text-[#FF2E5B]' : 'text-[#94A3B8]'}>
                                  {statusLabel}
                                </span>
                              </div>
                              {isAdminRole && (
                                <div className="font-telemetry text-[11px] font-semibold text-[#CCFF00] tabular-nums">
                                  +{formatRupiah(c.rateCard)}
                                </div>
                              )}
                            </div>
                            <span
                              className={`mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                                isSelected
                                  ? 'bg-[#00F0FF] border-[#00F0FF] text-[#0A0C10]'
                                  : 'border-white/20 text-transparent'
                              }`}
                            >
                              <Check className="w-2.5 h-2.5 stroke-[3]" />
                            </span>
                          </button>
                        );
                      })}

                      {activeCasters.length === 0 && (
                        <div className="sm:col-span-2 p-4 rounded-lg border border-[#FF2E5B]/35 bg-[#FF2E5B]/10 font-telemetry text-xs text-[#FFDADB]">
                          Belum ada Shoutcaster aktif yang tersedia untuk dipilih saat ini. Hubungi Admin ORDAL.
                        </div>
                      )}
                    </div>
                  </section>

                  {/* Section 05: Direct Challenge Opponent (Tim B) */}
                  {mode === 'DIRECT_CHALLENGE' && (
                    <section className="pt-6 border-t border-white/[0.08] space-y-4">
                      <span className="block font-telemetry text-xs font-semibold uppercase tracking-[0.08em] text-[#FF2E5B]">
                        05. Detail Tim Lawan (Tim B · Direct Challenge)
                      </span>
                      <div className="flex flex-col sm:flex-row items-stretch sm:items-start gap-4">
                        <div className="shrink-0">
                          <label className="block font-telemetry text-xs text-[#94A3B8] mb-1.5">
                            Logo Tim B
                          </label>
                          <label className="w-full sm:w-28 h-24 px-2 bg-[#0B0E14] border border-dashed border-white/20 hover:border-[#00F0FF] rounded-lg flex flex-col items-center justify-center gap-1.5 text-center transition-colors cursor-pointer group">
                            {directTeamLogo ? (
                              <>
                                <img
                                  src={directTeamLogo}
                                  alt="Preview logo Tim B"
                                  referrerPolicy="no-referrer"
                                  className="w-11 h-11 rounded-lg object-cover border border-white/15"
                                />
                                <span className="font-telemetry text-[11px] text-[#00F0FF] group-hover:underline">
                                  Ganti Logo
                                </span>
                              </>
                            ) : (
                              <>
                                <Upload className="w-4 h-4 text-[#94A3B8] group-hover:text-[#00F0FF]" />
                                <span className="font-telemetry text-[11px] text-[#94A3B8] group-hover:text-[#F8FAFC]">
                                  Opsional
                                </span>
                              </>
                            )}
                            <input
                              type="file"
                              accept="image/*"
                              onChange={(e) => readImageFile(e.target.files?.[0], setDirectTeamLogo)}
                              className="hidden"
                            />
                          </label>
                        </div>

                        <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                          <div>
                            <label className="block font-telemetry text-xs text-[#94A3B8] mb-1.5">
                              Nama Tim B <span className="text-[#FF2E5B]">*</span>
                            </label>
                            <input
                              type="text"
                              required
                              value={directTeamName}
                              onChange={(e) => {
                                setDirectTeamName(e.target.value);
                                setBookingError('');
                              }}
                              placeholder="Contoh: FALCON STRIKE"
                              className="w-full min-h-[44px] px-3.5 py-2.5 bg-[#0B0E14] border border-white/12 rounded-lg font-telemetry text-sm text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#00F0FF] focus:ring-2 focus:ring-[#00F0FF]/20 transition-all"
                            />
                          </div>
                          <div>
                            <label className="block font-telemetry text-xs text-[#94A3B8] mb-1.5">
                              Kontak Kapten Tim B <span className="text-[#FF2E5B]">*</span>
                            </label>
                            <input
                              type="text"
                              required
                              value={directCaptainContact}
                              onChange={(e) => {
                                setDirectCaptainContact(e.target.value);
                                setBookingError('');
                              }}
                              placeholder="WA 0813xxxx / Discord"
                              className="w-full min-h-[44px] px-3.5 py-2.5 bg-[#0B0E14] border border-white/12 rounded-lg font-telemetry text-sm text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#00F0FF] focus:ring-2 focus:ring-[#00F0FF]/20 transition-all"
                            />
                          </div>
                        </div>
                      </div>
                    </section>
                  )}
                </div>

                {/* Right Column: Live Matchup & Fee Summary Rail */}
                <aside className="lg:col-span-5 lg:sticky lg:top-24 bg-[#0B0E14] border border-white/[0.08] rounded-xl p-5 sm:p-6 space-y-5">
                  <div>
                    <div className="font-telemetry text-xs font-semibold uppercase tracking-[0.08em] text-[#00F0FF]">
                      Ringkasan Sesi Scrim
                    </div>
                    <div className="mt-3 flex items-center justify-between gap-3 pb-4 border-b border-white/[0.08]">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {hostTeamLogo ? (
                          <img
                            src={hostTeamLogo}
                            alt={hostTeamName || 'Tim Host'}
                            referrerPolicy="no-referrer"
                            className="w-10 h-10 rounded-lg object-cover border border-white/15 shrink-0"
                          />
                        ) : (
                          <TeamAvatar name={hostTeamName || 'HOST'} />
                        )}
                        <div className="min-w-0">
                          <div className="font-telemetry text-[10px] uppercase text-[#94A3B8]">
                            Tim Host
                          </div>
                          <div className="font-display text-base font-bold uppercase text-[#F8FAFC] truncate">
                            {hostTeamName.trim() || 'Nama Tim Anda'}
                          </div>
                        </div>
                      </div>

                      <span className="font-display text-sm font-bold text-[#FF2E5B] shrink-0">
                        VS
                      </span>

                      <div className="flex items-center gap-2.5 min-w-0 text-right justify-end">
                        <div className="min-w-0">
                          <div className="font-telemetry text-[10px] uppercase text-[#94A3B8]">
                            {mode === 'OPEN_LOBBY' ? 'Open Lobby' : 'Direct Lawan'}
                          </div>
                          <div className="font-display text-base font-bold uppercase text-[#E2E8F0] truncate">
                            {mode === 'OPEN_LOBBY'
                              ? 'Cari Penantang'
                              : directTeamName.trim() || 'Nama Tim B'}
                          </div>
                        </div>
                        {mode === 'DIRECT_CHALLENGE' && directTeamLogo ? (
                          <img
                            src={directTeamLogo}
                            alt={directTeamName || 'Tim B'}
                            referrerPolicy="no-referrer"
                            className="w-10 h-10 rounded-lg object-cover border border-white/15 shrink-0"
                          />
                        ) : (
                          <TeamAvatar
                            name={mode === 'OPEN_LOBBY' ? '?' : directTeamName || 'B'}
                          />
                        )}
                      </div>
                    </div>

                    <div className="mt-3.5 flex flex-wrap items-center gap-x-2 gap-y-1 font-telemetry text-xs text-[#94A3B8]">
                      <span className="text-[#F8FAFC] font-medium">{game}</span>
                      <span aria-hidden="true" className="text-white/25">·</span>
                      <span className="tabular-nums">{date || minBookingDate}</span>
                      <span aria-hidden="true" className="text-white/25">·</span>
                      <span className="tabular-nums">{timeSlot}</span>
                      <span aria-hidden="true" className="text-white/25">·</span>
                      <span className="text-[#00F0FF] truncate">
                        {selectedCaster ? selectedCaster.name : 'Pilih Shoutcaster'}
                      </span>
                    </div>
                  </div>

                  {/* Clean Hairline Fee Breakdown (Admin only outside payment step) */}
                  <div className="pt-4 border-t border-white/[0.08] font-telemetry text-xs space-y-2.5">
                    {isAdminRole ? (
                      <>
                        <div className="flex items-center justify-between text-[#F8FAFC] font-semibold">
                          <span>Rincian Lobby Fee ({game})</span>
                          <span className="tabular-nums">{formatRupiah(platformFee)}</span>
                        </div>
                        <div className="divide-y divide-white/[0.05] text-[#94A3B8]">
                          <div className="py-1.5 flex justify-between">
                            <span>Platform Fee</span>
                            <span className="text-[#E2E8F0] tabular-nums">
                              {formatRupiah(lobbyBreakdown.platformFee)}
                            </span>
                          </div>
                          <div className="py-1.5 flex justify-between">
                            <span>Reward Event</span>
                            <span className="text-[#E2E8F0] tabular-nums">
                              {formatRupiah(lobbyBreakdown.rewardEvent)}
                            </span>
                          </div>
                          <div className="py-1.5 flex justify-between">
                            <span>Reward Top Leaderboard</span>
                            <span className="text-[#E2E8F0] tabular-nums">
                              {formatRupiah(lobbyBreakdown.rewardTopLeaderboard)}
                            </span>
                          </div>
                          <div className="py-1.5 flex justify-between">
                            <span>
                              Tarif Caster ({selectedCaster ? selectedCaster.name : 'Belum dipilih'})
                            </span>
                            <span className="text-[#E2E8F0] tabular-nums">
                              {formatRupiah(selectedCasterRate)}
                            </span>
                          </div>
                          <div className="py-1.5 flex justify-between text-[#F8FAFC] font-medium">
                            <span>Total Biaya Sesi (Caster + Lobby Fee)</span>
                            <span className="tabular-nums">{formatRupiah(previewTotal)}</span>
                          </div>
                        </div>

                        <div className="pt-3 border-t border-white/[0.08] flex items-baseline justify-between">
                          <span className="text-[#94A3B8] font-semibold uppercase tracking-[0.04em]">
                            Total Split-Bill (÷ 2 Tim)
                          </span>
                          <span className="font-display text-xl font-bold text-[#CCFF00] tabular-nums">
                            {formatRupiah(previewSplit)}
                          </span>
                        </div>
                      </>
                    ) : (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between text-[#F8FAFC] font-semibold">
                          <span>Skema Biaya Sesi ({game})</span>
                          <span className="text-[#00F0FF] uppercase">Split-Bill 50:50</span>
                        </div>
                        <p className="text-[11px] text-[#94A3B8] leading-relaxed">
                          Rincian lengkap Lobby Fee (Platform Fee, Reward Event, Reward Top Leaderboard) serta tarif Shoutcaster ({selectedCaster ? selectedCaster.name : 'sesuai caster terpilih'}) baru ditampilkan secara detail saat masuk tahap pembayaran (step payment).
                        </p>
                      </div>
                    )}
                  </div>

                  {/* Validation Alert */}
                  {(isSelectedCasterUnavailable || !dateValidation.valid || bookingError) && (
                    <div
                      role="alert"
                      className="p-3.5 bg-[#FF2E5B]/12 border border-[#FF2E5B]/50 rounded-lg flex items-start gap-2.5 font-telemetry text-xs text-[#FFDADB]"
                    >
                      <AlertCircle className="w-4 h-4 text-[#FF2E5B] shrink-0 mt-0.5" />
                      <span>
                        {isSelectedCasterUnavailable && selectedCaster
                          ? isCasterGameUnsupported
                            ? `${selectedCaster.name} tidak memiliki spesialisasi di cabang ${game}. Silakan pilih caster lain.`
                            : selectedCasterAvailability?.isDayOff
                              ? `${selectedCaster.name} sedang Full Day Off pada ${date}. Pilih caster atau tanggal lain.`
                              : selectedCasterAvailability?.isSlotDayOff
                                ? `${selectedCaster.name} sedang Off pada ${date} jam ${timeSlot}. Pilih slot atau caster lain.`
                                : selectedCasterAvailability?.isSlotConflict
                                  ? `Bentrok jadwal: ${selectedCaster.name} sudah terjadwal pada ${date} jam ${timeSlot}.`
                                  : `${selectedCaster.name} sudah Full Book (${selectedCasterAvailability?.bookedCount}/${selectedCasterAvailability?.limit}) pada ${date}.`
                          : !dateValidation.valid
                            ? dateValidation.message
                            : bookingError}
                      </span>
                    </div>
                  )}

                  {/* Actions */}
                  <div className="pt-2 flex flex-col sm:flex-row lg:flex-col gap-2.5">
                    <button
                      type="submit"
                      disabled={submittingBooking}
                      className="w-full min-h-[46px] px-5 bg-[#00F0FF] text-[#0A0C10] font-display text-sm font-bold uppercase tracking-[0.05em] rounded-lg hover:shadow-[0_0_24px_rgba(0,240,255,0.4)] disabled:opacity-50 transition-all inline-flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <span>
                        {submittingBooking
                          ? 'Memproses...'
                          : mode === 'OPEN_LOBBY'
                            ? 'Publikasikan ke Open Lobby'
                            : 'Kirim Undangan Direct Challenge'}
                      </span>
                      {!submittingBooking && <ArrowRight className="w-4 h-4" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowBookingForm(false)}
                      className="w-full min-h-[44px] px-5 border border-white/15 text-[#94A3B8] hover:text-[#F8FAFC] hover:border-white/30 font-display text-sm font-semibold uppercase rounded-lg transition-colors cursor-pointer"
                    >
                      Batal
                    </button>
                  </div>
                </aside>
              </div>
            </div>
          </form>
        )}

        {/* Filter Bar for Public Scrim Lobby */}
        <div className="mt-8 flex flex-col lg:flex-row lg:items-center justify-between gap-3 sm:gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="w-full sm:w-auto overflow-x-auto no-scrollbar">
              <div className="inline-flex items-center gap-1 p-1 bg-[#12161F] border border-white/[0.08] rounded-[4px] min-w-max">
                {(['ALL', ...SCRIM_GAMES] as const).map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setGameFilter(g)}
                    className={`min-h-[38px] px-3 py-1.5 font-telemetry text-xs font-semibold uppercase tracking-[0.06em] rounded-[2px] transition-colors cursor-pointer whitespace-nowrap ${
                      gameFilter === g
                        ? 'bg-[#00F0FF] text-[#0A0C10]'
                        : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                    }`}
                  >
                    {g === 'ALL' ? 'Semua Game' : g}
                  </button>
                ))}
              </div>
            </div>

            <div className="w-full sm:w-auto overflow-x-auto no-scrollbar">
              <div className="inline-flex items-center gap-1 p-1 bg-[#12161F] border border-white/[0.08] rounded-[4px] min-w-max">
                {(
                  [
                    { id: 'ALL', label: 'Semua Status' },
                    { id: 'OPEN_LOBBY', label: 'Butuh Lawan' },
                    { id: 'PAYMENT', label: 'Proses Bayar' },
                    { id: 'CONFIRMED', label: 'Terkonfirmasi' },
                  ] as const
                ).map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setStatusQuickFilter(st.id)}
                    className={`min-h-[38px] px-3 py-1.5 font-telemetry text-xs font-semibold uppercase tracking-[0.06em] rounded-[2px] transition-colors cursor-pointer whitespace-nowrap ${
                      statusQuickFilter === st.id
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

          <span className="font-telemetry text-xs uppercase tracking-[0.08em] text-[#94A3B8] shrink-0 tabular-nums">
            {filteredScrims.length} SESI SCRIM DITAMPILKAN
          </span>
        </div>

        {/* MODULE 2: PUBLIC SCRIM LOBBY (.scrim-lobby-grid) */}
        {filteredScrims.length === 0 ? (
          <div className="mt-6 p-10 bg-[#12161F] border border-white/[0.08] rounded-lg text-center">
            <p className="font-display text-xl uppercase text-[#F8FAFC]">
              Tidak Ada Sesi Scrim Sesuai Filter
            </p>
            <p className="mt-1 text-sm text-[#94A3B8]">
              Coba ubah filter status/game atau klik "Buat Jadwal Scrim" untuk membuka lobby baru.
            </p>
          </div>
        ) : (
          <div className="scrim-lobby-grid mt-6 grid grid-cols-1 lg:grid-cols-2 gap-6">
            {filteredScrims.map((scrim) => {
              const timer = getRemainingTimer(scrim.paymentDeadlineAt);
              const scrimLobbyBreakdown = computeLobbyFeeBreakdown(
                scrim.platformFee,
                scrimSettings
              );
              return (
                <article
                  key={scrim.id}
                  className="bg-[#12161F] border border-white/[0.08] hover:border-[#00F0FF]/40 rounded-lg p-6 flex flex-col justify-between transition-colors"
                >
                  <div>
                    {/* Top Status & Game Row */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-white/[0.06] font-telemetry text-[11px] font-bold uppercase tracking-[0.08em]">
                      <div className="flex items-center gap-2">
                        <span className="text-[#00F0FF]">{scrim.game}</span>
                        <span className="text-white/25">·</span>
                        <span className="text-[#94A3B8]">
                          {scrim.mode === 'DIRECT_CHALLENGE' ? 'TANTANG LANGSUNG' : 'OPEN LOBBY'}
                        </span>
                      </div>

                      {/* Clear Indonesian Status Signal */}
                      {scrim.status === 'OPEN_LOBBY' && (
                        <span className="inline-flex items-center gap-1.5 text-[#CCFF00]">
                          <span className="w-2 h-2 rounded-full bg-[#CCFF00] animate-pulse" />
                          BUTUH LAWAN (OPEN LOBBY)
                        </span>
                      )}
                      {scrim.status === 'WAITING_APPROVAL' && (
                        <span className="inline-flex items-center gap-1.5 text-[#FF2E5B]">
                          <span className="w-2 h-2 rounded-full bg-[#FF2E5B] live-dot-pulse" />
                          MENUNGGU KONFIRMASI CASTER
                        </span>
                      )}
                      {scrim.status === 'AWAITING_PAYMENT' && (
                        <span className="text-[#FACC15]">MENUNGGU PEMBAYARAN</span>
                      )}
                      {scrim.status === 'PARTIALLY_PAID' && (
                        <span className="text-[#38BDF8]">SEBAGIAN TERBAYAR (1/2 TIM)</span>
                      )}
                      {scrim.status === 'CONFIRMED' && (
                        <span className="inline-flex items-center gap-1 text-[#00F0FF]">
                          <Lock className="w-3.5 h-3.5" />
                          TERKONFIRMASI &amp; TERKUNCI
                        </span>
                      )}
                    </div>

                    {/* Head-to-Head Matchup Display */}
                    <div className="mt-5 grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr] items-center gap-3 p-3.5 sm:p-4 bg-[#0A0C10] border border-white/[0.06] rounded-[6px]">
                      {/* Host Team (Left) */}
                      <div className="flex items-center gap-3 min-w-0">
                        <TeamAvatar name={scrim.hostTeamName} logo={scrim.hostTeamLogo} />
                        <div className="min-w-0">
                          <div className="font-telemetry text-[10px] uppercase tracking-[0.08em] text-[#94A3B8]">
                            HOST (TIM A)
                          </div>
                          <div className="font-display text-base sm:text-lg font-bold uppercase text-[#F8FAFC] truncate">
                            {scrim.hostTeamName}
                          </div>
                        </div>
                      </div>

                      <div className="px-2 font-display text-base sm:text-xl font-bold text-[#FF2E5B] text-center">
                        VS
                      </div>

                      {/* Challenger Team / Open Slot (Right) */}
                      <div className="flex items-center sm:justify-end gap-3 min-w-0 sm:text-right">
                        {scrim.challengerTeamName ? (
                          <>
                            <div className="min-w-0 order-2 sm:order-1">
                              <div className="font-telemetry text-[10px] uppercase tracking-[0.08em] text-[#94A3B8]">
                                PENANTANG (TIM B)
                              </div>
                              <div className="font-display text-base sm:text-lg font-bold uppercase text-[#F8FAFC] truncate">
                                {scrim.challengerTeamName}
                              </div>
                            </div>
                            <div className="order-1 sm:order-2 shrink-0">
                              <TeamAvatar
                                name={scrim.challengerTeamName}
                                logo={scrim.challengerTeamLogo}
                              />
                            </div>
                          </>
                        ) : (
                          <div className="flex items-center gap-2.5">
                            <div className="order-2 sm:order-1">
                              <div className="font-telemetry text-[10px] uppercase tracking-[0.08em] text-[#CCFF00]">
                                OPEN SLOT
                              </div>
                              <div className="font-display text-base font-semibold uppercase text-[#94A3B8]">
                                MENUNGGU LAWAN
                              </div>
                            </div>
                            <div className="order-1 sm:order-2 w-11 h-11 rounded-full border border-dashed border-[#CCFF00]/50 flex items-center justify-center font-telemetry text-sm text-[#CCFF00] shrink-0">
                              ?
                            </div>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Session Schedule, Caster & Split-Bill Metadata */}
                    <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-3 font-telemetry text-xs">
                      <div className="flex items-center gap-2 text-[#E2E2E8]">
                        <Calendar className="w-3.5 h-3.5 text-[#00F0FF] shrink-0" />
                        <span className="truncate">
                          {scrim.date} · {scrim.timeSlot}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[#E2E2E8] min-w-0">
                        <Mic className="w-3.5 h-3.5 text-[#FF2E5B] shrink-0" />
                        <span className="truncate">
                          {scrim.casterName}
                          {scrim.casterApprovalStatus === 'PENDING' && ' (Pending)'}
                          {scrim.casterApprovalStatus === 'APPROVED' && ' ✓'}
                        </span>
                        {(() => {
                          const matchedCaster = casters.find((c) => c.id === scrim.casterId);
                          if (!matchedCaster) return null;
                          return (
                            <CasterBadges
                              isVerified={matchedCaster.isVerified}
                              isTopCaster={matchedCaster.isTopCaster}
                              size="xs"
                            />
                          );
                        })()}
                      </div>
                      <div className="flex items-center sm:justify-end gap-1.5 text-[#CCFF00] font-bold">
                        <CreditCard className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {isAdminRole
                            ? `${formatRupiah(scrim.splitCostPerTeam)} / TIM`
                            : 'BIAYA DI STEP PAYMENT'}
                        </span>
                      </div>
                    </div>

                    {(() => {
                      const safeStreamUrl = sanitizeYouTubeUrl(scrim.youtubeStreamUrl);
                      if (!safeStreamUrl) return null;
                      return (
                        <a
                          href={safeStreamUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-3.5 px-3.5 py-2.5 bg-[#FF2E5B]/12 border border-[#FF2E5B]/45 hover:bg-[#FF2E5B]/20 rounded-[4px] flex items-center justify-between gap-2 transition-colors"
                        >
                          <span className="inline-flex items-center gap-2 font-telemetry text-xs font-bold uppercase tracking-[0.06em] text-[#F8FAFC]">
                            <Youtube className="w-4 h-4 text-[#FF2E5B] shrink-0" />
                            TONTON LIVE STREAM YOUTUBE
                          </span>
                          <span className="inline-flex items-center gap-1 font-telemetry text-[11px] font-bold uppercase text-[#FF2E5B]">
                            BUKA
                            <ExternalLink className="w-3.5 h-3.5" />
                          </span>
                        </a>
                      );
                    })()}

                    {scrim.rescheduleProposal && (
                      <div className="mt-3.5 p-3.5 bg-amber-400/[0.08] border border-amber-400/35 rounded-[4px] space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 font-telemetry text-[11px] uppercase">
                          <span className="inline-flex items-center gap-1.5 font-bold text-amber-300">
                            <CalendarClock className="w-3.5 h-3.5" />
                            USULAN RESCHEDULE CASTER
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-[2px] text-[10px] font-bold ${
                              scrim.rescheduleProposal.status === 'ACCEPTED'
                                ? 'bg-[#CCFF00]/15 text-[#CCFF00]'
                                : scrim.rescheduleProposal.status === 'DECLINED'
                                  ? 'bg-[#FF2E5B]/15 text-[#FF2E5B]'
                                  : 'bg-amber-400/20 text-amber-200'
                            }`}
                          >
                            {scrim.rescheduleProposal.status}
                          </span>
                        </div>
                        <div className="font-telemetry text-xs text-[#F8FAFC]">
                          Jadwal Baru:{' '}
                          <strong className="text-[#00F0FF]">
                            {scrim.rescheduleProposal.proposedDate} ·{' '}
                            {scrim.rescheduleProposal.proposedTimeSlot}
                          </strong>
                          {scrim.rescheduleProposal.reason && (
                            <span className="block text-[11px] text-[#94A3B8] mt-0.5">
                              Catatan: {scrim.rescheduleProposal.reason}
                            </span>
                          )}
                        </div>
                        {scrim.rescheduleProposal.status === 'PENDING' && isTeamRole && (
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <button
                              type="button"
                              disabled={busyId === scrim.id}
                              onClick={() => handleRescheduleResponse(scrim, 'ACCEPTED')}
                              className="px-3 py-1.5 bg-[#CCFF00] text-[#0A0C10] font-telemetry text-[11px] font-bold uppercase rounded-[3px] cursor-pointer"
                            >
                              Setujui Jadwal Baru
                            </button>
                            <button
                              type="button"
                              disabled={busyId === scrim.id}
                              onClick={() => handleRescheduleResponse(scrim, 'DECLINED')}
                              className="px-3 py-1.5 border border-[#FF2E5B]/50 text-[#FF2E5B] font-telemetry text-[11px] font-bold uppercase rounded-[3px] cursor-pointer"
                            >
                              Tolak Reschedule
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {/* MODULE 3: SPLIT-BILL PAYMENT TRACKER (Active when Awaiting / Partially Paid / Confirmed) */}
                    {(scrim.status === 'AWAITING_PAYMENT' ||
                      scrim.status === 'PARTIALLY_PAID' ||
                      scrim.status === 'CONFIRMED') && (
                      <div className="mt-4 p-4 bg-[#0A0C10] border border-white/[0.08] rounded-[6px] space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2 font-telemetry text-[11px] uppercase tracking-[0.08em]">
                          <span className="text-[#94A3B8]">
                            {isAdminRole
                              ? `SPLIT-BILL PEMBAYARAN · TOTAL ${formatRupiah(scrim.totalCost)}`
                              : 'SPLIT-BILL PEMBAYARAN (RINCIAN BIAYA DI STEP PAYMENT)'}
                          </span>
                          {timer && scrim.status !== 'CONFIRMED' && (
                            <span
                              className={`inline-flex items-center gap-1 font-bold ${
                                timer.expired ? 'text-[#FF2E5B]' : 'text-[#FACC15]'
                              }`}
                            >
                              <Clock className="w-3.5 h-3.5" />
                              {timer.expired ? 'WAKTU HABIS' : `EXPIRY ${timer.text}`}
                            </span>
                          )}
                        </div>

                        {isAdminRole && (
                          <div className="p-2.5 bg-[#12161F] border border-white/[0.06] rounded-[4px] font-telemetry text-[11px] space-y-1">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-[#94A3B8]">
                                Tarif Caster ({scrim.casterName})
                              </span>
                              <span className="font-bold text-[#00F0FF] tabular-nums">
                                {formatRupiah(scrim.casterRate)} ({formatRupiah(Math.round(scrim.casterRate / 2))}/tim)
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-[#94A3B8]">
                                Lobby Fee ({formatRupiah(scrim.platformFee)})
                              </span>
                              <span className="text-[#E2E2E8] tabular-nums">
                                Platform {formatRupiah(scrimLobbyBreakdown.platformFee)} · Event{' '}
                                {formatRupiah(scrimLobbyBreakdown.rewardEvent)} · Leaderboard{' '}
                                {formatRupiah(scrimLobbyBreakdown.rewardTopLeaderboard)}
                              </span>
                            </div>
                          </div>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          {(() => {
                            const hostPay = payments.find(
                              (p) =>
                                p.scrimId === scrim.id &&
                                p.category === 'SCRIM_SPLIT_BILL' &&
                                p.scrimSide === 'host'
                            );
                            const chPay = payments.find(
                              (p) =>
                                p.scrimId === scrim.id &&
                                p.category === 'SCRIM_SPLIT_BILL' &&
                                p.scrimSide === 'challenger'
                            );
                            const canPayHost =
                              currentUser?.role === 'SUPER_ADMIN' || isHostTeam(scrim);
                            const canPayChallenger =
                              currentUser?.role === 'SUPER_ADMIN' || isChallengerTeam(scrim);

                            return (
                              <>
                                <div className="flex items-center justify-between p-2.5 bg-[#12161F] border border-white/[0.06] rounded-[4px]">
                                  <div className="min-w-0 pr-2">
                                    <div className="font-telemetry text-[10px] text-[#94A3B8] truncate">
                                      {scrim.hostTeamName}
                                    </div>
                                    <div className="font-telemetry text-xs font-bold text-[#F8FAFC]">
                                      {isAdminRole
                                        ? formatRupiah(scrim.splitCostPerTeam)
                                        : 'Porsi 50% Tim A'}
                                    </div>
                                  </div>
                                  {scrim.hostPaid ? (
                                    <span className="inline-flex items-center gap-1 font-telemetry text-[11px] font-bold text-[#00F0FF] shrink-0">
                                      <CheckCircle2 className="w-3.5 h-3.5" /> LUNAS
                                    </span>
                                  ) : hostPay?.status === 'EXPIRED' ? (
                                    <span className="font-telemetry text-[10px] font-bold uppercase text-[#94A3B8] shrink-0">
                                      Kedaluwarsa (Expired)
                                    </span>
                                  ) : hostPay?.status === 'PENDING_VALIDATION' ? (
                                    currentUser?.role === 'SUPER_ADMIN' ? (
                                      <button
                                        type="button"
                                        disabled={busyId === scrim.id}
                                        onClick={() => handlePay(scrim, 'host')}
                                        className="px-3 py-1.5 bg-[#CCFF00] text-[#0A0C10] font-display text-xs font-bold uppercase rounded-[4px] hover:brightness-110 cursor-pointer shrink-0"
                                      >
                                        Validasi Tim A
                                      </button>
                                    ) : (
                                      <span className="font-telemetry text-[10px] font-bold uppercase text-[#FACC15] shrink-0">
                                        Menunggu Validasi
                                      </span>
                                    )
                                  ) : canPayHost ? (
                                    <button
                                      type="button"
                                      disabled={busyId === scrim.id}
                                      onClick={() => handlePay(scrim, 'host')}
                                      className="px-3 py-1.5 bg-[#00F0FF] text-[#0A0C10] font-display text-xs font-bold uppercase rounded-[4px] hover:shadow-[0_0_12px_rgba(0,240,255,0.4)] cursor-pointer shrink-0"
                                    >
                                      {hostPay?.status === 'REJECTED' ? 'Upload Ulang' : 'Bayar Tim A'}
                                    </button>
                                  ) : (
                                    <span className="font-telemetry text-[10px] uppercase text-[#94A3B8] shrink-0">
                                      Belum Lunas
                                    </span>
                                  )}
                                </div>

                                <div className="flex items-center justify-between p-2.5 bg-[#12161F] border border-white/[0.06] rounded-[4px]">
                                  <div className="min-w-0 pr-2">
                                    <div className="font-telemetry text-[10px] text-[#94A3B8] truncate">
                                      {scrim.challengerTeamName}
                                    </div>
                                    <div className="font-telemetry text-xs font-bold text-[#F8FAFC]">
                                      {isAdminRole
                                        ? formatRupiah(scrim.splitCostPerTeam)
                                        : 'Porsi 50% Tim B'}
                                    </div>
                                  </div>
                                  {scrim.challengerPaid ? (
                                    <span className="inline-flex items-center gap-1 font-telemetry text-[11px] font-bold text-[#00F0FF] shrink-0">
                                      <CheckCircle2 className="w-3.5 h-3.5" /> LUNAS
                                    </span>
                                  ) : chPay?.status === 'EXPIRED' ? (
                                    <span className="font-telemetry text-[10px] font-bold uppercase text-[#94A3B8] shrink-0">
                                      Kedaluwarsa (Expired)
                                    </span>
                                  ) : chPay?.status === 'PENDING_VALIDATION' ? (
                                    currentUser?.role === 'SUPER_ADMIN' ? (
                                      <button
                                        type="button"
                                        disabled={busyId === scrim.id}
                                        onClick={() => handlePay(scrim, 'challenger')}
                                        className="px-3 py-1.5 bg-[#CCFF00] text-[#0A0C10] font-display text-xs font-bold uppercase rounded-[4px] hover:brightness-110 cursor-pointer shrink-0"
                                      >
                                        Validasi Tim B
                                      </button>
                                    ) : (
                                      <span className="font-telemetry text-[10px] font-bold uppercase text-[#FACC15] shrink-0">
                                        Menunggu Validasi
                                      </span>
                                    )
                                  ) : canPayChallenger ? (
                                    <button
                                      type="button"
                                      disabled={busyId === scrim.id}
                                      onClick={() => handlePay(scrim, 'challenger')}
                                      className="px-3 py-1.5 bg-[#00F0FF] text-[#0A0C10] font-display text-xs font-bold uppercase rounded-[4px] hover:shadow-[0_0_12px_rgba(0,240,255,0.4)] cursor-pointer shrink-0"
                                    >
                                      {chPay?.status === 'REJECTED' ? 'Upload Ulang' : 'Bayar Tim B'}
                                    </button>
                                  ) : (
                                    <span className="font-telemetry text-[10px] uppercase text-[#94A3B8] shrink-0">
                                      Belum Lunas
                                    </span>
                                  )}
                                </div>
                              </>
                            );
                          })()}
                        </div>

                        {timer?.expired && scrim.status !== 'CONFIRMED' && (
                          <button
                            type="button"
                            onClick={() => handleRelease(scrim)}
                            className="w-full py-2 bg-[#FF2E5B]/15 border border-[#FF2E5B] text-[#FF2E5B] font-telemetry text-xs font-bold uppercase rounded-[4px] cursor-pointer"
                          >
                            Auto-Release Slot ke Public Lobby
                          </button>
                        )}
                      </div>
                    )}
                    {/* OPEN LOBBY CHALLENGER APPLICATIONS (HOST TEAM LEADER PICKS OPPONENT) */}
                    {scrim.status === 'OPEN_LOBBY' &&
                      (() => {
                        const pendingApps = (scrim.challengerApplications || []).filter(
                          (a) => a.status === 'PENDING'
                        );
                        const hostOwns = isHostTeam(scrim);
                        if (!hostOwns && pendingApps.length === 0) return null;
                        return (
                          <div className="mt-4 p-3.5 bg-[#0A0C10] border border-[#00F0FF]/30 rounded-[4px] space-y-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-telemetry text-[11px] font-bold uppercase tracking-[0.06em] text-[#00F0FF]">
                                {hostOwns
                                  ? `PILIH LAWAN OPEN LOBBY (${pendingApps.length} PENANTANG)`
                                  : `TIM PENANTANG TERDAFTAR (${pendingApps.length})`}
                              </span>
                              {hostOwns && (
                                <span className="font-telemetry text-[10px] uppercase text-[#CCFF00]">
                                  Team Leader Host
                                </span>
                              )}
                            </div>

                            {pendingApps.length === 0 ? (
                              <p className="font-telemetry text-xs text-[#94A3B8]">
                                Belum ada akun tim lain yang mengajukan scrim pada lobby ini.
                              </p>
                            ) : (
                              <div className="space-y-2">
                                {pendingApps.map((appItem) => {
                                  const isMyApp =
                                    currentUser &&
                                    (appItem.applicantUserId === currentUser.id ||
                                      appItem.applicantEmail.toLowerCase() ===
                                        currentUser.email.toLowerCase());
                                  return (
                                    <div
                                      key={appItem.id}
                                      className="p-2.5 bg-[#12161F] border border-white/10 rounded-[4px] flex flex-wrap items-center justify-between gap-3"
                                    >
                                      <div className="flex items-center gap-2.5 min-w-0">
                                        <TeamAvatar
                                          name={appItem.teamName}
                                          logo={appItem.teamLogo}
                                        />
                                        <div className="min-w-0">
                                          <div className="flex items-center gap-2 flex-wrap">
                                            <span className="font-display text-sm font-bold uppercase text-[#F8FAFC] truncate">
                                              {appItem.teamName}
                                            </span>
                                            {isMyApp && (
                                              <span className="px-1.5 py-0.5 bg-[#00F0FF]/15 border border-[#00F0FF]/40 rounded-[3px] font-telemetry text-[10px] font-bold uppercase text-[#00F0FF]">
                                                Tim Anda
                                              </span>
                                            )}
                                          </div>
                                          <p className="font-telemetry text-[11px] text-[#94A3B8] truncate">
                                            {appItem.captainContact
                                              ? `Kontak Kapten: ${appItem.captainContact}`
                                              : appItem.rosterCore.length > 0
                                                ? `Roster (${appItem.rosterCore.length}): ${appItem.rosterCore.slice(0, 5).join(', ')}`
                                                : 'Kontak Kapten Terverifikasi'}
                                          </p>
                                          {appItem.note && (
                                            <p className="font-telemetry text-[11px] text-[#CCFF00]/90 mt-0.5">
                                              Catatan: {appItem.note}
                                            </p>
                                          )}
                                        </div>
                                      </div>

                                      {hostOwns && (
                                        <div className="flex items-center gap-2 shrink-0">
                                          <button
                                            type="button"
                                            disabled={busyId === scrim.id}
                                            onClick={() =>
                                              handleSelectChallenger(
                                                scrim,
                                                appItem.id,
                                                appItem.teamName,
                                                'REJECT'
                                              )
                                            }
                                            className="px-2.5 py-1.5 border border-[#FF2E5B]/55 text-[#FF2E5B] font-telemetry text-[11px] font-bold uppercase rounded-[4px] hover:bg-[#FF2E5B]/10 disabled:opacity-50 cursor-pointer"
                                          >
                                            Tolak
                                          </button>
                                          <button
                                            type="button"
                                            disabled={busyId === scrim.id}
                                            onClick={() =>
                                              handleSelectChallenger(
                                                scrim,
                                                appItem.id,
                                                appItem.teamName,
                                                'SELECT'
                                              )
                                            }
                                            className="px-3 py-1.5 bg-[#CCFF00] text-[#0A0C10] font-display text-xs font-bold uppercase rounded-[4px] hover:brightness-110 disabled:opacity-50 cursor-pointer"
                                          >
                                            Pilih Lawan
                                          </button>
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })()}
                  </div>

                  {/* Interactive Action Footer */}
                  <div className="mt-5 pt-4 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => setInspectScrim(scrim)}
                      className="inline-flex items-center gap-1.5 font-telemetry text-xs font-semibold uppercase tracking-[0.06em] text-[#94A3B8] hover:text-[#00F0FF] cursor-pointer"
                    >
                      <Users className="w-3.5 h-3.5" />
                      Detail Tim
                    </button>

                    <div className="flex flex-wrap items-center gap-2">
                      {scrim.status === 'OPEN_LOBBY' &&
                        (() => {
                          const hostOwns = isHostTeam(scrim);
                          const myPendingApp = (scrim.challengerApplications || []).find(
                            (a) =>
                              currentUser &&
                              (a.applicantUserId === currentUser.id ||
                                a.applicantEmail.toLowerCase() ===
                                  currentUser.email.toLowerCase()) &&
                              a.status === 'PENDING'
                          );

                          if (hostOwns) {
                            return (
                              <span className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#CCFF00]/10 border border-[#CCFF00]/35 rounded-[4px] font-telemetry text-[11px] font-bold uppercase text-[#CCFF00]">
                                <ShieldCheck className="w-3.5 h-3.5" />
                                Lobby Tim Anda · Pilih Lawan di Atas
                              </span>
                            );
                          }
                          if (!isTeamRole) {
                            return (
                              <span className="inline-flex items-center gap-1.5 px-3 py-2 bg-white/[0.04] border border-white/12 rounded-[4px] font-telemetry text-[11px] font-semibold uppercase text-[#94A3B8]">
                                <Lock className="w-3.5 h-3.5 text-[#00F0FF]" />
                                Khusus Akun Tim Lain untuk Ajukan Scrim
                              </span>
                            );
                          }
                          if (myPendingApp) {
                            return (
                              <span className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#00F0FF]/12 border border-[#00F0FF]/40 rounded-[4px] font-telemetry text-[11px] font-bold uppercase text-[#00F0FF]">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Tantangan Terkirim · Menunggu Pilihan Host
                              </span>
                            );
                          }
                          if (
                            teamProfile?.primaryGame &&
                            teamProfile.primaryGame !== scrim.game
                          ) {
                            return (
                              <button
                                type="button"
                                onClick={() =>
                                  onNotify(
                                    `Tim Anda terdaftar di cabang ${teamProfile.primaryGame}. Hanya tim ${scrim.game} yang dapat mengajukan scrim di lobby ini.`
                                  )
                                }
                                className="inline-flex items-center gap-1.5 px-3 py-2 bg-white/[0.04] border border-white/15 rounded-[4px] font-telemetry text-[11px] font-semibold uppercase text-[#94A3B8] hover:border-[#FF2E5B]/50 hover:text-[#F8FAFC] cursor-pointer"
                              >
                                <Lock className="w-3.5 h-3.5 text-[#FF2E5B]" />
                                Khusus Tim {scrim.game}
                              </button>
                            );
                          }
                          return (
                            <button
                              type="button"
                              onClick={() => setChallengeTarget(scrim)}
                              className="px-5 min-h-[44px] bg-[#00F0FF] text-[#0A0C10] font-display text-sm font-bold uppercase tracking-[0.05em] rounded-[4px] hover:shadow-[0_0_18px_rgba(0,240,255,0.45)] transition-all cursor-pointer"
                            >
                              AJUKAN SCRIM
                            </button>
                          );
                        })()}

                      {scrim.status === 'WAITING_APPROVAL' &&
                        (canCasterManageScrim(scrim) ? (
                          <>
                            <button
                              type="button"
                              disabled={busyId === scrim.id}
                              onClick={() => handleReject(scrim)}
                              className="px-3.5 min-h-[42px] border border-[#FF2E5B]/60 text-[#FF2E5B] font-display text-xs sm:text-sm font-bold uppercase tracking-[0.05em] rounded-[4px] hover:bg-[#FF2E5B]/10 cursor-pointer"
                            >
                              TOLAK
                            </button>
                            <button
                              type="button"
                              disabled={busyId === scrim.id}
                              onClick={() => openRescheduleModal(scrim)}
                              className="inline-flex items-center gap-1.5 px-3.5 min-h-[42px] border border-amber-400/60 text-amber-300 font-display text-xs sm:text-sm font-bold uppercase tracking-[0.05em] rounded-[4px] hover:bg-amber-400/10 cursor-pointer"
                            >
                              <CalendarClock className="w-3.5 h-3.5" />
                              RESCHEDULE
                            </button>
                            <button
                              type="button"
                              disabled={busyId === scrim.id}
                              onClick={() => handleApprove(scrim)}
                              className="px-4 min-h-[42px] bg-[#00F0FF] text-[#0A0C10] font-display text-xs sm:text-sm font-bold uppercase tracking-[0.05em] rounded-[4px] hover:shadow-[0_0_18px_rgba(0,240,255,0.45)] cursor-pointer"
                            >
                              APPROVE CASTER
                            </button>
                          </>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-3 py-2 bg-white/[0.04] border border-white/12 rounded-[4px] font-telemetry text-[11px] font-semibold uppercase text-[#94A3B8]">
                            <Lock className="w-3.5 h-3.5 text-[#CCFF00]" />
                            Approval Khusus Role Caster
                          </span>
                        ))}

                      {(scrim.status === 'AWAITING_PAYMENT' ||
                        scrim.status === 'PARTIALLY_PAID' ||
                        scrim.status === 'CONFIRMED') &&
                        canCasterManageScrim(scrim) && (
                          <button
                            type="button"
                            disabled={busyId === scrim.id}
                            onClick={() => openRescheduleModal(scrim)}
                            className="inline-flex items-center gap-1.5 px-3.5 min-h-[40px] border border-amber-400/60 text-amber-300 font-display text-xs font-bold uppercase tracking-[0.05em] rounded-[4px] hover:bg-amber-400/10 cursor-pointer"
                          >
                            <CalendarClock className="w-3.5 h-3.5" />
                            Ajukan Reschedule
                          </button>
                        )}

                      {(scrim.status === 'CANCELLED' ||
                        scrim.casterApprovalStatus === 'REJECTED') &&
                        (() => {
                          const myRefund = (scrim.refundRequests || []).find(
                            (r) =>
                              (currentUser?.id && r.requestedByUid === currentUser.id) ||
                              (currentUser?.email &&
                                r.requestedByEmail &&
                                r.requestedByEmail.toLowerCase() === currentUser.email.toLowerCase())
                          );
                          if (myRefund) {
                            return (
                              <span className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#CCFF00]/12 border border-[#CCFF00]/40 rounded-[4px] font-telemetry text-[11px] font-bold uppercase text-[#CCFF00]">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Refund Diajukan ({formatRupiah(myRefund.amount)} · {myRefund.bankOrWallet})
                              </span>
                            );
                          }
                          if (isTeamRole && (isHostTeam(scrim) || isChallengerTeam(scrim))) {
                            return (
                              <button
                                type="button"
                                onClick={() => openRefundModal(scrim)}
                                className="inline-flex items-center gap-1.5 px-4 min-h-[42px] bg-[#FF2E5B] text-white font-display text-xs sm:text-sm font-bold uppercase tracking-[0.05em] rounded-[4px] hover:brightness-110 cursor-pointer"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                Ajukan Refund Dana
                              </button>
                            );
                          }
                          return (
                            <span className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#FF2E5B]/10 border border-[#FF2E5B]/35 rounded-[4px] font-telemetry text-[11px] font-bold uppercase text-[#FF2E5B]">
                              Ditolak Caster · Refund Tersedia untuk Akun Tim
                            </span>
                          );
                        })()}

                      {(scrim.status === 'AWAITING_PAYMENT' ||
                        scrim.status === 'PARTIALLY_PAID') &&
                        ((isHostTeam(scrim) && !scrim.hostPaid && !scrim.challengerPaid) ||
                          currentUser?.role === 'SUPER_ADMIN') && (
                          <button
                            type="button"
                            disabled={busyId === scrim.id}
                            onClick={() => handleRelease(scrim)}
                            className="px-3.5 min-h-[40px] border border-white/15 text-[#94A3B8] hover:text-[#FF2E5B] hover:border-[#FF2E5B]/50 font-telemetry text-[11px] font-semibold uppercase rounded-[4px] cursor-pointer disabled:opacity-50"
                          >
                            {busyId === scrim.id ? 'Memproses...' : 'Release Slot'}
                          </button>
                        )}
                      {scrim.resultRecorded && (
                        <span className="px-3 py-1.5 bg-[#CCFF00]/12 border border-[#CCFF00]/40 rounded-[4px] font-telemetry text-xs font-bold uppercase text-[#CCFF00] tabular-nums">
                          FINAL: {scrim.hostScore} - {scrim.challengerScore}
                        </span>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* MODULE 4: TEAM LEADERBOARD SCRIM */}
        <ScrimLeaderboard scrims={scrims} />
      </div>

      {/* CHALLENGER MODAL ("AJUKAN SCRIM") */}
      {challengeTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0A0C10]/85 backdrop-blur-md"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-xl bg-[#12161F] border border-white/[0.12] rounded-xl overflow-hidden shadow-[0_24px_64px_rgba(0,0,0,0.65)]">
            <div className="flex items-center justify-between px-6 py-4 bg-[#0E1219] border-b border-white/[0.08]">
              <div className="flex items-center gap-3 min-w-0">
                {(() => {
                  const safeChallengeLogo = sanitizeImageSrc(challengeTarget.hostTeamLogo);
                  return safeChallengeLogo ? (
                    <img
                      src={safeChallengeLogo}
                      alt={challengeTarget.hostTeamName}
                      referrerPolicy="no-referrer"
                      className="w-10 h-10 rounded-lg object-cover border border-white/15 shrink-0"
                    />
                  ) : (
                    <TeamAvatar name={challengeTarget.hostTeamName} />
                  );
                })()}
                <div className="min-w-0">
                  <h3 className="font-display text-xl font-bold uppercase text-[#F8FAFC] truncate">
                    Ajukan Scrim vs {challengeTarget.hostTeamName}
                  </h3>
                  <div className="flex flex-wrap items-center gap-x-2 font-telemetry text-xs text-[#94A3B8] mt-0.5 tabular-nums">
                    <span className="text-[#00F0FF] font-medium">{challengeTarget.game}</span>
                    <span aria-hidden="true" className="text-white/25">·</span>
                    <span>{challengeTarget.date}</span>
                    <span aria-hidden="true" className="text-white/25">·</span>
                    <span>{challengeTarget.timeSlot}</span>
                    <span aria-hidden="true" className="text-white/25">·</span>
                    <span className="text-[#CCFF00]">
                      {isAdminRole
                        ? `Split ${formatRupiah(challengeTarget.splitCostPerTeam)}`
                        : 'Biaya di Step Payment'}
                    </span>
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setChallengeTarget(null)}
                className="p-2 text-[#94A3B8] hover:text-[#F8FAFC] rounded-lg hover:bg-white/[0.05] transition-colors cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleChallengeSubmit} className="p-6 space-y-5 max-h-[82vh] overflow-y-auto">
              {isAdminRole ? (
                (() => {
                  const chLobbyBreakdown = computeLobbyFeeBreakdown(
                    challengeTarget.platformFee,
                    scrimSettings
                  );
                  return (
                    <div className="p-4 bg-[#0B0E14] border border-white/[0.08] rounded-lg font-telemetry text-xs space-y-2">
                      <div className="flex items-center justify-between text-[#00F0FF] font-semibold">
                        <span>Rincian Lobby Fee (Mode Admin)</span>
                        <span className="tabular-nums">{formatRupiah(challengeTarget.platformFee)}</span>
                      </div>
                      <div className="divide-y divide-white/[0.05] text-[#94A3B8]">
                        <div className="py-1 flex justify-between">
                          <span>Platform Fee</span>
                          <span className="text-[#E2E8F0] tabular-nums">
                            {formatRupiah(chLobbyBreakdown.platformFee)}
                          </span>
                        </div>
                        <div className="py-1 flex justify-between">
                          <span>Reward Event</span>
                          <span className="text-[#E2E8F0] tabular-nums">
                            {formatRupiah(chLobbyBreakdown.rewardEvent)}
                          </span>
                        </div>
                        <div className="py-1 flex justify-between">
                          <span>Reward Top Leaderboard</span>
                          <span className="text-[#E2E8F0] tabular-nums">
                            {formatRupiah(chLobbyBreakdown.rewardTopLeaderboard)}
                          </span>
                        </div>
                        <div className="py-1 flex justify-between">
                          <span>Tarif Caster ({challengeTarget.casterName})</span>
                          <span className="text-[#CCFF00] tabular-nums">
                            {formatRupiah(challengeTarget.casterRate)}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })()
              ) : (
                <div className="p-3.5 bg-[#0B0E14] border border-white/[0.08] rounded-lg font-telemetry text-xs text-[#94A3B8] leading-relaxed">
                  Rincian lengkap <strong className="text-[#F8FAFC]">Lobby Fee</strong> dan{' '}
                  <strong className="text-[#F8FAFC]">Tarif Caster ({challengeTarget.casterName})</strong>{' '}
                  baru ditampilkan secara detail saat masuk tahap pembayaran (step payment) setelah lawan dan caster disetujui.
                </div>
              )}

              {chError && (
                <div
                  role="alert"
                  className="p-3.5 bg-[#FF2E5B]/12 border border-[#FF2E5B]/50 rounded-lg flex items-start gap-2.5 font-telemetry text-xs text-[#FFDADB]"
                >
                  <AlertCircle className="w-4 h-4 text-[#FF2E5B] shrink-0 mt-0.5" />
                  <span>{chError}</span>
                </div>
              )}

              {hasSyncedTeamProfile && !editingChInfo ? (
                <div className="p-4 bg-[#0B0E14] border border-white/[0.1] rounded-lg flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5 min-w-0">
                    {chTeamLogo ? (
                      <img
                        src={chTeamLogo}
                        alt={chTeamName}
                        referrerPolicy="no-referrer"
                        className="w-12 h-12 rounded-lg object-cover border border-white/15 bg-[#12161F] shrink-0"
                      />
                    ) : (
                      <TeamAvatar name={chTeamName} />
                    )}
                    <div className="min-w-0">
                      <div className="font-display text-lg font-bold uppercase text-[#F8FAFC] truncate">
                        {chTeamName}
                      </div>
                      <div className="font-telemetry text-xs text-[#94A3B8] truncate">
                        Kontak Kapten: <span className="text-[#E2E8F0]">{chCaptainContact}</span>
                        <span aria-hidden="true" className="mx-1.5 text-white/25">·</span>
                        <span className="text-[#CCFF00]">Profil Tersinkron</span>
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditingChInfo(true)}
                    className="px-3 py-1.5 bg-white/[0.05] hover:bg-white/[0.1] border border-white/15 rounded-lg font-telemetry text-xs font-medium text-[#00F0FF] cursor-pointer whitespace-nowrap"
                  >
                    Ubah Data
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  {hasSyncedTeamProfile && (
                    <div className="flex items-center justify-between gap-2 px-3.5 py-2 bg-[#0B0E14] border border-white/[0.08] rounded-lg">
                      <span className="font-telemetry text-[11px] text-[#94A3B8]">
                        Perubahan di sini otomatis memperbarui Profil Tim Anda.
                      </span>
                      <button
                        type="button"
                        onClick={() => setEditingChInfo(false)}
                        className="font-telemetry text-xs font-semibold text-[#00F0FF] hover:underline cursor-pointer whitespace-nowrap"
                      >
                        Ringkas
                      </button>
                    </div>
                  )}

                  <div className="flex flex-col sm:flex-row items-stretch sm:items-start gap-4">
                    <div className="shrink-0">
                      <label className="block font-telemetry text-xs text-[#94A3B8] mb-1.5">
                        Logo Tim <span className="text-[#FF2E5B]">*</span>
                      </label>
                      <label className="w-full sm:w-28 h-24 px-2 bg-[#0B0E14] border border-dashed border-white/20 hover:border-[#00F0FF] rounded-lg flex flex-col items-center justify-center gap-1.5 text-center transition-colors cursor-pointer group">
                        {chTeamLogo ? (
                          <>
                            <img
                              src={chTeamLogo}
                              alt="Logo penantang"
                              referrerPolicy="no-referrer"
                              className="w-11 h-11 rounded-lg object-cover border border-white/15"
                            />
                            <span className="font-telemetry text-[11px] text-[#00F0FF] group-hover:underline">
                              Ganti Logo
                            </span>
                          </>
                        ) : (
                          <>
                            <Upload className="w-4 h-4 text-[#00F0FF]" />
                            <span className="font-telemetry text-[11px] text-[#94A3B8] group-hover:text-[#F8FAFC]">
                              Upload Logo
                            </span>
                          </>
                        )}
                        <input
                          type="file"
                          accept="image/*"
                          onChange={(e) => {
                            setChError('');
                            readImageFile(e.target.files?.[0], setChTeamLogo);
                          }}
                          className="hidden"
                        />
                      </label>
                    </div>

                    <div className="flex-1 space-y-3.5">
                      <div>
                        <label className="block font-telemetry text-xs text-[#94A3B8] mb-1.5">
                          Nama Tim Penantang <span className="text-[#FF2E5B]">*</span>
                        </label>
                        <input
                          required
                          value={chTeamName}
                          onChange={(e) => {
                            setChTeamName(e.target.value);
                            setChError('');
                          }}
                          placeholder="Contoh: SPECTRE ELITE"
                          className="w-full min-h-[44px] px-3.5 py-2.5 bg-[#0B0E14] border border-white/12 rounded-lg font-telemetry text-sm text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#00F0FF] focus:ring-2 focus:ring-[#00F0FF]/20 transition-all"
                        />
                      </div>
                      <div>
                        <label className="block font-telemetry text-xs text-[#94A3B8] mb-1.5">
                          Kontak Kapten Tim (WhatsApp / Discord) <span className="text-[#FF2E5B]">*</span>
                        </label>
                        <input
                          required
                          value={chCaptainContact}
                          onChange={(e) => {
                            setChCaptainContact(e.target.value);
                            setChError('');
                          }}
                          placeholder="WA 0812xxxx / discord: kael.spct"
                          className="w-full min-h-[44px] px-3.5 py-2.5 bg-[#0B0E14] border border-white/12 rounded-lg font-telemetry text-sm text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#00F0FF] focus:ring-2 focus:ring-[#00F0FF]/20 transition-all"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              )}

              <div>
                <label className="block font-telemetry text-xs text-[#94A3B8] mb-1.5">
                  Catatan untuk Team Leader Host (Opsional)
                </label>
                <input
                  value={chNote}
                  maxLength={200}
                  onChange={(e) => setChNote(e.target.value)}
                  placeholder="Contoh: Siap BO3, siap jam 20:00 WIB"
                  className="w-full min-h-[44px] px-3.5 py-2.5 bg-[#0B0E14] border border-white/12 rounded-lg font-telemetry text-sm text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:border-[#00F0FF] focus:ring-2 focus:ring-[#00F0FF]/20 transition-all"
                />
              </div>

              <div className="pt-3 border-t border-white/[0.08] flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setChallengeTarget(null)}
                  className="px-5 min-h-[44px] border border-white/15 text-[#94A3B8] hover:text-[#F8FAFC] hover:border-white/30 font-display text-sm font-semibold uppercase rounded-lg transition-colors cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={submittingChallenge}
                  className="px-6 min-h-[44px] bg-[#00F0FF] text-[#0A0C10] font-display text-sm font-bold uppercase rounded-lg hover:shadow-[0_0_20px_rgba(0,240,255,0.45)] disabled:opacity-50 inline-flex items-center gap-2 transition-all cursor-pointer"
                >
                  <span>{submittingChallenge ? 'Mengirim...' : 'Kirim Tantangan'}</span>
                  {!submittingChallenge && <ArrowRight className="w-4 h-4" />}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* TEAM & MATCHUP INSPECTOR MODAL */}
      {inspectScrim && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0A0C10]/85 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-xl bg-[#1A202C] border border-white/15 rounded-[8px] overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 bg-[#12161F] border-b border-white/[0.08]">
              <h3 className="font-display text-xl font-bold uppercase text-[#F8FAFC]">
                Detail Tim Matchup · {inspectScrim.game}
              </h3>
              <button
                type="button"
                onClick={() => setInspectScrim(null)}
                className="p-1 text-[#94A3B8] hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 grid grid-cols-1 sm:grid-cols-2 gap-6">
              <div className="p-4 bg-[#0A0C10] border border-white/[0.08] rounded-[6px] space-y-3">
                <div className="font-telemetry text-[10px] uppercase text-[#00F0FF]">HOST TIM A</div>
                <div className="flex items-center gap-3">
                  <TeamAvatar name={inspectScrim.hostTeamName} logo={inspectScrim.hostTeamLogo} />
                  <div className="font-display text-lg font-bold uppercase text-[#F8FAFC] truncate">
                    {inspectScrim.hostTeamName}
                  </div>
                </div>
                <div>
                  <div className="font-telemetry text-[11px] uppercase text-[#94A3B8]">
                    Kontak Kapten Tim
                  </div>
                  <div className="mt-1 font-telemetry text-xs text-[#F8FAFC]">
                    {inspectScrim.hostCaptainContact || (
                      <span className="text-[#94A3B8]">Terlindungi (Khusus Tim Terkait &amp; Caster)</span>
                    )}
                  </div>
                </div>
                {(inspectScrim.hostRosterCore.length > 0 || inspectScrim.hostRosterSub.length > 0) && (
                  <div className="pt-2 border-t border-white/[0.06]">
                    <div className="font-telemetry text-[11px] uppercase text-[#94A3B8]">
                      Roster
                    </div>
                    <ul className="mt-1 space-y-1 font-telemetry text-xs text-[#F8FAFC]">
                      {inspectScrim.hostRosterCore.map((p) => (
                        <li key={p}>· {p}</li>
                      ))}
                      {inspectScrim.hostRosterSub.map((p) => (
                        <li key={`sub-${p}`} className="text-[#94A3B8]">
                          · SUB: {p}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              <div className="p-4 bg-[#0A0C10] border border-white/[0.08] rounded-[6px] space-y-3">
                <div className="font-telemetry text-[10px] uppercase text-[#FF2E5B]">
                  PENANTANG TIM B
                </div>
                <div className="flex items-center gap-3">
                  <TeamAvatar
                    name={inspectScrim.challengerTeamName || '?'}
                    logo={inspectScrim.challengerTeamLogo}
                  />
                  <div className="font-display text-lg font-bold uppercase text-[#F8FAFC] truncate">
                    {inspectScrim.challengerTeamName || 'OPEN SLOT'}
                  </div>
                </div>
                <div>
                  <div className="font-telemetry text-[11px] uppercase text-[#94A3B8]">
                    Kontak Kapten Tim
                  </div>
                  <div className="mt-1 font-telemetry text-xs text-[#F8FAFC]">
                    {inspectScrim.challengerTeamName ? (
                      inspectScrim.challengerCaptainContact || (
                        <span className="text-[#94A3B8]">Terlindungi (Khusus Tim Terkait &amp; Caster)</span>
                      )
                    ) : (
                      <span className="text-[#94A3B8]">Menunggu tim penantang</span>
                    )}
                  </div>
                </div>
                {(inspectScrim.challengerRosterCore.length > 0 ||
                  inspectScrim.challengerRosterSub.length > 0) && (
                  <div className="pt-2 border-t border-white/[0.06]">
                    <div className="font-telemetry text-[11px] uppercase text-[#94A3B8]">
                      Roster
                    </div>
                    <ul className="mt-1 space-y-1 font-telemetry text-xs text-[#F8FAFC]">
                      {inspectScrim.challengerRosterCore.map((p) => (
                        <li key={p}>· {p}</li>
                      ))}
                      {inspectScrim.challengerRosterSub.map((p) => (
                        <li key={`sub-${p}`} className="text-[#94A3B8]">
                          · SUB: {p}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
      {/* CASTER RESCHEDULE MODAL */}
      {rescheduleTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0A0C10]/85 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md bg-[#12161F] border border-white/15 rounded-[6px] overflow-hidden">
            <div className="px-5 py-4 bg-[#0A0C10] border-b border-white/[0.08] flex items-center justify-between">
              <div>
                <div className="font-telemetry text-[10px] font-bold uppercase tracking-[0.1em] text-amber-300">
                  CASTER RESCHEDULE PROPOSAL
                </div>
                <h3 className="font-display text-lg font-bold uppercase text-[#F8FAFC]">
                  Ajukan Jadwal Ulang Scrim
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setRescheduleTarget(null)}
                className="p-1 text-[#94A3B8] hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleRescheduleSubmit} className="p-5 space-y-4">
              <div className="p-3 bg-[#0A0C10] border border-white/[0.08] rounded-[4px] font-telemetry text-xs">
                <div className="text-[#F8FAFC] font-bold">
                  {rescheduleTarget.hostTeamName} VS {rescheduleTarget.challengerTeamName || 'OPEN'}
                </div>
                <div className="text-[#94A3B8] mt-0.5">
                  Jadwal Saat Ini: {rescheduleTarget.date} · {rescheduleTarget.timeSlot}
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-telemetry text-[11px] uppercase text-[#94A3B8] mb-1">
                    Tanggal Baru
                  </label>
                  <ModernDatePicker
                    compact
                    value={rescheduleDate}
                    ariaLabel="Tanggal Baru Reschedule"
                    onChange={(nextIso) => setRescheduleDate(nextIso)}
                  />
                </div>
                <div>
                  <label className="block font-telemetry text-[11px] uppercase text-[#94A3B8] mb-1">
                    Slot Jam Baru
                  </label>
                  <select
                    value={rescheduleTimeSlot}
                    onChange={(e) => setRescheduleTimeSlot(e.target.value)}
                    className="w-full px-3 py-2 bg-[#0A0C10] border border-white/15 rounded-[4px] font-telemetry text-sm text-[#F8FAFC] focus:outline-none focus:border-[#00F0FF]"
                  >
                    {TIME_SLOTS.map((slot) => (
                      <option key={slot} value={slot}>
                        {slot}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-telemetry text-[11px] uppercase text-[#94A3B8] mb-1">
                  Alasan / Catatan Reschedule (Opsional)
                </label>
                <textarea
                  rows={2}
                  maxLength={240}
                  value={rescheduleReason}
                  onChange={(e) => setRescheduleReason(e.target.value)}
                  placeholder="Contoh: Bentrok dengan jadwal siaran turnamen lain..."
                  className="w-full px-3 py-2 bg-[#0A0C10] border border-white/15 rounded-[4px] text-xs text-[#F8FAFC] focus:outline-none focus:border-[#00F0FF]"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setRescheduleTarget(null)}
                  className="px-4 py-2 border border-white/15 text-[#94A3B8] hover:text-white font-telemetry text-xs uppercase rounded-[4px] cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={submittingReschedule}
                  className="px-5 py-2 bg-amber-400 text-[#0A0C10] font-display text-sm font-bold uppercase rounded-[4px] hover:brightness-110 disabled:opacity-50 cursor-pointer"
                >
                  {submittingReschedule ? 'Mengirim...' : 'Kirim Usulan Reschedule'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* TEAM REFUND MODAL (WHEN SCRIM IS REJECTED) */}
      {refundTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0A0C10]/85 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md bg-[#12161F] border border-white/15 rounded-[6px] overflow-hidden">
            <div className="px-5 py-4 bg-[#0A0C10] border-b border-white/[0.08] flex items-center justify-between">
              <div>
                <div className="font-telemetry text-[10px] font-bold uppercase tracking-[0.1em] text-[#FF2E5B]">
                  TEAM REFUND REQUEST
                </div>
                <h3 className="font-display text-lg font-bold uppercase text-[#F8FAFC]">
                  Ajukan Refund Dana Scrim
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setRefundTarget(null)}
                className="p-1 text-[#94A3B8] hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleRefundSubmit} className="p-5 space-y-4">
              <div className="p-3 bg-[#0A0C10] border border-[#FF2E5B]/35 rounded-[4px] font-telemetry text-xs space-y-1">
                <div className="text-[#F8FAFC] font-bold">
                  {refundTarget.hostTeamName} VS {refundTarget.challengerTeamName || 'OPEN'}
                </div>
                <div className="text-[#CCFF00] font-bold">
                  Nominal Refund: {formatRupiah(refundTarget.splitCostPerTeam)}
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-telemetry text-[11px] uppercase text-[#94A3B8] mb-1">
                    Bank / E-Wallet
                  </label>
                  <select
                    value={refundBank}
                    onChange={(e) => setRefundBank(e.target.value)}
                    className="w-full px-3 py-2 bg-[#0A0C10] border border-white/15 rounded-[4px] font-telemetry text-sm text-[#F8FAFC] focus:outline-none focus:border-[#00F0FF]"
                  >
                    {['BCA', 'BRI', 'BNI', 'Mandiri', 'GoPay', 'OVO', 'DANA', 'ShopeePay'].map(
                      (b) => (
                        <option key={b} value={b}>
                          {b}
                        </option>
                      )
                    )}
                  </select>
                </div>
                <div>
                  <label className="block font-telemetry text-[11px] uppercase text-[#94A3B8] mb-1">
                    No. Rekening / E-Wallet
                  </label>
                  <input
                    type="text"
                    required
                    minLength={6}
                    value={refundAccountNumber}
                    onChange={(e) => setRefundAccountNumber(e.target.value)}
                    placeholder="Contoh: 081234567890"
                    className="w-full px-3 py-2 bg-[#0A0C10] border border-white/15 rounded-[4px] font-telemetry text-sm text-[#F8FAFC] focus:outline-none focus:border-[#00F0FF]"
                  />
                </div>
              </div>
              <div>
                <label className="block font-telemetry text-[11px] uppercase text-[#94A3B8] mb-1">
                  Nama Pemilik Rekening
                </label>
                <input
                  type="text"
                  required
                  value={refundAccountName}
                  onChange={(e) => setRefundAccountName(e.target.value)}
                  placeholder="Nama sesuai rekening"
                  className="w-full px-3 py-2 bg-[#0A0C10] border border-white/15 rounded-[4px] text-sm text-[#F8FAFC] focus:outline-none focus:border-[#00F0FF]"
                />
              </div>
              <div>
                <label className="block font-telemetry text-[11px] uppercase text-[#94A3B8] mb-1">
                  Catatan Refund (Opsional)
                </label>
                <input
                  type="text"
                  maxLength={240}
                  value={refundReason}
                  onChange={(e) => setRefundReason(e.target.value)}
                  className="w-full px-3 py-2 bg-[#0A0C10] border border-white/15 rounded-[4px] text-xs text-[#F8FAFC] focus:outline-none focus:border-[#00F0FF]"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setRefundTarget(null)}
                  className="px-4 py-2 border border-white/15 text-[#94A3B8] hover:text-white font-telemetry text-xs uppercase rounded-[4px] cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={submittingRefund}
                  className="px-5 py-2 bg-[#FF2E5B] text-white font-display text-sm font-bold uppercase rounded-[4px] hover:brightness-110 disabled:opacity-50 cursor-pointer"
                >
                  {submittingRefund ? 'Memproses...' : 'Kirim Pengajuan Refund'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* TEAM SPLIT-BILL INVOICE CHECKOUT MODAL */}
      {checkoutTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0A0C10]/85 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg max-h-[92vh] overflow-y-auto bg-[#12161F] border border-white/15 rounded-[6px]">
            <div className="sticky top-0 z-10 px-5 py-4 bg-[#0A0C10] border-b border-white/[0.08] flex items-center justify-between">
              <div>
                <div className="font-telemetry text-[10px] font-bold uppercase tracking-[0.1em] text-[#00F0FF]">
                  INVOICE {checkoutTarget.payment.invoiceNumber}
                </div>
                <h3 className="font-display text-lg font-bold uppercase text-[#F8FAFC]">
                  Pembayaran Split-Bill Scrim
                </h3>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    generateInvoicePdf(checkoutTarget.payment);
                    onNotify(`Invoice ${checkoutTarget.payment.invoiceNumber}.pdf berhasil diunduh.`);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-[#CCFF00] text-[#0A0C10] hover:brightness-110 font-telemetry text-[10px] font-bold uppercase rounded-[4px] cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  PDF
                </button>
                <button
                  type="button"
                  onClick={() => setCheckoutTarget(null)}
                  className="p-1 text-[#94A3B8] hover:text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="p-5 space-y-4">
              <div className="p-3.5 bg-[#0A0C10] border border-white/[0.08] rounded-[4px] space-y-2 font-telemetry text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-[#94A3B8]">Pembayar</span>
                  <span className="font-bold text-[#F8FAFC]">{checkoutTarget.payment.payerName}</span>
                </div>

                {(() => {
                  const totalCasterRate = checkoutTarget.scrim.casterRate || 0;
                  const casterHalf = Math.round(totalCasterRate / 2);
                  const totalLobbyFee = checkoutTarget.scrim.platformFee || 0;
                  const platformHalf = Math.max(
                    0,
                    checkoutTarget.scrim.splitCostPerTeam - casterHalf
                  );
                  const lobbyFull = computeLobbyFeeBreakdown(totalLobbyFee, scrimSettings);
                  const lobbyHalf = computeLobbyFeeBreakdown(platformHalf, scrimSettings);
                  return (
                    <div className="pt-2 border-t border-white/[0.06] space-y-3 text-[11px]">
                      <div className="text-[#00F0FF] font-bold uppercase tracking-[0.06em]">
                        Rincian Detail Lobby Fee &amp; Harga Caster
                      </div>

                      {/* Caster Pricing Section */}
                      <div className="p-2.5 bg-[#12161F] border border-white/[0.06] rounded-[4px] space-y-1">
                        <div className="flex items-center justify-between text-[#F8FAFC] font-semibold">
                          <span>Harga Shoutcaster ({checkoutTarget.scrim.casterName})</span>
                          <span className="tabular-nums text-[#94A3B8]">
                            100%: {formatRupiah(totalCasterRate)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-[#E2E2E8]">
                          <span>Porsi Split-Bill Tim (50%)</span>
                          <span className="font-bold text-[#CCFF00] tabular-nums">
                            {formatRupiah(casterHalf)}
                          </span>
                        </div>
                      </div>

                      {/* Lobby Fee Section */}
                      <div className="p-2.5 bg-[#12161F] border border-white/[0.06] rounded-[4px] space-y-1">
                        <div className="flex items-center justify-between text-[#F8FAFC] font-semibold">
                          <span>Lobby Fee ({checkoutTarget.scrim.game})</span>
                          <span className="tabular-nums text-[#94A3B8]">
                            100%: {formatRupiah(totalLobbyFee)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-[#94A3B8]">
                          <span>· Platform Fee (Sesi {formatRupiah(lobbyFull.platformFee)})</span>
                          <span className="text-[#F8FAFC] tabular-nums">
                            50%: {formatRupiah(lobbyHalf.platformFee)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-[#94A3B8]">
                          <span>· Reward Event (Sesi {formatRupiah(lobbyFull.rewardEvent)})</span>
                          <span className="text-[#F8FAFC] tabular-nums">
                            50%: {formatRupiah(lobbyHalf.rewardEvent)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-[#94A3B8]">
                          <span>
                            · Reward Top Leaderboard (Sesi {formatRupiah(lobbyFull.rewardTopLeaderboard)})
                          </span>
                          <span className="text-[#F8FAFC] tabular-nums">
                            50%: {formatRupiah(lobbyHalf.rewardTopLeaderboard)}
                          </span>
                        </div>
                        <div className="pt-1 border-t border-white/[0.06] flex items-center justify-between text-[#E2E2E8]">
                          <span>Porsi Lobby Fee Tim (50%)</span>
                          <span className="font-bold text-[#00F0FF] tabular-nums">
                            {formatRupiah(platformHalf)}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center justify-between text-[#F8FAFC] font-semibold">
                        <span>Subtotal Split-Bill Tim (50% Caster + 50% Lobby Fee)</span>
                        <span className="tabular-nums">
                          {formatRupiah(checkoutTarget.scrim.splitCostPerTeam)}
                        </span>
                      </div>
                    </div>
                  );
                })()}

                {checkoutTarget.payment.gatewayFee ? (
                  <div className="flex items-center justify-between text-[11px] text-[#94A3B8]">
                    <span>Biaya Payment Gateway / MDR</span>
                    <span>+{formatRupiah(checkoutTarget.payment.gatewayFee)}</span>
                  </div>
                ) : null}
                <div className="pt-2 border-t border-white/[0.08] flex items-center justify-between">
                  <span className="text-[#94A3B8]">Total Tagihan</span>
                  <span className="font-display text-lg font-bold text-[#CCFF00] tabular-nums">
                    {formatRupiah(checkoutTarget.payment.amount)}
                  </span>
                </div>
              </div>

              {checkoutTarget.payment.status === 'REJECTED' && checkoutTarget.payment.validationNote && (
                <div className="p-2.5 bg-[#FF2E5B]/12 border border-[#FF2E5B]/50 rounded-[4px] font-telemetry text-xs text-[#FFDADB]">
                  Catatan Penolakan Admin: {checkoutTarget.payment.validationNote}
                </div>
              )}

              {/* 2-Mode Checkout Tabs */}
              <div className="grid grid-cols-2 bg-[#0A0C10] border border-white/10 rounded-[4px] p-1 gap-1">
                <button
                  type="button"
                  onClick={() => setPayCheckoutTab('GATEWAY')}
                  className={`inline-flex items-center justify-center gap-1.5 py-2 rounded-[3px] font-telemetry text-[11px] font-bold uppercase cursor-pointer ${
                    payCheckoutTab === 'GATEWAY'
                      ? 'bg-[#00F0FF] text-[#0A0C10]'
                      : 'text-[#94A3B8] hover:text-white'
                  }`}
                >
                  <QrCode className="w-3.5 h-3.5" />
                  QRIS Dinamis / VA
                </button>
                <button
                  type="button"
                  onClick={() => setPayCheckoutTab('MANUAL')}
                  className={`inline-flex items-center justify-center gap-1.5 py-2 rounded-[3px] font-telemetry text-[11px] font-bold uppercase cursor-pointer ${
                    payCheckoutTab === 'MANUAL'
                      ? 'bg-[#CCFF00] text-[#0A0C10]'
                      : 'text-[#94A3B8] hover:text-white'
                  }`}
                >
                  <Upload className="w-3.5 h-3.5" />
                  Transfer Manual + Bukti
                </button>
              </div>

              {payCheckoutTab === 'GATEWAY' ? (
                <div className="space-y-3.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {GATEWAY_CHANNEL_OPTIONS.map((ch) => (
                      <button
                        key={ch.value}
                        type="button"
                        onClick={() => setPayGatewayChannel(ch.value)}
                        className={`p-2.5 text-left rounded-[4px] border transition-colors cursor-pointer ${
                          payGatewayChannel === ch.value
                            ? 'border-[#00F0FF] bg-[#00F0FF]/12 text-[#F8FAFC]'
                            : 'border-white/10 bg-[#0A0C10] text-[#94A3B8] hover:border-white/25'
                        }`}
                      >
                        <div className="font-telemetry text-xs font-bold">{ch.label}</div>
                        <div className="font-telemetry text-[10px] text-[#CCFF00]">{ch.feeNote}</div>
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    disabled={payCreatingGateway}
                    onClick={handleScrimGenerateGateway}
                    className="w-full min-h-[40px] bg-[#00F0FF] text-[#0A0C10] font-display text-xs sm:text-sm font-bold uppercase rounded-[4px] hover:brightness-110 disabled:opacity-50 cursor-pointer"
                  >
                    {payCreatingGateway
                      ? 'Menerbitkan Kode Gateway...'
                      : checkoutTarget.payment.gatewayOrderId
                        ? 'Perbarui Channel / Regenerate QRIS & VA'
                        : 'Generate QRIS Dinamis / Nomor VA'}
                  </button>

                  {checkoutTarget.payment.gatewayOrderId && (
                    <div className="p-3.5 bg-[#0A0C10] border border-[#00F0FF]/35 rounded-[4px] space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 font-telemetry text-[11px]">
                        <span className="text-[#94A3B8]">
                          Order: <strong className="text-[#00F0FF]">{checkoutTarget.payment.gatewayOrderId}</strong>
                        </span>
                        <span className="text-[#CCFF00] font-bold tabular-nums">
                          {formatRupiah(checkoutTarget.payment.amount)}
                        </span>
                      </div>

                      {checkoutTarget.payment.qrPayload && payQrDataUrl && (
                        <div className="flex flex-col sm:flex-row items-center gap-3.5">
                          <img
                            src={payQrDataUrl}
                            alt={`QRIS ${checkoutTarget.payment.invoiceNumber}`}
                            className="w-36 h-36 rounded-[4px] bg-white p-1.5 shrink-0"
                          />
                          <div className="text-xs text-[#CBD5E1] space-y-1">
                            <div className="font-telemetry text-[11px] font-bold uppercase text-[#00F0FF]">
                              QRIS Dinamis BI-SNAP
                            </div>
                            <p>
                              Nominal terkunci otomatis sebesar{' '}
                              <strong className="text-[#CCFF00]">
                                {formatRupiah(checkoutTarget.payment.amount)}
                              </strong>
                              .
                            </p>
                          </div>
                        </div>
                      )}

                      {checkoutTarget.payment.vaNumber && (
                        <div className="p-3 bg-[#12161F] border border-white/10 rounded-[4px] flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="font-telemetry text-[10px] uppercase text-[#94A3B8]">
                              {formatPaymentMethodLabel(checkoutTarget.payment.paymentMethod)}
                            </div>
                            <div className="font-telemetry text-base font-bold tracking-[0.06em] text-[#F8FAFC] tabular-nums">
                              {checkoutTarget.payment.vaNumber}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleScrimCopyVa(checkoutTarget.payment.vaNumber || '')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-[#00F0FF]/50 text-[#00F0FF] font-telemetry text-[11px] font-bold uppercase rounded-[4px] cursor-pointer"
                          >
                            {payCopiedVa ? (
                              <>
                                <Check className="w-3.5 h-3.5" /> Tersalin
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" /> Salin VA
                              </>
                            )}
                          </button>
                        </div>
                      )}

                      <button
                        type="button"
                        disabled={paySimulatingSandbox}
                        onClick={handleScrimSimulateSandbox}
                        className="w-full min-h-[42px] inline-flex items-center justify-center gap-1.5 bg-[#CCFF00] text-[#0A0C10] font-display text-xs sm:text-sm font-bold uppercase rounded-[4px] hover:brightness-110 disabled:opacity-50 cursor-pointer"
                      >
                        <Zap className="w-4 h-4" />
                        {paySimulatingSandbox
                          ? 'Memproses Settlement...'
                          : 'Simulasikan Bayar Lunas (Sandbox Webhook)'}
                      </button>
                    </div>
                  )}

                  {payError && (
                    <div className="p-2.5 bg-[#FF2E5B]/15 border border-[#FF2E5B] rounded-[4px] font-telemetry text-xs text-[#FFDADB]">
                      {payError}
                    </div>
                  )}
                </div>
              ) : (
                <form onSubmit={handleCheckoutSubmit} className="space-y-4">
                  <div className="p-2.5 bg-[#00F0FF]/[0.06] border border-[#00F0FF]/25 rounded-[4px] font-telemetry text-[11px] text-[#00F0FF]">
                    Escrow ORDAL: QRIS / BCA 8810-2026-88 / Mandiri 131-0020-2688 / E-Wallet 0812-8800-2026
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-telemetry text-[11px] uppercase text-[#94A3B8] mb-1">
                        Metode Pembayaran
                      </label>
                      <select
                        value={payMethod}
                        onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                        className="w-full px-3 py-2 bg-[#0A0C10] border border-white/15 rounded-[4px] font-telemetry text-xs text-[#F8FAFC] focus:outline-none focus:border-[#00F0FF]"
                      >
                        {PAYMENT_METHOD_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-telemetry text-[11px] uppercase text-[#94A3B8] mb-1">
                        Kode Referensi / No. Transaksi *
                      </label>
                      <input
                        type="text"
                        required
                        minLength={4}
                        value={payReference}
                        onChange={(e) => setPayReference(e.target.value)}
                        placeholder="Contoh: QRIS-8821-ORDAL"
                        className="w-full px-3 py-2 bg-[#0A0C10] border border-white/15 rounded-[4px] font-telemetry text-xs text-[#F8FAFC] focus:outline-none focus:border-[#00F0FF]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-telemetry text-[11px] uppercase text-[#94A3B8] mb-1">
                        Catatan (Opsional)
                      </label>
                      <input
                        type="text"
                        maxLength={240}
                        value={payProofNote}
                        onChange={(e) => setPayProofNote(e.target.value)}
                        placeholder="Misal: Transfer a.n. Kapten"
                        className="w-full px-3 py-2 bg-[#0A0C10] border border-white/15 rounded-[4px] text-xs text-[#F8FAFC] focus:outline-none focus:border-[#00F0FF]"
                      />
                    </div>
                    <div>
                      <label className="block font-telemetry text-[11px] uppercase text-[#94A3B8] mb-1">
                        Bukti Transfer (Opsional)
                      </label>
                      <label className="w-full min-h-[36px] px-3 py-2 bg-[#0A0C10] border border-white/15 hover:border-[#00F0FF] rounded-[4px] flex items-center justify-center gap-1.5 font-telemetry text-xs text-[#F8FAFC] cursor-pointer">
                        <Upload className="w-3.5 h-3.5 text-[#00F0FF]" />
                        <span className="truncate">{payProofImage ? 'Ganti Foto' : 'Upload PNG/JPG'}</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={(e) => readImageFile(e.target.files?.[0], setPayProofImage)}
                          className="hidden"
                        />
                      </label>
                    </div>
                  </div>

                  {payError && (
                    <div className="p-2.5 bg-[#FF2E5B]/15 border border-[#FF2E5B] rounded-[4px] font-telemetry text-xs text-[#FFDADB]">
                      {payError}
                    </div>
                  )}

                  <div className="flex items-center justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setCheckoutTarget(null)}
                      className="px-4 py-2 border border-white/15 text-[#94A3B8] hover:text-white font-telemetry text-xs uppercase rounded-[4px] cursor-pointer"
                    >
                      Batal
                    </button>
                    <button
                      type="submit"
                      disabled={submittingPay}
                      className="px-5 py-2 bg-[#00F0FF] text-[#0A0C10] font-display text-sm font-bold uppercase rounded-[4px] hover:brightness-110 disabled:opacity-50 cursor-pointer"
                    >
                      {submittingPay ? 'Mengirim...' : 'Kirim Konfirmasi Bayar'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {/* JADWAL CASTER CALENDAR MODAL */}
      <CasterScheduleModal
        open={casterScheduleOpen}
        onClose={() => setCasterScheduleOpen(false)}
        casters={casters}
        scrims={scrims}
        hideCasterRate={!isAdminRole}
        onBookWithCaster={(casterId, pickedDate) => {
          setSelectedCasterId(casterId);
          setDate(pickedDate);
          setCasterScheduleOpen(false);
          setShowBookingForm(true);
          onNotify(`Tanggal ${pickedDate} & caster terpilih siap di Form Booking Scrim.`);
        }}
      />
    </section>
  );
};
