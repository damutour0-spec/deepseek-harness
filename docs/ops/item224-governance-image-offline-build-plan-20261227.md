# 波次2新治理镜像离线构建/校验方案（item 224；NOT RUN）

- 授权：Owner **2026-12-27 18:10 CST** 经决策助理 item **222** event **e3240** 书面批准**波次1纯离线准备**。本文件覆盖 item **224**，并服务 item **220** 与 item **221** 批①。
- 状态：**方案 / NOT RUN**。本机没有执行 `docker build`，没有 image id，没有 config digest，没有 archive sha256。下文命令是预期命令。**不伪造**构建 PASS。
- 基线：`feat/eaagp001-ontology-skill` **`4c46b0ff410e92254201a975cd42f9afff9176ca`**（PR #184）。已包含 PR **#170** merge `14c1f79ad994a59a1a4d39d83b58e52e1a7bf8e4`、PR **#172** merge `bbc2ba68b8e9fd212c5c89da069f130fbc01778e`、PR **#174** merge `25375c6d5d345d696af9c78729819bcbf8476ea8`、PR **#180** merge `f7587116dda29ced70f62ddf4bc078a1bc8bfcee`。
- 生产镜像保持 `deploy-governance:window1-407bc56-20261225` = `sha256:830ec81cf13fc5bba021ff35ebc6d5886fdaa1d421dc124eab929614e1953917`。本方案**不替换**该镜像，不给它打新 tag，不部署，不 push registry。
- 排除：D3 字面 ToolGrant（`public.tool_grant` / ADR-0010）继续剥离，暂不立项，不进入构建验收。D2 真实引擎 RAGFlow / ContextForge 继续凭据驱动 **NOT RUN**，不在本方案执行，不得写成通过。
- 登记：item 222 event e3240；item 224；item 220；item 221。禁止 docker push。

## 1. 构建上下文

上下文只来自上述 commit 的 `governance/` 目录，与 `governance/Dockerfile` 一致：`package.json`、`package-lock.json`、`tsconfig.json`、`src/`、`config/`、`scripts/`、`public/`、`db/`。构建在隔离目录进行。

禁止进入上下文的内容：生产 `.env`、生产 compose、任何 secret/凭据/私钥、生产 CA、`node.win.1` 目录、72h 保留对象 `RBK-ITEM117-NODE-20261227-121738`、备份 191、staging、解包目录、`$E` 23 文件。不使用会拉取生产依赖的 `--target`。不修改生产 compose 或生产 `.env`。

## 2. 预期命令（本轮不执行）

在未来、且仅在离线 PR 经 A/C PASS 并由 Owner 另行书面授权之后，才允许在隔离构建机上执行。本轮看到这些命令只表示计划。

```text
git archive --format=tar.gz -o gov-wave2-4c46b0ff410e.tar.gz 4c46b0ff410e92254201a975cd42f9afff9176ca:governance
# 解包到隔离空目录后：
docker build --pull=false -t deploy-governance:wave2-lab-NOTRUN .
docker image inspect --format "{{.Id}}" deploy-governance:wave2-lab-NOTRUN
```

`docker build --pull=false` 避免向 registry 拉生产依赖。禁止 `docker push`。禁止 `docker tag` 到 `deploy-governance:window1-407bc56-20261225`。镜像 tag 在真正构建前保持 `deploy-governance:wave2-lab-NOTRUN` 这个占位名，构建后改成含实际短 SHA 的新 tag，且不得覆盖生产 tag。

## 3. 构建后校验清单（未执行）

真正构建之后才填写，且每一项都要有命令输出。缺任何一项保持 NOT RUN，不得写成 PASS。

| 项 | 判据 |
|---|---|
| 来源 | archive 的 git commit 等于 `4c46b0ff410e92254201a975cd42f9afff9176ca`；archive sha256 现场计算 |
| image id | `docker image inspect` 的 `Id` 为 `sha256:` 加 64 位十六进制，且不等于生产 `sha256:830ec81cf13fc5bba021ff35ebc6d5886fdaa1d421dc124eab929614e1953917` |
| config digest | 对 `docker image inspect` 的 `.Config` JSON 做 sha256。Dockerfile 当前没有 SOURCE 标签，不发明标签值 |
| RepoDigests | 为空。非空表示已 push，判 FAIL |
| healthz | 只在后续隔离 LAB 内，用 SAN 匹配的 `https://localhost:<lab-port>/healthz` 看 HTTP 200。不打生产 healthz，不把生产 200 当成新镜像通过 |
| 版本 | 镜像内迁移与治理版本来自该 commit 的 `governance/`，不从生产容器复制 |
| 不替换 | 生产容器镜像仍是 `830ec81c`，RestartCount 与 StartedAt 不变 |

## 4. 禁止项

- 不取生产 secrets，不把 secret 写入构建日志。
- 不带生产 target，不 `--pull` 生产镜像。
- 不触碰 72h 保留，不触碰 `node.win.1`。
- 不修改生产 compose / `.env`。
- 不 push registry，不部署，不启动远端 LAB，不在远端构建。
- 不把本文件的 NOT RUN 改写成 image id 或构建 PASS。不伪造。

## 5. 机器可读记录

本记录是本 PR 的事实。`imageBuild` 必须保持 `NOT_RUN`，`imageId` / `configDigest` / `archiveSha256` 必须为 null。

```json
{
  "schema": "wave2-offline-image-plan-20261227",
  "imageBuild": "NOT_RUN",
  "imageId": null,
  "configDigest": null,
  "archiveSha256": null,
  "sourceCommit": "4c46b0ff410e92254201a975cd42f9afff9176ca",
  "replacesProductionImage830ec81c": false,
  "pushed": false,
  "deployed": false,
  "productionWrite": false,
  "remoteLab": false,
  "remoteBuild": false,
  "touchesNodeWin1": false,
  "windowStarted": false
}
```
