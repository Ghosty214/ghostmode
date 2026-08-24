import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, extname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { verifyBestTraccarActivity } from "../verification/traccarVerifier.js";
import { WEEKLY_HIKE_QUEST } from "../verification/quests.js";
import { loadConfig } from "./config.js";
import { createInstagramAdapter } from "./instagramAdapter.js";
import { createMockTraccarVerification } from "./mockTraccar.js";
import {
  createTraccarClient,
  TraccarConfigurationError,
  TraccarRequestError,
} from "./traccarClient.js";

const SERVER_DIRECTORY = dirname(fileURLToPath(import.meta.url));
const STATIC_ROOT = resolve(SERVER_DIRECTORY, "..");
const MAX_ACTIVITY_WINDOW_MS = 7 * 24 * 60 * 60 * 1_000;
const CONTENT_TYPES = Object.freeze({
  ".css": "text/css; charset=utf-8",
  ".gif": "image/gif",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml; charset=utf-8",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
});
const BLOCKED_STATIC_SEGMENTS = new Set([
  ".agents",
  ".codex",
  ".git",
  "node_modules",
  "server",
  "tests",
]);

function isBlockedStaticSegment(segment) {
  const normalized = segment.toLowerCase();
  return normalized.startsWith(".")
    || normalized.startsWith(".env")
    || BLOCKED_STATIC_SEGMENTS.has(normalized);
}

function securityHeaders(contentType) {
  return {
    "Cache-Control": "no-store",
    "Content-Security-Policy":
      "default-src 'self'; connect-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    "Content-Type": contentType,
    "Cross-Origin-Resource-Policy": "same-origin",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
  };
}

function sendJson(response, statusCode, body) {
  const payload = JSON.stringify(body);
  response.writeHead(statusCode, {
    ...securityHeaders("application/json; charset=utf-8"),
    "Content-Length": Buffer.byteLength(payload),
  });
  response.end(payload);
}

function sendApiError(response, statusCode, code, message) {
  sendJson(response, statusCode, { error: { code, message } });
}

function requestHostIsAllowed(request, config) {
  if (config.privateGatewayConfirmed) return true;
  const hostHeader = request.headers.host;
  if (typeof hostHeader !== "string" || /[@/\\\s]/.test(hostHeader)) return false;

  try {
    const hostname = new URL(`http://${hostHeader}`).hostname.toLowerCase();
    return hostname === "localhost"
      || hostname === "127.0.0.1"
      || hostname === "[::1]"
      || hostname === "::1";
  } catch {
    return false;
  }
}

function parseIsoDate(value, name) {
  if (!value) return null;
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(
      value,
    )
  ) {
    throw new TypeError(`${name} must be a valid ISO-8601 timestamp`);
  }
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) {
    throw new TypeError(`${name} must be a valid ISO-8601 timestamp`);
  }
  return new Date(timestamp);
}

function resolveActivityWindow(searchParams, now = new Date()) {
  const requestedFrom = parseIsoDate(searchParams.get("from"), "from");
  const requestedTo = parseIsoDate(searchParams.get("to"), "to");

  if (Boolean(requestedFrom) !== Boolean(requestedTo)) {
    throw new TypeError("from and to must be supplied together");
  }

  const to = requestedTo ?? now;
  const from = requestedFrom ?? new Date(to.getTime() - MAX_ACTIVITY_WINDOW_MS);

  if (from.getTime() >= to.getTime()) {
    throw new TypeError("from must be earlier than to");
  }
  if (to.getTime() - from.getTime() > MAX_ACTIVITY_WINDOW_MS) {
    throw new TypeError("verification windows cannot exceed seven days");
  }
  if (to.getTime() > now.getTime() + 5 * 60 * 1_000) {
    throw new TypeError("to cannot be in the future");
  }

  return { from: from.toISOString(), to: to.toISOString() };
}

function publicVerificationSummary(result, simulated = false) {
  const missingData = Array.isArray(result.evidence?.missingData)
    ? result.evidence.missingData.filter((item) =>
        ["timestamps", "accuracy", "speed"].includes(item),
      )
    : [];
  const routeValid = result.evidence?.routeValid ?? result.evidence?.gpsRouteValid;

  return {
    questId: result.questId,
    source: "traccar-mark3",
    verificationType: result.verificationType,
    verificationSource: result.verificationSource,
    device: result.device ?? "mark3",
    verificationStatus: result.verificationStatus,
    status: result.status ?? result.verificationStatus,
    activityDetected: Boolean(result.activityDetected),
    confidence: result.confidence,
    verified: Boolean(result.verified),
    verifiedAt: result.verifiedAt ?? null,
    simulated: Boolean(simulated || result.simulated || result.evidence?.simulated),
    evidence: {
      distanceMiles: result.evidence?.distanceMiles ?? 0,
      durationMinutes: result.evidence?.durationMinutes ?? 0,
      gpsPointCount: result.evidence?.gpsPointCount ?? 0,
      distanceRequirementMet: Boolean(result.evidence?.distanceRequirementMet),
      durationRequirementMet: Boolean(result.evidence?.durationRequirementMet),
      sampleRequirementMet: Boolean(result.evidence?.sampleRequirementMet),
      routeValid: Boolean(routeValid),
      gpsRouteValid: Boolean(routeValid),
      movementValid: Boolean(result.evidence?.movementValid),
      plausibleSpeed:
        result.evidence?.plausibleSpeed == null
          ? null
          : Boolean(result.evidence.plausibleSpeed),
      accuracyAcceptable:
        result.evidence?.accuracyAcceptable == null
          ? null
          : Boolean(result.evidence.accuracyAcceptable),
      averageAccuracyMeters: result.evidence?.averageAccuracyMeters ?? null,
      teleportJumpDetected: Boolean(result.evidence?.teleportJumpDetected),
      invalidPointCount: result.evidence?.invalidPointCount ?? 0,
      acceptedSegmentCount: result.evidence?.acceptedSegmentCount ?? 0,
      rejectedSegmentCount: result.evidence?.rejectedSegmentCount ?? 0,
      vehicleSegmentCount: result.evidence?.vehicleSegmentCount ?? 0,
      teleportJumpCount: result.evidence?.teleportJumpCount ?? 0,
      missingData,
      missingDataCount: missingData.length,
      simulated: Boolean(simulated || result.evidence?.simulated),
    },
  };
}

async function handleVerificationActivity(requestUrl, response, services) {
  const questId = requestUrl.searchParams.get("questId");
  if (questId !== WEEKLY_HIKE_QUEST.id) {
    sendApiError(response, 404, "QUEST_NOT_FOUND", "Unknown verification quest");
    return;
  }

  let window;
  try {
    window = resolveActivityWindow(requestUrl.searchParams);
  } catch (error) {
    sendApiError(response, 400, "INVALID_ACTIVITY_WINDOW", error.message);
    return;
  }

  if (services.config.verificationAdapter === "mock") {
    if (!services.config.allowMockVerification) {
      sendApiError(
        response,
        503,
        "MOCK_DISABLED",
        "Simulated verification is disabled in production",
      );
      return;
    }

    const result = createMockTraccarVerification(WEEKLY_HIKE_QUEST, window.to);
    sendJson(response, 200, publicVerificationSummary(result, true));
    return;
  }

  if (!services.config.traccar.configured) {
    sendApiError(
      response,
      503,
      "TRACCAR_NOT_CONFIGURED",
      "Mark3 / Traccar verification is not configured",
    );
    return;
  }

  try {
    // Raw positions exist only for this request and are immediately reduced by
    // the shared verifier. They are never logged, persisted, or returned.
    const positions = await services.traccar.fetchPositions(window);
    const result = verifyBestTraccarActivity(WEEKLY_HIKE_QUEST, positions, {
      verifiedAt: new Date().toISOString(),
      simulated: false,
      routeConfig: services.config.traccar.routeConfig,
    });
    sendJson(response, 200, publicVerificationSummary(result));
  } catch (error) {
    if (error instanceof TraccarConfigurationError) {
      sendApiError(response, 503, "TRACCAR_NOT_CONFIGURED", error.message);
      return;
    }
    if (error instanceof TraccarRequestError) {
      sendApiError(response, error.statusCode, "TRACCAR_UNAVAILABLE", error.message);
      return;
    }
    sendApiError(response, 500, "VERIFICATION_FAILED", "Activity verification failed");
  }
}

function integrationStatus(services) {
  const usingMock = services.config.verificationAdapter === "mock";
  const traccarStatus = usingMock
    ? "development_mock"
    : services.config.traccar.configured
      ? "connected"
      : "not_configured";

  return {
    environment: services.config.environment,
    integrations: [
      {
        id: "traccar",
        label: "Mark3 / Traccar",
        deviceLabel: "MARK3",
        status: traccarStatus,
        connected: traccarStatus === "connected",
        simulated: usingMock,
      },
      services.instagram.getStatus(),
      {
        id: "healthkit",
        label: "Health",
        status: "future",
        connected: false,
        simulated: false,
      },
    ],
  };
}

async function serveStatic(requestUrl, request, response) {
  let pathname;
  try {
    pathname = decodeURIComponent(requestUrl.pathname);
  } catch {
    sendApiError(response, 400, "INVALID_PATH", "Invalid request path");
    return;
  }

  if (pathname.includes("\0")) {
    sendApiError(response, 400, "INVALID_PATH", "Invalid request path");
    return;
  }

  const segments = pathname.split("/").filter(Boolean);
  if (
    segments.some(isBlockedStaticSegment)
  ) {
    sendApiError(response, 404, "NOT_FOUND", "Not found");
    return;
  }

  const requestedPath = pathname === "/" ? "/index.html" : pathname;
  const candidate = resolve(STATIC_ROOT, `.${requestedPath}`);
  const candidateRelative = relative(STATIC_ROOT, candidate);
  if (
    candidateRelative.startsWith(`..${sep}`) ||
    candidateRelative === ".." ||
    isAbsolute(candidateRelative)
  ) {
    sendApiError(response, 404, "NOT_FOUND", "Not found");
    return;
  }

  try {
    const fileStat = await stat(candidate);
    if (!fileStat.isFile()) throw new Error("not a file");

    const actualPath = await realpath(candidate);
    const actualRelative = relative(STATIC_ROOT, actualPath);
    if (
      actualRelative.startsWith(`..${sep}`) ||
      actualRelative === ".." ||
      isAbsolute(actualRelative)
    ) {
      throw new Error("outside static root");
    }
    if (actualRelative.split(sep).some(isBlockedStaticSegment)) {
      throw new Error("blocked static path");
    }

    const contentType = CONTENT_TYPES[extname(actualPath).toLowerCase()];
    if (!contentType) {
      sendApiError(response, 404, "NOT_FOUND", "Not found");
      return;
    }

    response.writeHead(200, {
      ...securityHeaders(contentType),
      "Content-Length": fileStat.size,
    });
    if (request.method === "HEAD") {
      response.end();
      return;
    }

    const stream = createReadStream(actualPath);
    stream.on("error", () => response.destroy());
    stream.pipe(response);
  } catch {
    sendApiError(response, 404, "NOT_FOUND", "Not found");
  }
}

export function createGhostModeServer({ environment = process.env, fetchImpl } = {}) {
  const config = loadConfig(environment);
  const services = Object.freeze({
    config,
    instagram: createInstagramAdapter(config.instagram),
    traccar: createTraccarClient(config.traccar, { fetchImpl }),
  });

  return createServer(async (request, response) => {
    const method = request.method ?? "GET";
    if (!requestHostIsAllowed(request, config)) {
      sendApiError(
        response,
        421,
        "UNTRUSTED_HOST",
        "Request host is not allowed for this private service",
      );
      return;
    }
    let requestUrl;
    try {
      requestUrl = new URL(request.url ?? "/", "http://localhost");
    } catch {
      sendApiError(response, 400, "INVALID_URL", "Invalid request URL");
      return;
    }

    if (requestUrl.pathname === "/api/verification/activity") {
      if (method !== "GET") {
        response.setHeader("Allow", "GET");
        sendApiError(response, 405, "METHOD_NOT_ALLOWED", "Only GET is supported");
        return;
      }
      await handleVerificationActivity(requestUrl, response, services);
      return;
    }

    if (requestUrl.pathname === "/api/integrations/status") {
      if (method !== "GET") {
        response.setHeader("Allow", "GET");
        sendApiError(response, 405, "METHOD_NOT_ALLOWED", "Only GET is supported");
        return;
      }
      sendJson(response, 200, integrationStatus(services));
      return;
    }

    if (requestUrl.pathname.startsWith("/api/")) {
      sendApiError(response, 404, "API_NOT_FOUND", "API route not found");
      return;
    }

    if (!["GET", "HEAD"].includes(method)) {
      response.setHeader("Allow", "GET, HEAD");
      sendApiError(response, 405, "METHOD_NOT_ALLOWED", "Only GET and HEAD are supported");
      return;
    }

    await serveStatic(requestUrl, request, response);
  });
}

function isMainModule() {
  if (!process.argv[1]) return false;
  return resolve(process.argv[1]) === fileURLToPath(import.meta.url);
}

if (isMainModule()) {
  let config;
  try {
    config = loadConfig();
  } catch (error) {
    process.stderr.write(`GhostMode configuration error: ${error.message}\n`);
    process.exitCode = 1;
  }

  if (config) {
    const server = createGhostModeServer();
    server.listen(config.port, config.host, () => {
      const adapterLabel = config.verificationAdapter === "mock"
        ? "development simulator"
        : config.traccar.configured
          ? "Traccar"
          : "Traccar disabled";
      process.stdout.write(
        `GhostMode listening on http://${config.host}:${config.port} (${adapterLabel})\n`,
      );
    });
  }
}
