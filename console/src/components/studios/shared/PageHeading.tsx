import { ChevronRight, Plus } from 'lucide-react'

interface PageHeadingProps {
  workspace: string
  eyebrow: string
  title: string
  description: string
  action?: string
  onAction?: () => void
  secondary?: string
  onSecondary?: () => void
}

export function PageHeading({
  workspace,
  eyebrow,
  title,
  description,
  action,
  onAction,
  secondary,
  onSecondary,
}: PageHeadingProps) {
  return (
    <div className="view-heading platform-heading">
      <div>
        <div className="breadcrumb">
          {workspace}
          <ChevronRight size={10} aria-hidden="true" />
          {title}
        </div>
        <span className="eyebrow">{eyebrow}</span>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      <div className="view-heading__actions">
        {secondary && (
          <button
            className="button button--secondary"
            onClick={onSecondary}
            aria-label={secondary}
          >
            {secondary}
          </button>
        )}
        {action && (
          <button
            className="button button--primary"
            onClick={onAction}
            aria-label={action}
          >
            <Plus size={14} aria-hidden="true" />
            {action}
          </button>
        )}
      </div>
    </div>
  )
}
