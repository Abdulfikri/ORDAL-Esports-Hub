import type { AuthUser, PaymentRecord, ScrimSession } from '../types';

type ScrimParticipants = Pick<ScrimSession, 'hostUserId' | 'challengerUserId'>;
type PaymentOwner = Pick<PaymentRecord, 'ownerUid' | 'scrimSide'>;
type TeamActor = Pick<AuthUser, 'id' | 'role'>;

export function isScrimHostUser(
  scrim: ScrimParticipants,
  user: TeamActor | null
): boolean {
  return Boolean(user && user.role === 'TEAM' && scrim.hostUserId === user.id);
}

export function isScrimChallengerUser(
  scrim: ScrimParticipants,
  user: TeamActor | null
): boolean {
  return Boolean(user && user.role === 'TEAM' && scrim.challengerUserId === user.id);
}

export function isPaymentOwnedByTeam(
  payment: PaymentOwner,
  scrim: ScrimParticipants | undefined,
  user: TeamActor
): boolean {
  if (user.role !== 'TEAM' || !scrim) return false;
  const participantUid =
    payment.scrimSide === 'host'
      ? scrim.hostUserId
      : payment.scrimSide === 'challenger'
        ? scrim.challengerUserId
        : undefined;
  return Boolean(
    participantUid &&
      participantUid === user.id &&
      (!payment.ownerUid || payment.ownerUid === participantUid)
  );
}
