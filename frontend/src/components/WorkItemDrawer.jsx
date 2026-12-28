import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { workItemsApi, dependenciesApi } from '../services/api';
import {
  IconClose,
  IconAlert,
  IconCheck,
  IconLock,
  IconPlus,
  IconCalendar,
  IconEye,
  IconBug,
  IconMessage,
  IconHistory,
} from './Icons';
import {
  getAncestorChain,
  formatTypeShort,
  getDisplayNumber,
  getDisplayCode,
  getSprintPhase,
  PRIORITY_OPTIONS,
  getPriorityLabel,
  getActivityFieldLabel,
} from '../utils/hierarchy';
import { MAX_DEPENDENCY_DESC_LENGTH, getCharCounterClass } from './DependencyLinesEditor';
import { TagBadges } from './TagSelector';
import { useAuth } from '../context/AuthContext';
import './WorkItemDrawer.css';

const STATUS_OPTIONS = ['New', 'Undone', 'Testing', 'Blocked', 'Closed'];

export default function WorkItemDrawer({
  isOpen,
  item,
  sprints,
  allWorkItems = [],
  teamMembers = [],
  teamsDirectory = [],
  isReadOnly = false,
  readOnly = false,
  previewMode = false,
  hideFeed = false,
  onClose,
  onSave,
  onSelectItem,
  onPreviewItem,
  onUpdateStatus,
  onQuickCreateTask,
  onDependencyCreated,
}) {
  const { user: currentUser, isPatron, isLeader, hasPermission } = useAuth();
  const canManageDeps = isPatron || isLeader || hasPermission('canManageDependencies');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState('New');
  const [priority, setPriority] = useState('Medium');
  const [sprintId, setSprintId] = useState('');
  const [storyPoints, setStoryPoints] = useState('');
  const [estimatedHours, setEstimatedHours] = useState('');
  const [assigneeUserId, setAssigneeUserId] = useState('');
  const [externalDependency, setExternalDependency] = useState('');
  const [depTargetTeamId, setDepTargetTeamId] = useState('');
  const [depDescription, setDepDescription] = useState('');
  const [depSubmitting, setDepSubmitting] = useState(false);
  const [depFeedback, setDepFeedback] = useState('');
  const [acceptanceCriteria, setAcceptanceCriteria] = useState('');
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [isAddingTask, setIsAddingTask] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');

  // Yorumlar & Otomatik Aktivite Geçmişi
  const [activeDrawerTab, setActiveDrawerTab] = useState('comments'); // 'comments' | 'activities'
  const [comments, setComments] = useState([]);
  const [activities, setActivities] = useState([]);
  const [loadingFeed, setLoadingFeed] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [commentAuthor, setCommentAuthor] = useState(() => {
    try {
      return localStorage.getItem('ashure_comment_author') || '';
    } catch {
      return '';
    }
  });
  const [isPostingComment, setIsPostingComment] = useState(false);
  const [feedError, setFeedError] = useState('');

  // En güncel item referansı (optimistic UI güncellemeleri drawer içinde anlık yansısın)
  const liveItem = useMemo(() => {
    if (!item) return null;
    return allWorkItems.find((w) => w.id === item.id) || item;
  }, [item, allWorkItems]);

  const loadItemFeed = useCallback(async (targetId) => {
    if (!targetId) return;
    setLoadingFeed(true);
    setFeedError('');
    try {
      const [commentRows, activityRows] = await Promise.all([
        workItemsApi.getComments(targetId).catch(() => []),
        workItemsApi.getActivities(targetId).catch(() => []),
      ]);
      setComments(Array.isArray(commentRows) ? commentRows : []);
      setActivities(Array.isArray(activityRows) ? activityRows : []);
    } catch (err) {
      setFeedError(err.message || 'Yorumlar ve geçmiş yüklenemedi.');
    } finally {
      setLoadingFeed(false);
    }
  }, []);

  useEffect(() => {
    if (item && isOpen) {
      setTitle(item.title || '');
      setDescription(item.description || '');
      setStatus(item.status || 'New');
      setPriority(getPriorityLabel(item.priority));
      setSprintId(item.sprintId ? String(item.sprintId) : '');
      setStoryPoints(item.storyPoints !== null && item.storyPoints !== undefined ? String(item.storyPoints) : '');
      setEstimatedHours(item.estimatedHours !== null && item.estimatedHours !== undefined ? String(item.estimatedHours) : '');
      setAssigneeUserId(item.assigneeUserId ? String(item.assigneeUserId) : '');
      setExternalDependency(item.externalDependency || '');
      setDepTargetTeamId('');
      setDepDescription('');
      setDepFeedback('');
      setAcceptanceCriteria(item.acceptanceCriteria || '');
      setNewTaskTitle('');
      setCommentText('');
      setError('');
      setFeedError('');
      setActiveDrawerTab('comments');
      if (!hideFeed) {
        loadItemFeed(item.id);
      } else {
        setComments([]);
        setActivities([]);
        setLoadingFeed(false);
        setFeedError('');
      }
    }
  }, [item?.id, isOpen, hideFeed, loadItemFeed]);

  // Optimistic durum/öncelik değişimleri drawer içinde anlık yansısın
  useEffect(() => {
    if (liveItem && isOpen) {
      setStatus(liveItem.status || 'New');
      setPriority(getPriorityLabel(liveItem.priority));
    }
  }, [liveItem?.status, liveItem?.priority, isOpen]);

  // Status, Priority, SprintId veya StoryPoints değiştiğinde geçmişi tazele
  useEffect(() => {
    if (liveItem?.id && isOpen) {
      workItemsApi.getActivities(liveItem.id)
        .then((rows) => {
          if (Array.isArray(rows)) setActivities(rows);
        })
        .catch(() => {});
    }
  }, [liveItem?.id, liveItem?.status, liveItem?.priority, liveItem?.sprintId, liveItem?.storyPoints, isOpen]);

  const ancestors = useMemo(
    () => (liveItem ? getAncestorChain(liveItem, allWorkItems) : []),
    [liveItem, allWorkItems]
  );

  const childTasks = useMemo(() => {
    if (!liveItem || liveItem.type !== 'UserStory') return [];
    return allWorkItems.filter((w) => w.type === 'Task' && w.parentId === liveItem.id);
  }, [liveItem, allWorkItems]);

  if (!isOpen || !liveItem) return null;

  const isUserStory = liveItem.type === 'UserStory';
  const isTask = liveItem.type === 'Task';

  const currentSprint = liveItem.sprintId
    ? sprints.find((s) => s.id === liveItem.sprintId)
    : null;
  const sprintPhase = getSprintPhase(currentSprint);

  const completedTasksCount = childTasks.filter((t) => t.status === 'Closed').length;
  const allTasksCompleted = childTasks.length > 0 && completedTasksCount === childTasks.length;

  const lockedReadOnly = Boolean(isReadOnly || readOnly);
  const effectiveReadOnly = previewMode || lockedReadOnly;
  const isMovingOutOfClosed =
    !previewMode && lockedReadOnly && !readOnly && Number(sprintId || 0) !== Number(liveItem.sprintId || 0);

  const handleAncestorClick = (anc) => {
    if (onPreviewItem) {
      onPreviewItem(anc);
    } else if (onSelectItem) {
      onSelectItem(anc);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (previewMode || (lockedReadOnly && !isMovingOutOfClosed)) return;

    if (!title.trim()) {
      setError('İş öğesi başlığı boş olamaz.');
      return;
    }

    const parsedPoints = isUserStory && storyPoints !== '' ? Number(storyPoints) : null;
    if (parsedPoints !== null && (!Number.isInteger(parsedPoints) || parsedPoints < 0)) {
      setError('Story Points 0 veya pozitif bir tam sayı olmalıdır.');
      return;
    }

    const parsedHours = isUserStory && estimatedHours !== '' ? Number(estimatedHours) : null;
    if (parsedHours !== null && (!Number.isFinite(parsedHours) || parsedHours < 0)) {
      setError('Tahmini saat 0 veya pozitif bir sayı olmalıdır.');
      return;
    }

    setIsSaving(true);
    setError('');

    try {
      const payload = isMovingOutOfClosed
        ? { sprintId: sprintId ? parseInt(sprintId, 10) : null }
        : {
            title: title.trim(),
            description: description.trim(),
            status,
            priority,
            sprintId: sprintId ? parseInt(sprintId, 10) : null,
            storyPoints: isUserStory ? parsedPoints : null,
            estimatedHours: isUserStory ? parsedHours : null,
            assigneeUserId: isUserStory ? (assigneeUserId ? parseInt(assigneeUserId, 10) : 0) : null,
            ...(isUserStory && canManageDeps
              ? { externalDependency: externalDependency.trim() }
              : {}),
            acceptanceCriteria: isTask ? acceptanceCriteria.trim() : liveItem.acceptanceCriteria,
          };

      await onSave(liveItem.id, payload);
      onClose();
    } catch (err) {
      setError(err.message || 'Güncelleme sırasında bir hata oluştu.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleTask = (task) => {
    if (effectiveReadOnly || !onUpdateStatus) return;
    const nextStatus = task.status === 'Closed' ? 'Undone' : 'Closed';
    onUpdateStatus(task.id, nextStatus);
  };

  const handleQuickAddTask = async () => {
    const trimmed = newTaskTitle.trim();
    if (!trimmed || !onQuickCreateTask || effectiveReadOnly) return;

    setIsAddingTask(true);
    setError('');
    try {
      await onQuickCreateTask({
        parentStory: liveItem,
        title: trimmed,
      });
      setNewTaskTitle('');
    } catch (err) {
      setError(err.message || 'Alt görev eklenemedi.');
    } finally {
      setIsAddingTask(false);
    }
  };

  const handleMarkStoryClosed = () => {
    if (effectiveReadOnly || !onUpdateStatus) return;
    setStatus('Closed');
    onUpdateStatus(liveItem.id, 'Closed');
  };

  const handleQuickCreateDependency = async () => {
    const parsedTeamId = parseInt(depTargetTeamId, 10);
    const trimmed = depDescription.trim();
    if (!parsedTeamId) {
      setError('Lütfen hedef birimi seçiniz.');
      return;
    }
    if (!trimmed) {
      setError('Lütfen ihtiyaç açıklamasını giriniz.');
      return;
    }
    if (trimmed.length > MAX_DEPENDENCY_DESC_LENGTH) {
      setError(`İhtiyaç açıklaması en fazla ${MAX_DEPENDENCY_DESC_LENGTH} karakter olabilir.`);
      return;
    }
    setDepSubmitting(true);
    setError('');
    setDepFeedback('');
    try {
      const created = await dependenciesApi.createForWorkItem(liveItem.id, {
        targetTeamId: parsedTeamId,
        description: trimmed,
      });
      setDepTargetTeamId('');
      setDepDescription('');
      setDepFeedback('Birimler arası bağımlılık talebi oluşturuldu ve hedef birime bildirildi.');
      if (onDependencyCreated) {
        onDependencyCreated(liveItem.id, Number(created?.sourceWorkItemUnresolvedCount ?? 1));
      }
    } catch (err) {
      setError(err?.message || 'Bağımlılık kaydı oluşturulamadı.');
    } finally {
      setDepSubmitting(false);
    }
  };

  const handleAddComment = async () => {
    const trimmed = commentText.trim();
    if (!trimmed || effectiveReadOnly) return;

    const author = commentAuthor.trim() || 'Ekip Üyesi';
    setIsPostingComment(true);
    setFeedError('');
    try {
      try {
        localStorage.setItem('ashure_comment_author', author);
      } catch {
        // ignore storage errors
      }
      const created = await workItemsApi.addComment(liveItem.id, {
        authorName: author,
        content: trimmed,
      });
      setComments((prev) => [created, ...prev]);
      setCommentText('');
    } catch (err) {
      setFeedError(err.message || 'Yorum gönderilemedi.');
    } finally {
      setIsPostingComment(false);
    }
  };

  const formatTimestamp = (value) => {
    if (!value) return '';
    const normalized = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`;
    const date = new Date(normalized);
    if (Number.isNaN(date.getTime())) return value;
    return date.toLocaleString('tr-TR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  return (
    <div className="drawer-overlay" onClick={onClose}>
      <div className="drawer-content" onClick={(e) => e.stopPropagation()}>
        {/* Drawer Üst Bar */}
        <div className="drawer-header">
          <div className="drawer-header-left">
            <span className={`type-badge type-badge--${liveItem.type.toLowerCase()}`}>
              {liveItem.type === 'Bug' && <IconBug width={12} height={12} />}
              <span>{formatTypeShort(liveItem.type)}</span>
            </span>
            <span className="drawer-item-id">#{getDisplayNumber(liveItem)}</span>
            <span className={`priority-pill priority-pill--${priority.toLowerCase()}`}>
              {priority}
            </span>
            {previewMode && (
              <span className="drawer-preview-pill">
                <IconEye width={12} height={12} />
                <span>Önizleme</span>
              </span>
            )}
          </div>
          <button type="button" className="drawer-close-btn" onClick={onClose} title="Kapat">
            <IconClose width={18} height={18} />
          </button>
        </div>

        {/* Tam Bağlam & Hiyerarşi Yolu (Breadcrumb + Sprint Rozeti) */}
        <div className="drawer-context-bar">
          <div className="drawer-breadcrumb">
            {ancestors.length > 0 ? (
              ancestors.map((anc, idx) => (
                <React.Fragment key={anc.id}>
                  {idx > 0 && <span className="drawer-bc-sep">›</span>}
                  <button
                    type="button"
                    className="drawer-bc-link"
                    onClick={() => handleAncestorClick(anc)}
                    title={`${getDisplayCode(anc)}: ${anc.title}`}
                  >
                    {getDisplayCode(anc)}
                  </button>
                </React.Fragment>
              ))
            ) : (
              <span className="drawer-bc-root">Üst Seviye Öğe</span>
            )}
          </div>

          <span className={`drawer-sprint-badge is-${sprintPhase.key}`}>
            <IconCalendar width={12} height={12} />
            <span>
              {currentSprint ? `${currentSprint.name} (${sprintPhase.label})` : 'Backlog'}
            </span>
          </span>
        </div>

        {previewMode && (
          <div className="drawer-preview-banner">
            <IconEye width={15} height={15} />
            <span>
              Bu öğe salt-okunur önizleme modunda açıldı. Düzenleme veya kaydetme işlemleri kapalıdır.
            </span>
          </div>
        )}

        {previewMode && ancestors.length > 0 && (
          <div className="drawer-hierarchy-panel">
            <span className="drawer-hierarchy-label">Üst Hiyerarşi Bağlamı</span>
            <div className="drawer-hierarchy-chain">
              {ancestors.map((anc, idx) => (
                <React.Fragment key={anc.id}>
                  {idx > 0 && <span className="drawer-hierarchy-sep">›</span>}
                  <button
                    type="button"
                    className="drawer-hierarchy-node"
                    onClick={() => handleAncestorClick(anc)}
                    title={`${getDisplayCode(anc)}: ${anc.title}`}
                  >
                    <span className="drawer-hierarchy-type">
                      {formatTypeShort(anc.type)}: #{getDisplayNumber(anc)}
                    </span>
                    <span className="drawer-hierarchy-title">{anc.title}</span>
                  </button>
                </React.Fragment>
              ))}
            </div>
          </div>
        )}

        {!previewMode && lockedReadOnly && (
          <div className="drawer-readonly-banner">
            <IconLock width={15} height={15} />
            <span>
              Bu iş öğesi kapatılmış bir sprint içinde (salt-okunur). Değişiklik yapmak için sprinti yeniden açın veya aşağıdan başka sprinte/Backlog&apos;a taşıyın.
            </span>
          </div>
        )}

        {isUserStory && Number(liveItem?.unresolvedDependencyCount ?? 0) > 0 && (
          <div className="drawer-dep-lock-banner" role="alert">
            <IconLock width={15} height={15} />
            <span>
              <strong>Dış Bağımlılık Bekleniyor ({liveItem.unresolvedDependencyCount}):</strong>{' '}
              Bu kullanıcı hikayesi, ilişkili dış birim bağımlılıkları onaylanıp tamamlanmadığı sürece kapatılamaz.
            </span>
          </div>
        )}

        {error && <div className="drawer-error">{error}</div>}

        <form onSubmit={handleSubmit} className="drawer-form">
          {/* Başlık */}
          <div className="drawer-field">
            <label htmlFor="drawer-title">Başlık</label>
            <input
              id="drawer-title"
              type="text"
              value={title}
              disabled={effectiveReadOnly}
              onChange={(e) => setTitle(e.target.value)}
              required
            />
          </div>

          {/* 5 Durum Seçici */}
          <div className="drawer-field">
            <div className="drawer-status-label-row">
              <label>Durum (Status)</label>
              <span className={`status-badge status-badge--${status.toLowerCase()} drawer-status-current-pill`}>
                <IconCheck width={11} height={11} strokeWidth={2.6} />
                <span>{status}</span>
              </span>
            </div>
            <div className="status-button-group" role="group" aria-label="Durum seçici">
              {STATUS_OPTIONS.map((st) => {
                const isSelected = status === st;
                return (
                  <button
                    type="button"
                    key={st}
                    disabled={effectiveReadOnly}
                    aria-pressed={isSelected}
                    className={`drawer-status-btn drawer-status-btn--${st.toLowerCase()} ${
                      isSelected ? 'is-selected' : 'is-unselected'
                    }`}
                    onClick={() => setStatus(st)}
                  >
                    {isSelected && <IconCheck width={13} height={13} strokeWidth={2.8} />}
                    <span>{st}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Öncelik ve Sprint Seçimi */}
          <div className="drawer-metrics-grid">
            <div className="drawer-field">
              <label htmlFor="drawer-priority">Öncelik (Priority)</label>
              <select
                id="drawer-priority"
                value={priority}
                disabled={effectiveReadOnly}
                onChange={(e) => setPriority(e.target.value)}
              >
                {PRIORITY_OPTIONS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>

            <div className="drawer-field">
              <label htmlFor="drawer-sprint">Sprint Ataması</label>
              <select
                id="drawer-sprint"
                value={sprintId}
                disabled={previewMode}
                onChange={(e) => setSprintId(e.target.value)}
              >
                <option value="">(Backlog - Sprint Dışı)</option>
                {sprints.map((s) => {
                  const ph = getSprintPhase(s);
                  return (
                    <option
                      key={s.id}
                      value={s.id}
                      disabled={Boolean(s.isClosed) && s.id !== liveItem.sprintId}
                    >
                      {s.name} ({ph.label})
                    </option>
                  );
                })}
              </select>
            </div>
          </div>

          {/* Story Points, Tahmini Saat & Atanan Kişi YALNIZCA UserStory seviyesinde */}
          {isUserStory && (
            <>
              <div className="drawer-metrics-grid">
                <div className="drawer-field">
                  <label htmlFor="drawer-sp">Story Points</label>
                  <input
                    id="drawer-sp"
                    type="number"
                    min="0"
                    step="1"
                    placeholder="Örn: 5"
                    disabled={effectiveReadOnly}
                    value={storyPoints}
                    onChange={(e) => setStoryPoints(e.target.value)}
                  />
                </div>

                <div className="drawer-field">
                  <label htmlFor="drawer-hours">Tahmini Saat</label>
                  <input
                    id="drawer-hours"
                    type="number"
                    min="0"
                    step="0.5"
                    placeholder="Örn: 8"
                    disabled={effectiveReadOnly}
                    value={estimatedHours}
                    onChange={(e) => setEstimatedHours(e.target.value)}
                  />
                </div>
              </div>

              <div className="drawer-field">
                <label htmlFor="drawer-assignee">Sorumlu Ekip Üyesi</label>
                <select
                  id="drawer-assignee"
                  value={assigneeUserId}
                  disabled={effectiveReadOnly}
                  onChange={(e) => setAssigneeUserId(e.target.value)}
                >
                  <option value="">Atanmamış</option>
                  {(Array.isArray(teamMembers) ? teamMembers : []).map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.fullName || m.username} ({m.role})
                    </option>
                  ))}
                </select>
                {(() => {
                  const matchedMember = (Array.isArray(teamMembers) ? teamMembers : []).find(
                    (m) => String(m.id) === String(assigneeUserId)
                  );
                  const tagsToShow = matchedMember?.tags || (
                    Number(liveItem?.assigneeUserId) === Number(assigneeUserId) ? liveItem?.assigneeTags : []
                  );
                  return Array.isArray(tagsToShow) && tagsToShow.length > 0 ? (
                    <div style={{ marginTop: 6 }}>
                      <TagBadges tags={tagsToShow} max={4} compact />
                    </div>
                  ) : null;
                })()}
              </div>
            </>
          )}

          {/* User Story Özel Alanı: Dışa Bağımlılık */}
          {isUserStory && (
            <div className="drawer-field dependency-card">
              <div className="field-header">
                <IconAlert width={16} height={16} />
                <label htmlFor="drawer-dependency">
                  Dışa Bağımlılık (External Dependency){!canManageDeps ? ' (Salt-Okunur)' : ''}
                </label>
              </div>
              <p className="field-hint">
                Bu User Story&apos;nin tamamlanması için başka bir ekibe, servise veya üçüncü taraf API&apos;ye olan bağımlılıkları belirtin.
              </p>
              <textarea
                id="drawer-dependency"
                rows="2"
                disabled={effectiveReadOnly || !canManageDeps}
                placeholder="Örn: Muhasebe mikroservisi fatura API şablonu veya Banka Sanal POS anahtarları bekleniyor..."
                value={externalDependency}
                onChange={(e) => setExternalDependency(e.target.value)}
              />
              {!effectiveReadOnly && canManageDeps && (
                <div className="drawer-dep-create-box">
                  <span className="drawer-dep-create-label">Birimler Arası Bağımlılık Kaydı Oluştur</span>
                  <div className="drawer-dep-create-row">
                    <select
                      value={depTargetTeamId}
                      disabled={depSubmitting}
                      onChange={(e) => setDepTargetTeamId(e.target.value)}
                    >
                      <option value="">Hedef ekip seçin...</option>
                      {(Array.isArray(teamsDirectory) ? teamsDirectory : [])
                        .filter((t) => Number(t.id) !== Number(liveItem.teamId))
                        .map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                    </select>
                  </div>
                  <textarea
                    rows={3}
                    maxLength={MAX_DEPENDENCY_DESC_LENGTH}
                    placeholder="Beklenen teslimat veya onay açıklaması..."
                    value={depDescription}
                    disabled={depSubmitting}
                    onChange={(e) => setDepDescription(e.target.value)}
                    style={{ width: '100%', boxSizing: 'border-box', resize: 'vertical' }}
                  />
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 }}>
                    <button
                      type="button"
                      className="btn-todo-add"
                      disabled={depSubmitting}
                      onClick={handleQuickCreateDependency}
                    >
                      <IconPlus width={13} height={13} />
                      <span>{depSubmitting ? 'Ekleniyor...' : 'Bağımlılık Ekle'}</span>
                    </button>
                    <span className={getCharCounterClass(depDescription.length)}>
                      {depDescription.length} / {MAX_DEPENDENCY_DESC_LENGTH}
                    </span>
                  </div>
                  {depFeedback && <span className="drawer-dep-feedback">{depFeedback}</span>}
                </div>
              )}
            </div>
          )}

          {/* User Story Alt Görevler (Todo List / Checklist) */}
          {isUserStory && (
            <div className="drawer-todo-section">
              <div className="drawer-todo-header">
                <span>Yapılacaklar Listesi (Tasks)</span>
                <span className="drawer-todo-counter">
                  {completedTasksCount} / {childTasks.length} Tamamlandı
                </span>
              </div>

              {allTasksCompleted && liveItem.status !== 'Closed' && !effectiveReadOnly && (
                <div className="drawer-all-done-prompt">
                  <span>Tüm alt görevler bitti.</span>
                  <button
                    type="button"
                    className="btn-close-story-prompt"
                    onClick={handleMarkStoryClosed}
                  >
                    <IconCheck width={13} height={13} />
                    <span>Story&apos;yi Closed yap</span>
                  </button>
                </div>
              )}

              <div className="drawer-todo-list">
                {childTasks.length === 0 ? (
                  <p className="drawer-todo-empty">Henüz alt görev eklenmedi.</p>
                ) : (
                  childTasks.map((task) => {
                    const isDone = task.status === 'Closed';
                    return (
                      <div key={task.id} className={`drawer-todo-row ${isDone ? 'is-done' : ''}`}>
                        <input
                          type="checkbox"
                          className="todo-checkbox"
                          checked={isDone}
                          disabled={effectiveReadOnly}
                          onChange={() => handleToggleTask(task)}
                          aria-label={`${getDisplayCode(task)} tamamlandı olarak işaretle`}
                        />
                        <button
                          type="button"
                          className="drawer-todo-title-btn"
                          onClick={() => (previewMode && onPreviewItem ? onPreviewItem(task) : onSelectItem && onSelectItem(task))}
                          title={previewMode ? `${getDisplayCode(task)}: ${task.title}` : 'Görev detayını aç'}
                        >
                          <span className="todo-task-id">#{getDisplayNumber(task)}</span>
                          <span className="todo-task-title">{task.title}</span>
                        </button>
                        <span className={`status-badge status-badge--${task.status.toLowerCase()} todo-status-mini`}>
                          {task.status}
                        </span>
                      </div>
                    );
                  })
                )}
              </div>

              {!effectiveReadOnly && onQuickCreateTask && (
                <div className="drawer-todo-add-row">
                  <input
                    type="text"
                    className="drawer-todo-input"
                    placeholder="Görev ekle, Enter'a bas"
                    value={newTaskTitle}
                    disabled={isAddingTask}
                    onChange={(e) => setNewTaskTitle(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleQuickAddTask();
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn-todo-add"
                    disabled={isAddingTask || !newTaskTitle.trim()}
                    onClick={handleQuickAddTask}
                  >
                    <IconPlus width={14} height={14} />
                    <span>Ekle</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Task Özel Alanı: Kabul Kriterleri */}
          {isTask && (
            <div className="drawer-field criteria-card">
              <div className="field-header">
                <IconCheck width={16} height={16} />
                <label htmlFor="drawer-criteria">Kabul Kriterleri (Acceptance Criteria)</label>
              </div>
              <p className="field-hint">
                Bu görevin tamamlanmış (Done) sayılması için sağlanması gereken somut kabul koşulları.
              </p>
              <textarea
                id="drawer-criteria"
                rows="3"
                disabled={effectiveReadOnly}
                placeholder="Örn: İstek zaman aşımı 5 saniye olmalı ve hata durumunda 3 kez yeniden denenmeli..."
                value={acceptanceCriteria}
                onChange={(e) => setAcceptanceCriteria(e.target.value)}
              />
            </div>
          )}

          {/* Açıklama */}
          <div className="drawer-field">
            <label htmlFor="drawer-desc">Detaylı Açıklama</label>
            <textarea
              id="drawer-desc"
              rows="4"
              disabled={effectiveReadOnly}
              placeholder="İşin kapsamı, teknik detaylar ve notlar..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          {/* Butonlar */}
          <div className="drawer-actions">
            <button
              type="button"
              className="btn-cancel"
              onClick={onClose}
              disabled={isSaving}
            >
              {previewMode || (lockedReadOnly && !isMovingOutOfClosed) ? 'Kapat' : 'Vazgeç'}
            </button>
            {!previewMode && (!lockedReadOnly || isMovingOutOfClosed) && (
              <button
                type="submit"
                className="btn-primary"
                disabled={isSaving}
              >
                {isSaving
                  ? 'Kaydediliyor...'
                  : isMovingOutOfClosed
                    ? "Seçili Sprint / Backlog'a Taşı"
                    : 'Değişiklikleri Kaydet'}
              </button>
            )}
          </div>
        </form>

        {/* Yorumlar | Otomatik Aktivite Geçmişi Sekmeli Alanı */}
        {!hideFeed && (
        <div className="drawer-feed-section">
          <div className="drawer-feed-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={activeDrawerTab === 'comments'}
              className={`drawer-feed-tab ${activeDrawerTab === 'comments' ? 'is-active' : ''}`}
              onClick={() => setActiveDrawerTab('comments')}
            >
              <IconMessage width={14} height={14} />
              <span>Yorumlar</span>
              <span className="drawer-feed-count">{comments.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeDrawerTab === 'activities'}
              className={`drawer-feed-tab ${activeDrawerTab === 'activities' ? 'is-active' : ''}`}
              onClick={() => setActiveDrawerTab('activities')}
            >
              <IconHistory width={14} height={14} />
              <span>Geçmiş</span>
              <span className="drawer-feed-count">{activities.length}</span>
            </button>
          </div>

          {feedError && <div className="drawer-feed-error">{feedError}</div>}

          {activeDrawerTab === 'comments' ? (
            <div className="drawer-feed-body">
              {!effectiveReadOnly && (
                <div className="drawer-comment-composer">
                  <div className="drawer-comment-meta-row" style={{ fontSize: '0.78rem', color: '#475569', fontWeight: 600 }}>
                    <span>Yazar: {currentUser?.fullName || currentUser?.username}</span>
                  </div>
                  <textarea
                    rows="2"
                    className="drawer-comment-textarea"
                    placeholder="Yorum ekle..."
                    value={commentText}
                    disabled={isPostingComment}
                    onChange={(e) => setCommentText(e.target.value)}
                  />
                  <div className="drawer-comment-actions">
                    <button
                      type="button"
                      className="btn-comment-send"
                      disabled={isPostingComment || !commentText.trim()}
                      onClick={handleAddComment}
                    >
                      {isPostingComment ? 'Gönderiliyor...' : 'Yorum Ekle'}
                    </button>
                  </div>
                </div>
              )}

              {loadingFeed ? (
                <p className="drawer-feed-empty">Yükleniyor...</p>
              ) : comments.length === 0 ? (
                <p className="drawer-feed-empty">Henüz yorum bulunmuyor.</p>
              ) : (
                <div className="drawer-comment-list">
                  {comments.map((comment) => (
                    <div key={comment.id} className="drawer-comment-item">
                      <div className="drawer-comment-header">
                        <span className="drawer-comment-name">{comment.authorName}</span>
                        <span className="drawer-comment-time">{formatTimestamp(comment.createdAt)}</span>
                      </div>
                      <p className="drawer-comment-content">{comment.content}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="drawer-feed-body">
              {loadingFeed ? (
                <p className="drawer-feed-empty">Yükleniyor...</p>
              ) : activities.length === 0 ? (
                <p className="drawer-feed-empty">Henüz aktivite kaydı yok.</p>
              ) : (
                <div className="drawer-activity-list">
                  {activities.map((act) => (
                    <div key={act.id} className="drawer-activity-item">
                      <div className="drawer-activity-top">
                        <span className="drawer-activity-field">
                          {getActivityFieldLabel(act.fieldName)}
                        </span>
                        <span className="drawer-activity-time">{formatTimestamp(act.createdAt)}</span>
                      </div>
                      <div className="drawer-activity-change">
                        {act.oldValue ? (
                          <>
                            <span className="activity-old">{act.oldValue}</span>
                            <span className="activity-arrow">›</span>
                            <span className="activity-new">{act.newValue || '-'}</span>
                          </>
                        ) : (
                          <span className="activity-new">{act.newValue || act.action}</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
        )}
      </div>
    </div>
  );
}
