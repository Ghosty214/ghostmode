import { calculateConfidence, statusFromConfidence } from './confidence.js';
import {
  analyzeRoute,
  DEFAULT_ROUTE_CONFIG,
  splitTraccarActivitySessions,
} from './geo.js';
import { VERIFICATION_SOURCE, VERIFICATION_STATUS } from './types.js';

const ROUTE_CONFIG_KEYS = Object.freeze(Object.keys(DEFAULT_ROUTE_CONFIG));

function finiteOr(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function round(value, decimalPlaces = 3) {
  if (!Number.isFinite(value)) return value;
  const factor = 10 ** decimalPlaces;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function getRouteConfig(quest, options) {
  const verification = quest?.verification ?? {};
  const directOptions = Object.fromEntries(
    ROUTE_CONFIG_KEYS
      .filter((key) => options[key] !== undefined)
      .map((key) => [key, options[key]]),
  );

  return {
    ...(verification.route ?? {}),
    ...(options.routeConfig ?? {}),
    ...directOptions,
  };
}

export function verifyTraccarActivity(quest = {}, positions = [], options = {}) {
  const safeQuest = quest && typeof quest === 'object' ? quest : {};
  const safeOptions = options && typeof options === 'object' ? options : {};
  const targetDistanceMiles = Math.max(0, finiteOr(safeQuest.targetDistanceMiles, 0));
  const minimumDurationMinutes = Math.max(0, finiteOr(safeQuest.minimumDurationMinutes, 0));
  const minimumSamples = Math.max(
    2,
    Math.round(finiteOr(
      safeQuest.minimumGpsSamples ?? safeQuest.verification?.minimumSamples,
      10,
    )),
  );
  const route = analyzeRoute(positions, getRouteConfig(safeQuest, safeOptions));
  const distanceRequirementMet = route.distanceMiles >= targetDistanceMiles;
  const durationRequirementMet = route.durationMinutes !== null
    && route.durationMinutes >= minimumDurationMinutes;
  const sampleRequirementMet = route.gpsPointCount >= minimumSamples;
  const timestampRequirementMet = route.timestampsComplete;
  const accuracyRequirementMet = route.accuracyAcceptable !== false;
  const routeValid = !route.teleportJumpDetected;
  const movementValid = route.movementContinuity === 'acceptable'
    && route.plausibleSpeed !== false;
  const activityDetectionDistanceMiles = Math.max(
    0.05,
    finiteOr(safeOptions.activityDetectionDistanceMiles, 0.1),
  );
  const activityDetected = sampleRequirementMet
    && route.acceptedSegmentCount > 0
    && route.distanceMiles >= activityDetectionDistanceMiles;

  let confidence = calculateConfidence({
    distanceMiles: route.distanceMiles,
    targetDistanceMiles,
    durationMinutes: route.durationMinutes,
    minimumDurationMinutes,
    gpsPointCount: route.gpsPointCount,
    minimumSamples,
    accuracyAcceptable: route.accuracyAcceptable,
    movementContinuity: route.movementContinuity,
    plausibleSpeed: route.plausibleSpeed,
    teleportJumpDetected: route.teleportJumpDetected,
  });

  const requiredChecksPassed = distanceRequirementMet
    && durationRequirementMet
    && sampleRequirementMet
    && timestampRequirementMet
    && accuracyRequirementMet
    && routeValid
    && movementValid;
  if (!requiredChecksPassed) confidence = Math.min(confidence, 89);
  if (route.durationMinutes === null || !timestampRequirementMet) {
    confidence = Math.min(confidence, 69);
  }

  const verificationStatus = statusFromConfidence(confidence);
  const verified = verificationStatus === VERIFICATION_STATUS.VERIFIED;
  const evidence = Object.freeze({
    distanceMiles: round(route.distanceMiles),
    durationMinutes: round(route.durationMinutes, 1),
    startedAt: route.startedAt,
    endedAt: route.endedAt,
    gpsPointCount: route.gpsPointCount,
    invalidPointCount: route.invalidPointCount,
    acceptedSegmentCount: route.acceptedSegmentCount,
    rejectedSegmentCount: route.rejectedSegmentCount,
    vehicleSegmentCount: route.vehicleSegmentCount,
    teleportJumpCount: route.teleportJumpCount,
    teleportJumpDetected: route.teleportJumpDetected,
    routeValid,
    movementContinuity: route.movementContinuity,
    movementValid,
    plausibleSpeed: route.plausibleSpeed,
    maximumObservedSpeedMph: round(route.maximumObservedSpeedMph, 1),
    accuracySampleCount: route.accuracySampleCount,
    averageAccuracyMeters: round(route.averageAccuracyMeters, 1),
    accuracyAcceptable: route.accuracyAcceptable,
    distanceRequirementMet,
    durationRequirementMet,
    sampleRequirementMet,
    timestampRequirementMet,
    timestampSampleCount: route.timestampSampleCount,
    timestampCoverage: round(route.timestampCoverage, 3),
    accuracyRequirementMet,
    targetDistanceMiles,
    minimumDurationMinutes,
    minimumSamples,
    activityDetected,
    missingData: Object.freeze([...route.missingData]),
    simulated: safeOptions.simulated === true,
  });

  return Object.freeze({
    questId: safeQuest.id ?? null,
    verificationType: VERIFICATION_SOURCE.TRACCAR,
    verificationSource: VERIFICATION_SOURCE.TRACCAR,
    source: VERIFICATION_SOURCE.TRACCAR,
    device: safeQuest.verification?.device ?? 'mark3',
    verificationStatus,
    status: verificationStatus,
    confidence,
    verified,
    verifiedAt: verified ? safeOptions.verifiedAt ?? null : null,
    activityDetected,
    verificationEvidence: evidence,
    evidence,
  });
}

function compareCandidates(first, second) {
  if (first.verified !== second.verified) return first.verified ? 1 : -1;
  if (first.confidence !== second.confidence) return first.confidence - second.confidence;

  const firstChecks = [
    first.evidence.distanceRequirementMet,
    first.evidence.durationRequirementMet,
    first.evidence.sampleRequirementMet,
    first.evidence.timestampRequirementMet,
    first.evidence.accuracyRequirementMet,
    first.evidence.routeValid,
    first.evidence.movementValid,
  ].filter(Boolean).length;
  const secondChecks = [
    second.evidence.distanceRequirementMet,
    second.evidence.durationRequirementMet,
    second.evidence.sampleRequirementMet,
    second.evidence.timestampRequirementMet,
    second.evidence.accuracyRequirementMet,
    second.evidence.routeValid,
    second.evidence.movementValid,
  ].filter(Boolean).length;
  if (firstChecks !== secondChecks) return firstChecks - secondChecks;
  if (first.evidence.distanceMiles !== second.evidence.distanceMiles) {
    return first.evidence.distanceMiles - second.evidence.distanceMiles;
  }
  return (first.evidence.durationMinutes ?? 0) - (second.evidence.durationMinutes ?? 0);
}

function withCandidateSessionCount(result, candidateSessionCount) {
  const evidence = Object.freeze({
    ...result.evidence,
    candidateSessionCount,
  });

  return Object.freeze({
    ...result,
    evidence,
    verificationEvidence: evidence,
  });
}

export function verifyBestTraccarActivity(quest = {}, positions = [], options = {}) {
  const safeQuest = quest && typeof quest === 'object' ? quest : {};
  const safeOptions = options && typeof options === 'object' ? options : {};
  const rawPositions = Array.isArray(positions) ? positions : [];
  const sessions = splitTraccarActivitySessions(
    rawPositions,
    getRouteConfig(safeQuest, safeOptions),
  );

  if (sessions.length === 0) {
    return withCandidateSessionCount(
      verifyTraccarActivity(safeQuest, rawPositions, safeOptions),
      0,
    );
  }

  const candidates = sessions.map((session) => (
    verifyTraccarActivity(safeQuest, session, safeOptions)
  ));
  const strongest = candidates.reduce((best, candidate) => (
    compareCandidates(candidate, best) > 0 ? candidate : best
  ));

  return withCandidateSessionCount(strongest, sessions.length);
}
