import React, { useState, useMemo } from 'react';
import {
  IconUsers,
  IconCheck,
  IconAlert,
  IconLock,
  IconUserStory,
  IconClose,
  IconClock,
} from './Icons';
import './TeamMembersView.css';

const ROLE_LABELS = {
  Patron: 'Patron',
  Leader: 'Takım Lideri',
  Member: 'Ekip Üyesi',
};

const STATUS_BADGE_MAP = {
  Hedefte: { cls: 'on-target', Icon: IconCheck },
  'Limit Altında': { cls: 'below-limit', Icon: IconClock },
  'Uyarı': { cls: 'warning', Icon: IconAlert },
};

function getInitials(fullName, username) {
  const source = (fullName || username || 'U').trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export default function TeamMembersView({
  members = [],
  loading = false,
  error = null,
  onSelectWorkItem,
  onRetry,
}) {
  const [selectedMemberId, setSelectedMemberId] = useState(null);

  const safeMembers = useMemo(() => (Array.isArray(members) ? members : []), [members]);
  const selectedMember = useMemo(
    () => safeMembers.find((m) => m.id === selectedMemberId) || null,
    [safeMembers, selectedMemberId]
  );

  const summaryStats = useMemo(() => {
    return safeMembers.reduce(
      (acc, m) => {
        acc.activeStories += Number(m?.activeStoryCount ?? 0);
        acc.completedStories += Number(m?.completedStoryCount ?? 0);
        acc.activeSprintPoints += Number(m?.activeSprintPoints ?? 0);
        if ((m?.dailyStatus || m?.dailyLimitStatus) === 'Uyarı') acc.warnings += 1;
        return acc;
      },
      { activeStories: 0, completedStories: 0, activeSprintPoints: 0, warnings: 0 }
    );
  }, [safeMembers]);

  if (loading && safeMembers.length === 0) {
    return (
      <div className="tmv-state">
        <div className="spinner" />
        <p>Ekip üyeleri ve ilerleme özetleri yükleniyor...</p>
      </div>
    );
  }

  if (error && safeMembers.length === 0) {
    return (
      <div className="tmv-state tmv-error">
        <IconAlert width={24} height={24} />
        <p>{error}</p>
        {onRetry && (
          <button type="button" className="tmv-btn-retry" onClick={onRetry}>
            Tekrar Dene
          </button>
        )}
      </div>
    );
  }

  if (safeMembers.length === 0) {
    return (
      <div className="tmv-state">
        <IconUsers width={36} height={36} />
        <h3>Henüz Aktif Ekip Üyesi Yok</h3>
        <p>Bu ekibe tanımlı aktif kullanıcı eklendiğinde günlük puan ve iş yükü şeffaflığı burada görünecektir.</p>
      </div>
    );
  }

  return (
    <div className="tmv-container">
      {/* Özet İstatistik Kartları */}
      <div className="tmv-summary-row">
        <div className="tmv-stat-card">
          <span className="tmv-stat-label">Ekip Üyesi</span>
          <span className="tmv-stat-value">{safeMembers.length}</span>
        </div>
        <div className="tmv-stat-card">
          <span className="tmv-stat-label">Açık User Story</span>
          <span className="tmv-stat-value">{summaryStats.activeStories}</span>
        </div>
        <div className="tmv-stat-card">
          <span className="tmv-stat-label">Tamamlanan Story</span>
          <span className="tmv-stat-value tmv-stat-success">{summaryStats.completedStories}</span>
        </div>
        <div className="tmv-stat-card">
          <span className="tmv-stat-label">Aktif Sprint Puanı</span>
          <span className="tmv-stat-value tmv-stat-primary">{summaryStats.activeSprintPoints} SP</span>
        </div>
        {summaryStats.warnings > 0 && (
          <div className="tmv-stat-card tmv-stat-card--warn">
            <span className="tmv-stat-label">3 Gün Limit Uyarısı</span>
            <span className="tmv-stat-value tmv-stat-warn">{summaryStats.warnings}</span>
          </div>
        )}
      </div>

      {/* Ana İçerik: Salt-Okunur Tablo + Seçili Üye Paneli */}
      <div className={`tmv-layout ${selectedMember ? 'has-panel' : ''}`}>
        <div className="tmv-table-card">
          <div className="tmv-table-header">
            <div>
              <h2 className="tmv-title">Ekip Çalışma Şeffaflığı</h2>
              <p className="tmv-subtitle">
                Salt-okunur ekip özeti. Bir ekip üyesine tıklayarak üzerindeki açık User Story kayıtlarını görüntüleyebilirsiniz.
              </p>
            </div>
          </div>

          <div className="tmv-table-scroll">
            <table className="tmv-table">
              <thead>
                <tr>
                  <th>Üye</th>
                  <th>Rol</th>
                  <th>Aktif Story</th>
                  <th>Tamamlanan</th>
                  <th>Aktif Sprint Puanı</th>
                  <th>Bugün / Limit</th>
                  <th>Durum</th>
                </tr>
              </thead>
              <tbody>
                {safeMembers.map((member) => {
                  const statusText = member?.dailyStatus || member?.dailyLimitStatus || 'Hedefte';
                  const statusMeta = STATUS_BADGE_MAP[statusText] || STATUS_BADGE_MAP.Hedefte;
                  const StatusIcon = statusMeta.Icon;
                  const isSelected = selectedMemberId === member.id;
                  return (
                    <tr
                      key={member.id}
                      className={`tmv-row ${isSelected ? 'selected' : ''}`}
                      onClick={() => setSelectedMemberId((prev) => (prev === member.id ? null : member.id))}
                    >
                      <td>
                        <div className="tmv-member-cell">
                          <div className="tmv-avatar">{getInitials(member.fullName, member.username)}</div>
                          <div className="tmv-member-meta">
                            <span className="tmv-member-name">{member.fullName || member.username}</span>
                            <span className="tmv-member-username">@{member.username}</span>
                          </div>
                        </div>
                      </td>
                      <td>
                        <span className={`tmv-role-badge role-${String(member.role || 'Member').toLowerCase()}`}>
                          {ROLE_LABELS[member.role] || member.role}
                        </span>
                      </td>
                      <td className="tmv-num">{Number(member?.activeStoryCount ?? 0)}</td>
                      <td className="tmv-num tmv-num-done">{Number(member?.completedStoryCount ?? 0)}</td>
                      <td className="tmv-num tmv-num-sp">{Number(member?.activeSprintPoints ?? 0)} SP</td>
                      <td className="tmv-num">
                        {Number(member?.completedTodayPoints ?? member?.todayCompletedPoints ?? 0)} / {Number(member?.dailyLimit ?? 5)} SP
                      </td>
                      <td>
                        <span className={`tmv-status-badge ${statusMeta.cls}`}>
                          <StatusIcon width={13} height={13} />
                          <span>{statusText}</span>
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Kompakt Seçili Üye Açık User Story Paneli */}
        {selectedMember && (
          <aside className="tmv-detail-panel" aria-label="Üyenin açık User Story listesi">
            <div className="tmv-panel-header">
              <div className="tmv-member-cell">
                <div className="tmv-avatar tmv-avatar-lg">
                  {getInitials(selectedMember.fullName, selectedMember.username)}
                </div>
                <div className="tmv-member-meta">
                  <h3 className="tmv-panel-title">{selectedMember.fullName || selectedMember.username}</h3>
                  <span className="tmv-panel-sub">
                    {ROLE_LABELS[selectedMember.role] || selectedMember.role} · Günlük Limit: {Number(selectedMember?.dailyLimit ?? 5)} SP
                  </span>
                </div>
              </div>
              <button
                type="button"
                className="tmv-panel-close"
                onClick={() => setSelectedMemberId(null)}
                aria-label="Paneli kapat"
              >
                <IconClose width={16} height={16} />
              </button>
            </div>

            <div className="tmv-panel-body">
              <div className="tmv-panel-section-title">
                Açık User Story Kayıtları ({(selectedMember.openStories ?? []).length})
              </div>

              {(selectedMember.openStories ?? []).length === 0 ? (
                <div className="tmv-panel-empty">
                  Bu ekip üyesinin üzerinde atanmış açık User Story bulunmuyor.
                </div>
              ) : (
                <div className="tmv-story-list">
                  {(selectedMember.openStories ?? []).map((story) => {
                    const hasLock = Number(story?.unresolvedDependencyCount ?? 0) > 0;
                    return (
                      <button
                        key={story.id}
                        type="button"
                        className="tmv-story-card"
                        onClick={() => onSelectWorkItem && onSelectWorkItem(story.id)}
                      >
                        <div className="tmv-story-top">
                          <span className="tmv-story-id">
                            <IconUserStory width={13} height={13} />
                            <span>#{story.id}</span>
                          </span>
                          <span className="tmv-story-points">{Number(story?.storyPoints ?? 0)} SP</span>
                        </div>
                        <div className="tmv-story-title">{story.title}</div>
                        <div className="tmv-story-footer">
                          <span className="tmv-story-status">{story.status}</span>
                          {hasLock && (
                            <span className="tmv-story-lock" title="Çözülmemiş dış bağımlılık bekliyor">
                              <IconLock width={12} height={12} />
                              <span>Dış Bağımlılık Bekliyor ({story.unresolvedDependencyCount})</span>
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
