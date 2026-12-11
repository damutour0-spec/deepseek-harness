// SEC 审批页 / 固定夹具 Listing 页共用：带错误码的读资源 hook。
// 与 src/hooks.ts 的 useFetch 的差别：这里走 `@/api` 的 get()，因此能拿到
// 后端错误包络 { error: { code, message, details } } 里的业务码（403/409 区分），
// 页面才能按 APPROVAL_SOD_VIOLATION / APPROVAL_SECOND_APPROVER_REQUIRED / nonce 码给指引。
// 只做读取；写操作由页面自己用 post() 显式执行。
import { useCallback, useEffect, useState } from 'react'
import { ApiError, get } from '@/api'

export type ApiFailure = {
  /** 业务错误码（后端 error.code）；无包络时为 `HTTP_<status>` 或 UNKNOWN。 */
  code: string
  message: string
  details: unknown
}

export function toApiFailure(error: unknown): ApiFailure {
  if (error instanceof ApiError) return { code: error.code, message: error.message, details: error.details }
  if (error instanceof Error) return { code: 'UNKNOWN', message: error.message, details: undefined }
  return { code: 'UNKNOWN', message: String(error), details: undefined }
}

/** 每个路径各自的读取快照：状态只在 Promise 回调里写，避免在 effect 内同步 setState。 */
type Snapshot<T> = { path: string | null; data: T | null; error: ApiFailure | null }

export function useApiResource<T>(path: string | null) {
  const [snapshot, setSnapshot] = useState<Snapshot<T>>({ path: null, data: null, error: null })
  const [pending, setPending] = useState(false)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    if (!path) return
    let cancelled = false
    get<T>(path)
      .then((value) => { if (!cancelled) setSnapshot({ path, data: value, error: null }) })
      .catch((cause: unknown) => { if (!cancelled) setSnapshot({ path, data: null, error: toApiFailure(cause) }) })
      .finally(() => { if (!cancelled) setPending(false) })
    return () => { cancelled = true }
  }, [path, tick])

  const reload = useCallback(() => { setPending(true); setTick((value) => value + 1) }, [])
  /** 写命令的 200/201/202 响应直接成为当前权威视图（避免旧 GET 结果把页面回退一版）。 */
  const adopt = useCallback((value: T) => {
    setSnapshot({ path, data: value, error: null })
    setPending(false)
  }, [path])

  const settled = snapshot.path === path
  return {
    data: settled ? snapshot.data : null,
    error: settled ? snapshot.error : null,
    loading: path !== null && (pending || !settled),
    reload,
    adopt,
  }
}
