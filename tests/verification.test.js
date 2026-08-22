import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';

import { calculateConfidence, statusFromConfidence } from '../verification/confidence.js';
import { getActivityVerification, GhostModeApiError } from '../assets/api.js';
import { normalizeState, saveState } from '../assets/storage.js';
import { loadConfig } from '../server/config.js';
import { createGhostModeServer } from '../server/index.js';
import {
  createTraccarClient,
  TraccarConfigurationError,
} from '../server/traccarClient.js';
import { verifyInstagram } from '../verification/instagramVerifier.js';
import { verifyManual } from '../verification/manualVerifier.js';
import { WEEKLY_HIKE_QUEST } from '../verification/quests.js';
import {
  verifyBestTraccarActivity,
  verifyTraccarActivity,
} from '../verification/traccarVerifier.js';
import { VERIFICATION_SOURCE, VERIFICATION_STATUS } from '../verification/types.js';
import { verifyQuest } from '../verification/verifier.js';

function syntheticRoute({
  miles = 3.42,
  minutes = 58,
  samples = 57,
  accuracy = 8,
  start = Date.UTC(2026, 0, 1, 12, 0, 0),
  startLongitude = 0,
} = {}) {
  const longitudeDelta = miles / 69.093;

  return Array.from({ length: samples }, (_, index) => ({
    latitude: 0,
    longitude: startLongitude + longitudeDelta * (index / (samples - 1)),
    fixTime: new Date(start + minutes * 60_000 * (index / (samples - 1))).toISOString(),
    ...(accuracy === null ? {} : { accuracy }),
  }));
}

test('confidence is bounded and maps to the documented thresholds', () => {
  assert.equal(statusFromConfidence(100), VERIFICATION_STATUS.VERIFIED);
  assert.equal(statusFromConfidence(90), VERIFICATION_STATUS.VERIFIED);
  assert.equal(statusFromConfidence(89), VERIFICATION_STATUS.LIKELY_VERIFIED);
  assert.equal(statusFromConfidence(70), VERIFICATION_STATUS.LIKELY_VERIFIED);
  assert.equal(statusFromConfidence(69), VERIFICATION_STATUS.MANUAL_REVIEW);

  const confidence = calculateConfidence({
    distanceMiles: 100,
    targetDistanceMiles: 3,
    durationMinutes: 100,
    minimumDurationMinutes: 45,
    gpsPointCount: 1000,
    minimumSamples: 12,
    accuracyAcceptable: true,
    movementContinuity: 'acceptable',
    plausibleSpeed: true,
    teleportJumpDetected: false,
  });
  assert.equal(confidence, 100);
});

test('a qualifying hike is verified from summary evidence without returning its route', () => {
  const result = verifyTraccarActivity(
    WEEKLY_HIKE_QUEST,
    syntheticRoute(),
    { verifiedAt: '2026-01-01T13:00:00.000Z' },
  );

  assert.equal(result.verificationStatus, VERIFICATION_STATUS.VERIFIED);
  assert.equal(result.verificationSource, VERIFICATION_SOURCE.TRACCAR);
  assert.equal(result.verified, true);
  assert.equal(result.activityDetected, true);
  assert.ok(result.confidence >= 90 && result.confidence <= 100);
  assert.ok(result.evidence.distanceMiles > 3.4);
  assert.equal(result.evidence.durationMinutes, 58);
  assert.equal(result.evidence.gpsPointCount, 57);
  assert.equal(result.evidence.routeValid, true);
  assert.equal('positions' in result.evidence, false);
});

test('activity can be detected before a quest is eligible for verification', () => {
  const result = verifyTraccarActivity(WEEKLY_HIKE_QUEST, syntheticRoute({
    miles: 0.5,
    minutes: 15,
    samples: 12,
  }));

  assert.equal(result.activityDetected, true);
  assert.equal(result.verified, false);
  assert.equal(result.verificationStatus, VERIFICATION_STATUS.MANUAL_REVIEW);
});

test('missing accuracy does not fail an otherwise valid Traccar route', () => {
  const result = verifyTraccarActivity(
    WEEKLY_HIKE_QUEST,
    syntheticRoute({ accuracy: null }),
  );

  assert.equal(result.evidence.accuracyAcceptable, null);
  assert.ok(result.evidence.missingData.includes('accuracy'));
  assert.equal(result.verificationStatus, VERIFICATION_STATUS.VERIFIED);
});

test('missing timestamps falls back to manual review without throwing', () => {
  const positions = syntheticRoute().map(({ latitude, longitude, accuracy }) => ({
    latitude,
    longitude,
    accuracy,
  }));
  const result = verifyTraccarActivity(WEEKLY_HIKE_QUEST, positions);

  assert.equal(result.verified, false);
  assert.equal(result.verificationStatus, VERIFICATION_STATUS.MANUAL_REVIEW);
  assert.equal(result.evidence.durationMinutes, null);
  assert.ok(result.evidence.missingData.includes('timestamps'));
});

test('partial timestamp coverage cannot verify distance from untimed samples', () => {
  const positions = syntheticRoute().map((position, index, list) => (
    index === 0 || index === list.length - 1
      ? position
      : { latitude: position.latitude, longitude: position.longitude, accuracy: position.accuracy }
  ));
  const result = verifyTraccarActivity(WEEKLY_HIKE_QUEST, positions);

  assert.equal(result.verified, false);
  assert.equal(result.verificationStatus, VERIFICATION_STATUS.MANUAL_REVIEW);
  assert.equal(result.evidence.timestampRequirementMet, false);
  assert.ok(result.evidence.missingData.includes('timestamps'));
});

test('reported vehicle speed overrides a plausible calculated hiking speed', () => {
  const positions = syntheticRoute().map((position) => ({
    ...position,
    speed: 30,
  }));
  const result = verifyTraccarActivity(WEEKLY_HIKE_QUEST, positions);

  assert.equal(result.verified, false);
  assert.equal(result.verificationStatus, VERIFICATION_STATUS.MANUAL_REVIEW);
  assert.ok(result.evidence.vehicleSegmentCount > 0);
  assert.equal(result.evidence.movementValid, false);
});

test('teleport jumps force manual review and do not inflate hiking distance', () => {
  const positions = syntheticRoute({ miles: 0.5, minutes: 58, samples: 20 });
  positions.splice(10, 0, {
    latitude: 0,
    longitude: 20,
    fixTime: '2026-01-01T12:29:00.000Z',
    accuracy: 5,
  });
  const result = verifyTraccarActivity(WEEKLY_HIKE_QUEST, positions);

  assert.equal(result.evidence.teleportJumpDetected, true);
  assert.equal(result.verificationStatus, VERIFICATION_STATUS.MANUAL_REVIEW);
  assert.ok(result.confidence < 70);
  assert.ok(result.evidence.distanceMiles < 1);
});

test('long gaps cannot combine separate GPS clusters into a verified hike', () => {
  const firstStart = Date.UTC(2026, 0, 1, 8, 0, 0);
  const secondStart = firstStart + 24 * 60 * 60_000;
  const positions = [
    ...Array.from({ length: 6 }, (_, index) => ({
      latitude: 0,
      longitude: index * 0.0001,
      fixTime: new Date(firstStart + index * 60_000).toISOString(),
      accuracy: 5,
    })),
    ...Array.from({ length: 6 }, (_, index) => ({
      latitude: 0,
      longitude: 0.044 + index * 0.0001,
      fixTime: new Date(secondStart + index * 60_000).toISOString(),
      accuracy: 5,
    })),
  ];

  const result = verifyTraccarActivity(WEEKLY_HIKE_QUEST, positions);

  assert.equal(result.verified, false);
  assert.equal(result.verificationStatus, VERIFICATION_STATUS.MANUAL_REVIEW);
  assert.equal(result.evidence.movementContinuity, 'poor');
  assert.ok(result.evidence.distanceMiles < 0.1);
  assert.equal(result.evidence.durationMinutes, 10);
});

test('best-session verification selects a real hike from weekly vehicle history', () => {
  const vehicleStart = Date.UTC(2026, 0, 1, 8, 0, 0);
  const vehiclePositions = Array.from({ length: 10 }, (_, index) => ({
    latitude: 0,
    longitude: index * 0.02,
    fixTime: new Date(vehicleStart + index * 2 * 60_000).toISOString(),
    speedMph: 35,
    accuracy: 5,
  }));
  const hike = syntheticRoute({
    start: Date.UTC(2026, 0, 1, 12, 0, 0),
    startLongitude: 0.25,
  });
  const result = verifyBestTraccarActivity(
    WEEKLY_HIKE_QUEST,
    [...vehiclePositions, ...hike],
    { verifiedAt: '2026-01-01T13:00:00.000Z' },
  );

  assert.equal(result.verified, true);
  assert.equal(result.verificationStatus, VERIFICATION_STATUS.VERIFIED);
  assert.equal(result.evidence.distanceMiles, 3.42);
  assert.equal(result.evidence.durationMinutes, 58);
  assert.equal(result.evidence.gpsPointCount, 57);
  assert.equal(result.evidence.candidateSessionCount, 1);
  assert.equal('positions' in result.evidence, false);
  assert.equal(JSON.stringify(result).includes('latitude'), false);
  assert.equal(JSON.stringify(result).includes('longitude'), false);
});

test('best-session verification does not combine separated short clusters', () => {
  const first = syntheticRoute({
    miles: 1.75,
    minutes: 30,
    samples: 25,
    start: Date.UTC(2026, 0, 1, 8, 0, 0),
  });
  const second = syntheticRoute({
    miles: 1.75,
    minutes: 30,
    samples: 25,
    start: Date.UTC(2026, 0, 2, 8, 0, 0),
    startLongitude: 0.1,
  });
  const result = verifyBestTraccarActivity(
    WEEKLY_HIKE_QUEST,
    [...first, ...second],
  );

  assert.equal(result.verified, false);
  assert.notEqual(result.verificationStatus, VERIFICATION_STATUS.VERIFIED);
  assert.equal(result.evidence.candidateSessionCount, 2);
  assert.ok(result.evidence.distanceMiles < 2);
  assert.equal(result.evidence.durationMinutes, 30);
});

test('manual confirmation uses the explicit self-verified fallback status', () => {
  const pending = verifyManual(WEEKLY_HIKE_QUEST, { confirmed: false });
  const complete = verifyManual(
    WEEKLY_HIKE_QUEST,
    { confirmed: true, evidenceProvided: true },
    { verifiedAt: '2026-01-01T13:00:00.000Z' },
  );

  assert.equal(pending.verificationStatus, VERIFICATION_STATUS.MANUAL_REVIEW);
  assert.equal(complete.verificationStatus, VERIFICATION_STATUS.SELF_VERIFIED);
  assert.equal(complete.verified, true);
});

test('Instagram verifier requires provider confirmation and retains only verification metadata', () => {
  const publication = {
    mediaId: 'synthetic-media-id',
    publishedAt: '2026-01-01T13:00:00.000Z',
    confirmed: true,
    accessToken: 'must-not-be-copied',
    caption: 'not required as verification evidence',
  };
  const result = verifyInstagram({ id: 'field-notes' }, publication);

  assert.equal(result.verificationStatus, VERIFICATION_STATUS.VERIFIED);
  assert.deepEqual(Object.keys(result.evidence).sort(), [
    'developmentMode',
    'mediaId',
    'provider',
    'providerConfirmed',
    'publishedAt',
  ]);
  assert.equal(JSON.stringify(result).includes(publication.accessToken), false);

  const pending = verifyInstagram({ id: 'field-notes' }, {
    mediaId: publication.mediaId,
    publishedAt: publication.publishedAt,
  });
  assert.equal(pending.verificationStatus, VERIFICATION_STATUS.PENDING);
});

test('generic verifier leaves future sources pending instead of pretending to verify them', () => {
  const result = verifyQuest({
    id: 'future-health',
    verification: { type: VERIFICATION_SOURCE.HEALTHKIT },
  });

  assert.equal(result.verificationStatus, VERIFICATION_STATUS.PENDING);
  assert.equal(result.verified, false);
});

test('weekly hike quest carries the intended verification and reward model', () => {
  assert.equal(WEEKLY_HIKE_QUEST.targetDistanceMiles, 3);
  assert.equal(WEEKLY_HIKE_QUEST.minimumDurationMinutes, 45);
  assert.equal(WEEKLY_HIKE_QUEST.verification.device, 'mark3');
  assert.equal(WEEKLY_HIKE_QUEST.reward.xp, 175);
  assert.deepEqual(WEEKLY_HIKE_QUEST.reward.stats, { endurance: 2, exploration: 1 });
});

test('browser state allowlist drops unexpected sensitive and route-shaped fields', () => {
  const normalized = normalizeState({
    xp: 10,
    traccarApiToken: 'should-be-dropped',
    positions: [{ latitude: 0, longitude: 0 }],
    homeCoordinates: { latitude: 0, longitude: 0 },
    awards: {
      safe: {
        questId: 'weekly-hike',
        periodKey: '2026-W01',
        xp: 175,
        positions: [{ latitude: 0, longitude: 0 }],
      },
    },
  });

  assert.equal('traccarApiToken' in normalized, false);
  assert.equal('positions' in normalized, false);
  assert.equal('homeCoordinates' in normalized, false);
  assert.equal('positions' in normalized.awards.safe, false);

  let persisted = null;
  saveState(normalized, { setItem: (_key, value) => { persisted = JSON.parse(value); } });
  assert.equal('traccarApiToken' in persisted, false);
  assert.equal('positions' in persisted, false);
  assert.equal('homeCoordinates' in persisted, false);
});

test('verification API errors never become a client-side verified simulator result', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: false,
    status: 503,
    async json() {
      return { error: { message: 'Mark3 verification is unavailable' } };
    },
  });

  try {
    await assert.rejects(
      getActivityVerification({ questId: 'weekly-hike' }),
      (error) => error instanceof GhostModeApiError && error.status === 503,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('production configuration fails closed around simulators, public binds, and plaintext Traccar', () => {
  assert.throws(
    () => loadConfig({ NODE_ENV: 'Production', VERIFICATION_ADAPTER: 'mock' }),
    /mock verification adapter is disabled/i,
  );
  assert.throws(
    () => loadConfig({ HOST: '0.0.0.0' }),
    /authenticated private gateway/i,
  );
  assert.throws(
    () => loadConfig({
      TRACCAR_BASE_URL: 'http://tracking.invalid',
    }),
    /require https/i,
  );

  const protectedConfig = loadConfig({
    NODE_ENV: 'production',
    HOST: '0.0.0.0',
    GHOSTMODE_PRIVATE_GATEWAY_CONFIRMED: 'true',
    TRACCAR_BASE_URL: 'https://tracking.invalid',
  });
  assert.equal(protectedConfig.host, '0.0.0.0');
  assert.equal(protectedConfig.privateGatewayConfirmed, true);
});

test('pending Mark14 device ID keeps partial live Traccar configuration fail-closed', async () => {
  const config = loadConfig({
    TRACCAR_BASE_URL: 'https://tracking.invalid',
  });

  assert.equal(config.verificationAdapter, 'traccar');
  assert.equal(config.traccar.deviceId, null);
  assert.equal(config.traccar.configured, false);

  let requestCount = 0;
  const client = createTraccarClient(config.traccar, {
    fetchImpl: async () => {
      requestCount += 1;
      throw new Error('fetch must not run without a numeric device ID');
    },
  });

  await assert.rejects(
    client.fetchPositions({
      from: '2026-01-01T00:00:00.000Z',
      to: '2026-01-01T01:00:00.000Z',
    }),
    (error) => error instanceof TraccarConfigurationError,
  );
  assert.equal(requestCount, 0);
});

test('pending Mark14 device ID returns 503 without making an upstream request', async (context) => {
  let requestCount = 0;
  const server = createGhostModeServer({
    environment: {
      VERIFICATION_ADAPTER: 'traccar',
      TRACCAR_BASE_URL: 'https://tracking.invalid',
    },
    fetchImpl: async () => {
      requestCount += 1;
      throw new Error('fetch must not run without a numeric device ID');
    },
  });

  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  }));

  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const response = await fetch(
    `http://127.0.0.1:${address.port}/api/verification/activity?questId=weekly-hike`,
  );
  const body = await response.json();

  assert.equal(response.status, 503);
  assert.equal(body.error.code, 'TRACCAR_NOT_CONFIGURED');
  assert.equal(requestCount, 0);
});

test('Traccar device ID accepts only the numeric server ID', () => {
  for (const invalidDeviceId of [
    'Mark3',
    'device-name',
    'MARK14_TRACCAR_DEVICE_ID_PENDING',
    '0',
    '-1',
    '1.5',
  ]) {
    assert.throws(
      () => loadConfig({ TRACCAR_DEVICE_ID: invalidDeviceId }),
      /positive numeric Traccar server device ID/i,
    );
  }

  const config = loadConfig({ TRACCAR_DEVICE_ID: '12345' });
  assert.equal(config.traccar.deviceId, '12345');
  assert.equal(config.traccar.configured, false);
  assert.equal(config.verificationAdapter, 'traccar');
});
