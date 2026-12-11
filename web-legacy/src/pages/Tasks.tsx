export default function Tasks() {
  return (
    <div className="panel">
      <h2>任务（已下线）</h2>
      <p>
        旧 <code>/tasks</code> 接口已于 2026-11-13 由 TC-RUN-10 下线，一律返回 410 <code>DEPRECATED_ENDPOINT</code>。
        本页为静态说明，不再请求任何接口。
      </p>
      <p>
        请改用新 console 的 Task / TaskRun 视图。新 console 位于仓库 <code>console/</code> 目录，开发服务默认地址为{' '}
        <a href="http://localhost:5173">http://localhost:5173</a>
        （打开后还须在应用内切换视图；该视图没有独立 URL 深链接）。
        入口路径为：全局导航「运行中心」→ 二级导航「Task / TaskRun」。
        源码核对：视图 id 为 <code>tasks</code>（<code>console/src/App.tsx:31</code>），页面组件为 <code>TasksPage</code>（<code>console/src/components/platform/RuntimePages.tsx</code>，根节点 <code>data-view="tasks"</code>）。
      </p>
    </div>
  );
}
