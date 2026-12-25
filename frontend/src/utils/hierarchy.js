// Ortak hiyerarşi (parentId zinciri) ve sprint faz çözümleme yardımcıları

export function formatTypeShort(type) {
  if (type === 'UserStory') return 'Story';
  return type || '';
}

export function getDisplayNumber(item) {
  if (!item) return '';
  if (item.sequenceNumber !== null && item.sequenceNumber !== undefined && item.sequenceNumber !== '') {
    return item.sequenceNumber;
  }
  return item.id ?? '';
}

export function getDisplayCode(item) {
  if (!item) return '';
  if (typeof item.displayCode === 'string' && item.displayCode.trim()) {
    return item.displayCode.trim();
  }
  const shortType = formatTypeShort(item.type);
  const num = getDisplayNumber(item);
  return shortType ? `${shortType} #${num}` : `#${num}`;
}

/**
 * Bir iş öğesinin parentId zincirini kök öğeden başlayarak çözer.
 * Örn: UserStory için [Epic, Feature]; Task için [Epic, Feature, UserStory]
 */
export function getAncestorChain(item, allWorkItems = []) {
  if (!item || !item.parentId) return [];

  const itemMap = new Map();
  allWorkItems.forEach((w) => {
    itemMap.set(w.id, w);
  });

  const chain = [];
  const visited = new Set([item.id]);
  let currentParentId = item.parentId;

  while (currentParentId && itemMap.has(currentParentId) && !visited.has(currentParentId)) {
    visited.add(currentParentId);
    const parent = itemMap.get(currentParentId);
    chain.unshift(parent);
    currentParentId = parent.parentId;
  }

  return chain;
}

/**
 * Sprint faz bilgisini standartlaştırır: Aktif Sprint | Planlanan | Kapalı / Arşiv
 */
export function getSprintPhase(sprint) {
  if (!sprint) {
    return { key: 'backlog', label: 'Backlog' };
  }
  if (sprint.isClosed) {
    return { key: 'closed', label: 'Kapalı / Arşiv' };
  }
  if (sprint.isActive) {
    return { key: 'active', label: 'Aktif Sprint' };
  }
  return { key: 'planned', label: 'Planlanan' };
}

export const PRIORITY_OPTIONS = ['Critical', 'High', 'Medium', 'Low'];

export const PRIORITY_RANK = {
  Critical: 0,
  High: 1,
  Medium: 2,
  Low: 3,
};

export function getPriorityLabel(priority) {
  return PRIORITY_RANK[priority] !== undefined ? priority : 'Medium';
}

export function getActivityFieldLabel(fieldName) {
  switch (fieldName) {
    case 'Status':
      return 'Durum';
    case 'Priority':
      return 'Öncelik';
    case 'SprintId':
      return 'Sprint';
    case 'StoryPoints':
      return 'Story Points';
    case 'WorkItem':
      return 'Kayıt';
    default:
      return fieldName || 'Alan';
  }
}

export function matchesWorkItemFilters(item, { query, type, status, priority }) {
  if (type && type !== 'ALL' && item.type !== type) return false;
  if (status && status !== 'ALL' && item.status !== status) return false;
  const itemPriority = getPriorityLabel(item.priority);
  if (priority && priority !== 'ALL' && itemPriority !== priority) return false;

  const trimmed = (query || '').trim().toLowerCase();
  if (trimmed) {
    const cleanQuery = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed;
    const displayNum = String(getDisplayNumber(item));
    const displayCode = getDisplayCode(item).toLowerCase();
    const matchesDisplayCode = displayCode.includes(trimmed);
    const matchesDisplayNum = cleanQuery && (displayNum === cleanQuery || displayNum.includes(cleanQuery));
    const matchesId = cleanQuery && String(item.id).includes(cleanQuery);
    const matchesTitle = (item.title || '').toLowerCase().includes(trimmed);
    if (!matchesDisplayCode && !matchesDisplayNum && !matchesId && !matchesTitle) return false;
  }

  return true;
}

export function sortWorkItems(items, sortBy) {
  const list = [...items];
  if (sortBy === 'priority') {
    list.sort((a, b) => {
      const pa = PRIORITY_RANK[getPriorityLabel(a.priority)] ?? 2;
      const pb = PRIORITY_RANK[getPriorityLabel(b.priority)] ?? 2;
      if (pa !== pb) return pa - pb;
      return Number(getDisplayNumber(a)) - Number(getDisplayNumber(b)) || a.id - b.id;
    });
  } else if (sortBy === 'storyPoints') {
    list.sort((a, b) => {
      const sa = a.type === 'UserStory' && a.storyPoints !== null && a.storyPoints !== undefined ? Number(a.storyPoints) : -1;
      const sb = b.type === 'UserStory' && b.storyPoints !== null && b.storyPoints !== undefined ? Number(b.storyPoints) : -1;
      if (sa !== sb) return sb - sa;
      return Number(getDisplayNumber(a)) - Number(getDisplayNumber(b)) || a.id - b.id;
    });
  } else if (sortBy === 'id') {
    list.sort((a, b) => {
      const diff = Number(getDisplayNumber(a)) - Number(getDisplayNumber(b));
      return diff !== 0 ? diff : a.id - b.id;
    });
  }
  return list;
}
