# C1 部署窗口 · healthz 502 只读诊断

- 范围：只读。没有再次部署，没有 `up`、没有 build、没有改 tag、没有改 `.env.prod`。
- 诊断时间：2026-12-03T17:56:31Z
- 当场 healthz：200。运行镜像仍是 `sha256:48684e185c05a0f5cd0a17295309ff3c5cf3b2a1451efa738e97e7572815bf51`
- 结论：两次 502 都是 Caddy 在 governance 还没监听 `:3000` 时返回的 `connection refused`。新镜像没有留下崩溃、注册表断言失败或迁移错误的证据。脚本把第一次 502 当成最终失败，所以新容器在启动约 29 秒后被 R4 手动停掉。

## 1. 失败的新容器

`docker ps -a` 里已经没有这只容器。`docker compose up --force-recreate` 在 R4 时把它 destroy 了，json 日志一起被删掉。镜像还在：

`sha256:0e2c72f74802e55971bac0e786eda45e0b34a3e81ef377fd21590d803ae43068`，创建于 2026-12-04T01:51:04+08:00。

daemon 事件和 journal 对得上这只容器，ID `69cf2f35e45e`：

| 时刻 (UTC) | 事件 |
|---|---|
| 17:51:06 | 一次性容器 `adoring_wu`（`1af91699a799`）创建后立刻 die/destroy。这是部署脚本 `docker run --rm` 检查 `audience-registry.js`，不是服务进程 |
| 17:51:18 | 新容器 `69cf2f35e45e` 改名为 `deploy-governance-1` 并 start。旧容器 `b6302b4236c8` 被 SIGTERM，10 秒内没退出，随后 SIGKILL，退出码 137，运行了 35 小时 51 分，`hasBeenManuallyStopped=true` |
| 17:51:19.068 与 17:51:19.109 | Caddy 对这两次 `/healthz` 记 502 |
| 17:51:46.845 | 新容器被 R4 停掉。SIGTERM 后 10 秒未退出，SIGKILL，退出码 **137**。`execDuration=28.610s`，`restartCount=0`，不是 OOM，`error="restart canceled"` |

Caddy 原文（新容器那两次）：

```text
ts=1796320279.068 status=502 uri=/healthz
msg=dial tcp 172.18.0.4:3000: connect: connection refused
ts=1796320279.109 status=502 uri=/healthz
msg=dial tcp 172.18.0.4:3000: connect: connection refused
```

`172.18.0.4` 是当时 `governance` 这个名字的地址。拒绝连接表示该地址上还没有进程接受 3000，不是 HTTP 5xx 从应用里返回。

没有找到这些痕迹：

- `endpoint audience registry is not consistent`
- 迁移失败或非 0 的应用退出
- 进程自己退出（退出码不是 137，持续时间不是被手动杀掉的 28.6 秒）
- OOM

新容器的 stdout 已经随 destroy 消失，所以不能引用它自己的 migrate 行或 listening 行。能确定的是：它没有自己死掉，是在还在跑的时候被 R4 杀掉的。

## 2. R4 之后旧镜像的第一次 502

旧镜像容器是现在这只 `7f13ea84406e`，StartedAt `2026-12-03T17:51:47.297Z`。它的日志还在：

```text
17:51:48.024Z [migrate] 完成 applied=0 skipped=70 total=70
17:51:49.026Z Server listening at http://127.0.0.1:3000
17:51:49.026Z Server listening at http://172.18.0.4:3000
17:51:49.026Z governance listening on :3000
17:52:38.956Z GET /healthz statusCode=200 responseTime=15.5ms
17:56:31.836Z GET /healthz statusCode=200 responseTime=1.6ms
```

Caddy 在 `17:51:48.236Z` 和 `17:51:48.276Z` 对同一条 `/healthz` 记了同样的 502：`dial tcp 172.18.0.4:3000: connect: connection refused`。这比 listening 早大约 0.8 秒。

所以旧镜像的第一次 502 是启动预热，不是回滚失败。进程在启动后约 2 秒就在听 3000。脚本没有再探。下一次请求是 17:52:38Z 的只读复核，距启动约 51 秒，返回 200。那一分钟是两次检查的间隔，不是进程花了一分钟才起来。

`c1_healthz_ok` 只在 curl 完全失败（状态码空或 `000`）时最多等 30 秒。一旦 Caddy 已经能回答，即使是 502，等待循环就结束，随后第一次正式探测失败即返回。两次切换都是：容器刚 start，Caddy 立刻给出 502，脚本不再等端口打开。每次探测在日志里是紧挨着的两下 curl（等待循环一次，正式 try=1 一次）。

## 3. 根因和修复建议

根因不在这次新镜像的应用代码或构建产物。根因是验收把「Caddy 上游尚未监听」的 502 当成了容器失败。新旧镜像的 502 是同一种 `connection refused`，都出现在 start 之后约 1 秒。旧镜像随后正常听端口并返回 200，说明这条路径本身是通的。新镜像没有机会被第二次探测；它在 28.6 秒后被手动 SIGKILL。

建议改 `c1-v3-lib.sh` 的 `c1_healthz_ok`，本次不要改：

- 在现有的启动等待里，把 502 和 503 与 `000` 同等看待，继续等到端口可代理或等待上限到时。
- 上限应盖住实测的约 2 秒听端口时间，并留下余量。现有的 30 秒上限够用，只是现在不适用于 502。
- 连续 3 次 200 仍放在等端口成功之后。
- 容器被 recreate 之前把该容器日志拷进证据目录。这次新容器日志已经被 destroy 清掉，下一次才能区分「还没听端口」和「进程已经退出」。

不需要为这次 502 改 governance 业务代码，也不需要重打镜像。在健康检查按上面改过之前，用同一脚本再部署，会在同样的 +1 秒 502 上再次 R4。

本次诊断没有执行该修改，也没有再次部署。
