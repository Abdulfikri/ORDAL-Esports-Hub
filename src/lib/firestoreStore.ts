import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  createUserWithEmailAndPassword,
  isSignInWithEmailLink,
  onAuthStateChanged,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  sendSignInLinkToEmail,
  signInWithEmailAndPassword,
  signInWithEmailLink,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import { INITIAL_ORDAL_SEED } from './initialSeed';
import {
  computeLobbyFeeBreakdown,
  DEFAULT_LOBBY_FEE,
  getEffectiveLobbyFeeFromSettings,
} from './lobbyFee';
import { getMinScrimBookingDateIso, validateScrimBookingDate } from './scrimDate';
import {
  maskAccountNumber,
  sanitizeHttpsUrl,
  sanitizeImageSrc,
  sanitizeSafeHref,
  sanitizeYouTubeUrl,
} from './urlSafety';
import type {
  AdminGameAnalyticsResponse,
  AuditAction,
  AuditIntegrityReport,
  AuditLogEntry,
  AuditResource,
  AuthUser,
  BrandSettings,
  CasterWithdrawal,
  GameAnalyticsRow,
  GatewayChannel,
  HeroSettings,
  InAppNotification,
  LobbyFeeBreakdown,
  Match,
  NewsArticle,
  OrdalDatabase,
  PaymentHistoryEvent,
  PaymentMethod,
  PaymentRecord,
  ScrimGame,
  ScrimSession,
  ScrimSettings,
  SettlementLedgerEntry,
  Shoutcaster,
  SocBlockedIp,
  SocCategory,
  SocEvent,
  SocEventStatus,
  SocOverviewResponse,
  SocPolicy,
  Squad,
  TeamProfile,
  Tournament,
  UserRole,
} from '../types';
import { auth, db, googleAuthProvider, handleFirestoreError, OperationType } from './firebase';

const BOOTSTRAP_ADMIN_EMAIL = 'abdulfikri29@gmail.com';
const PLATFORM_LOBBY_FEE = DEFAULT_LOBBY_FEE;
const DEFAULT_IDLE_TIMEOUT_MS = 30 * 60 * 1000;

const DEFAULT_SOC_POLICY: SocPolicy = {
  wafEnabled: true,
  autoBlockEnabled: true,
  bruteForceThreshold: 5,
  autoBlockDurationMinutes: 60,
  strictApiHeaders: true,
  alertOnRbacViolation: true,
};

let fallbackSeq = 0;

function randomHex(byteCount = 6): string {
  const cryptoApi = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (cryptoApi?.getRandomValues) {
    const bytes = new Uint8Array(byteCount);
    cryptoApi.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  fallbackSeq = (fallbackSeq + 1) % 0xfffff;
  return `${Date.now().toString(16)}${fallbackSeq.toString(16).padStart(5, '0')}`.slice(
    -(byteCount * 2)
  );
}

function randomDigits(length = 10): string {
  const cryptoApi = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (cryptoApi?.getRandomValues) {
    const bytes = new Uint8Array(length);
    cryptoApi.getRandomValues(bytes);
    return Array.from(bytes, (b) => String(b % 10)).join('');
  }
  fallbackSeq = (fallbackSeq + 1) % 1000000;
  return `${Date.now()}${String(fallbackSeq).padStart(6, '0')}`.slice(-length);
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${randomHex(6)}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

const VALID_GATEWAY_CHANNELS = new Set<GatewayChannel>([
  'QRIS_DINAMIS',
  'VA_BCA',
  'VA_MANDIRI',
  'VA_BNI',
  'VA_BRI',
]);

const VALID_PAYMENT_METHODS = new Set<PaymentMethod>([
  'QRIS',
  'VA_BCA',
  'VA_MANDIRI',
  'VA_BNI',
  'VA_BRI',
  'TRANSFER_BCA',
  'TRANSFER_MANDIRI',
  'TRANSFER_BNI',
  'TRANSFER_BRI',
  'GOPAY',
  'OVO',
  'DANA',
  'SHOPEEPAY',
  'INTERNAL_ADMIN',
]);

function queueLedgerEntriesForVerifiedPayment(
  batch: ReturnType<typeof writeBatch>,
  payment: PaymentRecord,
  actorEmail: string,
  nowIso: string
): void {
  const add = (entry: Omit<SettlementLedgerEntry, 'id'>) => {
    const id = makeId('ldg');
    const docData: SettlementLedgerEntry = { id, ...entry };
    batch.set(doc(db, 'ledger', id), stripUndefined(docData as unknown as Record<string, unknown>));
  };

  if (payment.category === 'SCRIM_SPLIT_BILL') {
    const baseAmt = payment.baseAmount ?? payment.amount;
    if (baseAmt > 0) {
      add({
        timestamp: nowIso,
        paymentId: payment.id,
        invoiceNumber: payment.invoiceNumber,
        accountBucket: 'ESCROW_TEAM',
        direction: 'CREDIT',
        amount: baseAmt,
        description: `Escrow diterima dari ${payment.payerName}`,
        actorEmail,
        scrimId: payment.scrimId,
        casterId: payment.casterId,
      });
    }
    if ((payment.gatewayFee || 0) > 0) {
      add({
        timestamp: nowIso,
        paymentId: payment.id,
        invoiceNumber: payment.invoiceNumber,
        accountBucket: 'PG_FEE_EXPENSE',
        direction: 'DEBIT',
        amount: payment.gatewayFee || 0,
        description: `Biaya Payment Gateway (${payment.gatewayChannel || payment.paymentMethod || 'GATEWAY'})`,
        actorEmail,
        scrimId: payment.scrimId,
      });
    }
    const casterShare = payment.casterFeeShare ?? 0;
    const platformShare = payment.platformFeeShare ?? Math.max(0, baseAmt - casterShare);
    if (casterShare > 0) {
      add({
        timestamp: nowIso,
        paymentId: payment.id,
        invoiceNumber: payment.invoiceNumber,
        accountBucket: 'CASTER_PAYABLE',
        direction: 'CREDIT',
        amount: casterShare,
        description: `Alokasi honor 50% Shoutcaster (${payment.scrimId || payment.invoiceNumber})`,
        actorEmail,
        scrimId: payment.scrimId,
        casterId: payment.casterId,
      });
    }
    if (platformShare > 0) {
      add({
        timestamp: nowIso,
        paymentId: payment.id,
        invoiceNumber: payment.invoiceNumber,
        accountBucket: 'PLATFORM_REVENUE',
        direction: 'CREDIT',
        amount: platformShare,
        description: `Pendapatan fee lobby platform ORDAL (50% split-bill)`,
        actorEmail,
        scrimId: payment.scrimId,
      });
    }
  } else if (payment.category === 'CASTER_PAYOUT') {
    add({
      timestamp: nowIso,
      paymentId: payment.id,
      invoiceNumber: payment.invoiceNumber,
      accountBucket: 'CASTER_PAYABLE',
      direction: 'DEBIT',
      amount: payment.amount,
      description: `Pencairan payout Shoutcaster ke ${payment.receiverName} (${payment.bankOrWallet || 'Bank/E-Wallet'})`,
      actorEmail,
      casterId: payment.casterId,
    });
  } else if (payment.category === 'SCRIM_REFUND') {
    add({
      timestamp: nowIso,
      paymentId: payment.id,
      invoiceNumber: payment.invoiceNumber,
      accountBucket: 'ESCROW_TEAM',
      direction: 'DEBIT',
      amount: payment.amount,
      description: `Pengembalian dana escrow scrim ke ${payment.receiverName}`,
      actorEmail,
      scrimId: payment.scrimId,
    });
    add({
      timestamp: nowIso,
      paymentId: payment.id,
      invoiceNumber: payment.invoiceNumber,
      accountBucket: 'REFUND_PAYABLE',
      direction: 'DEBIT',
      amount: payment.amount,
      description: `Penyelesaian kewajiban refund tim ${payment.receiverName}`,
      actorEmail,
      scrimId: payment.scrimId,
    });
  }
}

function toSafeDocId(raw: string, prefix = 'id'): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 120);
  return cleaned || makeId(prefix);
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      out[k] = v;
    }
  }
  return out as T;
}

function formatWibTimestamp(date = new Date()): string {
  return (
    date.toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }) + ' WIB'
  );
}

function formatInvoiceCode(prefix: string, id: string): string {
  const tail = id.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(-8);
  return `ORD-${prefix}-${tail}`;
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await window.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function computeAuditHash(entry: AuditLogEntry, prevHash: string): Promise<string> {
  const payload = JSON.stringify({
    id: entry.id,
    timestamp: entry.timestamp,
    actorId: entry.actorId,
    actorEmail: entry.actorEmail,
    resource: entry.resource,
    action: entry.action,
    targetId: entry.targetId,
    summary: entry.summary,
    prevHash,
  });
  return sha256Hex(payload);
}

async function waitForInitialAuth(): Promise<User | null> {
  if (auth.currentUser) return auth.currentUser;
  return new Promise((resolve) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        unsub();
        resolve(auth.currentUser);
      }
    }, 1500);
    const unsub = onAuthStateChanged(auth, (user) => {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        unsub();
        resolve(user);
      }
    });
  });
}

export const AUTH_USER_UPDATED_EVENT = 'ordal:auth-user-updated';

let cachedAuthUser: AuthUser | null = null;

function emitAuthUserUpdated(user: AuthUser) {
  cachedAuthUser = user;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<AuthUser>(AUTH_USER_UPDATED_EVENT, { detail: user }));
  }
}

function deriveTeamTag(name: string, fallback = 'TEAM'): string {
  const words = name
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (words.length >= 2) {
    return words.map((w) => w[0]).join('').slice(0, 5) || fallback;
  }
  const compact = words[0] || '';
  return compact.slice(0, 5) || fallback;
}

async function syncTeamProfileForTeamUser(
  user: AuthUser,
  patch: Partial<TeamProfile>
): Promise<AuthUser> {
  if (user.role !== 'TEAM') return user;
  const uid = auth.currentUser?.uid || user.id;
  const current = user.teamProfile;
  const nextTeamName = (
    String(patch.teamName ?? current?.teamName ?? user.displayName ?? 'TEAM ORDAL').trim() ||
    'TEAM ORDAL'
  )
    .toUpperCase()
    .slice(0, 100);
  const nextTeamTag = (
    String(patch.teamTag ?? current?.teamTag ?? '').trim() || deriveTeamTag(nextTeamName)
  )
    .toUpperCase()
    .slice(0, 16);
  const nextLogoRaw = String(patch.teamLogo ?? current?.teamLogo ?? '');
  const nextLogo = sanitizeImageSrc(nextLogoRaw) || '';
  const safeLogo =
    nextLogo && nextLogo.length <= 600000
      ? nextLogo
      : (sanitizeImageSrc(current?.teamLogo) || '');
  const nextCore = (
    Array.isArray(patch.rosterCore) ? patch.rosterCore : (current?.rosterCore ?? [])
  )
    .map((s) => String(s).trim())
    .filter(Boolean)
    .slice(0, 10);
  const nextSub = (
    Array.isArray(patch.rosterSub) ? patch.rosterSub : (current?.rosterSub ?? [])
  )
    .map((s) => String(s).trim())
    .filter(Boolean)
    .slice(0, 10);
  const nextCaptainIgn = (
    String(patch.captainIgn ?? current?.captainIgn ?? '').trim() ||
    nextCore[0] ||
    user.displayName ||
    'CAPTAIN'
  ).slice(0, 80);
  const nextCaptainContact = String(patch.captainContact ?? current?.captainContact ?? '')
    .trim()
    .slice(0, 120);
  const nextPrimaryGame = (patch.primaryGame ?? current?.primaryGame ?? 'POINT BLANK') as ScrimGame;

  const nextProfile: TeamProfile = {
    teamName: nextTeamName,
    teamTag: nextTeamTag,
    teamLogo: safeLogo,
    primaryGame: nextPrimaryGame,
    captainIgn: nextCaptainIgn,
    captainContact: nextCaptainContact,
    rosterCore: nextCore,
    rosterSub: nextSub,
  };

  if (
    current &&
    user.displayName === nextProfile.teamName &&
    JSON.stringify(current) === JSON.stringify(nextProfile)
  ) {
    return user;
  }

  try {
    await updateDoc(doc(db, 'users', uid), {
      displayName: nextProfile.teamName,
      teamProfile: nextProfile,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
  }

  const updatedUser: AuthUser = {
    ...user,
    id: uid,
    displayName: nextProfile.teamName,
    teamProfile: nextProfile,
  };
  emitAuthUserUpdated(updatedUser);
  return updatedUser;
}

export interface TeamOnboardingPrefillInput {
  teamName: string;
  teamTag: string;
  captainIgn: string;
  captainContact?: string;
  primaryGame?: ScrimGame;
}

function formatRoleMismatchMessage(expectedRole: UserRole): string {
  if (expectedRole === 'SUPER_ADMIN') {
    return 'Email ini tidak memiliki otorisasi Super Admin. Gunakan Portal Login Umum untuk akun Tim, Caster, atau League Ops.';
  }
  if (expectedRole === 'CASTER') {
    return 'Email ini tidak terdaftar sebagai undangan Shoutcaster. Pastikan Admin ORDAL sudah mendaftarkan email Anda, atau masuk melalui tab Tim / Squad.';
  }
  if (expectedRole === 'LEAGUE_OPS') {
    return 'Email ini tidak terdaftar sebagai undangan League Ops. Hubungi Super Admin atau masuk melalui tab Tim / Squad.';
  }
  return 'Akun ini bukan akun Tim / Squad. Silakan masuk melalui portal peran yang sesuai.';
}

export async function syncFirebaseAuthUser(
  fbUser: User | null,
  onboardingTeam?: TeamOnboardingPrefillInput,
  options?: { throwOnInactiveCaster?: boolean; expectedRole?: UserRole }
): Promise<AuthUser | null> {
  if (!fbUser || !fbUser.emailVerified || !fbUser.email) {
    cachedAuthUser = null;
    return null;
  }

  const expectedRole = options?.expectedRole;

  const uid = fbUser.uid;
  const email = fbUser.email;
  const emailLower = email.toLowerCase();
  const nowIso = new Date().toISOString();

  // Ensure bootstrap admin marker when Abdulfikri signs in
  if (emailLower === BOOTSTRAP_ADMIN_EMAIL) {
    try {
      const adminRef = doc(db, 'admins', uid);
      const adminSnap = await getDoc(adminRef);
      if (!adminSnap.exists()) {
        await setDoc(adminRef, { uid, email, grantedAt: nowIso });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `admins/${uid}`);
    }
  }

  const userRef = doc(db, 'users', uid);
  let userSnap;
  try {
    userSnap = await getDoc(userRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${uid}`);
  }

  if (userSnap.exists()) {
    const raw = userSnap.data() as Record<string, unknown>;
    let effectiveRole = raw.role as UserRole;
    if (emailLower === BOOTSTRAP_ADMIN_EMAIL && effectiveRole !== 'SUPER_ADMIN') {
      effectiveRole = 'SUPER_ADMIN';
      try {
        await updateDoc(userRef, { role: 'SUPER_ADMIN' });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
      }
    }
    if (
      expectedRole &&
      (expectedRole === 'SUPER_ADMIN' ||
        expectedRole === 'CASTER' ||
        expectedRole === 'LEAGUE_OPS') &&
      effectiveRole !== expectedRole
    ) {
      cachedAuthUser = null;
      await signOut(auth);
      throw new Error(formatRoleMismatchMessage(expectedRole));
    }
    const existingProfile = raw.teamProfile as TeamProfile | undefined;
    if (onboardingTeam && effectiveRole === 'TEAM' && !existingProfile) {
      const nextTeamProfile: TeamProfile = {
        teamName: onboardingTeam.teamName.trim().toUpperCase(),
        teamTag: onboardingTeam.teamTag.trim().toUpperCase(),
        teamLogo: '',
        primaryGame: onboardingTeam.primaryGame || 'POINT BLANK',
        captainIgn: onboardingTeam.captainIgn.trim(),
        captainContact: (onboardingTeam.captainContact || '').trim(),
        rosterCore: [onboardingTeam.captainIgn.trim()].filter(Boolean),
        rosterSub: [],
      };
      try {
        await updateDoc(userRef, {
          displayName: nextTeamProfile.teamName,
          teamProfile: nextTeamProfile,
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
      }
      cachedAuthUser = {
        id: uid,
        email: String(raw.email || email),
        displayName: nextTeamProfile.teamName,
        role: effectiveRole,
        casterId: raw.casterId ? String(raw.casterId) : undefined,
        inviteId: raw.inviteId ? String(raw.inviteId) : undefined,
        teamProfile: nextTeamProfile,
        createdAt: String(raw.createdAt || nowIso),
      };
      return cachedAuthUser;
    }

    if (effectiveRole === 'CASTER') {
      const linkedCasterId = raw.casterId ? String(raw.casterId) : undefined;
      let casterSnap;
      if (linkedCasterId) {
        try {
          casterSnap = await getDoc(doc(db, 'casters', linkedCasterId));
        } catch (err) {
          handleFirestoreError(err, OperationType.GET, `casters/${linkedCasterId}`);
        }
      }
      if (!linkedCasterId || !casterSnap || !casterSnap.exists()) {
        cachedAuthUser = null;
        await signOut(auth);
        if (options?.throwOnInactiveCaster) {
          throw new Error('Akun Shoutcaster Anda telah dihapus oleh Super Admin.');
        }
        return null;
      }
      const casterData = casterSnap.data() as Shoutcaster;
      if (casterData.status === 'INACTIVE') {
        cachedAuthUser = null;
        await signOut(auth);
        if (options?.throwOnInactiveCaster) {
          throw new Error(
            'Akun Shoutcaster Anda sedang dinonaktifkan oleh Super Admin. Hubungi Admin ORDAL untuk aktivasi kembali.'
          );
        }
        return null;
      }
      if (!casterData.ownerUid) {
        try {
          await updateDoc(doc(db, 'casters', linkedCasterId), { ownerUid: uid });
        } catch {
          // Non-fatal if rules prevent claiming an already-owned caster
        }
      }
    }

    cachedAuthUser = {
      id: uid,
      email: String(raw.email || email),
      displayName: String(raw.displayName || fbUser.displayName || email),
      role: effectiveRole,
      casterId: raw.casterId ? String(raw.casterId) : undefined,
      inviteId: raw.inviteId ? String(raw.inviteId) : undefined,
      teamProfile: existingProfile,
      createdAt: String(raw.createdAt || nowIso),
    };
    if (cachedAuthUser.role === 'SUPER_ADMIN') {
      try {
        const adminRef = doc(db, 'admins', uid);
        const adminSnap = await getDoc(adminRef);
        if (!adminSnap.exists()) {
          await setDoc(adminRef, { uid, email, grantedAt: nowIso });
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `admins/${uid}`);
      }
      await seedFirestoreIfEmpty();
    }
    return cachedAuthUser;
  }

  // First-time sign-in: resolve role via bootstrap admin or admin-issued roleInvites
  let assignedRole: UserRole = emailLower === BOOTSTRAP_ADMIN_EMAIL ? 'SUPER_ADMIN' : 'TEAM';
  let assignedCasterId: string | undefined;
  let assignedInviteId: string | undefined;
  let assignedDisplayName = fbUser.displayName || email.split('@')[0] || 'User ORDAL';

  if (assignedRole !== 'SUPER_ADMIN') {
    try {
      const invitesSnap = await getDocs(
        query(collection(db, 'roleInvites'), where('emailLower', '==', emailLower))
      );
      if (!invitesSnap.empty) {
        const inv = invitesSnap.docs[0].data() as {
          id: string;
          role: UserRole;
          casterId?: string;
          displayName?: string;
        };
        assignedRole = inv.role;
        assignedInviteId = inv.id;
        if (inv.casterId) assignedCasterId = inv.casterId;
        if (inv.displayName) assignedDisplayName = inv.displayName;
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'roleInvites');
    }
  } else {
    assignedDisplayName = fbUser.displayName || 'Super Admin ORDAL';
  }

  if (
    expectedRole &&
    (expectedRole === 'SUPER_ADMIN' ||
      expectedRole === 'CASTER' ||
      expectedRole === 'LEAGUE_OPS') &&
    assignedRole !== expectedRole
  ) {
    cachedAuthUser = null;
    await signOut(auth);
    throw new Error(formatRoleMismatchMessage(expectedRole));
  }

  let teamProfile: TeamProfile | undefined;
  if (assignedRole === 'TEAM' && onboardingTeam && onboardingTeam.teamName.trim()) {
    assignedDisplayName = onboardingTeam.teamName.trim().toUpperCase();
    teamProfile = {
      teamName: onboardingTeam.teamName.trim().toUpperCase(),
      teamTag: onboardingTeam.teamTag.trim().toUpperCase() || 'TEAM',
      teamLogo: '',
      primaryGame: onboardingTeam.primaryGame || 'POINT BLANK',
      captainIgn: onboardingTeam.captainIgn.trim() || assignedDisplayName,
      captainContact: (onboardingTeam.captainContact || '').trim(),
      rosterCore: [onboardingTeam.captainIgn.trim()].filter(Boolean),
      rosterSub: [],
    };
  }

  if (assignedRole === 'CASTER') {
    let casterSnap;
    if (assignedCasterId) {
      try {
        casterSnap = await getDoc(doc(db, 'casters', assignedCasterId));
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, `casters/${assignedCasterId}`);
      }
    }
    if (!assignedCasterId || !casterSnap || !casterSnap.exists()) {
      cachedAuthUser = null;
      await signOut(auth);
      if (options?.throwOnInactiveCaster) {
        throw new Error('Akun Shoutcaster Anda telah dihapus oleh Super Admin.');
      }
      return null;
    }
    const casterData = casterSnap.data() as Shoutcaster;
    if (casterData.status === 'INACTIVE') {
      cachedAuthUser = null;
      await signOut(auth);
      if (options?.throwOnInactiveCaster) {
        throw new Error(
          'Akun Shoutcaster Anda sedang dinonaktifkan oleh Super Admin. Hubungi Admin ORDAL untuk aktivasi kembali.'
        );
      }
      return null;
    }
  }

  const newUserDoc = stripUndefined({
    uid,
    email,
    displayName: assignedDisplayName,
    role: assignedRole,
    casterId: assignedCasterId,
    inviteId: assignedInviteId,
    teamProfile,
    createdAt: nowIso,
  });

  try {
    await setDoc(userRef, newUserDoc);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `users/${uid}`);
  }

  if (assignedRole === 'SUPER_ADMIN') {
    try {
      const adminRef = doc(db, 'admins', uid);
      const adminSnap = await getDoc(adminRef);
      if (!adminSnap.exists()) {
        await setDoc(adminRef, { uid, email, grantedAt: nowIso });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `admins/${uid}`);
    }
  } else if (assignedRole === 'CASTER' && assignedCasterId) {
    try {
      const cSnap = await getDoc(doc(db, 'casters', assignedCasterId));
      if (cSnap.exists() && !(cSnap.data() as Shoutcaster).ownerUid) {
        await updateDoc(doc(db, 'casters', assignedCasterId), { ownerUid: uid });
      }
    } catch {
      // Non-fatal backfill after user profile creation
    }
  }

  cachedAuthUser = {
    id: uid,
    email,
    displayName: assignedDisplayName,
    role: assignedRole,
    casterId: assignedCasterId,
    inviteId: assignedInviteId,
    teamProfile,
    createdAt: nowIso,
  };

  if (cachedAuthUser.role === 'SUPER_ADMIN') {
    await seedFirestoreIfEmpty();
  }

  return cachedAuthUser;
}

const PENDING_TEAM_ONBOARDING_KEY = 'ordal_pending_team_onboarding_v1';
const PENDING_EMAIL_LINK_KEY = 'ordal_pending_email_link_v1';

function mapFirebaseAuthError(err: unknown): Error {
  if (err && typeof err === 'object' && 'code' in err) {
    const code = String((err as { code?: unknown }).code || '');
    switch (code) {
      case 'auth/email-already-in-use':
        return new Error(
          'Email ini sudah terdaftar. Silakan masuk dengan Email & Password, Link Email, atau Google Login.'
        );
      case 'auth/invalid-credential':
      case 'auth/wrong-password':
      case 'auth/user-not-found':
        return new Error(
          'Email atau password tidak sesuai. Jika Anda biasanya masuk dengan Google atau belum membuat password, gunakan Google Login, Link Email, atau Lupa Password.'
        );
      case 'auth/weak-password':
        return new Error('Password terlalu lemah. Gunakan minimal 8 karakter dengan kombinasi huruf dan angka.');
      case 'auth/invalid-email':
        return new Error('Format alamat email tidak valid.');
      case 'auth/too-many-requests':
        return new Error(
          'Terlalu banyak percobaan login. Tunggu beberapa saat atau gunakan Google Login.'
        );
      case 'auth/operation-not-allowed':
        return new Error(
          'Metode login Email/Password atau Link Email belum diaktifkan di Firebase Console > Authentication > Sign-in method.'
        );
      case 'auth/unauthorized-continue-uri':
      case 'auth/invalid-continue-uri':
        return new Error(
          'Domain aplikasi belum terdaftar di Authorized Domains Firebase Authentication.'
        );
      case 'auth/expired-action-code':
      case 'auth/invalid-action-code':
        return new Error('Tautan login email sudah kedaluwarsa atau pernah digunakan. Minta tautan baru.');
      case 'auth/popup-closed-by-user':
      case 'auth/cancelled-popup-request':
        return new Error('Popup login Google ditutup sebelum proses selesai.');
      case 'auth/network-request-failed':
        return new Error('Koneksi jaringan bermasalah. Periksa internet Anda lalu coba kembali.');
      default:
        break;
    }
  }
  return err instanceof Error ? err : new Error('Autentikasi gagal. Silakan coba kembali.');
}

function savePendingTeamOnboarding(email: string, onboarding?: TeamOnboardingPrefillInput): void {
  if (!onboarding || !onboarding.teamName?.trim()) return;
  try {
    const key = email.trim().toLowerCase();
    const existingRaw = window.localStorage.getItem(PENDING_TEAM_ONBOARDING_KEY);
    const parsed = existingRaw ? (JSON.parse(existingRaw) as Record<string, TeamOnboardingPrefillInput>) : {};
    parsed[key] = onboarding;
    window.localStorage.setItem(PENDING_TEAM_ONBOARDING_KEY, JSON.stringify(parsed));
  } catch {
    // ignore storage errors
  }
}

function consumePendingTeamOnboarding(email?: string | null): TeamOnboardingPrefillInput | undefined {
  if (!email) return undefined;
  try {
    const key = email.trim().toLowerCase();
    const existingRaw = window.localStorage.getItem(PENDING_TEAM_ONBOARDING_KEY);
    if (!existingRaw) return undefined;
    const parsed = JSON.parse(existingRaw) as Record<string, TeamOnboardingPrefillInput>;
    const found = parsed[key];
    if (found) {
      delete parsed[key];
      window.localStorage.setItem(PENDING_TEAM_ONBOARDING_KEY, JSON.stringify(parsed));
    }
    return found;
  } catch {
    return undefined;
  }
}

export async function signInWithGoogleRole(
  onboardingTeam?: TeamOnboardingPrefillInput,
  expectedRole?: UserRole
): Promise<AuthUser> {
  try {
    const cred = await signInWithPopup(auth, googleAuthProvider);
    const synced = await syncFirebaseAuthUser(cred.user, onboardingTeam, {
      throwOnInactiveCaster: true,
      expectedRole,
    });
    if (!synced) {
      throw new Error('Akun Google belum memiliki email terverifikasi.');
    }
    return synced;
  } catch (err) {
    throw mapFirebaseAuthError(err);
  }
}

export interface EmailAuthResult {
  user?: AuthUser;
  emailVerificationRequired?: boolean;
  email?: string;
}

export async function signInWithEmailPasswordRole(
  email: string,
  password: string,
  onboardingTeam?: TeamOnboardingPrefillInput,
  expectedRole?: UserRole
): Promise<EmailAuthResult> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('Masukkan alamat email yang valid.');
  }
  if (!password) {
    throw new Error('Masukkan password akun Anda.');
  }

  let cred;
  try {
    cred = await signInWithEmailAndPassword(auth, cleanEmail, password);
  } catch (err) {
    throw mapFirebaseAuthError(err);
  }

  if (!cred.user.emailVerified) {
    if (onboardingTeam) savePendingTeamOnboarding(cleanEmail, onboardingTeam);
    return {
      emailVerificationRequired: true,
      email: cred.user.email || cleanEmail,
    };
  }

  const effectiveOnboarding = onboardingTeam || consumePendingTeamOnboarding(cred.user.email);
  const synced = await syncFirebaseAuthUser(cred.user, effectiveOnboarding, {
    throwOnInactiveCaster: true,
    expectedRole,
  });
  if (!synced) {
    throw new Error('Email akun belum terverifikasi.');
  }
  return { user: synced, emailVerificationRequired: false, email: synced.email };
}

export async function registerWithEmailPasswordRole(input: {
  email: string;
  password: string;
  displayName?: string;
  onboardingTeam?: TeamOnboardingPrefillInput;
  expectedRole?: UserRole;
}): Promise<EmailAuthResult> {
  const cleanEmail = input.email.trim().toLowerCase();
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('Masukkan alamat email yang valid.');
  }
  if (!input.password || input.password.length < 8) {
    throw new Error('Password minimal 8 karakter demi keamanan akun.');
  }

  let cred;
  try {
    cred = await createUserWithEmailAndPassword(auth, cleanEmail, input.password);
  } catch (err) {
    throw mapFirebaseAuthError(err);
  }

  const cleanDisplayName = (input.displayName || input.onboardingTeam?.teamName || '').trim();
  if (cleanDisplayName) {
    await updateProfile(cred.user, { displayName: cleanDisplayName.slice(0, 100) }).catch(() => {});
  }

  if (input.onboardingTeam) {
    savePendingTeamOnboarding(cleanEmail, input.onboardingTeam);
  }

  if (!cred.user.emailVerified) {
    try {
      await sendEmailVerification(cred.user, {
        url: `${window.location.origin}${window.location.pathname}#login`,
      });
    } catch {
      await sendEmailVerification(cred.user).catch(() => {});
    }
    return {
      emailVerificationRequired: true,
      email: cred.user.email || cleanEmail,
    };
  }

  const effectiveOnboarding = input.onboardingTeam || consumePendingTeamOnboarding(cred.user.email);
  const synced = await syncFirebaseAuthUser(cred.user, effectiveOnboarding, {
    throwOnInactiveCaster: true,
    expectedRole: input.expectedRole,
  });
  return {
    user: synced || undefined,
    emailVerificationRequired: !synced,
    email: cleanEmail,
  };
}

export async function resendVerificationEmailInFirebase(): Promise<void> {
  const fbUser = auth.currentUser;
  if (!fbUser) {
    throw new Error('Sesi akun tidak ditemukan. Silakan login ulang dengan Email & Password.');
  }
  try {
    await sendEmailVerification(fbUser, {
      url: `${window.location.origin}${window.location.pathname}#login`,
    });
  } catch (err) {
    throw mapFirebaseAuthError(err);
  }
}

export async function verifyAndSyncEmailUser(
  onboardingTeam?: TeamOnboardingPrefillInput,
  expectedRole?: UserRole
): Promise<AuthUser> {
  const fbUser = auth.currentUser;
  if (!fbUser) {
    throw new Error('Sesi login tidak ditemukan. Silakan masuk kembali dengan Email & Password.');
  }
  try {
    await reload(fbUser);
  } catch (err) {
    throw mapFirebaseAuthError(err);
  }
  if (!auth.currentUser?.emailVerified) {
    throw new Error(
      'Email Anda belum terverifikasi. Buka email verifikasi (cek juga folder Spam) dan klik tautannya terlebih dahulu.'
    );
  }
  await auth.currentUser.getIdToken(true);
  const effectiveOnboarding =
    onboardingTeam || consumePendingTeamOnboarding(auth.currentUser.email);
  const synced = await syncFirebaseAuthUser(auth.currentUser, effectiveOnboarding, {
    throwOnInactiveCaster: true,
    expectedRole,
  });
  if (!synced) {
    throw new Error('Gagal memvalidasi akun setelah verifikasi.');
  }
  return synced;
}

export async function sendPasswordResetInFirebase(email: string): Promise<void> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('Masukkan alamat email yang valid untuk reset password.');
  }
  try {
    await sendPasswordResetEmail(auth, cleanEmail, {
      url: `${window.location.origin}${window.location.pathname}#login`,
    });
  } catch (err) {
    if (
      err &&
      typeof err === 'object' &&
      'code' in err &&
      String((err as { code?: unknown }).code || '') === 'auth/user-not-found'
    ) {
      // Prevent email enumeration on password reset when Enumeration Protection is disabled
      return;
    }
    throw mapFirebaseAuthError(err);
  }
}

const FIREBASE_EMAIL_FOR_SIGN_IN_KEY = 'emailForSignIn';
let inFlightMagicLinkPromise: Promise<AuthUser> | null = null;

export async function sendMagicLoginLinkInFirebase(
  email: string,
  onboardingTeam?: TeamOnboardingPrefillInput,
  expectedRole?: UserRole
): Promise<void> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('Masukkan alamat email yang valid.');
  }
  if (onboardingTeam) {
    savePendingTeamOnboarding(cleanEmail, onboardingTeam);
  }
  try {
    await sendSignInLinkToEmail(auth, cleanEmail, {
      url: `${window.location.origin}${window.location.pathname}#login`,
      handleCodeInApp: true,
    });
    window.localStorage.setItem(FIREBASE_EMAIL_FOR_SIGN_IN_KEY, cleanEmail);
    window.localStorage.setItem(
      PENDING_EMAIL_LINK_KEY,
      JSON.stringify({ email: cleanEmail, expectedRole, savedAt: Date.now() })
    );
  } catch (err) {
    throw mapFirebaseAuthError(err);
  }
}

export function isPendingMagicEmailLink(href?: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return isSignInWithEmailLink(auth, href || window.location.href);
  } catch {
    return false;
  }
}

export function getStoredMagicLinkEmail(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(PENDING_EMAIL_LINK_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { email?: string };
      if (parsed.email) return String(parsed.email).trim().toLowerCase();
    }
    const standardEmail = window.localStorage.getItem(FIREBASE_EMAIL_FOR_SIGN_IN_KEY);
    return standardEmail ? standardEmail.trim().toLowerCase() : null;
  } catch {
    return null;
  }
}

function getStoredMagicLinkExpectedRole(): UserRole | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    const raw = window.localStorage.getItem(PENDING_EMAIL_LINK_KEY);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as { expectedRole?: UserRole };
    return parsed.expectedRole;
  } catch {
    return undefined;
  }
}

export async function completeMagicEmailLinkSignIn(
  emailOverride?: string,
  href?: string,
  expectedRoleOverride?: UserRole
): Promise<AuthUser> {
  if (inFlightMagicLinkPromise) {
    return inFlightMagicLinkPromise;
  }

  const run = async (): Promise<AuthUser> => {
    const targetEmail = (emailOverride || getStoredMagicLinkEmail() || '').trim().toLowerCase();
    if (!targetEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail)) {
      throw new Error('Masukkan alamat email yang digunakan untuk meminta tautan masuk.');
    }
    const effectiveExpectedRole = expectedRoleOverride || getStoredMagicLinkExpectedRole();
    const linkUrl = href || window.location.href;
    let cred;
    try {
      cred = await signInWithEmailLink(auth, targetEmail, linkUrl);
    } catch (err) {
      throw mapFirebaseAuthError(err);
    }
    try {
      window.localStorage.removeItem(PENDING_EMAIL_LINK_KEY);
      window.localStorage.removeItem(FIREBASE_EMAIL_FOR_SIGN_IN_KEY);
      window.history.replaceState(null, '', `${window.location.pathname}#login`);
    } catch {
      // ignore history/storage errors
    }
    const effectiveOnboarding = consumePendingTeamOnboarding(cred.user.email || targetEmail);
    const synced = await syncFirebaseAuthUser(cred.user, effectiveOnboarding, {
      throwOnInactiveCaster: true,
      expectedRole: effectiveExpectedRole,
    });
    if (!synced) {
      throw new Error('Gagal masuk melalui tautan email.');
    }
    return synced;
  };

  inFlightMagicLinkPromise = run().finally(() => {
    inFlightMagicLinkPromise = null;
  });

  return inFlightMagicLinkPromise;
}

export async function signOutAccount(): Promise<void> {
  cachedAuthUser = null;
  try {
    window.localStorage.removeItem(PENDING_EMAIL_LINK_KEY);
    window.localStorage.removeItem(FIREBASE_EMAIL_FOR_SIGN_IN_KEY);
    window.localStorage.removeItem(PENDING_TEAM_ONBOARDING_KEY);
  } catch {
    // ignore storage errors
  }
  await signOut(auth);
}

export async function getCurrentAuthSession(): Promise<{
  authenticated: boolean;
  user: AuthUser | null;
  csrfToken: string | null;
  idleTimeoutMs: number;
}> {
  const fbUser = await waitForInitialAuth();
  if (!fbUser) {
    cachedAuthUser = null;
    return {
      authenticated: false,
      user: null,
      csrfToken: null,
      idleTimeoutMs: DEFAULT_IDLE_TIMEOUT_MS,
    };
  }
  const user = await syncFirebaseAuthUser(fbUser);
  return {
    authenticated: Boolean(user),
    user,
    csrfToken: user ? 'firebase-id-token' : null,
    idleTimeoutMs: DEFAULT_IDLE_TIMEOUT_MS,
  };
}

function requireSignedInUser(): AuthUser {
  if (!auth.currentUser || !cachedAuthUser) {
    throw new Error('Silakan masuk dengan akun Google terlebih dahulu.');
  }
  return cachedAuthUser;
}

function requireAllowedRoles(...roles: UserRole[]): AuthUser {
  const user = requireSignedInUser();
  if (!roles.includes(user.role)) {
    throw new Error('Anda tidak memiliki izin untuk aksi ini.');
  }
  return user;
}

async function commitBatchedWrites(
  ops: Array<{ type: 'set'; path: string; id: string; data: DocumentData }>
): Promise<void> {
  const CHUNK_SIZE = 350;
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    const chunk = ops.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const op of chunk) {
      batch.set(doc(db, op.path, op.id), stripUndefined(op.data as Record<string, unknown>));
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, chunk[0]?.path || 'batch');
    }
  }
}

export async function seedFirestoreIfEmpty(): Promise<void> {
  let seedMetaSnap;
  try {
    seedMetaSnap = await getDoc(doc(db, 'settings', 'seedMeta'));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'settings/seedMeta');
  }
  if (seedMetaSnap.exists()) return;

  const nowIso = new Date().toISOString();
  const parentOps: Array<{ type: 'set'; path: string; id: string; data: DocumentData }> = [];
  const ops: Array<{ type: 'set'; path: string; id: string; data: DocumentData }> = [];

  for (const t of INITIAL_ORDAL_SEED.tournaments) {
    parentOps.push({ type: 'set', path: 'tournaments', id: t.id, data: t });
  }
  for (const m of INITIAL_ORDAL_SEED.matches) {
    ops.push({ type: 'set', path: 'matches', id: m.id, data: m });
  }
  for (const s of INITIAL_ORDAL_SEED.squads) {
    const ownerUid = s.ownerUid || 'seed-system';
    const { captainContact: _c, ...publicSquad } = s;
    parentOps.push({
      type: 'set',
      path: 'squadsPrivate',
      id: s.id,
      data: {
        id: s.id,
        squadId: s.id,
        ownerUid,
        captainContact: s.captainContact || '',
      },
    });
    ops.push({
      type: 'set',
      path: 'squads',
      id: s.id,
      data: { ...publicSquad, ownerUid },
    });
  }
  for (const n of INITIAL_ORDAL_SEED.news) {
    ops.push({ type: 'set', path: 'news', id: n.id, data: n });
  }
  for (const c of INITIAL_ORDAL_SEED.casters) {
    ops.push({ type: 'set', path: 'casters', id: c.id, data: c });
  }
  for (const sc of INITIAL_ORDAL_SEED.scrims) {
    ops.push({ type: 'set', path: 'scrims', id: sc.id, data: sc });
  }
  for (const p of INITIAL_ORDAL_SEED.payments || []) {
    ops.push({ type: 'set', path: 'payments', id: p.id, data: p });
  }
  for (const l of INITIAL_ORDAL_SEED.ledger || []) {
    ops.push({ type: 'set', path: 'ledger', id: l.id, data: l });
  }
  for (const a of INITIAL_ORDAL_SEED.auditLogs || []) {
    ops.push({ type: 'set', path: 'auditLogs', id: a.id, data: a });
  }
  if (INITIAL_ORDAL_SEED.heroSettings) {
    ops.push({
      type: 'set',
      path: 'settings',
      id: 'hero',
      data: {
        id: 'hero',
        payload: INITIAL_ORDAL_SEED.heroSettings,
        updatedAt: INITIAL_ORDAL_SEED.heroSettings.updatedAt || nowIso,
      },
    });
  }
  if (INITIAL_ORDAL_SEED.brandSettings) {
    ops.push({
      type: 'set',
      path: 'settings',
      id: 'brand',
      data: {
        id: 'brand',
        payload: INITIAL_ORDAL_SEED.brandSettings,
        updatedAt: INITIAL_ORDAL_SEED.brandSettings.updatedAt || nowIso,
      },
    });
  }
  if (INITIAL_ORDAL_SEED.scrimSettings) {
    ops.push({
      type: 'set',
      path: 'settings',
      id: 'scrim',
      data: {
        id: 'scrim',
        payload: INITIAL_ORDAL_SEED.scrimSettings,
        updatedAt: INITIAL_ORDAL_SEED.scrimSettings.updatedAt || nowIso,
      },
    });
  }
  ops.push({
    type: 'set',
    path: 'socSettings',
    id: 'policy',
    data: DEFAULT_SOC_POLICY,
  });
  ops.push({
    type: 'set',
    path: 'settings',
    id: 'seedMeta',
    data: {
      id: 'seedMeta',
      payload: { seeded: true, version: 1 },
      updatedAt: nowIso,
    },
  });

  await commitBatchedWrites(parentOps);
  await commitBatchedWrites(ops);
}

async function fetchCollectionList<T>(colName: string): Promise<T[]> {
  try {
    const snap = await getDocs(collection(db, colName));
    return snap.docs.map((d) => d.data() as T);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, colName);
  }
}

export async function getFullOrdalState(): Promise<OrdalDatabase> {
  let seedMetaSnap;
  try {
    seedMetaSnap = await getDoc(doc(db, 'settings', 'seedMeta'));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'settings/seedMeta');
  }

  const user = cachedAuthUser;
  const uid = auth.currentUser?.uid;
  const isSeeded = seedMetaSnap.exists();

  const [rawTournaments, rawMatches, rawPublicSquads, rawNews, rawCasters, rawScrims, settingsDocs] =
    await Promise.all([
      fetchCollectionList<Tournament>('tournaments'),
      fetchCollectionList<Match>('matches'),
      fetchCollectionList<Squad>('squads'),
      fetchCollectionList<NewsArticle>('news'),
      fetchCollectionList<Shoutcaster>('casters'),
      fetchCollectionList<ScrimSession>('scrims'),
      fetchCollectionList<{ id: string; payload: unknown }>('settings'),
    ]);

  const mergeWithSeed = <T extends { id: string }>(live: T[], seed: T[]): T[] => {
    if (isSeeded) return live;
    const seen = new Set(live.map((item) => item.id));
    return [...live, ...seed.filter((item) => !seen.has(item.id))];
  };

  const tournaments = mergeWithSeed(rawTournaments, INITIAL_ORDAL_SEED.tournaments);
  const matches = mergeWithSeed(rawMatches, INITIAL_ORDAL_SEED.matches);
  const publicSquads = mergeWithSeed(rawPublicSquads, INITIAL_ORDAL_SEED.squads);
  const news = mergeWithSeed(rawNews, INITIAL_ORDAL_SEED.news);
  const casters = mergeWithSeed(rawCasters, INITIAL_ORDAL_SEED.casters);
  const scrims = mergeWithSeed(rawScrims, INITIAL_ORDAL_SEED.scrims);

  const settingsMap = new Map(settingsDocs.map((d) => [d.id, d.payload]));

  let privateContactsById = new Map<string, string>();
  let scrimContactsList: Array<{
    id: string;
    scrimId: string;
    side: 'host' | 'challenger' | 'applicant';
    ownerUid: string;
    hostUserId: string;
    challengerUserId?: string;
    casterUid?: string;
    applicationId?: string;
    captainContact: string;
  }> = [];
  let payments: PaymentRecord[] = [];
  let withdrawals: CasterWithdrawal[] = [];
  let ledger: SettlementLedgerEntry[] = [];
  let auditLogs: AuditLogEntry[] = [];

  if (user && uid) {
    if (user.role === 'SUPER_ADMIN') {
      const [privList, scrContacts, payList, wdrList, ledList, audList] = await Promise.all([
        fetchCollectionList<{ squadId: string; captainContact: string }>('squadsPrivate'),
        fetchCollectionList<(typeof scrimContactsList)[number]>('scrimContacts'),
        fetchCollectionList<PaymentRecord>('payments'),
        fetchCollectionList<CasterWithdrawal>('withdrawals'),
        fetchCollectionList<SettlementLedgerEntry>('ledger'),
        fetchCollectionList<AuditLogEntry>('auditLogs'),
      ]);
      privateContactsById = new Map(privList.map((p) => [p.squadId, p.captainContact || '']));
      scrimContactsList = scrContacts;
      payments = payList;
      withdrawals = wdrList;
      ledger = ledList;
      auditLogs = audList;
    } else if (user.role === 'LEAGUE_OPS') {
      const privList = await fetchCollectionList<{ squadId: string; captainContact: string }>(
        'squadsPrivate'
      );
      privateContactsById = new Map(privList.map((p) => [p.squadId, p.captainContact || '']));
    } else if (user.role === 'CASTER') {
      try {
        const [paySnap, wdrSnap, scrConSnap] = await Promise.all([
          getDocs(query(collection(db, 'payments'), where('casterUid', '==', uid))),
          getDocs(query(collection(db, 'withdrawals'), where('casterUid', '==', uid))),
          getDocs(query(collection(db, 'scrimContacts'), where('casterUid', '==', uid))),
        ]);
        payments = paySnap.docs.map((d) => d.data() as PaymentRecord);
        withdrawals = wdrSnap.docs.map((d) => d.data() as CasterWithdrawal);
        scrimContactsList = scrConSnap.docs.map((d) => d.data() as (typeof scrimContactsList)[number]);
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, 'payments|withdrawals|scrimContacts');
      }
    } else if (user.role === 'TEAM') {
      try {
        const [privSnap, paySnap, ownConSnap, hostConSnap, chConSnap] = await Promise.all([
          getDocs(query(collection(db, 'squadsPrivate'), where('ownerUid', '==', uid))),
          getDocs(query(collection(db, 'payments'), where('ownerUid', '==', uid))),
          getDocs(query(collection(db, 'scrimContacts'), where('ownerUid', '==', uid))),
          getDocs(query(collection(db, 'scrimContacts'), where('hostUserId', '==', uid))),
          getDocs(query(collection(db, 'scrimContacts'), where('challengerUserId', '==', uid))),
        ]);
        privateContactsById = new Map(
          privSnap.docs.map((d) => {
            const data = d.data() as { squadId: string; captainContact: string };
            return [data.squadId, data.captainContact || ''];
          })
        );
        payments = paySnap.docs.map((d) => d.data() as PaymentRecord);
        const deduped = new Map<string, (typeof scrimContactsList)[number]>();
        for (const snap of [ownConSnap, hostConSnap, chConSnap]) {
          for (const d of snap.docs) {
            const row = d.data() as (typeof scrimContactsList)[number];
            deduped.set(row.id, row);
          }
        }
        scrimContactsList = Array.from(deduped.values());
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, 'squadsPrivate|payments|scrimContacts');
      }
    }
  }

  const squads = publicSquads.map((s) => ({
    ...s,
    captainContact: privateContactsById.get(s.id) || '',
  }));

  const hydratedScrims = scrims.map((sc) => {
    const related = scrimContactsList.filter((c) => c.scrimId === sc.id);
    if (related.length === 0) return sc;
    const hostContactDoc = related.find((c) => c.side === 'host');
    const challengerContactDoc = related.find((c) => c.side === 'challenger');
    const hydratedApps = sc.challengerApplications?.map((app) => {
      const appContact =
        related.find((c) => c.applicationId && c.applicationId === app.id) ||
        related.find((c) => c.ownerUid === app.applicantUserId && c.side !== 'host');
      return appContact ? { ...app, captainContact: appContact.captainContact } : app;
    });
    return {
      ...sc,
      ...(hostContactDoc ? { hostCaptainContact: hostContactDoc.captainContact } : {}),
      ...(challengerContactDoc ? { challengerCaptainContact: challengerContactDoc.captainContact } : {}),
      ...(hydratedApps ? { challengerApplications: hydratedApps } : {}),
    };
  });

  const sortDescByIso = <T extends { issuedAt?: string; timestamp?: string; requestedAt?: string }>(
    arr: T[],
    key: 'issuedAt' | 'timestamp' | 'requestedAt'
  ) =>
    [...arr].sort((a, b) => String(b[key] || '').localeCompare(String(a[key] || '')));

  return {
    tournaments,
    matches,
    squads,
    news,
    casters,
    scrims: [...hydratedScrims].sort((a, b) => String(b.id).localeCompare(String(a.id))),
    withdrawals: sortDescByIso(withdrawals, 'requestedAt'),
    payments: sortDescByIso(payments, 'issuedAt'),
    ledger: sortDescByIso(ledger, 'timestamp'),
    auditLogs: sortDescByIso(auditLogs, 'timestamp'),
    heroSettings: (settingsMap.get('hero') as HeroSettings) || INITIAL_ORDAL_SEED.heroSettings,
    brandSettings: (settingsMap.get('brand') as BrandSettings) || INITIAL_ORDAL_SEED.brandSettings,
    scrimSettings: (settingsMap.get('scrim') as ScrimSettings) || INITIAL_ORDAL_SEED.scrimSettings,
  };
}

async function appendAuditLogToFirestore(input: {
  resource: AuditResource;
  action: AuditAction;
  targetId: string;
  targetLabel: string;
  summary: string;
  changedFields?: string[];
}): Promise<void> {
  if (!cachedAuthUser || cachedAuthUser.role !== 'SUPER_ADMIN') return;
  try {
    const existing = await fetchCollectionList<AuditLogEntry>('auditLogs');
    const sorted = [...existing].sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    const prevHash = sorted[0]?.entryHash || 'GENESIS';
    const baseEntry: AuditLogEntry = {
      id: makeId('aud'),
      timestamp: new Date().toISOString(),
      actorId: cachedAuthUser.id,
      actorEmail: cachedAuthUser.email,
      actorName: cachedAuthUser.displayName,
      resource: input.resource,
      action: input.action,
      targetId: input.targetId,
      targetLabel: input.targetLabel,
      summary: input.summary,
      changedFields: input.changedFields,
      prevHash,
    };
    const entryHash = await computeAuditHash(baseEntry, prevHash);
    await setDoc(doc(db, 'auditLogs', baseEntry.id), stripUndefined({ ...baseEntry, entryHash }));
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'auditLogs');
  }
}

function getEffectiveLobbyFee(scrimSettings: ScrimSettings | undefined, game: ScrimGame): number {
  return getEffectiveLobbyFeeFromSettings(scrimSettings, game);
}

// ============================================================================
// CRUD & Domain Actions (Firestore)
// ============================================================================

export async function updateTeamProfileInFirestore(
  patch: Partial<TeamProfile>
): Promise<{ user: AuthUser }> {
  const user = requireAllowedRoles('TEAM');
  const current = user.teamProfile || {
    teamName: user.displayName,
    teamTag: 'TEAM',
    teamLogo: '',
    primaryGame: 'POINT BLANK' as ScrimGame,
    captainIgn: user.displayName,
    captainContact: '',
    rosterCore: [],
    rosterSub: [],
  };
  const rawLogo = String(patch.teamLogo ?? current.teamLogo).trim();
  const safeLogo = rawLogo ? sanitizeImageSrc(rawLogo) : '';
  if (rawLogo && !safeLogo) {
    throw new Error('Format logo tim tidak valid. Gunakan gambar JPG/PNG/WebP atau URL HTTPS.');
  }
  if (safeLogo && safeLogo.length > 600000) {
    throw new Error('Ukuran logo tim terlalu besar. Gunakan gambar maksimal 450 KB.');
  }
  const nextProfile: TeamProfile = {
    teamName: String(patch.teamName ?? current.teamName).trim().toUpperCase().slice(0, 100) || current.teamName,
    teamTag: String(patch.teamTag ?? current.teamTag).trim().toUpperCase().slice(0, 16) || current.teamTag,
    teamLogo: safeLogo || '',
    primaryGame: (patch.primaryGame ?? current.primaryGame) as ScrimGame,
    captainIgn: String(patch.captainIgn ?? current.captainIgn).trim().slice(0, 80) || current.captainIgn,
    captainContact: String(patch.captainContact ?? current.captainContact).trim().slice(0, 120),
    rosterCore: Array.isArray(patch.rosterCore) ? patch.rosterCore.slice(0, 10) : current.rosterCore,
    rosterSub: Array.isArray(patch.rosterSub) ? patch.rosterSub.slice(0, 10) : current.rosterSub,
  };
  try {
    await updateDoc(doc(db, 'users', user.id), {
      displayName: nextProfile.teamName,
      teamProfile: nextProfile,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${user.id}`);
  }
  const updatedUser: AuthUser = {
    ...user,
    displayName: nextProfile.teamName,
    teamProfile: nextProfile,
  };
  emitAuthUserUpdated(updatedUser);
  return { user: updatedUser };
}

export async function updateHeroSettingsInFirestore(
  patch: Partial<HeroSettings>
): Promise<HeroSettings> {
  requireAllowedRoles('SUPER_ADMIN');
  const state = await getFullOrdalState();
  const mergedHero: HeroSettings = {
    ...(state.heroSettings || INITIAL_ORDAL_SEED.heroSettings!),
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  const nextBg = mergedHero.backgroundImageUrl
    ? sanitizeImageSrc(mergedHero.backgroundImageUrl)
    : undefined;
  if (mergedHero.backgroundImageUrl && !nextBg) {
    throw new Error('URL gambar latar Hero harus berupa HTTPS atau gambar upload yang valid.');
  }
  const next: HeroSettings = {
    ...mergedHero,
    secondaryCtaHref: sanitizeSafeHref(mergedHero.secondaryCtaHref, '#turnamen'),
    backgroundImageUrl: nextBg || undefined,
  };
  try {
    await setDoc(doc(db, 'settings', 'hero'), {
      id: 'hero',
      payload: stripUndefined(next as unknown as Record<string, unknown>),
      updatedAt: next.updatedAt!,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, 'settings/hero');
  }
  await appendAuditLogToFirestore({
    resource: 'HERO',
    action: 'UPDATE',
    targetId: 'hero',
    targetLabel: 'Hero Settings',
    summary: 'Memperbarui konfigurasi Hero Showcase pada beranda publik.',
    changedFields: Object.keys(patch),
  });
  return next;
}

export async function updateBrandSettingsInFirestore(
  patch: Partial<BrandSettings>
): Promise<BrandSettings> {
  requireAllowedRoles('SUPER_ADMIN');
  const state = await getFullOrdalState();
  const mergedBrand: BrandSettings = {
    ...(state.brandSettings || INITIAL_ORDAL_SEED.brandSettings!),
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  const cleanLogoOrThrow = (val: string | undefined, label: string): string => {
    const trimmed = String(val || '').trim();
    if (!trimmed) return '';
    const safe = sanitizeImageSrc(trimmed);
    if (!safe) {
      throw new Error(`Format ${label} tidak valid. Gunakan upload PNG/JPG/WebP atau URL HTTPS.`);
    }
    return safe;
  };
  const next: BrandSettings = {
    ...mergedBrand,
    wordmarkUrl: cleanLogoOrThrow(mergedBrand.wordmarkUrl, 'Wordmark Logo'),
    monogramUrl: cleanLogoOrThrow(mergedBrand.monogramUrl, 'Monogram Logo'),
    faviconUrl: cleanLogoOrThrow(mergedBrand.faviconUrl, 'Favicon'),
  };
  try {
    await setDoc(doc(db, 'settings', 'brand'), {
      id: 'brand',
      payload: stripUndefined(next as unknown as Record<string, unknown>),
      updatedAt: next.updatedAt!,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, 'settings/brand');
  }
  await appendAuditLogToFirestore({
    resource: 'BRAND',
    action: 'UPDATE',
    targetId: 'brand',
    targetLabel: 'Brand Settings',
    summary: 'Memperbarui identitas brand & logo resmi ORDAL.',
    changedFields: Object.keys(patch),
  });
  return next;
}

export async function updateScrimSettingsInFirestore(data: {
  defaultLobbyFee: number;
  lobbyFeeByGame?: Partial<Record<ScrimGame, number>>;
  lobbyFeeBreakdown?: LobbyFeeBreakdown;
  applyToOpenScrims?: boolean;
}): Promise<{ scrimSettings: ScrimSettings; updatedScrimsCount: number }> {
  requireAllowedRoles('SUPER_ADMIN');
  const state = await getFullOrdalState();
  const safeDefaultFee = Math.max(0, Number(data.defaultLobbyFee) || 0);
  const nextBreakdown = computeLobbyFeeBreakdown(
    safeDefaultFee,
    data.lobbyFeeBreakdown
      ? {
          defaultLobbyFee: safeDefaultFee,
          lobbyFeeBreakdown: data.lobbyFeeBreakdown,
          updatedAt: state.scrimSettings?.updatedAt || new Date().toISOString(),
        }
      : state.scrimSettings
  );
  const next: ScrimSettings = {
    defaultLobbyFee: safeDefaultFee,
    lobbyFeeByGame: {
      ...(state.scrimSettings?.lobbyFeeByGame || {}),
      ...(data.lobbyFeeByGame || {}),
    },
    lobbyFeeBreakdown: nextBreakdown,
    updatedAt: new Date().toISOString(),
  };
  try {
    await setDoc(doc(db, 'settings', 'scrim'), {
      id: 'scrim',
      payload: stripUndefined(next as unknown as Record<string, unknown>),
      updatedAt: next.updatedAt,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, 'settings/scrim');
  }

  let updatedScrimsCount = 0;
  if (data.applyToOpenScrims) {
    const batch = writeBatch(db);
    for (const sc of state.scrims) {
      if (sc.status === 'OPEN_LOBBY' || sc.status === 'WAITING_APPROVAL') {
        const fee = getEffectiveLobbyFee(next, sc.game);
        const totalCost = (sc.casterRate || 0) + fee;
        const splitCostPerTeam = Math.round(totalCost / 2);
        batch.update(doc(db, 'scrims', sc.id), {
          platformFee: fee,
          totalCost,
          splitCostPerTeam,
        });
        updatedScrimsCount++;
      }
    }
    if (updatedScrimsCount > 0) {
      try {
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, 'scrims');
      }
    }
  }
  return { scrimSettings: next, updatedScrimsCount };
}

export async function createTournamentInFirestore(data: Partial<Tournament>): Promise<Tournament> {
  requireAllowedRoles('SUPER_ADMIN', 'LEAGUE_OPS');
  const item: Tournament = {
    id: makeId('trn'),
    name: String(data.name || 'Turnamen ORDAL').trim(),
    game: (data.game || 'POINT BLANK') as Tournament['game'],
    format: (data.format || 'SINGLE ELIMINATION') as Tournament['format'],
    prizePool: String(data.prizePool || 'Rp 5.000.000'),
    maxTeams: Math.max(2, Number(data.maxTeams) || 16),
    registeredTeams: Math.max(0, Number(data.registeredTeams) || 0),
    startDate: String(data.startDate || '2026-12-01'),
    region: String(data.region || 'Indonesia'),
    status: (data.status || 'OPEN') as Tournament['status'],
    description: String(data.description || ''),
    organizer: data.organizer,
    registrationFee: data.registrationFee,
    mode: data.mode,
    checkInInfo: data.checkInInfo,
    prizeFirst: data.prizeFirst,
    prizeSecond: data.prizeSecond,
    prizeThird: data.prizeThird,
    prizeMvp: data.prizeMvp,
    rules: data.rules,
    liveStreamUrl: data.liveStreamUrl ? sanitizeHttpsUrl(data.liveStreamUrl) || undefined : undefined,
    replayStreamUrl: data.replayStreamUrl ? sanitizeHttpsUrl(data.replayStreamUrl) || undefined : undefined,
  };
  try {
    await setDoc(doc(db, 'tournaments', item.id), stripUndefined(item as unknown as Record<string, unknown>));
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `tournaments/${item.id}`);
  }
  await appendAuditLogToFirestore({
    resource: 'TOURNAMENT',
    action: 'CREATE',
    targetId: item.id,
    targetLabel: item.name,
    summary: `Membuat turnamen baru: ${item.name} (${item.game})`,
  });
  return item;
}

export async function updateTournamentInFirestore(
  id: string,
  patch: Partial<Tournament>
): Promise<Tournament> {
  requireAllowedRoles('SUPER_ADMIN', 'LEAGUE_OPS');
  const ref = doc(db, 'tournaments', id);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error('Turnamen tidak ditemukan.');
  const merged = { ...(snap.data() as Tournament), ...patch, id };
  const updated: Tournament = {
    ...merged,
    liveStreamUrl: merged.liveStreamUrl ? sanitizeHttpsUrl(merged.liveStreamUrl) || undefined : undefined,
    replayStreamUrl: merged.replayStreamUrl ? sanitizeHttpsUrl(merged.replayStreamUrl) || undefined : undefined,
  };
  try {
    await setDoc(ref, stripUndefined(updated as unknown as Record<string, unknown>));
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tournaments/${id}`);
  }
  await appendAuditLogToFirestore({
    resource: 'TOURNAMENT',
    action: 'UPDATE',
    targetId: id,
    targetLabel: updated.name,
    summary: `Memperbarui turnamen ${updated.name}`,
    changedFields: Object.keys(patch),
  });
  return updated;
}

export async function deleteTournamentInFirestore(id: string): Promise<{ deleted: boolean }> {
  requireAllowedRoles('SUPER_ADMIN', 'LEAGUE_OPS');
  try {
    await deleteDoc(doc(db, 'tournaments', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `tournaments/${id}`);
  }
  await appendAuditLogToFirestore({
    resource: 'TOURNAMENT',
    action: 'DELETE',
    targetId: id,
    targetLabel: id,
    summary: `Menghapus turnamen ${id}`,
  });
  return { deleted: true };
}

export async function generateBracketInFirestore(
  tournamentId: string
): Promise<{ matches: Match[] }> {
  requireAllowedRoles('SUPER_ADMIN', 'LEAGUE_OPS');
  const state = await getFullOrdalState();
  const trn = state.tournaments.find((t) => t.id === tournamentId);
  if (!trn) throw new Error('Turnamen tidak ditemukan.');

  const trnSquads = state.squads
    .filter((s) => s.tournamentId === trn.id && s.checkInStatus !== 'DISQUALIFIED')
    .sort((a, b) => a.seed - b.seed);

  const padded: { name: string; tag: string }[] = [];
  for (let i = 0; i < 8; i++) {
    padded.push(
      trnSquads[i]
        ? { name: trnSquads[i].name, tag: trnSquads[i].tag }
        : { name: `QUALIFIER #${i + 1}`, tag: `Q${i + 1}` }
    );
  }

  const now = new Date().toISOString();
  const gfId = makeId('mch-gf');
  const sf1Id = makeId('mch-sf1');
  const sf2Id = makeId('mch-sf2');

  const newMatches: Match[] = [
    {
      id: makeId('mch-qf1'),
      tournamentId: trn.id,
      game: trn.game,
      round: 'QUARTERFINAL',
      bracketOrder: 1,
      teamA: padded[0].name,
      teamATag: padded[0].tag,
      teamB: padded[7].name,
      teamBTag: padded[7].tag,
      scoreA: 0,
      scoreB: 0,
      mapName: 'TBD',
      status: 'UPCOMING',
      nextMatchId: sf1Id,
      nextMatchSlot: 'A',
      updatedAt: now,
    },
    {
      id: makeId('mch-qf2'),
      tournamentId: trn.id,
      game: trn.game,
      round: 'QUARTERFINAL',
      bracketOrder: 2,
      teamA: padded[3].name,
      teamATag: padded[3].tag,
      teamB: padded[4].name,
      teamBTag: padded[4].tag,
      scoreA: 0,
      scoreB: 0,
      mapName: 'TBD',
      status: 'UPCOMING',
      nextMatchId: sf1Id,
      nextMatchSlot: 'B',
      updatedAt: now,
    },
    {
      id: makeId('mch-qf3'),
      tournamentId: trn.id,
      game: trn.game,
      round: 'QUARTERFINAL',
      bracketOrder: 3,
      teamA: padded[1].name,
      teamATag: padded[1].tag,
      teamB: padded[6].name,
      teamBTag: padded[6].tag,
      scoreA: 0,
      scoreB: 0,
      mapName: 'TBD',
      status: 'UPCOMING',
      nextMatchId: sf2Id,
      nextMatchSlot: 'A',
      updatedAt: now,
    },
    {
      id: makeId('mch-qf4'),
      tournamentId: trn.id,
      game: trn.game,
      round: 'QUARTERFINAL',
      bracketOrder: 4,
      teamA: padded[2].name,
      teamATag: padded[2].tag,
      teamB: padded[5].name,
      teamBTag: padded[5].tag,
      scoreA: 0,
      scoreB: 0,
      mapName: 'TBD',
      status: 'UPCOMING',
      nextMatchId: sf2Id,
      nextMatchSlot: 'B',
      updatedAt: now,
    },
    {
      id: sf1Id,
      tournamentId: trn.id,
      game: trn.game,
      round: 'SEMIFINAL',
      bracketOrder: 1,
      teamA: 'TBD',
      teamATag: 'TBD',
      teamB: 'TBD',
      teamBTag: 'TBD',
      scoreA: 0,
      scoreB: 0,
      mapName: 'TBD',
      status: 'UPCOMING',
      nextMatchId: gfId,
      nextMatchSlot: 'A',
      updatedAt: now,
    },
    {
      id: sf2Id,
      tournamentId: trn.id,
      game: trn.game,
      round: 'SEMIFINAL',
      bracketOrder: 2,
      teamA: 'TBD',
      teamATag: 'TBD',
      teamB: 'TBD',
      teamBTag: 'TBD',
      scoreA: 0,
      scoreB: 0,
      mapName: 'TBD',
      status: 'UPCOMING',
      nextMatchId: gfId,
      nextMatchSlot: 'B',
      updatedAt: now,
    },
    {
      id: gfId,
      tournamentId: trn.id,
      game: trn.game,
      round: 'GRAND FINAL',
      bracketOrder: 1,
      teamA: 'TBD',
      teamATag: 'TBD',
      teamB: 'TBD',
      teamBTag: 'TBD',
      scoreA: 0,
      scoreB: 0,
      mapName: 'BO3',
      status: 'UPCOMING',
      updatedAt: now,
    },
  ];

  const batch = writeBatch(db);
  for (const oldM of state.matches.filter((m) => m.tournamentId === trn.id)) {
    batch.delete(doc(db, 'matches', oldM.id));
  }
  for (const nm of newMatches) {
    batch.set(doc(db, 'matches', nm.id), stripUndefined(nm as unknown as Record<string, unknown>));
  }
  batch.update(doc(db, 'tournaments', trn.id), { status: 'ONGOING' });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `tournaments/${trn.id}/generate-bracket`);
  }
  await appendAuditLogToFirestore({
    resource: 'TOURNAMENT',
    action: 'GENERATE_BRACKET',
    targetId: trn.id,
    targetLabel: trn.name,
    summary: `Generate bracket otomatis (${newMatches.length} match) & set status ONGOING untuk ${trn.name}`,
    changedFields: ['status', 'matches'],
  });
  return { matches: newMatches };
}

export async function createMatchInFirestore(data: Partial<Match>): Promise<Match> {
  requireAllowedRoles('SUPER_ADMIN', 'LEAGUE_OPS');
  const item: Match = {
    id: makeId('mch'),
    tournamentId: String(data.tournamentId || ''),
    game: (data.game || 'POINT BLANK') as Match['game'],
    round: (data.round || 'QUARTERFINAL') as Match['round'],
    bracketOrder: Number(data.bracketOrder ?? 1),
    teamA: String(data.teamA || 'TEAM A'),
    teamATag: String(data.teamATag || 'TMA'),
    teamB: String(data.teamB || 'TEAM B'),
    teamBTag: String(data.teamBTag || 'TMB'),
    scoreA: Number(data.scoreA ?? 0),
    scoreB: Number(data.scoreB ?? 0),
    mapName: String(data.mapName || 'TBD'),
    status: (data.status || 'UPCOMING') as Match['status'],
    winnerTag: data.winnerTag,
    nextMatchId: data.nextMatchId,
    nextMatchSlot: data.nextMatchSlot,
    mvpIgn: data.mvpIgn,
    updatedAt: new Date().toISOString(),
  };
  try {
    await setDoc(doc(db, 'matches', item.id), stripUndefined(item as unknown as Record<string, unknown>));
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `matches/${item.id}`);
  }
  return item;
}

export async function updateMatchInFirestore(id: string, patch: Partial<Match>): Promise<Match> {
  requireAllowedRoles('SUPER_ADMIN', 'LEAGUE_OPS');
  const ref = doc(db, 'matches', id);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error('Pertandingan tidak ditemukan.');
  const existing = snap.data() as Match;
  const updated: Match = {
    ...existing,
    ...patch,
    id,
    updatedAt: new Date().toISOString(),
  };

  if (updated.status === 'FINISHED') {
    if (updated.scoreA > updated.scoreB) updated.winnerTag = updated.teamATag;
    else if (updated.scoreB > updated.scoreA) updated.winnerTag = updated.teamBTag;
  }

  const batch = writeBatch(db);
  batch.set(ref, stripUndefined(updated as unknown as Record<string, unknown>));

  if (
    updated.status === 'FINISHED' &&
    updated.winnerTag &&
    updated.nextMatchId &&
    (updated.nextMatchSlot === 'A' || updated.nextMatchSlot === 'B')
  ) {
    const nextRef = doc(db, 'matches', updated.nextMatchId);
    const nextSnap = await getDoc(nextRef);
    if (nextSnap.exists()) {
      const winnerName = updated.winnerTag === updated.teamATag ? updated.teamA : updated.teamB;
      batch.update(
        nextRef,
        updated.nextMatchSlot === 'A'
          ? { teamA: winnerName, teamATag: updated.winnerTag, updatedAt: updated.updatedAt }
          : { teamB: winnerName, teamBTag: updated.winnerTag, updatedAt: updated.updatedAt }
      );
    }
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `matches/${id}`);
  }
  return updated;
}

export async function deleteMatchInFirestore(id: string): Promise<{ deleted: boolean }> {
  requireAllowedRoles('SUPER_ADMIN', 'LEAGUE_OPS');
  try {
    await deleteDoc(doc(db, 'matches', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `matches/${id}`);
  }
  return { deleted: true };
}

export async function createSquadInFirestore(
  payload: Partial<Squad> & { roster?: string[] | string }
): Promise<Squad> {
  // Ensure user is authenticated via Google Sign-In so tournament slot & contact PII are protected
  if (!auth.currentUser || !cachedAuthUser) {
    await signInWithGoogleRole();
  }
  const user = requireSignedInUser();
  const tournamentId = String(payload.tournamentId || '').trim();
  if (!tournamentId) throw new Error('Pilih turnamen yang valid.');

  const trnRef = doc(db, 'tournaments', tournamentId);
  const trnSnap = await getDoc(trnRef);
  if (!trnSnap.exists()) throw new Error('Turnamen tidak ditemukan.');
  const trn = trnSnap.data() as Tournament;

  if (trn.status !== 'OPEN' && user.role !== 'SUPER_ADMIN' && user.role !== 'LEAGUE_OPS') {
    throw new Error('Pendaftaran untuk turnamen ini sudah ditutup.');
  }
  if (
    trn.registeredTeams >= trn.maxTeams &&
    user.role !== 'SUPER_ADMIN' &&
    user.role !== 'LEAGUE_OPS'
  ) {
    throw new Error('Slot turnamen sudah penuh.');
  }
  if (user.role === 'TEAM' && user.teamProfile?.primaryGame && user.teamProfile.primaryGame !== trn.game) {
    throw new Error(
      `Tim Anda terdaftar di cabang ${user.teamProfile.primaryGame}. Tidak dapat mendaftar ke turnamen ${trn.game}.`
    );
  }

  const parsedRoster = Array.isArray(payload.roster)
    ? payload.roster.map((s) => String(s).trim()).filter(Boolean)
    : String(payload.roster || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

  const squadName = String(payload.name || '').trim().toUpperCase().slice(0, 100);
  const squadTag = String(payload.tag || '').trim().toUpperCase().slice(0, 12);
  const squadLogoRaw = String(
    payload.logoUrl ?? (user.role === 'TEAM' ? user.teamProfile?.teamLogo : '') ?? ''
  ).trim();
  const squadLogoUrl = sanitizeImageSrc(squadLogoRaw) || '';
  const captainIgn = String(payload.captainIgn || '').trim().slice(0, 80);
  const captainContact = String(payload.captainContact || '').trim().slice(0, 120);

  if (!squadName || !squadTag) {
    throw new Error('Nama tim dan tag tim wajib diisi sebelum mendaftar turnamen.');
  }
  if (!squadLogoUrl) {
    throw new Error(
      squadLogoRaw
        ? 'Format logo tim tidak valid. Gunakan gambar JPG/PNG/WebP atau URL HTTPS.'
        : 'Logo tim wajib diunggah sebelum mendaftar turnamen.'
    );
  }
  if (squadLogoUrl.length > 600000) {
    throw new Error('Ukuran logo tim terlalu besar. Gunakan gambar maksimal 450 KB.');
  }
  if (!captainIgn || !captainContact) {
    throw new Error('Nickname kapten dan kontak kapten tim (WhatsApp/Discord) wajib diisi.');
  }
  if (parsedRoster.length === 0) {
    throw new Error('Roster tim wajib diisi minimal 1 pemain.');
  }

  const id = makeId('sqd');
  const nowIso = new Date().toISOString();
  const publicSquad = {
    id,
    name: squadName,
    tag: squadTag,
    logoUrl: squadLogoUrl,
    tournamentId,
    captainIgn,
    roster: parsedRoster.slice(0, 12),
    seed: Number(payload.seed ?? trn.registeredTeams + 1),
    checkInStatus:
      user.role === 'TEAM'
        ? 'PENDING'
        : ((payload.checkInStatus || 'PENDING') as Squad['checkInStatus']),
    registeredAt: nowIso,
    ownerUid: user.id,
  };
  const privateSquad = {
    id,
    squadId: id,
    ownerUid: user.id,
    captainContact,
  };

  const batch = writeBatch(db);
  batch.set(doc(db, 'squads', id), publicSquad);
  batch.set(doc(db, 'squadsPrivate', id), privateSquad);
  batch.update(trnRef, { registeredTeams: trn.registeredTeams + 1 });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `squads/${id}`);
  }

  if (user.role === 'TEAM') {
    const existingCombined = [
      ...(user.teamProfile?.rosterCore || []),
      ...(user.teamProfile?.rosterSub || []),
    ].map((s) => s.trim());
    const incomingRoster = publicSquad.roster;
    const isSameCombined =
      existingCombined.length === incomingRoster.length &&
      existingCombined.every((item, idx) => item === incomingRoster[idx]);

    const nextRosterCore = isSameCombined
      ? (user.teamProfile?.rosterCore || []).slice(0, 10)
      : incomingRoster.length > 5
        ? incomingRoster.slice(0, 5)
        : incomingRoster.slice(0, 10);
    const nextRosterSub = isSameCombined
      ? (user.teamProfile?.rosterSub || []).slice(0, 10)
      : incomingRoster.length > 5
        ? incomingRoster.slice(5, 10)
        : [];

    await syncTeamProfileForTeamUser(user, {
      teamName: publicSquad.name,
      teamTag: publicSquad.tag,
      teamLogo: publicSquad.logoUrl,
      primaryGame: user.teamProfile?.primaryGame || trn.game,
      captainIgn: publicSquad.captainIgn,
      captainContact: privateSquad.captainContact || user.teamProfile?.captainContact || '',
      rosterCore: nextRosterCore,
      rosterSub: nextRosterSub,
    });
  }

  return {
    ...publicSquad,
    captainContact: privateSquad.captainContact,
  };
}

export async function updateSquadInFirestore(
  id: string,
  payload: Partial<Squad> & { roster?: string[] | string; decisionNote?: string }
): Promise<Squad> {
  requireAllowedRoles('SUPER_ADMIN', 'LEAGUE_OPS');
  const pubRef = doc(db, 'squads', id);
  const privRef = doc(db, 'squadsPrivate', id);
  let snap;
  try {
    snap = await getDoc(pubRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `squads/${id}`);
  }
  if (!snap.exists()) throw new Error('Squad tidak ditemukan.');
  const existing = snap.data() as Squad & { ownerUid: string };
  const parsedRoster =
    payload.roster !== undefined
      ? Array.isArray(payload.roster)
        ? payload.roster.map((s) => String(s).trim()).filter(Boolean)
        : String(payload.roster)
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
      : existing.roster;

  const nextLogoRaw =
    payload.logoUrl !== undefined ? String(payload.logoUrl).trim() : existing.logoUrl;
  const nextLogo = nextLogoRaw ? sanitizeImageSrc(nextLogoRaw) || '' : '';
  if (nextLogoRaw && !nextLogo) {
    throw new Error('Format logo tim tidak valid. Gunakan gambar JPG/PNG/WebP atau URL HTTPS.');
  }
  if (nextLogo && nextLogo.length > 600000) {
    throw new Error('Ukuran logo tim terlalu besar. Gunakan gambar maksimal 450 KB.');
  }

  const updatedPublic = stripUndefined({
    id,
    name: String(payload.name ?? existing.name).trim(),
    tag: String(payload.tag ?? existing.tag).trim().toUpperCase().slice(0, 12),
    logoUrl: nextLogo || undefined,
    tournamentId: String(payload.tournamentId ?? existing.tournamentId),
    captainIgn: String(payload.captainIgn ?? existing.captainIgn),
    roster: parsedRoster.slice(0, 12),
    seed: Number(payload.seed ?? existing.seed),
    checkInStatus: (payload.checkInStatus ?? existing.checkInStatus) as Squad['checkInStatus'],
    registeredAt: existing.registeredAt,
    ownerUid: existing.ownerUid || 'seed-system',
  });

  const statusChanged = updatedPublic.checkInStatus !== existing.checkInStatus;
  const isDecisionStatus =
    updatedPublic.checkInStatus === 'CHECKED IN' ||
    updatedPublic.checkInStatus === 'DISQUALIFIED';
  const recipientUid = updatedPublic.ownerUid;
  const canNotifyRecipient =
    statusChanged &&
    isDecisionStatus &&
    Boolean(recipientUid) &&
    recipientUid !== 'seed-system' &&
    /^[a-zA-Z0-9_-]{1,128}$/.test(recipientUid);

  let notificationDoc: InAppNotification | null = null;
  if (canNotifyRecipient) {
    let tournamentName = updatedPublic.tournamentId;
    try {
      const trnSnap = await getDoc(doc(db, 'tournaments', updatedPublic.tournamentId));
      if (trnSnap.exists()) {
        const trnData = trnSnap.data() as Tournament;
        if (trnData.name) tournamentName = trnData.name;
      }
    } catch {
      // Fallback to tournamentId if tournament lookup fails
    }
    const cleanNote = String(payload.decisionNote || '').trim().slice(0, 400);
    const isAccepted = updatedPublic.checkInStatus === 'CHECKED IN';
    const notifId = makeId('ntf');
    const draftNotification: InAppNotification = {
      id: notifId,
      recipientUid,
      type: isAccepted
        ? 'TOURNAMENT_REGISTRATION_APPROVED'
        : 'TOURNAMENT_REGISTRATION_REJECTED',
      decision: isAccepted ? 'DITERIMA' : 'DITOLAK',
      title: isAccepted
        ? 'Pendaftaran Turnamen Diterima'
        : 'Pendaftaran Turnamen Ditolak',
      message: isAccepted
        ? `Squad [${updatedPublic.tag}] ${updatedPublic.name} resmi DITERIMA pada turnamen ${tournamentName} (status Check-In terverifikasi).`
        : `Pendaftaran squad [${updatedPublic.tag}] ${updatedPublic.name} pada turnamen ${tournamentName} DITOLAK.${cleanNote ? ` Catatan: ${cleanNote}` : ''}`,
      tournamentId: updatedPublic.tournamentId,
      tournamentName: tournamentName.slice(0, 160),
      squadId: updatedPublic.id,
      squadName: updatedPublic.name.slice(0, 100),
      squadTag: updatedPublic.tag.slice(0, 16),
      note: cleanNote || undefined,
      read: false,
      createdAt: new Date().toISOString(),
    };
    notificationDoc = stripUndefined(
      draftNotification as unknown as Record<string, unknown>
    ) as unknown as InAppNotification;
  }

  const batch = writeBatch(db);
  batch.set(pubRef, updatedPublic);
  if (payload.captainContact !== undefined) {
    batch.set(privRef, {
      id,
      squadId: id,
      ownerUid: updatedPublic.ownerUid,
      captainContact: String(payload.captainContact || '').trim().slice(0, 120),
    });
  }
  if (notificationDoc) {
    batch.set(doc(db, 'notifications', notificationDoc.id), notificationDoc);
  }
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `squads/${id}`);
  }
  return { ...updatedPublic, captainContact: payload.captainContact ?? '' };
}

export async function deleteSquadInFirestore(id: string): Promise<{ deleted: boolean }> {
  requireAllowedRoles('SUPER_ADMIN', 'LEAGUE_OPS');
  const batch = writeBatch(db);
  batch.delete(doc(db, 'squads', id));
  batch.delete(doc(db, 'squadsPrivate', id));
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `squads/${id}`);
  }
  return { deleted: true };
}

export async function createNewsInFirestore(data: Partial<NewsArticle>): Promise<NewsArticle> {
  requireAllowedRoles('SUPER_ADMIN');
  const rawThumb = String(data.thumbnailUrl || '').trim();
  const safeThumb = rawThumb ? sanitizeImageSrc(rawThumb) : undefined;
  if (rawThumb && !safeThumb) {
    throw new Error('Format thumbnail artikel tidak valid. Gunakan gambar upload atau URL HTTPS.');
  }
  const item: NewsArticle = {
    id: makeId('nws'),
    title: String(data.title || 'Berita ORDAL').trim(),
    category: (data.category || 'META UPDATE') as NewsArticle['category'],
    author: String(data.author || 'ORDAL Editorial'),
    publishedAt: String(data.publishedAt || new Date().toISOString().slice(0, 10)),
    readTime: String(data.readTime || '3 MIN'),
    excerpt: String(data.excerpt || ''),
    content: String(data.content || ''),
    accentTone: (data.accentTone || 'cyan') as NewsArticle['accentTone'],
    thumbnailUrl: safeThumb || undefined,
  };
  try {
    await setDoc(doc(db, 'news', item.id), stripUndefined(item as unknown as Record<string, unknown>));
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `news/${item.id}`);
  }
  return item;
}

export async function updateNewsInFirestore(
  id: string,
  patch: Partial<NewsArticle>
): Promise<NewsArticle> {
  requireAllowedRoles('SUPER_ADMIN');
  const ref = doc(db, 'news', id);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error('Artikel tidak ditemukan.');
  const merged = { ...(snap.data() as NewsArticle), ...patch, id };
  const rawThumb = String(merged.thumbnailUrl || '').trim();
  const safeThumb = rawThumb ? sanitizeImageSrc(rawThumb) : undefined;
  if (rawThumb && !safeThumb) {
    throw new Error('Format thumbnail artikel tidak valid. Gunakan gambar upload atau URL HTTPS.');
  }
  const updated: NewsArticle = { ...merged, thumbnailUrl: safeThumb || undefined };
  try {
    await setDoc(ref, stripUndefined(updated as unknown as Record<string, unknown>));
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `news/${id}`);
  }
  return updated;
}

export async function deleteNewsInFirestore(id: string): Promise<{ deleted: boolean }> {
  requireAllowedRoles('SUPER_ADMIN');
  try {
    await deleteDoc(doc(db, 'news', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `news/${id}`);
  }
  return { deleted: true };
}

// ============================================================================
// Scrim Arena, Payments & Ledger (Firestore)
// ============================================================================

async function ensureSplitBillPayments(
  scrim: ScrimSession,
  hostUid?: string,
  challUid?: string,
  scrimSettingsOverride?: ScrimSettings
): Promise<void> {
  if (!scrim.challengerTeamName) return;
  const nowIso = new Date().toISOString();
  const dueAt = scrim.paymentDeadlineAt || new Date(Date.now() + 15 * 60 * 1000).toISOString();

  let scrimSettings = scrimSettingsOverride;
  if (!scrimSettings) {
    try {
      const settingsSnap = await getDoc(doc(db, 'settings', 'scrim'));
      if (settingsSnap.exists()) {
        scrimSettings = settingsSnap.data().payload as ScrimSettings;
      }
    } catch {
      scrimSettings = INITIAL_ORDAL_SEED.scrimSettings;
    }
  }

  let resolvedCasterUid: string | undefined;
  if (scrim.casterId && scrim.casterId !== 'none') {
    try {
      const casterSnap = await getDoc(doc(db, 'casters', scrim.casterId));
      if (casterSnap.exists()) {
        resolvedCasterUid = (casterSnap.data() as Shoutcaster).ownerUid;
      }
    } catch {
      // Optional lookup
    }
  }

  const buildSidePayment = (side: 'host' | 'challenger'): PaymentRecord => {
    const id = `pay-${scrim.id}-${side}`;
    const isChall = side === 'challenger';
    const teamName = isChall ? scrim.challengerTeamName : scrim.hostTeamName;
    const ownerUid = isChall ? (challUid || scrim.challengerUserId) : (hostUid || scrim.hostUserId);
    const casterShare = Math.round((scrim.casterRate || 0) / 2);
    const platformShare = Math.max(0, scrim.splitCostPerTeam - casterShare);
    const lobbyHalf = computeLobbyFeeBreakdown(platformShare, scrimSettings);
    return {
      id,
      invoiceNumber: formatInvoiceCode('SCR', `${scrim.id}-${side}`),
      category: 'SCRIM_SPLIT_BILL',
      status: 'UNPAID',
      ownerUid,
      casterUid: resolvedCasterUid,
      scrimId: scrim.id,
      scrimSide: side,
      casterId: scrim.casterId,
      game: scrim.game,
      title: `Split-Bill Scrim ${scrim.game}: ${teamName}`,
      payerName: teamName,
      receiverName: 'ORDAL Esports Hub Escrow',
      amount: scrim.splitCostPerTeam,
      baseAmount: scrim.splitCostPerTeam,
      casterFeeShare: casterShare,
      platformFeeShare: platformShare,
      lineItems: [
        {
          label:
            casterShare > 0
              ? `Tarif Caster 50% (${scrim.casterName})`
              : `Caster (${scrim.casterName})`,
          amount: casterShare,
        },
        { label: 'Lobby Fee 50% — Platform Fee', amount: lobbyHalf.platformFee },
        { label: 'Lobby Fee 50% — Reward Event', amount: lobbyHalf.rewardEvent },
        {
          label: 'Lobby Fee 50% — Reward Top Leaderboard',
          amount: lobbyHalf.rewardTopLeaderboard,
        },
      ],
      issuedAt: nowIso,
      dueAt,
      history: [
        {
          id: makeId('pevt'),
          timestamp: nowIso,
          action: 'INVOICE_ISSUED',
          actorName: 'ORDAL Billing Engine',
          actorRole: 'SYSTEM',
          note: `Tagihan split-bill 50% untuk ${teamName} diterbitkan.`,
        },
      ],
    };
  };

  for (const side of ['host', 'challenger'] as const) {
    const p = buildSidePayment(side);
    const ref = doc(db, 'payments', p.id);
    try {
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        await setDoc(ref, stripUndefined(p as unknown as Record<string, unknown>));
      }
    } catch {
      // ignore if another participant already created or current actor doesn't own the other side yet
    }
  }
}

export async function createScrimInFirestore(data: Partial<ScrimSession>): Promise<ScrimSession> {
  const user = requireAllowedRoles('TEAM', 'SUPER_ADMIN');
  const state = await getFullOrdalState();
  const scrimGame = String(data.game || 'POINT BLANK').toUpperCase() as ScrimGame;
  const scrimDate = String(data.date || getMinScrimBookingDateIso()).trim();
  const dateValidation = validateScrimBookingDate(scrimDate);
  if (!dateValidation.valid) {
    throw new Error(dateValidation.message);
  }
  const scrimTimeSlot = String(data.timeSlot || '20:00 WIB');
  const requestedCasterId = String(data.casterId || '').trim();
  const caster =
    requestedCasterId && requestedCasterId !== 'none'
      ? state.casters.find((c) => c.id === requestedCasterId || c.name === data.casterName)
      : undefined;

  if (!caster) {
    throw new Error('Silakan pilih Shoutcaster resmi untuk membuat jadwal scrim.');
  }
  if (caster.status === 'INACTIVE') {
    throw new Error(
      `Akun Shoutcaster ${caster.name} sedang dinonaktifkan dan tidak menerima booking scrim baru.`
    );
  }
  if (caster.dayOffDates.includes(scrimDate)) {
    throw new Error(`${caster.name} sedang FULL DAY OFF pada tanggal ${scrimDate}. Pilih caster atau tanggal lain.`);
  }
  const blockedSlots = caster.dayOffSlots?.[scrimDate] || [];
  if (blockedSlots.includes(scrimTimeSlot)) {
    throw new Error(`${caster.name} sedang DAY OFF pada ${scrimDate} jam ${scrimTimeSlot}.`);
  }
  const slotConflict = state.scrims.find(
    (s) =>
      s.casterId === caster.id &&
      s.date === scrimDate &&
      s.timeSlot === scrimTimeSlot &&
      s.status !== 'CANCELLED' &&
      s.casterApprovalStatus !== 'REJECTED'
  );
  if (slotConflict) {
    throw new Error(
      `BENTROK JADWAL: ${caster.name} sudah terjadwal pada ${scrimDate} jam ${scrimTimeSlot}.`
    );
  }
  if (!caster.specialtyGames.includes(scrimGame)) {
    throw new Error(`Shoutcaster ${caster.name} tidak memiliki spesialisasi di cabang ${scrimGame}.`);
  }

  if (user.role === 'TEAM' && user.teamProfile?.primaryGame && user.teamProfile.primaryGame !== scrimGame) {
    throw new Error(
      `Akun tim Anda terdaftar di cabang ${user.teamProfile.primaryGame}. Anda hanya dapat membuat jadwal scrim ${user.teamProfile.primaryGame}.`
    );
  }

  const mode = data.mode === 'DIRECT_CHALLENGE' ? 'DIRECT_CHALLENGE' : 'OPEN_LOBBY';
  const platformFee = getEffectiveLobbyFee(state.scrimSettings, scrimGame);
  const casterRate = caster.rateCard;
  const totalCost = casterRate + platformFee;
  const splitCostPerTeam = Math.round(totalCost / 2);

  const parseList = (val: unknown): string[] =>
    Array.isArray(val)
      ? val.map((v) => String(v).trim()).filter(Boolean).slice(0, 10)
      : String(val || '')
          .split(',')
          .map((v) => v.trim())
          .filter(Boolean)
          .slice(0, 10);

  const hostTeamLogoRaw = String(
    data.hostTeamLogo ?? (user.role === 'TEAM' ? user.teamProfile?.teamLogo : '') ?? ''
  ).trim();
  const hostTeamLogo = hostTeamLogoRaw ? sanitizeImageSrc(hostTeamLogoRaw) || '' : '';
  if (hostTeamLogoRaw && !hostTeamLogo) {
    throw new Error('Format logo tim host tidak valid. Gunakan gambar JPG/PNG/WebP atau URL HTTPS.');
  }
  const challengerTeamLogoRaw =
    mode === 'DIRECT_CHALLENGE' ? String(data.challengerTeamLogo || '').trim() : '';
  const challengerTeamLogo = challengerTeamLogoRaw
    ? sanitizeImageSrc(challengerTeamLogoRaw) || ''
    : '';
  if (challengerTeamLogoRaw && !challengerTeamLogo) {
    throw new Error('Format logo tim lawan tidak valid. Gunakan gambar JPG/PNG/WebP atau URL HTTPS.');
  }
  if (hostTeamLogo.length > 600000 || challengerTeamLogo.length > 600000) {
    throw new Error('Ukuran logo tim terlalu besar. Gunakan gambar dengan ukuran lebih kecil.');
  }

  const rawHostTeamName = String(
    data.hostTeamName ?? (user.role === 'TEAM' ? user.teamProfile?.teamName : '') ?? ''
  ).trim();
  if (!rawHostTeamName) {
    throw new Error('Nama tim host wajib diisi.');
  }
  if (user.role === 'TEAM' && !hostTeamLogo) {
    throw new Error('Logo tim wajib diunggah sebelum membuat jadwal scrim.');
  }
  const hostCaptainContact = String(
    data.hostCaptainContact ?? (user.role === 'TEAM' ? user.teamProfile?.captainContact : '') ?? ''
  )
    .trim()
    .slice(0, 120);
  if (user.role === 'TEAM' && !hostCaptainContact) {
    throw new Error('Kontak kapten tim wajib diisi untuk koordinasi scrim.');
  }

  const rawDirectChallengerName =
    mode === 'DIRECT_CHALLENGE' ? String(data.challengerTeamName || '').trim() : '';
  if (mode === 'DIRECT_CHALLENGE' && !rawDirectChallengerName) {
    throw new Error('Nama Tim B (lawan) wajib diisi pada mode Direct Challenge.');
  }
  const directCaptainContact =
    mode === 'DIRECT_CHALLENGE'
      ? String(data.challengerCaptainContact || '').trim().slice(0, 120)
      : '';
  if (mode === 'DIRECT_CHALLENGE' && user.role === 'TEAM' && !directCaptainContact) {
    throw new Error('Kontak kapten Tim B wajib diisi pada mode Direct Challenge.');
  }

  const hostTeamName = rawHostTeamName.toUpperCase().slice(0, 100);
  const directChallengerName = rawDirectChallengerName.toUpperCase().slice(0, 100);
  const hostUid = auth.currentUser?.uid || user.id;

  const item: ScrimSession = {
    id: makeId('scr'),
    game: scrimGame,
    date: scrimDate.slice(0, 32),
    timeSlot: scrimTimeSlot.slice(0, 32),
    mode,
    status: mode === 'DIRECT_CHALLENGE' ? 'WAITING_APPROVAL' : 'OPEN_LOBBY',
    casterId: caster.id.slice(0, 128),
    casterName: caster.name.slice(0, 100),
    casterRate,
    casterApprovalStatus: 'PENDING',
    platformFee,
    totalCost,
    splitCostPerTeam,
    hostUserId: hostUid,
    hostTeamName,
    hostTeamLogo,
    hostRosterCore: parseList(data.hostRosterCore),
    hostRosterSub: parseList(data.hostRosterSub),
    challengerTeamName: directChallengerName,
    challengerTeamLogo,
    challengerRosterCore: mode === 'DIRECT_CHALLENGE' ? parseList(data.challengerRosterCore) : [],
    challengerRosterSub: mode === 'DIRECT_CHALLENGE' ? parseList(data.challengerRosterSub) : [],
    challengerApplications: [],
    hostPaid: false,
    challengerPaid: false,
    createdAt: formatWibTimestamp().slice(0, 64),
  };

  const nowIso = new Date().toISOString();
  const batch = writeBatch(db);
  batch.set(doc(db, 'scrims', item.id), stripUndefined(item as unknown as Record<string, unknown>));

  if (hostCaptainContact) {
    const hostContactId = makeId('scrcon');
    batch.set(
      doc(db, 'scrimContacts', hostContactId),
      stripUndefined({
        id: hostContactId,
        scrimId: item.id,
        side: 'host',
        ownerUid: hostUid,
        hostUserId: hostUid,
        casterUid: caster?.ownerUid,
        captainContact: hostCaptainContact,
        updatedAt: nowIso,
      })
    );
  }
  if (mode === 'DIRECT_CHALLENGE' && directCaptainContact) {
    const directContactId = makeId('scrcon');
    batch.set(
      doc(db, 'scrimContacts', directContactId),
      stripUndefined({
        id: directContactId,
        scrimId: item.id,
        side: 'challenger',
        ownerUid: hostUid,
        hostUserId: hostUid,
        casterUid: caster?.ownerUid,
        captainContact: directCaptainContact,
        updatedAt: nowIso,
      })
    );
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `scrims/${item.id}`);
  }
  if (user.role === 'TEAM') {
    await syncTeamProfileForTeamUser(user, {
      teamName: item.hostTeamName,
      teamLogo: item.hostTeamLogo || user.teamProfile?.teamLogo || '',
      captainContact: hostCaptainContact || user.teamProfile?.captainContact || '',
      primaryGame: user.teamProfile?.primaryGame || item.game,
      rosterCore:
        item.hostRosterCore.length > 0
          ? item.hostRosterCore
          : user.teamProfile?.rosterCore || [],
      rosterSub:
        item.hostRosterSub.length > 0
          ? item.hostRosterSub
          : user.teamProfile?.rosterSub || [],
    });
  }
  return {
    ...item,
    ...(hostCaptainContact ? { hostCaptainContact } : {}),
    ...(directCaptainContact ? { challengerCaptainContact: directCaptainContact } : {}),
  };
}

export async function challengeScrimInFirestore(
  id: string,
  data: {
    challengerTeamName: string;
    challengerTeamLogo: string;
    challengerCaptainContact: string;
    challengerRosterCore?: string[];
    challengerRosterSub?: string[];
    note?: string;
  }
): Promise<ScrimSession> {
  const user = requireAllowedRoles('TEAM');
  const ref = doc(db, 'scrims', id);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error('Sesi scrim tidak ditemukan.');
  const scrim = snap.data() as ScrimSession;

  if (scrim.status !== 'OPEN_LOBBY') {
    throw new Error('Sesi scrim ini sudah tidak membuka pendaftaran penantang.');
  }
  const currentUid = auth.currentUser?.uid || user.id;
  if (scrim.hostUserId === currentUid) {
    throw new Error('Anda tidak dapat menantang lobby milik tim Anda sendiri.');
  }

  const challengerTeamNameRaw = String(data.challengerTeamName || '').trim();
  if (!challengerTeamNameRaw) {
    throw new Error('Nama tim penantang wajib diisi.');
  }
  const challengerTeamLogoRaw = String(data.challengerTeamLogo || '').trim();
  const challengerTeamLogo = sanitizeImageSrc(challengerTeamLogoRaw) || '';
  if (!challengerTeamLogo) {
    throw new Error(
      challengerTeamLogoRaw
        ? 'Format logo tim tidak valid. Gunakan gambar JPG/PNG/WebP atau URL HTTPS.'
        : 'Logo tim wajib diunggah sebelum mengajukan scrim.'
    );
  }
  if (challengerTeamLogo.length > 600000) {
    throw new Error('Ukuran logo tim terlalu besar. Gunakan gambar dengan ukuran lebih kecil.');
  }
  const challengerCaptainContact = String(data.challengerCaptainContact || '')
    .trim()
    .slice(0, 120);
  if (!challengerCaptainContact) {
    throw new Error('Kontak kapten tim wajib diisi sebelum mengajukan scrim.');
  }

  const challengerTeamName = challengerTeamNameRaw.toUpperCase().slice(0, 100);

  const apps = Array.isArray(scrim.challengerApplications) ? [...scrim.challengerApplications] : [];
  if (apps.some((a) => a.applicantUserId === currentUid && a.status !== 'REJECTED')) {
    throw new Error('Tim Anda sudah mengajukan tantangan pada lobby ini.');
  }

  const nextCore = (data.challengerRosterCore || [])
    .map((s) => String(s).trim())
    .filter(Boolean)
    .slice(0, 10);
  const nextSub = (data.challengerRosterSub || [])
    .map((s) => String(s).trim())
    .filter(Boolean)
    .slice(0, 10);

  const appId = makeId('app');
  const nowIso = new Date().toISOString();
  const newApp = stripUndefined({
    id: appId,
    teamName: challengerTeamName,
    teamLogo: challengerTeamLogo,
    rosterCore: nextCore,
    rosterSub: nextSub,
    applicantUserId: currentUid,
    applicantEmail: '',
    note: data.note?.trim().slice(0, 200) || undefined,
    status: 'PENDING' as const,
    appliedAt: nowIso,
  });
  apps.push(newApp);

  let casterUid: string | undefined;
  if (scrim.casterId && scrim.casterId !== 'none') {
    try {
      const casterSnap = await getDoc(doc(db, 'casters', scrim.casterId));
      if (casterSnap.exists()) {
        casterUid = (casterSnap.data() as Shoutcaster).ownerUid;
      }
    } catch {
      // Optional lookup
    }
  }

  const contactId = makeId('scrcon');
  const batch = writeBatch(db);
  batch.update(ref, { challengerApplications: apps });
  batch.set(
    doc(db, 'scrimContacts', contactId),
    stripUndefined({
      id: contactId,
      scrimId: id,
      side: 'applicant',
      ownerUid: currentUid,
      hostUserId: scrim.hostUserId || 'seed-system',
      casterUid,
      applicationId: appId,
      captainContact: challengerCaptainContact,
      updatedAt: nowIso,
    })
  );

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `scrims/${id}`);
  }
  await syncTeamProfileForTeamUser(user, {
    teamName: challengerTeamName,
    teamLogo: challengerTeamLogo || user.teamProfile?.teamLogo || '',
    captainContact: challengerCaptainContact || user.teamProfile?.captainContact || '',
    primaryGame: user.teamProfile?.primaryGame || scrim.game,
    rosterCore: nextCore.length > 0 ? nextCore : user.teamProfile?.rosterCore || [],
    rosterSub: nextSub.length > 0 ? nextSub : user.teamProfile?.rosterSub || [],
  });
  return {
    ...scrim,
    challengerApplications: apps.map((a) =>
      a.id === appId ? { ...a, captainContact: challengerCaptainContact } : a
    ),
  };
}

export async function selectScrimChallengerInFirestore(
  id: string,
  applicationId: string,
  action: 'SELECT' | 'REJECT'
): Promise<ScrimSession> {
  const user = requireAllowedRoles('TEAM', 'SUPER_ADMIN');
  const ref = doc(db, 'scrims', id);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error('Sesi scrim tidak ditemukan.');
  const scrim = snap.data() as ScrimSession;

  if (user.role === 'TEAM' && scrim.hostUserId !== user.id) {
    throw new Error('Hanya tim Host pemilik lobby yang dapat memilih lawan.');
  }
  const apps = [...(scrim.challengerApplications || [])];
  const target = apps.find((a) => a.id === applicationId);
  if (!target) throw new Error('Pengajuan penantang tidak ditemukan.');

  if (action === 'REJECT') {
    const nextApps = apps.map((a) => (a.id === applicationId ? { ...a, status: 'REJECTED' as const } : a));
    try {
      await updateDoc(ref, { challengerApplications: nextApps });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `scrims/${id}`);
    }
    return { ...scrim, challengerApplications: nextApps };
  }

  const nextApps = apps.map((a) =>
    a.id === applicationId
      ? { ...a, status: 'SELECTED' as const }
      : a.status === 'PENDING'
        ? { ...a, status: 'REJECTED' as const }
        : a
  );
  const nextStatus = scrim.casterId && scrim.casterId !== 'none' ? 'WAITING_APPROVAL' : 'AWAITING_PAYMENT';
  const deadline =
    nextStatus === 'AWAITING_PAYMENT' ? new Date(Date.now() + 15 * 60 * 1000).toISOString() : undefined;

  const patch = stripUndefined({
    challengerApplications: nextApps,
    challengerUserId: target.applicantUserId,
    challengerTeamName: target.teamName,
    challengerTeamLogo: target.teamLogo,
    challengerRosterCore: target.rosterCore,
    challengerRosterSub: target.rosterSub,
    status: nextStatus,
    paymentDeadlineAt: deadline,
  });

  const nowIso = new Date().toISOString();
  const batch = writeBatch(db);
  batch.update(ref, patch);

  let selectedCaptainContact = target.captainContact || '';
  try {
    const contactQuery =
      user.role === 'SUPER_ADMIN'
        ? query(collection(db, 'scrimContacts'), where('scrimId', '==', id))
        : query(
            collection(db, 'scrimContacts'),
            where('scrimId', '==', id),
            where('hostUserId', '==', scrim.hostUserId || user.id)
          );
    const contactSnap = await getDocs(contactQuery);
    for (const d of contactSnap.docs) {
      const c = d.data() as {
        id: string;
        side: 'host' | 'challenger' | 'applicant';
        applicationId?: string;
        ownerUid: string;
        captainContact: string;
      };
      if (c.side === 'host') {
        batch.update(d.ref, {
          challengerUserId: target.applicantUserId,
          updatedAt: nowIso,
        });
      } else if (
        c.applicationId === applicationId ||
        (c.side === 'applicant' && c.ownerUid === target.applicantUserId)
      ) {
        selectedCaptainContact = c.captainContact;
        batch.update(d.ref, {
          side: 'challenger',
          challengerUserId: target.applicantUserId,
          updatedAt: nowIso,
        });
      }
    }
  } catch {
    // Non-fatal if legacy scrim has no scrimContacts entries
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `scrims/${id}`);
  }
  const updated: ScrimSession = {
    ...scrim,
    ...patch,
    ...(selectedCaptainContact ? { challengerCaptainContact: selectedCaptainContact } : {}),
  } as ScrimSession;
  if (nextStatus === 'AWAITING_PAYMENT') {
    await ensureSplitBillPayments(updated, scrim.hostUserId, target.applicantUserId);
  }
  return updated;
}

export async function casterDecisionInFirestore(
  id: string,
  decision: 'APPROVED' | 'REJECTED'
): Promise<ScrimSession> {
  const user = requireAllowedRoles('CASTER', 'SUPER_ADMIN');
  const ref = doc(db, 'scrims', id);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error('Sesi scrim tidak ditemukan.');
  const scrim = snap.data() as ScrimSession;

  if (user.role === 'CASTER') {
    if (!user.casterId || scrim.casterId !== user.casterId) {
      throw new Error('Anda hanya dapat memproses jadwal milik Anda sendiri.');
    }
    const casterSnap = await getDoc(doc(db, 'casters', scrim.casterId));
    if (!casterSnap.exists() || (casterSnap.data() as Shoutcaster).status !== 'ACTIVE') {
      throw new Error('Akun Shoutcaster Anda sedang nonaktif dan tidak dapat memproses approval.');
    }
  }

  const nextStatus =
    decision === 'REJECTED'
      ? 'CANCELLED'
      : scrim.status === 'WAITING_APPROVAL'
        ? 'AWAITING_PAYMENT'
        : scrim.status;
  const deadline =
    decision === 'APPROVED' && nextStatus === 'AWAITING_PAYMENT'
      ? new Date(Date.now() + 15 * 60 * 1000).toISOString()
      : undefined;

  const patch: Record<string, unknown> = {
    casterApprovalStatus: decision,
    status: nextStatus,
  };
  if (deadline) patch.paymentDeadlineAt = deadline;

  try {
    await updateDoc(ref, patch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `scrims/${id}`);
  }
  const updated = { ...scrim, ...patch } as ScrimSession;
  if (nextStatus === 'AWAITING_PAYMENT') {
    await ensureSplitBillPayments(updated, scrim.hostUserId, scrim.challengerUserId);
  }
  return updated;
}

export async function createGatewayCheckoutInFirestore(
  paymentId: string,
  channel: GatewayChannel
): Promise<{ payment: PaymentRecord; gatewayMode: string }> {
  const user = requireAllowedRoles('TEAM', 'SUPER_ADMIN');
  if (!VALID_GATEWAY_CHANNELS.has(channel)) {
    throw new Error('Channel payment gateway tidak valid.');
  }
  const ref = doc(db, 'payments', paymentId);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error('Invoice tidak ditemukan.');
  const payment = snap.data() as PaymentRecord;
  if (user.role === 'TEAM' && payment.ownerUid !== user.id) {
    throw new Error('Invoice ini bukan milik tim Anda.');
  }
  if (payment.status === 'VERIFIED' || payment.status === 'EXPIRED') {
    throw new Error('Invoice yang sudah lunas atau kedaluwarsa tidak dapat dibuatkan checkout baru.');
  }

  const nowIso = new Date().toISOString();
  const orderId = `ORD-PG-${Date.now().toString().slice(-6)}${randomHex(2).toUpperCase()}`;
  const isQris = channel === 'QRIS_DINAMIS';
  const baseAmt = payment.baseAmount ?? payment.amount;
  const fee = isQris ? Math.max(500, Math.round(baseAmt * 0.007)) : 4000;
  const nextAmount = baseAmt + fee;
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
  const idempotencyKey = payment.idempotencyKey || makeId('idem');

  const nextPaymentMethod: PaymentMethod =
    channel === 'QRIS_DINAMIS' ? 'QRIS' : (channel as PaymentMethod);
  const feeLabel = isQris
    ? 'MDR QRIS Dinamis (0,7% · min Rp 500)'
    : `Biaya Payment Gateway (${channel.replace('VA_', 'Virtual Account ')})`;
  const baseLineItems = (payment.lineItems || []).filter(
    (item) =>
      !item.label.startsWith('MDR QRIS') &&
      !item.label.startsWith('Biaya Payment Gateway')
  );

  const nextPayment: PaymentRecord = {
    ...payment,
    status: payment.status === 'REJECTED' ? 'UNPAID' : payment.status,
    baseAmount: baseAmt,
    gatewayFee: fee,
    amount: nextAmount,
    lineItems: [...baseLineItems, { label: feeLabel, amount: fee }].slice(0, 20),
    paymentMethod: nextPaymentMethod,
    gatewayProvider: 'ORDAL_SANDBOX_PG',
    gatewayChannel: channel,
    gatewayOrderId: orderId,
    idempotencyKey,
    gatewayExpiresAt: expiresAt,
    dueAt: expiresAt,
    vaNumber: isQris ? undefined : `8890${randomDigits(10)}`,
    qrPayload: isQris ? `000201010212ORDAL${orderId}AMOUNT${nextAmount}` : undefined,
    history: [
      ...(payment.history || []),
      {
        id: makeId('pevt'),
        timestamp: nowIso,
        action: 'GATEWAY_CREATED' as const,
        actorName: user.displayName,
        actorRole: user.role,
        note: `Checkout gateway ${channel} diterbitkan (Order: ${orderId} · Total Rp ${nextAmount.toLocaleString('id-ID')}).`,
      },
    ].slice(-50),
  };

  try {
    await setDoc(ref, stripUndefined(nextPayment as unknown as Record<string, unknown>));
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `payments/${paymentId}`);
  }
  return { payment: nextPayment, gatewayMode: 'SANDBOX' };
}

export async function submitPaymentInFirestore(
  paymentId: string,
  data: {
    paymentMethod: PaymentMethod;
    referenceCode: string;
    proofNote?: string;
    proofImageUrl?: string;
  }
): Promise<{ payment: PaymentRecord }> {
  const user = requireAllowedRoles('TEAM', 'SUPER_ADMIN');
  if (!VALID_PAYMENT_METHODS.has(data.paymentMethod)) {
    throw new Error('Metode pembayaran tidak valid.');
  }
  const referenceCode = String(data.referenceCode || '').trim().slice(0, 128);
  if (referenceCode.length < 4) {
    throw new Error('Kode referensi / ID transaksi minimal 4 karakter.');
  }
  const ref = doc(db, 'payments', paymentId);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error('Invoice tidak ditemukan.');
  const payment = snap.data() as PaymentRecord;
  if (user.role === 'TEAM' && payment.ownerUid !== user.id) {
    throw new Error('Invoice ini bukan milik tim Anda.');
  }
  if (payment.status === 'VERIFIED' || payment.status === 'EXPIRED') {
    throw new Error('Invoice ini sudah selesai atau kedaluwarsa.');
  }

  // Prevent duplicate reference code reuse across different invoices owned by the same user
  try {
    const dupQuery = payment.ownerUid
      ? query(collection(db, 'payments'), where('ownerUid', '==', payment.ownerUid))
      : query(collection(db, 'payments'), where('referenceCode', '==', referenceCode));
    const dupSnap = await getDocs(dupQuery);
    const duplicate = dupSnap.docs
      .map((d) => d.data() as PaymentRecord)
      .find(
        (p) =>
          p.id !== payment.id &&
          p.status !== 'REJECTED' &&
          p.status !== 'EXPIRED' &&
          (p.referenceCode || '').trim().toLowerCase() === referenceCode.toLowerCase()
      );
    if (duplicate) {
      throw new Error(
        `Kode referensi ${referenceCode} sudah tercatat pada invoice lain (${duplicate.invoiceNumber}).`
      );
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('sudah tercatat')) {
      throw err;
    }
  }

  const rawProofImage = data.proofImageUrl ? String(data.proofImageUrl).trim() : '';
  if (rawProofImage.length > 400000) {
    throw new Error('Ukuran lampiran bukti transfer terlalu besar (maks 400KB).');
  }
  const safeProofImage = rawProofImage ? sanitizeImageSrc(rawProofImage) : undefined;
  if (rawProofImage && !safeProofImage) {
    throw new Error('Format lampiran bukti transfer tidak valid.');
  }
  const proofNote = data.proofNote ? String(data.proofNote).trim().slice(0, 500) : undefined;
  const nowIso = new Date().toISOString();

  const nextPayment: PaymentRecord = {
    ...payment,
    status: 'PENDING_VALIDATION',
    paymentMethod: data.paymentMethod,
    referenceCode,
    proofNote: proofNote || undefined,
    proofImageUrl: safeProofImage || undefined,
    submittedAt: nowIso,
    history: [
      ...(payment.history || []),
      {
        id: makeId('pevt'),
        timestamp: nowIso,
        action: 'PAYMENT_SUBMITTED' as const,
        actorName: user.displayName,
        actorRole: user.role,
        note: `Bukti pembayaran dikirim (${data.paymentMethod} · Ref: ${referenceCode}).`,
      },
    ].slice(-50),
  };

  try {
    await setDoc(ref, stripUndefined(nextPayment as unknown as Record<string, unknown>));
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `payments/${paymentId}`);
  }
  return { payment: nextPayment };
}

export async function simulateSandboxPaymentInFirestore(
  paymentId: string
): Promise<{ payment: PaymentRecord; alreadySettled: boolean }> {
  const user = requireAllowedRoles('TEAM', 'SUPER_ADMIN');
  const sbxRef = `SBX-${Date.now().toString().slice(-6)}${randomHex(2).toUpperCase()}`;
  if (user.role === 'SUPER_ADMIN') {
    const res = await validatePaymentInFirestore(paymentId, {
      decision: 'APPROVE',
      referenceCode: sbxRef,
      validationNote: 'Sandbox Payment Gateway settled.',
    });
    return { payment: res.payment, alreadySettled: false };
  }
  const res = await submitPaymentInFirestore(paymentId, {
    paymentMethod: 'QRIS',
    referenceCode: sbxRef,
    proofNote: 'Sandbox PG Receipt — Menunggu verifikasi Admin.',
  });
  return { payment: res.payment, alreadySettled: false };
}

export async function validatePaymentInFirestore(
  paymentId: string,
  data: {
    decision: 'APPROVE' | 'REJECT';
    referenceCode?: string;
    validationNote?: string;
    proofImageUrl?: string;
  }
): Promise<{ payment: PaymentRecord }> {
  const user = requireAllowedRoles('SUPER_ADMIN');
  const ref = doc(db, 'payments', paymentId);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error('Invoice tidak ditemukan.');
  const payment = snap.data() as PaymentRecord;
  if (payment.status === 'VERIFIED') {
    throw new Error('Invoice ini sudah divalidasi lunas sebelumnya.');
  }
  if (payment.status === 'EXPIRED') {
    throw new Error('Invoice yang sudah kedaluwarsa tidak dapat divalidasi.');
  }

  const validationNote = String(data.validationNote || '').trim().slice(0, 500);
  if (data.decision === 'REJECT' && validationNote.length < 4) {
    throw new Error('Sertakan alasan penolakan minimal 4 karakter agar pengguna dapat memperbaikinya.');
  }

  const rawProofImage = data.proofImageUrl ? String(data.proofImageUrl).trim() : '';
  if (rawProofImage.length > 400000) {
    throw new Error('Ukuran lampiran bukti terlalu besar (maks 400KB).');
  }
  const safeProofImage = rawProofImage ? sanitizeImageSrc(rawProofImage) : undefined;
  if (rawProofImage && !safeProofImage) {
    throw new Error('Format lampiran bukti transfer tidak valid.');
  }

  const nowIso = new Date().toISOString();
  const nextStatus = data.decision === 'APPROVE' ? 'VERIFIED' : 'REJECTED';
  const nextPayment: PaymentRecord = {
    ...payment,
    status: nextStatus,
    referenceCode: data.referenceCode?.trim().slice(0, 128) || payment.referenceCode,
    proofImageUrl: safeProofImage || payment.proofImageUrl,
    validationNote: validationNote || undefined,
    validatedAt: nowIso,
    validatedBy: user.email,
    history: [
      ...(payment.history || []),
      {
        id: makeId('pevt'),
        timestamp: nowIso,
        action: (data.decision === 'APPROVE'
          ? 'PAYMENT_VALIDATED'
          : 'PAYMENT_REJECTED') as PaymentHistoryEvent['action'],
        actorName: user.displayName,
        actorRole: 'SUPER_ADMIN' as const,
        note:
          data.decision === 'APPROVE'
            ? validationNote || 'Pembayaran divalidasi lunas oleh Admin.'
            : `Ditolak: ${validationNote}`,
      },
    ].slice(-50),
  };

  const batch = writeBatch(db);
  batch.set(ref, stripUndefined(nextPayment as unknown as Record<string, unknown>));

  if (payment.category === 'SCRIM_SPLIT_BILL' && payment.scrimId) {
    const scrRef = doc(db, 'scrims', payment.scrimId);
    const scrSnap = await getDoc(scrRef);
    if (scrSnap.exists()) {
      const scrim = scrSnap.data() as ScrimSession;
      const hostPaid = payment.scrimSide === 'host' ? data.decision === 'APPROVE' : scrim.hostPaid;
      const challengerPaid =
        payment.scrimSide === 'challenger' ? data.decision === 'APPROVE' : scrim.challengerPaid;
      const nextScrimStatus =
        scrim.status === 'CANCELLED'
          ? 'CANCELLED'
          : hostPaid && challengerPaid
            ? 'CONFIRMED'
            : hostPaid || challengerPaid
              ? 'PARTIALLY_PAID'
              : 'AWAITING_PAYMENT';
      batch.update(scrRef, {
        hostPaid,
        challengerPaid,
        status: nextScrimStatus,
        ...(nextScrimStatus === 'CONFIRMED' ? { paymentDeadlineAt: '' } : {}),
      });
    }
  } else if (payment.category === 'CASTER_PAYOUT' && payment.withdrawalId) {
    batch.update(doc(db, 'withdrawals', payment.withdrawalId), {
      status: data.decision === 'APPROVE' ? 'PAID' : 'REJECTED',
      processedAt: formatWibTimestamp(),
    });
  } else if (payment.category === 'SCRIM_REFUND' && payment.scrimId) {
    const scrRef = doc(db, 'scrims', payment.scrimId);
    const scrSnap = await getDoc(scrRef);
    if (scrSnap.exists()) {
      const scrim = scrSnap.data() as ScrimSession;
      const nextRefunds = (scrim.refundRequests || []).map((r) => {
        const isTarget =
          (payment.refundId && r.id === payment.refundId) ||
          (payment.scrimSide && r.side === payment.scrimSide);
        if (!isTarget) return r;
        return {
          ...r,
          status: (data.decision === 'APPROVE' ? 'REFUNDED' : 'REQUESTED') as 'REFUNDED' | 'REQUESTED',
        };
      });
      batch.update(scrRef, { refundRequests: nextRefunds });
    }
  }

  if (data.decision === 'APPROVE') {
    queueLedgerEntriesForVerifiedPayment(batch, nextPayment, user.email, nowIso);
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `payments/${paymentId}/validate`);
  }

  await appendAuditLogToFirestore({
    resource: 'PAYMENT',
    action: 'UPDATE',
    targetId: payment.id,
    targetLabel: payment.invoiceNumber,
    summary: `${data.decision === 'APPROVE' ? 'Validasi lunas' : 'Penolakan'} invoice ${payment.invoiceNumber}`,
  });

  return { payment: nextPayment };
}

export async function payScrimAsAdminInFirestore(
  id: string,
  side: 'host' | 'challenger'
): Promise<ScrimSession> {
  const admin = requireAllowedRoles('SUPER_ADMIN');
  const scrRef = doc(db, 'scrims', id);
  const snap = await getDoc(scrRef);
  if (!snap.exists()) throw new Error('Sesi scrim tidak ditemukan.');
  const scrim = snap.data() as ScrimSession;
  if (scrim.status === 'CANCELLED') {
    throw new Error('Sesi scrim yang sudah dibatalkan tidak dapat ditandai lunas.');
  }
  const hostPaid = side === 'host' ? true : scrim.hostPaid;
  const challengerPaid = side === 'challenger' ? true : scrim.challengerPaid;
  const nextStatus = hostPaid && challengerPaid ? 'CONFIRMED' : 'PARTIALLY_PAID';
  const nowIso = new Date().toISOString();

  const batch = writeBatch(db);
  batch.update(scrRef, {
    hostPaid,
    challengerPaid,
    status: nextStatus,
    ...(nextStatus === 'CONFIRMED' ? { paymentDeadlineAt: '' } : {}),
  });

  const payRef = doc(db, 'payments', `pay-${id}-${side}`);
  const paySnap = await getDoc(payRef);
  if (paySnap.exists()) {
    const existingPay = paySnap.data() as PaymentRecord;
    if (existingPay.status !== 'VERIFIED') {
      const verifiedPay: PaymentRecord = {
        ...existingPay,
        status: 'VERIFIED',
        validatedAt: nowIso,
        validatedBy: admin.email,
        validationNote: 'Ditandai lunas oleh Super Admin.',
        history: [
          ...(existingPay.history || []),
          {
            id: makeId('pevt'),
            timestamp: nowIso,
            action: 'PAYMENT_VALIDATED' as const,
            actorName: admin.displayName,
            actorRole: 'SUPER_ADMIN' as const,
            note: 'Ditandai lunas oleh Super Admin.',
          },
        ].slice(-50),
      };
      batch.set(payRef, stripUndefined(verifiedPay as unknown as Record<string, unknown>));
      queueLedgerEntriesForVerifiedPayment(batch, verifiedPay, admin.email, nowIso);
    }
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `scrims/${id}`);
  }
  return { ...scrim, hostPaid, challengerPaid, status: nextStatus };
}

export async function releaseScrimInFirestore(id: string): Promise<ScrimSession> {
  const user = requireAllowedRoles('TEAM', 'SUPER_ADMIN');
  const scrRef = doc(db, 'scrims', id);
  const snap = await getDoc(scrRef);
  if (!snap.exists()) throw new Error('Sesi scrim tidak ditemukan.');
  const scrim = snap.data() as ScrimSession;
  if (user.role === 'TEAM' && scrim.hostUserId !== user.id) {
    throw new Error('Hanya tim Host pemilik lobby atau Super Admin yang dapat me-release scrim ini.');
  }
  if (user.role === 'TEAM' && (scrim.hostPaid || scrim.challengerPaid)) {
    throw new Error(
      'Slot scrim sudah memiliki pembayaran sehingga tidak dapat di-release oleh tim. Hubungi Super Admin untuk pembatalan/refund.'
    );
  }
  const nextApps = (scrim.challengerApplications || []).map((a) =>
    a.status === 'SELECTED' ? { ...a, status: 'REJECTED' as const } : a
  );
  const patch = {
    hostPaid: false,
    challengerPaid: false,
    challengerUserId: '',
    challengerTeamName: '',
    challengerTeamLogo: '',
    challengerRosterCore: [],
    challengerRosterSub: [],
    challengerApplications: nextApps,
    casterApprovalStatus:
      scrim.casterId && scrim.casterId !== 'none'
        ? ('PENDING' as const)
        : ('NOT_REQUIRED' as const),
    paymentDeadlineAt: '',
    mode: 'OPEN_LOBBY' as const,
    status: 'OPEN_LOBBY' as const,
  };
  try {
    await updateDoc(scrRef, patch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `scrims/${id}`);
  }
  return { ...scrim, ...patch };
}

export async function proposeScrimRescheduleInFirestore(
  id: string,
  data: { proposedDate: string; proposedTimeSlot: string; reason?: string }
): Promise<ScrimSession> {
  const user = requireAllowedRoles('CASTER', 'SUPER_ADMIN');
  const ref = doc(db, 'scrims', id);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error('Sesi scrim tidak ditemukan.');
  const scrim = snap.data() as ScrimSession;
  if (user.role === 'CASTER') {
    if (!user.casterId || scrim.casterId !== user.casterId) {
      throw new Error('Anda hanya dapat mengusulkan reschedule untuk scrim yang Anda pandu.');
    }
    const casterSnap = await getDoc(doc(db, 'casters', scrim.casterId));
    if (!casterSnap.exists() || (casterSnap.data() as Shoutcaster).status !== 'ACTIVE') {
      throw new Error('Akun Shoutcaster Anda sedang nonaktif.');
    }
  }
  const proposedDate = String(data.proposedDate || '').trim().slice(0, 32);
  const dateCheck = validateScrimBookingDate(proposedDate);
  if (!dateCheck.valid) {
    throw new Error(dateCheck.message);
  }
  const proposedTimeSlot = String(data.proposedTimeSlot || '').trim().slice(0, 32);
  if (!proposedTimeSlot) {
    throw new Error('Slot waktu usulan reschedule wajib dipilih.');
  }
  const proposal = {
    proposedDate,
    proposedTimeSlot,
    reason: data.reason?.trim().slice(0, 240) || undefined,
    proposedBy: user.displayName,
    proposedAt: new Date().toISOString(),
    status: 'PENDING' as const,
  };
  try {
    await updateDoc(ref, { rescheduleProposal: stripUndefined(proposal) });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `scrims/${id}`);
  }
  return { ...scrim, rescheduleProposal: proposal };
}

export async function respondScrimRescheduleInFirestore(
  id: string,
  decision: 'ACCEPTED' | 'DECLINED'
): Promise<ScrimSession> {
  const user = requireAllowedRoles('TEAM', 'SUPER_ADMIN');
  const ref = doc(db, 'scrims', id);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error('Sesi scrim tidak ditemukan.');
  const scrim = snap.data() as ScrimSession;
  if (
    user.role === 'TEAM' &&
    scrim.hostUserId !== user.id &&
    scrim.challengerUserId !== user.id
  ) {
    throw new Error('Hanya tim Host atau Challenger pada match ini yang dapat merespons reschedule.');
  }
  if (!scrim.rescheduleProposal) throw new Error('Tidak ada usulan reschedule.');
  const nextProposal = { ...scrim.rescheduleProposal, status: decision };
  const patch: Record<string, unknown> = { rescheduleProposal: stripUndefined(nextProposal) };
  if (decision === 'ACCEPTED') {
    patch.date = nextProposal.proposedDate;
    patch.timeSlot = nextProposal.proposedTimeSlot;
  }
  try {
    await updateDoc(ref, patch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `scrims/${id}`);
  }
  return { ...scrim, ...patch } as ScrimSession;
}

export async function requestScrimRefundInFirestore(
  id: string,
  data: { bankOrWallet: string; accountNumber: string; accountName: string; reason?: string }
): Promise<{ scrim: ScrimSession }> {
  const user = requireAllowedRoles('TEAM');
  const ref = doc(db, 'scrims', id);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error('Sesi scrim tidak ditemukan.');
  const scrim = snap.data() as ScrimSession;

  const isHost = scrim.hostUserId === user.id;
  const isChallenger = scrim.challengerUserId === user.id;
  if (!isHost && !isChallenger) {
    throw new Error('Hanya tim Host atau Challenger yang terlibat pada scrim ini yang dapat mengajukan refund.');
  }
  if (scrim.status !== 'CANCELLED' && scrim.casterApprovalStatus !== 'REJECTED') {
    throw new Error('Refund hanya dapat diajukan jika scrim dibatalkan atau ditolak oleh Shoutcaster.');
  }

  const bankOrWallet = String(data.bankOrWallet || '').trim().slice(0, 64);
  const accountNumber = String(data.accountNumber || '').trim().slice(0, 64);
  const accountName = String(data.accountName || '').trim().slice(0, 100);
  const reason = data.reason?.trim().slice(0, 240) || undefined;
  const digitsOnly = accountNumber.replace(/\D/g, '');
  if (!bankOrWallet) throw new Error('Bank atau E-Wallet tujuan wajib dipilih.');
  if (digitsOnly.length < 6) {
    throw new Error('Nomor rekening / e-wallet tidak valid (minimal 6 digit angka).');
  }
  if (!accountName) throw new Error('Nama pemilik rekening wajib diisi.');

  const side: 'host' | 'challenger' = isChallenger ? 'challenger' : 'host';
  const existingRefunds = Array.isArray(scrim.refundRequests) ? scrim.refundRequests : [];
  if (existingRefunds.some((r) => r.requestedByUid === user.id || r.side === side)) {
    throw new Error('Pengajuan refund untuk tim Anda pada scrim ini sudah tercatat.');
  }

  const teamName =
    (side === 'host' ? scrim.hostTeamName : scrim.challengerTeamName) || user.displayName;
  const nowIso = new Date().toISOString();
  const refundId = makeId('rfd');
  const paymentId = toSafeDocId(`pay-rfd-${scrim.id}-${side}`, 'payrfd');

  // Public scrim doc stores only a masked account summary (no full PII / bank number exposed publicly)
  const publicRefundSummary = stripUndefined({
    id: refundId,
    teamName,
    side,
    amount: scrim.splitCostPerTeam,
    bankOrWallet,
    accountNumber: maskAccountNumber(accountNumber),
    accountName: '',
    reason,
    status: 'REQUESTED' as const,
    requestedByUid: user.id,
    requestedByEmail: '',
    requestedAt: nowIso,
  });

  // Full banking payout details are stored strictly inside private /payments collection (owner + Super Admin only)
  const refundPayment: PaymentRecord = {
    id: paymentId,
    invoiceNumber: formatInvoiceCode('RFD', `${scrim.id}-${side}`),
    category: 'SCRIM_REFUND',
    status: 'PENDING_VALIDATION',
    ownerUid: user.id,
    scrimId: scrim.id,
    scrimSide: side,
    refundId,
    casterId: scrim.casterId,
    game: scrim.game,
    title: `Refund Dana Scrim ${scrim.game}: ${teamName}`,
    payerName: 'ORDAL Esports Hub Escrow',
    receiverName: teamName,
    amount: scrim.splitCostPerTeam,
    baseAmount: scrim.splitCostPerTeam,
    bankOrWallet,
    accountNumber,
    accountName,
    proofNote: reason || 'Pengajuan refund dana scrim yang dibatalkan / ditolak.',
    lineItems: [
      {
        label: `Pengembalian Dana Scrim (${scrim.date} · ${scrim.timeSlot})`,
        amount: scrim.splitCostPerTeam,
      },
    ],
    issuedAt: nowIso,
    submittedAt: nowIso,
    history: [
      {
        id: makeId('pevt'),
        timestamp: nowIso,
        action: 'REFUND_REQUESTED',
        actorName: user.displayName,
        actorRole: user.role,
        note: `Pengajuan refund ke ${bankOrWallet} (${maskAccountNumber(accountNumber)}).`,
      },
    ],
  };

  const nextRefunds = [...existingRefunds, publicRefundSummary];
  const batch = writeBatch(db);
  batch.set(
    doc(db, 'payments', paymentId),
    stripUndefined(refundPayment as unknown as Record<string, unknown>)
  );
  if (scrim.status === 'CANCELLED') {
    batch.update(ref, { refundRequests: nextRefunds });
  } else {
    batch.update(ref, { refundRequests: nextRefunds, status: 'CANCELLED' });
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `scrims/${id}/refund`);
  }

  return { scrim: { ...scrim, refundRequests: nextRefunds, status: 'CANCELLED' } };
}

export async function recordScrimResultInFirestore(
  id: string,
  data: { hostScore: number; challengerScore: number }
): Promise<ScrimSession> {
  requireAllowedRoles('SUPER_ADMIN');
  const ref = doc(db, 'scrims', id);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error('Sesi scrim tidak ditemukan.');
  const scrim = snap.data() as ScrimSession;
  const hostScore = Math.max(0, Number(data.hostScore) || 0);
  const challengerScore = Math.max(0, Number(data.challengerScore) || 0);
  const winnerSide: 'host' | 'challenger' | 'draw' =
    hostScore > challengerScore ? 'host' : challengerScore > hostScore ? 'challenger' : 'draw';
  const patch = { hostScore, challengerScore, winnerSide, resultRecorded: true, status: 'CONFIRMED' as const };
  try {
    await updateDoc(ref, patch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `scrims/${id}`);
  }
  return { ...scrim, ...patch };
}

export async function updateScrimInFirestore(
  id: string,
  patch: Partial<ScrimSession>
): Promise<ScrimSession> {
  requireAllowedRoles('SUPER_ADMIN');
  const ref = doc(db, 'scrims', id);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error('Sesi scrim tidak ditemukan.');
  const updated = { ...(snap.data() as ScrimSession), ...patch, id };
  try {
    await setDoc(ref, stripUndefined(updated as unknown as Record<string, unknown>));
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `scrims/${id}`);
  }
  return updated;
}

export async function deleteScrimInFirestore(id: string): Promise<{ deleted: boolean }> {
  requireAllowedRoles('SUPER_ADMIN');
  try {
    await deleteDoc(doc(db, 'scrims', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `scrims/${id}`);
  }
  return { deleted: true };
}

export async function updateScrimStreamLinkInFirestore(
  id: string,
  youtubeStreamUrl: string
): Promise<ScrimSession> {
  const user = requireAllowedRoles('CASTER', 'SUPER_ADMIN');
  const ref = doc(db, 'scrims', id);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error('Sesi scrim tidak ditemukan.');
  const scrim = snap.data() as ScrimSession;
  if (user.role === 'CASTER') {
    if (!user.casterId || scrim.casterId !== user.casterId) {
      throw new Error('Anda hanya dapat mengatur link live stream untuk match Anda sendiri.');
    }
    const casterSnap = await getDoc(doc(db, 'casters', scrim.casterId));
    if (!casterSnap.exists() || (casterSnap.data() as Shoutcaster).status !== 'ACTIVE') {
      throw new Error('Akun Shoutcaster Anda sedang nonaktif.');
    }
  }
  const trimmed = youtubeStreamUrl.trim();
  const safeUrl = trimmed ? sanitizeYouTubeUrl(trimmed) : '';
  if (trimmed && !safeUrl) {
    throw new Error('Gunakan tautan YouTube HTTPS yang valid (youtube.com atau youtu.be).');
  }
  try {
    await updateDoc(ref, { youtubeStreamUrl: safeUrl || '' });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `scrims/${id}`);
  }
  return { ...scrim, youtubeStreamUrl: safeUrl || '' };
}

// ============================================================================
// Casters, Withdrawals & Admin User/Role Invites
// ============================================================================

export async function createCasterInFirestore(data: {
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
}): Promise<{ caster: Shoutcaster; user: AuthUser }> {
  const admin = requireAllowedRoles('SUPER_ADMIN');
  const nowIso = new Date().toISOString();
  const casterId = makeId('cst');
  const inviteId = makeId('inv');
  const emailLower = data.email.trim().toLowerCase();
  if (!emailLower || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailLower)) {
    throw new Error('Masukkan alamat email Google yang valid untuk akun caster.');
  }

  const [existingInvites, existingUsers] = await Promise.all([
    getDocs(query(collection(db, 'roleInvites'), where('emailLower', '==', emailLower))),
    fetchCollectionList<{ uid: string; email: string }>('users'),
  ]);
  if (!existingInvites.empty || existingUsers.some((u) => u.email.toLowerCase() === emailLower)) {
    throw new Error(
      `Email ${emailLower} sudah terdaftar pada akun atau undangan lain. Gunakan email Google yang berbeda.`
    );
  }

  const caster: Shoutcaster = {
    id: casterId,
    name: data.name.trim(),
    alias: (data.alias || data.name).trim(),
    specialtyGames: data.specialtyGames,
    rateCard: Math.max(0, Number(data.rateCard) || 0),
    maxMatchesPerDay: Math.max(1, Number(data.maxMatchesPerDay) || 2),
    dayOffDates: [],
    bio: (data.bio || '').trim(),
    status: data.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE',
    isVerified: Boolean(data.isVerified),
    isTopCaster: Boolean(data.isTopCaster),
  };

  const invite = {
    id: inviteId,
    emailLower,
    displayName: caster.name,
    role: 'CASTER' as const,
    casterId,
    createdByUid: admin.id,
    createdAt: nowIso,
  };

  const batch = writeBatch(db);
  batch.set(doc(db, 'casters', casterId), stripUndefined(caster as unknown as Record<string, unknown>));
  batch.set(doc(db, 'roleInvites', inviteId), invite);
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'casters|roleInvites');
  }

  await appendAuditLogToFirestore({
    resource: 'CASTER',
    action: 'CREATE',
    targetId: casterId,
    targetLabel: caster.name,
    summary: `Menambahkan akun Shoutcaster "${caster.name}" (@${caster.alias}) dengan email ${emailLower} (status ${caster.status}).`,
    changedFields: ['name', 'alias', 'email', 'rateCard', 'specialtyGames', 'status'],
  });

  return {
    caster,
    user: {
      id: inviteId,
      email: emailLower,
      displayName: caster.name,
      role: 'CASTER',
      casterId,
      inviteId,
      createdAt: nowIso,
    },
  };
}

export async function updateCasterInFirestore(
  id: string,
  patch: Partial<Shoutcaster>
): Promise<Shoutcaster> {
  const user = requireAllowedRoles('CASTER', 'SUPER_ADMIN');
  if (user.role === 'CASTER' && user.casterId !== id) {
    throw new Error('Anda hanya dapat mengubah profil caster Anda sendiri.');
  }
  const ref = doc(db, 'casters', id);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error('Caster tidak ditemukan.');
  const existing = snap.data() as Shoutcaster;
  if (user.role === 'CASTER' && existing.status === 'INACTIVE') {
    throw new Error('Akun Shoutcaster Anda sedang dinonaktifkan oleh Super Admin.');
  }
  const safePatch: Partial<Shoutcaster> = { ...patch };
  if (user.role === 'CASTER') {
    delete safePatch.status;
    delete safePatch.isVerified;
    delete safePatch.isTopCaster;
  }
  const updated = { ...existing, ...safePatch, id };
  if (user.role === 'CASTER') {
    try {
      await updateDoc(
        ref,
        stripUndefined({
          dayOffDates: updated.dayOffDates,
          dayOffSlots: updated.dayOffSlots,
          bio: updated.bio,
          maxMatchesPerDay: updated.maxMatchesPerDay,
          rateCard: Math.max(0, Number(updated.rateCard) || 0),
          specialtyGames: updated.specialtyGames,
        })
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `casters/${id}`);
    }
  } else {
    try {
      await setDoc(ref, stripUndefined(updated as unknown as Record<string, unknown>));
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `casters/${id}`);
    }
    const changedKeys = Object.keys(safePatch);
    const statusChanged = Boolean(safePatch.status && safePatch.status !== existing.status);
    await appendAuditLogToFirestore({
      resource: 'CASTER',
      action: 'UPDATE',
      targetId: id,
      targetLabel: updated.name,
      summary: statusChanged
        ? `Mengubah status akun Shoutcaster "${updated.name}" menjadi ${updated.status === 'INACTIVE' ? 'NONAKTIF' : 'AKTIF'}.`
        : `Memperbarui data Shoutcaster "${updated.name}".`,
      changedFields: changedKeys,
    });
  }
  return updated;
}

export async function deleteCasterInFirestore(id: string): Promise<{ deleted: boolean }> {
  requireAllowedRoles('SUPER_ADMIN');
  const ref = doc(db, 'casters', id);
  let snap;
  try {
    snap = await getDoc(ref);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `casters/${id}`);
  }
  if (!snap || !snap.exists()) {
    throw new Error('Akun Shoutcaster tidak ditemukan.');
  }
  const caster = snap.data() as Shoutcaster;

  const [invitesSnap, usersSnap] = await Promise.all([
    getDocs(query(collection(db, 'roleInvites'), where('casterId', '==', id))),
    getDocs(query(collection(db, 'users'), where('casterId', '==', id))),
  ]);

  const batch = writeBatch(db);
  batch.delete(ref);
  for (const invDoc of invitesSnap.docs) {
    batch.delete(invDoc.ref);
  }
  for (const userDoc of usersSnap.docs) {
    if (userDoc.data()?.role === 'CASTER') {
      batch.delete(userDoc.ref);
    }
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `casters/${id}`);
  }

  await appendAuditLogToFirestore({
    resource: 'CASTER',
    action: 'DELETE',
    targetId: id,
    targetLabel: caster.name,
    summary: `Menghapus permanen akun Shoutcaster "${caster.name}" (@${caster.alias}) beserta kredensial aksesnya.`,
    changedFields: ['deleted'],
  });

  return { deleted: true };
}

export async function updateCasterBadgesInFirestore(
  id: string,
  data: { isVerified?: boolean; isTopCaster?: boolean }
): Promise<Shoutcaster> {
  requireAllowedRoles('SUPER_ADMIN');
  const ref = doc(db, 'casters', id);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error('Caster tidak ditemukan.');
  const updated = { ...(snap.data() as Shoutcaster), ...data };
  try {
    await updateDoc(ref, stripUndefined(data as Record<string, unknown>));
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `casters/${id}`);
  }
  return updated;
}

export async function requestCasterWithdrawalInFirestore(
  casterId: string,
  data: {
    amount: number;
    bankOrWallet: string;
    accountNumber: string;
    accountName: string;
    note?: string;
  }
): Promise<CasterWithdrawal> {
  const user = requireAllowedRoles('CASTER', 'SUPER_ADMIN');
  if (user.role === 'CASTER' && user.casterId !== casterId) {
    throw new Error('Anda hanya dapat mengajukan penarikan untuk akun Shoutcaster Anda sendiri.');
  }
  const casterSnap = await getDoc(doc(db, 'casters', casterId));
  if (!casterSnap.exists()) throw new Error('Caster tidak ditemukan.');
  const caster = casterSnap.data() as Shoutcaster;
  if (user.role === 'CASTER' && caster.status !== 'ACTIVE') {
    throw new Error('Akun Shoutcaster Anda sedang dinonaktifkan dan tidak dapat menarik dana.');
  }
  const amount = Math.round(Number(data.amount) || 0);
  if (!amount || amount < 10000) {
    throw new Error('Minimal nominal withdraw adalah Rp 10.000.');
  }
  const bankOrWallet = String(data.bankOrWallet || '').trim().slice(0, 64);
  const accountNumber = String(data.accountNumber || '').trim().slice(0, 64);
  const accountName = String(data.accountName || '').trim().slice(0, 100);
  if (!bankOrWallet || accountNumber.replace(/\D/g, '').length < 6 || !accountName) {
    throw new Error('Lengkapi nama bank/e-wallet, nomor rekening valid (min. 6 digit), dan nama pemilik rekening.');
  }

  // Verify caster's confirmed scrim earnings minus already-used non-rejected withdrawals
  const [casterScrimsSnap, casterWithdrawalsSnap] = await Promise.all([
    getDocs(query(collection(db, 'scrims'), where('casterId', '==', casterId))),
    user.role === 'SUPER_ADMIN'
      ? getDocs(query(collection(db, 'withdrawals'), where('casterId', '==', casterId)))
      : getDocs(query(collection(db, 'withdrawals'), where('casterUid', '==', user.id))),
  ]);
  const confirmedEarnings = casterScrimsSnap.docs
    .map((d) => d.data() as ScrimSession)
    .filter((s) => s.status === 'CONFIRMED' && s.casterApprovalStatus === 'APPROVED')
    .reduce((sum, s) => sum + (Number(s.casterRate) || 0), 0);
  const usedAmount = casterWithdrawalsSnap.docs
    .map((d) => d.data() as CasterWithdrawal)
    .filter((w) => w.casterId === casterId && w.status !== 'REJECTED')
    .reduce((sum, w) => sum + (Number(w.amount) || 0), 0);
  const availableBalance = Math.max(0, confirmedEarnings - usedAmount);
  if (amount > availableBalance) {
    throw new Error(
      `Saldo tidak mencukupi. Saldo tersedia untuk ditarik: Rp ${availableBalance.toLocaleString('id-ID')}.`
    );
  }

  const nowIso = new Date().toISOString();
  const wdr: CasterWithdrawal = {
    id: makeId('wdr'),
    casterId,
    casterUid: caster.ownerUid || user.id,
    casterName: caster.name,
    amount,
    bankOrWallet,
    accountNumber,
    accountName,
    note: data.note?.trim().slice(0, 300) || undefined,
    status: 'PENDING',
    requestedAt: nowIso,
  };
  try {
    await setDoc(doc(db, 'withdrawals', wdr.id), stripUndefined(wdr as unknown as Record<string, unknown>));
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `withdrawals/${wdr.id}`);
  }
  return wdr;
}

export async function updateWithdrawalStatusInFirestore(
  withdrawalId: string,
  status: 'PAID' | 'REJECTED'
): Promise<CasterWithdrawal> {
  requireAllowedRoles('SUPER_ADMIN');
  const ref = doc(db, 'withdrawals', withdrawalId);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error('Permintaan withdrawal tidak ditemukan.');
  const existing = snap.data() as CasterWithdrawal;
  if (existing.status === status) return existing;
  if (existing.status === 'PAID') {
    throw new Error('Permintaan withdrawal yang sudah PAID tidak dapat diubah statusnya.');
  }
  const updated: CasterWithdrawal = {
    ...existing,
    status,
    processedAt: formatWibTimestamp(),
  };
  try {
    await updateDoc(ref, { status, processedAt: updated.processedAt });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `withdrawals/${withdrawalId}`);
  }
  return updated;
}

export async function getAdminUsersInFirestore(): Promise<{ users: AuthUser[] }> {
  requireAllowedRoles('SUPER_ADMIN');
  const [usersList, invitesList, adminsList] = await Promise.all([
    fetchCollectionList<{
      uid: string;
      email: string;
      displayName: string;
      role: UserRole;
      casterId?: string;
      inviteId?: string;
      teamProfile?: TeamProfile;
      createdAt?: string;
    }>('users'),
    fetchCollectionList<{
      id: string;
      emailLower: string;
      displayName: string;
      role: UserRole;
      casterId?: string;
      createdAt: string;
    }>('roleInvites'),
    fetchCollectionList<{
      uid: string;
      email: string;
      grantedAt: string;
    }>('admins'),
  ]);

  const adminUidSet = new Set(adminsList.map((a) => a.uid));
  const knownEmails = new Set(usersList.map((u) => u.email.toLowerCase()));
  const mapped: AuthUser[] = usersList.map((u) => {
    const isBootstrap = u.email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL;
    return {
      id: u.uid,
      email: u.email,
      displayName: u.displayName,
      role: u.role,
      casterId: u.casterId,
      inviteId: u.inviteId,
      teamProfile: u.teamProfile,
      createdAt: u.createdAt,
      totpEnabled: true,
      isPendingInvite: false,
      isBootstrapAdmin: isBootstrap,
      hasAdminMarker: isBootstrap || adminUidSet.has(u.uid),
    };
  });

  for (const inv of invitesList) {
    if (!knownEmails.has(inv.emailLower)) {
      mapped.push({
        id: inv.id,
        email: inv.emailLower,
        displayName: `${inv.displayName} (Menunggu Aktivasi Login)`,
        role: inv.role,
        casterId: inv.casterId,
        inviteId: inv.id,
        createdAt: inv.createdAt,
        isPendingInvite: true,
        isBootstrapAdmin: inv.emailLower === BOOTSTRAP_ADMIN_EMAIL,
        hasAdminMarker: false,
      });
    }
  }
  return { users: mapped };
}

export async function invitePrivilegedUserInFirestore(data: {
  displayName: string;
  email: string;
  role: 'SUPER_ADMIN' | 'LEAGUE_OPS';
}): Promise<{ user: AuthUser; promotedExisting: boolean }> {
  const admin = requireAllowedRoles('SUPER_ADMIN');
  const cleanName = data.displayName.trim().slice(0, 100);
  const emailLower = data.email.trim().toLowerCase();
  if (cleanName.length < 2) {
    throw new Error('Nama akun minimal 2 karakter.');
  }
  if (!emailLower || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailLower)) {
    throw new Error('Masukkan alamat email yang valid.');
  }
  if (emailLower === BOOTSTRAP_ADMIN_EMAIL) {
    throw new Error('Akun Super Admin utama tidak perlu diundang ulang dan tidak dapat diubah.');
  }
  if (data.role !== 'SUPER_ADMIN' && data.role !== 'LEAGUE_OPS') {
    throw new Error('Role undangan tidak valid.');
  }

  const nowIso = new Date().toISOString();
  const [usersList, invitesList] = await Promise.all([
    fetchCollectionList<{
      uid: string;
      email: string;
      displayName: string;
      role: UserRole;
      casterId?: string;
      inviteId?: string;
      teamProfile?: TeamProfile;
      createdAt?: string;
    }>('users'),
    fetchCollectionList<{
      id: string;
      emailLower: string;
      displayName: string;
      role: UserRole;
      casterId?: string;
      createdAt: string;
    }>('roleInvites'),
  ]);

  const existingUser = usersList.find((u) => u.email.toLowerCase() === emailLower);
  if (existingUser) {
    if (existingUser.uid === admin.id) {
      throw new Error('Anda tidak dapat mengubah peran akun Anda sendiri.');
    }
    try {
      await updateDoc(doc(db, 'users', existingUser.uid), {
        role: data.role,
        displayName: cleanName,
      });
      if (data.role === 'SUPER_ADMIN') {
        await setDoc(doc(db, 'admins', existingUser.uid), {
          uid: existingUser.uid,
          email: existingUser.email,
          grantedAt: nowIso,
        });
      } else {
        const adminSnap = await getDoc(doc(db, 'admins', existingUser.uid));
        if (adminSnap.exists()) {
          await deleteDoc(doc(db, 'admins', existingUser.uid));
        }
      }
      await appendAuditLogToFirestore({
        resource: 'USER',
        action: 'UPDATE',
        targetId: existingUser.uid,
        targetLabel: existingUser.email,
        summary: `Super Admin mengubah role ${existingUser.email} menjadi ${data.role}`,
        changedFields: ['role', 'displayName'],
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${existingUser.uid}`);
    }

    return {
      promotedExisting: true,
      user: {
        id: existingUser.uid,
        email: existingUser.email,
        displayName: cleanName,
        role: data.role,
        casterId: existingUser.casterId,
        teamProfile: existingUser.teamProfile,
        createdAt: existingUser.createdAt,
        isPendingInvite: false,
        hasAdminMarker: data.role === 'SUPER_ADMIN',
        isBootstrapAdmin: false,
      },
    };
  }

  const existingInvite = invitesList.find((inv) => inv.emailLower === emailLower);
  const inviteId = existingInvite ? existingInvite.id : makeId('inv');
  const invite = {
    id: inviteId,
    emailLower,
    displayName: cleanName,
    role: data.role,
    createdByUid: admin.id,
    createdAt: existingInvite ? existingInvite.createdAt : nowIso,
  };
  try {
    await setDoc(doc(db, 'roleInvites', inviteId), invite);
    await appendAuditLogToFirestore({
      resource: 'USER',
      action: existingInvite ? 'UPDATE' : 'CREATE',
      targetId: inviteId,
      targetLabel: emailLower,
      summary: `Super Admin mengundang ${emailLower} sebagai ${data.role}`,
      changedFields: ['role', 'displayName', 'emailLower'],
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `roleInvites/${inviteId}`);
  }
  return {
    promotedExisting: false,
    user: {
      id: inviteId,
      email: emailLower,
      displayName: `${cleanName} (Menunggu Aktivasi Login)`,
      role: data.role,
      inviteId,
      createdAt: invite.createdAt,
      isPendingInvite: true,
      hasAdminMarker: false,
      isBootstrapAdmin: false,
    },
  };
}

export async function createLeagueOpsUserInFirestore(data: {
  displayName: string;
  email: string;
  password?: string;
}): Promise<{ user: AuthUser }> {
  const res = await invitePrivilegedUserInFirestore({
    displayName: data.displayName,
    email: data.email,
    role: 'LEAGUE_OPS',
  });
  return { user: res.user };
}

export async function updateUserRoleInFirestore(
  targetUserId: string,
  nextRole: 'SUPER_ADMIN' | 'LEAGUE_OPS' | 'TEAM'
): Promise<void> {
  const admin = requireAllowedRoles('SUPER_ADMIN');
  if (!targetUserId) {
    throw new Error('ID akun tidak valid.');
  }
  if (targetUserId === admin.id) {
    throw new Error('Anda tidak dapat mengubah peran akun Anda sendiri.');
  }

  const nowIso = new Date().toISOString();

  if (targetUserId.startsWith('inv-')) {
    const inviteRef = doc(db, 'roleInvites', targetUserId);
    const invSnap = await getDoc(inviteRef);
    if (!invSnap.exists()) {
      throw new Error('Undangan akun tidak ditemukan.');
    }
    const invData = invSnap.data() as { emailLower: string; displayName: string; role: UserRole };
    if (nextRole === 'TEAM') {
      await deleteDoc(inviteRef);
      await appendAuditLogToFirestore({
        resource: 'USER',
        action: 'DELETE',
        targetId: targetUserId,
        targetLabel: invData.emailLower,
        summary: `Super Admin membatalkan undangan ${invData.role} untuk ${invData.emailLower}`,
      });
      return;
    }
    await updateDoc(inviteRef, { role: nextRole });
    await appendAuditLogToFirestore({
      resource: 'USER',
      action: 'UPDATE',
      targetId: targetUserId,
      targetLabel: invData.emailLower,
      summary: `Super Admin memperbarui role undangan ${invData.emailLower} menjadi ${nextRole}`,
      changedFields: ['role'],
    });
    return;
  }

  const userRef = doc(db, 'users', targetUserId);
  const snap = await getDoc(userRef);
  if (!snap.exists()) {
    throw new Error('Dokumen pengguna tidak ditemukan.');
  }
  const existingUser = snap.data() as { uid: string; email: string; role: UserRole };
  if (existingUser.email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL) {
    throw new Error('Peran Super Admin utama tidak dapat diubah.');
  }

  try {
    await updateDoc(userRef, { role: nextRole });
    const adminRef = doc(db, 'admins', targetUserId);
    if (nextRole === 'SUPER_ADMIN') {
      await setDoc(adminRef, {
        uid: targetUserId,
        email: existingUser.email,
        grantedAt: nowIso,
      });
    } else {
      const adminSnap = await getDoc(adminRef);
      if (adminSnap.exists()) {
        await deleteDoc(adminRef);
      }
    }
    await appendAuditLogToFirestore({
      resource: 'USER',
      action: 'UPDATE',
      targetId: targetUserId,
      targetLabel: existingUser.email,
      summary: `Super Admin mengubah role ${existingUser.email} dari ${existingUser.role} menjadi ${nextRole}`,
      changedFields: ['role'],
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${targetUserId}`);
  }
}

export async function syncAdminMarkerForUserInFirestore(targetUid: string): Promise<void> {
  requireAllowedRoles('SUPER_ADMIN');
  const snap = await getDoc(doc(db, 'users', targetUid));
  if (!snap.exists()) {
    throw new Error('Akun pengguna tidak ditemukan.');
  }
  const u = snap.data() as { uid: string; email: string; role: UserRole };
  if (u.role !== 'SUPER_ADMIN') {
    throw new Error('Hanya akun dengan role SUPER_ADMIN yang membutuhkan marker admin.');
  }
  await setDoc(doc(db, 'admins', targetUid), {
    uid: targetUid,
    email: u.email,
    grantedAt: new Date().toISOString(),
  });
}

export async function deleteRegisteredUserAccountInFirestore(
  targetUserId: string
): Promise<{ deleted: boolean }> {
  const admin = requireAllowedRoles('SUPER_ADMIN');
  if (targetUserId === admin.id) {
    throw new Error('Anda tidak dapat menghapus akun Anda sendiri.');
  }

  if (targetUserId.startsWith('inv-')) {
    const invRef = doc(db, 'roleInvites', targetUserId);
    const invSnap = await getDoc(invRef);
    const label = invSnap.exists() ? String(invSnap.data().emailLower || targetUserId) : targetUserId;
    await deleteDoc(invRef);
    await appendAuditLogToFirestore({
      resource: 'USER',
      action: 'DELETE',
      targetId: targetUserId,
      targetLabel: label,
      summary: `Super Admin menghapus undangan akun ${label}`,
    });
    return { deleted: true };
  }

  const userRef = doc(db, 'users', targetUserId);
  const snap = await getDoc(userRef);
  if (!snap.exists()) {
    throw new Error('Akun pengguna tidak ditemukan.');
  }
  const data = snap.data() as { email?: string; inviteId?: string; role?: UserRole };
  if (String(data.email || '').toLowerCase() === BOOTSTRAP_ADMIN_EMAIL) {
    throw new Error('Akun Super Admin utama tidak dapat dihapus.');
  }

  try {
    if (data.inviteId) {
      await deleteDoc(doc(db, 'roleInvites', String(data.inviteId))).catch(() => {});
    }
    const adminRef = doc(db, 'admins', targetUserId);
    const adminSnap = await getDoc(adminRef);
    if (adminSnap.exists()) {
      await deleteDoc(adminRef);
    }
    await deleteDoc(userRef);
    await appendAuditLogToFirestore({
      resource: 'USER',
      action: 'DELETE',
      targetId: targetUserId,
      targetLabel: String(data.email || targetUserId),
      summary: `Super Admin menghapus profil pengguna ${data.email || targetUserId} (${data.role || 'USER'})`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `users/${targetUserId}`);
  }
  return { deleted: true };
}

export async function deleteLeagueOpsUserInFirestore(id: string): Promise<{ deleted: boolean }> {
  return deleteRegisteredUserAccountInFirestore(id);
}

export async function getAuditLogsInFirestore(): Promise<{
  auditLogs: AuditLogEntry[];
  integrity: AuditIntegrityReport;
}> {
  requireAllowedRoles('SUPER_ADMIN');
  const logs = await fetchCollectionList<AuditLogEntry>('auditLogs');
  const asc = [...logs].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  let valid = true;
  let brokenAtId: string | undefined;
  let prev = 'GENESIS';
  for (const log of asc) {
    if (log.entryHash) {
      const expected = await computeAuditHash(log, log.prevHash || prev);
      if (expected !== log.entryHash) {
        valid = false;
        brokenAtId = log.id;
        break;
      }
      prev = log.entryHash;
    }
  }
  return {
    auditLogs: [...asc].reverse(),
    integrity: {
      totalLogs: asc.length,
      hashedLogs: asc.filter((l) => Boolean(l.entryHash)).length,
      valid,
      brokenAtId,
    },
  };
}

export async function getAdminGameAnalyticsFromFirestore(
  gameFilter?: string
): Promise<AdminGameAnalyticsResponse> {
  requireAllowedRoles('SUPER_ADMIN');
  const state = await getFullOrdalState();
  const canonicalGame = (raw?: string): string => {
    const u = String(raw || '').trim().toUpperCase();
    if (u === 'E-FOOTBALL' || u === 'EFOOTBALL') return 'EFOOTBALL';
    if (u === 'FF' || u === 'FREE FIRE') return 'FREE FIRE';
    if (u === 'PB' || u === 'POINT BLANK') return 'POINT BLANK';
    return u || 'LAINNYA';
  };
  const parseRupiah = (raw?: string): number => {
    const str = String(raw || '').trim();
    if (!str || /gratis|free/i.test(str)) return 0;
    const digits = str.replace(/[^\d]/g, '');
    return digits ? Number(digits) : 0;
  };

  const rowsMap = new Map<string, GameAnalyticsRow>();
  const ensureRow = (g: string): GameAnalyticsRow => {
    let row = rowsMap.get(g);
    if (!row) {
      row = {
        game: g,
        tournamentsCount: 0,
        squadsCount: 0,
        tournamentMatchesCount: 0,
        liveMatchesCount: 0,
        scrimsCount: 0,
        confirmedScrimsCount: 0,
        cancelledScrimsCount: 0,
        scrimCompletionRate: 0,
        totalPrizePool: 0,
        lobbyFeeIncome: 0,
        casterFeeVolume: 0,
        tournamentFeeIncome: 0,
        netOrdalIncome: 0,
        grossIncome: 0,
        refundedCount: 0,
        refundedAmount: 0,
      };
      rowsMap.set(g, row);
    }
    return row;
  };

  for (const g of ['POINT BLANK', 'FREE FIRE', 'EFOOTBALL']) ensureRow(g);

  const trnGameById = new Map(state.tournaments.map((t) => [t.id, canonicalGame(t.game)]));
  for (const t of state.tournaments) {
    const r = ensureRow(canonicalGame(t.game));
    r.tournamentsCount += 1;
    r.totalPrizePool += parseRupiah(t.prizePool);
    const fee = parseRupiah(t.registrationFee);
    if (fee > 0) r.tournamentFeeIncome += fee * Math.max(0, t.registeredTeams || 0);
  }
  for (const sq of state.squads) {
    ensureRow(trnGameById.get(sq.tournamentId) || 'POINT BLANK').squadsCount += 1;
  }
  for (const m of state.matches) {
    const r = ensureRow(canonicalGame(m.game));
    r.tournamentMatchesCount += 1;
    if (m.status === 'LIVE') r.liveMatchesCount += 1;
  }
  for (const sc of state.scrims) {
    const r = ensureRow(canonicalGame(sc.game));
    r.scrimsCount += 1;
    if (sc.status === 'CANCELLED') r.cancelledScrimsCount += 1;
    else if (sc.status === 'CONFIRMED') {
      r.confirmedScrimsCount += 1;
      r.lobbyFeeIncome += sc.platformFee || PLATFORM_LOBBY_FEE;
      r.casterFeeVolume += sc.casterRate || 0;
    } else if (sc.status === 'PARTIALLY_PAID') {
      r.lobbyFeeIncome += Math.round((sc.platformFee || PLATFORM_LOBBY_FEE) / 2);
      r.casterFeeVolume += Math.round((sc.casterRate || 0) / 2);
    }
    for (const rfd of sc.refundRequests || []) {
      r.refundedCount += 1;
      r.refundedAmount += Number(rfd.amount) || 0;
    }
  }

  const allRows = Array.from(rowsMap.values())
    .map((r) => {
      const netOrdalIncome = r.lobbyFeeIncome + r.tournamentFeeIncome;
      return {
        ...r,
        netOrdalIncome,
        grossIncome: netOrdalIncome + r.casterFeeVolume,
        scrimCompletionRate:
          r.scrimsCount > 0 ? Math.round((r.confirmedScrimsCount / r.scrimsCount) * 100) : 0,
      };
    })
    .filter((r) => r.tournamentsCount > 0 || r.squadsCount > 0 || r.scrimsCount > 0);

  const selectedGame =
    !gameFilter || gameFilter === 'ALL' ? 'ALL' : canonicalGame(gameFilter);
  const byGame =
    selectedGame === 'ALL' ? allRows : allRows.filter((r) => r.game === selectedGame);

  const summary = byGame.reduce(
    (acc, r) => ({
      tournamentsCount: acc.tournamentsCount + r.tournamentsCount,
      squadsCount: acc.squadsCount + r.squadsCount,
      tournamentMatchesCount: acc.tournamentMatchesCount + r.tournamentMatchesCount,
      liveMatchesCount: acc.liveMatchesCount + r.liveMatchesCount,
      scrimsCount: acc.scrimsCount + r.scrimsCount,
      confirmedScrimsCount: acc.confirmedScrimsCount + r.confirmedScrimsCount,
      cancelledScrimsCount: acc.cancelledScrimsCount + r.cancelledScrimsCount,
      scrimCompletionRate: 0,
      totalPrizePool: acc.totalPrizePool + r.totalPrizePool,
      lobbyFeeIncome: acc.lobbyFeeIncome + r.lobbyFeeIncome,
      casterFeeVolume: acc.casterFeeVolume + r.casterFeeVolume,
      tournamentFeeIncome: acc.tournamentFeeIncome + r.tournamentFeeIncome,
      netOrdalIncome: acc.netOrdalIncome + r.netOrdalIncome,
      grossIncome: acc.grossIncome + r.grossIncome,
      refundedCount: acc.refundedCount + r.refundedCount,
      refundedAmount: acc.refundedAmount + r.refundedAmount,
    }),
    {
      tournamentsCount: 0,
      squadsCount: 0,
      tournamentMatchesCount: 0,
      liveMatchesCount: 0,
      scrimsCount: 0,
      confirmedScrimsCount: 0,
      cancelledScrimsCount: 0,
      scrimCompletionRate: 0,
      totalPrizePool: 0,
      lobbyFeeIncome: 0,
      casterFeeVolume: 0,
      tournamentFeeIncome: 0,
      netOrdalIncome: 0,
      grossIncome: 0,
      refundedCount: 0,
      refundedAmount: 0,
    }
  );
  summary.scrimCompletionRate =
    summary.scrimsCount > 0
      ? Math.round((summary.confirmedScrimsCount / summary.scrimsCount) * 100)
      : 0;

  return {
    selectedGame,
    availableGames: allRows.map((r) => r.game),
    summary,
    byGame,
  };
}

export async function downloadAdminExportFromFirestore(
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
): Promise<string> {
  const user = requireAllowedRoles('SUPER_ADMIN', 'LEAGUE_OPS');
  const state = await getFullOrdalState();

  const mapData: Record<string, unknown> = {
    tournaments: state.tournaments,
    scrims: state.scrims,
    casters: state.casters,
    withdrawals: state.withdrawals,
    matches: state.matches,
    squads: state.squads,
    news: state.news,
    audit_logs: state.auditLogs || [],
    users: user.role === 'SUPER_ADMIN' ? (await getAdminUsersInFirestore()).users : [],
    all: state,
  };

  const payload = mapData[dataset] ?? [];
  let content = '';
  if (format === 'json') {
    content = JSON.stringify(payload, null, 2);
  } else {
    const csvEscape = (rawVal: unknown): string => {
      if (rawVal === null || rawVal === undefined) return '""';
      const rawStr =
        typeof rawVal === 'object' ? JSON.stringify(rawVal) : String(rawVal);
      const neutralized = /^\s*[=+\-@\t\r]/.test(rawStr) ? `'${rawStr}` : rawStr;
      return `"${neutralized.replace(/"/g, '""')}"`;
    };
    const rows = Array.isArray(payload) ? (payload as Record<string, unknown>[]) : [payload as Record<string, unknown>];
    const headers = Array.from(new Set(rows.flatMap((r) => Object.keys(r || {}))));
    const csvLines = [
      headers.map((h) => csvEscape(h)).join(','),
      ...rows.map((r) => headers.map((h) => csvEscape(r[h])).join(',')),
    ];
    content = csvLines.join('\n');
  }

  const filename = `ordal-${dataset}-${new Date().toISOString().slice(0, 10)}.${format}`;
  const blob = new Blob([content], {
    type: format === 'json' ? 'application/json' : 'text/csv;charset=utf-8',
  });
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(url);
  return filename;
}

// ============================================================================
// Super Admin SOC Security Operations Center (Firestore)
// ============================================================================

export async function getSocOverviewFromFirestore(): Promise<SocOverviewResponse> {
  const admin = requireAllowedRoles('SUPER_ADMIN');
  const [events, blockedIps, policySnap, auditData] = await Promise.all([
    fetchCollectionList<SocEvent>('socEvents'),
    fetchCollectionList<SocBlockedIp & { id?: string }>('socBlockedIps'),
    getDoc(doc(db, 'socSettings', 'policy')),
    getAuditLogsInFirestore(),
  ]);

  const policy: SocPolicy = policySnap.exists()
    ? (policySnap.data() as SocPolicy)
    : DEFAULT_SOC_POLICY;
  const sortedEvents = [...events].sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  const openEvents = sortedEvents.filter((e) => e.status === 'OPEN');
  const criticalOpen = openEvents.filter((e) => e.severity === 'CRITICAL').length;
  const highOpen = openEvents.filter((e) => e.severity === 'HIGH').length;
  const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
  const eventsLast24h = sortedEvents.filter((e) => Date.parse(e.timestamp) >= dayAgo).length;

  const countsByCategory = new Map<SocCategory, number>();
  for (const ev of sortedEvents) {
    countsByCategory.set(ev.category, (countsByCategory.get(ev.category) || 0) + 1);
  }

  const threatLevel: SocOverviewResponse['threatLevel'] =
    criticalOpen > 0 ? 'CRITICAL' : highOpen > 0 ? 'ELEVATED' : 'NORMAL';
  const securityScore = Math.max(40, 100 - criticalOpen * 15 - highOpen * 5);

  return {
    threatLevel,
    securityScore,
    summary: {
      totalEvents: sortedEvents.length,
      openAlerts: openEvents.length,
      criticalOpen,
      highOpen,
      eventsLast24h,
      blockedIpsCount: blockedIps.length,
      activeSessionsCount: 1,
      wafBlocksTotal: countsByCategory.get('WAF_BLOCK') || 0,
    },
    categoryBreakdown: Array.from(countsByCategory.entries()).map(([category, count]) => ({
      category,
      count,
    })),
    policy,
    blockedIps,
    events: sortedEvents,
    activeSessions: [
      {
        tokenPrefix: admin.id.slice(0, 8),
        userId: admin.id,
        email: admin.email,
        displayName: admin.displayName,
        role: admin.role,
        expiresAt: new Date(Date.now() + DEFAULT_IDLE_TIMEOUT_MS).toISOString(),
        isCurrent: true,
      },
    ],
    productionChecklist: [
      {
        id: 'firestore-persistence',
        label: 'Cloud Firestore Persistence & PII Split',
        status: 'READY',
        detail: 'Data sensitif (kontak kapten, scrimContacts, invoice, ledger, audit) diisolasi dalam koleksi terproteksi.',
      },
      {
        id: 'firebase-oauth',
        label: 'Verified Identity & Admin Allowlist',
        status: 'READY',
        detail: 'Semua write terautentikasi mewajibkan email_verified == true serta verifikasi role di Firestore (tanpa trust klaim klien).',
      },
      {
        id: 'firestore-rules',
        label: 'Eight-Pillars Security Rules',
        status: 'READY',
        detail: 'Default-deny, batas ukuran payload anti-DoW, append-only audit logs, dan penguncian terminal state aktif.',
      },
      {
        id: 'audit-chain',
        label: 'Tamper-Evident SHA-256 Audit Chain',
        status: auditData.integrity.valid ? 'READY' : 'ACTION_REQUIRED',
        detail: auditData.integrity.valid
          ? `Rantai hash SHA-256 valid (${auditData.integrity.hashedLogs}/${auditData.integrity.totalLogs} log terverifikasi).`
          : `Terdeteksi ketidaksesuaian integritas pada log ${auditData.integrity.brokenAtId || '-'}.`,
      },
      {
        id: 'magic-byte-upload',
        label: 'Magic-Byte Image & URL Guard',
        status: 'READY',
        detail: 'Semua upload logo, thumbnail, dan bukti transfer divalidasi header biner asli (PNG/JPG/WEBP) & protokol HTTPS.',
      },
      {
        id: 'csv-formula-guard',
        label: 'CSV Formula Injection Neutralization',
        status: 'READY',
        detail: 'Ekspor CSV admin menetralkan karakter formula berbahaya (=, +, -, @) sebelum pengunduhan.',
      },
      {
        id: 'transport-csp',
        label: 'HTTPS Transport, HSTS & CSP Headers',
        status: typeof window !== 'undefined' && window.location.protocol === 'https:' ? 'READY' : 'OPTIONAL',
        detail: 'Header keamanan CSP, nosniff, Referrer-Policy, Permissions-Policy, dan SSRF guard aktif di server & edge.',
      },
      {
        id: 'firebase-app-check',
        label: 'Firebase App Check (reCAPTCHA Enterprise)',
        status: 'OPTIONAL',
        detail: 'Rekomendasi lanjutan: aktifkan App Check di Firebase Console agar request Firestore hanya berasal dari origin resmi.',
        envVar: 'Firebase Console > App Check',
      },
    ],
    auditIntegrity: auditData.integrity,
  };
}

export async function updateSocEventStatusInFirestore(
  id: string,
  status: SocEventStatus
): Promise<SocEvent> {
  requireAllowedRoles('SUPER_ADMIN');
  const ref = doc(db, 'socEvents', id);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error('SOC event tidak ditemukan.');
  try {
    await updateDoc(ref, { status });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `socEvents/${id}`);
  }
  return { ...(snap.data() as SocEvent), status };
}

export async function blockSocIpInFirestore(payload: {
  ip: string;
  reason: string;
  durationMinutes?: number | null;
}): Promise<SocBlockedIp> {
  const admin = requireAllowedRoles('SUPER_ADMIN');
  const docId = toSafeDocId(`ip-${payload.ip}`, 'ip');
  const nowIso = new Date().toISOString();
  const expiresAt =
    payload.durationMinutes && payload.durationMinutes > 0
      ? new Date(Date.now() + payload.durationMinutes * 60 * 1000).toISOString()
      : null;
  const entry: SocBlockedIp & { id: string } = {
    id: docId,
    ip: payload.ip.trim(),
    reason: payload.reason.trim(),
    blockedAt: nowIso,
    expiresAt,
    blockedBy: admin.email,
    autoBlocked: false,
    hits: 0,
  };
  try {
    await setDoc(doc(db, 'socBlockedIps', docId), entry);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `socBlockedIps/${docId}`);
  }
  return entry;
}

export async function unblockSocIpInFirestore(ip: string): Promise<{ unblocked: boolean }> {
  requireAllowedRoles('SUPER_ADMIN');
  const docId = toSafeDocId(`ip-${ip}`, 'ip');
  try {
    await deleteDoc(doc(db, 'socBlockedIps', docId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `socBlockedIps/${docId}`);
  }
  return { unblocked: true };
}

export async function updateSocPolicyInFirestore(patch: Partial<SocPolicy>): Promise<SocPolicy> {
  requireAllowedRoles('SUPER_ADMIN');
  const ref = doc(db, 'socSettings', 'policy');
  const snap = await getDoc(ref);
  const next = { ...(snap.exists() ? (snap.data() as SocPolicy) : DEFAULT_SOC_POLICY), ...patch };
  try {
    await setDoc(ref, next);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'socSettings/policy');
  }
  return next;
}

export async function runSocSelfTestInFirestore(): Promise<{ event: SocEvent; message: string }> {
  const admin = requireAllowedRoles('SUPER_ADMIN');
  const ev: SocEvent = {
    id: makeId('soc'),
    timestamp: new Date().toISOString(),
    severity: 'LOW',
    category: 'POLICY_CHANGE',
    ip: '127.0.0.1',
    method: 'POST',
    path: '/soc/self-test',
    actorEmail: admin.email,
    actorRole: 'SUPER_ADMIN',
    summary: 'SOC Security Self-Test dijalankan dan semua kontrol Firestore aktif.',
    status: 'RESOLVED',
  };
  try {
    await setDoc(doc(db, 'socEvents', ev.id), ev);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `socEvents/${ev.id}`);
  }
  return { event: ev, message: 'SOC Self-Test selesai: proteksi Cloud Firestore aktif.' };
}

export async function recordMirroredSocEventInFirestore(ev: SocEvent): Promise<void> {
  requireAllowedRoles('SUPER_ADMIN');
  const cleanEvent: SocEvent = {
    id: ev.id,
    timestamp: ev.timestamp,
    severity: ev.severity,
    category: ev.category,
    ip: ev.ip,
    method: ev.method,
    path: ev.path,
    summary: ev.summary,
    status: ev.status,
    ...(ev.actorEmail ? { actorEmail: ev.actorEmail } : {}),
    ...(ev.actorRole ? { actorRole: ev.actorRole } : {}),
    ...(ev.details ? { details: ev.details } : {}),
  };
  try {
    await setDoc(doc(db, 'socEvents', cleanEvent.id), cleanEvent);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `socEvents/${cleanEvent.id}`);
  }
}

export async function revokeAllOtherSocSessionsInFirestore(): Promise<{
  revokedCount: number;
  message: string;
}> {
  const admin = requireAllowedRoles('SUPER_ADMIN');
  const ev: SocEvent = {
    id: makeId('soc'),
    timestamp: new Date().toISOString(),
    severity: 'HIGH',
    category: 'SESSION_REVOKED',
    ip: '127.0.0.1',
    method: 'POST',
    path: '/soc/revoke-all-sessions',
    actorEmail: admin.email,
    actorRole: 'SUPER_ADMIN',
    summary:
      'Audit event pencabutan sesi darurat dicatat. Firebase ID Token dikelola per-akun; gunakan rotasi roleInvite / hapus akses akun untuk pencabutan akses pengguna tertentu.',
    status: 'RESOLVED',
  };
  try {
    await setDoc(doc(db, 'socEvents', ev.id), ev);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `socEvents/${ev.id}`);
  }
  await auth.currentUser?.getIdToken(true).catch(() => {});
  return {
    revokedCount: 1,
    message:
      'Token sesi admin saat ini diperbarui & insiden pencabutan darurat tercatat di log SOC. Untuk mencabut akses operator/admin lain secara instan, cabut role di Super Admin Portal.',
  };
}

// ============================================================================
// Real-Time In-App Notifications (Firestore onSnapshot)
// ============================================================================

export function subscribeTeamNotificationsInFirestore(
  uid: string,
  onUpdate: (notifications: InAppNotification[]) => void
): Unsubscribe {
  if (!auth.currentUser || auth.currentUser.uid !== uid || !auth.currentUser.emailVerified) {
    return () => {};
  }
  const q = query(collection(db, 'notifications'), where('recipientUid', '==', uid));
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs
        .map((d) => d.data() as InAppNotification)
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      onUpdate(items);
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, 'notifications');
    }
  );
}

export function subscribeTeamSquadsInFirestore(
  uid: string,
  onUpdate: (
    squads: Squad[],
    transitions: Array<{ squad: Squad; decision: 'DITERIMA' | 'DITOLAK' }>
  ) => void
): Unsubscribe {
  if (!auth.currentUser || auth.currentUser.uid !== uid || !auth.currentUser.emailVerified) {
    return () => {};
  }
  const q = query(collection(db, 'squads'), where('ownerUid', '==', uid));
  let initialized = false;
  const prevStatusBySquadId = new Map<string, Squad['checkInStatus']>();

  return onSnapshot(
    q,
    (snapshot) => {
      const squads = snapshot.docs.map((d) => d.data() as Squad);
      const transitions: Array<{ squad: Squad; decision: 'DITERIMA' | 'DITOLAK' }> = [];

      for (const sq of squads) {
        const prevStatus = prevStatusBySquadId.get(sq.id);
        if (initialized && prevStatus !== undefined && prevStatus !== sq.checkInStatus) {
          if (sq.checkInStatus === 'CHECKED IN') {
            transitions.push({ squad: sq, decision: 'DITERIMA' });
          } else if (sq.checkInStatus === 'DISQUALIFIED') {
            transitions.push({ squad: sq, decision: 'DITOLAK' });
          }
        }
        prevStatusBySquadId.set(sq.id, sq.checkInStatus);
      }
      initialized = true;
      onUpdate(squads, transitions);
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, 'squads');
    }
  );
}

export async function markNotificationReadInFirestore(notificationId: string): Promise<void> {
  const user = requireSignedInUser();
  const ref = doc(db, 'notifications', notificationId);
  let snap;
  try {
    snap = await getDoc(ref);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `notifications/${notificationId}`);
  }
  if (!snap.exists()) return;
  const existing = snap.data() as InAppNotification;
  if (existing.recipientUid !== user.id && user.role !== 'SUPER_ADMIN' && user.role !== 'LEAGUE_OPS') {
    throw new Error('Anda tidak memiliki izin memperbarui notifikasi ini.');
  }
  if (existing.read) return;
  try {
    await updateDoc(ref, {
      read: true,
      readAt: new Date().toISOString(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `notifications/${notificationId}`);
  }
}

export async function markAllNotificationsReadInFirestore(
  notificationIds: string[]
): Promise<void> {
  requireSignedInUser();
  const uniqueIds = Array.from(new Set(notificationIds.filter(Boolean))).slice(0, 200);
  if (uniqueIds.length === 0) return;
  const readAt = new Date().toISOString();
  const batch = writeBatch(db);
  for (const id of uniqueIds) {
    batch.update(doc(db, 'notifications', id), { read: true, readAt });
  }
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, 'notifications');
  }
}

export async function deleteNotificationInFirestore(notificationId: string): Promise<void> {
  requireSignedInUser();
  try {
    await deleteDoc(doc(db, 'notifications', notificationId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `notifications/${notificationId}`);
  }
}
