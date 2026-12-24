import React, { useState, useMemo } from 'react';
import { useAuth } from '../context/AuthContext';
import { dependenciesApi } from '../services/api';
import {
  IconLink,
  IconPlus,
  IconAlert,
  IconCheck,
  IconArrowRight,
  IconLock,
} from './Icons';
import './DependenciesView.css';

const DEP_STATUS_LABELS = {
  Pending: 'Bekliyor',
  InProgress: 'Devam Ediyor',
  Resolved: 'Çözüldü',
  Rejected: 'Reddedildi',
};

function formatDate(dateStr) {
  if (!dateStr) return '';
  try {
    const normalized = String(dateStr).includes('T') ? dateStr : `${String(dateStr).replace(' ', 'T')}Z`;
    const d = new Date(normalized);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString('tr-TR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return '';
  }
}

export default function DependenciesView({
  teamId,
  workItems = [],
  teamsDirectory = [],
  dependencies = { incoming: [], outgoing: [] },
  loading = false,
  error = null,
  onRefresh,
  onDependencyChanged,
  onSelectWorkItem,
}) {
  const { user, isPatron, isLeader, hasPermission } = useAuth();
  const [subTab, setSubTab] = useState('incoming');
  const [showCreateForm, setShowCreateForm] = useState(false);

  const [sourceWorkItemId, setSourceWorkItemId] = useState('');
  const [targetTeamId, setTargetTeamId] = useState('');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [updatingId, setUpdatingId] = useState(null);
  const [localError, setLocalError] = useState(null);
  const [localSuccess, setLocalSuccess] = useState(null);

  const canCreate = isPatron || isLeader || hasPermission('canManageDependencies');

  const canResolveDependency = (dep) => {
    if (isPatron) return true;
    const isTargetMember = Number(user?.teamId) === Number(dep?.targetTeamId);
    return isTargetMember && (isLeader || hasPermission('canManageDependencies'));
  };

  const incoming = useMemo(
    () => (Array.isArray(dependencies?.incoming) ? dependencies.incoming : []),
    [dependencies]
  );
  const outgoing = useMemo(
    () => (Array.isArray(dependencies?.outgoing) ? dependencies.outgoing : []),
    [dependencies]
  );

  const selectableStories = useMemo(() => {
    const items = Array.isArray(workItems) ? workItems : [];
    return items.filter((w) => w.type === 'UserStory' && w.status !== 'Closed');
  }, [workItems]);

  const targetTeams = useMemo(() => {
    const list = Array.isArray(teamsDirectory) ? teamsDirectory : [];
    return list.filter((t) => Number(t.id) !== Number(teamId));
  }, [teamsDirectory, teamId]);

  const handleCreate = async (e) => {
    e.preventDefault();
    setLocalError(null);
    setLocalSuccess(null);

    const parsedWorkItemId = parseInt(sourceWorkItemId, 10);
    const parsedTargetTeamId = parseInt(targetTeamId, 10);
    const trimmedDesc = description.trim();

    if (!parsedWorkItemId) {
      setLocalError('Lütfen bir User Story seçin.');
      return;
    }
    if (!parsedTargetTeamId) {
      setLocalError('Lütfen hedef ekip seçin.');
      return;
    }
    if (trimmedDesc.length < 2 || trimmedDesc.length > 1000) {
      setLocalError('Açıklama 2 ile 1000 karakter arasında olmalıdır.');
      return;
    }

    try {
      setSubmitting(true);
      const created = await dependenciesApi.createForWorkItem(parsedWorkItemId, {
        targetTeamId: parsedTargetTeamId,
        description: trimmedDesc,
      });
      setDescription('');
      setSourceWorkItemId('');
      setTargetTeamId('');
      setShowCreateForm(false);
      setSubTab('outgoing');
      setLocalSuccess('Bağımlılık talebi hedef ekibe iletildi.');
      if (onDependencyChanged && created) {
        onDependencyChanged(
          created.sourceWorkItemId,
          Number(created.sourceWorkItemUnresolvedCount ?? 1)
        );
      }
      if (onRefresh) await onRefresh();
    } catch (err) {
      setLocalError(err?.message || 'Bağımlılık oluşturulamadı.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusChange = async (dep, newStatus) => {
    if (!canResolveDependency(dep)) return;
    setLocalError(null);
    setLocalSuccess(null);
    try {
      setUpdatingId(dep.id);
      const updated = await dependenciesApi.updateStatus(dep.id, newStatus);
      setLocalSuccess(`Bağımlılık durumu güncellendi: ${DEP_STATUS_LABELS[newStatus] || newStatus}`);
      if (onDependencyChanged && updated) {
        onDependencyChanged(
          updated.sourceWorkItemId,
          Number(updated.sourceWorkItemUnresolvedCount ?? 0)
        );
      }
      if (onRefresh) await onRefresh();
    } catch (err) {
      setLocalError(err?.message || 'Bağımlılık durumu güncellenemedi.');
    } finally {
      setUpdatingId(null);
    }
  };

  const activeList = subTab === 'incoming' ? incoming : outgoing;

  if (loading && incoming.length === 0 && outgoing.length === 0) {
    return (
      <div className="dv-state">
        <div className="spinner" />
        <p>Birimler arası bağımlılıklar yükleniyor...</p>
      </div>
    );
  }

  return (
    <div className="dv-container">
      {/* Başlık ve Oluştur Butonu */}
      <div className="dv-header">
        <div>
          <h2 className="dv-title">Birimler Arası Bağımlılıklar</h2>
          <p className="dv-subtitle">
            Çözülmemiş giden bağımlılığı olan User Story kayıtları, hedef ekip onaylayana kadar kapatılamaz.
          </p>
        </div>

        {canCreate && (
          <button
            type="button"
            className="dv-btn-primary"
            onClick={() => {
              setShowCreateForm((v) => !v);
              setLocalError(null);
            }}
          >
            <IconPlus width={15} height={15} />
            <span>{showCreateForm ? 'Formu Kapat' : 'Yeni Bağımlılık Ekle'}</span>
          </button>
        )}
      </div>

      {/* Geri Bildirim Mesajları */}
      {(localError || error) && (
        <div className="dv-alert dv-alert-error" role="alert">
          <IconAlert width={16} height={16} />
          <span>{localError || error}</span>
        </div>
      )}

      {localSuccess && (
        <div className="dv-alert dv-alert-success" role="status">
          <IconCheck width={16} height={16} />
          <span>{localSuccess}</span>
        </div>
      )}

      {/* Bağımlılık Oluşturma Formu */}
      {showCreateForm && canCreate && (
        <form className="dv-form-card" onSubmit={handleCreate}>
          <div className="dv-form-grid">
            <label className="dv-field">
              <span>Kaynak User Story</span>
              <select
                value={sourceWorkItemId}
                onChange={(e) => setSourceWorkItemId(e.target.value)}
                required
              >
                <option value="">Açık User Story seçin...</option>
                {selectableStories.map((story) => (
                  <option key={story.id} value={story.id}>
                    #{story.id} · {story.title}
                  </option>
                ))}
              </select>
            </label>

            <label className="dv-field">
              <span>Hedef Ekip</span>
              <select
                value={targetTeamId}
                onChange={(e) => setTargetTeamId(e.target.value)}
                required
              >
                <option value="">Destek beklenecek ekip...</option>
                {targetTeams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="dv-field">
            <span>İhtiyaç Açıklaması (2-1000 karakter)</span>
            <textarea
              rows={3}
              maxLength={1000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Hedef ekipten beklenen teslimat, API sözleşmesi veya onay detayını yazın..."
              required
            />
          </label>

          {selectableStories.length === 0 && (
            <p className="dv-form-hint">
              Bağımlılık eklemek için bu ekipte en az bir açık User Story bulunmalıdır.
            </p>
          )}
          {targetTeams.length === 0 && (
            <p className="dv-form-hint">
              Bağımlılık tanımlamak için şirketinizde başka bir ekip bulunmalıdır.
            </p>
          )}

          <div className="dv-form-actions">
            <button
              type="button"
              className="dv-btn-secondary"
              onClick={() => setShowCreateForm(false)}
              disabled={submitting}
            >
              Vazgeç
            </button>
            <button
              type="submit"
              className="dv-btn-primary"
              disabled={submitting || selectableStories.length === 0 || targetTeams.length === 0}
            >
              {submitting ? 'Gönderiliyor...' : 'Bağımlılık Oluştur'}
            </button>
          </div>
        </form>
      )}

      {/* Alt Sekmeler */}
      <div className="dv-subtabs">
        <button
          type="button"
          className={`dv-subtab ${subTab === 'incoming' ? 'active' : ''}`}
          onClick={() => setSubTab('incoming')}
        >
          <span>Bize Bağlı İşler (Gelen)</span>
          <span className="dv-counter">{incoming.length}</span>
        </button>
        <button
          type="button"
          className={`dv-subtab ${subTab === 'outgoing' ? 'active' : ''}`}
          onClick={() => setSubTab('outgoing')}
        >
          <span>Bizim Beklediklerimiz (Giden)</span>
          <span className="dv-counter">{outgoing.length}</span>
        </button>
      </div>

      {/* Liste */}
      {activeList.length === 0 ? (
        <div className="dv-state">
          <IconLink width={34} height={34} />
          <h3>
            {subTab === 'incoming'
              ? 'Ekibinizden Beklenen Bağımlılık Yok'
              : 'Giden Bağımlılık Kaydı Yok'}
          </h3>
          <p>
            {subTab === 'incoming'
              ? 'Diğer ekipler bu ekipten bir teslimat veya onay talep ettiğinde burada listelenir.'
              : 'Ekibinizin başka ekiplerden beklediği işleri "Yeni Bağımlılık Ekle" ile kaydedebilirsiniz.'}
          </p>
        </div>
      ) : (
        <div className="dv-list">
          {activeList.map((dep) => {
            const resolvable = canResolveDependency(dep);
            const isResolved = dep.status === 'Resolved';
            const statusClass = String(dep.status || 'Pending').toLowerCase();
            return (
              <div key={dep.id} className={`dv-card status-${statusClass}`}>
                <div className="dv-card-top">
                  <div className="dv-teams-flow">
                    <span className="dv-team-chip">
                      <span
                        className="dv-team-dot"
                        style={{ backgroundColor: dep.sourceTeamColor || '#0078D4' }}
                      />
                      <span>{dep.sourceTeamName}</span>
                    </span>
                    <IconArrowRight width={14} height={14} className="dv-flow-arrow" />
                    <span className="dv-team-chip">
                      <span
                        className="dv-team-dot"
                        style={{ backgroundColor: dep.targetTeamColor || '#0078D4' }}
                      />
                      <span>{dep.targetTeamName}</span>
                    </span>
                  </div>

                  <span className={`dv-status-badge status-${statusClass}`}>
                    {isResolved ? <IconCheck width={12} height={12} /> : <IconLock width={12} height={12} />}
                    <span>{DEP_STATUS_LABELS[dep.status] || dep.status}</span>
                  </span>
                </div>

                <div className="dv-card-body">
                  <div className="dv-story-ref">
                    {subTab === 'outgoing' && onSelectWorkItem ? (
                      <button
                        type="button"
                        className="dv-story-link"
                        onClick={() => onSelectWorkItem(dep.sourceWorkItemId)}
                      >
                        #{dep.sourceWorkItemId} · {dep.sourceWorkItemTitle}
                      </button>
                    ) : (
                      <span className="dv-story-plain">
                        #{dep.sourceWorkItemId} · {dep.sourceWorkItemTitle}
                      </span>
                    )}
                  </div>
                  <p className="dv-desc">{dep.description}</p>
                </div>

                <div className="dv-card-footer">
                  <div className="dv-meta">
                    <span>Oluşturuldu: {formatDate(dep.createdAt)}</span>
                    {dep.resolvedAt && (
                      <span>
                        · Çözüldü: {formatDate(dep.resolvedAt)}
                        {(dep.resolvedByName || dep.resolvedByUserName)
                          ? ` (${dep.resolvedByName || dep.resolvedByUserName})`
                          : ''}
                      </span>
                    )}
                  </div>

                  {resolvable ? (
                    <div className="dv-actions">
                      <select
                        className="dv-status-select"
                        aria-label="Bağımlılık durumunu değiştir"
                        value={dep.status}
                        disabled={updatingId === dep.id}
                        onChange={(e) => handleStatusChange(dep, e.target.value)}
                      >
                        <option value="Pending">Bekliyor</option>
                        <option value="InProgress">Devam Ediyor</option>
                        <option value="Resolved">Çözüldü</option>
                        <option value="Rejected">Reddedildi</option>
                      </select>
                      {!isResolved && (
                        <button
                          type="button"
                          className="dv-btn-resolve"
                          disabled={updatingId === dep.id}
                          onClick={() => handleStatusChange(dep, 'Resolved')}
                        >
                          <IconCheck width={13} height={13} />
                          <span>Çözüldü Yap</span>
                        </button>
                      )}
                    </div>
                  ) : (
                    !isResolved && (
                      <span className="dv-readonly-note">
                        Yalnızca hedef ekip yetkilisi veya Patron güncelleyebilir
                      </span>
                    )
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
