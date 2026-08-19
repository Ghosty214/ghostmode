import { VERIFICATION_SOURCE } from './types.js';

export const WEEKLY_HIKE_QUEST = Object.freeze({
  id: 'weekly-hike',
  title: 'Weekly Hike',
  category: 'body',
  cadence: 'weekly',
  targetDistanceMiles: 3,
  minimumDurationMinutes: 45,
  minimumGpsSamples: 12,
  verification: Object.freeze({
    type: VERIFICATION_SOURCE.TRACCAR,
    source: VERIFICATION_SOURCE.TRACCAR,
    device: 'mark3',
    route: Object.freeze({
      maxAllowedSpeedMph: 8,
      maxJumpSpeedMph: 45,
      maxAccuracyMeters: 100,
      allowVehicleSpeeds: false,
    }),
  }),
  reward: Object.freeze({
    xp: 175,
    stats: Object.freeze({
      endurance: 2,
      exploration: 1,
    }),
  }),
});
