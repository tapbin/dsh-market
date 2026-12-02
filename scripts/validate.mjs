/**
 * Validate index.json against the same rule set DSH uses, then check the generator's
 * own obligations (bundle presence, publish times, install specs, icon files).
 *
 * Usage:
 *   node scripts/validate.mjs                    # offline structural validation
 *   node scripts/validate.mjs --verify-registry  # also re-read every version from npm
 */
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import semver from 'semver'
import { MarketIndexError, marketInstallTarget, parseMarketIndex } from '@deepseek-ai/dsh-plugin-market-index'
import { eligibleVersions, packument } from './lib.mjs'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const VERIFY = new Set(process.argv.slice(2)).has('--verify-registry')
const INDEX_URL = 'https://market.example/index.json'

const problems = []
function problem(message) {
  problems.push(message)
}

const raw = await readFile(join(ROOT, 'index.json'), 'utf8')
let index
try {
  index = parseMarketIndex(JSON.parse(raw), INDEX_URL)
} catch (error) {
  if (error instanceof MarketIndexError) {
    console.error(`invalid index at ${error.path}: ${error.reason ?? error.message}`)
    process.exit(1)
  }
  throw error
}

console.log(`format ${index.format}: ${index.plugins.length} plugins`)

const names = new Set()
for (const plugin of index.plugins) {
  if (names.has(plugin.name)) problem(`duplicate plugin ${plugin.name}`)
  names.add(plugin.name)

  if (plugin.icon === undefined) {
    problem(`${plugin.name} has no icon`)
  } else if (!plugin.icon.startsWith('data:')) {
    const icon = new URL(plugin.icon)
    if (icon.origin === new URL(INDEX_URL).origin) {
      const relative = decodeURIComponent(icon.pathname).replace(/^\/+/, '')
      if (!existsSync(join(ROOT, relative))) problem(`${plugin.name} references a missing icon file ${relative}`)
    }
  }

  for (const version of plugin.versions) {
    if (!semver.valid(version.version)) problem(`${plugin.name}@${version.version} is not an exact SemVer version`)
    if (version.engines.dsh !== undefined && semver.validRange(version.engines.dsh) === null) {
      problem(`${plugin.name}@${version.version} declares an invalid engines.dsh range`)
    }
    try {
      marketInstallTarget(plugin.name, version)
    } catch (error) {
      problem(`${plugin.name}@${version.version} has no install target: ${error.message}`)
    }
    if (version.publishTimestamp > Date.now() / 1000 + 86400) problem(`${plugin.name}@${version.version} was published in the future`)
  }

  if (VERIFY) {
    const document = await packument(ROOT, plugin.name)
    const eligible = new Map(eligibleVersions(document).map((version) => [version.version, version]))
    for (const version of plugin.versions) {
      const actual = eligible.get(version.version)
      if (actual === undefined) {
        problem(`${plugin.name}@${version.version} is not a published bundle version`)
        continue
      }
      if (actual.publishTimestamp !== version.publishTimestamp) {
        problem(`${plugin.name}@${version.version} publishTimestamp differs from npm (${actual.publishTimestamp})`)
      }
      if ((actual.enginesDsh ?? undefined) !== (version.engines.dsh ?? undefined)) {
        problem(`${plugin.name}@${version.version} engines.dsh differs from npm (${actual.enginesDsh ?? 'absent'})`)
      }
    }
    const tags = document['dist-tags'] ?? {}
    for (const [tag, version] of Object.entries(plugin['dist-tags'] ?? {})) {
      if (tags[tag] !== version) problem(`${plugin.name} dist-tag ${tag} differs from npm (${tags[tag] ?? 'absent'})`)
    }
  }
}

if (problems.length > 0) {
  console.error(`\n${problems.length} problem(s):`)
  for (const entry of problems.slice(0, 50)) console.error(`  - ${entry}`)
  if (problems.length > 50) console.error(`  ... and ${problems.length - 50} more`)
  process.exit(1)
}
console.log(`ok: ${index.plugins.reduce((count, plugin) => count + plugin.versions.length, 0)} versions validated${VERIFY ? ' (registry verified)' : ''}`)
