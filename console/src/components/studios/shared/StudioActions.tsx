import { Save, CheckCircle, Lock } from 'lucide-react'

interface StudioActionsProps {
  busy: boolean
  onSave: () => void
  onValidate: () => void
  onFreeze: () => void
  canSave?: boolean
  canValidate?: boolean
  canFreeze?: boolean
}

export function StudioActions({
  busy,
  onSave,
  onValidate,
  onFreeze,
  canSave = true,
  canValidate = true,
  canFreeze = true,
}: StudioActionsProps) {
  return (
    <div className="studio-actions" role="toolbar" aria-label="工作室操作">
      <button
        className="button button--secondary"
        onClick={onSave}
        disabled={busy || !canSave}
        aria-label="保存草稿"
      >
        <Save size={14} aria-hidden="true" />
        保存草稿
      </button>
      <button
        className="button button--secondary"
        onClick={onValidate}
        disabled={busy || !canValidate}
        aria-label="运行校验"
      >
        <CheckCircle size={14} aria-hidden="true" />
        运行校验
      </button>
      <button
        className="button button--primary"
        onClick={onFreeze}
        disabled={busy || !canFreeze}
        aria-label="冻结版本"
      >
        <Lock size={14} aria-hidden="true" />
        冻结版本
      </button>
    </div>
  )
}
