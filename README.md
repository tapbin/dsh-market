# DSH 插件市场（GitHub Pages 索引源）

一个可直接添加到 DeepSeek Harness「发现」页的**插件市场索引源**，按 DSH 的 plugin market index format 1 发布。

- 索引地址：`https://tapbin.github.io/dsh-market/index.json`
- 网页预览：`https://tapbin.github.io/dsh-market/`
- 仓库：`https://github.com/tapbin/dsh-market`
- 每个列出的版本都来自 npm registry，并在构建时重新核对包名、版本、发布时间、`engines.dsh`，以及该版本确实声明了 `dsh.bundle`。

## 在 DSH 里使用

1. 打开 **插件 → 发现**；
2. 点 **添加索引源**，填入上面的 `index.json` 地址；
3. 浏览、确认来源后安装。安装仍然经过 DSH 的确认对话框，索引本身没有任何安装权限。

也可以直接命令行安装某个插件：

```bash
dsh plugin add <name>
```

## 收录标准

- 是 npm 上真实发布的 DSH bundle（`package.json` 中声明了 `dsh.bundle`）；
- 声明的 `engines.dsh`（如果有）能被当前 DSH 版本接受；
- 最近 120 天内发布过，仓库和描述可读；
- **按 npm 周下载量排序**，取前 200 个；索引声明 `downloads` 与 `stars` 两个排序键，DSH 里可直接按周下载量排序。

候选名单和下载量来自社区目录 [awesome-dsh-plugin](https://awesome-dsh-plugin.com) 的每日快照，但**只当线索**：包名、版本、发布时间、`engines.dsh`、安装 spec 都由 `scripts/build.mjs` 重新从 npm 读取核对。

## 目录结构

```
market.json          策划清单：分类、标签、精选插件（人工编辑）
index.json           生成物：format 1 市场索引（不要手改）
icons/               生成物：每个插件一张确定性 SVG 图标
scripts/
  select.mjs         从社区目录挑选候选并生成 market.json
  build.mjs          market.json + npm → index.json
  validate.mjs       用 DSH 官方解析器校验 index.json
  site.mjs           渲染静态站点（_site/）
  lib.mjs            registry 读取、元数据归一化等共享逻辑
```

## 本地开发

```bash
npm ci
npm run build        # 刷新 npm 数据并写入 index.json / icons
npm run validate     # 用官方解析器 + 生成器义务校验
npm run site         # 生成落地页 index.html（以及本地预览用的 _site/）
node scripts/select.mjs --limit 120   # 重新挑选（会改写 market.json）
```

`npm run validate -- --verify-registry` 会额外把每个版本重新对一遍 npm（CI 用这个）。

## 自动更新

`.github/workflows/refresh.yml` 在每次推送、每天定时（03:17 UTC）和手动触发时：

1. 安装依赖；
2. `npm run build` 重新读取 npm，刷新版本与发布时间；
3. `npm run validate -- --verify-registry`；
4. 重新生成落地页 `index.html`；
5. 有变化就提交回仓库，GitHub Pages 直接从 `main` 分支发布（`.nojekyll` 已就位，不需要额外的部署工作流）。

## 安全与信任

- 索引是**第三方数据**，没有签名。标题、描述、图标、作者都由索引决定；DSH 只校验格式，不验证这些声明。
- 安装时 DSH 会重新检查目标包清单；但 npm 包本身由发布者控制，请只安装你信任的插件。
- 本仓库的"精选"只是编辑选择，不代表安全审计。

## License

MIT
