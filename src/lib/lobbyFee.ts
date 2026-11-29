import type { LobbyFeeBreakdown, ScrimGame, ScrimSettings } from '../types';

export const DEFAULT_LOBBY_FEE = 50000;

export const DEFAULT_LOBBY_FEE_BREAKDOWN: LobbyFeeBreakdown = {
  platformFee: 20000,
  rewardEvent: 15000,
  rewardTopLeaderboard: 15000,
};

export function getEffectiveLobbyFeeFromSettings(
  scrimSettings: ScrimSettings | undefined,
  game: ScrimGame
): number {
  const byGame = scrimSettings?.lobbyFeeByGame?.[game];
  if (typeof byGame === 'number' && Number.isFinite(byGame) && byGame >= 0) return byGame;
  if (typeof scrimSettings?.defaultLobbyFee === 'number' && Number.isFinite(scrimSettings.defaultLobbyFee)) {
    return scrimSettings.defaultLobbyFee;
  }
  return DEFAULT_LOBBY_FEE;
}

export function computeLobbyFeeBreakdown(
  totalLobbyFee: number,
  scrimSettings?: ScrimSettings
): LobbyFeeBreakdown {
  const safeTotal = Math.max(0, Math.round(totalLobbyFee));
  if (safeTotal === 0) {
    return { platformFee: 0, rewardEvent: 0, rewardTopLeaderboard: 0 };
  }

  const base = scrimSettings?.lobbyFeeBreakdown || DEFAULT_LOBBY_FEE_BREAKDOWN;
  const basePlatform = Math.max(0, Math.round(base.platformFee || 0));
  const baseEvent = Math.max(0, Math.round(base.rewardEvent || 0));
  const baseLeaderboard = Math.max(0, Math.round(base.rewardTopLeaderboard || 0));
  const baseSum = basePlatform + baseEvent + baseLeaderboard;

  if (baseSum === safeTotal) {
    return {
      platformFee: basePlatform,
      rewardEvent: baseEvent,
      rewardTopLeaderboard: baseLeaderboard,
    };
  }

  const ratioSource =
    baseSum > 0
      ? {
          platformFee: basePlatform,
          rewardEvent: baseEvent,
          rewardTopLeaderboard: baseLeaderboard,
        }
      : DEFAULT_LOBBY_FEE_BREAKDOWN;
  const ratioSum =
    ratioSource.platformFee + ratioSource.rewardEvent + ratioSource.rewardTopLeaderboard;

  const rewardEvent = Math.round((safeTotal * ratioSource.rewardEvent) / ratioSum);
  const rewardTopLeaderboard = Math.round(
    (safeTotal * ratioSource.rewardTopLeaderboard) / ratioSum
  );
  const platformFee = Math.max(0, safeTotal - rewardEvent - rewardTopLeaderboard);

  return {
    platformFee,
    rewardEvent,
    rewardTopLeaderboard,
  };
}
