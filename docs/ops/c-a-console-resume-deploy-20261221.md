# C-A 控制台恢复入口部署记录（2026-12-21）

- 目的：C-A 备选——夹具页丢失 listingId 后，可按已有 listingId 恢复并发布
- 代码：PR #140 → merged `5443e5a`
- 变更：`console/src/components/platform/FixtureListingPage.tsx` 新增“已有 listingId”输入 + **载入已有 Listing**（只读载入，不创建/不修改）；`fixture-listing-page.test.tsx` 12/12
- 校验：`tsc --noEmit -p tsconfig.app.json` exit 0；`npm run build` 成功；资产 `index-TDzATNgT.js`
- 部署：`/opt/eaagp/console/dist` 已替换
  - 备份：`/opt/eaagp/console/dist.bak-fixture-resume-20261221T1451Z.tgz`
  - 旧目录：`/opt/eaagp/console/dist.bak-fixture-resume-dir`
- 验证：`https://eaagp.lcetron.com:4433/console/` → 200；`/console/assets/index-TDzATNgT.js` → 200
- **2026-12-21 15:10 修复**：Caddy 的 `/srv/console` bind mount 绑定的是旧目录 inode；`mv dist -> dist.bak...` 后 Caddy 仍服务旧 dist（旧 index 引用 `index-DVqt9GDl.js`）→ 用户打开空白/旧页。已 `docker restart deploy-caddy-1` 重新挂载；现 `/console/` 返回 index 引用 `assets/index-TDzATNgT.js`（200）。
- 未改后端/治理面/PDP/节点；市场写窗口仍 OPEN（18:00 复核）

## 使用（刘）
1. 控制台刷新页面（如仍显示旧页面，Ctrl+F5 / 关闭重开）
2. 「任务、岗位与发布」→「Listing 固定夹具」
3. 在“已有 listingId”输入 `lst_f2dccae28a12430c`
4. 点 **载入已有 Listing** → 页面读取 listing + approval（应显示 APPROVED 2/2）
5. 点 **发布 Listing** → 成功后 `PUBLISHED`
6. 把结果发 B 线；继续 能力申请 → 双票 → Activate Grant

## 回滚
恢复备份 tar 到 `/opt/eaagp/console/dist` 即可；不影响后端数据。
