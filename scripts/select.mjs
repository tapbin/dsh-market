/**
 * Select the plugins this market publishes, ranked by weekly npm downloads.
 *
 * Candidate discovery comes from the community catalog at https://awesome-dsh-plugin.com:
 * its index lists npm bundles in format 1, and its plugin records carry a weekly download
 * snapshot. Every selected package is still re-read from npm by build.mjs, which is what
 * the published index claims.
 *
 * Usage: node scripts/select.mjs [--limit 200] [--refresh]
 */
import { readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import semver from 'semver'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const args = process.argv.slice(2)
const LIMIT = args.includes('--limit') ? Number(args[args.indexOf('--limit') + 1]) : 200
const REFRESH = args.includes('--refresh')
const RUNTIME = '0.2.2-rc.5'
const RECENT_DAYS = 120
const INDEX_URL = 'https://awesome-dsh-plugin.com/index.json'
const PLUGINS_URL = 'https://awesome-dsh-plugin.com/plugins.json'

function cachedFile(name) {
  return join(ROOT, '.cache', name)
}

async function load(url, name, ttlHours = 24) {
  const file = cachedFile(name)
  if (!REFRESH && existsSync(file)) {
    const cached = JSON.parse(await readFile(file, 'utf8'))
    if (Date.now() - (cached.fetchedAt ?? 0) < ttlHours * 60 * 60 * 1000) return cached.value
  }
  console.log(`fetching ${url} ...`)
  const response = await fetch(url, { headers: { 'user-agent': 'dsh-market-index-builder' }, signal: AbortSignal.timeout(180_000) })
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`)
  const value = await response.json()
  await writeFile(file, JSON.stringify({ fetchedAt: Date.now(), value }))
  return value
}

const catalog = await load(INDEX_URL, 'catalog-index.json')
const records = await load(PLUGINS_URL, 'catalog-plugins.json')

const popularity = new Map()
for (const record of records.plugins ?? []) {
  const name = record.npm ?? record.name
  if (typeof name !== 'string') continue
  const downloads = typeof record.downloads === 'number' ? record.downloads : 0
  const previous = popularity.get(name)
  if (previous === undefined || downloads > previous.downloads) {
    popularity.set(name, { downloads, stars: typeof record.stars === 'number' ? record.stars : 0 })
  }
}

const now = Date.now() / 1000
function text(value) {
  if (typeof value === 'string') return value
  if (value === null || typeof value !== 'object') return undefined
  return value.zh ?? value.en
}

const candidates = []
for (const plugin of catalog.plugins ?? []) {
  const version = plugin.versions?.[0]
  if (version === undefined) continue
  if (plugin.name.startsWith('@deepseek-ai/')) continue
  if (now - version.publishTimestamp > RECENT_DAYS * 86400) continue
  if (version.engines?.dsh !== undefined && !semver.satisfies(RUNTIME, version.engines.dsh, { includePrerelease: true })) continue
  if (plugin.repository?.url === undefined) continue
  const en = text(plugin.description?.en ?? plugin.description)
  const zh = text(plugin.description?.zh)
  if (typeof en !== 'string' || en.trim().length < 40) continue
  if (typeof zh !== 'string' || zh.trim().length < 10) continue
  const measured = popularity.get(plugin.name)
  candidates.push({
    name: plugin.name,
    description: { en: en.trim(), zh: zh.trim() },
    homepage: plugin.homepage,
    category: plugin.metadata?.category ?? 'other',
    publishTimestamp: version.publishTimestamp,
    downloads: measured?.downloads ?? 0,
    stars: measured?.stars ?? 0,
  })
}

console.log(`catalog: ${catalog.plugins?.length ?? 0} entries, candidates: ${candidates.length}`)
console.log(`candidates with a download snapshot: ${candidates.filter((candidate) => candidate.downloads > 0).length}`)

const ranked = candidates
  .filter((candidate) => candidate.downloads > 0)
  .sort((left, right) => right.downloads - left.downloads || right.publishTimestamp - left.publishTimestamp)

const chosen = ranked.slice(0, LIMIT)
console.log(`keeping the ${chosen.length} most downloaded:`)
for (const candidate of chosen.slice(0, 20)) console.log(`  ${String(candidate.downloads).padStart(8)}  ${candidate.name}`)

const featured = new Set(chosen.slice(0, 12).map((candidate) => candidate.name))
const categoryTitles = catalog.metadata?.categories ?? {}
const usedCategories = [...new Set(chosen.map((candidate) => candidate.category))].sort()
const market = {
  title: { en: 'DSH Plugin Market', zh: 'DSH 插件市场' },
  description: {
    en: 'DeepSeek Harness plugin bundles from npm, ordered by weekly downloads. Every listed version declares a bundle patch and is re-read from the registry.',
    zh: '按 npm 周下载量排序的 DeepSeek Harness 插件索引，全部来自 npm；每个列出版本都声明了 bundle patch，并重新从 registry 读取核对。',
  },
  categories: Object.fromEntries(
    usedCategories.map((id) => {
      const declaration = categoryTitles[id]
      const title = declaration?.title ?? declaration ?? { en: id, zh: id }
      return [id, { title: typeof title === 'string' ? { en: title, zh: title } : title }]
    }),
  ),
  labels: {
    featured: { title: { en: 'Featured', zh: '精选' } },
  },
  sortKeys: {
    downloads: { title: { en: 'Weekly downloads', zh: '周下载量' }, order: 'desc' },
    stars: { title: { en: 'GitHub stars', zh: 'GitHub 星标' }, order: 'desc' },
  },
  plugins: chosen.map((candidate) => ({
    name: candidate.name,
    description: candidate.description,
    category: candidate.category,
    labels: featured.has(candidate.name) ? ['featured'] : [],
    sortKeys: { downloads: candidate.downloads, ...(candidate.stars > 0 ? { stars: candidate.stars } : {}) },
    ...(typeof candidate.homepage === 'string' ? { homepage: candidate.homepage } : {}),
  })),
}

await writeFile(join(ROOT, 'market.json'), `${JSON.stringify(market, null, 2)}\n`)
console.log(`market.json written: ${market.plugins.length} plugins across ${usedCategories.length} categories`)
