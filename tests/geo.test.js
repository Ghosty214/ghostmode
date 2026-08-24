import assert from 'node:assert/strict';
import test from 'node:test';

import {
  analyzeRoute,
  calculateRouteDistanceMiles,
  haversineDistanceMiles,
  splitTraccarActivitySessions,
} from '../verification/geo.js';

const atMinute = (minute) => new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();

test('Haversine distance calculates a known synthetic equatorial distance', () => {
  const miles = haversineDistanceMiles(
    { latitude: 0, longitude: 0 },
    { latitude: 0, longitude: 1 },
  );

  assert.ok(Math.abs(miles - 69.093) < 0.01);
});

test('route distance sums sequential segments instead of start-to-end displacement', () => {
  const positions = [
    { latitude: 0, longitude: 0 },
    { latitude: 0, longitude: 0.01 },
    { latitude: 0, longitude: 0 },
  ];

  const routeMiles = calculateRouteDistanceMiles(positions);
  const displacementMiles = haversineDistanceMiles(positions[0], positions.at(-1));

  assert.ok(routeMiles > 1.3 && routeMiles < 1.5);
  assert.equal(displacementMiles, 0);
});

test('impossible GPS jumps are flagged and excluded from route distance', () => {
  const route = analyzeRoute([
    { latitude: 0, longitude: 0, fixTime: atMinute(0), accuracy: 5 },
    { latitude: 0, longitude: 0.01, fixTime: atMinute(15), accuracy: 5 },
    { latitude: 0, longitude: 20, fixTime: atMinute(16), accuracy: 5 },
    { latitude: 0, longitude: 0.02, fixTime: atMinute(17), accuracy: 5 },
  ]);

  assert.equal(route.teleportJumpDetected, true);
  assert.equal(route.teleportJumpCount, 2);
  assert.equal(route.rejectedSegmentCount, 2);
  assert.ok(route.distanceMiles > 0.6 && route.distanceMiles < 0.8);
});

test('vehicle-speed movement is excluded unless explicitly allowed', () => {
  const positions = [
    { latitude: 0, longitude: 0, fixTime: atMinute(0), accuracy: 5 },
    { latitude: 0, longitude: 0.1, fixTime: atMinute(10), accuracy: 5 },
  ];
  const hikingRoute = analyzeRoute(positions, { maxJumpSpeedMph: 60 });
  const vehicleAllowedRoute = analyzeRoute(positions, {
    maxJumpSpeedMph: 60,
    allowVehicleSpeeds: true,
  });

  assert.equal(hikingRoute.vehicleSegmentCount, 1);
  assert.equal(hikingRoute.distanceMiles, 0);
  assert.equal(vehicleAllowedRoute.vehicleSegmentCount, 1);
  assert.equal(vehicleAllowedRoute.plausibleSpeed, true);
  assert.ok(vehicleAllowedRoute.distanceMiles > 6.8);
});

test('missing optional Traccar fields and invalid points are handled gracefully', () => {
  const route = analyzeRoute([
    { latitude: 0, longitude: 0 },
    { latitude: 0, longitude: 0.01 },
    { latitude: null, longitude: null },
    null,
    {},
  ]);

  assert.equal(route.rawPointCount, 5);
  assert.equal(route.gpsPointCount, 2);
  assert.equal(route.invalidPointCount, 3);
  assert.equal(route.durationMinutes, null);
  assert.equal(route.accuracyAcceptable, null);
  assert.deepEqual(route.missingData, ['timestamps', 'accuracy', 'speed']);
  assert.ok(route.distanceMiles > 0.6);
});

test('timestamped Traccar positions are evaluated in chronological order', () => {
  const route = analyzeRoute([
    { latitude: 0, longitude: 0.02, fixTime: atMinute(20), accuracy: 5 },
    { latitude: 0, longitude: 0, fixTime: atMinute(0), accuracy: 5 },
    { latitude: 0, longitude: 0.01, fixTime: atMinute(10), accuracy: 5 },
  ]);

  assert.ok(route.distanceMiles > 1.3 && route.distanceMiles < 1.5);
  assert.equal(route.durationMinutes, 20);
  assert.equal(route.startedAt, atMinute(0));
  assert.equal(route.endedAt, atMinute(20));
});

test('activity sessions split on gaps, invalid time, jumps, and conservative speed signals', () => {
  const sessions = splitTraccarActivitySessions([
    { latitude: 0, longitude: 0, fixTime: atMinute(0), accuracy: 5 },
    { latitude: 0, longitude: 0.001, fixTime: atMinute(2), accuracy: 5 },
    { latitude: 0, longitude: 0.002, fixTime: atMinute(40), accuracy: 5 },
    { latitude: 0, longitude: 0.003, fixTime: atMinute(42), accuracy: 5 },
    { latitude: 0, longitude: 0.004, fixTime: atMinute(41), accuracy: 5 },
    { latitude: 0, longitude: 20, fixTime: atMinute(43), accuracy: 5 },
    { latitude: 0, longitude: 0.005, fixTime: atMinute(44), accuracy: 5 },
    { latitude: 0, longitude: 0.006, fixTime: atMinute(46), accuracy: 5 },
    // Calculated speed is walking pace, but reported Traccar speed is not.
    { latitude: 0, longitude: 0.007, fixTime: atMinute(48), speedMph: 30, accuracy: 5 },
    { latitude: 0, longitude: 0.008, fixTime: atMinute(50), accuracy: 5 },
    { latitude: 0, longitude: 0.009, fixTime: atMinute(52), accuracy: 5 },
  ]);

  assert.deepEqual(sessions.map((session) => session.length), [2, 2, 2, 2]);
});
