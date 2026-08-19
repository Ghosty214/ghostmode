import { WEEKLY_HIKE_QUEST } from '../verification/quests.js';
import { VERIFICATION_STATUS } from '../verification/types.js';
import { awardVerifiedQuest } from '../verification/awards.js';
import { getActivityVerification, getIntegrationStatus } from './api.js';
import {
  getCurrentWeekWindow,
  getIsoWeekKey,
  getLocalDayKey,
  getVerificationSummary,
  loadState,
  normalizeState,
  saveState,
  setVerificationSummary,
} from './storage.js';

const now = new Date();
const TODAY = getLocalDayKey(now);
const WEEK_KEY = getIsoWeekKey(now);
const RUN_DAYS = new Set([2, 6]);
const STATUS_VALUES = new Set(Object.values(VERIFICATION_STATUS));
const AWARDABLE_STATUSES = new Set([
  VERIFICATION_STATUS.VERIFIED,
  VERIFICATION_STATUS.SELF_VERIFIED,
]);
const STATUS_LABELS = Object.freeze({
  [VERIFICATION_STATUS.PENDING]: 'Pending',
  [VERIFICATION_STATUS.VERIFYING]: 'Verifying',
  [VERIFICATION_STATUS.VERIFIED]: 'Verified',
  [VERIFICATION_STATUS.LIKELY_VERIFIED]: 'Likely verified',
  [VERIFICATION_STATUS.MANUAL_REVIEW]: 'Manual review',
  [VERIFICATION_STATUS.FAILED]: 'Failed',
  [VERIFICATION_STATUS.SELF_VERIFIED]: 'Self verified',
});

let state = loadState();
let verificationBusy = false;
let integrationStatus = null;

if (!state.days[TODAY] || typeof state.days[TODAY] !== 'object') {
  state.days[TODAY] = {};
}
persist();

const element = id => document.getElementById(id);

function persist() {
  state = normalizeState(state);
  saveState(state);
}

function setTemporaryButtonLabel(button, label, restoreLabel, delay = 1100) {
  button.textContent = label;
  window.setTimeout(() => {
    button.textContent = restoreLabel;
  }, delay);
}

function rankForLevel(level) {
  if (level >= 40) return 'S';
  if (level >= 30) return 'A';
  if (level >= 20) return 'B';
  if (level >= 10) return 'C';
  if (level >= 5) return 'D';
  return 'E';
}

function renderProgression() {
  const level = Math.floor(state.xp / 100) + 1;
  const progress = state.xp % 100;
  const rank = rankForLevel(level);
  const ranks = ['E', 'D', 'C', 'B', 'A', 'S'];
  const activeIndex = ranks.indexOf(rank);

  element('level').textContent = String(level);
  element('xpbar').style.width = `${progress}%`;
  element('xp').textContent = `${progress} / 100 XP`;
  element('streak').textContent = `${state.streak || 0} day streak`;
  element('rank').textContent = rank;
  element('statsRank').textContent = rank;

  document.querySelectorAll('.rank-path [data-rank]').forEach(rankNode => {
    const index = ranks.indexOf(rankNode.dataset.rank);
    rankNode.classList.toggle('reached', index < activeIndex);
    rankNode.classList.toggle('active', index === activeIndex);
  });
}

function renderStats() {
  const statKeys = [
    'body',
    'mind',
    'creative',
    'technical',
    'vitality',
    'endurance',
    'focus',
    'discipline',
    'exploration',
  ];
  for (const key of statKeys) element(key).textContent = String(state.stats[key] || 1);
  element('rests').textContent = String(state.rests || 0);
  element('clears').textContent = String(state.clears || 0);
}

function runCountThisWeek() {
  return state.activityHistory.runDates.filter(date => getIsoWeekKey(new Date(`${date}T12:00:00`)) === WEEK_KEY).length;
}

function getPhysicalPlan() {
  const isRunDay = RUN_DAYS.has(now.getDay());
  const runDistances = [0.25, 0.5, 0.75, 1, 1.25, 1.5];
  const runDistance = runDistances[Math.min(runDistances.length - 1, Math.floor((state.runs || 0) / 2))];
  const hikeDistance = Math.min(6, 1.5 + (state.hikes || 0) * 0.25);
  const distance = isRunDay ? runDistance : hikeDistance;
  const title = isRunDay ? 'Run Day' : 'Hike / Walk Day';
  const description = isRunDay
    ? `Run ${formatDistance(distance)} mi at an easy, controlled pace.`
    : `Hike / brisk walk ${formatDistance(distance)} mi. Add distance only after a clean outing.`;

  return { isRunDay, distance, title, description };
}

function formatDistance(value) {
  return Number(value).toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
}

function renderPhysicalQuest() {
  const plan = getPhysicalPlan();
  const container = element('physicalQuest');
  container.replaceChildren();

  const planBox = document.createElement('div');
  planBox.className = 'physical-box';
  const title = document.createElement('strong');
  title.textContent = plan.title;
  const description = document.createElement('small');
  description.textContent = plan.description;
  planBox.append(title, description);

  const capBox = document.createElement('div');
  capBox.className = 'physical-box';
  const capTitle = document.createElement('strong');
  capTitle.textContent = 'Weekly run cap';
  const capDescription = document.createElement('small');
  capDescription.textContent = `${Math.min(2, runCountThisWeek())} / 2 run days logged this week. Hiking, walking, and recovery stay available.`;
  capBox.append(capTitle, capDescription);
  container.append(planBox, capBox);
}

function dailyQuests() {
  const plan = getPhysicalPlan();
  return [
    {
      id: 'physical',
      title: plan.isRunDay ? 'Physical: short run' : 'Physical: hike / walk',
      description: plan.description,
      xp: 30,
      attribute: 'endurance',
      category: 'body',
    },
    {
      id: 'recovery',
      title: 'Recovery: 20 quiet minutes',
      description: 'Water, food, stretch, shower, prayer, or actual rest. No engagement chasing.',
      xp: 20,
      attribute: 'vitality',
      category: 'mind',
    },
    {
      id: 'creative',
      title: 'Create one thing',
      description: 'Photo selection, paragraph, edit practice, clip cut, or another small finished artifact.',
      xp: 30,
      attribute: 'focus',
      category: 'creative',
    },
    {
      id: 'maintenance',
      title: 'System maintenance',
      description: 'One practical task: gear, files, room, vehicle, fleet, family errand, or admin.',
      xp: 20,
      attribute: 'discipline',
      category: 'technical',
    },
  ];
}

function recordPhysicalProgress(plan) {
  const historyKey = plan.isRunDay ? 'runDates' : 'hikeDates';
  const counterKey = plan.isRunDay ? 'runs' : 'hikes';
  if (!state.activityHistory[historyKey].includes(TODAY)) {
    state.activityHistory[historyKey].push(TODAY);
    state[counterKey] = (state[counterKey] || 0) + 1;
  }
}

function applyDailyQuest(quest, checked) {
  const wasChecked = Boolean(state.days[TODAY][quest.id]);
  if (wasChecked === checked) return;
  state.days[TODAY][quest.id] = checked;
  const direction = checked ? 1 : -1;

  state.xp = Math.max(0, state.xp + direction * quest.xp);
  state.stats[quest.attribute] = Math.max(1, state.stats[quest.attribute] + direction);
  state.stats[quest.category] = Math.max(1, state.stats[quest.category] + direction);
  if (checked && quest.id === 'physical') recordPhysicalProgress(getPhysicalPlan());
}

function checkDailyClear() {
  const quests = dailyQuests();
  if (!quests.every(quest => state.days[TODAY][quest.id]) || state.lastClear === TODAY) return;

  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  state.streak = state.lastClear === getLocalDayKey(yesterday) ? (state.streak || 0) + 1 : 1;
  state.lastClear = TODAY;
  state.clears = (state.clears || 0) + 1;
}

function toggleDailyQuest(quest, checked) {
  applyDailyQuest(quest, checked);
  checkDailyClear();
  persist();
  renderAll();
}

function renderDailyQuests() {
  const container = element('dailyQuests');
  container.replaceChildren();

  for (const quest of dailyQuests()) {
    const label = document.createElement('label');
    label.className = 'daily-quest';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = Boolean(state.days[TODAY][quest.id]);
    input.setAttribute('aria-label', `Complete ${quest.title}`);
    input.addEventListener('change', event => toggleDailyQuest(quest, event.target.checked));

    const copy = document.createElement('span');
    const title = document.createElement('strong');
    title.textContent = quest.title;
    const description = document.createElement('small');
    description.textContent = quest.description;
    const reward = document.createElement('small');
    reward.className = 'quest-reward';
    reward.textContent = `+${quest.xp} XP · ${quest.category}`;
    copy.append(title, description, reward);
    label.append(input, copy);
    container.append(label);
  }
}

function awardExistsForCurrentWeek() {
  return Object.values(state.awards || {}).some(award => (
    award?.questId === WEEKLY_HIKE_QUEST.id && award?.periodKey === WEEK_KEY
  ));
}

function evidenceMark(elementId, outcome) {
  const mark = element(elementId);
  mark.className = `evidence-mark ${outcome === true ? 'pass' : outcome === false ? 'fail' : 'neutral'}`;
  mark.textContent = outcome === true ? '✓' : outcome === false ? '×' : '·';
}

function booleanEvidenceLabel(value, validLabel = 'Valid', invalidLabel = 'Invalid') {
  if (value === true) return validLabel;
  if (value === false) return invalidLabel;
  return 'Not available';
}

function statusFromSummary(summary) {
  const status = summary?.verificationStatus;
  return STATUS_VALUES.has(status) ? status : VERIFICATION_STATUS.PENDING;
}

function renderVerification() {
  const summary = getVerificationSummary(state, WEEKLY_HIKE_QUEST.id);
  const status = verificationBusy ? VERIFICATION_STATUS.VERIFYING : statusFromSummary(summary);
  const evidence = summary?.evidence || {};
  const confidence = Number.isFinite(summary?.confidence) ? summary.confidence : null;
  const awarded = awardExistsForCurrentWeek();
  const verified = AWARDABLE_STATUSES.has(statusFromSummary(summary));
  const distancePass = typeof evidence.distanceRequirementMet === 'boolean'
    ? evidence.distanceRequirementMet
    : Number.isFinite(evidence.distanceMiles)
      ? evidence.distanceMiles >= WEEKLY_HIKE_QUEST.targetDistanceMiles
      : null;
  const durationPass = typeof evidence.durationRequirementMet === 'boolean'
    ? evidence.durationRequirementMet
    : Number.isFinite(evidence.durationMinutes)
      ? evidence.durationMinutes >= WEEKLY_HIKE_QUEST.minimumDurationMinutes
      : null;
  const routePass = typeof evidence.routeValid === 'boolean'
    ? evidence.routeValid
    : typeof evidence.gpsRouteValid === 'boolean'
      ? evidence.gpsRouteValid
    : typeof evidence.teleportJumpDetected === 'boolean'
      ? !evidence.teleportJumpDetected
      : null;
  const movementPass = typeof evidence.movementValid === 'boolean'
    ? evidence.movementValid
    : typeof evidence.movementContinuity === 'string'
      ? evidence.movementContinuity === 'acceptable' && evidence.plausibleSpeed !== false
      : typeof evidence.movementContinuity === 'boolean'
        ? evidence.movementContinuity && evidence.plausibleSpeed !== false
        : typeof evidence.plausibleSpeed === 'boolean'
      ? evidence.plausibleSpeed
      : null;

  element('hikeTarget').textContent = Number(WEEKLY_HIKE_QUEST.targetDistanceMiles).toFixed(1);
  element('hikeMinimum').textContent = String(WEEKLY_HIKE_QUEST.minimumDurationMinutes);
  const statusChip = element('verificationStatus');
  statusChip.className = `status-chip ${status}`;
  statusChip.textContent = STATUS_LABELS[status] || 'Pending';
  element('simulatedBanner').hidden = summary?.simulated !== true;
  element('activityNotice').hidden = summary?.activityDetected !== true;

  element('distanceEvidence').textContent = Number.isFinite(evidence.distanceMiles)
    ? `${evidence.distanceMiles.toFixed(2)} mi`
    : 'Awaiting Mark3';
  element('durationEvidence').textContent = Number.isFinite(evidence.durationMinutes)
    ? `${Math.round(evidence.durationMinutes)} min`
    : 'Awaiting Mark3';
  element('routeEvidence').textContent = booleanEvidenceLabel(routePass);
  element('movementEvidence').textContent = booleanEvidenceLabel(movementPass);
  evidenceMark('distanceMark', distancePass);
  evidenceMark('durationMark', durationPass);
  evidenceMark('routeMark', routePass);
  evidenceMark('movementMark', movementPass);
  element('sampleEvidence').textContent = Number.isFinite(evidence.gpsPointCount)
    ? `${Math.round(evidence.gpsPointCount)} GPS samples checked. Full route remains in Traccar.`
    : 'GPS samples appear here as a count only. Full routes stay in Traccar.';

  element('confidenceValue').textContent = confidence === null ? '—' : `${confidence}%`;
  element('confidenceBar').style.width = `${confidence ?? 0}%`;
  element('confidenceTrack').setAttribute('aria-valuenow', String(confidence ?? 0));
  element('confidenceCopy').textContent = confidence === null
    ? 'Internal validation score, not scientific certainty.'
    : confidence >= 90
      ? 'Strong evidence across the configured hike checks.'
      : confidence >= 70
        ? 'Likely activity; review before using manual fallback.'
        : 'Evidence is incomplete. Manual review is recommended.';

  const seal = element('verifiedSeal');
  seal.hidden = !verified;
  if (verified) {
    element('verifiedSealTitle').textContent = statusFromSummary(summary) === VERIFICATION_STATUS.SELF_VERIFIED
      ? 'Self verified'
      : 'Mark3 verified';
    element('verifiedSealTime').textContent = summary?.verifiedAt
      ? `Verified ${formatDateTime(summary.verifiedAt)}`
      : 'Verification recorded';
  }

  const verifyButton = element('verifyQuest');
  verifyButton.disabled = verificationBusy || awarded;
  verifyButton.textContent = verificationBusy ? 'Checking Mark3…' : awarded ? 'Quest verified' : 'Verify quest';
  const manualButton = element('manualVerify');
  manualButton.hidden = !summary?.automationUnavailable && ![
    VERIFICATION_STATUS.LIKELY_VERIFIED,
    VERIFICATION_STATUS.MANUAL_REVIEW,
    VERIFICATION_STATUS.FAILED,
  ].includes(statusFromSummary(summary));
  manualButton.disabled = verificationBusy || awarded;
  const detectionButton = element('detectActivity');
  detectionButton.disabled = verificationBusy || awarded;
  detectionButton.textContent = awarded
    ? 'Activity verified'
    : verificationBusy
      ? 'Checking Mark3…'
      : 'Check Mark3 activity';

  const awardState = element('awardState');
  awardState.classList.toggle('awarded', awarded);
  awardState.textContent = awarded
    ? 'Reward issued once for this week'
    : verified
      ? 'Verification recorded · finalize reward'
      : 'Award locked pending verification';
}

function formatDateTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'recently';
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

function recordVerifiedHike() {
  if (!state.activityHistory.hikeDates.includes(TODAY)) {
    state.activityHistory.hikeDates.push(TODAY);
    state.hikes = (state.hikes || 0) + 1;
  }
}

function applyVerificationResult(result) {
  const status = STATUS_VALUES.has(result.verificationStatus)
    ? result.verificationStatus
    : VERIFICATION_STATUS.MANUAL_REVIEW;
  const normalizedResult = { ...result, verificationStatus: status, status };
  let awarded = false;
  let alreadyAwarded = awardExistsForCurrentWeek();

  if (AWARDABLE_STATUSES.has(status) && normalizedResult.verified !== false) {
    const outcome = awardVerifiedQuest(state, WEEKLY_HIKE_QUEST, normalizedResult, { periodKey: WEEK_KEY });
    state = outcome.state;
    awarded = outcome.awarded;
    alreadyAwarded = outcome.reason === 'already_awarded' || awardExistsForCurrentWeek();
    if (awarded) recordVerifiedHike();
  }

  state = setVerificationSummary(state, WEEKLY_HIKE_QUEST.id, normalizedResult, {
    activityDetected: normalizedResult.activityDetected === true,
    awarded: awarded || alreadyAwarded,
  });
  persist();

  if (awarded) {
    element('verificationMessage').textContent = '+175 XP awarded. The weekly award ledger prevents duplicates.';
  } else if (alreadyAwarded) {
    element('verificationMessage').textContent = 'Already awarded for this week. No duplicate XP was added.';
  } else if (status === VERIFICATION_STATUS.LIKELY_VERIFIED) {
    element('verificationMessage').textContent = 'Activity is likely verified. XP remains locked pending review.';
  } else if (status === VERIFICATION_STATUS.MANUAL_REVIEW) {
    element('verificationMessage').textContent = 'The evidence needs manual review before XP can be awarded.';
  } else if (status === VERIFICATION_STATUS.FAILED) {
    element('verificationMessage').textContent = 'The activity did not meet the configured verification rules.';
  } else {
    element('verificationMessage').textContent = 'Verification finished without an awardable result.';
  }
}

async function checkMark3({ detectionOnly = false } = {}) {
  if (verificationBusy) return;
  if (detectionOnly && awardExistsForCurrentWeek()) {
    element('trailText').lastElementChild.textContent = 'This week’s Mark3 hike is already verified.';
    return;
  }
  verificationBusy = true;
  element('verificationMessage').textContent = detectionOnly
    ? 'Checking Mark3 for an eligible activity…'
    : 'Requesting a private activity summary from Traccar…';
  if (detectionOnly) element('trailText').lastElementChild.textContent = 'Checking Mark3 activity near HOME…';
  renderVerification();

  try {
    const result = await getActivityVerification({
      questId: WEEKLY_HIKE_QUEST.id,
      ...getCurrentWeekWindow(now),
    });

    if (detectionOnly) {
      const activityDetected = result.activityDetected === true;
      state = setVerificationSummary(state, WEEKLY_HIKE_QUEST.id, result, {
        verificationStatus: VERIFICATION_STATUS.PENDING,
        verified: false,
        activityDetected,
        awarded: awardExistsForCurrentWeek(),
      });
      persist();
      element('trailText').lastElementChild.textContent = activityDetected
        ? 'Activity detected by Mark3. Review the evidence and press Verify Quest.'
        : 'No eligible Mark3 activity was detected for this week.';
      element('verificationMessage').textContent = activityDetected
        ? 'Activity detected. Verification is not finalized until you press Verify Quest.'
        : 'No eligible activity detected. No XP was awarded.';
      if (activityDetected) element('weekly-hike').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      applyVerificationResult(result);
    }
  } catch (error) {
    const current = getVerificationSummary(state, WEEKLY_HIKE_QUEST.id) || {
      questId: WEEKLY_HIKE_QUEST.id,
      source: 'traccar-mark3',
      evidence: {},
    };
    state = setVerificationSummary(state, WEEKLY_HIKE_QUEST.id, {
      ...current,
      verificationStatus: VERIFICATION_STATUS.FAILED,
      verified: false,
    }, {
      automationUnavailable: true,
      activityDetected: current.activityDetected === true,
      awarded: awardExistsForCurrentWeek(),
    });
    persist();
    const message = error?.message || 'The private verification service is unavailable.';
    element('verificationMessage').textContent = `${message} Manual fallback is available.`;
    if (detectionOnly) element('trailText').lastElementChild.textContent = 'Mark3 verification is unavailable. No browser location was requested.';
  } finally {
    verificationBusy = false;
    renderAll();
  }
}

function selfVerifyQuest() {
  const summary = getVerificationSummary(state, WEEKLY_HIKE_QUEST.id);
  const canUseFallback = summary?.automationUnavailable === true || [
    VERIFICATION_STATUS.LIKELY_VERIFIED,
    VERIFICATION_STATUS.MANUAL_REVIEW,
    VERIFICATION_STATUS.FAILED,
  ].includes(statusFromSummary(summary));
  if (!canUseFallback || awardExistsForCurrentWeek()) return;

  const approved = window.confirm('Use manual self-verification only because automatic verification is unavailable or inconclusive. Continue?');
  if (!approved) return;

  applyVerificationResult({
    questId: WEEKLY_HIKE_QUEST.id,
    source: 'manual',
    verificationSource: 'manual',
    verificationStatus: VERIFICATION_STATUS.SELF_VERIFIED,
    status: VERIFICATION_STATUS.SELF_VERIFIED,
    verified: true,
    confidence: summary?.confidence ?? null,
    verifiedAt: new Date().toISOString(),
    simulated: false,
    activityDetected: summary?.activityDetected === true,
    evidence: summary?.evidence || {},
  });
  renderAll();
}

function renderPostQueue() {
  const queue = element('postQueue');
  queue.replaceChildren();
  if (!state.posts.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = 'Queue empty. The internet will cope.';
    queue.append(empty);
    return;
  }

  state.posts.forEach((post, index) => {
    const item = document.createElement('div');
    item.className = 'queue-item';
    const copy = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = String(post.title || 'Untitled idea');
    const when = document.createElement('small');
    when.textContent = String(post.when || 'No target set');
    copy.append(title, when);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'remove-button';
    remove.textContent = '×';
    remove.setAttribute('aria-label', `Remove ${title.textContent}`);
    remove.addEventListener('click', () => {
      state.posts.splice(index, 1);
      persist();
      renderPostQueue();
    });
    item.append(copy, remove);
    queue.append(item);
  });
}

function statusCopy(status) {
  return String(status || 'not_configured').replaceAll('_', ' ');
}

function renderIntegrations() {
  if (!integrationStatus) return;
  const traccar = integrationStatus.integrations.find(item => item.id === 'traccar');
  const instagram = integrationStatus.integrations.find(item => item.id === 'instagram');
  const traccarState = element('traccarState');
  traccarState.className = `connection-state ${traccar?.status || 'not_configured'}`;
  traccarState.textContent = statusCopy(traccar?.status);

  const instagramState = element('instagramState');
  instagramState.className = `connection-state ${instagram?.status || 'not_configured'}`;
  instagramState.textContent = statusCopy(instagram?.status);
  const connect = element('instagramConnect');
  connect.disabled = true;
  connect.title = instagram?.status === 'ready_to_connect'
    ? 'OAuth handoff is architecture-only in this build.'
    : 'Configure Meta OAuth securely on the server before connecting.';
  element('instagramNote').textContent = instagram?.status === 'ready_to_connect'
    ? 'OAuth is ready server-side, but this build intentionally does not initiate publishing or invent media IDs.'
    : 'GhostMode never asks for an Instagram password. Publishing remains unavailable until Meta OAuth is configured securely.';
}

async function refreshIntegrations() {
  const button = element('traccarAction');
  button.disabled = true;
  button.textContent = 'Checking…';
  try {
    integrationStatus = await getIntegrationStatus();
    renderIntegrations();
  } finally {
    button.disabled = false;
    button.textContent = 'Check status';
  }
}

function renderAll() {
  renderProgression();
  renderStats();
  renderPhysicalQuest();
  renderDailyQuests();
  renderVerification();
  renderPostQueue();
}

element('date').textContent = new Intl.DateTimeFormat(undefined, {
  weekday: 'long',
  month: 'long',
  day: 'numeric',
  year: 'numeric',
}).format(now);

element('verifyQuest').addEventListener('click', () => checkMark3());
element('manualVerify').addEventListener('click', selfVerifyQuest);
element('detectActivity').addEventListener('click', () => checkMark3({ detectionOnly: true }));
element('traccarAction').addEventListener('click', refreshIntegrations);

element('completeAll').addEventListener('click', () => {
  for (const quest of dailyQuests()) applyDailyQuest(quest, true);
  checkDailyClear();
  persist();
  renderAll();
  element('dailyMessage').textContent = awardExistsForCurrentWeek()
    ? 'Daily quests complete. This week’s hike reward is already verified.'
    : 'Daily quests complete. Weekly Hike XP remains locked until Mark3 verification.';
});

element('resetToday').addEventListener('click', () => {
  for (const quest of dailyQuests()) applyDailyQuest(quest, false);
  state.days[TODAY] = {};
  persist();
  renderAll();
  element('dailyMessage').textContent = 'Daily manual quests reset. Verified weekly awards were not changed.';
});

element('logRest').addEventListener('click', event => {
  state.rests = (state.rests || 0) + 1;
  persist();
  renderStats();
  setTemporaryButtonLabel(event.currentTarget, 'Recovery logged', 'Log recovery day', 1200);
});

for (const id of ['live', 'youtube', 'clips', 'fieldnotes']) {
  if (state.schedule[id]) element(id).value = state.schedule[id];
}

element('saveSchedule').addEventListener('click', event => {
  for (const id of ['live', 'youtube', 'clips', 'fieldnotes']) {
    state.schedule[id] = element(id).value.trim();
  }
  persist();
  setTemporaryButtonLabel(event.currentTarget, 'Saved', 'Save schedule');
});

element('addPost').addEventListener('click', () => {
  const title = element('postTitle').value.trim();
  if (!title) {
    element('postTitle').focus();
    return;
  }
  state.posts.push({ title, when: element('postWhen').value.trim() });
  element('postTitle').value = '';
  element('postWhen').value = '';
  persist();
  renderPostQueue();
});

renderAll();
refreshIntegrations();
