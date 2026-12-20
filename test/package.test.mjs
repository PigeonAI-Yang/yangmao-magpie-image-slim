import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))

test("package entry loads the Devin provider alongside gateway hooks", async () => {
  const mod = await import(pathToFileURL(join(root, pkg.main)).href)
  assert.equal(mod.default.id, "devin")
  assert.equal(typeof mod.default.server, "function")

  const hooks = await mod.default.server({})
  assert.equal(hooks.auth.provider, "devin")
  assert.equal(typeof hooks.config, "function")
  assert.equal(typeof hooks.provider.models, "function")

  const config = { provider: {} }
  await hooks.config(config)
  assert.equal(config.provider.devin.name, "Devin")
  assert.ok(config.provider.devin.models["swe-2"])

  const gateway = await import(pathToFileURL(join(root, pkg.magpie.hooks)).href)
  assert.equal(typeof gateway.onRequest, "function")
  const middleware = await import(pathToFileURL(join(root, pkg.magpie.middleware)).href)
  assert.equal(typeof middleware.onRequest, "function")
})
