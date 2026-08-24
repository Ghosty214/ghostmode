import { VERIFICATION_STATUS } from './types.js';

function clamp(value, minimum = 0, maximum = 1) {
  return Math.min(maximum, Math.max(minimum, value));
}

function safeRatio(actual, required) {
  if (!Number.isFinite(actual) || !Number.isFinite(required) || required <= 0) return 0;
  return clamp(actual / required);
}

function ternaryScore(value, knownScore, unknownScore = knownScore / 2) {
  if (value === null || value === undefined) return unknownScore;
  return value ? knownScore : 0;
}

export function statusFromConfidence(confidence) {
  const normalized = clamp(Number.isFinite(confidence) ? confidence : 0, 0, 100);
  if (normalized >= 90) return VERIFICATION_STATUS.VERIFIED;
  if (normalized >= 70) return VERIFICATION_STATUS.LIKELY_VERIFIED;
  return VERIFICATION_STATUS.MANUAL_REVIEW;
}

export function calculateConfidence(input = {}) {
  const distanceScore = safeRatio(input.distanceMiles, input.targetDistanceMiles) * 25;
  const durationScore = safeRatio(input.durationMinutes, input.minimumDurationMinutes) * 20;
  const sampleScore = safeRatio(input.gpsPointCount, input.minimumSamples) * 15;
  const accuracyScore = ternaryScore(input.accuracyAcceptable, 10, 5);
  const continuityScore = input.movementContinuity === 'acceptable'
    ? 15
    : input.movementContinuity === 'insufficient'
      ? 5
      : 0;
  const speedScore = ternaryScore(input.plausibleSpeed, 15, 5);

  let confidence = Math.round(
    distanceScore
      + durationScore
      + sampleScore
      + accuracyScore
      + continuityScore
      + speedScore,
  );

  if (input.teleportJumpDetected) confidence = Math.min(confidence, 49);
  if (input.plausibleSpeed === false) confidence = Math.min(confidence, 69);

  return clamp(confidence, 0, 100);
}
