import test from "node:test";
import assert from "node:assert/strict";
import { relay, config, toBase64 } from "../src/index.js";

const raw = [
  "From: Alice <alice@example.com>",
  "To: Visible <visible@example.net>",
  "Subject: =?UTF-8?B?5rWL6K+V?=",
  "Message-ID: <test@example.com>",
  "MIME-Version: 1.0",
  'Content-Type: multipart/mixed; boundary="outer"',
  "", "--outer",
  'Content-Type: multipart/alternative; boundary="inner"',
  "", "--inner", "Content-Type: text/plain; charset=utf-8", "", "Hello",
  "--inner", "Content-Type: text/html; charset=utf-8", "", "<p>Hello</p>",
  "--inner--", "--outer", "Content-Type: application/octet-stream",
  'Content-Disposition: attachment; filename="sample.bin"',
  "Content-Transfer-Encoding: base64", "", "AAH/", "--outer--", ""
].join("\r\n");
const bytes = new TextEncoder().encode(raw);
const env = { WEBHOOK_URL: "https://receiver.example.com/email", WEBHOOK_TOKEN: "test-token" };
function email() {
  return {
    from: "alice@example.com", to: "actual@example.net", rawSize: bytes.length,
    raw: new Response(bytes).body
  };
}

test("parsed mode decodes MIME and preserves the SMTP envelope", async () => {
  await relay(email(), env, async (url, init) => {
    assert.equal(url, env.WEBHOOK_URL);
    assert.equal(init.method, "POST");
    assert.equal(init.headers.Authorization, "Bearer test-token");
    assert.equal(init.redirect, "manual");
    const p = JSON.parse(init.body);
    assert.equal(p.schemaVersion, "1.0");
    assert.equal(p.envelope.to, "actual@example.net");
    assert.equal(p.message.to[0].address, "visible@example.net");
    assert.equal(p.message.subject, "测试");
    assert.match(p.message.text, /Hello/);
    assert.match(p.message.html, /<p>Hello<\/p>/);
    assert.equal(p.message.attachments[0].content, "AAH/");
    assert.equal(p.message.attachments[0].encoding, "base64");
    assert.equal(p.raw, undefined);
    return new Response(null, { status: 204 });
  });
});
test("both mode includes exact original bytes", async () => {
  await relay(email(), { ...env, PAYLOAD_MODE: "both" }, async (_, init) => {
    assert.deepEqual(Buffer.from(JSON.parse(init.body).raw.content, "base64"), Buffer.from(bytes));
    return new Response(null, { status: 200 });
  });
});
test("raw mode streams exact MIME and sends envelope metadata", async () => {
  await relay(email(), { ...env, PAYLOAD_MODE: "raw" }, async (_, init) => {
    assert.equal(init.headers["Content-Type"], "message/rfc822");
    assert.equal(decodeURIComponent(init.headers["X-Email-To"]), "actual@example.net");
    assert.deepEqual(Buffer.from(await new Response(init.body).arrayBuffer()), Buffer.from(bytes));
    return new Response(null, { status: 204 });
  });
});
test("webhook errors are not treated as success", async () => {
  await assert.rejects(relay(email(), env, async () => new Response(null, { status: 503 })), /HTTP 503/);
  await assert.rejects(relay(email(), env, async () => { throw new Error("private url"); }), /^Error: Webhook request failed \(transport error\)$/);
});
test("invalid settings and oversized mail fail before dispatch", async () => {
  for (const bad of [
    { WEBHOOK_URL: "http://example.com" }, { WEBHOOK_TOKEN: "" },
    { PAYLOAD_MODE: "unknown" }, { WEBHOOK_TIMEOUT_MS: "0" }
  ]) assert.throws(() => config({ ...env, ...bad }));
  await assert.rejects(relay(email(), { ...env, MAX_EMAIL_BYTES: "1" }, () => assert.fail("unexpected dispatch")), /size limit/);
});
test("base64 preserves bytes across chunk boundaries", () => {
  const input = Uint8Array.from({ length: 50001 }, (_, i) => i % 256);
  assert.equal(toBase64(input), Buffer.from(input).toString("base64"));
});

test("default fetch preserves native receiver and uses manual redirect", async (t) => {
  t.mock.method(globalThis, "fetch", async function (url, init) {
    assert.equal(this, globalThis);
    assert.equal(url, env.WEBHOOK_URL);
    assert.equal(init.redirect, "manual");
    assert.equal(init.headers.Authorization, "Bearer test-token");
    assert.equal(init.signal.aborted, false);
    return new Response(null, { status: 204 });
  });
  await relay(email(), env);
  assert.equal(globalThis.fetch.mock.callCount(), 1);
});

test("redirects are rejected without following or exposing location", async () => {
  for (const status of [301, 302, 303, 307, 308]) {
    let calls = 0;
    await assert.rejects(relay(email(), env, async (_, init) => {
      calls++;
      assert.equal(init.redirect, "manual");
      return new Response(null, { status, headers: { Location: "https://private.example/secret" } });
    }), { message: "Webhook redirect refused (HTTP " + status + ")" });
    assert.equal(calls, 1);
  }
});

test("transport errors are categorized without leaking credentials", async () => {
  for (const [error, message] of [
    [new TypeError("Illegal invocation: private URL"), "Webhook request failed (runtime invocation error)"],
    [new TypeError("secret webhook URL"), "Webhook request failed (fetch TypeError)"],
    [new DOMException("private URL", "TimeoutError"), "Webhook request timed out or was aborted"],
    [new DOMException("private URL", "AbortError"), "Webhook request timed out or was aborted"]
  ]) {
    await assert.rejects(relay(email(), env, async () => { throw error; }), { message });
  }
});
