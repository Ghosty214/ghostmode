import assert from 'node:assert/strict';
import test from 'node:test';

import { awardVerifiedQuest, createAwardId } from '../verification/awards.js';
import { WEEKLY_HIKE_QUEST } from '../verification/quests.js';
import { VERIFICATION_STATUS } from '../verification/types.js';

const verificationResult = Object.freeze({
  questId: WEEKLY_HIKE_QUEST.id,
  verificationSource: 'traccar',
  verificationStatus: VERIFICATION_STATUS.VERIFIED,
  verified: true,
  verifiedAt: '2026-01-01T13:00:00.000Z',
});

test('verified reward applies XP and stat gains without mutating prior state', () => {
  const initial = Object.freeze({
    xp: 25,
    stats: Object.freeze({ endurance: 1, vitality: 1 }),
  });
  const result = awardVerifiedQuest(initial, WEEKLY_HIKE_QUEST, verificationResult, {
    periodKey: '2026-W01',
  });

  assert.equal(result.awarded, true);
  assert.equal(result.state.xp, 200);
  assert.deepEqual(result.state.stats, {
    endurance: 3,
    vitality: 1,
    exploration: 1,
  });
  assert.deepEqual(initial, { xp: 25, stats: { endurance: 1, vitality: 1 } });
  assert.equal(result.award.awardId, createAwardId(WEEKLY_HIKE_QUEST.id, '2026-W01'));
  assert.equal(result.state.questCompletions[result.award.awardId].xpAwarded, true);
});

test('rechecking or refreshing cannot award the same quest period twice', () => {
  const first = awardVerifiedQuest(
    { xp: 0, stats: {} },
    WEEKLY_HIKE_QUEST,
    verificationResult,
    { periodKey: '2026-W01' },
  );
  const persistedState = JSON.parse(JSON.stringify(first.state));
  const repeated = awardVerifiedQuest(
    persistedState,
    WEEKLY_HIKE_QUEST,
    verificationResult,
    { periodKey: '2026-W01' },
  );

  assert.equal(repeated.awarded, false);
  assert.equal(repeated.reason, 'already_awarded');
  assert.equal(repeated.state.xp, 175);
  assert.equal(repeated.state.stats.endurance, 2);
  assert.equal(Object.keys(repeated.state.awards).length, 1);
});

test('a new weekly period gets a distinct immutable award ID', () => {
  const first = awardVerifiedQuest(
    { xp: 0, stats: {} },
    WEEKLY_HIKE_QUEST,
    verificationResult,
    { periodKey: '2026-W01' },
  );
  const second = awardVerifiedQuest(
    first.state,
    WEEKLY_HIKE_QUEST,
    verificationResult,
    { periodKey: '2026-W02' },
  );

  assert.equal(second.awarded, true);
  assert.equal(second.state.xp, 350);
  assert.notEqual(first.award.awardId, second.award.awardId);
});

test('likely-verified and manual-review results cannot grant XP', () => {
  for (const status of [
    VERIFICATION_STATUS.LIKELY_VERIFIED,
    VERIFICATION_STATUS.MANUAL_REVIEW,
  ]) {
    const result = awardVerifiedQuest(
      { xp: 0, stats: {} },
      WEEKLY_HIKE_QUEST,
      { ...verificationResult, verificationStatus: status, verified: false },
      { periodKey: '2026-W01' },
    );

    assert.equal(result.awarded, false);
    assert.equal(result.state.xp, 0);
  }
});

test('explicit self-verification can award a manual-only quest once', () => {
  const quest = {
    id: 'manual-only',
    reward: { xp: 20, stats: { focus: 1 } },
  };
  const result = awardVerifiedQuest(
    { xp: 5, stats: { focus: 2 } },
    quest,
    {
      questId: quest.id,
      verificationSource: 'manual',
      verificationStatus: VERIFICATION_STATUS.SELF_VERIFIED,
      verified: true,
    },
    { periodKey: '2026-01-01' },
  );

  assert.equal(result.awarded, true);
  assert.equal(result.state.xp, 25);
  assert.equal(result.state.stats.focus, 3);
});

test('verification for a different quest is rejected', () => {
  const result = awardVerifiedQuest(
    { xp: 0, stats: {} },
    WEEKLY_HIKE_QUEST,
    { ...verificationResult, questId: 'different-quest' },
    { periodKey: '2026-W01' },
  );

  assert.equal(result.awarded, false);
  assert.equal(result.reason, 'quest_mismatch');
});
