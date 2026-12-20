import { test } from "node:test"
import assert from "node:assert/strict"
import { onProvider, onRequest, _internal } from "../image-slim.middleware.js"

const { options, providerBudget, originHost } = _internal

const img = (n) => "data:image/png;base64," + Buffer.alloc(n, 65).toString("base64")

function chatBody() {
  return {
    model: "devin/swe-2-1",
    messages: [
      { role: "user", content: [{ type: "text", text: "first" }, { type: "image_url", image_url: { url: img(600) } }] },
      { role: "assistant", content: "ok" },
      { role: "user", content: [{ type: "text", text: "second" }, { type: "image_url", image_url: { url: img(40) } }] },
    ],
  }
}

function audioBody() {
  return {
    input: [
      { type: "message", role: "user", content: [{ type: "input_text", text: "old" }, { type: "input_audio", audio_url: "data:audio/wav;base64,AAAA" }] },
      { type: "message", role: "assistant", content: [{ type: "output_text", text: "ok" }] },
      { type: "message", role: "user", content: [{ type: "input_text", text: "new" }] },
    ],
  }
}

test("provider budgets replace the old agent-based options", () => {
  const o = options({})
  assert.deepEqual(o.provider_budgets, { openai: 70000000, codex: 70000000, devin: 10485760 })
  assert.equal(o.request_budget_bytes, undefined)
  assert.equal(o.dsh_budget_bytes, undefined)
  assert.equal(o.agents, undefined)
  assert.equal(o.models, undefined)
  assert.deepEqual(options({ provider_budgets: { devin: 1000 } }).provider_budgets, { devin: 1000 })
})

test("providerBudget matches provider id, origin host, origin and default", () => {
  const budgets = { devin: 10, "api.openai.com": 20, default: 30 }
  assert.equal(providerBudget(budgets, { id: "devin" }), 10)
  assert.equal(providerBudget(budgets, { id: "Devin" }), 10)
  assert.equal(providerBudget(budgets, { id: "alias", origin: "https://api.openai.com/" }), 20)
  assert.equal(providerBudget(budgets, { id: "other" }), 30)
  assert.equal(providerBudget({}, { id: "other" }), 0)
  assert.equal(originHost("https://api.openai.com:443/v1"), "api.openai.com")
})

test("onProvider trims historical images to fit the provider budget and keeps current ones", () => {
  const body = chatBody()
  const result = onProvider(body, { protocol: "chat", provider: { id: "devin", name: "Devin" }, options: { provider_budgets: { devin: 1000 }, log: false } })
  assert.equal(result, body)
  assert.equal(body.messages[0].content[1].type, "text")
  assert.match(body.messages[0].content[1].text, /image left out/)
  assert.equal(body.messages[2].content[1].image_url.url, img(40))
})

test("onProvider leaves requests alone when under budget or provider unmapped", () => {
  const under = chatBody()
  const original = structuredClone(under)
  assert.equal(onProvider(under, { protocol: "chat", provider: { id: "devin" }, options: { provider_budgets: { devin: 1000000 }, log: false } }), undefined)
  assert.deepEqual(under, original)

  const unmapped = chatBody()
  assert.equal(onProvider(unmapped, { protocol: "chat", provider: { id: "workbuddy" }, options: { provider_budgets: { devin: 1000 }, log: false } }), undefined)
  assert.deepEqual(unmapped, original)
})

test("onProvider matches origin host and default budgets", () => {
  const byHost = chatBody()
  onProvider(byHost, { protocol: "chat", provider: { id: "custom", origin: "https://api.openai.com" }, options: { provider_budgets: { "api.openai.com": 1000 }, log: false } })
  assert.equal(byHost.messages[0].content[1].type, "text")

  const byDefault = chatBody()
  onProvider(byDefault, { protocol: "chat", provider: { id: "custom" }, options: { provider_budgets: { default: 1000 }, log: false } })
  assert.equal(byDefault.messages[0].content[1].type, "text")
})

test("onProvider works for Anthropic base64 images that only have a text setter", () => {
  const body = {
    messages: [
      { role: "user", content: [{ type: "text", text: "old" }, { type: "image", source: { type: "base64", media_type: "image/png", data: Buffer.alloc(600, 65).toString("base64") } }] },
      { role: "assistant", content: [{ type: "text", text: "ok" }] },
      { role: "user", content: [{ type: "text", text: "new" }] },
    ],
  }
  const result = onProvider(body, { protocol: "anthropic", provider: { id: "anthropic" }, options: { provider_budgets: { anthropic: 1000 }, log: false } })
  assert.equal(result, body)
  assert.equal(body.messages[0].content[1].type, "text")
  assert.match(body.messages[0].content[1].text, /image left out/)
})

test("onRequest slims any agent when images pass trigger_bytes", () => {
  const body = chatBody()
  const result = onRequest(body, { agent: "some-agent", protocol: "chat", options: { trigger_bytes: 100, min_bytes: 0, keep_last: 0, log: false } })
  assert.equal(result, body)
  assert.equal(body.messages[0].content[1].type, "text")
  assert.equal(body.messages[2].content[1].image_url.url, img(40))
})

test("onRequest omits historical audio for responses requests without an agent match", () => {
  const body = audioBody()
  const result = onRequest(body, { agent: "some-agent", protocol: "responses", model: "some-model", options: { log: false } })
  assert.equal(result, body)
  assert.equal(body.input[0].content[1].type, "input_text")
  assert.match(body.input[0].content[1].text, /omitted raw audio/)
})
