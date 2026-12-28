import React, { useState, useEffect, useCallback } from 'react';
import { auditApi } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
  IconHistory,
  IconCheckCheck,
  IconArrowRight,
  IconAlert,
  IconLock,
} from './Icons';
import './AuditChangesPanel.css';

const SCOPES = [
  { key: 'all', label: 'Tümü' },
  { key: 'leader', label: 'Lider Değişiklikleri' },
  { key: 'assignments', label: 'Ekip & Lider Transferleri' },
  { key: 'properties', label: 'Özellik & Etiket' },
  { key: 'dependencies', label: 'Bağımlılık & Bonus' },
];

function formatDateTime(value) {
  if (!value) return '-';
  const normalized = String(value).includes('T')
    ? String(value)
    : `${String(value).replace(' ', 'T')}Z`;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleString('tr-TR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatDiffVal(val) {
  if (val === null || val === undefined || val === '') return 'Boş';
  if (typeof val === 'boolean') return val ? 'Açık' : 'Kapalı';
  return String(val);
}

export default function AuditChangesPanel({ initialScope = 'all' }) {
  const { isPatron, canViewSubordinateAudit } = useAuth();
  const canView = isPatron || canViewSubordinateAudit;
  const toast = useToast();

  const [scope, setScope] = useState(initialScope || 'all');
  const [items, setItems] = useState([]);
  const [unreadLeaderCount, setUnreadLeaderCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [marking, setMarking] = useState(false);

  const loadChanges = useCallback(async (selectedScope = scope) => {
    if (!canView) return;
    setLoading(true);
    setError('');
    try {
      const data = await auditApi.getChanges(selectedScope, 80);
      setItems(Array.isArray(data?.items) ? data.items : []);
      setUnreadLeaderCount(Number(data?.unreadLeaderCount ?? 0));
    } catch (err) {
      setError(err?.message || 'Değişiklik geçmişi yüklenemedi.');
    } finally {
      setLoading(false);
    }
  }, [canView, scope]);

  useEffect(() => {
    loadChanges(scope);
  }, [loadChanges, scope]);

  useEffect(() => {
    const handleOrgUpdate = () => loadChanges(scope);
    window.addEventListener('ashure:org-updated', handleOrgUpdate);
    return () => window.removeEventListener('ashure:org-updated', handleOrgUpdate);
  }, [loadChanges, scope]);

  const handleMarkSeen = async () => {
    if (!isPatron) return;
    setMarking(true);
    try {
      await auditApi.markSeen();
      setUnreadLeaderCount(0);
      setItems((prev) => prev.map((it) => ({ ...it, isUnread: false })));
      window.dispatchEvent(new CustomEvent('ashure:audit-seen'));
      toast.success('Lider değişiklikleri okundu olarak işaretlendi.');
    } catch (err) {
      toast.error(err?.message || 'Okundu bilgisi güncellenemedi.');
    } finally {
      setMarking(false);
    }
  };

  if (!canView) {
    return (
      <div className="acp-state">
        <IconLock width={26} height={26} />
        <h3>Yetkisiz Erişim</h3>
        <p>Değişiklik geçmişi ve aktivite paneli yalnızca Patron veya yetkili yöneticiler için görünürdür.</p>
      </div>
    );
  }

  return (
    <div className="acp-panel">
      <div className="acp-toolbar">
        <div className="acp-filters" role="tablist" aria-label="Değişiklik filtresi">
          {SCOPES.map((s) => (
            <button
              key={s.key}
              type="button"
              role="tab"
              aria-selected={scope === s.key}
              className={`acp-filter-btn ${scope === s.key ? 'is-active' : ''}`}
              onClick={() => setScope(s.key)}
            >
              <span>{s.label}</span>
              {s.key === 'leader' && unreadLeaderCount > 0 && (
                <span className="acp-badge">{unreadLeaderCount > 99 ? '99+' : unreadLeaderCount}</span>
              )}
            </button>
          ))}
        </div>

        {isPatron && (
          <button
            type="button"
            className="acp-mark-seen-btn"
            disabled={marking || unreadLeaderCount === 0}
            onClick={handleMarkSeen}
          >
            <IconCheckCheck width={15} height={15} />
            <span>
              {marking
                ? 'İşaretleniyor...'
                : unreadLeaderCount > 0
                  ? `Okundu Olarak İşaretle (${unreadLeaderCount})`
                  : 'Tüm Değişiklikler Okundu'}
            </span>
          </button>
        )}
      </div>

      {error && (
        <div className="acp-error" role="alert">
          <IconAlert width={16} height={16} />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="acp-state">
          <IconHistory width={24} height={24} />
          <p>Değişiklik geçmişi yükleniyor...</p>
        </div>
      ) : items.length === 0 ? (
        <div className="acp-state">
          <IconHistory width={28} height={28} />
          <h3>Kayıtlı Değişiklik Bulunmuyor</h3>
          <p>
            Ekip transferleri, lider atamaları, günlük limit ve yetki değişiklikleri burada eski → yeni farklarıyla listelenir.
          </p>
        </div>
      ) : (
        <div className="acp-list">
          {items.map((item) => {
            const changes = Array.isArray(item.changes)
              ? item.changes
              : Array.isArray(item.metadata?.changes)
                ? item.metadata.changes
                : [];
            const roleClass =
              item.actorRole === 'Leader' ? 'role-leader' : 'role-patron';
            const actorLv = item.actorHierarchyLevel ?? null;
            const targetLv = item.targetHierarchyLevel ?? null;
            return (
              <div
                key={item.id}
                className={`acp-item ${item.isUnread ? 'is-unread' : ''}`}
              >
                <div className="acp-item-main">
                  <div className="acp-item-head">
                    <span className="acp-actor">
                      {item.actorName || item.userName || 'Sistem'}
                    </span>
                    <span className={`acp-role-chip ${roleClass} tabular-nums`}>
                      {item.actorRole || 'Patron'}{actorLv !== null ? ` · Lv ${actorLv}` : ''}
                    </span>
                    {targetLv !== null && (
                      <span className="role-level-chip tabular-nums">Hedef Lv {targetLv}</span>
                    )}
                    <span className="acp-action-chip">
                      {item.actionLabel || item.action}
                    </span>
                    {item.isUnread && <span className="acp-unread-dot">Yeni</span>}
                  </div>

                  <p className="acp-summary">{item.details || '-'}</p>

                  {changes.length > 0 && (
                    <div className="acp-diffs">
                      {changes.map((ch, idx) => (
                        <span key={`${item.id}-${idx}`} className="acp-diff-chip">
                          <span className="acp-diff-label">{ch.label || ch.field}:</span>
                          <span className="acp-diff-old">{formatDiffVal(ch.oldValue)}</span>
                          <span className="acp-diff-arrow" aria-hidden="true">
                            <IconArrowRight width={11} height={11} />
                          </span>
                          <span className="acp-diff-new">{formatDiffVal(ch.newValue)}</span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <span className="acp-item-time">{formatDateTime(item.createdAt)}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
