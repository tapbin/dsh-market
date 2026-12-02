/**
 * Shared helpers for building the DSH plugin market index (format 1).
 *
 * The reader contract lives in @deepseek-ai/dsh-plugin-market-index; this module only
 * collects and shapes data from npm so that the generated document satisfies it.
 */
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import semver from 'semver'

export const REGISTRY = 'https://registry.npmjs.org'
export const USER_AGENT = 'dsh-market-index-builder'
export const MAX_LISTED_VERSIONS = 20
export const CACHE_TTL_MS = 6 * 60 * 60 * 1000

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export async function fetchJson(url, attempt = 0) {
  try {
    const response = await fetch(url, {
      headers: { 'user-agent': USER_AGENT, accept: 'application/json' },
      signal: AbortSignal.timeout(60_000),
    })
    if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`)
    return await response.json()
  } catch (error) {
    if (attempt >= 3) throw error
    await sleep(600 * (attempt + 1))
    return fetchJson(url, attempt + 1)
  }
}

export function cacheDir(root, name) {
  const dir = join(root, '.cache', name)
  return dir
}

/** Read a cached JSON file, refreshing it when missing, stale, or explicitly refreshed. */
export async function cachedJson(root, folder, key, url, { refresh = false, ttl = CACHE_TTL_MS, offline = false } = {}) {
  const dir = cacheDir(root, folder)
  const file = join(dir, `${createHash('sha1').update(key).digest('hex')}.json`)
  if (!refresh && existsSync(file)) {
    const cached = JSON.parse(await readFile(file, 'utf8'))
    if (offline || Date.now() - (cached.fetchedAt ?? 0) < ttl) return cached.value
  }
  if (offline) throw new Error(`no cached copy of ${key}`)
  const value = await fetchJson(url)
  await mkdir(dir, { recursive: true })
  await writeFile(file, JSON.stringify({ fetchedAt: Date.now(), value }))
  return value
}

export function packument(root, name, options) {
  const url = `${REGISTRY}/${encodeURIComponent(name).replace('%40', '@')}`
  return cachedJson(root, 'packuments', name, url, options)
}

export function validEngineRange(range) {
  if (typeof range !== 'string' || range.trim() === '' || range.startsWith('workspace:')) return undefined
  return semver.validRange(range) === null ? undefined : range
}

/**
 * Every version that declares a bundle patch and, when it declares `engines.dsh`,
 * a range the reader accepts. Sorted newest first.
 */
export function eligibleVersions(packument) {
  const times = packument.time ?? {}
  const versions = []
  for (const [version, manifest] of Object.entries(packument.versions ?? {})) {
    if (manifest?.dsh?.bundle === undefined || manifest.dsh.bundle === null) continue
    if (!semver.valid(version)) continue
    const declared = manifest?.engines?.dsh
    const enginesDsh = declared === undefined ? undefined : validEngineRange(declared)
    if (declared !== undefined && enginesDsh === undefined) continue
    const published = Date.parse(times[version] ?? '')
    if (!Number.isFinite(published)) continue
    versions.push({
      version,
      publishTimestamp: Math.floor(published / 1000),
      enginesDsh,
    })
  }
  versions.sort((left, right) => semver.rcompare(left.version, right.version))
  return versions
}

export function latestManifest(packument) {
  const latest = packument['dist-tags']?.latest
  return latest === undefined ? undefined : { latest, manifest: packument.versions?.[latest] }
}

/** Turn an npm repository declaration into the display URL and directory the format accepts. */
export function repositoryOf(fields) {
  const raw = fields?.repository
  if (raw === undefined || raw === null) return undefined
  let url = typeof raw === 'string' ? raw : raw.url
  let directory = typeof raw === 'object' && raw !== null ? raw.directory : undefined
  if (typeof url !== 'string') return undefined
  url = url.trim()
  const shorthand = /^(github|gitlab|bitbucket):(.+)$/.exec(url)
  if (shorthand !== null) {
    const host = { github: 'https://github.com', gitlab: 'https://gitlab.com', bitbucket: 'https://bitbucket.org' }[shorthand[1]]
    url = `${host}/${shorthand[2]}`
  }
  url = url.replace(/^git\+/, '').replace(/^git:\/\//, 'https://').replace(/^ssh:\/\/git@/, 'https://').replace(/^git@([^:]+):/, 'https://$1/')
  url = url.replace(/\.git$/, '')
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    return undefined
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return undefined
  parsed.username = ''
  parsed.password = ''
  parsed.search = ''
  parsed.hash = ''
  const link = parsed.href.replace(/\/$/, '')
  const clean = typeof directory === 'string' ? directory.replace(/^\.?\//, '').replace(/\/$/, '') : undefined
  const segments = clean?.split('/') ?? []
  const directoryOk =
    clean !== undefined && clean !== '' && segments.every((segment) => segment !== '.' && segment !== '..' && /^[A-Za-z0-9._@+-]+$/.test(segment))
  return { url: link, ...(directoryOk ? { directory: clean } : {}) }
}

export function authorOf(fields) {
  const author = fields?.author
  if (typeof author === 'string') {
    const name = author.replace(/<[^>]*>/g, '').replace(/\([^)]*\)/g, '').trim()
    return name === '' ? undefined : name
  }
  if (author !== null && typeof author === 'object' && typeof author.name === 'string' && author.name.trim() !== '') return author.name.trim()
  return undefined
}

const WORD = /[-_.\s]+/g

/** A readable fallback title from the package name: `@scope/dsh-git-panel` -> `Git Panel`. */
export function titleFromName(name) {
  const bare = name.includes('/') ? name.slice(name.indexOf('/') + 1) : name
  const stripped = bare.replace(/^dsh[-_]?/, '')
  return stripped
    .split(WORD)
    .filter(Boolean)
    .map((word) => (word.length <= 2 ? word.toUpperCase() : word[0].toUpperCase() + word.slice(1)))
    .join(' ')
}

export function slugOf(name) {
  return name.replace(/^@/, '').replace(/[/\\]/g, '-').replace(/[^A-Za-z0-9._-]/g, '-')
}

/** Deterministic, dependency-free SVG artwork so every entry has an icon of its own. */
export function iconSvg(name) {
  const hash = createHash('sha1').update(name).digest()
  const hue = hash[0] * 360 / 256
  const hue2 = (hue + 42) % 360
  const bare = name.includes('/') ? name.slice(name.indexOf('/') + 1) : name
  const letters = bare
    .replace(/^dsh[-_]?/, '')
    .split(WORD)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0].toUpperCase())
    .join('') || 'D'
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" role="img" aria-label="${letters}">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="hsl(${hue.toFixed(0)} 72% 58%)"/>
      <stop offset="1" stop-color="hsl(${hue2.toFixed(0)} 72% 44%)"/>
    </linearGradient>
  </defs>
  <rect width="64" height="64" rx="14" fill="url(#g)"/>
  <text x="32" y="41" text-anchor="middle" font-family="Segoe UI, system-ui, sans-serif" font-size="26" font-weight="600" fill="#fff">${letters}</text>
</svg>
`
}

export function tagMap(packument, versions) {
  const allowed = new Set(versions.map((version) => version.version))
  const tags = {}
  for (const [tag, version] of Object.entries(packument['dist-tags'] ?? {})) {
    if (allowed.has(version)) tags[tag] = version
  }
  return tags
}

/** Relative `path` names must satisfy the format's segment rule. */
export function assertRelativePath(path, label) {
  const segments = path.split('/')
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..' || !/^[A-Za-z0-9._@+-]+$/.test(segment))) {
    throw new Error(`${label} is not a valid relative path: ${path}`)
  }
  return path
}
