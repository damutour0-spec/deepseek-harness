import type { ReactNode } from 'react'
import { FileText } from 'lucide-react'

interface StudioBoundaryProps {
  children: ReactNode
}

export function StudioBoundary({ children }: StudioBoundaryProps) {
  return (
    <aside className="studio-ai-panel" role="complementary" aria-label="确定性执行边界">
      <div className="studio-ai-heading">
        <div>
          <FileText size={16} aria-hidden="true" />
          <span>
            <strong>确定性执行边界</strong>
            <small>EVIDENCE BEFORE PUBLISH</small>
          </span>
        </div>
      </div>
      <div className="studio-ai-boundary">
        <FileText size={14} aria-hidden="true" />
        <p>{children}</p>
      </div>
    </aside>
  )
}
