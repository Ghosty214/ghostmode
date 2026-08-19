import { VERIFICATION_SOURCE, VERIFICATION_STATUS } from './types.js';

function validPublishedAt(value) {
  return typeof value === 'string' && value.length > 0 && Number.isFinite(Date.parse(value));
}

export function verifyInstagram(quest = {}, publication = {}, options = {}) {
  const safeQuest = quest && typeof quest === 'object' ? quest : {};
  const safePublication = publication && typeof publication === 'object' ? publication : {};
  const safeOptions = options && typeof options === 'object' ? options : {};
  const mediaId = typeof safePublication.mediaId === 'string'
    ? safePublication.mediaId.trim()
    : '';
  const publishedAt = validPublishedAt(safePublication.publishedAt)
    ? safePublication.publishedAt
    : null;
  const providerConfirmed = safePublication.confirmed === true
    || safePublication.verified === true;
  const failed = safePublication.failed === true;
  const verified = Boolean(mediaId && publishedAt && providerConfirmed && !failed);
  const verificationStatus = failed
    ? VERIFICATION_STATUS.FAILED
    : verified
      ? VERIFICATION_STATUS.VERIFIED
      : VERIFICATION_STATUS.PENDING;
  const evidence = Object.freeze({
    provider: VERIFICATION_SOURCE.INSTAGRAM,
    mediaId: mediaId || null,
    publishedAt,
    providerConfirmed,
    developmentMode: safeOptions.developmentMode === true,
  });

  return Object.freeze({
    questId: safeQuest.id ?? null,
    verificationType: VERIFICATION_SOURCE.INSTAGRAM,
    verificationSource: VERIFICATION_SOURCE.INSTAGRAM,
    source: VERIFICATION_SOURCE.INSTAGRAM,
    verificationStatus,
    status: verificationStatus,
    confidence: verified ? 100 : 0,
    verified,
    verifiedAt: verified ? safeOptions.verifiedAt ?? publishedAt : null,
    verificationEvidence: evidence,
    evidence,
  });
}
