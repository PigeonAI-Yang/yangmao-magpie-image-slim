import { test } from "node:test"
import assert from "node:assert/strict"
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, dirname, basename, resolve } from "node:path"
import { createHash, randomBytes } from "node:crypto"
import { gunzipSync } from "node:zlib"
import { compactImages, readPolicy, WIRE_LIMIT } from "./image-history.mjs"
import { _internal as devin } from "./index.mjs"

function policy(t, more = {}) {
  const dir = mkdtempSync(join(tmpdir(), "devin-history-test-"))
  t.after(() => {
    assert.equal(dirname(resolve(dir)), resolve(tmpdir()))
    assert.ok(basename(dir).startsWith("devin-history-test-"))
    rmSync(dir, { recursive: true, force: true })
  })
  return { enabled: true, models: ["swe-2"], keep_last: 2, cache_dir: dir, cache_max_bytes: 20 * 1024 * 1024, ...more }
}
const img = (s) => ({ type: "image/png", data: Buffer.from(s).toString("base64") })
const bytesImage = (bytes) => ({ type: "image/png", data: Buffer.from(bytes).toString("base64") })
const result = (s) => ({ role: 4, callID: s, text: "original text " + s, images: [img(s)] })
const assistant = () => ({ role: 2, text: "analysis", calls: [] })
const count = (msgs) => msgs.reduce((n, m) => n + (m.images?.length ?? 0), 0)
function unpack(frame) { return frame[0] & 1 ? gunzipSync(frame.slice(5)) : Buffer.from(frame.slice(5)) }

const summaryPrefix = "Another language model started to solve this problem and produced a summary of its thinking process. You also have access to the state of the tools that were used by that language model. Use this to build on the work that has already been done and avoid duplicating work. Here is the summary produced by the other language model, use the information in this summary to assist with your own analysis:"
const summary = () => ({ role: 1, text: summaryPrefix + "\nEarlier work was summarized." })

test("Codex compaction bounds old images when all assistant turns are gone", (t) => {
  const p = policy(t), msgs = Array.from({ length: 28 }, (_, i) => ({ role: 1, text: `old ${i}`, images: [img(String(i))] }))
  msgs.push(summary(), { role: 1, text: "continue" })
  const original = structuredClone(msgs)
  const r = compactImages(msgs, p)
  assert.equal(r.replaced, 26)
  assert.equal(count(msgs), 2)
  assert.deepEqual(msgs.slice(-4), original.slice(-4))
  for (const cached of r.cached) assert.deepEqual(readFileSync(cached.path), Buffer.from(String(cached.index)))
})

test("compaction preserves the whole new image batch including reread old pixels", (t) => {
  const p = policy(t), current = { role: 1, text: "inspect all three", images: [img("old"), img("new a"), img("new b")] }
  const msgs = [{ role: 1, text: "historical", images: [img("old")] }, summary(), structuredClone(current)]
  compactImages(msgs, p)
  assert.equal(count(msgs), 3)
  assert.deepEqual(msgs.at(-1), current)
})

test("ordinary user-only batches and quoted summaries are not classified as compacted history", (t) => {
  const p = policy(t), msgs = [{ role: 1, images: [img("a"), img("b"), img("c")] }, { role: 1, text: "Quoted text: " + summaryPrefix + "\nexample" }]
  const original = structuredClone(msgs)
  assert.equal(compactImages(msgs, p).replaced, 0)
  assert.deepEqual(msgs, original)
})

test("actual encoder handles Magpie merging historical images and summary into one user message", (t) => {
  const p = policy(t)
  const part = (s) => ({ type: "image_url", image_url: { url: "data:image/png;base64," + img(s).data } })
  const content = Array.from({ length: 28 }, (_, i) => part(`historical ${i}`))
  content.push({ type: "text", text: summary().text }, { type: "text", text: "continue" })
  const chat = { model: "swe-2", messages: [{ role: "user", content }] }
  const original = structuredClone(chat)
  const fields = [...devin.fields(unpack(devin.prepareRequest(chat, "swe-2-max", "offline-test", p)))]
  const encodedMessages = fields.filter((f) => f.num === 3).map((f) => [...devin.fields(f.data)])
  assert.equal(encodedMessages.length, 1)
  assert.equal(encodedMessages[0].filter((f) => f.num === 10).length, 2)
  assert.equal(readdirSync(p.cache_dir).length, 26)
  assert.deepEqual(chat, original)
})

test("a merged user message preserves every image after the summary", (t) => {
  const p = policy(t)
  const part = (s) => ({ type: "image_url", image_url: { url: "data:image/png;base64," + img(s).data } })
  const chat = { model: "swe-2", messages: [{ role: "user", content: [
    part("historical"), { type: "text", text: summary().text }, part("historical"), part("new a"), part("new b"),
  ] }] }
  const msgs = [...devin.fields(unpack(devin.prepareRequest(chat, "swe-2-max", "offline-test", p)))].filter((f) => f.num === 3)
  const images = [...devin.fields(msgs[0].data)].filter((f) => f.num === 10)
    .map((f) => Buffer.from([...devin.fields(f.data)].find((p) => p.num === 1).data).toString())
  assert.deepEqual(images, ["historical", "new a", "new b"].map((s) => img(s).data))
  assert.equal(readdirSync(p.cache_dir).length, 1)
})

test("archives old pixels verbatim, preserving text and every unseen parallel result", (t) => {
  const p = policy(t), msgs = [result("old"), assistant(), result("a"), result("b"), result("c")]
  const original = structuredClone(msgs)
  const r = compactImages(msgs, p)
  assert.equal(count(msgs), 3)
  assert.equal(r.replaced, 1)
  assert.deepEqual(readFileSync(r.cached[0].path), Buffer.from("old"))
  assert.ok(msgs[0].text.startsWith(original[0].text))
  assert.ok(msgs[0].text.includes(JSON.stringify(r.cached[0].path)))
  assert.equal(msgs[0].callID, "old")
  assert.deepEqual(msgs.slice(1), original.slice(1))
})
test("100 inspected pictures are bounded even without another user message", (t) => {
  const msgs = []
  for (let i = 0; i < 100; i++) msgs.push(result(String(i)), assistant())
  const p = policy(t), r = compactImages(msgs, p)
  assert.equal(count(msgs), 2)
  assert.equal(r.replaced, 98)
  assert.equal(readdirSync(p.cache_dir).length, 98)
})
test("an old picture reread from its cache returns as current image data", (t) => {
  const p = policy(t, { keep_last: 0 }), msgs = [result("old"), assistant()]
  const { cached } = compactImages(msgs, p)
  const reread = { role: 4, callID: "reread", images: [{ type: "image/png", data: readFileSync(cached[0].path).toString("base64") }] }
  msgs.push(reread)
  compactImages(msgs, p)
  assert.deepEqual(msgs.at(-1), reread)
  assert.equal(count(msgs), 1)
})
test("repeated histories reuse stable cache files and placeholders", (t) => {
  const p = policy(t, { keep_last: 0 }), original = [result("old"), assistant()]
  const a = structuredClone(original), b = structuredClone(original)
  compactImages(a, p); compactImages(b, p)
  assert.deepEqual(a, b)
  assert.equal(readdirSync(p.cache_dir).length, 1)
})
test("full cache keeps an uncached image inline until the wire budget requires omission", (t) => {
  const p = policy(t, { keep_last: 0, cache_max_bytes: 1 }), msgs = [result("old"), assistant()]
  const before = structuredClone(msgs)
  assert.equal(compactImages(msgs, p).uncached, 1)
  assert.deepEqual(msgs, before)
  assert.equal(compactImages(msgs, p, true).replaced, 1)
  assert.equal(count(msgs), 0)
  assert.match(msgs[0].text, /cache had no room/)
  assert.doesNotMatch(msgs[0].text, /saved unchanged at/)
})

test("automatic cleanup deletes only old hashed images and restores headroom", (t) => {
  const p = policy(t, { keep_last: 0, cache_max_bytes: 100, cache_gc_min_age_days: 7, cache_gc_target_ratio: 0.5 })
  const oldBytes = Buffer.alloc(60, 1), freshBytes = Buffer.alloc(30, 2)
  const digest = (data) => createHash("sha256").update(data).digest("hex")
  const oldPath = join(p.cache_dir, `${digest(oldBytes)}.png`)
  const freshPath = join(p.cache_dir, `${digest(freshBytes)}.png`)
  writeFileSync(oldPath, oldBytes)
  writeFileSync(freshPath, freshBytes)
  const oldTime = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000)
  utimesSync(oldPath, oldTime, oldTime)
  const msgs = [{ role: 4, callID: "incoming", text: "old", images: [bytesImage(Buffer.alloc(20, 3))] }, assistant()]

  const r = compactImages(msgs, p)

  assert.equal(r.replaced, 1)
  assert.equal(existsSync(oldPath), false)
  assert.equal(existsSync(freshPath), true)
  assert.equal(readdirSync(p.cache_dir).length, 2)
})

test("automatic cleanup preserves recent files when no safe candidate exists", (t) => {
  const p = policy(t, { keep_last: 0, cache_max_bytes: 20, cache_gc_min_age_days: 7 })
  const freshPath = join(p.cache_dir, "a".repeat(64) + ".png")
  writeFileSync(freshPath, Buffer.alloc(18, 1))
  const msgs = [{ role: 4, callID: "incoming", text: "old", images: [bytesImage(Buffer.alloc(5, 2))] }, assistant()]
  const before = structuredClone(msgs)

  assert.equal(compactImages(msgs, p).uncached, 1)
  assert.deepEqual(msgs, before)
  assert.equal(readFileSync(freshPath).length, 18)
})
test("cleanup pins originals referenced in this request and reserves room for newer history first", (t) => {
  const p = policy(t, { keep_last: 0, cache_max_bytes: 12 })
  const { cached } = compactImages([result("kept"), assistant()], p)
  const existing = cached[0].path
  const oldTime = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000)
  utimesSync(existing, oldTime, oldTime)
  const msgs = [result("kept"), result("oldest"), result("newer"), assistant()]
  const r = compactImages(msgs, p)
  assert.equal(r.uncached, 1)
  assert.deepEqual(r.cached.map((record) => readFileSync(record.path, "utf8")), ["kept", "newer"])
  assert.deepEqual(msgs[1].images, [img("oldest")])
})
test("actual encoder drops uncached historical pixels only if the frame would exceed the wire limit", (t) => {
  const p = policy(t, { cache_max_bytes: 1 })
  const part = (bytes) => ({ type: "image_url", image_url: { url: "data:image/png;base64," + Buffer.from(bytes).toString("base64") } })
  const current = part("current pixels")
  const request = (old) => ({ model: "swe-2", messages: [{ role: "user", content: [old] }, { role: "assistant", content: "Seen" }, { role: "user", content: [current, part("other current pixels")] }] })
  const small = unpack(devin.prepareRequest(request(part("old pixels")), "swe-2-max", "offline-test", p))
  assert.ok(small.includes(Buffer.from(img("old pixels").data)))
  const large = devin.prepareRequest(request(part(randomBytes(WIRE_LIMIT + 1024))), "swe-2-max", "offline-test", p)
  assert.ok(large.length < WIRE_LIMIT)
  const decoded = unpack(large)
  assert.ok(decoded.includes(Buffer.from(img("current pixels").data)))
  assert.ok(decoded.includes(Buffer.from("local image cache had no room")))
  assert.equal(readdirSync(p.cache_dir).length, 0)
})
test("corrupted cached data is neither overwritten nor referenced", (t) => {
  const p = policy(t, { keep_last: 0 }), original = [result("old"), assistant()]
  const { cached } = compactImages(structuredClone(original), p)
  writeFileSync(cached[0].path, "corrupt")
  const next = structuredClone(original)
  assert.throws(() => compactImages(next, p), /verification failed/)
  assert.deepEqual(next, original)
  assert.equal(readFileSync(cached[0].path, "utf8"), "corrupt")
})
test("actual Devin encoder keeps non-target models unchanged in image content", (t) => {
  const p = policy(t, { keep_last: 0 })
  const chat = { model: "other-model", messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: "data:image/png;base64," + img("pixels").data } }] }, { role: "assistant", content: "seen" }] }
  const bytes = unpack(devin.prepareRequest(chat, "other-model", "offline-test", p))
  assert.ok(bytes.includes(Buffer.from(img("pixels").data)))
  assert.equal(readdirSync(p.cache_dir).length, 0)
})
test("actual Devin request preparation blocks oversized new images locally", (t) => {
  const p = policy(t)
  const chat = { model: "swe-2", messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: "data:image/png;base64," + randomBytes(WIRE_LIMIT + 1024).toString("base64") } }] }] }
  assert.throws(() => devin.prepareRequest(chat, "swe-2-max", "offline-test", p), (e) => e.status === 413 && /No request was sent/.test(e.message))
  assert.equal(readdirSync(p.cache_dir).length, 0)
})
test("source configuration remains disabled pending deployment", () => {
  assert.equal(readPolicy(), null)
})
