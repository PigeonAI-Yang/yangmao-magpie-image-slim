// image-slim — magpie gateway middleware.
//
// Agents resend every image in a conversation on every turn: Codex sends the
// whole transcript to a stateless provider, and the images in it are inline
// base64. A thread with a few dozen screenshots therefore uploads tens of MB
// per request even when the turn is pure text. See openai/codex#35732,
// #46761, #45971 and #33760.
//
// This middleware runs in magpie's gateway. onRequest (before routing) swaps
// old images for a short text placeholder; onProvider (after routing, once per
// provider tried) enforces that provider's request budget. A placeholder names
// the local file the image came from — the tool call that produced it is still
// in the request — so the agent can read it back with view_image when it really
// needs to look again.
//
// A middleware may import only files beside it, so this is plain JavaScript:
// no node: modules, no dependencies.
//
// Options (magpie plugin options image-slim '<json>'):
//   keep_last          2      how many of the newest images stay untouched
//   keep_last_turns    0      how many finished turns keep all their images
//   keep_current_turn  true   never touch images from the turn being sent
//   min_bytes          8192   leave images smaller than this alone
//   trigger_bytes      12582912  start slimming at this total inline image size
//   provider_budgets   { openai: 70000000, codex: 70000000, devin: 10485760 }
//                      bytes allowed per provider id (or origin host); a
//                      "default" key covers providers not listed, 0 = no limit
//   tools              []     only these tools' results ([] = every tool)
//   attachments        true   also slim images the user pasted or attached
//   placeholder        ""     your own text; "" uses the built-in wording
//   log                true   write what was saved to magpie's log

// Budgets belong to the provider that receives the request, not to the agent
// that sent it: any agent routed to these providers gets the same limit.
const DEFAULT_PROVIDER_BUDGETS = { openai: 70000000, codex: 70000000, devin: 10485760 }

// onRequest is called with the body the agent sent, before magpie routes it.
// It handles audio and generic keep/trigger slimming. Provider budgets are
// enforced later, in onProvider, once the gateway has chosen the provider.
export function onRequest(body, ctx) {
  const o = options(ctx.options)
  const found = collect(body, ctx.protocol)
  const audio = audioToOmit(found, ctx, o)
  for (const clip of audio) clip.set(audioPlaceholder())
  if (!found || !found.images.length) return audio.length ? body : undefined

  const before = found.images.reduce((n, img) => n + img.bytes, 0)
  if (before < o.trigger_bytes) return audio.length ? body : undefined
  const keep = keepSet(found, o)
  let slimmed = 0
  let after = before
  for (const img of found.images) {
    if (keep.has(img)) continue
    if (img.bytes < o.min_bytes) continue
    if (!o.attachments && img.kind === "attachment") continue
    if (o.tools.length && img.kind === "tool" && !o.tools.includes(img.tool)) continue
    const text = placeholder(o, img)
    img.set(text)
    slimmed++
    after -= img.bytes
  }
  if (!slimmed) return audio.length ? body : undefined
  if (o.log) console.log(`image-slim: ${slimmed} image(s) left out, ${mb(before)} MB of images -> ${mb(after)} MB (${found.images.length - slimmed} kept)`)
  return body
}

// onProvider is called after routing, once for each provider the gateway tries
// the request on, with ctx.provider = { id, name, account, model, origin }.
// When the request is over that provider's budget, replace historical images
// with text placeholders. Current-turn images are kept.
export function onProvider(body, ctx) {
  const o = options(ctx.options)
  const budget = providerBudget(o.provider_budgets, ctx.provider)
  if (!budget) return
  const found = collect(body, ctx.protocol)
  if (!found || !found.images.length) return
  const before = requestBytes(body, found.images)
  if (before <= budget) return
  const current = currentImages(found)
  let removed = 0
  for (const image of found.images) {
    if (current.has(image)) continue
    image.set(placeholder(o, image))
    removed++
  }
  if (!removed) return
  const after = requestBytes(body, collect(body, ctx.protocol)?.images ?? [])
  if (o.log) console.log(`image-slim provider budget [${ctx.provider?.id ?? "?"}]: ${before} -> ${after} bytes, ${removed} historical images replaced with text`)
  return body
}

function originHost(origin) {
  const m = /^[a-z][a-z0-9+.-]*:\/\/([^/:?#]+)/i.exec(String(origin || ""))
  return m ? m[1].toLowerCase() : ""
}

function providerBudget(budgets, provider) {
  if (!budgets || !provider) return 0
  const has = (key) => Object.prototype.hasOwnProperty.call(budgets, key)
  const id = typeof provider.id === "string" ? provider.id.toLowerCase() : ""
  if (id && has(id)) return budgets[id]
  const origin = typeof provider.origin === "string" ? provider.origin.toLowerCase().replace(/\/+$/, "") : ""
  if (origin && has(origin)) return budgets[origin]
  const host = originHost(origin)
  if (host && has(host)) return budgets[host]
  return has("default") ? budgets.default : 0
}

function requestBytes(body, media) {
  const replaced = []
  let urls = 0
  for (const item of media) {
    if (!item.dataUrl || typeof item.replaceUrl !== "function") continue
    urls += item.bytes
    item.replaceUrl("")
    replaced.push(item)
  }
  let json
  try {
    json = JSON.stringify(body)
  } finally {
    for (const item of replaced) item.replaceUrl(item.dataUrl)
  }
  let bytes = json.length + urls
  const nonAscii = /[^\u0000-\u007f]/gu
  let match
  while ((match = nonAscii.exec(json))) {
    bytes += match[0].length === 2 ? 2 : match[0].charCodeAt(0) < 2048 ? 1 : 2
  }
  return bytes
}

function matchesAudio(ctx, policy) {
  return ctx.protocol === "responses" && !policy.keep_audio
}

function audioToOmit(found, ctx, policy) {
  if (!found?.audio?.length || !matchesAudio(ctx, policy)) return []
  const sol = ctx.model === "codex/gpt-6.2-sol" || ctx.model === "gpt-6.2-sol"
  if (sol) return found.audio
  const current = turnStart(found.turns, 1)
  return current < 0 ? [] : found.audio.filter((clip) => clip.index < current && clip.dataUrl)
}

function audioPlaceholder(path, recovery) {
  const reference = path ? ` The local file is ${JSON.stringify(path)}.` : ""
  return `[Magpie omitted raw audio from this request.${reference}${recovery ? " " + recovery : ""} Use any existing transcript. If you need the content, use a transcription tool authorized for this chat and return text, or ask the user for a transcript.]`
}

// keepSet is what stays inline: the newest keep_last images, every image of
// the newest keep_last_turns finished turns, and — unless that is turned off —
// every image of the turn being sent.
//
// A finished turn is one the agent has already answered; keeping one whole
// turn is what keep_last_turns is for, since a count of images can cut a turn
// in half and leave the model looking at three of a turn's five screenshots.
// keep_last_turns 0, with keep_last 0, keeps the turn being sent and nothing
// else: every image the agent has already replied about becomes a placeholder.
function keepSet(found, o) {
  const keep = new Set()
  if (o.keep_last > 0) for (const img of found.images.slice(-o.keep_last)) keep.add(img)

  const floors = []
  if (o.keep_current_turn) floors.push(turnStart(found.turns, 1))
  if (o.keep_last_turns > 0) floors.push(turnStart(found.turns, o.keep_last_turns + 1))
  const floor = floors.filter((at) => at >= 0).sort((a, b) => a - b)[0]
  if (floor !== undefined) for (const img of found.images) if (img.index >= floor) keep.add(img)

  return keep
}

// turnStart is where the nth-newest turn begins, counting the turn being sent
// as 1. Asking for more turns than the request has means its first turn, and a
// request with no turn at all has nothing to anchor on, so it is -1.
function turnStart(turns, n) {
  if (!turns.length) return -1
  return turns[Math.max(0, turns.length - n)]
}

function currentImages(found) {
  if (!found) return new Set()
  const start = turnStart(found.turns, 1)
  const current = found.images.filter((image) => start >= 0 && image.index >= start)
  if (found.latestDispatch !== start) return new Set(current)

  // Keep all images from the latest generation and the latest reference read.
  const generated = current.findLast((image) => image.generated)?.index
  const reference = current.findLast((image) => image.kind === "tool" && !image.generated)?.index
  return new Set(current.filter((image) => image.kind === "attachment" ||
    image.index === generated || image.index === reference))
}

function isCodexDispatch(item) {
  return item.type === "function_call_output" && !item.call_id &&
    (item.name === undefined || item.name === "send_message_to_thread") &&
    typeof item.output === "string" &&
    /^<codex_delegation>\s*<source_thread_id>[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}<\/source_thread_id>\s*<input>/.test(item.output) &&
    item.output.trimEnd().endsWith("</input>\n</codex_delegation>")
}

function options(raw) {
  const o = raw && typeof raw === "object" ? raw : {}
  const num = (v, d) => (typeof v === "number" && isFinite(v) && v >= 0 ? Math.floor(v) : d)
  const list = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string" && x) : [])
  const budgetMap = (value) => {
    const out = {}
    if (value && typeof value === "object" && !Array.isArray(value)) {
      for (const [key, bytes] of Object.entries(value)) {
        if (typeof bytes === "number" && isFinite(bytes) && bytes >= 0) out[String(key).toLowerCase()] = Math.floor(bytes)
      }
    }
    return out
  }
  return {
    keep_last: num(o.keep_last, 2),
    keep_last_turns: num(o.keep_last_turns, 0),
    keep_current_turn: o.keep_current_turn !== false,
    min_bytes: num(o.min_bytes, 8192),
    trigger_bytes: num(o.trigger_bytes, 12582912),
    provider_budgets: "provider_budgets" in o ? budgetMap(o.provider_budgets) : { ...DEFAULT_PROVIDER_BUDGETS },
    keep_audio: o.keep_audio === true,
    tools: list(o.tools),
    attachments: o.attachments !== false,
    placeholder: typeof o.placeholder === "string" ? o.placeholder : "",
    log: o.log !== false,
  }
}

// collect walks the request in its API's shape and returns every inline image,
// in the order the agent sent them, with a setter that swaps it for text, and
// where each turn in it starts.
function collect(body, protocol) {
  if (!body || typeof body !== "object") return null
  if (protocol === "responses") return collectResponses(body)
  if (protocol === "anthropic") return collectAnthropic(body)
  if (protocol === "gemini") return collectGemini(body)
  return collectChat(body)
}

// A turn starts at a user message or a Codex cross-chat dispatch. Other tool results are not turns even
// where an API carries them in a user-role message: Claude Code's tool_result
// and Gemini's functionResponse both come back that way, and the turn they
// belong to began earlier. An image with no words beside it is still a turn.
function collectResponses(body) {
  const input = Array.isArray(body.input) ? body.input : null
  if (!input) return null
  const calls = new Map()
  for (const it of input) {
    if (it && (it.type === "function_call" || it.type === "custom_tool_call") && it.call_id) calls.set(it.call_id, it)
  }
  const images = []
  const audio = []
  const turns = []
  let latestDispatch = -1
  function collectAudio(part, parts, at, index, call, role) {
    if (part?.type !== "input_audio") return
    const dataUrl = typeof part.audio_url === "string" && part.audio_url.startsWith("data:audio/") ? part.audio_url : ""
    const nearby = parts[at - 1]?.text
    const local = typeof nearby === "string" ? /^<audio name=\[Audio #\d+\] path="([^"\r\n]+)">$/.exec(nearby)?.[1] : ""
    audio.push({
      index, dataUrl, bytes: dataUrl.length, path: local || pathOf(call, ["audio_path", "audio_file"]),
      replaceUrl: (url) => { part.audio_url = url },
      set: (text) => { parts[at] = { type: role === "assistant" ? "output_text" : "input_text", text } },
    })
  }
  input.forEach((it, index) => {
    if (!it) return
    if (it.type === "message" && it.role === "user") turns.push(index)
    if (isCodexDispatch(it)) {
      turns.push(index)
      latestDispatch = index
    }
    if (it.type === "message" && Array.isArray(it.content)) {
      it.content.forEach((part, at) => {
        collectAudio(part, it.content, at, index, null, it.role)
        if (!isDataUrlPart(part, "input_image", "image_url")) return
        images.push({
          index, kind: "attachment", tool: "", path: "", mime: mimeOf(part.image_url),
          // bytes is what would actually leave the machine: the base64 payload.
          bytes: part.image_url.length, dataUrl: part.image_url,
          set: (text) => { it.content[at] = { type: "input_text", text } },
          replaceUrl: (url) => { part.image_url = url },
          describe: (text) => { it.content.splice(it.content.indexOf(part) + 1, 0, { type: "input_text", text }) },
        })
      })
    } else if ((it.type === "function_call_output" || it.type === "custom_tool_call_output") && Array.isArray(it.output)) {
      const generated = it.output.some((part) => part?.type === "input_text" &&
        /^Generated images are saved to\s+.+[\\/]generated_images[\\/]/m.test(part.text))
      it.output.forEach((part, at) => {
        const call = calls.get(it.call_id)
        collectAudio(part, it.output, at, index, call)
        if (!isDataUrlPart(part, "input_image", "image_url")) return
        images.push({
          index, kind: "tool", generated, tool: call?.name || "", path: pathOf(call), mime: mimeOf(part.image_url),
          bytes: part.image_url.length, dataUrl: part.image_url,
          replaceUrl: (url) => { part.image_url = url },
          describe: (text) => { it.output.splice(it.output.indexOf(part) + 1, 0, { type: "input_text", text }) },
          set: (text) => {
            if (it.output.length === 1) it.output = text
            else it.output[at] = { type: "input_text", text }
          },
        })
      })
    }
  })
  return { images, audio, turns, latestDispatch }
}

function collectAnthropic(body) {
  const msgs = Array.isArray(body.messages) ? body.messages : []
  const images = []
  const turns = []
  msgs.forEach((m, index) => {
    if (m?.role === "user" && !onlyToolResults(m.content)) turns.push(index)
    const list = Array.isArray(m?.content) ? m.content : null
    if (!list) return
    // An image sits either in the message's own content or inside a
    // tool_result, which is where Claude Code's screenshots land.
    walkAnthropic(list, index, images, "", "")
  })
  return { images, turns }
}

function onlyToolResults(content) {
  return Array.isArray(content) && content.length > 0 && content.every((p) => p?.type === "tool_result")
}

function walkAnthropic(list, index, images, tool, path) {
  list.forEach((part, at) => {
    if (!part || typeof part !== "object") return
    if (part.type === "tool_result" && Array.isArray(part.content)) {
      walkAnthropic(part.content, index, images, "tool_result", path)
      return
    }
    if (part.type !== "image" || !part.source || part.source.type !== "base64" || typeof part.source.data !== "string") return
    const mime = part.source.media_type || ""
    images.push({
      index, kind: tool ? "tool" : "attachment", tool: tool === "tool_result" ? "" : tool, path, mime,
      bytes: part.source.data.length, dataUrl: `data:${mime || "image/png"};base64,${part.source.data}`,
      set: (text) => { list[at] = { type: "text", text } },
    })
  })
}

function collectChat(body) {
  const msgs = Array.isArray(body.messages) ? body.messages : []
  const images = []
  const turns = []
  msgs.forEach((m, index) => {
    const list = Array.isArray(m?.content) ? m.content : null
    // DSH's Chat Completions adapter moves tool images to a synthetic user message.
    const toolImageMessage = m?.role === "user" && list?.[0]?.type === "text" &&
      list[0].text === "Attached image(s) from tool result:"
    if (m?.role === "user" && !toolImageMessage) turns.push(index)
    if (!list) return
    list.forEach((part, at) => {
      const url = part?.type === "image_url" ? (typeof part.image_url === "string" ? part.image_url : part.image_url?.url) : null
      if (typeof url !== "string" || !url.startsWith("data:image/")) return
      images.push({
        index, kind: toolImageMessage || m.role === "tool" ? "tool" : "attachment", tool: "", path: "", mime: mimeOf(url),
        bytes: url.length, dataUrl: url,
        set: (text) => { list[at] = { type: "text", text } },
        replaceUrl: (value) => {
          if (typeof part.image_url === "string") part.image_url = value
          else part.image_url.url = value
        },
        describe: (text) => { list.splice(list.indexOf(part) + 1, 0, { type: "text", text }) },
      })
    })
  })
  return { images, turns }
}

function collectGemini(body) {
  const contents = Array.isArray(body.contents) ? body.contents : []
  const images = []
  const turns = []
  contents.forEach((c, index) => {
    const parts = Array.isArray(c?.parts) ? c.parts : null
    if (!parts) return
    if (c?.role === "user" && parts.some((p) => p && !p.functionResponse && !p.function_response)) turns.push(index)
    parts.forEach((part, at) => {
      const inline = part?.inlineData || part?.inline_data
      if (!inline || typeof inline.data !== "string") return
      const mime = inline.mimeType || inline.mime_type || "image/png"
      images.push({
        index, kind: "attachment", tool: "", path: "", mime,
        bytes: inline.data.length, dataUrl: `data:${mime};base64,${inline.data}`,
        set: (text) => { parts[at] = { text } },
      })
    })
  })
  return { images, turns }
}

function pathOf(call, prefer = []) {
  if (!call) return ""
  let args = call.arguments ?? call.input
  if (typeof args === "string") {
    try { args = JSON.parse(args) } catch { return "" }
  }
  if (!args || typeof args !== "object") return ""
  for (const key of [...prefer, "path", "file_path", "image_path", "screenshot_path", "filename", "file"]) {
    if (typeof args[key] === "string" && args[key]) return args[key]
  }
  return ""
}

function placeholder(o, img) {
  const path = img.path
  if (o.placeholder) {
    return o.placeholder
      .replaceAll("{kind}", img.kind)
      .replaceAll("{tool}", img.tool)
      .replaceAll("{path}", path)
      .replaceAll("{mb}", mb(img.bytes))
      .replaceAll("{mime}", img.mime)
      .replaceAll("{id}", id(img))
  }
  const what = img.tool ? `a ${img.tool} result` : img.kind === "tool" ? "an image a tool returned" : "an image the user attached"
  const where = path
    ? ` It is the file ${path}; call view_image on that path if you need to look at it again.`
    : " If you need it again, ask the user to attach it once more."
  return `[${mb(img.bytes)} MB image left out here: ${what}, already seen earlier in this conversation. ` +
    `Rely on what you already said about it.${where}]`
}

// id is a short stable name for an image, so a placeholder can point at the
// same picture twice without repeating the bytes.
function id(img) {
  const at = img.dataUrl.indexOf("base64,")
  return hash(at < 0 ? img.dataUrl : img.dataUrl.slice(at + 7, at + 7 + 4096))
}

// hash is FNV-1a, 32 bits, hex. A middleware may not import node:crypto.
function hash(s) {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0
  }
  return h.toString(16).padStart(8, "0")
}

function isDataUrlPart(part, type, key) {
  return !!part && part.type === type && typeof part[key] === "string" && part[key].startsWith("data:image/")
}

function mimeOf(url) {
  const m = /^data:([^;,]+)/.exec(url)
  return m ? m[1].toLowerCase() : ""
}

function mb(bytes) {
  return (bytes / 1048576).toFixed(2)
}

// Tests use these; magpie never calls them.
export const _internal = { options, collect, currentImages, keepSet, turnStart, placeholder, pathOf, hash, requestBytes, matchesAudio, audioToOmit, audioPlaceholder, providerBudget, originHost }
