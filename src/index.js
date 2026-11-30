import PostalMime from "postal-mime";

const MAX_PLATFORM_BYTES = 25 * 1024 * 1024;

function integer(value, fallback, min, max) {
  const n = value === undefined ? fallback : Number(value);
  if (!Number.isSafeInteger(n) || n < min || n > max) {
    throw new Error("Invalid numeric configuration");
  }
  return n;
}

export function config(env) {
  let url;
  try { url = new URL(env.WEBHOOK_URL); } catch { throw new Error("Invalid WEBHOOK_URL"); }
  if (url.protocol !== "https:" || url.username || url.password || url.hash) {
    throw new Error("WEBHOOK_URL must be an HTTPS URL without credentials or fragment");
  }
  const token = env.WEBHOOK_TOKEN;
  if (typeof token !== "string" || !/^[\x21-\x7e]+$/.test(token)) {
    throw new Error("Missing or invalid WEBHOOK_TOKEN");
  }
  const mode = env.PAYLOAD_MODE ?? "parsed";
  if (!["parsed", "raw", "both"].includes(mode)) throw new Error("Invalid PAYLOAD_MODE");
  return {
    url: url.href, token, mode,
    timeout: integer(env.WEBHOOK_TIMEOUT_MS, 20000, 100, 60000),
    maxBytes: integer(env.MAX_EMAIL_BYTES, 8388608, 1, MAX_PLATFORM_BYTES)
  };
}

export function toBase64(bytes) {
  const view = new Uint8Array(bytes);
  const chunk = 24576;
  let output = "";
  for (let i = 0; i < view.length; i += chunk) {
    output += btoa(String.fromCharCode(...view.subarray(i, i + chunk)));
  }
  return output;
}

async function readBounded(stream, maxBytes) {
  const reader = stream.getReader();
  let size = 0;
  const chunks = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error("Email exceeds configured size limit");
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

// Use a receiver-preserving wrapper: Workers native fetch is not a detached function.
function workerFetch(url, init) {
  return globalThis.fetch(url, init);
}

// Never log raw errors: fetch errors can contain a webhook URL or other secrets.
function requestFailure(error, signal) {
  if (signal?.aborted || error?.name === "TimeoutError" || error?.name === "AbortError") {
    return "Webhook request timed out or was aborted";
  }
  const message = typeof error?.message === "string" ? error.message : "";
  if (/illegal invocation|incorrect this|incompatible receiver/i.test(message)) {
    return "Webhook request failed (runtime invocation error)";
  }
  if (error?.name === "TypeError") {
    return "Webhook request failed (fetch TypeError)";
  }
  return "Webhook request failed (transport error)";
}

export async function relay(email, env, send = workerFetch) {
  const settings = config(env);
  if (!Number.isSafeInteger(email.rawSize) || email.rawSize < 0 || email.rawSize > settings.maxBytes) {
    throw new Error("Email exceeds configured size limit or has invalid size");
  }
  const envelope = { from: email.from, to: email.to };
  const receivedAt = new Date().toISOString();
  const headers = {
    "Authorization": "Bearer " + settings.token,
    "X-Email-From": encodeURIComponent(envelope.from),
    "X-Email-To": encodeURIComponent(envelope.to),
    "X-Email-Size": String(email.rawSize),
    "X-Email-Received-At": receivedAt,
    "X-Email-Schema-Version": "1.0",
    "X-Email-Address-Encoding": "percent"
  };
  let body;
  if (settings.mode === "raw") {
    headers["Content-Type"] = "message/rfc822";
    body = email.raw;
  } else {
    const bytes = await readBounded(email.raw, settings.maxBytes);
    let parsed;
    try {
      parsed = await PostalMime.parse(bytes, {
        attachmentEncoding: "base64",
        forceRfc822Attachments: true
      });
    } catch { throw new Error("Email MIME parsing failed"); }
    const message = {
      ...parsed,
      messageId: parsed.messageId ?? null,
      from: parsed.from ?? null,
      to: parsed.to ?? [],
      cc: parsed.cc ?? [],
      bcc: parsed.bcc ?? [],
      replyTo: parsed.replyTo ?? [],
      subject: parsed.subject ?? null,
      date: parsed.date ?? null,
      text: parsed.text ?? null,
      html: parsed.html ?? null,
      headers: parsed.headers ?? [],
      attachments: (parsed.attachments ?? []).map(attachment => ({
        ...attachment,
        encoding: "base64"
      }))
    };
    const payload = { schemaVersion: "1.0", receivedAt, envelope, rawSize: email.rawSize, message };
    if (settings.mode === "both") payload.raw = { encoding: "base64", content: toBase64(bytes) };
    headers["Content-Type"] = "application/json; charset=utf-8";
    body = JSON.stringify(payload);
  }
  let response;
  let signal;
  try {
    signal = AbortSignal.timeout(settings.timeout);
    // manual is compatible with Workers and never forwards credentials to redirects.
    response = await send(settings.url, {
      method: "POST", headers, body, redirect: "manual", signal
    });
  } catch (error) {
    throw new Error(requestFailure(error, signal));
  }
  if (response.body) await response.body.cancel().catch(() => {});
  if (response.status >= 300 && response.status < 400) {
    throw new Error("Webhook redirect refused (HTTP " + response.status + ")");
  }
  if (!response.ok) throw new Error("Webhook returned HTTP " + response.status);
}

export default {
  async email(message, env) {
    await relay(message, env);
    console.log("Email relay accepted by webhook");
  }
};
