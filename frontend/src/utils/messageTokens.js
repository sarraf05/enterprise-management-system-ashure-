// Pure messaging helpers: safe JSX tokenization (no HTML strings), autocomplete triggers, and validation.

const TOKEN_PATTERN = /(@[a-zA-Z0-9._-]{2,64}|#(?:Epic|Feature|UserStory|Story|Task|Bug)[-\s#]\d+)/gi;
const WORK_ITEM_TOKEN_RE = /^#(Epic|Feature|UserStory|Story|Task|Bug)[-\s#](\d+)$/i;

export const MESSAGE_SUBJECT_MAX = 200;
export const MESSAGE_BODY_MAX = 5000;

function normalizePrefixToType(prefix) {
  const lower = String(prefix || '').toLowerCase();
  if (lower === 'story' || lower === 'userstory') return 'UserStory';
  if (lower === 'epic') return 'Epic';
  if (lower === 'feature') return 'Feature';
  if (lower === 'task') return 'Task';
  return 'Bug';
}

export function normalizeWorkItemTypePrefix(type) {
  if (type === 'UserStory') return 'Story';
  return type || 'Item';
}

/**
 * Splits plain text into safe renderable JSX tokens.
 * Untrusted HTML tags (<script>, <img onerror=...>) remain literal 'text' tokens.
 */
export function parseMessageBodyTokens(body, linkedWorkItems = [], mentionedUsers = [], mentionedTags = []) {
  const text = typeof body === 'string' ? body : '';
  if (!text) return [];

  const wiList = Array.isArray(linkedWorkItems) ? linkedWorkItems : [];
  const userList = Array.isArray(mentionedUsers) ? mentionedUsers : [];
  const tagList = Array.isArray(mentionedTags) ? mentionedTags : [];

  const wiByKey = new Map();
  for (const wi of wiList) {
    if (!wi || wi.isDeleted) continue;
    const prefix = normalizeWorkItemTypePrefix(wi.type).toLowerCase();
    const seq = wi.sequenceNumber ?? wi.id;
    wiByKey.set(`${prefix}:${seq}`, wi);
    wiByKey.set(`${String(wi.type || '').toLowerCase()}:${seq}`, wi);
  }

  const userByUsername = new Map();
  for (const u of userList) {
    if (u?.username) {
      userByUsername.set(String(u.username).toLowerCase(), u);
    }
  }

  const tagByName = new Map();
  for (const tg of tagList) {
    if (tg?.name) {
      tagByName.set(String(tg.name).toLowerCase(), tg);
    }
  }

  const tokens = [];
  let lastIndex = 0;
  TOKEN_PATTERN.lastIndex = 0;
  let match;

  while ((match = TOKEN_PATTERN.exec(text)) !== null) {
    const raw = match[0];
    const start = match.index;

    // Ensure @ or # is preceded by start-of-string or a delimiter character (avoid matching emails like a@b.com)
    if (start > 0) {
      const prevChar = text[start - 1];
      if (!/[\s(,.;:!?\n\r\t[\]{}"'`]/.test(prevChar)) {
        continue;
      }
    }

    if (start > lastIndex) {
      tokens.push({ type: 'text', value: text.slice(lastIndex, start) });
    }

    if (raw.startsWith('@')) {
      const key = raw.slice(1);
      const matchedUser = userByUsername.get(key.toLowerCase()) || null;
      const matchedTag = !matchedUser ? (tagByName.get(key.toLowerCase()) || null) : null;
      if (matchedTag) {
        tokens.push({
          type: 'tag-mention',
          value: raw,
          tag: matchedTag,
        });
      } else {
        tokens.push({
          type: 'mention',
          value: raw,
          username: key,
          user: matchedUser,
        });
      }
    } else {
      const wiMatch = WORK_ITEM_TOKEN_RE.exec(raw);
      if (wiMatch) {
        const type = normalizePrefixToType(wiMatch[1]);
        const seq = parseInt(wiMatch[2], 10);
        const shortKey = `${normalizeWorkItemTypePrefix(type).toLowerCase()}:${seq}`;
        const fullKey = `${type.toLowerCase()}:${seq}`;
        const resolved = wiByKey.get(shortKey) || wiByKey.get(fullKey) || null;
        tokens.push({
          type: 'workitem',
          value: raw,
          workItemType: type,
          sequenceNumber: seq,
          workItem: resolved,
          isDeleted: !resolved,
        });
      } else {
        tokens.push({ type: 'text', value: raw });
      }
    }

    lastIndex = start + raw.length;
  }

  if (lastIndex < text.length) {
    tokens.push({ type: 'text', value: text.slice(lastIndex) });
  }

  return tokens;
}

/**
 * Detects an active @user or #workitem autocomplete query immediately preceding cursorPos.
 */
export function detectAutocompleteTrigger(text, cursorPos) {
  const safeText = typeof text === 'string' ? text : '';
  const pos = typeof cursorPos === 'number' ? Math.max(0, Math.min(cursorPos, safeText.length)) : safeText.length;
  const before = safeText.slice(0, pos);
  const m = before.match(/(^|[\s(,.;:!?\n\r\t])([@#])([^\s@#]{0,40})$/);
  if (!m) return null;

  const marker = m[2];
  const query = m[3] || '';
  const startIndex = before.length - marker.length - query.length;
  return {
    type: marker === '@' ? 'user' : 'workitem',
    marker,
    query,
    startIndex,
    endIndex: pos,
  };
}

/**
 * Inserts the chosen autocomplete token cleanly into the draft text.
 */
export function applyAutocompleteInsertion(text, trigger, insertToken) {
  const safeText = typeof text === 'string' ? text : '';
  if (!trigger || typeof insertToken !== 'string') {
    return { nextText: safeText, nextCursor: safeText.length };
  }
  const before = safeText.slice(0, trigger.startIndex);
  const after = safeText.slice(trigger.endIndex);
  const insertion = `${trigger.marker}${insertToken} `;
  const nextText = `${before}${insertion}${after}`;
  return {
    nextText,
    nextCursor: before.length + insertion.length,
  };
}

export function validateMessageDraft({
  subject = '',
  body = '',
  toUserIds = [],
  mentionedTagIds = [],
  mentionedDepartmentIds = [],
  mentionedRoleDefinitionIds = [],
  requireSubject = true,
}) {
  const cleanSubject = String(subject || '').trim();
  const cleanBody = String(body || '').trim();
  if (requireSubject) {
    if (!cleanSubject) return 'Konu başlığı zorunludur.';
    if (cleanSubject.length > MESSAGE_SUBJECT_MAX) {
      return `Konu başlığı en fazla ${MESSAGE_SUBJECT_MAX} karakter olabilir.`;
    }
    const hasTo = Array.isArray(toUserIds) && toUserIds.length > 0;
    const hasTag = Array.isArray(mentionedTagIds) && mentionedTagIds.length > 0;
    const hasDept = Array.isArray(mentionedDepartmentIds) && mentionedDepartmentIds.length > 0;
    const hasRole = Array.isArray(mentionedRoleDefinitionIds) && mentionedRoleDefinitionIds.length > 0;
    if (!hasTo && !hasTag && !hasDept && !hasRole) {
      return 'En az bir alıcı (Kime / To) veya bir departman / rol / etiket grubu seçmelisiniz.';
    }
  }
  if (!cleanBody) return 'Mesaj içeriği boş olamaz.';
  if (cleanBody.length > MESSAGE_BODY_MAX) {
    return `Mesaj içeriği en fazla ${MESSAGE_BODY_MAX} karakter olabilir.`;
  }
  return '';
}
