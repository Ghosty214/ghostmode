/**
 * Explicit development-only simulator. It returns summary evidence—not a route
 * or invented live activity—and callers must refuse it in production.
 */
export function createMockTraccarVerification(quest, verifiedAt = new Date().toISOString()) {
  const endedAt = new Date(verifiedAt);
  const startedAt = new Date(endedAt.getTime() - 58 * 60 * 1_000).toISOString();

  return Object.freeze({
    questId: quest.id,
    verificationType: "traccar",
    verificationSource: "traccar",
    verificationStatus: "verified",
    status: "verified",
    activityDetected: true,
    confidence: 97,
    verified: true,
    verifiedAt,
    simulated: true,
    evidence: Object.freeze({
      distanceMiles: 3.42,
      durationMinutes: 58,
      gpsPointCount: 57,
      invalidPointCount: 0,
      acceptedSegmentCount: 56,
      rejectedSegmentCount: 0,
      vehicleSegmentCount: 0,
      teleportJumpCount: 0,
      distanceRequirementMet: true,
      durationRequirementMet: true,
      sampleRequirementMet: true,
      accuracyRequirementMet: true,
      routeValid: true,
      gpsRouteValid: true,
      movementContinuity: "acceptable",
      movementValid: true,
      plausibleSpeed: true,
      accuracyAcceptable: true,
      averageAccuracyMeters: 5,
      teleportJumpDetected: false,
      targetDistanceMiles: quest.targetDistanceMiles,
      minimumDurationMinutes: quest.minimumDurationMinutes,
      minimumSamples: quest.minimumGpsSamples,
      activityDetected: true,
      missingData: Object.freeze([]),
      startedAt,
      endedAt: endedAt.toISOString(),
      simulated: true,
    }),
  });
}
