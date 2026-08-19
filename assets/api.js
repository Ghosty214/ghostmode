export class GhostModeApiError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = 'GhostModeApiError';
    this.status = status;
  }
}

async function requestJson(path, { signal } = {}) {
  const response = await fetch(path, {
    method: 'GET',
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
    signal,
  });

  if (!response.ok) {
    let detail = '';
    try {
      const body = await response.json();
      const message = typeof body?.error === 'string'
        ? body.error
        : typeof body?.error?.message === 'string'
          ? body.error.message
          : '';
      detail = message ? `: ${message}` : '';
    } catch {
      // A non-JSON error page should not leak into the interface.
    }
    throw new GhostModeApiError(`Verification service returned ${response.status}${detail}`, response.status);
  }

  return response.json();
}

function normalizeEvidence(rawEvidence = {}) {
  const evidence = rawEvidence && typeof rawEvidence === 'object' ? rawEvidence : {};
  const normalized = {};
  const numericKeys = ['distanceMiles', 'durationMinutes', 'gpsPointCount', 'averageAccuracyMeters'];
  const booleanKeys = [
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
  ];

  for (const key of numericKeys) {
    const value = Number(evidence[key]);
    if (Number.isFinite(value)) normalized[key] = value;
  }
  for (const key of booleanKeys) {
    if (typeof evidence[key] === 'boolean') normalized[key] = evidence[key];
  }
  if (typeof evidence.movementContinuity === 'string') {
    normalized.movementContinuity = evidence.movementContinuity;
  }
  return normalized;
}

function normalizeVerification(raw, questId) {
  if (!raw || typeof raw !== 'object') throw new GhostModeApiError('Verification service returned an invalid result');
  const status = String(raw.verificationStatus || raw.status || 'manual_review');
  const confidence = Number(raw.confidence);

  return {
    questId: String(raw.questId || questId),
    source: String(raw.source || 'traccar-mark3'),
    verificationStatus: status,
    status,
    verified: raw.verified === true,
    confidence: Number.isFinite(confidence) ? Math.max(0, Math.min(100, Math.round(confidence))) : null,
    verifiedAt: typeof raw.verifiedAt === 'string' ? raw.verifiedAt : null,
    simulated: raw.simulated === true || raw.evidence?.simulated === true,
    activityDetected: raw.activityDetected === true || raw.evidence?.activityDetected === true,
    evidence: normalizeEvidence(raw.evidence),
  };
}

export async function getActivityVerification({ questId, from, to, signal } = {}) {
  if (!questId) throw new GhostModeApiError('A quest ID is required for verification');

  const params = new URLSearchParams({ questId });
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  const endpoint = `/api/verification/activity?${params}`;

  try {
    const response = await requestJson(endpoint, { signal });
    return normalizeVerification(response, questId);
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    if (error instanceof GhostModeApiError) throw error;
    throw new GhostModeApiError('The private verification service is unavailable');
  }
}

function normalizeIntegration(raw, fallback) {
  const integration = raw && typeof raw === 'object' ? raw : {};
  return {
    ...fallback,
    id: String(integration.id || fallback.id),
    label: String(integration.label || fallback.label),
    status: String(integration.status || fallback.status),
    simulated: integration.simulated === true,
    oauthSupported: integration.oauthSupported === true,
    publishingSupported: integration.publishingSupported === true,
  };
}

export async function getIntegrationStatus({ signal } = {}) {
  let response;
  try {
    response = await requestJson('/api/integrations/status', { signal });
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    response = { environment: 'production', integrations: [] };
  }

  const list = Array.isArray(response?.integrations) ? response.integrations : [];
  const byId = id => list.find(item => item?.id === id);
  return {
    environment: String(response?.environment || 'production'),
    simulated: response?.simulated === true,
    integrations: [
      normalizeIntegration(byId('traccar'), { id: 'traccar', label: 'Mark3 / Traccar', status: 'not_configured' }),
      normalizeIntegration(byId('instagram'), { id: 'instagram', label: 'Instagram', status: 'not_configured', oauthSupported: true, publishingSupported: true }),
      normalizeIntegration(byId('healthkit'), { id: 'healthkit', label: 'Health', status: 'future' }),
    ],
  };
}
