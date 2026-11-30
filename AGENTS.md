# Cloudflare Workers development rules

## Outbound HTTP requests

- Call the native Fetch API as `globalThis.fetch(url, init)` (or direct `fetch(url, init)`). Do not detach native methods into variables or pass them as callbacks without a receiver-preserving wrapper. Cloudflare Workers can throw Illegal invocation.
- For authenticated outbound requests, use `redirect: "manual"` and explicitly reject 3xx. Do not use `follow` (credentials could reach another origin), or rely on the newer `error` mode with older compatibility dates.
- Set an explicit timeout; distinguish HTTP rejection, timeout, runtime invocation errors, and transport failures.
- Log safe error categories and HTTP status only. Do not log full URLs, authorization headers, raw errors, mail addresses, or contents in application messages.
- Keep regression tests for native method receiver, redirects, and sanitized failure classification. Node mocks and Wrangler dry-run alone do not establish Workers runtime compatibility: verify a real email delivery after deployment.
- Preserve runtime secrets and existing email routing configuration during deployments.

References:
- https://developers.cloudflare.com/workers/runtime-apis/request/
- https://developers.cloudflare.com/workers/observability/errors/
