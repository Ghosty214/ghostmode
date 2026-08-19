import { VERIFICATION_SOURCE, VERIFICATION_STATUS } from './types.js';

export function verifyManual(quest = {}, submission = {}, options = {}) {
  const safeQuest = quest && typeof quest === 'object' ? quest : {};
  const safeSubmission = submission && typeof submission === 'object' ? submission : {};
  const safeOptions = options && typeof options === 'object' ? options : {};
  const confirmed = safeSubmission.confirmed === true;
  const verificationStatus = confirmed
    ? VERIFICATION_STATUS.SELF_VERIFIED
    : VERIFICATION_STATUS.MANUAL_REVIEW;
  const evidence = Object.freeze({
    confirmationMethod: confirmed ? 'user_confirmation' : null,
    evidenceProvided: Boolean(safeSubmission.evidenceProvided),
  });

  return Object.freeze({
    questId: safeQuest.id ?? null,
    verificationType: VERIFICATION_SOURCE.MANUAL,
    verificationSource: VERIFICATION_SOURCE.MANUAL,
    source: VERIFICATION_SOURCE.MANUAL,
    verificationStatus,
    status: verificationStatus,
    confidence: confirmed ? 100 : 0,
    verified: confirmed,
    verifiedAt: confirmed ? safeOptions.verifiedAt ?? null : null,
    verificationEvidence: evidence,
    evidence,
  });
}
