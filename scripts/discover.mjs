/**
 * Discover candidate bundles on the npm registry.
 *
 * Reads a list of package names (from npm search keywords or a file), fetches their full
 * packuments (cached under .cache/packuments), and reports which versions declare a
 * `dsh.bundle` patch plus a valid `engines.dsh` range.
 *
 * Usage:
 *   node scripts/discover.mjs               # search the registry for DSH keywords
 *   node scripts/discover.mjs --names a,b   # use an explicit list
 */
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import semver from 'semver'

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const CACHE = join(ROOT, '.cache', 'packuments')
const OUT = join(ROOT, 'data', 'candidates.json')
const REGISTRY = 'https://registry.npmjs.org'
const USER_AGENT = 'dsh-market-index-builder (+https://github.com/)'
const CONCURRENCY = 14
const SEARCH_QUERIES = ['keywords:dsh-plugin', 'keywords:dsh-bundle', 'keywords:deepseek-harness', 'dsh plugin deepseek harness']

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function cachePath(name) {
  return join(CACHE, `${createHash('sha1').update(name).digest('hex')}.json`)
}

async function fetchJson(url, attempt = 0) {
  try {
    const response = await fetch(url, {
      headers: { 'user-agent': USER_AGENT, accept: 'application/json' },
      signal: AbortSignal.timeout(60_000),
    })
    if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`)
    return await response.json()
  } catch (error) {
    if (attempt >= 3) throw error
    await sleep(500 * (attempt + 1))
    return fetchJson(url, attempt + 1)
  }
}

async function packument(name) {
  const file = cachePath(name)
  if (existsSync(file)) return JSON.parse(await readFile(file, 'utf8'))
  const document = await fetchJson(`${REGISTRY}/${encodeURIComponent(name).replace('%40', '@')}`)
  await writeFile(file, JSON.stringify(document))
  return document
}

function validRange(range) {
  if (typeof range !== 'string' || range.trim() === '' || range.startsWith('workspace:')) return undefined
  return semver.validRange(range) === null ? undefined : range
}

/** Project one packument into the fields the index needs. */
function project(name, document) {
  const times = document.time ?? {}
  const tags = document['dist-tags'] ?? {}
  const eligible = []
  for (const [version, manifest] of Object.entries(document.versions ?? {})) {
    if (manifest?.dsh?.bundle === undefined || manifest.dsh.bundle === null) continue
    if (!semver.valid(version)) continue
    const range = manifest.engines?.dsh
    const enginesDsh = range === undefined ? undefined : validRange(range)
    if (range !== undefined && enginesDsh === undefined) continue
    const published = times[version] === undefined ? Number.NaN : Date.parse(times[version]) / 1000
    if (!Number.isInteger(published) || published < 0) continue
    eligible.push({ version, publishTimestamp: Math.floor(published), enginesDsh })
  }
  eligible.sort((left, right) => semver.rcompare(left.version, right.version))
  const latest = tags.latest
  const manifest = latest === undefined ? undefined : document.versions?.[latest]
  return {
    name,
    latest,
    eligible,
    deprecated: typeof manifest?.deprecated === 'string' ? manifest.deprecated : undefined,
    description: manifest?.description,
    homepage: manifest?.homepage,
    keywords: manifest?.keywords,
    author: manifest?.author,
    repository: manifest?.repository,
    icon: manifest?.icon,
    license: manifest?.license,
  }
}

async function searchNames() {
  const names = new Set()
  for (const query of SEARCH_QUERIES) {
    const url = `${REGISTRY}/-/v1/search?size=250&text=${encodeURIComponent(query)}`
    const result = await fetchJson(url)
    for (const object of result.objects ?? []) names.add(object.package.name)
  }
  return [...names].sort()
}

async function mapPool(items, worker, size) {
  const results = new Array(items.length)
  let next = 0
  async function run() {
    while (next < items.length) {
      const index = next++
      try {
        results[index] = await worker(items[index], index)
      } catch (error) {
        results[index] = { name: items[index], error: String(error?.message ?? error) }
      }
    }
  }
  await Promise.all(Array.from({ length: size }, run))
  return results
}

async function main() {
  const flag = process.argv.indexOf('--names')
  const names = flag === -1 ? await searchNames() : process.argv[flag + 1].split(',').map((name) => name.trim()).filter(Boolean)
  console.log(`candidates: ${names.length}`)
  let done = 0
  const projected = await mapPool(
    names,
    async (name) => {
      const document = await packument(name)
      const result = project(name, document)
      done += 1
      if (done % 50 === 0) console.log(`  ${done}/${names.length}`)
      return result
    },
    CONCURRENCY,
  )
  const bundles = projected
    .filter((entry) => entry && entry.error === undefined && (entry.eligible?.length ?? 0) > 0)
    .sort((left, right) => left.name.localeCompare(right.name))
  const errors = projected.filter((entry) => entry?.error !== undefined)
  await mkdir(join(ROOT, 'data'), { recursive: true })
  await writeFile(OUT, `${JSON.stringify({ generatedAt: new Date().toISOString(), bundles, errors }, null, 2)}\n`)
  console.log(`bundles with installable versions: ${bundles.length}`)
  console.log(`errors: ${errors.length}`)
}

await main()
