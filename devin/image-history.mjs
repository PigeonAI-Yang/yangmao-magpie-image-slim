import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from "node:fs"
import { isAbsolute, join } from "node:path"

export const WIRE_LIMIT = 10 * 1024 * 1024
const hash = (data) => createHash("sha256").update(data).digest("hex")
const extensions = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" }
const DAY_MS = 24 * 60 * 60 * 1000
const CACHE_FILE = /^[a-f0-9]{64}\.(?:png|jpg|webp|gif)$/i
const DEFAULT_GC_MIN_AGE_DAYS = 7
const DEFAULT_GC_TARGET_RATIO = 0.8
// Exact Codex summary marker used by Magpie v0.1.1588's codexsummary.Message.
// Upstream: openai/codex prompts/templates/compact/summary_prefix.md (Apache-2.0).
export const CODEX_SUMMARY_PREFIX = "Another language model started to solve this problem and produced a summary of its thinking process. You also have access to the state of the tools that were used by that language model. Use this to build on the work that has already been done and avoid duplicating work. Here is the summary produced by the other language model, use the information in this summary to assist with your own analysis:"
export const isCodexSummary = (text) => typeof text === "string" && text.startsWith(CODEX_SUMMARY_PREFIX + "\n") && Boolean(text.slice(CODEX_SUMMARY_PREFIX.length).trim())

export function readPolicy() {
  const p = {
    cache_gc_min_age_days: DEFAULT_GC_MIN_AGE_DAYS,
    cache_gc_target_ratio: DEFAULT_GC_TARGET_RATIO,
    ...JSON.parse(readFileSync(new URL("./image-history.json", import.meta.url), "utf8")),
  }
  if (!p.enabled) return null
  if (!p.local_file_access || !isAbsolute(p.cache_dir)) throw new Error("Image history requires an absolute cache directory readable by the agent on this machine")
  if (!Number.isInteger(p.keep_last) || p.keep_last < 0 || !Number.isSafeInteger(p.cache_max_bytes) || p.cache_max_bytes <= 0 ||
    !Number.isInteger(p.cache_gc_min_age_days) || p.cache_gc_min_age_days < 1 ||
    typeof p.cache_gc_target_ratio !== "number" || !Number.isFinite(p.cache_gc_target_ratio) || p.cache_gc_target_ratio <= 0 || p.cache_gc_target_ratio >= 1) {
    throw new Error("Invalid image history limits")
  }
  return p
}

function cacheFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (!entry.isFile()) return []
    const path = join(dir, entry.name)
    try {
      const stat = statSync(path)
      return [{ name: entry.name, path, size: stat.size, mtimeMs: stat.mtimeMs }]
    } catch (e) {
      if (e.code === "ENOENT") return []
      throw e
    }
  })
}

function cacheBytes(dir) {
  return cacheFiles(dir).reduce((n, file) => n + file.size, 0)
}

// Keep recent files as a reread safety window. Once a write would exceed the
// budget, remove only old, content-addressed image files, oldest first, until
// the target headroom is restored. Unknown files and recent files are never
// candidates for automatic deletion.
function reclaimCache(policy, used, incoming, pinned) {
  if (used + incoming <= policy.cache_max_bytes) return used
  const minAgeDays = policy.cache_gc_min_age_days ?? DEFAULT_GC_MIN_AGE_DAYS
  const targetRatio = policy.cache_gc_target_ratio ?? DEFAULT_GC_TARGET_RATIO
  const target = Math.floor(policy.cache_max_bytes * targetRatio)
  const stopAt = incoming > target ? policy.cache_max_bytes : target
  const cutoff = Date.now() - minAgeDays * DAY_MS
  const candidates = cacheFiles(policy.cache_dir)
    .filter((file) => CACHE_FILE.test(file.name) && file.mtimeMs < cutoff && !pinned.has(file.path))
    .sort((a, b) => a.mtimeMs - b.mtimeMs)
  const reclaimable = candidates.reduce((total, file) => total + file.size, 0)
  if (used + incoming - reclaimable > policy.cache_max_bytes) return used
  for (const file of candidates) {
    if (used + incoming <= stopAt) break
    try {
      unlinkSync(file.path)
      used -= file.size
    } catch (e) {
      if (e.code !== "ENOENT") throw e
    }
  }
  return used
}

// Runs after Devin's existing converter has restored images to their owning
// tool result. Changing only images/text preserves tool identities and order.
export function compactImages(messages, policy, omitUncached = false) {
  // Compaction retains old user images but removes assistant turns. Its
  // summary is the boundary; every image after it is still current.
  const summarized = (m) => m.role !== 1 ? null : Number.isInteger(m.summarizedImages) ? m.summarizedImages :
    !m.images?.length && isCodexSummary(m.text) ? 0 : null
  const boundary = messages.findLastIndex((m) => m.role === 2 || summarized(m) !== null)
  if (boundary < 0) return { replaced: 0, cached: [], uncached: 0 }
  const all = messages.flatMap((m, index) => (m.images ?? []).map((image, part) => ({ image, index, part })))
  const retained = new Set(policy.keep_last ? all.slice(-policy.keep_last) : [])
  const old = all.filter((im) => (im.index < boundary || (
    im.index === boundary && im.part < (summarized(messages[boundary]) ?? 0)
  )) && !retained.has(im))
  if (!old.length) return { replaced: 0, cached: [], uncached: 0 }
  mkdirSync(policy.cache_dir, { recursive: true })
  let used = cacheBytes(policy.cache_dir)
  const archive = old.map(({ image, index, part }) => {
    const ext = extensions[image.type]
    if (!ext || !image.data || image.data.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(image.data)) throw new Error("Cannot safely archive this image encoding")
    const bytes = Buffer.from(image.data, "base64")
    const digest = hash(bytes)
    const path = join(policy.cache_dir, `${digest}.${ext}`)
    const available = existsSync(path)
    if (available && hash(readFileSync(path)) !== digest) throw new Error("Cached image verification failed; existing file preserved")
    return { image, index, part, path, sha256: digest, size: bytes.length, available }
  })
  const pinned = new Set(archive.map((record) => record.path))
  // Give newer historical images the first chance at the remaining space.
  for (let i = archive.length - 1; i >= 0; i--) {
    const record = archive[i]
    const { image, path, size, sha256 } = record
    if (!record.available && !existsSync(path)) {
      used = reclaimCache(policy, used, size, pinned)
      if (used + size > policy.cache_max_bytes) continue
      try {
        writeFileSync(path, Buffer.from(image.data, "base64"), { flag: "wx", mode: 0o600 })
        used += size
      } catch (e) {
        if (e.code !== "EEXIST" || hash(readFileSync(path)) !== sha256) throw e
      }
    } else if (!record.available && hash(readFileSync(path)) !== sha256) {
      throw new Error("Cached image verification failed; existing file preserved")
    }
    record.available = true
  }
  const cached = archive.filter((record) => record.available).map(({ index, part, path, sha256 }) => ({ index, part, path, sha256 }))
  const uncached = archive.length - cached.length
  const replaced = omitUncached ? archive : archive.filter((record) => record.available)
  for (let i = 0; i < messages.length; i++) {
    const records = replaced.filter((r) => r.index === i)
    if (!records.length) continue
    const parts = new Set(records.map((r) => r.part))
    messages[i].images = messages[i].images.filter((_, p) => !parts.has(p))
    const notices = records.map((r) => r.available
      ? `[Historical image pixels are omitted from this request and saved unchanged at ${JSON.stringify(r.path)}. Earlier analysis remains in this conversation. Use an available image-reading tool on this path if the pixels are needed again; do not infer unrecorded details.]`
      : "[Historical image pixels are omitted to fit Devin's request limit. The local image cache had no room for this image. Use earlier analysis or obtain the image again if exact details are needed.]")
    messages[i].text = [messages[i].text, ...notices].filter(Boolean).join("\n\n")
  }
  return { replaced: replaced.length, cached, uncached }
}
