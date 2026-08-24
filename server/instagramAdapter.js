export const INSTAGRAM_LOGIN_SCOPES = Object.freeze([
  "instagram_business_basic",
  "instagram_business_content_publish",
]);

export class InstagramIntegrationUnavailableError extends Error {
  constructor(message = "Instagram integration is not configured") {
    super(message);
    this.name = "InstagramIntegrationUnavailableError";
    this.statusCode = 501;
  }
}

/**
 * Contract for a future OAuth-backed Instagram publisher. Implementations must
 * use server-side token storage and must only return the media metadata needed
 * for verification: provider, mediaId, publishedAt, and verified. Password-based
 * authentication is deliberately unsupported, as are synthetic media IDs.
 */
export class InstagramPublishingAdapter {
  getStatus() {
    throw new Error("getStatus() must be implemented");
  }

  async createAuthorizationRequest() {
    throw new InstagramIntegrationUnavailableError();
  }

  async exchangeAuthorizationCode() {
    throw new InstagramIntegrationUnavailableError();
  }

  async publishMedia() {
    throw new InstagramIntegrationUnavailableError();
  }

  async confirmPublishedMedia() {
    throw new InstagramIntegrationUnavailableError();
  }
}

class UnconfiguredInstagramAdapter extends InstagramPublishingAdapter {
  constructor({ credentialsPresent }) {
    super();
    this.credentialsPresent = credentialsPresent;
  }

  getStatus() {
    return Object.freeze({
      id: "instagram",
      label: "Instagram",
      status: "not_configured",
      oauthSupported: true,
      publishingSupported: true,
      connected: false,
      simulated: false,
      requiredScopes: INSTAGRAM_LOGIN_SCOPES,
      requiresSecureTokenStorage: true,
    });
  }
}

export function createInstagramAdapter(config) {
  const credentialsPresent = Boolean(
    config.clientId && config.clientSecret && config.redirectUri,
  );

  // Credentials alone are not enough: enable live OAuth only after a durable,
  // encrypted server-side token store and callback validation are supplied.
  return new UnconfiguredInstagramAdapter({ credentialsPresent });
}
