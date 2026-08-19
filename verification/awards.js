import { isAwardableVerificationStatus } from './types.js';

function finiteReward(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function existingAwardsAsRecord(awards) {
  if (!awards || typeof awards !== 'object') return {};
  if (!Array.isArray(awards)) return { ...awards };

  return Object.fromEntries(
    awards
      .filter((award) => award && typeof award.awardId === 'string')
      .map((award) => [award.awardId, { ...award }]),
  );
}

export function createAwardId(questId, periodKey = 'once') {
  if (typeof questId !== 'string' || questId.trim() === '') {
    throw new TypeError('A quest ID is required to create an award ID.');
  }

  const normalizedPeriod = String(periodKey || 'once');
  return `quest-award:${encodeURIComponent(questId)}:${encodeURIComponent(normalizedPeriod)}`;
}

export function awardVerifiedQuest(state = {}, quest = {}, verificationResult = {}, options = {}) {
  const safeState = state && typeof state === 'object' ? state : {};
  const safeQuest = quest && typeof quest === 'object' ? quest : {};
  const safeResult = verificationResult && typeof verificationResult === 'object'
    ? verificationResult
    : {};
  const safeOptions = options && typeof options === 'object' ? options : {};
  const verificationStatus = safeResult.verificationStatus ?? safeResult.status;
  const periodKey = safeOptions.periodKey
    ?? safeQuest.periodKey
    ?? safeResult.periodKey
    ?? 'once';
  const questId = safeQuest.id;

  if (typeof questId !== 'string' || questId.trim() === '') {
    return { state: safeState, award: null, awarded: false, reason: 'missing_quest_id' };
  }

  if (safeResult.questId && safeResult.questId !== questId) {
    return { state: safeState, award: null, awarded: false, reason: 'quest_mismatch' };
  }

  if (!isAwardableVerificationStatus(verificationStatus) || safeResult.verified === false) {
    return { state: safeState, award: null, awarded: false, reason: 'not_verified' };
  }

  const awardId = createAwardId(questId, periodKey);
  const awards = existingAwardsAsRecord(safeState.awards);
  const existingCompletions = safeState.questCompletions
    && typeof safeState.questCompletions === 'object'
    && !Array.isArray(safeState.questCompletions)
    ? safeState.questCompletions
    : {};
  if (awards[awardId] || existingCompletions[awardId]?.xpAwarded === true) {
    return {
      state: safeState,
      award: awards[awardId] ?? null,
      awarded: false,
      reason: 'already_awarded',
    };
  }

  const xp = finiteReward(safeQuest.reward?.xp);
  const statRewards = safeQuest.reward?.stats && typeof safeQuest.reward.stats === 'object'
    ? safeQuest.reward.stats
    : {};
  const nextStats = { ...(safeState.stats ?? {}) };
  const appliedStats = {};

  for (const [stat, amountValue] of Object.entries(statRewards)) {
    const amount = finiteReward(amountValue);
    if (!amount) continue;
    const current = Number(nextStats[stat]);
    nextStats[stat] = (Number.isFinite(current) ? current : 0) + amount;
    appliedStats[stat] = amount;
  }

  const award = Object.freeze({
    awardId,
    questId,
    periodKey: String(periodKey),
    xp,
    stats: Object.freeze(appliedStats),
    verificationSource: safeResult.verificationSource
      ?? safeResult.source
      ?? null,
    verificationStatus,
    awardedAt: safeOptions.awardedAt ?? safeResult.verifiedAt ?? null,
  });
  awards[awardId] = award;
  const questCompletions = { ...existingCompletions };
  questCompletions[awardId] = Object.freeze({
    questId,
    periodKey: String(periodKey),
    status: verificationStatus,
    verifiedAt: safeResult.verifiedAt ?? null,
    xpAwarded: true,
    awardId,
  });
  const currentXp = Number(safeState.xp);
  const nextState = {
    ...safeState,
    xp: (Number.isFinite(currentXp) ? currentXp : 0) + xp,
    stats: nextStats,
    awards,
    questCompletions,
  };

  return {
    state: nextState,
    award,
    awarded: true,
    reason: 'awarded',
  };
}
