import { verifyInstagram } from './instagramVerifier.js';
import { verifyManual } from './manualVerifier.js';
import { verifyTraccarActivity } from './traccarVerifier.js';
import { VERIFICATION_SOURCE, VERIFICATION_STATUS } from './types.js';

export function verificationSourceForQuest(quest = {}) {
  return quest.verification?.source
    ?? quest.verification?.type
    ?? quest.verificationSource
    ?? quest.verificationType
    ?? VERIFICATION_SOURCE.MANUAL;
}

export function verifyQuest(quest = {}, payload = {}, options = {}) {
  const source = verificationSourceForQuest(quest);

  if (source === VERIFICATION_SOURCE.TRACCAR) {
    const positions = Array.isArray(payload) ? payload : payload.positions;
    return verifyTraccarActivity(quest, positions ?? [], options);
  }

  if (source === VERIFICATION_SOURCE.INSTAGRAM) {
    return verifyInstagram(quest, payload.publication ?? payload, options);
  }

  if (source === VERIFICATION_SOURCE.MANUAL) {
    return verifyManual(quest, payload, options);
  }

  const evidence = Object.freeze({
    reason: 'verification_source_not_connected',
    requestedSource: source,
  });

  return Object.freeze({
    questId: quest.id ?? null,
    verificationType: source,
    verificationSource: source,
    source,
    verificationStatus: VERIFICATION_STATUS.PENDING,
    status: VERIFICATION_STATUS.PENDING,
    confidence: 0,
    verified: false,
    verifiedAt: null,
    verificationEvidence: evidence,
    evidence,
  });
}
