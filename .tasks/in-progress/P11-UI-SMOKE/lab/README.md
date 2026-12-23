# P11-139 本地 lab

只在本机起一次性 Postgres、governance 和 console dev。不改产品语义，不设置 `AUTH_DISABLED=true`，不连接生产。

`start-lab.mjs` 会：

1. 使用已有的本机 `GOVERNANCE_DATABASE_URL`，或启动 Docker `postgres:16` 容器 `p11-139-lab-pg`，发布在 `127.0.0.1:55473`。主机不是本机或端口是 5432 时拒绝启动。
2. 按 `governance/db/migrations.mjs` 迁到当前主线末尾。库里已经有 `market_session` 时不重复回放。
3. 写入 lab 夹具（租户、human admin、节点 `node.win.1`、资源、Grant、会话）。
4. 用本地测试 CA 签发服务端证书和节点客户端证书，启动 HTTPS governance。认证保持开启。
5. 在 `127.0.0.1:34446` 提供一个只校验该 CA 的 HTTP 反代，供 Vite 使用。

Human admin 的 token 由与产品相同的 HMAC 规则在本地签发，只放在 `.tmp/p11-139-lab/state.json`。这不是企业微信登录。

`api-smoke.mjs` 用节点证书打列表和**非** `MANIFEST_READY` 的 Manifest，并用 human token 打可观测性。`browser-e2e.mjs` 打开 Chrome，把同一个 token 写成 `http://127.0.0.1:5173` 的 cookie，再走运行中心 → 会话可观测性。

停掉 `start-lab.mjs` 后执行 `docker rm -f p11-139-lab-pg` 删除本次数据库。
