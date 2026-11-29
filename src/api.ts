import type {
  AdminGameAnalyticsResponse,
  AuditIntegrityReport,
  AuditLogEntry,
  AuthLoginResponse,
  AuthLoginSuccess,
  AuthUser,
  BrandSettings,
  CasterWithdrawal,
  GatewayChannel,
  HeroSettings,
  InAppNotification,
  LobbyFeeBreakdown,
  Match,
  NewsArticle,
  OrdalDatabase,
  PaymentMethod,
  PaymentRecord,
  ScrimGame,
  ScrimSession,
  ScrimSettings,
  Shoutcaster,
  SocBlockedIp,
  SocEvent,
  SocEventStatus,
  SocOverviewResponse,
  SocPolicy,
  SocWebhookDispatchResult,
  SocWebhookStatusResponse,
  SocWebhookTestResponse,
  Squad,
  TeamProfile,
  Tournament,
  TwoFactorSetupResponse,
  UserRole,
} from './types';
import {
  blockSocIpInFirestore,
  casterDecisionInFirestore,
  challengeScrimInFirestore,
  completeMagicEmailLinkSignIn,
  createCasterInFirestore,
  createGatewayCheckoutInFirestore,
  createLeagueOpsUserInFirestore,
  createMatchInFirestore,
  createNewsInFirestore,
  createScrimInFirestore,
  createSquadInFirestore,
  createTournamentInFirestore,
  deleteCasterInFirestore,
  deleteLeagueOpsUserInFirestore,
  deleteMatchInFirestore,
  deleteNewsInFirestore,
  deleteNotificationInFirestore,
  deleteRegisteredUserAccountInFirestore,
  deleteScrimInFirestore,
  deleteSquadInFirestore,
  deleteTournamentInFirestore,
  downloadAdminExportFromFirestore,
  generateBracketInFirestore,
  getAdminGameAnalyticsFromFirestore,
  getAdminUsersInFirestore,
  getAuditLogsInFirestore,
  getCurrentAuthSession,
  getFullOrdalState,
  getSocOverviewFromFirestore,
  getStoredMagicLinkEmail,
  invitePrivilegedUserInFirestore,
  isPendingMagicEmailLink,
  markAllNotificationsReadInFirestore,
  markNotificationReadInFirestore,
  payScrimAsAdminInFirestore,
  proposeScrimRescheduleInFirestore,
  recordMirroredSocEventInFirestore,
  recordScrimResultInFirestore,
  registerWithEmailPasswordRole,
  releaseScrimInFirestore,
  requestCasterWithdrawalInFirestore,
  requestScrimRefundInFirestore,
  resendVerificationEmailInFirebase,
  respondScrimRescheduleInFirestore,
  runSocSelfTestInFirestore,
  revokeAllOtherSocSessionsInFirestore,
  seedFirestoreIfEmpty,
  selectScrimChallengerInFirestore,
  sendMagicLoginLinkInFirebase,
  sendPasswordResetInFirebase,
  signInWithEmailPasswordRole,
  signInWithGoogleRole,
  signOutAccount,
  simulateSandboxPaymentInFirestore,
  submitPaymentInFirestore,
  subscribeTeamNotificationsInFirestore,
  subscribeTeamSquadsInFirestore,
  syncAdminMarkerForUserInFirestore,
  unblockSocIpInFirestore,
  updateBrandSettingsInFirestore,
  updateCasterBadgesInFirestore,
  updateCasterInFirestore,
  updateHeroSettingsInFirestore,
  updateMatchInFirestore,
  updateNewsInFirestore,
  updateScrimInFirestore,
  updateScrimSettingsInFirestore,
  updateScrimStreamLinkInFirestore,
  updateSocEventStatusInFirestore,
  updateSocPolicyInFirestore,
  updateSquadInFirestore,
  updateTeamProfileInFirestore,
  updateTournamentInFirestore,
  updateUserRoleInFirestore,
  updateWithdrawalStatusInFirestore,
  validatePaymentInFirestore,
  verifyAndSyncEmailUser,
  type EmailAuthResult,
  type TeamOnboardingPrefillInput,
} from './lib/firestoreStore';
import { auth } from './lib/firebase';

export const LAST_ACTIVITY_KEY = 'ordal_last_activity_at';
export const SESSION_CHANNEL_NAME = 'ordal_session_sync';
export const SESSION_EXPIRED_EVENT = 'ordal:session-expired';

const LEGACY_TOKEN_KEY = 'ordal_auth_token';

let memoryCsrfToken: string | null = null;
let activeSessionFlag = false;

try {
  window.localStorage.removeItem(LEGACY_TOKEN_KEY);
  window.sessionStorage.removeItem(LEGACY_TOKEN_KEY);
} catch {
  // ignore storage errors in restricted iframes
}

export function getClientCsrfToken(): string | null {
  return memoryCsrfToken;
}

export function setClientCsrfToken(token: string | null): void {
  memoryCsrfToken = token;
}

export function markSessionActive(active: boolean): void {
  activeSessionFlag = active;
  if (!active) {
    memoryCsrfToken = null;
    clearLastActivityAt();
  }
}

export function broadcastSessionSync(payload: { type: 'LOGOUT' | 'ACTIVITY'; ts?: number }): void {
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(SESSION_CHANNEL_NAME);
      ch.postMessage(payload);
      ch.close();
    }
  } catch {
    // ignore BroadcastChannel errors in restricted contexts
  }
}

export function getLastActivityAt(): number | null {
  try {
    const raw = window.localStorage.getItem(LAST_ACTIVITY_KEY);
    if (!raw) return null;
    const parsed = Number(raw);
    const now = Date.now();
    return Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, now) : null;
  } catch {
    return null;
  }
}

export function recordLastActivityAt(ts: number = Date.now()): void {
  try {
    const safeTs = Math.min(ts, Date.now());
    window.localStorage.setItem(LAST_ACTIVITY_KEY, String(safeTs));
  } catch {
    // ignore storage errors in restricted iframes
  }
}

export function clearLastActivityAt(): void {
  try {
    window.localStorage.removeItem(LAST_ACTIVITY_KEY);
  } catch {
    // ignore storage errors
  }
}

export function isSessionCurrentlyActive(): boolean {
  return activeSessionFlag;
}

async function getServerAdminHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
  };
  if (auth.currentUser) {
    try {
      const idToken = await auth.currentUser.getIdToken();
      if (idToken) {
        headers.Authorization = `Bearer ${idToken}`;
      }
    } catch {
      // ignore if token unavailable
    }
  }
  return headers;
}

async function fetchSocServerApi<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = await getServerAdminHeaders();
  const res = await fetch(url, {
    ...init,
    credentials: 'include',
    headers: {
      ...headers,
      ...(init?.headers || {}),
    },
  });
  const payload = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(payload?.error || `Server SOC error (HTTP ${res.status}).`);
  }
  return payload;
}

export const api = {
  getState: () => getFullOrdalState(),
  resetState: async (): Promise<OrdalDatabase> => {
    await seedFirestoreIfEmpty();
    return getFullOrdalState();
  },
  updateHeroSettings: (data: Partial<HeroSettings>) => updateHeroSettingsInFirestore(data),
  updateBrandSettings: (data: Partial<BrandSettings>) => updateBrandSettingsInFirestore(data),
  updateScrimSettings: (data: {
    defaultLobbyFee: number;
    lobbyFeeByGame?: Partial<Record<ScrimGame, number>>;
    lobbyFeeBreakdown?: LobbyFeeBreakdown;
    applyToOpenScrims?: boolean;
  }) => updateScrimSettingsInFirestore(data),

  // Firebase Auth (Google, Email/Password, & Email Link) & Role Sessions
  authGoogleLogin: async (
    onboardingTeam?: TeamOnboardingPrefillInput,
    expectedRole?: UserRole
  ): Promise<AuthLoginSuccess> => {
    const user = await signInWithGoogleRole(onboardingTeam, expectedRole);
    setClientCsrfToken('firebase-id-token');
    markSessionActive(true);
    recordLastActivityAt(Date.now());
    return {
      mfaRequired: false,
      user,
      csrfToken: 'firebase-id-token',
      idleTimeoutMs: 30 * 60 * 1000,
    };
  },
  authEmailPasswordLogin: async (
    email: string,
    password: string,
    onboardingTeam?: TeamOnboardingPrefillInput,
    expectedRole?: UserRole
  ): Promise<{
    authenticated: boolean;
    user?: AuthUser;
    emailVerificationRequired?: boolean;
    email?: string;
    idleTimeoutMs: number;
  }> => {
    const res: EmailAuthResult = await signInWithEmailPasswordRole(
      email,
      password,
      onboardingTeam,
      expectedRole
    );
    if (res.user) {
      setClientCsrfToken('firebase-id-token');
      markSessionActive(true);
      recordLastActivityAt(Date.now());
      return {
        authenticated: true,
        user: res.user,
        emailVerificationRequired: false,
        email: res.user.email,
        idleTimeoutMs: 30 * 60 * 1000,
      };
    }
    return {
      authenticated: false,
      emailVerificationRequired: Boolean(res.emailVerificationRequired),
      email: res.email,
      idleTimeoutMs: 30 * 60 * 1000,
    };
  },
  authEmailPasswordRegister: async (data: {
    email: string;
    password: string;
    displayName?: string;
    onboardingTeam?: TeamOnboardingPrefillInput;
    expectedRole?: UserRole;
  }): Promise<{
    authenticated: boolean;
    user?: AuthUser;
    emailVerificationRequired: boolean;
    email: string;
    idleTimeoutMs: number;
  }> => {
    const res = await registerWithEmailPasswordRole(data);
    if (res.user) {
      setClientCsrfToken('firebase-id-token');
      markSessionActive(true);
      recordLastActivityAt(Date.now());
      return {
        authenticated: true,
        user: res.user,
        emailVerificationRequired: false,
        email: res.user.email,
        idleTimeoutMs: 30 * 60 * 1000,
      };
    }
    return {
      authenticated: false,
      emailVerificationRequired: Boolean(res.emailVerificationRequired),
      email: res.email || data.email,
      idleTimeoutMs: 30 * 60 * 1000,
    };
  },
  authResendVerificationEmail: () => resendVerificationEmailInFirebase(),
  authVerifyAndCompleteEmailLogin: async (
    onboardingTeam?: TeamOnboardingPrefillInput,
    expectedRole?: UserRole
  ): Promise<AuthLoginSuccess> => {
    const user = await verifyAndSyncEmailUser(onboardingTeam, expectedRole);
    setClientCsrfToken('firebase-id-token');
    markSessionActive(true);
    recordLastActivityAt(Date.now());
    return {
      mfaRequired: false,
      user,
      csrfToken: 'firebase-id-token',
      idleTimeoutMs: 30 * 60 * 1000,
    };
  },
  authSendPasswordReset: (email: string) => sendPasswordResetInFirebase(email),
  authSendMagicLoginLink: (
    email: string,
    onboardingTeam?: TeamOnboardingPrefillInput,
    expectedRole?: UserRole
  ) => sendMagicLoginLinkInFirebase(email, onboardingTeam, expectedRole),
  isPendingMagicEmailLink: (href?: string) => isPendingMagicEmailLink(href),
  getStoredMagicLinkEmail: () => getStoredMagicLinkEmail(),
  authCompleteMagicEmailLink: async (
    emailOverride?: string,
    href?: string,
    expectedRole?: UserRole
  ): Promise<AuthLoginSuccess> => {
    const user = await completeMagicEmailLinkSignIn(emailOverride, href, expectedRole);
    setClientCsrfToken('firebase-id-token');
    markSessionActive(true);
    recordLastActivityAt(Date.now());
    return {
      mfaRequired: false,
      user,
      csrfToken: 'firebase-id-token',
      idleTimeoutMs: 30 * 60 * 1000,
    };
  },
  authLogin: async (email: string, password: string): Promise<AuthLoginResponse> => {
    const res = await signInWithEmailPasswordRole(email, password);
    if (!res.user) {
      throw new Error('Email akun belum terverifikasi. Silakan periksa email verifikasi Anda.');
    }
    setClientCsrfToken('firebase-id-token');
    markSessionActive(true);
    recordLastActivityAt(Date.now());
    return {
      mfaRequired: false,
      user: res.user,
      csrfToken: 'firebase-id-token',
      idleTimeoutMs: 30 * 60 * 1000,
    };
  },
  authLoginMfa: async (_mfaToken: string, _code: string): Promise<AuthLoginSuccess> => {
    return api.authGoogleLogin();
  },
  setup2fa: async (): Promise<TwoFactorSetupResponse> => {
    throw new Error('Autentikasi 2FA dikelola melalui Akun Google Anda.');
  },
  verifySetup2fa: async (_code: string) => {
    throw new Error('Autentikasi 2FA dikelola melalui Akun Google Anda.');
  },
  disable2fa: async (_password: string, _code: string) => {
    throw new Error('Autentikasi 2FA dikelola melalui Akun Google Anda.');
  },
  authRegisterTeam: async (data: {
    email?: string;
    password?: string;
    teamName: string;
    teamTag: string;
    captainIgn: string;
    captainContact?: string;
    primaryGame?: string;
    captchaToken?: string;
  }) => {
    const res = await api.authGoogleLogin({
      teamName: data.teamName,
      teamTag: data.teamTag,
      captainIgn: data.captainIgn,
      captainContact: data.captainContact,
      primaryGame: (data.primaryGame as ScrimGame) || 'POINT BLANK',
    });
    return { user: res.user, csrfToken: res.csrfToken, idleTimeoutMs: res.idleTimeoutMs };
  },
  authMe: async () => {
    const res = await getCurrentAuthSession();
    if (res.authenticated && res.user) {
      setClientCsrfToken(res.csrfToken || null);
      markSessionActive(true);
    } else {
      markSessionActive(false);
    }
    return {
      ...res,
      adminSetupRequired: false,
      adminEmail: null as string | null,
    };
  },
  authKeepAlive: async () => {
    if (auth.currentUser) {
      await auth.currentUser.getIdToken(true).catch(() => {});
    }
    return {
      ok: Boolean(auth.currentUser),
      lastActivityAt: Date.now(),
      idleTimeoutMs: 30 * 60 * 1000,
      csrfToken: 'firebase-id-token',
    };
  },
  authLogout: async (_csrfOverride?: string | null) => {
    markSessionActive(false);
    await signOutAccount();
    return { ok: true };
  },
  updateTeamProfile: (data: Partial<TeamProfile>) => updateTeamProfileInFirestore(data),

  // Tournaments
  createTournament: (data: Partial<Tournament>) => createTournamentInFirestore(data),
  updateTournament: (id: string, data: Partial<Tournament>) =>
    updateTournamentInFirestore(id, data),
  deleteTournament: (id: string) => deleteTournamentInFirestore(id),
  generateBracket: (id: string) => generateBracketInFirestore(id),

  // Matches
  createMatch: (data: Partial<Match>) => createMatchInFirestore(data),
  updateMatch: (id: string, data: Partial<Match>) => updateMatchInFirestore(id, data),
  deleteMatch: (id: string) => deleteMatchInFirestore(id),

  // Squads
  createSquad: (data: Partial<Squad> & { roster?: string[] | string; captchaToken?: string }) =>
    createSquadInFirestore(data),
  updateSquad: (
    id: string,
    data: Partial<Squad> & { roster?: string[] | string; decisionNote?: string }
  ) => updateSquadInFirestore(id, data),
  deleteSquad: (id: string) => deleteSquadInFirestore(id),

  // Real-time Team Notifications (Firestore)
  subscribeTeamNotifications: (
    uid: string,
    onUpdate: (notifications: InAppNotification[]) => void
  ) => subscribeTeamNotificationsInFirestore(uid, onUpdate),
  subscribeTeamSquads: (
    uid: string,
    onUpdate: (
      squads: Squad[],
      transitions: Array<{ squad: Squad; decision: 'DITERIMA' | 'DITOLAK' }>
    ) => void
  ) => subscribeTeamSquadsInFirestore(uid, onUpdate),
  markNotificationRead: (id: string) => markNotificationReadInFirestore(id),
  markAllNotificationsRead: (ids: string[]) => markAllNotificationsReadInFirestore(ids),
  deleteNotification: (id: string) => deleteNotificationInFirestore(id),

  // News
  createNews: (data: Partial<NewsArticle>) => createNewsInFirestore(data),
  updateNews: (id: string, data: Partial<NewsArticle>) => updateNewsInFirestore(id, data),
  deleteNews: (id: string) => deleteNewsInFirestore(id),

  // Scrim All Game
  createScrim: (data: Partial<ScrimSession>) => createScrimInFirestore(data),
  updateScrim: (id: string, data: Partial<ScrimSession>) => updateScrimInFirestore(id, data),
  deleteScrim: (id: string) => deleteScrimInFirestore(id),
  challengeScrim: (
    id: string,
    data: {
      challengerTeamName: string;
      challengerTeamLogo: string;
      challengerCaptainContact: string;
      challengerRosterCore?: string[];
      challengerRosterSub?: string[];
      note?: string;
    }
  ) => challengeScrimInFirestore(id, data),
  selectScrimChallenger: (
    id: string,
    applicationId: string,
    action: 'SELECT' | 'REJECT' = 'SELECT'
  ) => selectScrimChallengerInFirestore(id, applicationId, action),
  approveScrim: (id: string) => casterDecisionInFirestore(id, 'APPROVED'),
  rejectScrim: (id: string) => casterDecisionInFirestore(id, 'REJECTED'),
  payScrim: (id: string, side: 'host' | 'challenger') => payScrimAsAdminInFirestore(id, side),
  releaseScrim: (id: string) => releaseScrimInFirestore(id),
  casterDecision: (id: string, decision: 'APPROVED' | 'REJECTED') =>
    casterDecisionInFirestore(id, decision),
  proposeScrimReschedule: (
    id: string,
    data: { proposedDate: string; proposedTimeSlot: string; reason?: string }
  ) => proposeScrimRescheduleInFirestore(id, data),
  respondScrimReschedule: (id: string, decision: 'ACCEPTED' | 'DECLINED') =>
    respondScrimRescheduleInFirestore(id, decision),
  requestScrimRefund: (
    id: string,
    data: {
      bankOrWallet: string;
      accountNumber: string;
      accountName: string;
      reason?: string;
    }
  ) => requestScrimRefundInFirestore(id, data),
  recordScrimResult: (id: string, data: { hostScore: number; challengerScore: number }) =>
    recordScrimResultInFirestore(id, data),

  // Shoutcasters
  createCaster: (data: {
    name: string;
    alias?: string;
    email: string;
    password?: string;
    rateCard: number;
    maxMatchesPerDay?: number;
    specialtyGames: ScrimGame[];
    bio?: string;
    status?: 'ACTIVE' | 'INACTIVE';
    isVerified?: boolean;
    isTopCaster?: boolean;
  }) => createCasterInFirestore(data),
  updateCaster: (id: string, data: Partial<Shoutcaster>) => updateCasterInFirestore(id, data),
  deleteCaster: (id: string) => deleteCasterInFirestore(id),
  updateCasterBadges: (id: string, data: { isVerified?: boolean; isTopCaster?: boolean }) =>
    updateCasterBadgesInFirestore(id, data),
  updateScrimStreamLink: (scrimId: string, youtubeStreamUrl: string) =>
    updateScrimStreamLinkInFirestore(scrimId, youtubeStreamUrl),
  requestCasterWithdrawal: (
    casterId: string,
    data: {
      amount: number;
      bankOrWallet: string;
      accountNumber: string;
      accountName: string;
      note?: string;
    }
  ) => requestCasterWithdrawalInFirestore(casterId, data),
  updateWithdrawalStatus: (withdrawalId: string, status: 'PAID' | 'REJECTED') =>
    updateWithdrawalStatusInFirestore(withdrawalId, status),

  // Payments, Invoices & Validation History
  submitPayment: (
    id: string,
    data: {
      paymentMethod: PaymentMethod;
      referenceCode: string;
      proofNote?: string;
      proofImageUrl?: string;
    }
  ) => submitPaymentInFirestore(id, data),
  validatePayment: (
    id: string,
    data: {
      decision: 'APPROVE' | 'REJECT';
      referenceCode?: string;
      validationNote?: string;
      proofImageUrl?: string;
    }
  ) => validatePaymentInFirestore(id, data),
  createGatewayCheckout: (id: string, channel: GatewayChannel) =>
    createGatewayCheckoutInFirestore(id, channel),
  simulateSandboxPayment: (id: string) => simulateSandboxPaymentInFirestore(id),

  // Super Admin Data Export, Analytics & Centralized Accounts
  getAdminUsers: () => getAdminUsersInFirestore(),
  invitePrivilegedUser: (data: {
    displayName: string;
    email: string;
    role: 'SUPER_ADMIN' | 'LEAGUE_OPS';
  }) => invitePrivilegedUserInFirestore(data),
  updateUserRole: (targetUserId: string, nextRole: 'SUPER_ADMIN' | 'LEAGUE_OPS' | 'TEAM') =>
    updateUserRoleInFirestore(targetUserId, nextRole),
  syncAdminMarker: (targetUid: string) => syncAdminMarkerForUserInFirestore(targetUid),
  deleteRegisteredUser: (targetUserId: string) =>
    deleteRegisteredUserAccountInFirestore(targetUserId),
  createLeagueOpsUser: (data: { displayName: string; email: string; password?: string }) =>
    createLeagueOpsUserInFirestore(data),
  resetLeagueOpsPassword: async (_id: string, _password: string) => {
    throw new Error('Operator League Ops dapat mengatur ulang password melalui menu "Lupa Password?" pada halaman login.');
  },
  deleteLeagueOpsUser: (id: string) => deleteLeagueOpsUserInFirestore(id),
  resetLeagueOps2fa: async (_id: string) => {
    throw new Error('Autentikasi 2FA dikelola langsung oleh penyedia akun (Google/Email) operator.');
  },
  getAuditLogs: (): Promise<{ auditLogs: AuditLogEntry[]; integrity: AuditIntegrityReport }> =>
    getAuditLogsInFirestore(),
  getAdminGameAnalytics: (game?: string): Promise<AdminGameAnalyticsResponse> =>
    getAdminGameAnalyticsFromFirestore(game),
  downloadAdminExport: (
    dataset:
      | 'all'
      | 'tournaments'
      | 'scrims'
      | 'casters'
      | 'withdrawals'
      | 'matches'
      | 'squads'
      | 'news'
      | 'users'
      | 'audit_logs',
    format: 'json' | 'csv'
  ) => downloadAdminExportFromFirestore(dataset, format),

  // Super Admin SOC Security Operations Center
  getSocOverview: () => getSocOverviewFromFirestore(),
  updateSocEventStatus: async (id: string, status: SocEventStatus) => {
    const updated = await updateSocEventStatusInFirestore(id, status);
    if (status === 'RESOLVED' && (updated.severity === 'HIGH' || updated.severity === 'CRITICAL')) {
      void fetchSocServerApi<SocWebhookDispatchResult>('/api/soc/dispatch-event-alert', {
        method: 'POST',
        body: JSON.stringify(updated),
      }).catch(() => {});
    }
    return updated;
  },
  blockSocIp: (payload: { ip: string; reason: string; durationMinutes?: number | null }) =>
    blockSocIpInFirestore(payload),
  unblockSocIp: (ip: string) => unblockSocIpInFirestore(ip),
  updateSocPolicy: (patch: Partial<SocPolicy>) => updateSocPolicyInFirestore(patch),
  revokeAllOtherSocSessions: () => revokeAllOtherSocSessionsInFirestore(),
  runSocSelfTest: () => runSocSelfTestInFirestore(),
  getSocWebhookStatus: () =>
    fetchSocServerApi<SocWebhookStatusResponse>('/api/soc/webhook-status', { method: 'GET' }),
  testIncidentIoAlert: async (
    action: 'firing' | 'resolved' = 'firing',
    eventId?: string
  ): Promise<SocWebhookTestResponse> => {
    const result = await fetchSocServerApi<SocWebhookTestResponse>('/api/soc/test-webhook', {
      method: 'POST',
      body: JSON.stringify({ action, ...(eventId ? { eventId } : {}) }),
    });
    if (result?.event) {
      await recordMirroredSocEventInFirestore(result.event).catch(() => {});
    }
    return result;
  },
};
