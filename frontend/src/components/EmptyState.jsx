import React from 'react';
import { IconEmpty } from './Icons';
import './EmptyState.css';

export default function EmptyState({
  icon = null,
  title = 'Kayıt Bulunamadı',
  description = '',
  action = null,
  compact = false,
  className = '',
}) {
  return (
    <div className={`ash-empty-state ${compact ? 'ash-empty-state--compact' : ''} ${className}`.trim()}>
      <div className="ash-empty-icon" aria-hidden="true">
        {icon || <IconEmpty width={compact ? 28 : 40} height={compact ? 28 : 40} />}
      </div>
      <h3 className="ash-empty-title">{title}</h3>
      {description && <p className="ash-empty-desc">{description}</p>}
      {action && <div className="ash-empty-action">{action}</div>}
    </div>
  );
}
