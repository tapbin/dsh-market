# 贡献指南

## 收录一个插件

1. 确认插件已在 npm 发布，且 `package.json` 里有 `dsh.bundle`（DSH 只会安装带 bundle patch 的包）。
2. 在 `market.json` 的 `plugins` 数组里加一条：

   ```json
   {
     "name": "your-package-name",
     "description": { "en": "One sentence.", "zh": "一句话说明。" },
     "category": "tools",
     "labels": []
   }
   ```

   `category` 必须是 `market.json` 里 `categories` 已声明的 id；`labels` 同理。

3. 本地跑：

   ```bash
   npm ci
   npm run build
   npm run validate -- --verify-registry
   ```

4. 提交 `market.json`、`index.json` 和 `icons/` 的改动，开 PR。不要手改 `index.json`，它由脚本生成。

## 收录标准

- 真实 npm 包，最新版本声明 `dsh.bundle`；
- `engines.dsh`（如有）与当前 DSH 线兼容；
- 最近 120 天有发布；
- 有可读的英文和中文描述、可访问的仓库地址；
- 不接受空壳、纯营销或明显重复的包。

## 移除

如果插件不再维护、下载量极低、被 npm 下架，或存在安全问题，请在 PR 里把它从 `market.json` 删除并说明原因。
