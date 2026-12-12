import React from 'react'
import { X } from 'lucide-react'

export function Modal({
  title, wide, onClose, footer, children
}: {
  title: string; wide?: boolean; onClose: () => void; footer?: React.ReactNode; children: React.ReactNode
}) {
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className={`modal ${wide ? 'wide' : ''}`}>
        <div className="modal-head">
          <span>{title}</span>
          <button className="btn btn-sm" style={{ background: 'rgba(255,255,255,.15)', color: '#fff', border: 0 }} onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  )
}
