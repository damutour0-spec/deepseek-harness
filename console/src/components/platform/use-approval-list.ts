// SEC 审批列表的「首屏 + 加载更多」读取 hook（后端 cursor 分页）。
//
// 为什么不用 useApiResource：一次 GET 只返回一页，累积分页要保留已加载行并按 approvalId 去重；
// 且过滤器变化时必须丢弃旧游标、重置分页，避免把上一个筛选的 cursor 拼到新查询上。
// 排序完全沿用服务端（created_at DESC, id DESC），前端不重排、不自行补页。
import { useCallback, useEffect, useRef, useState } from 'react'
import { get } from '@/api'
import {
  APPROVAL_LIST_PAGE_SIZE,
  buildApprovalListPath,
  mergeApprovalPages,
  type ApprovalListResponse,
  type ApprovalSummary,
} from './sec-approval-logic'
import { toApiFailure, type ApiFailure } from './use-api-resource'

export type ApprovalListFilters = {
  status: string
  kind: string
  tenantId: string
  subjectRef: string
}

type ApprovalListState = {
  /** 当前快照对应的首屏路径；过滤器变化后旧快照不再对外暴露。 */
  key: string
  items: ApprovalSummary[]
  nextCursor: string | null
  /** 首屏读取失败（列表整体不可用）。 */
  error: ApiFailure | null
  /** 「加载更多」失败（已加载行仍可用，不清空列表）。 */
  loadMoreError: ApiFailure | null
  loading: boolean
  loadingMore: boolean
  pages: number
}

const emptyState = (key: string, loading: boolean): ApprovalListState => ({
  key,
  items: [],
  nextCursor: null,
  error: null,
  loadMoreError: null,
  loading,
  loadingMore: false,
  pages: 0,
})

export function useApprovalList(filters: ApprovalListFilters, pageSize = APPROVAL_LIST_PAGE_SIZE) {
  const { status, kind, tenantId, subjectRef } = filters
  const firstPath = buildApprovalListPath({ status, kind, tenantId, subjectRef, limit: pageSize })
  const [state, setState] = useState<ApprovalListState>(() => emptyState(firstPath, true))
  const [tick, setTick] = useState(0)
  // 每次过滤器变化 +1：在途请求（首屏/加载更多）回来时若代号已变，直接丢弃。
  const generation = useRef(0)
  const nextCursorRef = useRef<string | null>(null)
  const loadingMoreRef = useRef(false)
  const loadMoreToken = useRef(0)

  useEffect(() => {
    const gen = ++generation.current
    loadMoreToken.current += 1
    loadingMoreRef.current = false
    nextCursorRef.current = null
    // 不在这里同步 setState：`state.key !== firstPath` 时下面直接按“未就绪”返回空列表，
    // 因此过滤器切换不会闪现旧数据，也避免 effect 内级联渲染。
    get<ApprovalListResponse>(firstPath)
      .then((page) => {
        if (gen !== generation.current) return
        const next = page.nextCursor ?? null
        nextCursorRef.current = next
        setState({
          key: firstPath,
          items: mergeApprovalPages([], page.items ?? []),
          nextCursor: next,
          error: null,
          loadMoreError: null,
          loading: false,
          loadingMore: false,
          pages: 1,
        })
      })
      .catch((cause: unknown) => {
        if (gen !== generation.current) return
        setState({
          key: firstPath,
          items: [],
          nextCursor: null,
          error: toApiFailure(cause),
          loadMoreError: null,
          loading: false,
          loadingMore: false,
          pages: 0,
        })
      })
  }, [firstPath, tick])

  const reload = useCallback(() => {
    // 显式重置分页：刷新从第 1 页重新开始（避免拿旧 cursor 继续追加重叠页）。
    setState((prev) => ({ ...prev, loading: true, nextCursor: null, loadMoreError: null }))
    setTick((value) => value + 1)
  }, [])

  const loadMore = useCallback(() => {
    const cursor = nextCursorRef.current
    if (!cursor || loadingMoreRef.current) return
    const gen = generation.current
    const token = ++loadMoreToken.current
    loadingMoreRef.current = true
    setState((prev) => ({ ...prev, loadingMore: true, loadMoreError: null }))
    // cursor 原样回传后端；过滤条件与首屏完全一致，排序仍由服务端决定。
    get<ApprovalListResponse>(buildApprovalListPath({ status, kind, tenantId, subjectRef, limit: pageSize, cursor }))
      .then((page) => {
        if (gen !== generation.current) return
        nextCursorRef.current = page.nextCursor ?? null
        setState((prev) => ({
          ...prev,
          items: mergeApprovalPages(prev.items, page.items ?? []),
          nextCursor: page.nextCursor ?? null,
          loadingMore: false,
          pages: prev.pages + 1,
        }))
      })
      .catch((cause: unknown) => {
        if (gen !== generation.current) return
        setState((prev) => ({ ...prev, loadingMore: false, loadMoreError: toApiFailure(cause) }))
      })
      .finally(() => {
        if (loadMoreToken.current === token) loadingMoreRef.current = false
      })
  }, [pageSize, status, kind, tenantId, subjectRef])

  const settled = state.key === firstPath
  return {
    items: settled ? state.items : [],
    nextCursor: settled ? state.nextCursor : null,
    hasMore: settled && state.nextCursor !== null,
    loading: !settled || state.loading,
    loadingMore: settled && state.loadingMore,
    error: settled ? state.error : null,
    loadMoreError: settled ? state.loadMoreError : null,
    pages: settled ? state.pages : 0,
    reload,
    loadMore,
  }
}
