export const VERIFICATION_STATUS = Object.freeze({
  PENDING: 'pending',
  VERIFYING: 'verifying',
  VERIFIED: 'verified',
  LIKELY_VERIFIED: 'likely_verified',
  MANUAL_REVIEW: 'manual_review',
  FAILED: 'failed',
  SELF_VERIFIED: 'self_verified',
});

export const VERIFICATION_SOURCE = Object.freeze({
  TRACCAR: 'traccar',
  INSTAGRAM: 'instagram',
  HEALTHKIT: 'healthkit',
  PHOTO: 'photo',
  STEAM: 'steam',
  MANUAL: 'manual',
});

export const VERIFICATION_STATUSES = Object.freeze(Object.values(VERIFICATION_STATUS));
export const VERIFICATION_SOURCES = Object.freeze(Object.values(VERIFICATION_SOURCE));

export function isVerificationStatus(value) {
  return VERIFICATION_STATUSES.includes(value);
}

export function isVerificationSource(value) {
  return VERIFICATION_SOURCES.includes(value);
}

export function isAwardableVerificationStatus(value) {
  return value === VERIFICATION_STATUS.VERIFIED || value === VERIFICATION_STATUS.SELF_VERIFIED;
}
