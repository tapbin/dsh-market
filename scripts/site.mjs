/**
 * Render the published site: index.json, icons, and a static landing page.
 *
 * Usage: node scripts/site.mjs
 */
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseMarketIndex } from '@deepseek-ai/dsh-plugin-market-index'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const OUT = join(ROOT, '_site')
const SITE_URL = process.env.MARKET_URL ?? 'https://example.github.io/dsh-market/'

const index = parseMarketIndex(JSON.parse(await readFile(join(ROOT, 'index.json'), 'utf8')), `${SITE_URL}index.json`)

const escape = (value) => String(value).replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character])
const pick = (text) => (typeof text === 'string' ? text : text?.zh ?? text?.en ?? '')

const cards = index.plugins
  .map((plugin) => {
    const title = escape(pick(plugin.title) || plugin.name)
    const description = escape(pick(plugin.description))
    const category = plugin.metadata.category === undefined ? '' : escape(index.metadata.categories[plugin.metadata.category]?.title?.zh ?? plugin.metadata.category)
    const downloads = plugin.metadata.sortKeys.downloads
    return `<li class="card">
      <img src="${escape(plugin.icon ?? '')}" alt="" width="56" height="56" loading="lazy">
      <div>
        <h2>${title}</h2>
        <p>${description}</p>
        <p class="meta"><code>${escape(plugin.name)}</code>${category === '' ? '' : ` · ${category}`}${downloads === undefined ? '' : ` · ↓${downloads.toLocaleString('en-US')}/周`}</p>
      </div>
    </li>`
  })
  .join('\n')

const html = `<!doctype html>
<html lang="zh">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(pick(index.title))}</title>
<style>
  :root { color-scheme: light dark; --bg: #fff; --fg: #1f2328; --muted: #656d76; --card: #f6f8fa; --line: #d0d7de; --accent: #0969da; }
  @media (prefers-color-scheme: dark) { :root { --bg: #0d1117; --fg: #e6edf3; --muted: #8b949e; --card: #161b22; --line: #30363d; --accent: #4493f8; } }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--fg); font: 16px/1.55 "Segoe UI", system-ui, sans-serif; }
  main { max-width: 960px; margin: 0 auto; padding: 48px 24px 72px; }
  h1 { font-size: 34px; margin: 0 0 8px; }
  .lead { color: var(--muted); margin: 0 0 28px; }
  .source { background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 14px 16px; margin: 0 0 32px; }
  .source code { word-break: break-all; }
  .source a { color: var(--accent); }
  ul { list-style: none; padding: 0; margin: 0; display: grid; gap: 12px; }
  .card { display: flex; gap: 16px; padding: 16px; background: var(--card); border: 1px solid var(--line); border-radius: 12px; }
  .card img { border-radius: 8px; flex: none; }
  .card h2 { font-size: 17px; margin: 0 0 4px; }
  .card p { margin: 0; color: var(--muted); font-size: 14px; }
  .card .meta { margin-top: 8px; font-size: 12.5px; }
  code { font-family: ui-monospace, "Cascadia Code", monospace; font-size: 12.5px; }
</style>
</head>
<body>
<main>
  <h1>${escape(pick(index.title))}</h1>
  <p class="lead">${escape(pick(index.description))} · ${index.plugins.length} plugins</p>
  <div class="source">
    在 DSH 中打开 <strong>插件 → 发现 → 添加索引源</strong>，填写：<br>
    <code>${escape(SITE_URL)}index.json</code><br>
    命令行安装单个插件：<code>dsh plugin add &lt;name&gt;</code>
  </div>
  <ul>
${cards}
  </ul>
</main>
</body>
</html>
`

// GitHub Pages serves the branch root, so the landing page lives beside index.json.
await writeFile(join(ROOT, 'index.html'), html)

await rm(OUT, { recursive: true, force: true })
await mkdir(OUT, { recursive: true })
await writeFile(join(OUT, 'index.json'), `${JSON.stringify(index, null, 2)}\n`)
await cp(join(ROOT, 'icons'), join(OUT, 'icons'), { recursive: true })
await writeFile(join(OUT, 'index.html'), html)
console.log(`site written: index.html and _site/ (${index.plugins.length} plugins)`)
