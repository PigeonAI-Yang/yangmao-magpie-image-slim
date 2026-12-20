# 发版流程

这个仓库通过 PR + GitHub Actions 发版，不直接往 `main` 推代码。

1. 从 `main` 开分支（例如 `release/v0.2.0` 或 `fix/xxx`），完成代码和文档修改。
2. 同步更新版本说明：
   - `package.json` 的 `version`；
   - `README.md` 的「版本更新」和 `README.en.md` 的「Release notes」里加上同一个 `vX.Y.Z` 的说明。
3. 开 PR，等 `CI` 工作流全绿后合并到 `main`。
4. 在合并后的 `main` 上打 tag 并推送：

   ```powershell
   git tag v0.2.0
   git push origin v0.2.0
   ```

   `Release` 工作流会检查 tag 与 `package.json` 版本一致、两份 README 都有该版本说明、测试通过，然后用 README 里的说明创建 GitHub Release。

Magpie 安装 `github:PigeonAI-Yang/yangmao-magpie-image-slim#vX.Y.Z` 时，用的就是对应 tag 上的代码。
