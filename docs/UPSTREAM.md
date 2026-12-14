# 与上游同步

上游仓库：<https://github.com/basketikun/infinite-canvas>

本分支的上游基线：

```text
63f6c597911a18954ea7ae26aa0b56dea27fbfce
fix(sponsors): 更新秘塔科技赞助文案与链接
```

`main` 在开始这次开发时与该提交相同。tela 的改动放在独立提交里，不改写上游历史，也不强推 `main`。

## 以后合并上游

在本机克隆里操作。`origin` 指向本仓库，`upstream` 指向上游。

```bash
git remote add upstream https://github.com/basketikun/infinite-canvas.git
git fetch upstream
git checkout main
git merge upstream/main
```

有冲突时只解决冲突，不要顺手重排上游文件。优先保留上游对画布、插件和本地服务的改动，再把 `packages/tela` 与 `apps/web` 里的接入接回去。

合并后在仓库根目录检查：

```bash
pnpm install
pnpm --filter @tela/canvas test
pnpm --filter @tela/canvas typecheck
pnpm --filter @infinite-canvas/web build
```

`pnpm test` 会跑工作区里所有带测试脚本的包。通过后再把更新后的 `main` 推到 `origin`。功能分支用普通推送更新，不对 `main` 或功能分支强推。

## 功能分支怎么跟

`main` 吃进上游之后，把正在开发的分支变基或合并到新的 `main` 上，解决 `packages/tela` 与 `apps/web/vite.config.ts`、`apps/web/src/bootstrap.tsx` 附近的冲突，再跑上面的检查。

画布行为仍以 `packages/workbench` 和 `packages/plugin-sdk` 为准。同步时不要把这些目录整份挪走或按 tela 的目录习惯重排。

## 记录基线

每次完成一次上游合并，把新的上游提交 SHA 和说明写回本节，替换上面的基线。
