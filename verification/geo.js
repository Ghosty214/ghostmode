const EARTH_RADIUS_MILES = 3958.7613;
const KNOTS_TO_MPH = 1.150779448;
const METERS_PER_SECOND_TO_MPH = 2.2369362921;

export const DEFAULT_ROUTE_CONFIG = Object.freeze({
  maxAllowedSpeedMph: 8,
  maxJumpSpeedMph: 45,
  maxJumpDistanceMiles: 2,
  maxAccuracyMeters: 100,
  maxGapMinutes: 20,
  maxSessionGapMinutes: 20,
  minimumContinuityRatio: 0.7,
  maxContinuityGapCount: 0,
  allowVehicleSpeeds: false,
  reportedSpeedUnit: 'knots',
});

function finiteNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function firstFinite(...values) {
  for (const value of values) {
    const parsed = finiteNumber(value);
    if (parsed !== null) return parsed;
  }
  return null;
}

function toRadians(degrees) {
  return degrees * (Math.PI / 180);
}

function parseTimestamp(value) {
  if (value === null || value === undefined || value === '') return null;

  if (typeof value === 'number' && Number.isFinite(value)) {
    const milliseconds = value < 100_000_000_000 ? value * 1000 : value;
    return Number.isFinite(milliseconds) ? milliseconds : null;
  }

  const milliseconds = Date.parse(value);
  return Number.isFinite(milliseconds) ? milliseconds : null;
}

function convertSpeedToMph(speed, unit) {
  if (speed === null) return null;
  if (unit === 'mph') return speed;
  if (unit === 'kmh' || unit === 'kph') return speed * 0.6213711922;
  if (unit === 'mps') return speed * METERS_PER_SECOND_TO_MPH;
  return speed * KNOTS_TO_MPH;
}

export function normalizePosition(position = {}, config = {}) {
  const rawPosition = position && typeof position === 'object' ? position : {};
  const latitude = firstFinite(rawPosition.latitude, rawPosition.lat);
  const longitude = firstFinite(rawPosition.longitude, rawPosition.lon, rawPosition.lng);
  const timestamp = parseTimestamp(
    rawPosition.fixTime
      ?? rawPosition.deviceTime
      ?? rawPosition.serverTime
      ?? rawPosition.timestamp
      ?? rawPosition.time,
  );
  const accuracyMeters = firstFinite(rawPosition.accuracy, rawPosition.attributes?.accuracy);
  const explicitSpeedMph = firstFinite(rawPosition.speedMph, rawPosition.attributes?.speedMph);
  const reportedSpeed = firstFinite(rawPosition.speed, rawPosition.attributes?.speed);
  const reportedSpeedMph = explicitSpeedMph ?? convertSpeedToMph(
    reportedSpeed,
    config.reportedSpeedUnit ?? DEFAULT_ROUTE_CONFIG.reportedSpeedUnit,
  );

  const coordinatesValid = latitude !== null
    && longitude !== null
    && latitude >= -90
    && latitude <= 90
    && longitude >= -180
    && longitude <= 180;

  return {
    latitude,
    longitude,
    timestamp,
    accuracyMeters: accuracyMeters !== null && accuracyMeters >= 0 ? accuracyMeters : null,
    reportedSpeedMph: reportedSpeedMph !== null && reportedSpeedMph >= 0
      ? reportedSpeedMph
      : null,
    coordinatesValid,
  };
}

export function haversineDistanceMiles(start, end) {
  const first = normalizePosition(start);
  const second = normalizePosition(end);

  if (!first.coordinatesValid || !second.coordinatesValid) return null;

  const latitudeDelta = toRadians(second.latitude - first.latitude);
  const longitudeDelta = toRadians(second.longitude - first.longitude);
  const firstLatitude = toRadians(first.latitude);
  const secondLatitude = toRadians(second.latitude);
  const haversine = Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(firstLatitude) * Math.cos(secondLatitude)
    * Math.sin(longitudeDelta / 2) ** 2;
  const boundedHaversine = Math.min(1, Math.max(0, haversine));
  const centralAngle = 2 * Math.atan2(
    Math.sqrt(boundedHaversine),
    Math.sqrt(1 - boundedHaversine),
  );

  return EARTH_RADIUS_MILES * centralAngle;
}

export function calculateRouteDistanceMiles(positions, config = {}) {
  return analyzeRoute(positions, config).distanceMiles;
}

/**
 * Split an ordered Traccar history into contiguous, walking-speed candidates.
 * Raw positions are retained only in these temporary in-memory arrays; callers
 * should reduce each candidate to verification evidence before persistence.
 */
export function splitTraccarActivitySessions(positions, config = {}) {
  const settings = { ...DEFAULT_ROUTE_CONFIG, ...config };
  const rawPositions = Array.isArray(positions) ? positions : [];
  const sessions = [];
  let currentSession = [];
  let previous = null;

  const flush = () => {
    if (currentSession.length >= 2) sessions.push(currentSession);
    currentSession = [];
  };

  for (const rawPosition of rawPositions) {
    const current = normalizePosition(rawPosition, settings);

    if (!current.coordinatesValid || current.timestamp === null) {
      flush();
      previous = null;
      continue;
    }

    if (previous === null) {
      currentSession = [rawPosition];
      previous = { normalized: current, raw: rawPosition };
      continue;
    }

    const elapsedMilliseconds = current.timestamp - previous.normalized.timestamp;
    if (elapsedMilliseconds <= 0) {
      flush();
      currentSession = [rawPosition];
      previous = { normalized: current, raw: rawPosition };
      continue;
    }

    if (elapsedMilliseconds > settings.maxSessionGapMinutes * 60_000) {
      flush();
      currentSession = [rawPosition];
      previous = { normalized: current, raw: rawPosition };
      continue;
    }

    const segmentMiles = haversineDistanceMiles(previous.normalized, current) ?? 0;
    const calculatedSpeedMph = segmentMiles / (elapsedMilliseconds / 3_600_000);
    const speedSignals = [
      calculatedSpeedMph,
      previous.normalized.reportedSpeedMph,
      current.reportedSpeedMph,
    ].filter((speed) => speed !== null);
    const observedSpeedMph = speedSignals.length ? Math.max(...speedSignals) : null;
    const impossibleJump = observedSpeedMph !== null
      && observedSpeedMph > settings.maxJumpSpeedMph;
    const vehicleMovement = observedSpeedMph !== null
      && observedSpeedMph > settings.maxAllowedSpeedMph;

    if (impossibleJump || (vehicleMovement && !settings.allowVehicleSpeeds)) {
      flush();
      // Do not seed a candidate with the destination of a high-speed segment.
      // If walking resumes, the next plausible segment will include it.
      currentSession = [];
      previous = { normalized: current, raw: rawPosition };
      continue;
    }

    if (currentSession.length === 0) currentSession.push(previous.raw);
    currentSession.push(rawPosition);
    previous = { normalized: current, raw: rawPosition };
  }

  flush();
  return sessions;
}

export function analyzeRoute(positions, config = {}) {
  const settings = { ...DEFAULT_ROUTE_CONFIG, ...config };
  const rawPositions = Array.isArray(positions) ? positions : [];
  const normalized = rawPositions.map((position) => normalizePosition(position, settings));
  const validPositions = normalized.filter((position) => position.coordinatesValid);
  if (
    validPositions.length > 1
    && validPositions.every((position) => position.timestamp !== null)
  ) {
    validPositions.sort((first, second) => first.timestamp - second.timestamp);
  }
  const timestampedPositions = validPositions.filter((position) => position.timestamp !== null);
  const accuracies = validPositions
    .map((position) => position.accuracyMeters)
    .filter((accuracy) => accuracy !== null);

  let distanceMiles = 0;
  let acceptedSegmentCount = 0;
  let rejectedSegmentCount = 0;
  let vehicleSegmentCount = 0;
  let teleportJumpCount = 0;
  let gapCount = 0;
  let maximumObservedSpeedMph = null;
  let speedEvaluatedSegmentCount = 0;
  let acceptedDurationMilliseconds = 0;
  let acceptedStartedAt = null;
  let acceptedEndedAt = null;

  for (let index = 1; index < validPositions.length; index += 1) {
    const previous = validPositions[index - 1];
    const current = validPositions[index];
    const segmentMiles = haversineDistanceMiles(previous, current) ?? 0;
    const elapsedMilliseconds = previous.timestamp !== null && current.timestamp !== null
      ? current.timestamp - previous.timestamp
      : null;
    const elapsedHours = elapsedMilliseconds !== null && elapsedMilliseconds > 0
      ? elapsedMilliseconds / 3_600_000
      : null;

    if (elapsedMilliseconds !== null && elapsedMilliseconds > settings.maxGapMinutes * 60_000) {
      gapCount += 1;
      rejectedSegmentCount += 1;
      continue;
    }

    const calculatedSpeedMph = elapsedHours === null ? null : segmentMiles / elapsedHours;
    const reportedSpeeds = [previous.reportedSpeedMph, current.reportedSpeedMph]
      .filter((speed) => speed !== null);
    const reportedSpeedMph = reportedSpeeds.length ? Math.max(...reportedSpeeds) : null;
    const speedSignals = [calculatedSpeedMph, reportedSpeedMph]
      .filter((speed) => speed !== null);
    const observedSpeedMph = speedSignals.length ? Math.max(...speedSignals) : null;

    if (observedSpeedMph !== null) {
      speedEvaluatedSegmentCount += 1;
      maximumObservedSpeedMph = maximumObservedSpeedMph === null
        ? observedSpeedMph
        : Math.max(maximumObservedSpeedMph, observedSpeedMph);
    }

    const impossibleSpeed = observedSpeedMph !== null
      && observedSpeedMph > settings.maxJumpSpeedMph;
    const nonPositiveTimeJump = elapsedMilliseconds !== null
      && elapsedMilliseconds <= 0
      && segmentMiles > 0;
    const unclockedLongJump = observedSpeedMph === null
      && segmentMiles > settings.maxJumpDistanceMiles;
    const teleportJump = impossibleSpeed || nonPositiveTimeJump || unclockedLongJump;
    const vehicleSpeed = observedSpeedMph !== null
      && observedSpeedMph > settings.maxAllowedSpeedMph;

    if (vehicleSpeed) vehicleSegmentCount += 1;

    if (teleportJump) {
      teleportJumpCount += 1;
      rejectedSegmentCount += 1;
      continue;
    }

    if (vehicleSpeed && !settings.allowVehicleSpeeds) {
      rejectedSegmentCount += 1;
      continue;
    }

    distanceMiles += segmentMiles;
    acceptedSegmentCount += 1;
    if (elapsedMilliseconds !== null && elapsedMilliseconds > 0) {
      acceptedDurationMilliseconds += elapsedMilliseconds;
      acceptedStartedAt = acceptedStartedAt === null
        ? previous.timestamp
        : Math.min(acceptedStartedAt, previous.timestamp);
      acceptedEndedAt = acceptedEndedAt === null
        ? current.timestamp
        : Math.max(acceptedEndedAt, current.timestamp);
    }
  }

  const durationMinutes = acceptedStartedAt !== null
    ? acceptedDurationMilliseconds / 60_000
    : null;
  const startedAt = acceptedStartedAt !== null
    ? new Date(acceptedStartedAt).toISOString()
    : null;
  const endedAt = acceptedEndedAt !== null
    ? new Date(acceptedEndedAt).toISOString()
    : null;
  const segmentCount = Math.max(0, validPositions.length - 1);
  const continuityRatio = segmentCount > 0 ? acceptedSegmentCount / segmentCount : 0;
  const movementContinuity = validPositions.length < 2
    ? 'insufficient'
    : continuityRatio >= settings.minimumContinuityRatio
      && gapCount <= settings.maxContinuityGapCount
      ? 'acceptable'
      : 'poor';
  const acceptableAccuracyCount = accuracies
    .filter((accuracy) => accuracy <= settings.maxAccuracyMeters).length;
  const averageAccuracyMeters = accuracies.length
    ? accuracies.reduce((sum, accuracy) => sum + accuracy, 0) / accuracies.length
    : null;
  const accuracyAcceptable = accuracies.length
    ? acceptableAccuracyCount / accuracies.length >= 0.8
    : null;
  const plausibleSpeed = speedEvaluatedSegmentCount
    ? (settings.allowVehicleSpeeds || vehicleSegmentCount === 0) && teleportJumpCount === 0
    : null;
  const timestampSampleCount = timestampedPositions.length;
  const timestampCoverage = validPositions.length
    ? timestampSampleCount / validPositions.length
    : 0;
  const timestampsComplete = validPositions.length >= 2
    && timestampSampleCount === validPositions.length;
  const missingData = [];
  if (!timestampsComplete) missingData.push('timestamps');
  if (accuracies.length === 0) missingData.push('accuracy');
  if (speedEvaluatedSegmentCount === 0) missingData.push('speed');

  return {
    rawPointCount: rawPositions.length,
    gpsPointCount: validPositions.length,
    invalidPointCount: rawPositions.length - validPositions.length,
    segmentCount,
    acceptedSegmentCount,
    rejectedSegmentCount,
    vehicleSegmentCount,
    teleportJumpCount,
    teleportJumpDetected: teleportJumpCount > 0,
    gapCount,
    distanceMiles,
    durationMinutes,
    startedAt,
    endedAt,
    continuityRatio,
    movementContinuity,
    plausibleSpeed,
    maximumObservedSpeedMph,
    speedEvaluatedSegmentCount,
    timestampSampleCount,
    timestampCoverage,
    timestampsComplete,
    accuracySampleCount: accuracies.length,
    acceptableAccuracyCount,
    averageAccuracyMeters,
    accuracyAcceptable,
    missingData,
  };
}
