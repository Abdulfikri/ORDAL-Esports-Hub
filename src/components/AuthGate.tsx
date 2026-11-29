import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  Mic,
  RefreshCw,
  Send,
  Shield,
  ShieldCheck,
  UserCog,
  UserPlus,
  Users,
} from 'lucide-react';
import { api } from '../api';
import type { AuthUser, ScrimGame, UserRole } from '../types';
import { OrdalWordmark } from './BrandAssets';
import { SCRIM_GAMES } from './ScrimArena';
import { TURNSTILE_SITE_KEY, TurnstileWidget } from './TurnstileWidget';

export interface TeamAuthPrefill {
  teamName?: string;
  teamTag?: string;
  captainIgn?: string;
  captainContact?: string;
}

type PortalRoleOption = 'TEAM' | 'CASTER' | 'LEAGUE_OPS' | 'ADMIN';
type AuthMethodOption = 'password' | 'magic-link';

interface AuthGateProps {
  requestedRole?: UserRole;
  adminOnly?: boolean;
  initialMode?: 'login' | 'register';
  prefillTeam?: TeamAuthPrefill;
  onSuccess: (user: AuthUser, idleTimeoutMs?: number) => void;
  onOpenAdminPage?: () => void;
  onOpenStandardLogin?: () => void;
  onBackToSite: () => void;
}

function toPortalRole(role?: UserRole, adminOnly?: boolean): PortalRoleOption {
  if (adminOnly || role === 'SUPER_ADMIN') return 'ADMIN';
  if (role === 'CASTER') return 'CASTER';
  if (role === 'LEAGUE_OPS') return 'LEAGUE_OPS';
  return 'TEAM';
}

function evaluatePasswordStrength(pw: string): {
  label: string;
  score: number;
  toneClass: string;
  barClass: string;
} {
  let score = 0;
  if (pw.length >= 8) score += 1;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score += 1;
  if (/\d/.test(pw)) score += 1;
  if (/[^A-Za-z0-9]/.test(pw) || pw.length >= 12) score += 1;

  if (score <= 1) {
    return {
      label: 'Lemah',
      score,
      toneClass: 'text-[#FF2E5B]',
      barClass: 'bg-[#FF2E5B]',
    };
  }
  if (score === 2) {
    return {
      label: 'Cukup',
      score,
      toneClass: 'text-[#FACC15]',
      barClass: 'bg-[#FACC15]',
    };
  }
  if (score === 3) {
    return {
      label: 'Kuat',
      score,
      toneClass: 'text-[#00F0FF]',
      barClass: 'bg-[#00F0FF]',
    };
  }
  return {
    label: 'Sangat Kuat',
    score,
    toneClass: 'text-[#22C55E]',
    barClass: 'bg-[#22C55E]',
  };
}

const GoogleMark: React.FC = () => (
  <svg aria-hidden="true" viewBox="0 0 24 24" className="w-4 h-4 shrink-0">
    <path
      fill="#4285F4"
      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
    />
    <path
      fill="#34A853"
      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
    />
    <path
      fill="#FBBC05"
      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
    />
    <path
      fill="#EA4335"
      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
    />
  </svg>
);

export const AuthGate: React.FC<AuthGateProps> = ({
  requestedRole,
  adminOnly = false,
  initialMode = 'login',
  prefillTeam,
  onSuccess,
  onOpenAdminPage,
  onOpenStandardLogin,
  onBackToSite,
}) => {
  const [portalRole, setPortalRole] = useState<PortalRoleOption>(() =>
    toPortalRole(requestedRole, adminOnly)
  );
  const [mode, setMode] = useState<'login' | 'register'>(initialMode);
  const [authMethod, setAuthMethod] = useState<AuthMethodOption>('password');

  // Credentials
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [captchaToken, setCaptchaToken] = useState('');
  const [captchaResetSignal, setCaptchaResetSignal] = useState(0);

  // Team Registration onboarding fields
  const [teamName, setTeamName] = useState(prefillTeam?.teamName || '');
  const [teamTag, setTeamTag] = useState(prefillTeam?.teamTag || '');
  const [captainIgn, setCaptainIgn] = useState(prefillTeam?.captainIgn || '');
  const [captainContact, setCaptainContact] = useState(prefillTeam?.captainContact || '');
  const [primaryGame, setPrimaryGame] = useState<ScrimGame>('POINT BLANK');

  // Sub-flows: email verification, forgot password, magic link sent, cross-device magic link confirm
  const [verificationPendingEmail, setVerificationPendingEmail] = useState<string | null>(null);
  const [forgotPasswordMode, setForgotPasswordMode] = useState(false);
  const [magicLinkSentEmail, setMagicLinkSentEmail] = useState<string | null>(null);
  const [pendingMagicConfirm, setPendingMagicConfirm] = useState<boolean>(() =>
    api.isPendingMagicEmailLink() && !api.getStoredMagicLinkEmail()
  );

  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    setPortalRole(toPortalRole(requestedRole, adminOnly));
  }, [requestedRole, adminOnly]);

  useEffect(() => {
    if (!prefillTeam) return;
    if (prefillTeam.teamName) setTeamName(prefillTeam.teamName);
    if (prefillTeam.teamTag) setTeamTag(prefillTeam.teamTag);
    if (prefillTeam.captainIgn) setCaptainIgn(prefillTeam.captainIgn);
    if (prefillTeam.captainContact) setCaptainContact(prefillTeam.captainContact);
  }, [prefillTeam]);

  const expectedPortalUserRole: UserRole | undefined =
    portalRole === 'ADMIN'
      ? 'SUPER_ADMIN'
      : portalRole === 'CASTER'
        ? 'CASTER'
        : portalRole === 'LEAGUE_OPS'
          ? 'LEAGUE_OPS'
          : mode === 'register'
            ? 'TEAM'
            : undefined;

  const buildTeamOnboardingPayload = () => {
    if (portalRole !== 'TEAM') return undefined;
    if (!teamName.trim()) return undefined;
    return {
      teamName: teamName.trim(),
      teamTag: teamTag.trim() || 'TEAM',
      captainIgn: captainIgn.trim() || teamName.trim(),
      captainContact: captainContact.trim(),
      primaryGame,
    };
  };

  const resetMessages = () => {
    setError('');
    setNotice('');
  };

  const resetSensitiveFields = () => {
    setPassword('');
    setConfirmPassword('');
    setShowPassword(false);
    setMagicLinkSentEmail(null);
    resetMessages();
  };

  const handleGoogleLogin = async () => {
    resetMessages();
    if (mode === 'register' && portalRole === 'TEAM') {
      if (!teamName.trim() || !teamTag.trim() || !captainIgn.trim()) {
        setError('Lengkapi Nama Tim, Tag Tim, dan IGN Kapten sebelum melanjutkan.');
        return;
      }
    }
    setSubmitting(true);
    try {
      const onboarding =
        mode === 'register' && portalRole === 'TEAM' ? buildTeamOnboardingPayload() : undefined;
      const res = await api.authGoogleLogin(onboarding, expectedPortalUserRole);
      onSuccess(res.user, res.idleTimeoutMs);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Login dengan Google dibatalkan atau gagal. Silakan coba kembali.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleEmailPasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    if (TURNSTILE_SITE_KEY && !captchaToken) {
      setError('Selesaikan verifikasi keamanan anti-bot terlebih dahulu.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.authEmailPasswordLogin(
        email,
        password,
        undefined,
        expectedPortalUserRole
      );
      if (res.emailVerificationRequired) {
        setVerificationPendingEmail(res.email || email.trim().toLowerCase());
        setNotice(
          'Email akun Anda belum terverifikasi. Cek inbox/spam untuk mengklik tautan verifikasi.'
        );
        return;
      }
      if (res.user) {
        onSuccess(res.user, res.idleTimeoutMs);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal masuk dengan Email & Password.');
      if (TURNSTILE_SITE_KEY) {
        setCaptchaToken('');
        setCaptchaResetSignal((prev) => prev + 1);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleEmailPasswordRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();

    if (portalRole === 'TEAM' && (!teamName.trim() || !teamTag.trim() || !captainIgn.trim())) {
      setError('Lengkapi Nama Tim, Tag Tim, dan IGN Kapten sebelum mendaftar.');
      return;
    }
    if (password.length < 8) {
      setError('Password minimal 8 karakter demi keamanan akun Anda.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Konfirmasi password tidak cocok.');
      return;
    }
    if (TURNSTILE_SITE_KEY && !captchaToken) {
      setError('Selesaikan verifikasi keamanan anti-bot terlebih dahulu.');
      return;
    }

    setSubmitting(true);
    try {
      const onboarding = portalRole === 'TEAM' ? buildTeamOnboardingPayload() : undefined;
      const res = await api.authEmailPasswordRegister({
        email,
        password,
        displayName: portalRole === 'TEAM' ? teamName.trim().toUpperCase() : undefined,
        onboardingTeam: onboarding,
        expectedRole: expectedPortalUserRole,
      });
      if (res.emailVerificationRequired) {
        setVerificationPendingEmail(res.email);
        setNotice(
          `Tautan verifikasi telah dikirim ke ${res.email}. Klik tautan di email Anda lalu tekan tombol verifikasi di bawah.`
        );
        return;
      }
      if (res.user) {
        onSuccess(res.user, res.idleTimeoutMs);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registrasi dengan Email & Password gagal.');
      if (TURNSTILE_SITE_KEY) {
        setCaptchaToken('');
        setCaptchaResetSignal((prev) => prev + 1);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSendMagicLink = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    if (mode === 'register' && portalRole === 'TEAM') {
      if (!teamName.trim() || !teamTag.trim() || !captainIgn.trim()) {
        setError(
          'Lengkapi Nama Tim, Tag Tim, dan IGN Kapten sebelum mengirim tautan pendaftaran.'
        );
        return;
      }
    }
    if (TURNSTILE_SITE_KEY && !captchaToken) {
      setError('Selesaikan verifikasi keamanan anti-bot terlebih dahulu.');
      return;
    }
    setSubmitting(true);
    try {
      const onboarding =
        mode === 'register' && portalRole === 'TEAM' ? buildTeamOnboardingPayload() : undefined;
      await api.authSendMagicLoginLink(email, onboarding, expectedPortalUserRole);
      const sentTo = email.trim().toLowerCase();
      setMagicLinkSentEmail(sentTo);
      setNotice(
        `Tautan masuk sekali klik telah dikirim ke ${sentTo}. Buka inbox/spam email Anda dan klik tautannya.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengirim tautan login email.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCompleteCrossDeviceMagicLink = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    setSubmitting(true);
    try {
      const res = await api.authCompleteMagicEmailLink(
        email,
        undefined,
        adminOnly ? 'SUPER_ADMIN' : undefined
      );
      setPendingMagicConfirm(false);
      onSuccess(res.user, res.idleTimeoutMs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Tautan login tidak valid atau kedaluwarsa.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyEmailNow = async () => {
    resetMessages();
    setSubmitting(true);
    try {
      const onboarding = portalRole === 'TEAM' ? buildTeamOnboardingPayload() : undefined;
      const res = await api.authVerifyAndCompleteEmailLogin(onboarding, expectedPortalUserRole);
      setVerificationPendingEmail(null);
      onSuccess(res.user, res.idleTimeoutMs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memeriksa status verifikasi email.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendVerification = async () => {
    resetMessages();
    setSubmitting(true);
    try {
      await api.authResendVerificationEmail();
      setNotice(`Email verifikasi baru telah dikirim ulang ke ${verificationPendingEmail}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengirim ulang email verifikasi.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelUnverifiedAccount = async () => {
    setVerificationPendingEmail(null);
    resetSensitiveFields();
    try {
      await api.authLogout();
    } catch {
      // ignore cleanup errors
    }
  };

  const handleSendPasswordReset = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    setSubmitting(true);
    try {
      await api.authSendPasswordReset(email);
      setNotice(
        `Jika alamat ${email.trim().toLowerCase()} terdaftar untuk login Email & Password, tautan atur ulang password telah dikirim ke inbox/spam Anda.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengirim email reset password.');
    } finally {
      setSubmitting(false);
    }
  };

  const roleInfo = adminOnly
    ? {
        title: 'Halaman Login Khusus Admin',
        hint: 'Akses terisolasi untuk Super Admin ORDAL Esports Hub. Tim, Caster, dan League Ops masuk melalui portal terpisah.',
        inviteNote:
          'Hanya email dengan otorisasi Super Admin yang dapat masuk di halaman ini. Akun undangan baru dapat langsung login lewat Google, Link Email, atau membuat password di tab Aktivasi Undangan.',
      }
    : portalRole === 'TEAM'
      ? {
          title: 'Portal Tim & Squad',
          hint: 'Masuk atau daftar akun tim untuk ikut turnamen, Scrim Arena, dan terima notifikasi pendaftaran.',
          inviteNote: '',
        }
      : portalRole === 'CASTER'
        ? {
            title: 'Portal Shoutcaster',
            hint: 'Masuk dengan Email & Password, Link Email, atau Google menggunakan email Caster yang terdaftar.',
            inviteNote:
              'Khusus email Shoutcaster yang sudah didaftarkan Super Admin. Login pertama via Google atau Link Email langsung mengaktifkan akun tanpa perlu membuat password.',
          }
        : {
            title: 'Portal League Ops',
            hint: 'Masuk dengan Email & Password, Link Email, atau Google menggunakan akun Operator League Ops.',
            inviteNote:
              'Khusus email Operator League Ops yang telah diundang Super Admin. Login pertama via Google atau Link Email langsung mengaktifkan akun.',
          };

  const pwStrength = evaluatePasswordStrength(password);

  return (
    <div className="min-h-screen bg-[#0A0C10] text-[#F8FAFC] ordal-tactical-grid flex flex-col justify-center py-8 px-4">
      <div className="max-w-xl w-full mx-auto space-y-5">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={onBackToSite}
            className="inline-flex items-center gap-2 font-telemetry text-xs font-semibold uppercase tracking-[0.08em] text-[#94A3B8] hover:text-[#00F0FF] cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            Kembali ke Website
          </button>
          <OrdalWordmark height={32} />
        </div>

        <div
          className={`bg-[#12161F] rounded-[8px] overflow-hidden shadow-2xl border ${
            adminOnly ? 'border-[#FF2E5B]/35' : 'border-white/[0.08]'
          }`}
        >
          {/* Header + Role Switcher */}
          <div className="px-6 py-5 border-b border-white/[0.08] bg-[#0A0C10]/70 space-y-4">
            <div>
              <div
                className={`inline-flex items-center gap-1.5 font-telemetry text-[11px] font-bold uppercase tracking-[0.1em] ${
                  adminOnly ? 'text-[#FF2E5B]' : 'text-[#00F0FF]'
                }`}
              >
                {adminOnly && <Shield className="w-3.5 h-3.5" />}
                {roleInfo.title}
              </div>
              <h1 className="mt-1 font-display text-2xl sm:text-3xl font-bold uppercase text-[#F8FAFC]">
                {pendingMagicConfirm
                  ? 'Konfirmasi Email Masuk'
                  : verificationPendingEmail
                    ? 'Verifikasi Email Akun'
                    : forgotPasswordMode
                      ? 'Reset Password Akun'
                      : adminOnly
                        ? mode === 'login'
                          ? 'Masuk ke Admin Dashboard'
                          : 'Aktivasi Undangan Super Admin'
                        : mode === 'login'
                          ? 'Masuk ke Portal ORDAL'
                          : portalRole === 'TEAM'
                            ? 'Buat Akun Tim Baru'
                            : 'Aktivasi Akun Undangan'}
              </h1>
              <p className="mt-1 text-xs text-[#94A3B8]">{roleInfo.hint}</p>
            </div>

            {!adminOnly && !pendingMagicConfirm && !verificationPendingEmail && !forgotPasswordMode && (
              <div
                role="tablist"
                aria-label="Pilih Peran Login"
                className="grid grid-cols-3 gap-2 pt-1"
              >
                {(
                  [
                    { id: 'TEAM', label: 'Tim / Squad', icon: Users },
                    { id: 'CASTER', label: 'Caster', icon: Mic },
                    { id: 'LEAGUE_OPS', label: 'League Ops', icon: UserCog },
                  ] as const
                ).map((item) => {
                  const Icon = item.icon;
                  const active = portalRole === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => {
                        setPortalRole(item.id);
                        resetSensitiveFields();
                      }}
                      className={`min-h-[40px] px-2.5 py-2 rounded-[4px] border font-telemetry text-[11px] font-bold uppercase tracking-[0.06em] flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#00F0FF]/15 border-[#00F0FF] text-[#00F0FF]'
                          : 'bg-[#0A0C10] border-white/10 text-[#94A3B8] hover:text-[#F8FAFC] hover:border-white/25'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Login vs Register/Activate Tabs */}
          {!pendingMagicConfirm && !verificationPendingEmail && !forgotPasswordMode && (
            <div
              role="tablist"
              aria-label="Pilih Mode Autentikasi"
              className="grid grid-cols-2 border-b border-white/[0.08] font-telemetry text-xs font-bold uppercase tracking-[0.08em]"
            >
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'login'}
                onClick={() => {
                  setMode('login');
                  resetSensitiveFields();
                }}
                className={`py-3.5 inline-flex items-center justify-center gap-2 cursor-pointer transition-colors ${
                  mode === 'login'
                    ? 'bg-[#00F0FF]/12 text-[#00F0FF] border-b-2 border-[#00F0FF]'
                    : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                }`}
              >
                <KeyRound className="w-4 h-4" />
                Masuk Akun
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'register'}
                onClick={() => {
                  setMode('register');
                  resetSensitiveFields();
                }}
                className={`py-3.5 inline-flex items-center justify-center gap-2 cursor-pointer transition-colors ${
                  mode === 'register'
                    ? 'bg-[#CCFF00]/12 text-[#CCFF00] border-b-2 border-[#CCFF00]'
                    : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                }`}
              >
                <UserPlus className="w-4 h-4" />
                {portalRole === 'TEAM' ? 'Daftar Tim Baru' : 'Aktivasi Undangan'}
              </button>
            </div>
          )}

          <div className="p-6 space-y-5">
            {error && (
              <div
                role="alert"
                className="p-3 bg-[#FF2E5B]/15 border border-[#FF2E5B] rounded-[4px] font-telemetry text-xs text-[#FFDADB] leading-relaxed"
              >
                {error}
              </div>
            )}

            {notice && (
              <div
                role="status"
                className="p-3 bg-[#00F0FF]/10 border border-[#00F0FF]/50 rounded-[4px] font-telemetry text-xs text-[#E2E8F0] leading-relaxed"
              >
                {notice}
              </div>
            )}

            {/* Sub-flow 1: Cross-device Magic Link Email Confirmation */}
            {pendingMagicConfirm ? (
              <form onSubmit={handleCompleteCrossDeviceMagicLink} className="space-y-4">
                <p className="text-xs text-[#CBD5E1] leading-relaxed">
                  Tautan masuk dibuka dari perangkat atau browser baru. Masukkan kembali alamat
                  email yang Anda gunakan untuk menyelesaikan login.
                </p>
                <div>
                  <label
                    htmlFor="auth-magic-confirm-email"
                    className="block font-telemetry text-[11px] uppercase tracking-[0.08em] text-[#94A3B8] mb-1"
                  >
                    Email Akun
                  </label>
                  <input
                    id="auth-magic-confirm-email"
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="nama@email.com"
                    className="w-full px-3 py-2.5 bg-[#0A0C10] border border-white/15 rounded-[4px] font-telemetry text-sm text-[#F8FAFC] focus:outline-none focus:border-[#00F0FF]"
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="submit"
                    disabled={submitting}
                    className="flex-1 min-h-[44px] px-4 bg-[#00F0FF] text-[#0A0C10] font-display text-sm font-bold uppercase rounded-[4px] disabled:opacity-50 cursor-pointer"
                  >
                    {submitting ? 'Memverifikasi Tautan...' : 'Konfirmasi & Masuk'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPendingMagicConfirm(false);
                      window.history.replaceState(null, '', adminOnly ? '/admin' : '/login');
                      resetMessages();
                    }}
                    className="px-4 min-h-[44px] border border-white/15 text-[#94A3B8] hover:text-[#F8FAFC] font-telemetry text-xs uppercase rounded-[4px] cursor-pointer"
                  >
                    Batal
                  </button>
                </div>
              </form>
            ) : verificationPendingEmail ? (
              /* Sub-flow 2: Email Verification Pending */
              <div className="space-y-4">
                <div className="p-4 bg-[#0A0C10] border border-[#00F0FF]/35 rounded-[6px] space-y-2">
                  <div className="flex items-center gap-2 font-telemetry text-xs font-bold uppercase text-[#00F0FF]">
                    <Mail className="w-4 h-4" />
                    Menunggu Verifikasi: {verificationPendingEmail}
                  </div>
                  <p className="text-xs text-[#CBD5E1] leading-relaxed">
                    Demi keamanan akun, klik tautan verifikasi yang kami kirim ke email di atas
                    (periksa juga folder Spam/Promosi), lalu tekan tombol konfirmasi di bawah.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleVerifyEmailNow}
                  className="w-full min-h-[46px] px-4 bg-[#CCFF00] text-[#0A0C10] font-display text-sm font-bold uppercase tracking-[0.05em] rounded-[4px] disabled:opacity-50 cursor-pointer flex items-center justify-center gap-2"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {submitting ? 'Memeriksa Status...' : 'Saya Sudah Verifikasi Email → Masuk'}
                </button>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleResendVerification}
                    className="min-h-[40px] px-3 bg-white/[0.04] hover:bg-white/[0.08] border border-white/15 text-[#F8FAFC] font-telemetry text-[11px] font-bold uppercase rounded-[4px] disabled:opacity-50 cursor-pointer inline-flex items-center justify-center gap-1.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5 text-[#00F0FF]" />
                    Kirim Ulang Email
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCancelUnverifiedAccount()}
                    className="min-h-[40px] px-3 border border-white/15 text-[#94A3B8] hover:text-[#F8FAFC] font-telemetry text-[11px] font-bold uppercase rounded-[4px] cursor-pointer"
                  >
                    Ganti Akun
                  </button>
                </div>
              </div>
            ) : forgotPasswordMode ? (
              /* Sub-flow 3: Password Reset */
              <form onSubmit={handleSendPasswordReset} className="space-y-4">
                <p className="text-xs text-[#CBD5E1] leading-relaxed">
                  Masukkan alamat email akun Email &amp; Password Anda. Kami akan mengirimkan
                  tautan untuk mengatur ulang password.
                </p>
                <div>
                  <label
                    htmlFor="auth-reset-email"
                    className="block font-telemetry text-[11px] uppercase tracking-[0.08em] text-[#94A3B8] mb-1"
                  >
                    Email Terdaftar
                  </label>
                  <input
                    id="auth-reset-email"
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="nama@email.com"
                    className="w-full px-3 py-2.5 bg-[#0A0C10] border border-white/15 rounded-[4px] font-telemetry text-sm text-[#F8FAFC] focus:outline-none focus:border-[#00F0FF]"
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="submit"
                    disabled={submitting}
                    className="flex-1 min-h-[44px] px-4 bg-[#00F0FF] text-[#0A0C10] font-display text-sm font-bold uppercase rounded-[4px] disabled:opacity-50 cursor-pointer"
                  >
                    {submitting ? 'Mengirim...' : 'Kirim Link Reset Password'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setForgotPasswordMode(false);
                      resetMessages();
                    }}
                    className="px-4 min-h-[44px] border border-white/15 text-[#94A3B8] hover:text-[#F8FAFC] font-telemetry text-xs uppercase rounded-[4px] cursor-pointer"
                  >
                    Kembali
                  </button>
                </div>
              </form>
            ) : (
              /* Main Login / Register Flows */
              <>
                {roleInfo.inviteNote && (
                  <div className="p-3 bg-[#0A0C10] border border-white/[0.08] rounded-[4px] flex items-start gap-2.5">
                    <ShieldCheck className="w-4 h-4 text-[#00F0FF] shrink-0 mt-0.5" />
                    <p className="text-xs text-[#CBD5E1] leading-relaxed">{roleInfo.inviteNote}</p>
                  </div>
                )}

                {/* Team Onboarding Identity Fields (when registering as TEAM) */}
                {mode === 'register' && portalRole === 'TEAM' && (
                  <div className="space-y-3 py-4 border-y border-white/[0.08]">
                    <div className="font-telemetry text-[11px] font-bold uppercase tracking-[0.08em] text-[#CCFF00]">
                      Identitas Tim Baru
                    </div>
                    <div className="grid grid-cols-3 gap-3">
                      <div className="col-span-2">
                        <label
                          htmlFor="auth-team-name"
                          className="block font-telemetry text-[11px] uppercase tracking-[0.08em] text-[#94A3B8] mb-1"
                        >
                          Nama Tim *
                        </label>
                        <input
                          id="auth-team-name"
                          type="text"
                          required
                          value={teamName}
                          onChange={(e) => setTeamName(e.target.value)}
                          placeholder="FALCON STRIKE"
                          className="w-full px-3 py-2.5 bg-[#0A0C10] border border-white/15 rounded-[4px] font-telemetry text-sm text-[#F8FAFC] focus:outline-none focus:border-[#00F0FF]"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="auth-team-tag"
                          className="block font-telemetry text-[11px] uppercase tracking-[0.08em] text-[#94A3B8] mb-1"
                        >
                          Tag *
                        </label>
                        <input
                          id="auth-team-tag"
                          type="text"
                          required
                          maxLength={5}
                          value={teamTag}
                          onChange={(e) => setTeamTag(e.target.value.toUpperCase())}
                          placeholder="FLCN"
                          className="w-full px-3 py-2.5 bg-[#0A0C10] border border-white/15 rounded-[4px] font-telemetry text-sm uppercase text-[#F8FAFC] focus:outline-none focus:border-[#00F0FF]"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label
                          htmlFor="auth-captain-ign"
                          className="block font-telemetry text-[11px] uppercase tracking-[0.08em] text-[#94A3B8] mb-1"
                        >
                          IGN Kapten *
                        </label>
                        <input
                          id="auth-captain-ign"
                          type="text"
                          required
                          value={captainIgn}
                          onChange={(e) => setCaptainIgn(e.target.value)}
                          placeholder="FLCN_Ardi#01"
                          className="w-full px-3 py-2.5 bg-[#0A0C10] border border-white/15 rounded-[4px] font-telemetry text-sm text-[#F8FAFC] focus:outline-none focus:border-[#00F0FF]"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="auth-primary-game"
                          className="block font-telemetry text-[11px] uppercase tracking-[0.08em] text-[#94A3B8] mb-1"
                        >
                          Game Utama
                        </label>
                        <select
                          id="auth-primary-game"
                          value={primaryGame}
                          onChange={(e) => setPrimaryGame(e.target.value as ScrimGame)}
                          className="w-full px-3 py-2.5 bg-[#0A0C10] border border-white/15 rounded-[4px] font-telemetry text-sm text-[#F8FAFC] focus:outline-none focus:border-[#00F0FF]"
                        >
                          {SCRIM_GAMES.map((g) => (
                            <option key={g} value={g}>
                              {g}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="auth-captain-contact"
                        className="block font-telemetry text-[11px] uppercase tracking-[0.08em] text-[#94A3B8] mb-1"
                      >
                        Kontak Kapten (WhatsApp / Discord)
                      </label>
                      <input
                        id="auth-captain-contact"
                        type="text"
                        value={captainContact}
                        onChange={(e) => setCaptainContact(e.target.value)}
                        placeholder="WA: 0812-xxxx / Discord: ardi#99"
                        className="w-full px-3 py-2.5 bg-[#0A0C10] border border-white/15 rounded-[4px] font-telemetry text-sm text-[#F8FAFC] focus:outline-none focus:border-[#00F0FF]"
                      />
                    </div>
                  </div>
                )}

                {/* Credential Method Selector: Email & Password vs Magic Email Link */}
                <div
                  role="tablist"
                  aria-label="Pilih Metode Kredensial"
                  className="grid grid-cols-2 gap-2 p-1 bg-[#0A0C10] border border-white/[0.08] rounded-[4px]"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={authMethod === 'password'}
                    onClick={() => {
                      setAuthMethod('password');
                      setMagicLinkSentEmail(null);
                      resetMessages();
                    }}
                    className={`min-h-[42px] px-3 rounded-[3px] font-telemetry text-[11px] font-bold uppercase flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      authMethod === 'password'
                        ? 'bg-[#1A202C] text-[#00F0FF] border border-[#00F0FF]/40'
                        : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                    }`}
                  >
                    <Lock className="w-3.5 h-3.5" />
                    Email &amp; Password
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={authMethod === 'magic-link'}
                    onClick={() => {
                      setAuthMethod('magic-link');
                      setMagicLinkSentEmail(null);
                      resetMessages();
                    }}
                    className={`min-h-[42px] px-3 rounded-[3px] font-telemetry text-[11px] font-bold uppercase flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      authMethod === 'magic-link'
                        ? 'bg-[#1A202C] text-[#CCFF00] border border-[#CCFF00]/40'
                        : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                    }`}
                  >
                    <Send className="w-3.5 h-3.5" />
                    Link Email
                  </button>
                </div>

                {authMethod === 'password' ? (
                  <form
                    onSubmit={
                      mode === 'login' ? handleEmailPasswordLogin : handleEmailPasswordRegister
                    }
                    className="space-y-3.5"
                  >
                    <div>
                      <label
                        htmlFor="auth-email-input"
                        className="block font-telemetry text-[11px] uppercase tracking-[0.08em] text-[#94A3B8] mb-1"
                      >
                        Alamat Email
                      </label>
                      <input
                        id="auth-email-input"
                        type="email"
                        required
                        autoComplete="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder={
                          portalRole === 'CASTER'
                            ? 'caster@ordal.gg'
                            : portalRole === 'LEAGUE_OPS'
                              ? 'ops@ordal.gg'
                              : portalRole === 'ADMIN'
                                ? 'admin@ordal.gg'
                                : 'kapten@tim.gg'
                        }
                        className="w-full px-3 py-2.5 bg-[#0A0C10] border border-white/15 rounded-[4px] font-telemetry text-sm text-[#F8FAFC] focus:outline-none focus:border-[#00F0FF]"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label
                          htmlFor="auth-password-input"
                          className="block font-telemetry text-[11px] uppercase tracking-[0.08em] text-[#94A3B8]"
                        >
                          Password {mode === 'register' && '(Min. 8 karakter)'}
                        </label>
                        {mode === 'login' && (
                          <button
                            type="button"
                            onClick={() => {
                              setForgotPasswordMode(true);
                              resetMessages();
                            }}
                            className="font-telemetry text-[11px] text-[#00F0FF] hover:underline cursor-pointer"
                          >
                            Lupa Password?
                          </button>
                        )}
                      </div>
                      <div className="relative">
                        <input
                          id="auth-password-input"
                          type={showPassword ? 'text' : 'password'}
                          required
                          minLength={mode === 'register' ? 8 : undefined}
                          autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="••••••••"
                          className="w-full pl-3 pr-12 py-2.5 bg-[#0A0C10] border border-white/15 rounded-[4px] font-telemetry text-sm text-[#F8FAFC] focus:outline-none focus:border-[#00F0FF]"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((prev) => !prev)}
                          aria-label={showPassword ? 'Sembunyikan password' : 'Lihat password'}
                          aria-pressed={showPassword}
                          className="absolute right-0.5 top-1/2 -translate-y-1/2 min-h-[42px] min-w-[42px] flex items-center justify-center text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
                        >
                          {showPassword ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>

                    {mode === 'register' && (
                      <div className="space-y-2">
                        <label
                          htmlFor="auth-confirm-password-input"
                          className="block font-telemetry text-[11px] uppercase tracking-[0.08em] text-[#94A3B8]"
                        >
                          Konfirmasi Password
                        </label>
                        <input
                          id="auth-confirm-password-input"
                          type={showPassword ? 'text' : 'password'}
                          required
                          minLength={8}
                          autoComplete="new-password"
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          placeholder="••••••••"
                          aria-invalid={
                            confirmPassword.length > 0 && password !== confirmPassword
                          }
                          className="w-full px-3 py-2.5 bg-[#0A0C10] border border-white/15 rounded-[4px] font-telemetry text-sm text-[#F8FAFC] focus:outline-none focus:border-[#00F0FF]"
                        />
                        {(password.length > 0 || confirmPassword.length > 0) && (
                          <div className="space-y-1.5 pt-0.5">
                            {password.length > 0 && (
                              <div className="space-y-1">
                                <div className="flex items-center justify-between font-telemetry text-[10px] uppercase tracking-[0.06em]">
                                  <span className="text-[#94A3B8]">Kekuatan Password</span>
                                  <span className={`font-bold ${pwStrength.toneClass}`}>
                                    {pwStrength.label}
                                  </span>
                                </div>
                                <div className="grid grid-cols-4 gap-1">
                                  {[1, 2, 3, 4].map((step) => (
                                    <div
                                      key={step}
                                      className={`h-1 rounded-[2px] ${
                                        step <= pwStrength.score
                                          ? pwStrength.barClass
                                          : 'bg-white/10'
                                      }`}
                                    />
                                  ))}
                                </div>
                              </div>
                            )}
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-telemetry text-[11px]">
                              <span
                                className={
                                  password.length >= 8 ? 'text-[#22C55E]' : 'text-[#94A3B8]'
                                }
                              >
                                {password.length >= 8
                                  ? '✓ Minimal 8 karakter terpenuhi'
                                  : '• Minimal 8 karakter'}
                              </span>
                              {confirmPassword.length > 0 && (
                                <span
                                  className={
                                    password === confirmPassword
                                      ? 'text-[#22C55E]'
                                      : 'text-[#FF2E5B]'
                                  }
                                >
                                  {password === confirmPassword
                                    ? '✓ Password cocok'
                                    : '✕ Password belum sama'}
                                </span>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    <TurnstileWidget
                      onToken={setCaptchaToken}
                      resetSignal={captchaResetSignal}
                    />

                    <button
                      type="submit"
                      disabled={submitting}
                      className={`w-full min-h-[46px] px-4 font-display text-base font-bold uppercase tracking-[0.05em] rounded-[4px] disabled:opacity-50 cursor-pointer flex items-center justify-center gap-2 ${
                        mode === 'login'
                          ? 'bg-[#00F0FF] text-[#0A0C10] hover:shadow-[0_0_20px_rgba(0,240,255,0.4)]'
                          : 'bg-[#CCFF00] text-[#0A0C10] hover:brightness-110'
                      }`}
                    >
                      <KeyRound className="w-4 h-4" />
                      {submitting
                        ? 'Memproses...'
                        : mode === 'login'
                          ? 'Masuk dengan Email & Password'
                          : portalRole === 'TEAM'
                            ? 'Daftar Tim & Verifikasi Email'
                            : 'Aktivasi Akun dengan Password'}
                    </button>
                  </form>
                ) : (
                  /* Magic Email Link Flow */
                  <form onSubmit={handleSendMagicLink} className="space-y-3.5">
                    {magicLinkSentEmail ? (
                      <div className="p-4 bg-[#0A0C10] border border-[#CCFF00]/35 rounded-[6px] space-y-2">
                        <div className="flex items-center gap-2 font-telemetry text-xs font-bold uppercase text-[#CCFF00]">
                          <Mail className="w-4 h-4" />
                          Tautan Terkirim ke {magicLinkSentEmail}
                        </div>
                        <p className="text-xs text-[#CBD5E1] leading-relaxed">
                          Buka email dari ORDAL Esports Hub (periksa juga folder Spam/Promosi) dan
                          klik tautan satu kali pakai tersebut untuk langsung masuk ke dashboard.
                        </p>
                      </div>
                    ) : (
                      <p className="text-xs text-[#CBD5E1] leading-relaxed">
                        Masuk cepat tanpa mengingat password. Kami akan mengirimkan tautan login
                        satu klik langsung ke email Anda.
                      </p>
                    )}
                    <div>
                      <label
                        htmlFor="auth-magic-email-input"
                        className="block font-telemetry text-[11px] uppercase tracking-[0.08em] text-[#94A3B8] mb-1"
                      >
                        Alamat Email
                      </label>
                      <input
                        id="auth-magic-email-input"
                        type="email"
                        required
                        autoComplete="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder={
                          portalRole === 'CASTER'
                            ? 'caster@ordal.gg'
                            : portalRole === 'LEAGUE_OPS'
                              ? 'ops@ordal.gg'
                              : portalRole === 'ADMIN'
                                ? 'admin@ordal.gg'
                                : 'kapten@tim.gg'
                        }
                        className="w-full px-3 py-2.5 bg-[#0A0C10] border border-white/15 rounded-[4px] font-telemetry text-sm text-[#F8FAFC] focus:outline-none focus:border-[#00F0FF]"
                      />
                    </div>
                    <TurnstileWidget
                      onToken={setCaptchaToken}
                      resetSignal={captchaResetSignal}
                    />
                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full min-h-[46px] px-4 bg-[#CCFF00] text-[#0A0C10] font-display text-base font-bold uppercase tracking-[0.05em] rounded-[4px] hover:brightness-110 disabled:opacity-50 cursor-pointer flex items-center justify-center gap-2"
                    >
                      <Send className="w-4 h-4" />
                      {submitting
                        ? 'Mengirim Tautan...'
                        : magicLinkSentEmail
                          ? 'Kirim Ulang Tautan Login Email'
                          : 'Kirim Link Masuk ke Email'}
                    </button>
                  </form>
                )}

                {/* Divider */}
                <div className="relative py-1 flex items-center">
                  <div className="flex-1 border-t border-white/[0.08]" />
                  <span className="px-3 font-telemetry text-[10px] font-bold uppercase tracking-[0.12em] text-[#64748B]">
                    ATAU
                  </span>
                  <div className="flex-1 border-t border-white/[0.08]" />
                </div>

                {/* Google Sign-In Alternative */}
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleGoogleLogin}
                  className="w-full min-h-[46px] px-4 bg-white/[0.05] hover:bg-white/[0.1] border border-white/20 hover:border-[#00F0FF] text-[#F8FAFC] font-display text-sm font-bold uppercase tracking-[0.05em] rounded-[4px] disabled:opacity-50 cursor-pointer flex items-center justify-center gap-2.5 transition-colors"
                >
                  <GoogleMark />
                  {submitting
                    ? 'Menghubungkan ke Google...'
                    : mode === 'register' && portalRole === 'TEAM'
                      ? 'Daftar Tim dengan Google'
                      : 'Masuk dengan Google'}
                </button>

                <div className="pt-3 border-t border-white/[0.08] space-y-2.5 text-xs text-[#94A3B8]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      {mode === 'login'
                        ? portalRole === 'TEAM'
                          ? 'Belum punya akun tim?'
                          : 'Akun undangan belum dibuat password?'
                        : 'Sudah memiliki akun aktif?'}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setMode(mode === 'login' ? 'register' : 'login');
                        resetSensitiveFields();
                      }}
                      className="font-semibold text-[#00F0FF] hover:underline cursor-pointer"
                    >
                      {mode === 'login'
                        ? portalRole === 'TEAM'
                          ? 'Daftar Tim Baru →'
                          : 'Aktivasi Akun Undangan →'
                        : 'Masuk ke Akun →'}
                    </button>
                  </div>

                  {adminOnly && onOpenStandardLogin && (
                    <div className="pt-2 border-t border-white/[0.06] flex items-center justify-between gap-2">
                      <span>Masuk sebagai Tim, Caster, atau League Ops?</span>
                      <button
                        type="button"
                        onClick={onOpenStandardLogin}
                        className="font-telemetry text-[11px] font-semibold uppercase text-[#CBD5E1] hover:text-[#00F0FF] hover:underline cursor-pointer"
                      >
                        Portal Login Umum →
                      </button>
                    </div>
                  )}

                  {!adminOnly && onOpenAdminPage && (
                    <div className="pt-2 border-t border-white/[0.06] flex items-center justify-between gap-2">
                      <span>Halaman terpisah khusus pengelola:</span>
                      <button
                        type="button"
                        onClick={onOpenAdminPage}
                        className="font-telemetry text-[11px] font-semibold uppercase text-[#FDA4AF] hover:text-[#FF2E5B] hover:underline cursor-pointer"
                      >
                        Halaman Admin →
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
