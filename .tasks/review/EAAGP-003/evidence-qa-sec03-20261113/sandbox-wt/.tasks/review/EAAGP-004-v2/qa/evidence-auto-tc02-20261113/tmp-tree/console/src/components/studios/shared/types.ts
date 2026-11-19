/* eslint-disable @typescript-eslint/no-explicit-any */

export type StudioAsset = {
  id: string
  kind: string
  name: string
  owner: string | null
  status: string
  current_version: string | null
}

export type StudioDraft = {
  id: string
  asset_id: string
  revision: number
  content: any
  updated_at: string
  kind?: string
  asset_name?: string
}

export type StudioCheck = {
  key: string
  passed: boolean
  message: string
  warning?: boolean
}

export type ValidationRun = {
  id: string
  draft_revision: number
  content_digest: string
  status: string
  checks: StudioCheck[]
  created_at: string
}

export type TestRun = {
  id: string
  draft_revision: number
  dataset_version: string
  status: string
  checks: StudioCheck[]
  output: any
  created_at: string
}

export type MetricItem = {
  label: string
  value: string
  note?: string
  alert?: boolean
}
