const MAX_POSITION_COUNT = 25_000;

export class TraccarConfigurationError extends Error {
  constructor(message) {
    super(message);
    this.name = "TraccarConfigurationError";
  }
}

export class TraccarRequestError extends Error {
  constructor(message, statusCode = 502) {
    super(message);
    this.name = "TraccarRequestError";
    this.statusCode = statusCode;
  }
}

function createAuthorizationHeader(config) {
  if (config.authMode === "bearer") {
    if (!config.apiToken) {
      throw new TraccarConfigurationError(
        "Traccar bearer authentication is not configured",
      );
    }
    return `Bearer ${config.apiToken}`;
  }

  if (config.authMode === "basic") {
    if (!config.username || !config.password) {
      throw new TraccarConfigurationError(
        "Traccar basic authentication is not configured",
      );
    }
    return `Basic ${Buffer.from(`${config.username}:${config.password}`, "utf8").toString("base64")}`;
  }

  throw new TraccarConfigurationError("Unsupported Traccar authentication mode");
}

function createPositionsUrl(baseUrl, deviceId, from, to) {
  const url = new URL(baseUrl);
  const basePath = url.pathname.replace(/\/+$/, "");
  url.pathname = basePath.endsWith("/api")
    ? `${basePath}/positions`
    : `${basePath}/api/positions`;
  url.search = new URLSearchParams({
    deviceId: String(deviceId),
    from,
    to,
  }).toString();
  url.hash = "";
  return url;
}

/**
 * Server-only Traccar client. Position arrays returned here must remain scoped
 * to a single verification request and must never be logged or sent to clients.
 */
export function createTraccarClient(config, { fetchImpl = globalThis.fetch } = {}) {
  if (typeof fetchImpl !== "function") {
    throw new TraccarConfigurationError("A fetch implementation is required");
  }

  return Object.freeze({
    async fetchPositions({ from, to }) {
      if (!config.configured || !config.baseUrl || !config.deviceId) {
        throw new TraccarConfigurationError("Traccar is not configured");
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), config.requestTimeoutMs);

      try {
        const response = await fetchImpl(
          createPositionsUrl(config.baseUrl, config.deviceId, from, to),
          {
            method: "GET",
            headers: {
              Accept: "application/json",
              Authorization: createAuthorizationHeader(config),
            },
            redirect: "error",
            signal: controller.signal,
          },
        );

        if (!response.ok) {
          const statusCode = response.status === 401 || response.status === 403 ? 503 : 502;
          throw new TraccarRequestError(
            `Traccar request failed with status ${response.status}`,
            statusCode,
          );
        }

        const positions = await response.json();
        if (!Array.isArray(positions)) {
          throw new TraccarRequestError("Traccar returned an invalid position response");
        }
        if (positions.length > MAX_POSITION_COUNT) {
          throw new TraccarRequestError(
            "Traccar returned too many positions for one verification window",
          );
        }

        return positions;
      } catch (error) {
        if (error instanceof TraccarRequestError || error instanceof TraccarConfigurationError) {
          throw error;
        }
        if (error?.name === "AbortError") {
          throw new TraccarRequestError("Traccar request timed out", 504);
        }
        throw new TraccarRequestError("Traccar could not be reached");
      } finally {
        clearTimeout(timeout);
      }
    },
  });
}
