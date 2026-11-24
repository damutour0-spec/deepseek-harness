// EAAGP-PHASE2-P0 / P0-6：Asset Workbench 只读数据 hook。
//
// 保留 AssetApiError 的 kind/status/code/requestId（不做 401 自动跳转），
// 以便页面把 401/403/404/409/5xx 渲染成互斥状态，而不是「0 行」。
import { useCallback, useEffect, useState } from 'react'
import { AssetApiError, requestAssetApi } from './assetWorkbenchApi'

type Snapshot<T> = {
  /** 该快照对应的 `path#tick`，用于推导 loading，避免在 effect 中同步 setState。 */
  key: string
  data: T | null
  error: AssetApiError | null
}

export function useAssetApi<T>(path: string | null) {
  const [tick, setTick] = useState(0)
  const [snapshot, setSnapshot] = useState<Snapshot<T>>({ key: '', data: null, error: null })
  const key = path ? `${path}#${tick}` : ''

  const reload = useCallback(() => {
    setTick((value) => value + 1)
  }, [])

  useEffect(() => {
    if (!path) return
    let cancelled = false
    requestAssetApi<T>(path)
      .then((result) => {
        if (!cancelled) setSnapshot({ key, data: result, error: null })
      })
      .catch((cause: unknown) => {
        if (cancelled) return
        const error =
          cause instanceof AssetApiError
            ? cause
            : new AssetApiError('client', null, 'UNEXPECTED_ERROR', cause instanceof Error ? cause.message : String(cause))
        setSnapshot({ key, data: null, error })
      })
    return () => {
      cancelled = true
    }
  }, [path, key])

  // 只有「当前请求尚未落定」才是加载态：切换 path 或 reload 后立即返回 true，
  // 但数据/错误仍保留上一份快照，页面据此显示旧值与刷新中提示。
  const loading = Boolean(path) && snapshot.key !== key
  return { data: snapshot.data, error: snapshot.error, loading, reload }
}
