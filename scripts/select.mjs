/**
 * Select the curated set of plugins published by this market.
 *
 * Source: the community catalog at https://awesome-dsh-plugin.com (format 1, refreshed daily).
 * We only use it to find candidate package names; every entry is later re-read from npm by
 * build.mjs, which is what the published index claims.
 *
 * Selection is editorial: compatible, recently published, described in both languages,
 * spread across the catalog's categories. No popularity metric is used.
 *
 * Usage:
 *   node scripts/select.mjs [--limit 120] [--refresh]
 */
import { writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import semver from 'semver'
import { cachedJson } from './lib.mjs'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const args = process.argv.slice(2)
const LIMIT = args.includes('--limit') ? Number(args[args.indexOf('--limit') + 1]) : 120
const REFRESH = args.includes('--refresh')
const CATALOG_URL = 'https://awesome-dsh-plugin.com/index.json'
const RUNTIME = '0.2.2-rc.5'
const RECENT_DAYS = 120

const catalog = await cachedJson(ROOT, 'catalog', 'awesome', CATALOG_URL, { refresh: REFRESH, ttl: 24 * 60 * 60 * 1000 })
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
  candidates.push({
    name: plugin.name,
    description: { en: en.trim(), zh: zh.trim() },
    homepage: plugin.homepage,
    category: plugin.metadata?.category ?? 'other',
    publishTimestamp: version.publishTimestamp,
  })
}

console.log(`catalog: ${catalog.plugins?.length ?? 0} entries, candidates: ${candidates.length}`)

const byCategory = new Map()
for (const candidate of candidates) {
  const list = byCategory.get(candidate.category) ?? []
  list.push(candidate)
  byCategory.set(candidate.category, list)
}

for (const list of byCategory.values()) list.sort((left, right) => right.publishTimestamp - left.publishTimestamp)

const perCategory = Math.max(3, Math.ceil(LIMIT / Math.max(1, byCategory.size)))
const selected = []
for (const list of byCategory.values()) selected.push(...list.slice(0, perCategory))
selected.sort((left, right) => right.publishTimestamp - left.publishTimestamp)
const chosen = selected.slice(0, LIMIT)

const categoryTitles = catalog.metadata?.categories ?? {}
const usedCategories = [...new Set(chosen.map((candidate) => candidate.category))].sort()
const market = {
  title: { en: 'DSH Plugin Market', zh: 'DSH 插件市场' },
  description: {
    en: 'A curated, verified index of DeepSeek Harness plugin bundles from npm. Every listed version declares a bundle patch and is re-read from the registry.',
    zh: '精选并校验过的 DeepSeek Harness 插件索引，全部来自 npm；每个列出版本都声明了 bundle patch，并重新从 registry 读取核对。',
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
  plugins: chosen.map((candidate) => ({
    name: candidate.name,
    description: candidate.description,
    category: candidate.category,
    labels: [],
    ...(typeof candidate.homepage === 'string' ? { homepage: candidate.homepage } : {}),
  })),
}

await writeFile(join(ROOT, 'market.json'), `${JSON.stringify(market, null, 2)}\n`)
console.log(`market.json written: ${market.plugins.length} plugins across ${usedCategories.length} categories`)
console.log(chosen.slice(0, 12).map((candidate) => candidate.name).join(', '))
