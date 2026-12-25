import React, { useState, useMemo } from 'react';
import { useAuth } from '../context/AuthContext';
import { dependenciesApi } from '../services/api';
import WideModal from './WideModal';
import { getDisplayCode } from '../utils/hierarchy';
import { MAX_DEPENDENCY_DESC_LENGTH, getCharCounterClass } from './DependencyLinesEditor';
import {
  IconLink,
  IconPlus,
  IconAlert,
  IconCheck,
  IconArrowRight,
  IconLock,
  IconInfo,
  IconCalendar,
} from './Icons';
import './DependenciesView.css';

const DEP_STATUS_LABELS = {
  Pending: 'Onay Bekliyor',
  InProgress: 'İşlemde',
  Resolved: 'Tamamlandı',
  Rejected: 'Reddedildi',
};

const FORMAL_FORBIDDEN_MSG =
  'Bu bağımlılığı güncelleme yetkiniz bulunmamaktadır. İşlem yalnızca hedef birim yetkilisi veya organizasyon yöneticisi tarafından gerçekleştirilebilir.';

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
  const [showCreateModal, setShowCreateModal] = useState(false);

  const [sourceWorkItemId, setSourceWorkItemId] = useState('');
  const [targetTeamId, setTargetTeamId] = useState('');
  const [description, setDescription] = useState('');
  const [modalError, setModalError] = useState('');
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

  const openCreateModal = () => {
    setSourceWorkItemId('');
    setTargetTeamId('');
    setDescription('');
    setModalError('');
    setLocalError(null);
    setShowCreateModal(true);
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    setModalError('');
    setLocalError(null);
    setLocalSuccess(null);

    const parsedWorkItemId = parseInt(sourceWorkItemId, 10);
    const parsedTargetTeamId = parseInt(targetTeamId, 10);
    const trimmedDesc = description.trim();

    if (!parsedWorkItemId) {
      setModalError('Lütfen kaynak kullanıcı hikayesini seçiniz.');
      return;
    }
    if (!parsedTargetTeamId) {
      setModalError('Lütfen hedef birimi seçiniz.');
      return;
    }
    if (!trimmedDesc) {
      setModalError('Lütfen ihtiyaç açıklamasını giriniz.');
      return;
    }
    if (trimmedDesc.length > MAX_DEPENDENCY_DESC_LENGTH) {
      setModalError(`İhtiyaç açıklaması en fazla ${MAX_DEPENDENCY_DESC_LENGTH} karakter olabilir.`);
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
      setShowCreateModal(false);
      setSubTab('outgoing');
      setLocalSuccess('Bağımlılık talebi hedef birime iletilmiştir.');
      if (onDependencyChanged && created) {
        onDependencyChanged(
          created.sourceWorkItemId,
          Number(created.sourceWorkItemUnresolvedCount ?? 1)
        );
      }
      if (onRefresh) await onRefresh();
    } catch (err) {
      setModalError(err?.message || 'Bağımlılık kaydı oluşturulamadı.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusChange = async (dep, newStatus) => {
    if (!canResolveDependency(dep)) {
      setLocalError(FORMAL_FORBIDDEN_MSG);
      return;
    }
    setLocalError(null);
    setLocalSuccess(null);
    try {
      setUpdatingId(dep.id);
      const updated = await dependenciesApi.updateStatus(dep.id, newStatus);
      setLocalSuccess(`Bağımlılık durumu güncellendi: ${DEP_STATUS_LABELS[newStatus] || newStatus}`);
      if (onDependencyChanged && updated && updated.sourceWorkItemId) {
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

  const formatDepSourceLabel = (dep) => {
    if (dep.sourceWorkItemId) {
      const code =
        dep.sourceWorkItemDisplayCode ||
        (dep.sourceWorkItemSequenceNumber
          ? `Story #${dep.sourceWorkItemSequenceNumber}`
          : `Story #${dep.sourceWorkItemId}`);
      return `${code} · ${dep.sourceWorkItemTitle || ''}`;
    }
    if (dep.sourceSprintName) {
      return `Sprint: ${dep.sourceSprintName}`;
    }
    if (dep.sourceSprintId) {
      return `Sprint #${dep.sourceSprintId}`;
    }
    return 'Genel Bağımlılık';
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
            Birimler arasındaki onay ve teslimat süreçlerinin kurumsal takip ekranı
          </p>
        </div>

        {canCreate && (
          <button
            type="button"
            className="dv-btn-primary"
            onClick={openCreateModal}
          >
            <IconPlus width={15} height={15} />
            <span>Yeni Bağımlılık Ekle</span>
          </button>
        )}
      </div>

      {/* Resmi Kurumsal Bilgi Bandı */}
      <div className="dv-info-banner">
        <IconInfo width={16} height={16} />
        <span>
          Birimler arası bağımlılıklar, ilgili hedef birimin onayı ile sonuçlandırılır. Bekleyen bağımlılıkları bulunan iş öğeleri kapatılamaz ve dönem tamamlama hesabına dahil edilmez.
        </span>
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

      {/* Bağımlılık Oluşturma Modalı (WideModal) */}
      <WideModal
        isOpen={showCreateModal && canCreate}
        title="Yeni Birimler Arası Bağımlılık"
        subtitle="Kaynak kullanıcı hikayesini ve destek beklenecek hedef birimi seçerek resmi bağımlılık talebi oluşturunuz."
        icon={
          <span className="dv-modal-icon">
            <IconLink width={17} height={17} />
          </span>
        }
        error={modalError}
        onClose={() => setShowCreateModal(false)}
        onSubmit={handleCreate}
        footer={
          <>
            <button
              type="button"
              className="dv-btn-secondary"
              onClick={() => setShowCreateModal(false)}
              disabled={submitting}
            >
              Vazgeç
            </button>
            <button
              type="submit"
              className="dv-btn-primary"
              disabled={submitting || selectableStories.length === 0 || targetTeams.length === 0}
            >
              {submitting ? 'Gönderiliyor...' : 'Bağımlılık Talebi Oluştur'}
            </button>
          </>
        }
      >
        <div className="wide-modal-grid">
          <div className="wide-modal-col">
            <div className="form-group">
              <label htmlFor="dv-source-story">Kaynak User Story *</label>
              <select
                id="dv-source-story"
                value={sourceWorkItemId}
                onChange={(e) => setSourceWorkItemId(e.target.value)}
                required
              >
                <option value="">Açık kullanıcı hikayesi seçiniz...</option>
                {selectableStories.map((story) => (
                  <option key={story.id} value={story.id}>
                    {getDisplayCode(story)} · {story.title}
                  </option>
                ))}
              </select>
            </div>

            <div className="form-group">
              <label htmlFor="dv-target-team">Hedef Birim *</label>
              <select
                id="dv-target-team"
                value={targetTeamId}
                onChange={(e) => setTargetTeamId(e.target.value)}
                required
              >
                <option value="">Destek beklenecek birim seçiniz...</option>
                {targetTeams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>

            {selectableStories.length === 0 && (
              <p className="dv-form-hint">
                Bağımlılık eklemek için bu birimde en az bir açık User Story bulunmalıdır.
              </p>
            )}
            {targetTeams.length === 0 && (
              <p className="dv-form-hint">
                Bağımlılık tanımlamak için organizasyonunuzda başka bir birim bulunmalıdır.
              </p>
            )}
          </div>

          <div className="wide-modal-col">
            <div className="form-group">
              <label htmlFor="dv-description">İhtiyaç Açıklaması *</label>
              <textarea
                id="dv-description"
                rows={6}
                maxLength={MAX_DEPENDENCY_DESC_LENGTH}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Hedef birimden beklenen teslimat, API sözleşmesi veya onay detayını yazınız..."
                required
              />
              <div className="dv-counter-row">
                <span className="dv-counter-hint">Açıklama alanı zorunludur ve boş bırakılamaz.</span>
                <span className={getCharCounterClass(description.length)}>
                  {description.length} / {MAX_DEPENDENCY_DESC_LENGTH}
                </span>
              </div>
            </div>
          </div>
        </div>
      </WideModal>

      {/* Alt Sekmeler */}
      <div className="dv-subtabs">
        <button
          type="button"
          className={`dv-subtab ${subTab === 'incoming' ? 'active' : ''}`}
          onClick={() => setSubTab('incoming')}
        >
          <span>Bize Yöneltilen Talepler (Gelen)</span>
          <span className="dv-counter">{incoming.length}</span>
        </button>
        <button
          type="button"
          className={`dv-subtab ${subTab === 'outgoing' ? 'active' : ''}`}
          onClick={() => setSubTab('outgoing')}
        >
          <span>Diğer Birimlerden Beklenenler (Giden)</span>
          <span className="dv-counter">{outgoing.length}</span>
        </button>
      </div>

      {/* Liste */}
      {activeList.length === 0 ? (
        <div className="dv-state">
          <IconLink width={34} height={34} />
          <h3>
            {subTab === 'incoming'
              ? 'Biriminize yöneltilmiş aktif bir bağımlılık talebi bulunmamaktadır.'
              : 'Diğer birimlerden beklenen aktif bir bağımlılık kaydı bulunmamaktadır.'}
          </h3>
          <p>
            {subTab === 'incoming'
              ? 'Diğer birimler biriminizden onay veya teslimat talep ettiğinde bu alanda listelenecektir.'
              : 'Yeni bir bağımlılık kaydı oluşturmak için sağ üstteki "Yeni Bağımlılık Ekle" butonunu kullanabilirsiniz.'}
          </p>
        </div>
      ) : (
        <div className="dv-list">
          {activeList.map((dep) => {
            const resolvable = canResolveDependency(dep);
            const isResolved = dep.status === 'Resolved';
            const statusClass = String(dep.status || 'Pending').toLowerCase();
            const isStoryDep = Boolean(dep.sourceWorkItemId);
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
                    {isStoryDep && subTab === 'outgoing' && onSelectWorkItem ? (
                      <button
                        type="button"
                        className="dv-story-link"
                        onClick={() => onSelectWorkItem(dep.sourceWorkItemId)}
                      >
                        {formatDepSourceLabel(dep)}
                      </button>
                    ) : (
                      <span className="dv-story-plain">
                        {!isStoryDep && <IconCalendar width={13} height={13} style={{ marginRight: 5, verticalAlign: 'middle' }} />}
                        {formatDepSourceLabel(dep)}
                      </span>
                    )}
                  </div>
                  <p className="dv-desc">{dep.description}</p>
                </div>

                <div className="dv-card-footer">
                  <div className="dv-meta">
                    <span>Oluşturulma: {formatDate(dep.createdAt)}</span>
                    {dep.resolvedAt && (
                      <span>
                        · Tamamlanma: {formatDate(dep.resolvedAt)}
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
                        <option value="Pending">Onay Bekliyor</option>
                        <option value="InProgress">İşlemde</option>
                        <option value="Resolved">Tamamlandı</option>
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
                          <span>Tamamlandı İşaretle</span>
                        </button>
                      )}
                    </div>
                  ) : (
                    !isResolved && (
                      <span className="dv-readonly-note">
                        {FORMAL_FORBIDDEN_MSG}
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
