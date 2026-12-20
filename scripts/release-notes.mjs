// Prints the release-notes block for a tag (for example v0.2.0) from README.md.
// The release workflow uses this so GitHub Releases and README.md stay in sync.
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const tag = process.argv[2]
if (!tag) {
  console.error("usage: node scripts/release-notes.mjs <tag>")
  process.exit(2)
}

const readme = readFileSync(join(root, "README.md"), "utf8")
const section = readme.split(/^## 版本更新\s*$/m)[1]?.split(/^## /m)[0]
if (!section) {
  console.error("README.md has no 版本更新 section")
  process.exit(1)
}

const lines = section.split(/\r?\n/)
const start = lines.findIndex((line) => line.includes(`[${tag}]`))
if (start < 0) {
  console.error(`README.md has no ${tag} release notes`)
  process.exit(1)
}

let end = lines.length
for (let i = start + 1; i < lines.length; i++) {
  if (/^\*\*\[v\d/.test(lines[i].trim())) {
    end = i
    break
  }
}

const body = lines.slice(start, end).join("\n").trim().replace(/^\*\*\[(v[^\]]+)\]\([^)]+\)/, "**$1")
if (!body) {
  console.error(`README.md has empty ${tag} release notes`)
  process.exit(1)
}
console.log(body)