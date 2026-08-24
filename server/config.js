const DEFAULT_PORT = 4173;
const DEFAULT_TRACCAR_TIMEOUT_MS = 10_000;

function optionalString(value) {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  return normalized.length > 0 ? normalized : null;
}

function normalizeTraccarDeviceId(value) {
  const normalized = optionalString(value);
  if (normalized === null) return null;
  if (!/^[1-9]\d*$/.test(normalized)) {
    throw new Error(
      "TRACCAR_DEVICE_ID must be a positive numeric Traccar server device ID",
    );
  }
  return normalized;
}

function enabled(value) {
  return optionalString(value)?.toLowerCase() === "true";
}

function isLoopbackHost(value) {
  const host = optionalString(value)?.toLowerCase();
  return host === "localhost" || host === "127.0.0.1" || host === "::1";
}

function integerInRange(value, fallback, minimum, maximum) {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isInteger(parsed) && parsed >= minimum && parsed <= maximum
    ? parsed
    : fallback;
}

function optionalNumberInRange(value, name, minimum, maximum) {
  const normalized = optionalString(value);
  if (normalized === null) return undefined;

  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed < minimum || parsed > maximum) {
    throw new Error(`${name} must be between ${minimum} and ${maximum}`);
  }
  return parsed;
}

function normalizeAuthMode(value, hasToken, hasBasicCredentials) {
  const requested = optionalString(value)?.toLowerCase();

  if (requested && !["bearer", "basic"].includes(requested)) {
    throw new Error("TRACCAR_AUTH_MODE must be either bearer or basic");
  }

  if (requested) return requested;
  if (hasToken) return "bearer";
  if (hasBasicCredentials) return "basic";
  return "bearer";
}

function normalizeAdapter(
  value,
  isProduction,
  traccarConfigured,
  traccarConfigurationStarted,
) {
  const requested = optionalString(value)?.toLowerCase();

  if (requested && !["traccar", "mock"].includes(requested)) {
    throw new Error("VERIFICATION_ADAPTER must be either traccar or mock");
  }

  if (requested === "mock" && isProduction) {
    throw new Error("The mock verification adapter is disabled in production");
  }

  if (requested) return requested;
  if (traccarConfigured || traccarConfigurationStarted || isProduction) {
    return "traccar";
  }
  return "mock";
}

function validateBaseUrl(value, { allowInsecureHttp }) {
  if (!value) return null;

  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error("TRACCAR_BASE_URL must be a valid URL");
  }

  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new Error("TRACCAR_BASE_URL must use http or https");
  }
  if (
    parsed.protocol !== "https:"
    && !isLoopbackHost(parsed.hostname)
    && !allowInsecureHttp
  ) {
    throw new Error(
      "Production Traccar connections require https unless TRACCAR_ALLOW_INSECURE_HTTP is explicitly enabled",
    );
  }

  parsed.username = "";
  parsed.password = "";
  parsed.search = "";
  parsed.hash = "";
  return parsed.toString().replace(/\/$/, "");
}

/**
 * Read server-only configuration. This object must never be serialized into an
 * API response because it contains integration credentials.
 */
export function loadConfig(environment = process.env) {
  const nodeEnvironment = (optionalString(environment.NODE_ENV) ?? "development").toLowerCase();
  const isProduction = nodeEnvironment === "production";
  const host = optionalString(environment.HOST) ?? "127.0.0.1";
  const privateGatewayConfirmed = enabled(environment.GHOSTMODE_PRIVATE_GATEWAY_CONFIRMED);
  if (!isLoopbackHost(host) && !privateGatewayConfirmed) {
    throw new Error(
      "A non-loopback host requires an authenticated private gateway confirmation",
    );
  }

  const apiToken = optionalString(environment.TRACCAR_API_TOKEN);
  const username = optionalString(environment.TRACCAR_USERNAME);
  const password = optionalString(environment.TRACCAR_PASSWORD);
  const authMode = normalizeAuthMode(
    environment.TRACCAR_AUTH_MODE,
    Boolean(apiToken),
    Boolean(username && password),
  );
  const allowInsecureHttp = enabled(environment.TRACCAR_ALLOW_INSECURE_HTTP);
  const baseUrl = validateBaseUrl(optionalString(environment.TRACCAR_BASE_URL), {
    allowInsecureHttp,
  });
  // Keep the optional integration fail-closed while its server-only numeric
  // device ID is unset. Never substitute a device name or receiver identifier.
  const deviceId = normalizeTraccarDeviceId(environment.TRACCAR_DEVICE_ID);
  const credentialsConfigured =
    authMode === "basic" ? Boolean(username && password) : Boolean(apiToken);
  const traccarConfigured = Boolean(baseUrl && deviceId && credentialsConfigured);
  const traccarConfigurationStarted = Boolean(
    baseUrl
      || deviceId
      || apiToken
      || username
      || password
      || optionalString(environment.TRACCAR_AUTH_MODE),
  );
  const verificationAdapter = normalizeAdapter(
    environment.VERIFICATION_ADAPTER,
    isProduction,
    traccarConfigured,
    traccarConfigurationStarted,
  );
  const routeConfig = Object.freeze(
    Object.fromEntries(
      Object.entries({
        maxAllowedSpeedMph: optionalNumberInRange(
          environment.TRACCAR_MAX_HIKING_SPEED_MPH,
          "TRACCAR_MAX_HIKING_SPEED_MPH",
          1,
          30,
        ),
        maxAccuracyMeters: optionalNumberInRange(
          environment.TRACCAR_MAX_ACCURACY_METERS,
          "TRACCAR_MAX_ACCURACY_METERS",
          1,
          10_000,
        ),
        maxJumpDistanceMiles: optionalNumberInRange(
          environment.TRACCAR_MAX_JUMP_MILES,
          "TRACCAR_MAX_JUMP_MILES",
          0.01,
          100,
        ),
      }).filter(([, value]) => value !== undefined),
    ),
  );

  return Object.freeze({
    environment: nodeEnvironment,
    isProduction,
    host,
    port: integerInRange(environment.PORT, DEFAULT_PORT, 1, 65_535),
    verificationAdapter,
    allowMockVerification: !isProduction,
    traccar: Object.freeze({
      baseUrl,
      deviceId,
      authMode,
      apiToken,
      username,
      password,
      configured: traccarConfigured,
      routeConfig,
      requestTimeoutMs: integerInRange(
        environment.TRACCAR_REQUEST_TIMEOUT_MS,
        DEFAULT_TRACCAR_TIMEOUT_MS,
        1_000,
        60_000,
      ),
      allowInsecureHttp,
    }),
    privateGatewayConfirmed,
    // Kept server-side for future geofence matching. Never expose this value.
    homeGeofenceId: optionalString(environment.HOME_GEOFENCE_ID),
    instagram: Object.freeze({
      clientId: optionalString(environment.INSTAGRAM_CLIENT_ID),
      clientSecret: optionalString(environment.INSTAGRAM_CLIENT_SECRET),
      redirectUri: optionalString(environment.INSTAGRAM_REDIRECT_URI),
    }),
  });
}
