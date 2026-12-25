import React, { useState, useEffect, useMemo } from 'react';
import {
  IconPlus,
  IconCalendar,
  IconAlert,
  IconCheck,
  IconEmpty,
  IconUserStory,
  IconTask,
  IconChevronRight,
  IconChevronDown,
  IconList,
  IconColumns,
  IconLock,
  IconUnlock,
  IconClock,
  IconLayers,
  IconBug,
  IconSearch,
  IconClose,
} from './Icons';
import {
  getAncestorChain,
  getDisplayNumber,
  getDisplayCode,
  getSprintPhase,
  PRIORITY_OPTIONS,
  getPriorityLabel,
  matchesWorkItemFilters,
  sortWorkItems,
} from '../utils/hierarchy';
import CloseSprintModal from './CloseSprintModal';
import { useAuth } from '../context/AuthContext';
import './SprintView.css';

const STATUS_LIST = ['New', 'Undone', 'Testing', 'Blocked', 'Closed'];
const SPRINT_TYPE_FILTERS = ['UserStory', 'Task', 'Bug'];
const SPRINT_VIEW_MODE_STORAGE_KEY = 'ashure_sprint_view_mode';

export default function SprintView({
  sprints,
  workItems,
  preferredSprintId,
  onPreferredSprintConsumed,
  onOpenCreateSprint,
  onOpenCreateTask,
  onQuickCreateTask,
  onUpdateStatus,
  onSelectItem,
  onPreviewItem,
  onGoToBacklogItem,
  onCloseSprint,
  onReopenSprint,
}) {
  const { hasPermission } = useAuth();
  const canManageSprints = hasPermission('canCreateSprint');
  const [selectedSprintId, setSelectedSprintId] = useState(() => {
    const activeOpen = sprints.find((s) => s.isActive && !s.isClosed);
    const anyOpen = sprints.find((s) => !s.isClosed);
    return activeOpen ? activeOpen.id : anyOpen ? anyOpen.id : sprints[0]?.id || null;
  });

  const [viewMode, setViewMode] = useState(() => {
    try {
      const saved = localStorage.getItem(SPRINT_VIEW_MODE_STORAGE_KEY);
      return saved === 'board' || saved === 'list' ? saved : 'list';
    } catch {
      return 'list';
    }
  }); // 'list' | 'board'
  // Akordiyon Liste: Varsayılan olarak tüm UserStory satırları KAPALI
  const [expandedStoryIds, setExpandedStoryIds] = useState(new Set());
  const [isCloseModalOpen, setIsCloseModalOpen] = useState(false);
  const [isReopening, setIsReopening] = useState(false);

  // Hızlı Todo ekleme state'i (storyId -> draft title)
  const [todoDrafts, setTodoDrafts] = useState({});
  const [addingStoryId, setAddingStoryId] = useState(null);

  // Arama, Filtreleme ve Sıralama State'leri
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [priorityFilter, setPriorityFilter] = useState('ALL');
  const [sortBy, setSortBy] = useState('default');

  const hasActiveFilters =
    Boolean(searchQuery.trim()) ||
    typeFilter !== 'ALL' ||
    statusFilter !== 'ALL' ||
    priorityFilter !== 'ALL' ||
    sortBy !== 'default';

  const handleClearFilters = () => {
    setSearchQuery('');
    setTypeFilter('ALL');
    setStatusFilter('ALL');
    setPriorityFilter('ALL');
    setSortBy('default');
  };

  // Kanban sürükle-bırak state
  const [draggedItemId, setDraggedItemId] = useState(null);
  const [dragOverColumn, setDragOverColumn] = useState(null);

  useEffect(() => {
    try {
      localStorage.setItem(SPRINT_VIEW_MODE_STORAGE_KEY, viewMode);
    } catch {
      // localStorage erişilemiyorsa sessizce geç
    }
  }, [viewMode]);

  useEffect(() => {
    if (!preferredSprintId) return;
    if (sprints.some((s) => s.id === preferredSprintId)) {
      setSelectedSprintId(preferredSprintId);
    }
    if (onPreferredSprintConsumed) {
      onPreferredSprintConsumed();
    }
  }, [preferredSprintId, sprints, onPreferredSprintConsumed]);

  useEffect(() => {
    if (sprints.length === 0) {
      setSelectedSprintId(null);
      return;
    }
    if (!sprints.some((s) => s.id === selectedSprintId)) {
      const activeOpen = sprints.find((s) => s.isActive && !s.isClosed);
      setSelectedSprintId(activeOpen ? activeOpen.id : sprints[0].id);
    }
  }, [sprints, selectedSprintId]);

  const currentSprint = sprints.find((s) => s.id === selectedSprintId) || sprints[0] || null;
  const currentPhase = getSprintPhase(currentSprint);
  const isClosedSprint = Boolean(currentSprint?.isClosed);

  const sprintItems = useMemo(
    () => workItems.filter((w) => w.sprintId === currentSprint?.id),
    [workItems, currentSprint?.id]
  );

  const storiesInSprint = useMemo(
    () => sprintItems.filter((w) => w.type === 'UserStory'),
    [sprintItems]
  );

  const bugsInSprint = useMemo(
    () => sprintItems.filter((w) => w.type === 'Bug'),
    [sprintItems]
  );

  // Story'ye bağlı tüm alt Task'ları bul (aynı sprint veya backlog'daki alt görevler dahil)
  const getTasksForStory = (storyId) =>
    workItems.filter((w) => w.type === 'Task' && w.parentId === storyId);

  const standaloneTasks = sprintItems.filter(
    (w) => w.type === 'Task' && (!w.parentId || !storiesInSprint.some((s) => s.id === w.parentId))
  );

  const filterParams = useMemo(
    () => ({
      query: searchQuery,
      type: typeFilter,
      status: statusFilter,
      priority: priorityFilter,
    }),
    [searchQuery, typeFilter, statusFilter, priorityFilter]
  );

  const visibleStories = useMemo(() => {
    const matched = storiesInSprint.filter((story) => {
      if (typeFilter === 'Task' || typeFilter === 'Bug') {
        if (typeFilter === 'Bug') return false;
        const storyTasks = getTasksForStory(story.id);
        return storyTasks.some((t) => matchesWorkItemFilters(t, filterParams));
      }
      if (matchesWorkItemFilters(story, filterParams)) return true;
      // Arama/durum/öncelik filtresi alt task ile eşleşirse üst Story görünür kalsın
      if (typeFilter === 'ALL' && (searchQuery.trim() || statusFilter !== 'ALL' || priorityFilter !== 'ALL')) {
        const storyTasks = getTasksForStory(story.id);
        return storyTasks.some((t) => matchesWorkItemFilters(t, filterParams));
      }
      return false;
    });
    return sortWorkItems(matched, sortBy);
  }, [storiesInSprint, workItems, filterParams, typeFilter, searchQuery, statusFilter, priorityFilter, sortBy]);

  const visibleBugs = useMemo(() => {
    if (typeFilter !== 'ALL' && typeFilter !== 'Bug') return [];
    const matched = bugsInSprint.filter((b) => matchesWorkItemFilters(b, filterParams));
    return sortWorkItems(matched, sortBy);
  }, [bugsInSprint, filterParams, typeFilter, sortBy]);

  const visibleStandaloneTasks = useMemo(() => {
    if (typeFilter !== 'ALL' && typeFilter !== 'Task') return [];
    const matched = standaloneTasks.filter((t) => matchesWorkItemFilters(t, filterParams));
    return sortWorkItems(matched, sortBy);
  }, [standaloneTasks, filterParams, typeFilter, sortBy]);

  const boardCards = useMemo(() => {
    const storyCards = storiesInSprint.filter((s) =>
      (typeFilter === 'ALL' || typeFilter === 'UserStory') && matchesWorkItemFilters(s, filterParams)
    );
    const bugCards = bugsInSprint.filter((b) =>
      (typeFilter === 'ALL' || typeFilter === 'Bug') && matchesWorkItemFilters(b, filterParams)
    );
    return sortWorkItems([...storyCards, ...bugCards], sortBy);
  }, [storiesInSprint, bugsInSprint, filterParams, typeFilter, sortBy]);

  // Story Points & Kapasite Hesabı YALNIZCA User Story kayıtlarını baz alır
  const capacityStats = useMemo(() => {
    const totalPoints = storiesInSprint.reduce((sum, s) => sum + (Number(s.storyPoints) || 0), 0);
    const completedPoints = storiesInSprint
      .filter((s) => s.status === 'Closed')
      .reduce((sum, s) => sum + (Number(s.storyPoints) || 0), 0);
    const totalHours = storiesInSprint.reduce((sum, s) => sum + (Number(s.estimatedHours) || 0), 0);
    const totalStories = storiesInSprint.length;
    const closedStories = storiesInSprint.filter((s) => s.status === 'Closed').length;
    const progressPct = totalPoints > 0
      ? Math.round((completedPoints / totalPoints) * 100)
      : totalStories > 0
        ? Math.round((closedStories / totalStories) * 100)
        : 0;

    return {
      totalPoints,
      completedPoints,
      totalHours: Math.round(totalHours * 10) / 10,
      totalStories,
      closedStories,
      progressPct,
    };
  }, [storiesInSprint]);

  const incompleteItems = sprintItems.filter((w) => w.status !== 'Closed');

  const toggleStoryAccordion = (storyId) => {
    setExpandedStoryIds((prev) => {
      const next = new Set(prev);
      if (next.has(storyId)) next.delete(storyId);
      else next.add(storyId);
      return next;
    });
  };

  const handleStatusSelect = (e, itemId, newStatus) => {
    e.stopPropagation();
    if (isClosedSprint) return;
    onUpdateStatus(itemId, newStatus);
  };

  const handleToggleTaskCheckbox = (e, task) => {
    e.stopPropagation();
    if (isClosedSprint) return;
    const nextStatus = task.status === 'Closed' ? 'Undone' : 'Closed';
    onUpdateStatus(task.id, nextStatus);
  };

  const handleQuickAddTodo = async (story) => {
    const title = (todoDrafts[story.id] || '').trim();
    if (!title || !onQuickCreateTask || isClosedSprint) return;

    setAddingStoryId(story.id);
    try {
      await onQuickCreateTask({ parentStory: story, title });
      setTodoDrafts((prev) => ({ ...prev, [story.id]: '' }));
    } finally {
      setAddingStoryId(null);
    }
  };

  const handleBacklogJump = (e, itemId) => {
    e.stopPropagation();
    if (onGoToBacklogItem) {
      onGoToBacklogItem(itemId);
    }
  };

  const handleReopenClick = async () => {
    if (!currentSprint || !onReopenSprint) return;
    setIsReopening(true);
    try {
      await onReopenSprint(currentSprint.id);
    } finally {
      setIsReopening(false);
    }
  };

  // Kanban Drag & Drop (Sadece User Story Kartları)
  const handleCardDragStart = (e, story) => {
    if (isClosedSprint) {
      e.preventDefault();
      return;
    }
    setDraggedItemId(story.id);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(story.id));
  };

  const handleCardDragEnd = () => {
    setDraggedItemId(null);
    setDragOverColumn(null);
  };

  const handleColumnDragOver = (e, status) => {
    if (isClosedSprint) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragOverColumn !== status) {
      setDragOverColumn(status);
    }
  };

  const handleColumnDragLeave = (e) => {
    if (e.relatedTarget && e.currentTarget.contains(e.relatedTarget)) {
      return;
    }
    setDragOverColumn(null);
  };

  const handleColumnDrop = (e, targetStatus) => {
    e.preventDefault();
    setDragOverColumn(null);
    if (isClosedSprint) return;

    const rawId = e.dataTransfer.getData('text/plain');
    const itemId = draggedItemId ?? (rawId ? parseInt(rawId, 10) : null);
    setDraggedItemId(null);

    if (!itemId) return;
    const targetCard =
      storiesInSprint.find((s) => s.id === itemId) ||
      bugsInSprint.find((b) => b.id === itemId);
    if (!targetCard || targetCard.status === targetStatus) return;

    onUpdateStatus(itemId, targetStatus);
  };

  // Üst öğe yolu (tıklayınca WorkItemDrawer açılır)
  const renderBreadcrumb = (item) => {
    const ancestors = getAncestorChain(item, workItems);
    const itemSprint = item.sprintId ? sprints.find((s) => s.id === item.sprintId) : null;
    const itemPhase = getSprintPhase(itemSprint);

    return (
      <div className="context-breadcrumb-row" onClick={(e) => e.stopPropagation()}>
        <div className="story-breadcrumb">
          {ancestors.length > 0 ? (
            ancestors.map((anc, idx) => (
              <React.Fragment key={anc.id}>
                {idx > 0 && <span className="breadcrumb-sep">›</span>}
                <button
                  type="button"
                  className="breadcrumb-item"
                  onClick={() => (onPreviewItem ? onPreviewItem(anc) : onSelectItem(anc))}
                  title={`${getDisplayCode(anc)}: ${anc.title}`}
                >
                  {getDisplayCode(anc)}
                </button>
              </React.Fragment>
            ))
          ) : (
            <span className="breadcrumb-empty-label">Üst öğe bağlantısı yok</span>
          )}
        </div>
        <span className={`context-sprint-chip is-${itemPhase.key}`}>
          {itemSprint ? itemSprint.name : 'Backlog'}
        </span>
      </div>
    );
  };

  return (
    <div className="sprint-view">
      {/* Üst Sprint Araç Çubuğu */}
      <div className="sprint-toolbar">
        <div className="sprint-selector-group">
          <label htmlFor="sprint-select">Sprint:</label>
          <select
            id="sprint-select"
            value={currentSprint?.id || ''}
            onChange={(e) => setSelectedSprintId(parseInt(e.target.value, 10))}
            className="sprint-dropdown"
          >
            {sprints.map((s) => {
              const ph = getSprintPhase(s);
              return (
                <option key={s.id} value={s.id}>
                  {s.name} ({ph.label})
                </option>
              );
            })}
          </select>

          {currentSprint && (
            <div className="sprint-dates">
              <IconCalendar width={15} height={15} />
              <span>
                {new Date(currentSprint.startDate).toLocaleDateString('tr-TR')} —{' '}
                {new Date(currentSprint.endDate).toLocaleDateString('tr-TR')}
              </span>
              <span className={`sprint-phase-badge is-${currentPhase.key}`}>
                {currentPhase.key === 'closed' && <IconLock width={11} height={11} />}
                <span>{currentPhase.label}</span>
              </span>
            </div>
          )}
        </div>

        <div className="sprint-toolbar-actions">
          {currentSprint && (
            <div className="view-mode-switch" role="tablist" aria-label="Sprint görünüm seçimi">
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'list'}
                className={`view-mode-btn ${viewMode === 'list' ? 'is-active' : ''}`}
                onClick={() => setViewMode('list')}
              >
                <IconList width={14} height={14} />
                <span>Liste</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'board'}
                className={`view-mode-btn ${viewMode === 'board' ? 'is-active' : ''}`}
                onClick={() => setViewMode('board')}
              >
                <IconColumns width={14} height={14} />
                <span>Pano</span>
              </button>
            </div>
          )}

          {canManageSprints && currentSprint && !isClosedSprint && (
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setIsCloseModalOpen(true)}
            >
              <IconLock width={14} height={14} />
              <span>Sprinti Kapat</span>
            </button>
          )}

          {canManageSprints && currentSprint && isClosedSprint && (
            <button
              type="button"
              className="btn-secondary"
              onClick={handleReopenClick}
              disabled={isReopening}
            >
              <IconUnlock width={14} height={14} />
              <span>{isReopening ? 'Açılıyor...' : 'Yeniden Aç'}</span>
            </button>
          )}

          {canManageSprints && (
            <button
              type="button"
              className="btn-primary"
              onClick={onOpenCreateSprint}
            >
              <IconPlus width={15} height={15} />
              <span>Yeni Sprint</span>
            </button>
          )}
        </div>
      </div>

      {/* Kapalı Sprint Arşiv Bandı */}
      {currentSprint && isClosedSprint && (
        <div className="sprint-archive-banner">
          <IconLock width={16} height={16} />
          <span>
            Bu sprint kapatılmış ve salt-okunur arşiv moduna alınmıştır.
            {currentSprint.closedAt
              ? ` Kapanış: ${new Date(currentSprint.closedAt).toLocaleDateString('tr-TR')}.`
              : ''}{' '}
            Düzenleme yapmak için sağ üstteki <strong>Yeniden Aç</strong> butonunu kullanabilirsiniz.
          </span>
        </div>
      )}

      {/* User Story Merkezli Kapasite & Story Point Özet Barı */}
      {currentSprint && (
        <div className="sprint-capacity-bar">
          <div className="capacity-metrics">
            <div className="capacity-metric">
              <span className="capacity-label">Tamamlanan Story</span>
              <strong className="capacity-value">
                {capacityStats.closedStories} / {capacityStats.totalStories}
              </strong>
            </div>
            <div className="capacity-divider" />
            <div className="capacity-metric">
              <span className="capacity-label">Story Point (Yalnızca Story)</span>
              <strong className="capacity-value">
                {capacityStats.completedPoints} / {capacityStats.totalPoints} SP
              </strong>
            </div>
            <div className="capacity-divider" />
            <div className="capacity-metric">
              <span className="capacity-label">Tahmini Efor</span>
              <strong className="capacity-value capacity-value--icon">
                <IconClock width={14} height={14} />
                <span>{capacityStats.totalHours} saat</span>
              </strong>
            </div>
          </div>

          <div className="capacity-progress-wrap">
            <div className="capacity-progress-header">
              <span>Sprint İlerlemesi</span>
              <strong>%{capacityStats.progressPct}</strong>
            </div>
            <div className="capacity-progress-track">
              <div
                className="capacity-progress-fill"
                style={{ width: `${capacityStats.progressPct}%` }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Arama, Filtreleme ve Sıralama Çubuğu */}
      {currentSprint && sprintItems.length > 0 && (
        <div className="filter-bar">
          <div className="filter-search-wrap">
            <span className="filter-search-icon">
              <IconSearch width={15} height={15} />
            </span>
            <input
              type="text"
              className="filter-search-input"
              placeholder="#1, Story #1 veya başlık içinde ara..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>

          <select
            className="filter-select"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            aria-label="Tür filtresi"
          >
            <option value="ALL">Tür: Tümü</option>
            {SPRINT_TYPE_FILTERS.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>

          <select
            className="filter-select"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Durum filtresi"
          >
            <option value="ALL">Durum: Tümü</option>
            {STATUS_LIST.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>

          <select
            className="filter-select"
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value)}
            aria-label="Öncelik filtresi"
          >
            <option value="ALL">Öncelik: Tümü</option>
            {PRIORITY_OPTIONS.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>

          <select
            className="filter-select"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            aria-label="Sıralama"
          >
            <option value="default">Sıralama: Varsayılan</option>
            <option value="priority">Öncelik (Critical → Low)</option>
            <option value="storyPoints">Story Point</option>
            <option value="id">ID</option>
          </select>

          {hasActiveFilters && (
            <button
              type="button"
              className="btn-clear-filters"
              onClick={handleClearFilters}
            >
              <IconClose width={13} height={13} />
              <span>Filtreleri Temizle</span>
            </button>
          )}
        </div>
      )}

      {/* Boş Durumlar */}
      {!currentSprint ? (
        <div className="sprint-empty">
          <div className="empty-icon-wrap">
            <IconEmpty width={48} height={48} />
          </div>
          <h3>Henüz Sprint Bulunmuyor</h3>
          <p>
            {canManageSprints
              ? 'Çalışma periyodunu başlatmak için ilk sprintinizi oluşturun.'
              : 'Bu ekip için henüz bir sprint oluşturulmadı. Takım Liderinizle iletişime geçin.'}
          </p>
          {canManageSprints && (
            <button
              type="button"
              className="btn-primary"
              onClick={onOpenCreateSprint}
            >
              <IconPlus width={15} height={15} />
              <span>İlk Sprinti Oluştur</span>
            </button>
          )}
        </div>
      ) : storiesInSprint.length === 0 && bugsInSprint.length === 0 && standaloneTasks.length === 0 ? (
        <div className="sprint-empty">
          <div className="empty-icon-wrap">
            <IconEmpty width={48} height={48} />
          </div>
          <h3>Bu Sprint İçinde Henüz User Story Yok</h3>
          <p>
            Backlog sekmesinden User Story atayabilir veya doğrudan bu sprinte yeni bir Story / Bug ekleyebilirsiniz.
          </p>
          {!isClosedSprint && (
            <button
              type="button"
              className="btn-primary"
              onClick={() => onOpenCreateTask(currentSprint.id)}
            >
              <IconPlus width={15} height={15} />
              <span>Bu Sprint&apos;e Story Ekle</span>
            </button>
          )}
        </div>
      ) : viewMode === 'list' ? (
        /* =====================================================
           Akordiyon Liste Görünümü + Todo List Task Checklist
           ===================================================== */
        <div className="sprint-accordion-list">
          {visibleStories.length === 0 && visibleBugs.length === 0 && visibleStandaloneTasks.length === 0 && (
            <div className="sprint-empty">
              <div className="empty-icon-wrap">
                <IconSearch width={40} height={40} />
              </div>
              <h3>Filtrelere Uygun Kayıt Bulunamadı</h3>
              <p>Arama metnini veya seçili filtreleri değiştirerek tekrar deneyin.</p>
              <button
                type="button"
                className="btn-secondary"
                onClick={handleClearFilters}
              >
                Filtreleri Temizle
              </button>
            </div>
          )}

          {visibleStories.map((story) => {
            const storyTasks = getTasksForStory(story.id);
            const doneTasks = storyTasks.filter((t) => t.status === 'Closed').length;
            const allTasksDone = storyTasks.length > 0 && doneTasks === storyTasks.length;
            const isExpanded = expandedStoryIds.has(story.id);

            return (
              <div
                key={story.id}
                className={`story-accordion-card ${isExpanded ? 'is-expanded' : ''}`}
              >
                {/* Kapalı/Kompakt Story Satırı */}
                <div
                  className="story-accordion-row"
                  onClick={() => toggleStoryAccordion(story.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      toggleStoryAccordion(story.id);
                    }
                  }}
                >
                  <span className="accordion-chevron" aria-hidden="true">
                    {isExpanded ? (
                      <IconChevronDown width={16} height={16} />
                    ) : (
                      <IconChevronRight width={16} height={16} />
                    )}
                  </span>

                  <span className="type-badge type-badge--userstory">
                    <IconUserStory width={12} height={12} />
                    <span>Story</span>
                  </span>

                  <span className="story-row-id">#{getDisplayNumber(story)}</span>

                  <span className="story-row-title">{story.title}</span>

                  <div className="story-row-meta" onClick={(e) => e.stopPropagation()}>
                    <span className={`priority-pill priority-pill--${getPriorityLabel(story.priority).toLowerCase()}`}>
                      {getPriorityLabel(story.priority)}
                    </span>

                    {story.storyPoints !== null && story.storyPoints !== undefined && (
                      <span className="sp-pill">{story.storyPoints} SP</span>
                    )}

                    {Number(story?.unresolvedDependencyCount ?? 0) > 0 && (
                      <span
                        className="dep-lock-pill"
                        title={`Çözülmemiş ${story.unresolvedDependencyCount} dış bağımlılık bekleniyor`}
                      >
                        <IconLock width={11} height={11} />
                        <span>Dış Bağımlılık Bekleniyor ({story.unresolvedDependencyCount})</span>
                      </span>
                    )}

                    <span
                      className={`subtask-count-pill ${allTasksDone ? 'is-all-done' : ''}`}
                      title="Tamamlanan / Toplam Alt Görev"
                    >
                      {doneTasks} / {storyTasks.length} Task
                    </span>

                    <select
                      className={`compact-status-select status-select--${story.status.toLowerCase()}`}
                      value={story.status}
                      disabled={isClosedSprint}
                      onChange={(e) => handleStatusSelect(e, story.id, e.target.value)}
                      aria-label={`${getDisplayCode(story)} durum seçici`}
                    >
                      {STATUS_LIST.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      className="btn-inline-link"
                      onClick={(e) => handleBacklogJump(e, story.id)}
                      title="Backlog hiyerarşisinde göster"
                    >
                      <IconLayers width={13} height={13} />
                      <span>Backlog&apos;da Gör</span>
                    </button>

                    <button
                      type="button"
                      className="btn-inline-detail"
                      onClick={() => onSelectItem(story)}
                      title="İş öğesi detayını aç"
                    >
                      Detay
                    </button>
                  </div>
                </div>

                {/* Açık Akordiyon Gövdesi */}
                {isExpanded && (
                  <div className="story-accordion-body">
                    {/* Tam Bağlam Yolu: Epic #1 › Feature #2 + Sprint Rozeti */}
                    {renderBreadcrumb(story)}

                    {story.description && (
                      <p className="story-expanded-desc">{story.description}</p>
                    )}

                    {story.externalDependency && (
                      <div className="story-dependency-box">
                        <IconAlert width={14} height={14} />
                        <div>
                          <strong>Dışa Bağımlılık:</strong> {story.externalDependency}
                        </div>
                      </div>
                    )}

                    {/* Tüm Task'lar Tamamlandığında Hızlı Kapatma Aksiyonu */}
                    {allTasksDone && story.status !== 'Closed' && !isClosedSprint && (
                      <div className="all-tasks-done-banner">
                        <span>Tüm alt görevler bitti ({doneTasks}/{storyTasks.length}).</span>
                        <button
                          type="button"
                          className="btn-quick-close-story"
                          onClick={() => onUpdateStatus(story.id, 'Closed')}
                        >
                          <IconCheck width={13} height={13} />
                          <span>Story&apos;yi Closed yap</span>
                        </button>
                      </div>
                    )}

                    {/* Sade Todo List / Checklist Task Yapısı */}
                    <div className="story-subtasks-section">
                      <div className="subtasks-header">
                        <span>
                          Yapılacaklar Listesi ({doneTasks} / {storyTasks.length} Tamamlandı)
                        </span>
                      </div>

                      {storyTasks.length === 0 ? (
                        <p className="subtasks-empty">Bu hikaye altında henüz alt görev yok.</p>
                      ) : (
                        <div className="subtask-rows">
                          {storyTasks.map((task) => {
                            const isDone = task.status === 'Closed';
                            return (
                              <div
                                key={task.id}
                                className={`subtask-line-row todo-line-row ${isDone ? 'is-done' : ''}`}
                                onClick={() => onSelectItem(task)}
                              >
                                <input
                                  type="checkbox"
                                  className="todo-checkbox"
                                  checked={isDone}
                                  disabled={isClosedSprint}
                                  onClick={(e) => e.stopPropagation()}
                                  onChange={(e) => handleToggleTaskCheckbox(e, task)}
                                  aria-label={`${getDisplayCode(task)} tamamlandı olarak işaretle`}
                                />
                                <span className="subtask-id">#{getDisplayNumber(task)}</span>
                                <span className="subtask-title">{task.title}</span>

                                <div
                                  className="subtask-line-meta"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  {task.acceptanceCriteria && (
                                    <span
                                      className="criteria-mini-icon"
                                      title={`Kabul Kriteri: ${task.acceptanceCriteria}`}
                                    >
                                      <IconCheck width={12} height={12} />
                                    </span>
                                  )}
                                  <span className={`priority-pill priority-pill--${getPriorityLabel(task.priority).toLowerCase()}`}>
                                    {getPriorityLabel(task.priority)}
                                  </span>
                                  <span className={`status-badge status-badge--${task.status.toLowerCase()} todo-mini-badge`}>
                                    {task.status}
                                  </span>
                                  <button
                                    type="button"
                                    className="btn-inline-icon"
                                    onClick={(e) => handleBacklogJump(e, task.id)}
                                    title="Backlog'da Gör"
                                  >
                                    <IconLayers width={13} height={13} />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {/* Hızlı Todo Satırı Ekleme */}
                      {!isClosedSprint && onQuickCreateTask && (
                        <div className="quick-todo-add-bar">
                          <input
                            type="text"
                            className="quick-todo-input"
                            placeholder="Görev ekle, Enter'a bas"
                            value={todoDrafts[story.id] || ''}
                            disabled={addingStoryId === story.id}
                            onChange={(e) =>
                              setTodoDrafts((prev) => ({ ...prev, [story.id]: e.target.value }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleQuickAddTodo(story);
                              }
                            }}
                          />
                          <button
                            type="button"
                            className="btn-quick-todo-add"
                            disabled={addingStoryId === story.id || !(todoDrafts[story.id] || '').trim()}
                            onClick={() => handleQuickAddTodo(story)}
                          >
                            <IconPlus width={13} height={13} />
                            <span>{addingStoryId === story.id ? 'Ekleniyor...' : 'Ekle'}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}

          {/* Bug Kayıtları */}
          {visibleBugs.length > 0 && (
            <div className="story-accordion-card standalone-card">
              <div className="standalone-card-header">
                <span className="type-badge type-badge--bug">
                  <IconBug width={12} height={12} />
                  <span>Bug Kayıtları</span>
                </span>
                <span className="subtask-count-pill">{visibleBugs.length} Bug</span>
              </div>
              <div className="subtask-rows standalone-rows">
                {visibleBugs.map((bug) => {
                  const bugPriority = getPriorityLabel(bug.priority);
                  return (
                    <div
                      key={bug.id}
                      className="subtask-line-row standalone-task-row"
                      onClick={() => onSelectItem(bug)}
                    >
                      <div className="standalone-task-main">
                        <div className="standalone-task-title-line">
                          <span className="subtask-id">#{getDisplayNumber(bug)}</span>
                          <span className="subtask-title">{bug.title}</span>
                        </div>
                        {renderBreadcrumb(bug)}
                      </div>
                      <div className="subtask-line-meta" onClick={(e) => e.stopPropagation()}>
                        <span className={`priority-pill priority-pill--${bugPriority.toLowerCase()}`}>
                          {bugPriority}
                        </span>
                        <select
                          className={`compact-status-select status-select--${bug.status.toLowerCase()}`}
                          value={bug.status}
                          disabled={isClosedSprint}
                          onChange={(e) => handleStatusSelect(e, bug.id, e.target.value)}
                          aria-label={`${getDisplayCode(bug)} durum seçici`}
                        >
                          {STATUS_LIST.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="btn-inline-icon"
                          onClick={(e) => handleBacklogJump(e, bug.id)}
                          title="Backlog'da Gör"
                        >
                          <IconLayers width={13} height={13} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Bağımsız Görevler (Varsa tam hiyerarşi yolu ile) */}
          {visibleStandaloneTasks.length > 0 && (
            <div className="story-accordion-card standalone-card">
              <div className="standalone-card-header">
                <span className="type-badge type-badge--feature">
                  <IconTask width={12} height={12} />
                  <span>Bağımsız Görevler</span>
                </span>
                <span className="subtask-count-pill">{visibleStandaloneTasks.length} Task</span>
              </div>
              <div className="subtask-rows standalone-rows">
                {visibleStandaloneTasks.map((task) => {
                  const isDone = task.status === 'Closed';
                  const taskPriority = getPriorityLabel(task.priority);
                  return (
                    <div
                      key={task.id}
                      className={`subtask-line-row todo-line-row standalone-task-row ${isDone ? 'is-done' : ''}`}
                      onClick={() => onSelectItem(task)}
                    >
                      <input
                        type="checkbox"
                        className="todo-checkbox"
                        checked={isDone}
                        disabled={isClosedSprint}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => handleToggleTaskCheckbox(e, task)}
                        aria-label={`${getDisplayCode(task)} tamamlandı olarak işaretle`}
                      />
                      <div className="standalone-task-main">
                        <div className="standalone-task-title-line">
                          <span className="subtask-id">#{getDisplayNumber(task)}</span>
                          <span className="subtask-title">{task.title}</span>
                        </div>
                        {renderBreadcrumb(task)}
                      </div>
                      <div className="subtask-line-meta" onClick={(e) => e.stopPropagation()}>
                        <span className={`priority-pill priority-pill--${taskPriority.toLowerCase()}`}>
                          {taskPriority}
                        </span>
                        <span className={`status-badge status-badge--${task.status.toLowerCase()} todo-mini-badge`}>
                          {task.status}
                        </span>
                        <button
                          type="button"
                          className="btn-inline-icon"
                          onClick={(e) => handleBacklogJump(e, task.id)}
                          title="Backlog'da Gör"
                        >
                          <IconLayers width={13} height={13} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      ) : (
        /* =====================================================
           5'li Kanban Pano (User Story ve Bug Kartları)
           ===================================================== */
        <div className="kanban-board">
          {STATUS_LIST.map((status) => {
            const columnCards = boardCards.filter((card) => card.status === status);
            const isOver = dragOverColumn === status && !isClosedSprint;

            return (
              <div
                key={status}
                className={`kanban-column kanban-column--${status.toLowerCase()} ${
                  isOver ? 'is-drag-over' : ''
                }`}
                onDragOver={(e) => handleColumnDragOver(e, status)}
                onDragLeave={handleColumnDragLeave}
                onDrop={(e) => handleColumnDrop(e, status)}
              >
                <div className="kanban-column-header">
                  <span className={`status-badge status-badge--${status.toLowerCase()}`}>
                    {status}
                  </span>
                  <span className="kanban-column-count">{columnCards.length}</span>
                </div>

                <div className="kanban-column-body">
                  {columnCards.length === 0 ? (
                    <div className="kanban-empty-col">
                      {isClosedSprint ? 'Kayıt yok' : 'Kartı buraya bırakın'}
                    </div>
                  ) : (
                    columnCards.map((card) => {
                      const isBug = card.type === 'Bug';
                      const cardPriority = getPriorityLabel(card.priority);
                      const storyTasks = isBug ? [] : getTasksForStory(card.id);
                      const doneTasks = storyTasks.filter((t) => t.status === 'Closed').length;
                      const taskPct = storyTasks.length > 0
                        ? Math.round((doneTasks / storyTasks.length) * 100)
                        : 0;
                      const allDone = !isBug && storyTasks.length > 0 && doneTasks === storyTasks.length;

                      return (
                        <div
                          key={card.id}
                          className={`kanban-card ${draggedItemId === card.id ? 'is-dragging' : ''} ${
                            isClosedSprint ? 'is-readonly' : ''
                          }`}
                          draggable={!isClosedSprint}
                          onDragStart={(e) => handleCardDragStart(e, card)}
                          onDragEnd={handleCardDragEnd}
                          onClick={() => onSelectItem(card)}
                        >
                          <div className="kanban-card-top">
                            <span className={`type-badge type-badge--${isBug ? 'bug' : 'userstory'}`}>
                              {isBug ? <IconBug width={11} height={11} /> : <IconUserStory width={11} height={11} />}
                              <span>{isBug ? 'Bug' : 'Story'}</span>
                            </span>
                            <span className="kanban-card-id">#{getDisplayNumber(card)}</span>
                          </div>

                          {/* Tam Bağlam Yolu */}
                          {renderBreadcrumb(card)}

                          <h4 className="kanban-card-title">{card.title}</h4>

                          <div className="kanban-card-meta-badges">
                            <span className={`priority-pill priority-pill--${cardPriority.toLowerCase()}`}>
                              {cardPriority}
                            </span>
                            {!isBug && card.storyPoints !== null && card.storyPoints !== undefined && (
                              <span className="sp-pill sp-pill--sm">{card.storyPoints} SP</span>
                            )}
                            {!isBug && card.estimatedHours !== null && card.estimatedHours !== undefined && (
                              <span className="hours-pill">{card.estimatedHours}s</span>
                            )}
                            {!isBug && Number(card?.unresolvedDependencyCount ?? 0) > 0 && (
                              <span
                                className="dep-lock-pill dep-lock-pill--sm"
                                title={`Çözülmemiş ${card.unresolvedDependencyCount} dış bağımlılık bekleniyor`}
                              >
                                <IconLock width={10} height={10} />
                                <span>Dış Bağımlılık Bekleniyor</span>
                              </span>
                            )}
                          </div>

                          {/* Task İlerleme Göstergesi (Sadece User Story için) */}
                          {!isBug && (
                            <div className="kanban-task-progress">
                              <div className="kanban-task-progress-label">
                                <span>
                                  {doneTasks} / {storyTasks.length} Task Tamamlandı
                                </span>
                              </div>
                              <div className="kanban-task-progress-track">
                                <div
                                  className={`kanban-task-progress-fill ${allDone ? 'is-complete' : ''}`}
                                  style={{ width: `${taskPct}%` }}
                                />
                              </div>
                            </div>
                          )}

                          {/* Tüm alt görevler bittiyse hızlı Story kapatma */}
                          {allDone && card.status !== 'Closed' && !isClosedSprint && (
                            <button
                              type="button"
                              className="btn-card-close-story"
                              onClick={(e) => {
                                e.stopPropagation();
                                onUpdateStatus(card.id, 'Closed');
                              }}
                            >
                              <IconCheck width={12} height={12} />
                              <span>Story&apos;yi Closed yap</span>
                            </button>
                          )}

                          {/* Sürüklemeye Alternatif Hızlı Durum Seçici */}
                          <div
                            className="kanban-card-footer"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <select
                              className={`compact-status-select compact-status-select--card status-select--${card.status.toLowerCase()}`}
                              value={card.status}
                              disabled={isClosedSprint}
                              onChange={(e) => handleStatusSelect(e, card.id, e.target.value)}
                              aria-label={`${getDisplayCode(card)} hızlı durum değiştir`}
                            >
                              {STATUS_LIST.map((st) => (
                                <option key={st} value={st}>
                                  {st}
                                </option>
                              ))}
                            </select>

                            <button
                              type="button"
                              className="btn-inline-icon"
                              onClick={(e) => handleBacklogJump(e, card.id)}
                              title="Backlog'da Gör"
                            >
                              <IconLayers width={13} height={13} />
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Sprint Kapatma Modalı */}
      <CloseSprintModal
        isOpen={isCloseModalOpen}
        sprint={currentSprint}
        openSprints={sprints}
        incompleteItems={incompleteItems}
        onClose={() => setIsCloseModalOpen(false)}
        onConfirmClose={onCloseSprint}
      />
    </div>
  );
}
