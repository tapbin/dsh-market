/**
 * Build index.json (plugin market index format 1) from market.json.
 *
 * Usage:
 *   node scripts/build.mjs             # refresh everything, write index.json + icons
 *   node scripts/build.mjs --offline   # use the local packument cache only
 *   node scripts/build.mjs --check     # fail when index.json is stale
 */
import { mkdir, readdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  MAX_LISTED_VERSIONS,
  assertRelativePath,
  authorOf,
  eligibleVersions,
  iconSvg,
  latestManifest,
  packument,
  repositoryOf,
  slugOf,
  tagMap,
  titleFromName,
} from './lib.mjs'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const args = new Set(process.argv.slice(2))
const OFFLINE = args.has('--offline')
const CHECK = args.has('--check')

const market = JSON.parse(await readFile(join(ROOT, 'market.json'), 'utf8'))

function fail(message) {
  throw new Error(`market.json: ${message}`)
}

function localized(value, label) {
  if (typeof value === 'string') return value
  if (value === null || typeof value !== 'object') fail(`${label} must be a string or an object of language strings`)
  const keys = Object.keys(value)
  if (!keys.includes('en')) fail(`${label} must contain an "en" string`)
  for (const [language, text] of Object.entries(value)) {
    if (!/^[a-z]{2,8}(-[a-z0-9]{1,8})*$/.test(language)) fail(`${label} has an invalid language id ${language}`)
    if (typeof text !== 'string' || text.trim() === '') fail(`${label}.${language} must be a non-blank string`)
  }
  return value
}

async function build() {
  const diagnostics = []
  const plugins = []
  const iconFiles = new Map()

  const packuments = new Map()
  for (const entry of market.plugins) {
    if (typeof entry.name !== 'string' || !/^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/.test(entry.name)) {
      fail(`invalid package name ${JSON.stringify(entry.name)}`)
    }
    if (packuments.has(entry.name)) fail(`duplicate package ${entry.name}`)
    packuments.set(entry.name, undefined)
  }

  // Read the registry in bounded parallel batches: sequential reads for 120 packages take
  // minutes when the registry throttles, and one slow package must not block the rest.
  const names = [...packuments.keys()]
  const refresh = args.has('--refresh')
  let fetched = 0
  let next = 0
  async function fetchWorker() {
    while (next < names.length) {
      const name = names[next++]
      try {
        packuments.set(name, await packument(ROOT, name, { refresh, offline: OFFLINE }))
      } catch (error) {
        fail(`cannot read the npm registry entry for ${name}: ${error.message}`)
      }
      fetched += 1
      if (fetched % 20 === 0) console.log(`  registry ${fetched}/${names.length}`)
    }
  }
  await Promise.all(Array.from({ length: 8 }, fetchWorker))

  // Download counts come from market.json's sort keys: scripts/select.mjs refreshes them
  // from the catalog snapshot, while this build only re-reads package facts from npm.
  for (const entry of market.plugins) {
    const document = packuments.get(entry.name)

    const versions = eligibleVersions(document)
    if (versions.length === 0) fail(`${entry.name} has no version with a bundle patch and a valid engines.dsh range`)

    const listed = versions.slice(0, MAX_LISTED_VERSIONS)
    const newest = latestManifest(document)?.manifest ?? document.versions[listed[0].version]

    const category = entry.category ?? 'other'
    if (!Object.hasOwn(market.categories ?? {}, category)) fail(`${entry.name} uses undeclared category ${category}`)
    const labels = entry.labels ?? []
    for (const label of labels) {
      if (!Object.hasOwn(market.labels ?? {}, label)) fail(`${entry.name} uses undeclared label ${label}`)
    }

    const relativeIcon = entry.icon ?? `icons/${slugOf(entry.name)}.svg`
    assertRelativePath(relativeIcon, `${entry.name} icon`)
    if (entry.icon === undefined) iconFiles.set(relativeIcon, iconSvg(entry.name))

    const sortKeys = entry.sortKeys ?? {}
    for (const [key, value] of Object.entries(sortKeys)) {
      if (!Object.hasOwn(market.sortKeys ?? {}, key)) fail(`${entry.name} uses undeclared sort key ${key}`)
      if (typeof value !== 'number' || !Number.isFinite(value)) fail(`${entry.name} sort key ${key} must be a finite number`)
    }

    const author = entry.author ?? authorOf(newest)
    const homepage = entry.homepage ?? (typeof newest.homepage === 'string' ? newest.homepage : undefined)
    const repository = entry.repository ?? repositoryOf(newest)

    const plugin = {
      name: entry.name,
      title: localized(entry.title ?? titleFromName(entry.name), `${entry.name}.title`),
      description: localized(entry.description ?? newest.description ?? 'A DeepSeek Harness plugin bundle.', `${entry.name}.description`),
      icon: relativeIcon,
      ...(author === undefined ? {} : { author }),
      ...(homepage === undefined ? {} : { homepage }),
      ...(repository === undefined ? {} : { repository }),
      metadata: {
        category,
        labels,
        keywords: Array.isArray(newest.keywords) ? newest.keywords.filter((keyword) => typeof keyword === 'string') : [],
        sortKeys,
      },
      'dist-tags': tagMap(document, listed),
      versions: listed.map((version) => ({
        version: version.version,
        publishTimestamp: version.publishTimestamp,
        source: { type: 'npm' },
        engines: version.enginesDsh === undefined ? {} : { dsh: version.enginesDsh },
      })),
    }
    plugins.push(plugin)
  }

  const index = {
    format: 1,
    title: localized(market.title ?? 'DSH Plugin Market', 'title'),
    description: localized(market.description ?? 'Community plugin bundles for DeepSeek Harness.', 'description'),
    metadata: {
      categories: market.categories ?? {},
      labels: market.labels ?? {},
      sortKeys: market.sortKeys ?? {},
    },
    plugins,
  }

  const serialized = `${JSON.stringify(index, null, 2)}\n`
  const indexPath = join(ROOT, 'index.json')

  if (CHECK) {
    const current = existsSync(indexPath) ? await readFile(indexPath, 'utf8') : ''
    if (current !== serialized) {
      console.error('index.json is stale: run `npm run build` and commit the result')
      process.exitCode = 1
    } else {
      console.log(`index.json is up to date (${plugins.length} plugins)`)
    }
    for (const [path, content] of iconFiles) {
      const file = join(ROOT, path)
      const existing = existsSync(file) ? await readFile(file, 'utf8') : ''
      if (existing !== content) {
        console.error(`${path} is stale: run \`npm run build\` and commit the result`)
        process.exitCode = 1
      }
    }
    return
  }

  await mkdir(join(ROOT, 'icons'), { recursive: true })
  for (const [path, content] of iconFiles) {
    const file = join(ROOT, path)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, content)
  }
  // Drop artwork left behind by plugins that are no longer listed.
  for (const file of await readdir(join(ROOT, 'icons'))) {
    if (file.endsWith('.svg') && !iconFiles.has(`icons/${file}`)) await unlink(join(ROOT, 'icons', file))
  }
  await writeFile(indexPath, serialized)
  console.log(`index.json written: ${plugins.length} plugins, ${plugins.reduce((count, plugin) => count + plugin.versions.length, 0)} versions`)
  for (const diagnostic of diagnostics) console.warn(`warning: ${diagnostic}`)
}

await build()
