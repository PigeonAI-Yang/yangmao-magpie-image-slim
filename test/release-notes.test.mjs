import { test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
const tag = `v${pkg.version}`

test("README release notes cover the current package version", () => {
  const notes = execFileSync(process.execPath, [join(root, "scripts", "release-notes.mjs"), tag], { encoding: "utf8" })
  assert.ok(notes.startsWith(`**${tag}`), notes.slice(0, 80))
  assert.ok(notes.length > 40)
  const en = readFileSync(join(root, "README.en.md"), "utf8")
  assert.ok(en.includes(`[${tag}]`), `README.en.md is missing release notes for ${tag}`)
})