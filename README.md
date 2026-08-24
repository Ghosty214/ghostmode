# GhostMode

GhostMode is a local-first personal progression dashboard with proof-based quest verification. The existing leveling, daily quests, physical progression, recovery, rewards, schedules, and post queue remain browser-local. Optional outdoor verification is isolated behind a private server boundary so Traccar credentials never reach frontend JavaScript.

## Architecture

Optional Traccar path, disabled by default:

```text
Mark3 -> Traccar -> private GhostMode verification API -> summary-only UI state
```

When that path is explicitly enabled, the browser calls `GET /api/verification/activity?questId=weekly-hike`. The API retrieves the applicable Traccar positions, evaluates them in memory, and returns only summary evidence such as distance, duration, sample count, route validity, movement validity, confidence, and verification status. It does not return or persist the route points.

Instagram support is an adapter contract for a future OAuth and publishing flow. It never asks for an Instagram password and does not simulate a successful publication or media ID.

## Run locally with the explicit simulator

Node.js 20 or newer is required. There are no third-party runtime dependencies.

```sh
npm run dev
```

Open `http://localhost:4173`. Development defaults to the mock verification adapter only when no live Traccar configuration has been started, and it labels every simulated result. The simulator produces a synthetic Mark3 hike so the complete verification and idempotent XP flow can be tested without live credentials. An incomplete live configuration fails closed instead of falling back to simulated verification.

Run checks with:

```sh
npm test
npm run build
```

## Traccar is intentionally disabled

GhostMode ships without a Traccar server URL, device ID, or credentials. Leave all `TRACCAR_*` values blank to keep it off. In this state GhostMode performs no Traccar requests: development uses only the clearly labeled simulator, and production reports the integration as not configured and fails closed without awarding verified XP.

The server-side adapter remains available for a future private opt-in. To enable it later, copy `.env.example` to an ignored `.env`, provide values privately, then run:

```sh
node --env-file=.env server/index.js
```

Set `VERIFICATION_ADAPTER` to `traccar`. Authentication is selected with `TRACCAR_AUTH_MODE`; supported server-side modes are bearer token and HTTP Basic. All credentials stay in the server process. `HOME_GEOFENCE_ID` is an opaque private identifier; the interface displays only `HOME`.

`TRACCAR_DEVICE_ID` accepts only a positive numeric Traccar server device ID. A device name, client identifier, receiver port, or guessed value is not a valid substitute. Any incomplete live configuration reports `TRACCAR_NOT_CONFIGURED` and makes no upstream request; it never silently falls back to simulated verification.

For production, use:

```sh
npm start
```

Production refuses the mock adapter. The included Node service binds to loopback by default and must never be exposed directly to the public internet. Put it behind an authenticated, same-origin private gateway that authorizes the user and enforces the external host/origin before proxying `/api/*`. Any non-loopback bind fails closed unless `GHOSTMODE_PRIVATE_GATEWAY_CONFIRMED` is explicitly enabled to acknowledge that gateway is in place. The flag is not authentication by itself.

A static-only deployment can still serve the dashboard, but automated verification requires routing `/api/*` through that protected gateway (or an equivalent authenticated serverless wrapper). If the API is unavailable, GhostMode reports that state and does not silently award verified XP.

## Verification behavior

The shared engine supports `traccar`, `instagram`, `healthkit`, `photo`, `steam`, and `manual` source types, with `pending`, `verifying`, `verified`, `likely_verified`, `manual_review`, `failed`, and `self_verified` states.

The current weekly hike verifier separates the bounded history into contiguous walking-speed candidates, then checks the strongest candidate using sequential Haversine distance, active elapsed time, GPS sample count, supplied accuracy, continuity, realistic speed, and impossible jumps. Driving and offline gaps cannot be combined into hike distance. Confidence is an internal 0–100 validation score, not scientific certainty:

- 90–100: verified
- 70–89: likely verified
- 0–69: manual review

Only a fully verified result automatically awards the hike reward. Each quest instance receives a stable award ID stored in the existing `ghostmode-v1` browser state, preventing refreshes or repeated checks from awarding XP twice. Likely or inconclusive results require review.

## Privacy boundary

- Do not put secrets, an address, coordinates, route exports, or OAuth tokens in the repository or browser storage.
- `.env` and variant secret files are ignored; `.env.example` contains names only.
- Raw Traccar position arrays live only for the duration of a verification request.
- GhostMode stores summary verification evidence, never full route history.
- Browser GPS is not used for quest verification or trail eligibility; HOME eligibility remains behind the server boundary.
- Non-loopback Traccar transport requires HTTPS. `TRACCAR_ALLOW_INSECURE_HTTP` is an explicit risk acknowledgement intended only for a trusted private network.

## Deployment notes

The repository remains static-host friendly for its UI. When using GitHub Pages, Cloudflare Pages, Netlify, or Vercel, configure an authenticated private server or serverless function for `/api/verification/activity` and `/api/integrations/status`. Never add Traccar or Instagram secrets to client-exposed environment variables, and never publish the Node API port without an authentication gateway.
