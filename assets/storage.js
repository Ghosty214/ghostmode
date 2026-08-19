export const STORAGE_KEY = 'ghostmode-v1';

const DEFAULT_STATS = Object.freeze({
  body: 1,
  mind: 1,
  creative: 1,
  technical: 1,
  vitality: 1,
  endurance: 1,
  focus: 1,
  discipline: 1,
  exploration: 1,
});

const DEFAULT_STATE = Object.freeze({
  xp: 0,
  streak: 0,
  lastClear: null,
  stats: DEFAULT_STATS,
  days: {},
  hikes: 0,
  runs: 0,
  rests: 0,
  clears: 0,
  schedule: {},
  posts: [],
  awards: {},
  questCompletions: {},
  verifications: {},
  activityHistory: {
    runDates: [],
    hikeDates: [],
  },
});

const SUMMARY_EVIDENCE_KEYS = Object.freeze([
  'distanceMiles',
  'durationMinutes',
  'gpsPointCount',
  'distanceRequirementMet',
  'durationRequirementMet',
  'sampleRequirementMet',
  'routeValid',
  'gpsRouteValid',
  'movementValid',
  'movementContinuity',
  'plausibleSpeed',
  'teleportJumpDetected',
  'accuracyAcceptable',
  'withinExpectedRegion',
]);

function clone(value) {
  if (typeof structuredClone === 'function') return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
}

function finiteNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function positiveStat(value) {
  return Math.max(1, Math.round(finiteNumber(value, 1)));
}

function stringRecord(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function optionalString(value) {
  return typeof value === 'string' ? value : null;
}

function normalizeDays(rawDays = {}) {
  return Object.fromEntries(
    Object.entries(stringRecord(rawDays)).map(([day, completions]) => [
      day,
      Object.fromEntries(
        Object.entries(stringRecord(completions))
          .filter(([, completed]) => typeof completed === 'boolean'),
      ),
    ]),
  );
}

function normalizeSchedule(rawSchedule = {}) {
  const schedule = stringRecord(rawSchedule);
  return Object.fromEntries(
    ['live', 'youtube', 'clips', 'fieldnotes']
      .filter((key) => typeof schedule[key] === 'string')
      .map((key) => [key, schedule[key]]),
  );
}

function normalizePosts(rawPosts = []) {
  if (!Array.isArray(rawPosts)) return [];
  return rawPosts
    .filter((post) => post && typeof post === 'object' && typeof post.title === 'string')
    .map((post) => ({
      title: post.title,
      when: typeof post.when === 'string' ? post.when : '',
    }));
}

function normalizeAwards(rawAwards = {}) {
  return Object.fromEntries(
    Object.entries(stringRecord(rawAwards))
      .filter(([awardId, award]) => awardId && award && typeof award === 'object')
      .map(([awardId, award]) => [awardId, {
        awardId,
        questId: optionalString(award.questId) ?? '',
        periodKey: optionalString(award.periodKey) ?? '',
        xp: Math.max(0, Math.round(finiteNumber(award.xp, 0))),
        stats: Object.fromEntries(
          Object.entries(stringRecord(award.stats))
            .filter(([stat, amount]) => (
              Object.hasOwn(DEFAULT_STATS, stat)
              && Number.isFinite(Number(amount))
              && Number(amount) > 0
            ))
            .map(([stat, amount]) => [stat, Number(amount)]),
        ),
        verificationSource: optionalString(award.verificationSource),
        verificationStatus: optionalString(award.verificationStatus),
        awardedAt: optionalString(award.awardedAt),
      }]),
  );
}

function normalizeQuestCompletions(rawCompletions = {}) {
  return Object.fromEntries(
    Object.entries(stringRecord(rawCompletions))
      .filter(([awardId, completion]) => awardId && completion && typeof completion === 'object')
      .map(([awardId, completion]) => [awardId, {
        awardId,
        questId: optionalString(completion.questId) ?? '',
        periodKey: optionalString(completion.periodKey) ?? '',
        status: optionalString(completion.status) ?? 'pending',
        verifiedAt: optionalString(completion.verifiedAt),
        xpAwarded: completion.xpAwarded === true,
      }]),
  );
}

function normalizeStats(rawStats = {}) {
  const old = stringRecord(rawStats);
  const vitality = positiveStat(old.vitality);
  const endurance = positiveStat(old.endurance);
  const focus = positiveStat(old.focus);
  const discipline = positiveStat(old.discipline);

  return {
    body: positiveStat(old.body ?? Math.max(vitality, endurance)),
    mind: positiveStat(old.mind ?? focus),
    creative: positiveStat(old.creative),
    technical: positiveStat(old.technical ?? discipline),
    vitality,
    endurance,
    focus,
    discipline,
    exploration: positiveStat(old.exploration),
  };
}

function normalizeHistory(rawHistory = {}) {
  const history = stringRecord(rawHistory);
  return {
    runDates: Array.isArray(history.runDates) ? [...new Set(history.runDates.filter(value => typeof value === 'string'))] : [],
    hikeDates: Array.isArray(history.hikeDates) ? [...new Set(history.hikeDates.filter(value => typeof value === 'string'))] : [],
  };
}

export function createDefaultState() {
  return clone(DEFAULT_STATE);
}

export function getLocalDayKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getIsoWeekKey(date = new Date()) {
  const utc = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const weekday = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - weekday);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const week = Math.ceil((((utc - yearStart) / 86400000) + 1) / 7);
  return `${utc.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

export function getCurrentWeekWindow(date = new Date()) {
  const start = new Date(date);
  const day = start.getDay() || 7;
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - day + 1);
  return { from: start.toISOString(), to: date.toISOString() };
}

export function normalizeState(rawState = {}) {
  const raw = stringRecord(rawState);
  const rawVerifications = stringRecord(raw.verifications);
  const verifications = Object.fromEntries(
    Object.entries(rawVerifications).map(([questId, summary]) => [
      questId,
      sanitizeVerificationSummary(summary, { questId }),
    ]),
  );
  const state = {
    xp: Math.max(0, Math.round(finiteNumber(raw.xp, 0))),
    streak: Math.max(0, Math.round(finiteNumber(raw.streak, 0))),
    lastClear: optionalString(raw.lastClear),
    stats: normalizeStats(raw.stats),
    days: normalizeDays(raw.days),
    hikes: Math.max(0, Math.round(finiteNumber(raw.hikes, 0))),
    runs: Math.max(0, Math.round(finiteNumber(raw.runs, 0))),
    rests: Math.max(0, Math.round(finiteNumber(raw.rests, 0))),
    clears: Math.max(0, Math.round(finiteNumber(raw.clears, 0))),
    schedule: normalizeSchedule(raw.schedule),
    posts: normalizePosts(raw.posts),
    awards: normalizeAwards(raw.awards),
    questCompletions: normalizeQuestCompletions(raw.questCompletions),
    verifications,
    activityHistory: normalizeHistory(raw.activityHistory),
  };

  return state;
}

export function loadState(storage = globalThis.localStorage) {
  if (!storage) return createDefaultState();

  try {
    const saved = storage.getItem(STORAGE_KEY);
    return normalizeState(saved ? JSON.parse(saved) : {});
  } catch {
    return createDefaultState();
  }
}

export function saveState(state, storage = globalThis.localStorage) {
  if (!storage) return false;

  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(normalizeState(state)));
    return true;
  } catch {
    return false;
  }
}

export function sanitizeVerificationSummary(result, overrides = {}) {
  const source = stringRecord(result);
  const rawEvidence = stringRecord(source.evidence);
  const evidence = {};

  for (const key of SUMMARY_EVIDENCE_KEYS) {
    const value = rawEvidence[key];
    if (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) {
      evidence[key] = value;
    } else if (key === 'movementContinuity' && typeof value === 'string') {
      evidence[key] = value;
    }
  }

  const status = overrides.verificationStatus || source.verificationStatus || source.status || 'pending';
  const confidenceValue = Number(source.confidence);
  const summary = {
    questId: String(source.questId || overrides.questId || ''),
    source: String(overrides.source || source.source || 'traccar-mark3'),
    verificationStatus: String(status),
    verified: overrides.verified ?? source.verified === true,
    confidence: Number.isFinite(confidenceValue) ? Math.max(0, Math.min(100, Math.round(confidenceValue))) : null,
    verifiedAt: typeof source.verifiedAt === 'string' ? source.verifiedAt : null,
    simulated: source.simulated === true,
    activityDetected: overrides.activityDetected ?? source.activityDetected === true,
    evidence,
  };

  if (overrides.automationUnavailable === true) summary.automationUnavailable = true;
  if (overrides.awarded === true) summary.awarded = true;
  return summary;
}

export function setVerificationSummary(state, questId, result, overrides = {}) {
  const next = normalizeState(state);
  next.verifications = {
    ...next.verifications,
    [questId]: sanitizeVerificationSummary(result, { ...overrides, questId }),
  };
  return next;
}

export function getVerificationSummary(state, questId) {
  const summary = stringRecord(state?.verifications)[questId];
  return summary && typeof summary === 'object' ? summary : null;
}
