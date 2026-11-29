import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Crown,
  ExternalLink,
  LayoutDashboard,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCog,
  Users,
} from 'lucide-react';
import { api } from '../api';
import type { AuthUser, OrdalDatabase, UserRole } from '../types';
import { OrdalWordmark } from './BrandAssets';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';

interface SuperAdminPortalProps {
  user: AuthUser;
  db: OrdalDatabase;
  onRefresh: () => Promise<void>;
  onOpenAdminDashboard: (initialTab?: 'overview' | 'casters') => void;
  onBackToSite: () => void;
  onLogout: () => void;
  onNotify: (msg: string) => void;
}

type RoleFilter = 'ALL' | UserRole | 'PENDING_INVITE';

const ROLE_META: Record<
  UserRole,
  {
    label: string;
    badgeClass: string;
  }
> = {
  SUPER_ADMIN: {
    label: 'SUPER ADMIN',
    badgeClass: 'bg-[#FF2E5B]/15 text-[#FF2E5B] border-[#FF2E5B]/45',
  },
  LEAGUE_OPS: {
    label: 'LEAGUE OPS',
    badgeClass: 'bg-[#00F0FF]/15 text-[#00F0FF] border-[#00F0FF]/45',
  },
  CASTER: {
    label: 'CASTER',
    badgeClass: 'bg-[#CCFF00]/15 text-[#CCFF00] border-[#CCFF00]/45',
  },
  TEAM: {
    label: 'TIM / SQUAD',
    badgeClass: 'bg-white/[0.06] text-[#CBD5E1] border-white/15',
  },
};

export const SuperAdminPortal: React.FC<SuperAdminPortalProps> = ({
  user,
  db,
  onRefresh,
  onOpenAdminDashboard,
  onBackToSite,
  onLogout,
  onNotify,
}) => {
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [loadError, setLoadError] = useState('');

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('ALL');

  // Invite / Promote Form State
  const [inviteName, setInviteName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'SUPER_ADMIN' | 'LEAGUE_OPS'>('SUPER_ADMIN');
  const [submittingInvite, setSubmittingInvite] = useState(false);
  const [formError, setFormError] = useState('');
  const [formSuccess, setFormSuccess] = useState('');

  // Row Actions
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AuthUser | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadDirectory = useCallback(async () => {
    setLoadingUsers(true);
    setLoadError('');
    try {
      const res = await api.getAdminUsers();
      setUsers(res.users || []);
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'Gagal memuat daftar pengguna terdaftar.'
      );
    } finally {
      setLoadingUsers(false);
    }
  }, []);

  useEffect(() => {
    void loadDirectory();
  }, [loadDirectory]);

  const counts = useMemo(() => {
    return {
      total: users.length,
      superAdmin: users.filter((u) => u.role === 'SUPER_ADMIN').length,
      leagueOps: users.filter((u) => u.role === 'LEAGUE_OPS').length,
      caster: users.filter((u) => u.role === 'CASTER').length,
      team: users.filter((u) => u.role === 'TEAM').length,
      pending: users.filter((u) => u.isPendingInvite).length,
    };
  }, [users]);

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return [...users]
      .sort((a, b) => {
        const rank = (role: UserRole) =>
          role === 'SUPER_ADMIN' ? 0 : role === 'LEAGUE_OPS' ? 1 : role === 'CASTER' ? 2 : 3;
        const diff = rank(a.role) - rank(b.role);
        if (diff !== 0) return diff;
        return (b.createdAt || '').localeCompare(a.createdAt || '');
      })
      .filter((u) => {
        if (roleFilter === 'PENDING_INVITE') {
          if (!u.isPendingInvite) return false;
        } else if (roleFilter !== 'ALL' && u.role !== roleFilter) {
          return false;
        }
        if (!q) return true;
        return (
          u.displayName.toLowerCase().includes(q) ||
          u.email.toLowerCase().includes(q) ||
          u.id.toLowerCase().includes(q) ||
          u.role.toLowerCase().includes(q) ||
          (u.teamProfile?.teamTag || '').toLowerCase().includes(q) ||
          (u.teamProfile?.captainIgn || '').toLowerCase().includes(q)
        );
      });
  }, [users, searchQuery, roleFilter]);

  const handleInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setFormSuccess('');
    setSubmittingInvite(true);
    try {
      const res = await api.invitePrivilegedUser({
        displayName: inviteName,
        email: inviteEmail,
        role: inviteRole,
      });
      await loadDirectory();
      await onRefresh();
      setInviteName('');
      setInviteEmail('');
      const msg = res.promotedExisting
        ? `Akun ${res.user.email} langsung dipromosikan menjadi ${inviteRole}.`
        : `Undangan ${inviteRole} untuk ${res.user.email} tersimpan. Akun aktif saat masuk dengan Email & Password (Aktivasi Undangan), Link Email, atau Google.`;
      setFormSuccess(msg);
      onNotify(
        res.promotedExisting
          ? `${res.user.email} sekarang menjadi ${inviteRole}.`
          : `Undangan ${inviteRole} dikirim ke ${res.user.email}.`
      );
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Gagal menambahkan akses admin.');
    } finally {
      setSubmittingInvite(false);
    }
  };

  const handleRoleChange = async (
    target: AuthUser,
    nextRole: 'SUPER_ADMIN' | 'LEAGUE_OPS' | 'TEAM'
  ) => {
    if (target.role === nextRole) return;
    setBusyUserId(target.id);
    try {
      await api.updateUserRole(target.id, nextRole);
      await loadDirectory();
      await onRefresh();
      onNotify(
        target.isPendingInvite && nextRole === 'TEAM'
          ? `Undangan ${target.email} dibatalkan.`
          : `Peran ${target.email} diubah menjadi ${nextRole}.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memperbarui peran akun.');
    } finally {
      setBusyUserId(null);
    }
  };

  const handleSyncMarker = async (target: AuthUser) => {
    setBusyUserId(target.id);
    try {
      await api.syncAdminMarker(target.id);
      await loadDirectory();
      onNotify(`Akses admin Firestore untuk ${target.email} berhasil disinkronkan.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menyinkronkan marker admin.');
    } finally {
      setBusyUserId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.deleteRegisteredUser(deleteTarget.id);
      const removedEmail = deleteTarget.email;
      setDeleteTarget(null);
      await loadDirectory();
      await onRefresh();
      onNotify(`Akun/undangan ${removedEmail} berhasil dihapus dari direktori.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menghapus akun.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0A0C10] text-[#F8FAFC] ordal-tactical-grid flex flex-col">
      {/* Top Command Bar */}
      <header className="sticky top-0 z-30 bg-[#0A0C10]/95 backdrop-blur-md border-b border-white/[0.08]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <OrdalWordmark height={28} />
            <div className="hidden sm:flex items-center gap-2 font-telemetry text-xs uppercase tracking-[0.08em]">
              <span className="text-white/25">/</span>
              <span className="inline-flex items-center gap-1.5 text-[#FF2E5B] font-bold">
                <Crown className="w-3.5 h-3.5" />
                Super Admin Portal
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onOpenAdminDashboard('overview')}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 bg-[#00F0FF] text-[#0A0C10] font-display text-xs sm:text-sm font-bold uppercase tracking-[0.05em] rounded-[4px] hover:shadow-[0_0_16px_rgba(0,240,255,0.4)] transition-all cursor-pointer"
            >
              <LayoutDashboard className="w-4 h-4" />
              <span>Admin Dashboard</span>
            </button>
            <button
              type="button"
              onClick={onBackToSite}
              className="hidden sm:inline-flex items-center gap-1.5 min-h-[38px] px-3 border border-white/15 text-[#94A3B8] hover:text-[#F8FAFC] font-telemetry text-xs uppercase rounded-[4px] cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Website</span>
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3 bg-[#FF2E5B]/15 hover:bg-[#FF2E5B]/25 border border-[#FF2E5B]/40 text-[#FDA4AF] font-telemetry text-xs font-bold uppercase rounded-[4px] cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Keluar</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        {/* Hero Overview Banner */}
        <section className="bg-[#12161F] border border-white/[0.08] rounded-[8px] p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="space-y-2 max-w-2xl">
            <div className="inline-flex items-center gap-2 font-telemetry text-[11px] font-bold uppercase tracking-[0.12em] text-[#00F0FF]">
              <ShieldCheck className="w-4 h-4" />
              Pusat Otoritas &amp; Manajemen Akun ORDAL
            </div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold uppercase tracking-[0.02em] text-[#F8FAFC]">
              Direktori Pengguna &amp; Manajemen Akun Admin
            </h1>
            <p className="text-sm text-[#94A3B8] leading-relaxed">
              Kelola seluruh pengguna terdaftar (<strong className="text-[#F8FAFC]">Super Admin</strong>,{' '}
              <strong className="text-[#F8FAFC]">League Ops</strong>,{' '}
              <strong className="text-[#F8FAFC]">Shoutcaster</strong>, dan{' '}
              <strong className="text-[#F8FAFC]">Tim / Squad</strong>) secara terpusat. Masuk sebagai{' '}
              <span className="font-telemetry text-[#00F0FF]">{user.email}</span>.
            </p>
          </div>

          <div className="flex flex-wrap gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => onOpenAdminDashboard('overview')}
              className="inline-flex items-center gap-2 min-h-[42px] px-4 bg-white/[0.05] hover:bg-white/[0.1] border border-[#00F0FF]/40 text-[#00F0FF] font-display text-sm font-bold uppercase tracking-[0.05em] rounded-[4px] cursor-pointer"
            >
              <LayoutDashboard className="w-4 h-4" />
              Buka Operasional Liga &amp; SOC
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </section>

        {/* KPI Cards */}
        <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          <div className="bg-[#12161F] border border-white/[0.08] rounded-[6px] p-4">
            <div className="font-telemetry text-[10px] uppercase tracking-[0.1em] text-[#94A3B8]">
              Total Terdaftar
            </div>
            <div className="mt-1 font-display text-2xl font-bold text-[#F8FAFC] tabular-nums">
              {counts.total}
            </div>
            <div className="mt-0.5 text-[11px] text-[#94A3B8]">
              {counts.pending} menunggu aktivasi
            </div>
          </div>
          <div className="bg-[#12161F] border border-[#FF2E5B]/30 rounded-[6px] p-4">
            <div className="font-telemetry text-[10px] uppercase tracking-[0.1em] text-[#FF2E5B]">
              Super Admin
            </div>
            <div className="mt-1 font-display text-2xl font-bold text-[#F8FAFC] tabular-nums">
              {counts.superAdmin}
            </div>
            <div className="mt-0.5 text-[11px] text-[#94A3B8]">Otoritas penuh</div>
          </div>
          <div className="bg-[#12161F] border border-[#00F0FF]/30 rounded-[6px] p-4">
            <div className="font-telemetry text-[10px] uppercase tracking-[0.1em] text-[#00F0FF]">
              League Ops
            </div>
            <div className="mt-1 font-display text-2xl font-bold text-[#F8FAFC] tabular-nums">
              {counts.leagueOps}
            </div>
            <div className="mt-0.5 text-[11px] text-[#94A3B8]">Operator turnamen</div>
          </div>
          <div className="bg-[#12161F] border border-[#CCFF00]/30 rounded-[6px] p-4">
            <div className="font-telemetry text-[10px] uppercase tracking-[0.1em] text-[#CCFF00]">
              Shoutcaster
            </div>
            <div className="mt-1 font-display text-2xl font-bold text-[#F8FAFC] tabular-nums">
              {counts.caster}
            </div>
            <div className="mt-0.5 text-[11px] text-[#94A3B8]">
              {db.casters.filter((c) => c.status === 'ACTIVE').length} aktif di arena
            </div>
          </div>
          <div className="bg-[#12161F] border border-white/[0.08] rounded-[6px] p-4 col-span-2 sm:col-span-1">
            <div className="font-telemetry text-[10px] uppercase tracking-[0.1em] text-[#94A3B8]">
              Tim / Squad
            </div>
            <div className="mt-1 font-display text-2xl font-bold text-[#F8FAFC] tabular-nums">
              {counts.team}
            </div>
            <div className="mt-0.5 text-[11px] text-[#94A3B8]">
              {db.squads.length} entri turnamen
            </div>
          </div>
        </section>

        {/* Main Workspace: Invite/Promote Admin Form + Full Users Table */}
        <section className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Left Panel: Invite or Promote Super Admin / League Ops */}
          <form
            onSubmit={handleInviteSubmit}
            className="xl:col-span-4 bg-[#12161F] border border-white/[0.08] rounded-[6px] p-5 space-y-4"
          >
            <div>
              <div className="font-telemetry text-[10px] font-bold uppercase tracking-[0.12em] text-[#CCFF00]">
                Tambah / Promosikan Akses
              </div>
              <h2 className="mt-1 font-display text-xl font-bold uppercase text-[#F8FAFC]">
                Undang Akun Admin Baru
              </h2>
              <p className="mt-1 text-xs text-[#94A3B8] leading-relaxed">
                Jika email sudah terdaftar sebagai Tim, perannya langsung dinaikkan. Jika belum,
                undangan aktif otomatis saat login pertama (Email &amp; Password, Link Email, atau Google).
              </p>
            </div>

            <div>
              <label className="block font-telemetry text-[11px] uppercase tracking-[0.08em] text-[#94A3B8] mb-1.5">
                Peran Akses
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setInviteRole('SUPER_ADMIN')}
                  className={`min-h-[40px] px-3 rounded-[4px] border font-telemetry text-[11px] font-bold uppercase flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                    inviteRole === 'SUPER_ADMIN'
                      ? 'bg-[#FF2E5B]/15 border-[#FF2E5B] text-[#FF2E5B]'
                      : 'bg-[#0A0C10] border-white/10 text-[#94A3B8] hover:text-[#F8FAFC]'
                  }`}
                >
                  <Crown className="w-3.5 h-3.5" />
                  Super Admin
                </button>
                <button
                  type="button"
                  onClick={() => setInviteRole('LEAGUE_OPS')}
                  className={`min-h-[40px] px-3 rounded-[4px] border font-telemetry text-[11px] font-bold uppercase flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                    inviteRole === 'LEAGUE_OPS'
                      ? 'bg-[#00F0FF]/15 border-[#00F0FF] text-[#00F0FF]'
                      : 'bg-[#0A0C10] border-white/10 text-[#94A3B8] hover:text-[#F8FAFC]'
                  }`}
                >
                  <UserCog className="w-3.5 h-3.5" />
                  League Ops
                </button>
              </div>
            </div>

            <div>
              <label className="block font-telemetry text-[11px] uppercase tracking-[0.08em] text-[#94A3B8] mb-1.5">
                Nama Lengkap / Label
              </label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={100}
                value={inviteName}
                onChange={(e) => {
                  setInviteName(e.target.value);
                  if (formError) setFormError('');
                }}
                placeholder={inviteRole === 'SUPER_ADMIN' ? 'Admin Operasional Pusat' : 'Operator Liga A'}
                className="w-full px-3.5 py-2.5 bg-[#0A0C10] border border-white/15 rounded-[4px] text-sm text-[#F8FAFC] placeholder:text-[#94A3B8]/50 focus:outline-none focus:border-[#00F0FF]"
              />
            </div>

            <div>
              <label className="block font-telemetry text-[11px] uppercase tracking-[0.08em] text-[#94A3B8] mb-1.5">
                Email Login Akun
              </label>
              <input
                type="email"
                required
                value={inviteEmail}
                onChange={(e) => {
                  setInviteEmail(e.target.value);
                  if (formError) setFormError('');
                }}
                placeholder="admin.baru@ordal.gg"
                className="w-full px-3.5 py-2.5 bg-[#0A0C10] border border-white/15 rounded-[4px] font-telemetry text-sm text-[#F8FAFC] placeholder:text-[#94A3B8]/50 focus:outline-none focus:border-[#00F0FF]"
              />
            </div>

            {inviteRole === 'SUPER_ADMIN' && (
              <div className="p-3 bg-[#FF2E5B]/10 border border-[#FF2E5B]/35 rounded-[4px] flex items-start gap-2 text-xs text-[#FECDD3] leading-relaxed">
                <ShieldAlert className="w-4 h-4 text-[#FF2E5B] shrink-0 mt-0.5" />
                <span>
                  Perhatian: Akun <strong>SUPER_ADMIN</strong> memiliki akses penuh ke keuangan,
                  SOC Security, Audit Log, dan manajemen pengguna.
                </span>
              </div>
            )}

            {formError && (
              <div
                role="alert"
                className="px-3.5 py-2.5 bg-[#FF2E5B]/15 border border-[#FF2E5B] rounded-[4px] text-xs text-[#FFDADB]"
              >
                {formError}
              </div>
            )}

            {formSuccess && (
              <div
                role="status"
                className="px-3.5 py-2.5 bg-[#22C55E]/15 border border-[#22C55E]/50 rounded-[4px] text-xs text-[#BBF7D0]"
              >
                {formSuccess}
              </div>
            )}

            <button
              type="submit"
              disabled={submittingInvite}
              className={`w-full inline-flex items-center justify-center gap-2 min-h-[44px] px-4 font-display text-sm font-bold uppercase tracking-[0.06em] rounded-[4px] cursor-pointer disabled:opacity-50 transition-all ${
                inviteRole === 'SUPER_ADMIN'
                  ? 'bg-[#FF2E5B] text-[#F8FAFC] hover:brightness-110'
                  : 'bg-[#00F0FF] text-[#0A0C10] hover:shadow-[0_0_16px_rgba(0,240,255,0.4)]'
              }`}
            >
              <Plus className="w-4 h-4" />
              {submittingInvite
                ? 'Menyimpan Akses...'
                : inviteRole === 'SUPER_ADMIN'
                  ? 'Tambah / Undang Super Admin'
                  : 'Tambah / Undang League Ops'}
            </button>
          </form>

          {/* Right Panel: Centralized Directory of All Registered Users */}
          <div className="xl:col-span-8 bg-[#12161F] border border-white/[0.08] rounded-[6px] overflow-hidden">
            <div className="p-5 border-b border-white/[0.08] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-xl font-bold uppercase text-[#F8FAFC] flex items-center gap-2">
                    <Users className="w-5 h-5 text-[#00F0FF]" />
                    Daftar Seluruh Pengguna Terdaftar
                  </h2>
                  <p className="text-xs text-[#94A3B8] mt-0.5">
                    Menampilkan {filteredUsers.length} dari {users.length} akun &amp; undangan aktif.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => void loadDirectory()}
                  disabled={loadingUsers}
                  className="inline-flex items-center gap-1.5 min-h-[36px] px-3 bg-[#0A0C10] border border-white/15 hover:border-[#00F0FF] text-xs font-telemetry uppercase text-[#F8FAFC] rounded-[4px] cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 text-[#00F0FF] ${loadingUsers ? 'animate-spin' : ''}`} />
                  Muat Ulang
                </button>
              </div>

              <div className="flex flex-col sm:flex-row gap-3">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Cari nama, email, UID, atau tag tim..."
                    className="w-full pl-9 pr-3 py-2 bg-[#0A0C10] border border-white/15 rounded-[4px] font-telemetry text-xs text-[#F8FAFC] placeholder:text-[#94A3B8]/60 focus:outline-none focus:border-[#00F0FF]"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { id: 'ALL', label: `Semua (${counts.total})` },
                    { id: 'SUPER_ADMIN', label: `Super Admin (${counts.superAdmin})` },
                    { id: 'LEAGUE_OPS', label: `League Ops (${counts.leagueOps})` },
                    { id: 'CASTER', label: `Caster (${counts.caster})` },
                    { id: 'TEAM', label: `Tim (${counts.team})` },
                    { id: 'PENDING_INVITE', label: `Menunggu Aktivasi (${counts.pending})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setRoleFilter(tab.id)}
                    className={`min-h-[34px] px-3 py-1.5 rounded-[4px] border font-telemetry text-[11px] font-bold uppercase tracking-[0.06em] cursor-pointer transition-colors tabular-nums ${
                      roleFilter === tab.id
                        ? 'bg-[#00F0FF]/15 border-[#00F0FF] text-[#00F0FF]'
                        : 'bg-[#0A0C10] border-white/10 text-[#94A3B8] hover:text-[#F8FAFC]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {loadError ? (
              <div className="p-6 text-center space-y-3">
                <p className="text-sm text-[#FDA4AF]">{loadError}</p>
                <button
                  type="button"
                  onClick={() => void loadDirectory()}
                  className="px-4 py-2 bg-[#00F0FF] text-[#0A0C10] font-display text-xs font-bold uppercase rounded-[4px] cursor-pointer"
                >
                  Coba Lagi
                </button>
              </div>
            ) : loadingUsers && users.length === 0 ? (
              <div className="p-10 text-center text-sm text-[#94A3B8]">
                Memuat daftar seluruh pengguna terdaftar...
              </div>
            ) : filteredUsers.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <Shield className="w-8 h-8 text-[#94A3B8]/40 mx-auto" />
                <p className="font-display text-base font-bold uppercase text-[#F8FAFC]">
                  Tidak Ada Pengguna Ditemukan
                </p>
                <p className="text-xs text-[#94A3B8]">
                  Coba ubah filter peran atau kata kunci pencarian.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[680px]">
                  <thead>
                    <tr className="border-b border-white/[0.08] font-telemetry text-[11px] uppercase tracking-[0.08em] text-[#94A3B8] bg-[#0A0C10]/60">
                      <th className="py-3 px-4">Pengguna / Identitas</th>
                      <th className="py-3 px-4">Role &amp; Status</th>
                      <th className="py-3 px-4">Terdaftar</th>
                      <th className="py-3 px-4 text-right">Manajemen Akses</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06] text-sm">
                    {filteredUsers.map((entry) => {
                      const meta = ROLE_META[entry.role];
                      const isSelf = entry.id === user.id;
                      const isProtected = Boolean(entry.isBootstrapAdmin) || isSelf;
                      const isBusy = busyUserId === entry.id;
                      const needsAdminMarkerSync =
                        entry.role === 'SUPER_ADMIN' &&
                        !entry.isPendingInvite &&
                        !entry.hasAdminMarker;

                      return (
                        <tr key={entry.id} className="hover:bg-white/[0.02]">
                          <td className="py-3.5 px-4">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-display text-sm font-bold uppercase text-[#F8FAFC]">
                                {entry.displayName}
                              </span>
                              {entry.teamProfile?.teamTag && (
                                <span className="px-1.5 py-0.5 rounded-[3px] bg-white/[0.06] border border-white/15 font-telemetry text-[10px] font-bold text-[#CCFF00]">
                                  [{entry.teamProfile.teamTag}]
                                </span>
                              )}
                              {entry.isBootstrapAdmin && (
                                <span className="px-1.5 py-0.5 rounded-[3px] bg-[#FF2E5B]/15 border border-[#FF2E5B]/45 font-telemetry text-[10px] font-bold text-[#FF2E5B]">
                                  OWNER UTAMA
                                </span>
                              )}
                              {isSelf && (
                                <span className="px-1.5 py-0.5 rounded-[3px] bg-[#00F0FF]/15 border border-[#00F0FF]/45 font-telemetry text-[10px] font-bold text-[#00F0FF]">
                                  AKUN ANDA
                                </span>
                              )}
                            </div>
                            <div className="font-telemetry text-xs text-[#CBD5E1] mt-0.5">
                              {entry.email}
                            </div>
                            <div className="font-telemetry text-[10px] text-[#64748B] mt-0.5">
                              ID: {entry.id}
                              {entry.teamProfile?.captainIgn
                                ? ` · Kapten: ${entry.teamProfile.captainIgn}`
                                : ''}
                            </div>
                          </td>

                          <td className="py-3.5 px-4">
                            <div className="flex flex-col items-start gap-1.5">
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[3px] border font-telemetry text-[10px] font-bold uppercase ${meta.badgeClass}`}
                              >
                                {meta.label}
                              </span>
                              {entry.isPendingInvite ? (
                                <span className="font-telemetry text-[10px] uppercase text-[#FACC15]">
                                  Menunggu Aktivasi Login
                                </span>
                              ) : entry.role === 'SUPER_ADMIN' ? (
                                entry.hasAdminMarker ? (
                                  <span className="inline-flex items-center gap-1 font-telemetry text-[10px] uppercase text-[#22C55E]">
                                    <CheckCircle2 className="w-3 h-3" />
                                    Admin Marker Aktif
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleSyncMarker(entry)}
                                    className="font-telemetry text-[10px] uppercase text-[#FACC15] hover:underline cursor-pointer"
                                  >
                                    Sinkronkan Marker Admin →
                                  </button>
                                )
                              ) : (
                                <span className="font-telemetry text-[10px] uppercase text-[#64748B]">
                                  Terverifikasi
                                </span>
                              )}
                              {needsAdminMarkerSync && (
                                <span className="text-[10px] text-[#FACC15]">
                                  Klik sinkronkan agar rule Firestore aktif
                                </span>
                              )}
                            </div>
                          </td>

                          <td className="py-3.5 px-4 font-telemetry text-xs text-[#94A3B8] tabular-nums">
                            {entry.createdAt
                              ? new Date(entry.createdAt).toLocaleDateString('id-ID', {
                                  day: '2-digit',
                                  month: 'short',
                                  year: 'numeric',
                                })
                              : '-'}
                          </td>

                          <td className="py-3.5 px-4">
                            <div className="flex items-center justify-end gap-2">
                              {isProtected ? (
                                <span className="font-telemetry text-[10px] uppercase text-[#64748B] px-2 py-1">
                                  Dilindungi
                                </span>
                              ) : entry.role === 'CASTER' ? (
                                <button
                                  type="button"
                                  onClick={() => onOpenAdminDashboard('casters')}
                                  className="px-2.5 py-1.5 bg-white/[0.04] hover:bg-white/[0.08] border border-white/15 text-[#CCFF00] font-telemetry text-[10px] font-bold uppercase rounded-[4px] cursor-pointer"
                                >
                                  Kelola di Admin
                                </button>
                              ) : (
                                <>
                                  <select
                                    aria-label={`Ubah peran untuk ${entry.email}`}
                                    disabled={isBusy}
                                    value={entry.role}
                                    onChange={(e) =>
                                      void handleRoleChange(
                                        entry,
                                        e.target.value as 'SUPER_ADMIN' | 'LEAGUE_OPS' | 'TEAM'
                                      )
                                    }
                                    className="min-h-[38px] px-2.5 py-1.5 bg-[#0A0C10] border border-white/15 focus:border-[#00F0FF] rounded-[4px] font-telemetry text-[11px] font-bold uppercase text-[#F8FAFC] cursor-pointer disabled:opacity-50"
                                  >
                                    <option value="SUPER_ADMIN">SUPER_ADMIN</option>
                                    <option value="LEAGUE_OPS">LEAGUE_OPS</option>
                                    <option value="TEAM">
                                      {entry.isPendingInvite ? 'BATALKAN UNDANGAN' : 'TEAM'}
                                    </option>
                                  </select>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => setDeleteTarget(entry)}
                                    aria-label={`Hapus akun ${entry.email}`}
                                    className="min-h-[38px] min-w-[38px] flex items-center justify-center bg-[#FF2E5B]/10 hover:bg-[#FF2E5B]/20 border border-[#FF2E5B]/35 text-[#FDA4AF] rounded-[4px] cursor-pointer disabled:opacity-50"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      </main>

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        categoryLabel={deleteTarget?.isPendingInvite ? 'Undangan Akun' : 'Profil Pengguna'}
        itemName={deleteTarget ? `${deleteTarget.email} (${deleteTarget.role})` : ''}
        warningText="Tindakan ini akan mencabut akses portal akun tersebut dari direktori pengguna terdaftar dan tidak dapat dibatalkan."
        deleting={deleting}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null);
        }}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
};
