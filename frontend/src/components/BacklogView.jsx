import React, { useState, useEffect, useRef } from 'react';
import {
  IconPlus,
  IconChevronRight,
  IconChevronDown,
  IconAlert,
  IconCheck,
  IconEmpty,
  IconExpandAll,
  IconCollapseAll,
  IconEpic,
  IconFeature,
  IconUserStory,
  IconTask,
  IconBug,
  IconSearch,
  IconClose,
  IconArrowUpRight,
  IconLock,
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
import { useAuth } from '../context/AuthContext';
import './BacklogView.css';

const STATUS_OPTIONS = ['New', 'Undone', 'Testing', 'Blocked', 'Closed'];
const TYPE_OPTIONS = ['Epic', 'Feature', 'UserStory', 'Task', 'Bug'];

function getTypeIcon(type) {
  switch (type) {
    case 'Epic':
      return <IconEpic width={13} height={13} />;
    case 'Feature':
      return <IconFeature width={13} height={13} />;
    case 'UserStory':
      return <IconUserStory width={13} height={13} />;
    case 'Task':
      return <IconTask width={13} height={13} />;
    case 'Bug':
      return <IconBug width={13} height={13} />;
    default:
      return null;
  }
}

export default function BacklogView({
  workItems,
  sprints,
  onSelectItem,
  onPreviewItem,
  onUpdateStatus,
  onAddSubItem,
  onOpenCreateModal,
  onOpenSprint,
  focusItemId,
  onFocusConsumed,
}) {
  const { canCreateWorkItemType } = useAuth();
  // Varsayılan olarak tüm dallar KAPALI (yalnızca üst Epic'ler görünür)
  const [expandedIds, setExpandedIds] = useState(new Set());
  const [highlightedId, setHighlightedId] = useState(null);
  const rowRefs = useRef(new Map());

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

  const isFiltering =
    Boolean(searchQuery.trim()) ||
    typeFilter !== 'ALL' ||
    statusFilter !== 'ALL' ||
    priorityFilter !== 'ALL';

  const handleClearFilters = () => {
    setSearchQuery('');
    setTypeFilter('ALL');
    setStatusFilter('ALL');
    setPriorityFilter('ALL');
    setSortBy('default');
  };

  // Sprint'ten "Backlog'da Gör" ile gelindiğinde üst dalları aç, kaydır ve vurgula
  useEffect(() => {
    if (!focusItemId) return;

    const itemMap = new Map();
    workItems.forEach((item) => itemMap.set(item.id, item));

    const targetItem = itemMap.get(focusItemId);
    if (!targetItem) {
      if (onFocusConsumed) onFocusConsumed();
      return;
    }

    // Üst parentId zincirini toplayıp tüm ataları genişlet
    const ancestorIds = [];
    const visited = new Set([targetItem.id]);
    let currentParentId = targetItem.parentId;
    while (currentParentId && itemMap.has(currentParentId) && !visited.has(currentParentId)) {
      visited.add(currentParentId);
      ancestorIds.push(currentParentId);
      currentParentId = itemMap.get(currentParentId).parentId;
    }

    if (ancestorIds.length > 0) {
      setExpandedIds((prev) => {
        const next = new Set(prev);
        ancestorIds.forEach((aid) => next.add(aid));
        return next;
      });
    }

    setHighlightedId(targetItem.id);

    const scrollTimer = setTimeout(() => {
      const rowEl = rowRefs.current.get(targetItem.id);
      if (rowEl && typeof rowEl.scrollIntoView === 'function') {
        rowEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 80);

    const clearHighlightTimer = setTimeout(() => {
      setHighlightedId((prev) => (prev === targetItem.id ? null : prev));
    }, 2600);

    if (onFocusConsumed) {
      onFocusConsumed();
    }

    return () => {
      clearTimeout(scrollTimer);
      clearTimeout(clearHighlightTimer);
    };
  }, [focusItemId, workItems, onFocusConsumed]);

  const toggleExpand = (id, e) => {
    e.stopPropagation();
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleExpandAll = () => {
    const allIds = new Set(workItems.map((w) => w.id));
    setExpandedIds(allIds);
  };

  const handleCollapseAll = () => {
    setExpandedIds(new Set());
  };

  const isAllExpanded = expandedIds.size >= workItems.length && workItems.length > 0;

  const getSprintInfo = (sprintId) => {
    if (!sprintId) return null;
    return sprints.find((sp) => sp.id === sprintId) || { id: sprintId, name: `Sprint #${sprintId}`, isClosed: false };
  };

  const buildTree = () => {
    const itemMap = new Map();
    workItems.forEach((item) => {
      itemMap.set(item.id, { ...item, children: [] });
    });

    const filterParams = {
      query: searchQuery,
      type: typeFilter,
      status: statusFilter,
      priority: priorityFilter,
    };

    const visibleIds = new Set();
    if (isFiltering) {
      workItems.forEach((item) => {
        if (matchesWorkItemFilters(item, filterParams)) {
          visibleIds.add(item.id);
          // Üst dalları da ağaç bağlamı bozulmadan dahil et
          const visited = new Set([item.id]);
          let pid = item.parentId;
          while (pid && itemMap.has(pid) && !visited.has(pid)) {
            visited.add(pid);
            visibleIds.add(pid);
            pid = itemMap.get(pid).parentId;
          }
        }
      });
    }

    const roots = [];
    workItems.forEach((item) => {
      if (isFiltering && !visibleIds.has(item.id)) return;
      const node = itemMap.get(item.id);
      if (item.parentId && itemMap.has(item.parentId) && (!isFiltering || visibleIds.has(item.parentId))) {
        itemMap.get(item.parentId).children.push(node);
      } else {
        roots.push(node);
      }
    });

    const sortRecursive = (nodes) => {
      const sorted = sortWorkItems(nodes, sortBy);
      sorted.forEach((n) => {
        if (n.children && n.children.length > 0) {
          n.children = sortRecursive(n.children);
        }
      });
      return sorted;
    };

    return sortRecursive(roots);
  };

  const treeData = buildTree();

  const renderItemNode = (node, depth = 0) => {
    const hasChildren = node.children && node.children.length > 0;
    const isExpanded = isFiltering ? true : expandedIds.has(node.id);
    const isHighlighted = highlightedId === node.id;
    const sprintInfo = getSprintInfo(node.sprintId);
    const sprintPhase = getSprintPhase(sprintInfo);
    const ancestors = getAncestorChain(node, workItems);
    const priorityLabel = getPriorityLabel(node.priority);

    let canAddChild = false;
    let addChildLabel = '';
    if (node.type === 'Epic' && canCreateWorkItemType('Feature')) {
      canAddChild = true;
      addChildLabel = 'Feature Ekle';
    } else if (node.type === 'Feature' && canCreateWorkItemType('UserStory')) {
      canAddChild = true;
      addChildLabel = 'Story Ekle';
    } else if (node.type === 'UserStory') {
      canAddChild = true;
      addChildLabel = 'Task Ekle';
    }
    const canEditNodeStatus = !sprintInfo?.isClosed && canCreateWorkItemType(node.type);

    return (
      <div key={node.id} className="tree-node-wrapper">
        <div
          ref={(el) => {
            if (el) rowRefs.current.set(node.id, el);
            else rowRefs.current.delete(node.id);
          }}
          data-workitem-id={node.id}
          className={`tree-row tree-row--${node.type.toLowerCase()} ${
            isHighlighted ? 'tree-row--highlighted' : ''
          }`}
          style={{ paddingLeft: `${depth * 28 + 18}px` }}
          onClick={() => onSelectItem(node)}
        >
          {/* Kademeli Genişletme Oku */}
          <div className="tree-indent-controls">
            {hasChildren ? (
              <button
                type="button"
                className={`expand-toggle-btn ${isExpanded ? 'is-expanded' : ''}`}
                onClick={(e) => toggleExpand(node.id, e)}
                title={isExpanded ? 'Daralt' : 'Genişlet'}
              >
                {isExpanded ? (
                  <IconChevronDown width={14} height={14} />
                ) : (
                  <IconChevronRight width={14} height={14} />
                )}
              </button>
            ) : (
              <span className="tree-leaf-bullet" />
            )}
          </div>

          {/* Tür Rozeti */}
          <span className={`type-badge type-badge--${node.type.toLowerCase()}`}>
            {getTypeIcon(node.type)}
            <span>{node.type}</span>
          </span>

          {/* Başlık, Bağlam Yolu ve Vurgu Rozetleri */}
          <div className="tree-title-stack">
            <div className="tree-title-group">
              <span className="item-id">#{getDisplayNumber(node)}</span>
              <span className="item-title">{node.title}</span>

              {node.type === 'UserStory' && node.storyPoints !== null && node.storyPoints !== undefined && (
                <span className="sp-badge" title={`Story Points: ${node.storyPoints}`}>
                  {node.storyPoints} SP
                </span>
              )}

              {node.type === 'UserStory' && Number(node?.unresolvedDependencyCount ?? 0) > 0 && (
                <span
                  className="dep-lock-pill"
                  title={`Çözülmemiş ${node.unresolvedDependencyCount} dış bağımlılık bekleniyor`}
                >
                  <IconLock width={11} height={11} />
                  <span>Dış Bağımlılık Bekleniyor ({node.unresolvedDependencyCount})</span>
                </span>
              )}

              {node.type === 'UserStory' && node.externalDependency && (
                <span className="dependency-pill" title={`Dışa Bağımlılık: ${node.externalDependency}`}>
                  <IconAlert width={12} height={12} />
                  <span>Bağımlılık Mevcut</span>
                </span>
              )}

              {node.type === 'Task' && node.acceptanceCriteria && (
                <span className="criteria-pill" title={`Kabul Kriteri: ${node.acceptanceCriteria}`}>
                  <IconCheck width={12} height={12} />
                  <span>Kriter Tanımlı</span>
                </span>
              )}
            </div>

            {ancestors.length > 0 && (
              <div className="tree-breadcrumb-line" onClick={(e) => e.stopPropagation()}>
                {ancestors.map((anc, idx) => (
                  <React.Fragment key={anc.id}>
                    {idx > 0 && <span className="tree-bc-sep">›</span>}
                    <button
                      type="button"
                      className="tree-bc-btn"
                      onClick={() => (onPreviewItem ? onPreviewItem(anc) : onSelectItem(anc))}
                      title={`${getDisplayCode(anc)}: ${anc.title}`}
                    >
                      {getDisplayCode(anc)}
                    </button>
                  </React.Fragment>
                ))}
              </div>
            )}
          </div>

          {/* Sağ Alan: Tıklanabilir Sprint Rozeti, Durum Rozeti, Alt Öğe Ekle */}
          <div className="tree-row-meta">
            {sprintInfo ? (
              <button
                type="button"
                className={`sprint-pill is-sprint is-clickable ${sprintInfo.isClosed ? 'is-closed' : ''}`}
                onClick={(e) => {
                  e.stopPropagation();
                  if (onOpenSprint) onOpenSprint(sprintInfo.id);
                }}
                title={`${sprintInfo.name} (${sprintPhase.label}) görünümüne git`}
              >
                <span>{sprintInfo.name}</span>
                <IconArrowUpRight width={11} height={11} />
              </button>
            ) : (
              <span className="sprint-pill is-backlog">Backlog</span>
            )}

            <span className={`priority-pill priority-pill--${priorityLabel.toLowerCase()}`}>
              {priorityLabel}
            </span>

            {onUpdateStatus ? (
              <select
                className={`backlog-status-select backlog-status-select--${node.status.toLowerCase()}`}
                value={node.status}
                disabled={!canEditNodeStatus}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => {
                  e.stopPropagation();
                  if (!canEditNodeStatus) return;
                  onUpdateStatus(node.id, e.target.value);
                }}
                aria-label={`${getDisplayCode(node)} durum seçici`}
                title={
                  sprintInfo?.isClosed
                    ? 'Kapalı sprintteki öğe değiştirilemez'
                    : !canCreateWorkItemType(node.type)
                      ? `${node.type} düzenleme yetkiniz yok (salt-okunur)`
                      : 'Durumu değiştir'
                }
              >
                {STATUS_OPTIONS.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            ) : (
              <span className={`status-badge status-badge--${node.status.toLowerCase()}`}>
                {node.status}
              </span>
            )}

            {canAddChild && (
              <button
                type="button"
                className="btn-add-child"
                onClick={(e) => {
                  e.stopPropagation();
                  onAddSubItem(node);
                }}
                title={`Yeni ${addChildLabel}`}
              >
                <IconPlus width={12} height={12} />
                <span>{addChildLabel}</span>
              </button>
            )}
          </div>
        </div>

        {hasChildren && isExpanded && (
          <div className="tree-children-container">
            {node.children.map((child) => renderItemNode(child, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="backlog-view">
      {/* Backlog Üst Çubuğu */}
      <div className="backlog-toolbar">
        <div className="backlog-summary">
          <h2>Hiyerarşik İş Listesi (Backlog)</h2>
          <p>
            Stratejik Epic hedeflerinden teknik görevlere kademeli açılan iş kırılım yapısı
          </p>
        </div>

        <div className="backlog-toolbar-actions">
          {workItems.length > 0 && (
            <button
              type="button"
              className="btn-toggle-all"
              onClick={isAllExpanded ? handleCollapseAll : handleExpandAll}
              title={isAllExpanded ? 'Tüm dalları kapat' : 'Tüm dalları aç'}
            >
              {isAllExpanded ? (
                <>
                  <IconCollapseAll width={15} height={15} />
                  <span>Tümünü Daralt</span>
                </>
              ) : (
                <>
                  <IconExpandAll width={15} height={15} />
                  <span>Tümünü Genişlet</span>
                </>
              )}
            </button>
          )}

          <button
            type="button"
            className="btn-primary"
            onClick={() => onOpenCreateModal()}
          >
            <IconPlus width={15} height={15} />
            <span>Yeni İş Öğesi Ekle</span>
          </button>
        </div>
      </div>

      {/* Arama, Filtreleme ve Sıralama Çubuğu */}
      {workItems.length > 0 && (
        <div className="filter-bar">
          <div className="filter-search-wrap">
            <span className="filter-search-icon">
              <IconSearch width={15} height={15} />
            </span>
            <input
              type="text"
              className="filter-search-input"
              placeholder="#1, Epic #1 veya başlık içinde ara..."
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
            {TYPE_OPTIONS.map((t) => (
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
            {STATUS_OPTIONS.map((st) => (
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

      {/* Ağaç Görünümü */}
      {workItems.length === 0 ? (
        <div className="backlog-empty">
          <div className="empty-icon-wrap">
            <IconEmpty width={48} height={48} />
          </div>
          <h3>Bu Ekip İçin Henüz İş Öğesi Yok</h3>
          <p>İlk Epic veya görevinizi ekleyerek backlog oluşturmaya başlayın.</p>
          <button
            type="button"
            className="btn-primary"
            onClick={() => onOpenCreateModal()}
          >
            <IconPlus width={15} height={15} />
            <span>İlk İşi Ekle</span>
          </button>
        </div>
      ) : treeData.length === 0 ? (
        <div className="backlog-empty">
          <div className="empty-icon-wrap">
            <IconSearch width={40} height={40} />
          </div>
          <h3>Filtrelere Uygun İş Öğesi Bulunamadı</h3>
          <p>Arama metnini veya seçili filtreleri değiştirerek tekrar deneyin.</p>
          <button
            type="button"
            className="btn-secondary"
            onClick={handleClearFilters}
          >
            Filtreleri Temizle
          </button>
        </div>
      ) : (
        <div className="backlog-tree-container">
          {treeData.map((rootNode) => renderItemNode(rootNode, 0))}
        </div>
      )}
    </div>
  );
}
