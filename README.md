# Email Webhook Relay

A standalone, open-source Cloudflare Email Worker that relays inbound email to any HTTPS webhook. It performs protocol conversion only: no database, HTTP endpoint, vendor-specific downstream integration, or business logic.

[中文说明](README.zh-CN.md)

## Features

- One Worker can serve multiple Email Routing domains in the same Cloudflare account.
- Decoded subject, addresses, text, HTML, headers and Base64 attachments via PostalMime.
- Three payload modes: parsed JSON (default), original MIME, or both.
- Preserves SMTP envelope addresses separately from visible message headers.
- Bearer authentication, HTTPS only, no redirects, bounded input size and request timeout.
- No email body, recipient, webhook URL or token in application log messages.

## Deploy from Git

Fork or use your own copy of this repository. In Cloudflare **Workers & Pages**, create a Worker by connecting your Git repository. Use:

| Setting | Value |
| --- | --- |
| Worker name | `email-webhook-relay` |
| Production branch | `main` |
| Root directory | `/` |
| Build command | `npm run build` |
| Deploy command | `npx wrangler deploy` |
| Preview command | `npx wrangler preview` |
| Non-production branch builds | Optional (off if previews are not needed) |
| Node.js | 22 (set build variable NODE_VERSION=22 if necessary) |

Workers Builds installs dependencies, runs the project's build script (unit tests and a Wrangler dry-run bundle), and deploys automatically on pushes to the production branch. If preview builds are enabled, the default Preview command is used instead of production deployment; it does not change production Email Routing. No external CI workflow or deployment credentials in Git are required. See [Git integration](https://developers.cloudflare.com/workers/ci-cd/builds/git-integration/).

After the first deployment, set **runtime** variables/secrets in Worker Settings > Variables and Secrets (not build variables). Then enable Email Routing for each desired domain and set selected addresses or catch-all rules to **Send to a Worker**, selecting this Worker. Do not enable catch-all unless you intend to relay all unmatched mail. Existing unrelated mail routes need not change.

## Configuration

| Name | Type | Default |
| --- | --- | --- |
| WEBHOOK_URL | Secret, required | HTTPS destination |
| WEBHOOK_TOKEN | Secret, required | Shared bearer token |
| PAYLOAD_MODE | Text | parsed |
| WEBHOOK_TIMEOUT_MS | Text | 20000 (100–60000) |
| MAX_EMAIL_BYTES | Text | 8388608 (8 MiB; up to 26214400) |

Use a strong random token and verify it at the receiver. Keep secrets out of Git. Runtime variables persist across deployments using keep_vars.

## Webhook contract (v1)

Every delivery is an HTTP POST, with Authorization: Bearer <token>, X-Email-From and X-Email-To (percent-encoded SMTP envelope addresses; decode with decodeURIComponent), X-Email-Size (original byte count), X-Email-Received-At (UTC ISO 8601), X-Email-Schema-Version and X-Email-Address-Encoding.

- **parsed**: application/json; UTF-8, decoded email and attachments.
- **raw**: message/rfc822, original bytes as supplied to the Worker, no JSON.
- **both**: parsed JSON plus raw.encoding = "base64" and raw.content containing the original MIME bytes.

Example parsed JSON (abridged):

```json
{
  "schemaVersion": "1.0",
  "receivedAt": "2026-01-01T12:00:00.000Z",
  "envelope": {"from": "sender@example.com", "to": "inbox@example.net"},
  "rawSize": 1024,
  "message": {
    "messageId": "<example@example.com>",
    "from": {"name": "Sender", "address": "sender@example.com"},
    "to": [{"address": "inbox@example.net"}],
    "cc": [],
    "bcc": [],
    "replyTo": [],
    "subject": "Example",
    "date": "2026-01-01T12:00:00.000Z",
    "text": "Hello",
    "html": "<p>Hello</p>",
    "headers": [{"key": "subject", "value": "Example"}],
    "attachments": [{
      "filename": "sample.bin",
      "mimeType": "application/octet-stream",
      "encoding": "base64",
      "content": "AAH/"
    }]
  }
}
```

Addresses may include groups; optional fields may be null or absent. Additional parser properties (including inline attachment metadata) are retained. Treat all message content and headers as untrusted. The parsed representation is not byte-identical; use raw or both for fidelity.

## Operational limits

Only 2xx responses are considered accepted. Non-2xx responses, timeouts and parsing failures throw; there is no durable queue, application retry or guaranteed redelivery. Receivers should handle duplicate deliveries and acknowledge only after durable acceptance if required. No emails are stored by this Worker. The 8 MiB default is a conservative input cap for memory use; parsed JSON and especially both mode can expand the request. Larger values require testing against Worker CPU/memory and receiver limits. Cloudflare may reject messages independently (25 MiB inbound limit). Do not use this as a guaranteed-delivery archive without additional infrastructure.

## Local development / alternative CLI deployment

```sh
npm install
npm test
npm run build
npx wrangler login
npm run deploy
npx wrangler secret put WEBHOOK_URL
npx wrangler secret put WEBHOOK_TOKEN
```

Use a local .dev.vars file for development (see .dev.vars.example). The Worker has only an email handler and no public HTTP route. License: MIT.
