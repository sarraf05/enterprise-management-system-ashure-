import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { messagesApi, workItemsApi, sprintsApi } from '../services/api';
import { useAuth } from '../context/AuthContext';
import WorkItemDrawer from './WorkItemDrawer';
import { TagBadges } from './TagSelector';
import {
  IconMail,
  IconInbox,
  IconSend,
  IconSearch,
  IconPlus,
  IconLock,
  IconClose,
  IconUsers,
  IconAtSign,
  IconHash,
  IconArrowLeft,
  IconAlert,
  IconBug,
  IconUserStory,
  IconTask,
  IconEpic,
  IconFeature,
  IconBuilding,
  IconShield,
} from './Icons';
import {
  parseMessageBodyTokens,
  detectAutocompleteTrigger,
  applyAutocompleteInsertion,
  validateMessageDraft,
  MESSAGE_SUBJECT_MAX,
  MESSAGE_BODY_MAX,
} from '../utils/messageTokens';
import './MessagesView.css';

function emitUnreadSync(unreadCount) {
  window.dispatchEvent(new CustomEvent('ashure:messages-updated', { detail: unreadCount }));
}

function formatMessageTime(dateStr) {
  if (!dateStr) return '';
  try {
    const normalized = String(dateStr).includes('T') ? dateStr : `${String(dateStr).replace(' ', 'T')}Z`;
    const d = new Date(normalized);
    if (Number.isNaN(d.getTime())) return '';
    const now = new Date();
    const isToday = d.toDateString() === now.toDateString();
    if (isToday) {
      return d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
    }
    return d.toLocaleDateString('tr-TR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function getInitials(name, fallback = 'U') {
  const src = String(name || fallback).trim();
  const parts = src.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  return src.slice(0, 2).toUpperCase();
}

function WorkItemTypeIcon({ type }) {
  if (type === 'Epic') return <IconEpic width={12} height={12} />;
  if (type === 'Feature') return <IconFeature width={12} height={12} />;
  if (type === 'UserStory') return <IconUserStory width={12} height={12} />;
  if (type === 'Bug') return <IconBug width={12} height={12} />;
  return <IconTask width={12} height={12} />;
}

function SafeMessageBody({ body, linkedWorkItems = [], mentionedUsers = [], mentionedTags = [], onPreviewWorkItem }) {
  const tokens = useMemo(
    () => parseMessageBodyTokens(body, linkedWorkItems, mentionedUsers, mentionedTags),
    [body, linkedWorkItems, mentionedUsers, mentionedTags]
  );

  if (tokens.length === 0) return null;

  return (
    <div className="msg-body-text">
      {tokens.map((tok, idx) => {
        if (tok.type === 'tag-mention') {
          const color = tok.tag?.color || '#0078D4';
          return (
            <span
              key={`tg-${idx}`}
              className="msg-inline-tag-mention"
              style={{ '--tag-color': color }}
              title={`Etiket Grubu: @${tok.tag?.name || tok.value}`}
            >
              <span className="msg-inline-tag-dot" style={{ backgroundColor: color }} />
              {tok.value}
            </span>
          );
        }
        if (tok.type === 'mention') {
          return (
            <span
              key={`m-${idx}`}
              className="msg-inline-mention"
              title={tok.user?.fullName ? `${tok.user.fullName} (@${tok.username})` : `@${tok.username}`}
            >
              {tok.value}
            </span>
          );
        }
        if (tok.type === 'workitem') {
          if (tok.isDeleted || !tok.workItem?.id) {
            return (
              <span key={`w-${idx}`} className="msg-inline-wi is-deleted" title="Bu iş öğesi silinmiş veya bulunamadı">
                <IconHash width={11} height={11} />
                <span>Silinmiş Öğe</span>
              </span>
            );
          }
          return (
            <button
              key={`w-${idx}`}
              type="button"
              className={`msg-inline-wi type-${String(tok.workItem.type || 'Task').toLowerCase()}`}
              title={`${tok.workItem.displayCode}: ${tok.workItem.title} (Salt-okunur önizleme)`}
              onClick={() => onPreviewWorkItem && onPreviewWorkItem(tok.workItem)}
            >
              <WorkItemTypeIcon type={tok.workItem.type} />
              <span>{tok.value}</span>
            </button>
          );
        }
        return <React.Fragment key={`t-${idx}`}>{tok.value}</React.Fragment>;
      })}
    </div>
  );
}

function MentionAwareTextarea({
  id,
  value,
  onChange,
  placeholder,
  rows = 3,
  disabled = false,
  maxLength = MESSAGE_BODY_MAX,
  ariaLabel,
  onSelectMentionUser,
  onSelectMentionTag,
  onSelectMentionDept,
  onSelectMentionRole,
  onSelectWorkItem,
  onSubmitShortcut,
}) {
  const textareaRef = useRef(null);
  const debounceRef = useRef(null);
  const [trigger, setTrigger] = useState(null);
  const [options, setOptions] = useState([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [loadingOpts, setLoadingOpts] = useState(false);

  const isPopupOpen = Boolean(trigger && (loadingOpts || options.length > 0));

  const closePopup = useCallback(() => {
    setTrigger(null);
    setOptions([]);
    setActiveIndex(0);
  }, []);

  const refreshTrigger = useCallback(
    (nextText, cursorPos) => {
      const detected = detectAutocompleteTrigger(nextText, cursorPos);
      if (!detected) {
        closePopup();
        return;
      }
      setTrigger(detected);
      setActiveIndex(0);
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(async () => {
        setLoadingOpts(true);
        try {
          if (detected.type === 'user') {
            const res = await messagesApi.autocomplete('all', detected.query);
            const usersArr = Array.isArray(res?.users) ? res.users : (Array.isArray(res) ? res : []);
            const deptsArr = Array.isArray(res?.departments) ? res.departments : [];
            const rolesArr = Array.isArray(res?.roles) ? res.roles : [];
            const tagsArr = Array.isArray(res?.tags) ? res.tags : [];
            const combined = [
              ...usersArr.map((u) => ({ ...u, _kind: 'user' })),
              ...deptsArr.map((d) => ({ ...d, _kind: 'department' })),
              ...rolesArr.map((r) => ({ ...r, _kind: 'role' })),
              ...tagsArr.map((t) => ({ ...t, _kind: 'tag' })),
            ];
            setOptions(combined);
          } else {
            const rowsFound = await messagesApi.autocomplete(detected.type, detected.query);
            setOptions(Array.isArray(rowsFound) ? rowsFound.map((w) => ({ ...w, _kind: 'workitem' })) : []);
          }
        } catch {
          setOptions([]);
        } finally {
          setLoadingOpts(false);
        }
      }, 120);
    },
    [closePopup]
  );

  useEffect(() => () => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
  }, []);

  const selectOption = useCallback(
    (opt) => {
      if (!trigger || !opt) return;
      const insertToken =
        opt._kind === 'user'
          ? opt.username
          : opt._kind === 'tag' || opt._kind === 'department' || opt._kind === 'role'
            ? opt.name
            : opt.mentionToken;
      const { nextText, nextCursor } = applyAutocompleteInsertion(value, trigger, insertToken);
      onChange(nextText);
      if (opt._kind === 'user' && onSelectMentionUser) onSelectMentionUser(opt);
      if (opt._kind === 'tag' && onSelectMentionTag) onSelectMentionTag(opt);
      if (opt._kind === 'department' && onSelectMentionDept) onSelectMentionDept(opt);
      if (opt._kind === 'role' && onSelectMentionRole) onSelectMentionRole(opt);
      if (opt._kind === 'workitem' && onSelectWorkItem) onSelectWorkItem(opt);
      closePopup();
      requestAnimationFrame(() => {
        if (textareaRef.current) {
          textareaRef.current.focus();
          textareaRef.current.setSelectionRange(nextCursor, nextCursor);
        }
      });
    },
    [trigger, value, onChange, onSelectMentionUser, onSelectMentionTag, onSelectMentionDept, onSelectMentionRole, onSelectWorkItem, closePopup]
  );

  const handleKeyDown = (e) => {
    if (isPopupOpen) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closePopup();
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (options.length > 0) setActiveIndex((prev) => (prev + 1) % options.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (options.length > 0) setActiveIndex((prev) => (prev - 1 + options.length) % options.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        e.stopPropagation();
        if (options[activeIndex]) {
          selectOption(options[activeIndex]);
        } else {
          closePopup();
        }
        return;
      }
    }

    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && onSubmitShortcut) {
      e.preventDefault();
      onSubmitShortcut();
    }
  };

  const userOpts = trigger?.type === 'user' ? options.filter((o) => o._kind === 'user') : [];
  const deptOpts = trigger?.type === 'user' ? options.filter((o) => o._kind === 'department') : [];
  const roleOpts = trigger?.type === 'user' ? options.filter((o) => o._kind === 'role') : [];
  const tagOpts = trigger?.type === 'user' ? options.filter((o) => o._kind === 'tag') : [];

  return (
    <div className="msg-autocomplete-wrap">
      {isPopupOpen && (
        <div
          className="msg-autocomplete-popup"
          role="listbox"
          aria-label={trigger?.type === 'user' ? 'Kullanıcı ve etiket önerileri' : 'İş öğesi önerileri'}
        >
          <div className="msg-autocomplete-head">
            {trigger?.type === 'user' ? (
              <>
                <IconAtSign width={13} height={13} />
                <span>Kişi veya unvan grubu etiketle (otomatik CC eklenir)</span>
              </>
            ) : (
              <>
                <IconHash width={13} height={13} />
                <span>İş öğesi bağla</span>
              </>
            )}
          </div>
          {loadingOpts && options.length === 0 ? (
            <div className="msg-autocomplete-empty">Aranıyor...</div>
          ) : options.length === 0 ? (
            <div className="msg-autocomplete-empty">Eşleşen kayıt bulunamadı</div>
          ) : trigger?.type === 'user' ? (
            <>
              {userOpts.length > 0 && (
                <>
                  <div className="msg-ac-section-label">Kişiler (İsim + Unvan)</div>
                  {userOpts.map((opt) => {
                    const idx = options.indexOf(opt);
                    const isSelected = idx === activeIndex;
                    return (
                      <button
                        key={`user-${opt.id}`}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        className={`msg-autocomplete-item ${isSelected ? 'is-active' : ''}`}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          selectOption(opt);
                        }}
                      >
                        <span className="msg-ac-avatar">{getInitials(opt.fullName, opt.username)}</span>
                        <span className="msg-ac-main">
                          <span className="msg-ac-name-row">
                            <strong>{opt.fullName}</strong>
                            <TagBadges tags={opt.tags} max={2} compact />
                          </span>
                          <small>
                            @{opt.username}
                            {opt.teamName ? ` · ${opt.teamName}` : ''}
                          </small>
                        </span>
                      </button>
                    );
                  })}
                </>
              )}
              {deptOpts.length > 0 && (
                <>
                  <div className="msg-ac-section-label">Departmanlar</div>
                  {deptOpts.map((opt) => {
                    const idx = options.indexOf(opt);
                    const isSelected = idx === activeIndex;
                    return (
                      <button
                        key={`dept-${opt.id}`}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        className={`msg-autocomplete-item ${isSelected ? 'is-active' : ''}`}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          selectOption(opt);
                        }}
                      >
                        <span className="msg-ac-tag-icon" style={{ borderColor: opt.color || '#0078D4', color: opt.color || '#0078D4' }}>
                          <IconBuilding width={12} height={12} />
                        </span>
                        <span className="msg-ac-main">
                          <strong>@{opt.name} ({opt.memberCount ?? 0} kişi)</strong>
                          <small>Departman ve alt birimlerindeki aktif çalışanlar eklenir</small>
                        </span>
                      </button>
                    );
                  })}
                </>
              )}
              {roleOpts.length > 0 && (
                <>
                  <div className="msg-ac-section-label">Rol Grupları</div>
                  {roleOpts.map((opt) => {
                    const idx = options.indexOf(opt);
                    const isSelected = idx === activeIndex;
                    return (
                      <button
                        key={`role-${opt.id}`}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        className={`msg-autocomplete-item ${isSelected ? 'is-active' : ''}`}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          selectOption(opt);
                        }}
                      >
                        <span className="msg-ac-tag-icon" style={{ borderColor: opt.color || '#0078D4', color: opt.color || '#0078D4' }}>
                          <IconShield width={12} height={12} />
                        </span>
                        <span className="msg-ac-main">
                          <strong>@{opt.name} · Lv {opt.hierarchyLevel ?? '-'} ({opt.memberCount ?? 0} kişi)</strong>
                          <small>Bu roldeki tüm aktif çalışanlar konuya eklenir</small>
                        </span>
                      </button>
                    );
                  })}
                </>
              )}
              {tagOpts.length > 0 && (
                <>
                  <div className="msg-ac-section-label">Unvan / Etiket Grubu</div>
                  {tagOpts.map((opt) => {
                    const idx = options.indexOf(opt);
                    const isSelected = idx === activeIndex;
                    return (
                      <button
                        key={`tag-${opt.id}`}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        className={`msg-autocomplete-item ${isSelected ? 'is-active' : ''}`}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          selectOption(opt);
                        }}
                      >
                        <span
                          className="msg-ac-tag-icon"
                          style={{
                            borderColor: opt.color || '#0078D4',
                            color: opt.color || '#0078D4',
                          }}
                        >
                          <IconAtSign width={12} height={12} />
                        </span>
                        <span className="msg-ac-main">
                          <strong>@{opt.name} ({opt.memberCount} kişi)</strong>
                          <small>Gruptaki tüm aktif kişiler konuya dahil edilir</small>
                        </span>
                      </button>
                    );
                  })}
                </>
              )}
            </>
          ) : (
            options.map((opt, idx) => {
              const isSelected = idx === activeIndex;
              return (
                <button
                  key={`workitem-${opt.id}`}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={`msg-autocomplete-item ${isSelected ? 'is-active' : ''}`}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    selectOption(opt);
                  }}
                >
                  <span className={`msg-ac-wi-icon type-${String(opt.type || 'Task').toLowerCase()}`}>
                    <WorkItemTypeIcon type={opt.type} />
                  </span>
                  <span className="msg-ac-main">
                    <strong>
                      {opt.displayCode} · {opt.title}
                    </strong>
                    <small>
                      {opt.teamName ? `${opt.teamName} · ` : ''}
                      {opt.status}
                    </small>
                  </span>
                </button>
              );
            })
          )}
        </div>
      )}

      <textarea
        ref={textareaRef}
        id={id}
        className="msg-textarea"
        value={value}
        rows={rows}
        disabled={disabled}
        maxLength={maxLength}
        placeholder={placeholder}
        aria-label={ariaLabel}
        onChange={(e) => {
          const val = e.target.value;
          onChange(val);
          refreshTrigger(val, e.target.selectionStart);
        }}
        onClick={(e) => refreshTrigger(e.target.value, e.target.selectionStart)}
        onKeyUp={(e) => {
          if (['ArrowDown', 'ArrowUp', 'Enter', 'Escape', 'Tab'].includes(e.key)) return;
          refreshTrigger(e.currentTarget.value, e.currentTarget.selectionStart);
        }}
        onKeyDown={handleKeyDown}
        onBlur={() => setTimeout(closePopup, 140)}
      />
    </div>
  );
}

function RecipientPicker({ label, inputId, selectedUsers, onAdd, onRemove, excludeIds = [] }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    if (!isOpen) return undefined;
    const t = setTimeout(async () => {
      try {
        const list = await messagesApi.autocomplete('user', query);
        const filtered = (Array.isArray(list) ? list : []).filter(
          (u) => !selectedUsers.some((s) => s.id === u.id) && !excludeIds.includes(u.id)
        );
        setResults(filtered);
      } catch {
        setResults([]);
      }
    }, 120);
    return () => clearTimeout(t);
  }, [query, isOpen, selectedUsers, excludeIds]);

  return (
    <div className="msg-recipient-row">
      <label htmlFor={inputId} className="msg-recipient-label">
        {label}
      </label>
      <div className="msg-recipient-box">
        {selectedUsers.map((u) => (
          <span key={u.id} className="msg-chip">
            <span>{u.fullName}</span>
            <button
              type="button"
              className="msg-chip-remove"
              aria-label={`${u.fullName} kaldır`}
              onClick={() => onRemove(u.id)}
            >
              <IconClose width={12} height={12} />
            </button>
          </span>
        ))}
        <div className="msg-recipient-input-wrap">
          <input
            id={inputId}
            type="text"
            className="msg-recipient-input"
            value={query}
            placeholder={selectedUsers.length === 0 ? 'İsim veya @kullanıcı ara...' : 'Ekle...'}
            onFocus={() => setIsOpen(true)}
            onBlur={() => setTimeout(() => setIsOpen(false), 160)}
            onChange={(e) => {
              setQuery(e.target.value);
              setIsOpen(true);
            }}
          />
          {isOpen && results.length > 0 && (
            <div className="msg-recipient-dropdown" role="listbox">
              {results.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  role="option"
                  aria-selected="false"
                  className="msg-recipient-option"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onAdd(u);
                    setQuery('');
                  }}
                >
                  <span className="msg-ac-avatar">{getInitials(u.fullName, u.username)}</span>
                  <span className="msg-ac-main">
                    <strong>{u.fullName}</strong>
                    <small>
                      @{u.username}
                      {u.teamName ? ` · ${u.teamName}` : ''}
                    </small>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default function MessagesView() {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [folder, setFolder] = useState('inbox'); // 'inbox' | 'cc' | 'sent'
  const [search, setSearch] = useState('');
  const [threads, setThreads] = useState([]);
  const [unreadCounts, setUnreadCounts] = useState({ inbox: 0, cc: 0, total: 0 });
  const [loadingList, setLoadingList] = useState(true);
  const [listError, setListError] = useState('');

  const [selectedThreadId, setSelectedThreadId] = useState(null);
  const [activeThread, setActiveThread] = useState(null);
  const [loadingThread, setLoadingThread] = useState(false);
  const [threadError, setThreadError] = useState('');
  const [mobileShowDetail, setMobileShowDetail] = useState(false);

  // Quick reply state
  const [replyText, setReplyText] = useState('');
  const [replyMentionIds, setReplyMentionIds] = useState([]);
  const [replyMentionTags, setReplyMentionTags] = useState([]);
  const [replyMentionDepts, setReplyMentionDepts] = useState([]);
  const [replyMentionRoles, setReplyMentionRoles] = useState([]);
  const [replyWorkItemIds, setReplyWorkItemIds] = useState([]);
  const [isReplying, setIsReplying] = useState(false);
  const [replyError, setReplyError] = useState('');

  // Compose modal state
  const [isComposeOpen, setIsComposeOpen] = useState(false);
  const [toUsers, setToUsers] = useState([]);
  const [ccUsers, setCcUsers] = useState([]);
  const [composeSubject, setComposeSubject] = useState('');
  const [composeBody, setComposeBody] = useState('');
  const [composeMentionIds, setComposeMentionIds] = useState([]);
  const [composeMentionTags, setComposeMentionTags] = useState([]);
  const [composeMentionDepts, setComposeMentionDepts] = useState([]);
  const [composeMentionRoles, setComposeMentionRoles] = useState([]);
  const [composeWorkItemIds, setComposeWorkItemIds] = useState([]);
  const [isSending, setIsSending] = useState(false);
  const [composeError, setComposeError] = useState('');

  // Read-only WorkItem preview drawer
  const [previewItem, setPreviewItem] = useState(null);
  const [previewSprints, setPreviewSprints] = useState([]);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState('');

  const threadEndRef = useRef(null);

  const loadThreads = useCallback(
    async (targetFolder = folder, targetSearch = search, silent = false) => {
      if (!silent) setLoadingList(true);
      setListError('');
      try {
        const data = await messagesApi.getThreads(targetFolder, targetSearch);
        const items = Array.isArray(data?.items) ? data.items : [];
        const counts = data?.unreadCount || { inbox: 0, cc: 0, total: 0 };
        setThreads(items);
        setUnreadCounts(counts);
        emitUnreadSync(counts);
        return items;
      } catch (err) {
        setListError(err?.message || 'Mesaj konuları yüklenemedi.');
        return [];
      } finally {
        if (!silent) setLoadingList(false);
      }
    },
    [folder, search]
  );

  useEffect(() => {
    const t = setTimeout(() => {
      loadThreads(folder, search);
    }, search ? 180 : 0);
    return () => clearTimeout(t);
  }, [folder, search, loadThreads]);

  const openThread = useCallback(
    async (threadId, knownIsRead = true) => {
      if (!threadId) return;
      setSelectedThreadId(threadId);
      setMobileShowDetail(true);
      setLoadingThread(true);
      setThreadError('');
      setReplyError('');
      try {
        const detail = await messagesApi.getThread(threadId);
        setActiveThread(detail);
        if (detail?.unreadCount) {
          setUnreadCounts(detail.unreadCount);
          emitUnreadSync(detail.unreadCount);
        }
        if (!knownIsRead) {
          const readRes = await messagesApi.markRead(threadId).catch(() => null);
          if (readRes?.unreadCount) {
            setUnreadCounts(readRes.unreadCount);
            emitUnreadSync(readRes.unreadCount);
          }
          setThreads((prev) => prev.map((th) => (th.id === threadId ? { ...th, isRead: true } : th)));
        }
      } catch (err) {
        setActiveThread(null);
        setThreadError(err?.message || 'Mesaj konusu açılamadı.');
      } finally {
        setLoadingThread(false);
      }
    },
    []
  );

  useEffect(() => {
    if (activeThread?.messages?.length > 0) {
      threadEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [activeThread?.id, activeThread?.messages?.length]);

  useEffect(() => {
    if (!isComposeOpen) return undefined;
    const onEsc = (e) => {
      if (e.key === 'Escape' && !isSending) {
        setIsComposeOpen(false);
      }
    };
    document.addEventListener('keydown', onEsc);
    return () => document.removeEventListener('keydown', onEsc);
  }, [isComposeOpen, isSending]);

  useEffect(() => {
    if (searchParams.get('compose') === '1') {
      setToUsers([]);
      setCcUsers([]);
      setComposeSubject('');
      setComposeBody('');
      setComposeMentionIds([]);
      setComposeMentionTags([]);
      setComposeMentionDepts([]);
      setComposeMentionRoles([]);
      setComposeWorkItemIds([]);
      setComposeError('');
      setIsComposeOpen(true);
      const next = new URLSearchParams(searchParams);
      next.delete('compose');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const handleOpenCompose = () => {
    setToUsers([]);
    setCcUsers([]);
    setComposeSubject('');
    setComposeBody('');
    setComposeMentionIds([]);
    setComposeMentionTags([]);
    setComposeMentionDepts([]);
    setComposeMentionRoles([]);
    setComposeWorkItemIds([]);
    setComposeError('');
    setIsComposeOpen(true);
  };

  const handleSendNewThread = async (e) => {
    if (e) e.preventDefault();
    if (isSending) return;

    const mentionedTagIds = composeMentionTags.map((t) => t.id);
    const mentionedDepartmentIds = composeMentionDepts.map((d) => d.id);
    const mentionedRoleDefinitionIds = composeMentionRoles.map((r) => r.id);
    const validationError = validateMessageDraft({
      subject: composeSubject,
      body: composeBody,
      toUserIds: toUsers.map((u) => u.id),
      mentionedTagIds,
      mentionedDepartmentIds,
      mentionedRoleDefinitionIds,
      requireSubject: true,
    });
    if (validationError) {
      setComposeError(validationError);
      return;
    }

    setIsSending(true);
    setComposeError('');
    try {
      const res = await messagesApi.createThread({
        subject: composeSubject.trim(),
        toUserIds: toUsers.map((u) => u.id),
        ccUserIds: ccUsers.map((u) => u.id),
        body: composeBody.trim(),
        mentionedUserIds: composeMentionIds,
        mentionedTagIds,
        mentionedDepartmentIds,
        mentionedRoleDefinitionIds,
        linkedWorkItemIds: composeWorkItemIds,
      });
      if (res?.unreadCount) {
        setUnreadCounts(res.unreadCount);
        emitUnreadSync(res.unreadCount);
      }
      setIsComposeOpen(false);
      setFolder('sent');
      await loadThreads('sent', '', true);
      if (res?.id) {
        await openThread(res.id, true);
      }
    } catch (err) {
      setComposeError(err?.message || 'Yeni mesaj gönderilemedi.');
    } finally {
      setIsSending(false);
    }
  };

  const handleSendReply = async (e) => {
    if (e) e.preventDefault();
    if (isReplying || !activeThread?.id) return;

    const validationError = validateMessageDraft({
      body: replyText,
      requireSubject: false,
    });
    if (validationError) {
      setReplyError(validationError);
      return;
    }

    setIsReplying(true);
    setReplyError('');
    try {
      const res = await messagesApi.reply(activeThread.id, {
        body: replyText.trim(),
        mentionedUserIds: replyMentionIds,
        mentionedTagIds: replyMentionTags.map((t) => t.id),
        mentionedDepartmentIds: replyMentionDepts.map((d) => d.id),
        mentionedRoleDefinitionIds: replyMentionRoles.map((r) => r.id),
        linkedWorkItemIds: replyWorkItemIds,
      });
      setReplyText('');
      setReplyMentionIds([]);
      setReplyMentionTags([]);
      setReplyMentionDepts([]);
      setReplyMentionRoles([]);
      setReplyWorkItemIds([]);
      if (res?.unreadCount) {
        setUnreadCounts(res.unreadCount);
        emitUnreadSync(res.unreadCount);
      }
      const updated = await messagesApi.getThread(activeThread.id);
      setActiveThread(updated);
      await loadThreads(folder, search, true);
    } catch (err) {
      setReplyError(err?.message || 'Yanıt gönderilemedi.');
    } finally {
      setIsReplying(false);
    }
  };

  const handlePreviewWorkItem = async (wiSummary) => {
    if (!wiSummary?.id || wiSummary.isDeleted) return;
    setPreviewLoading(true);
    setPreviewError('');
    try {
      const fullItem = await workItemsApi.getById(wiSummary.id);
      setPreviewItem(fullItem);
      if (fullItem?.teamId) {
        const sp = await sprintsApi.getByTeamId(fullItem.teamId).catch(() => []);
        setPreviewSprints(Array.isArray(sp) ? sp : []);
      } else {
        setPreviewSprints([]);
      }
    } catch (err) {
      setPreviewError(err?.message || 'İş öğesi önizlemesi açılamadı.');
    } finally {
      setPreviewLoading(false);
    }
  };

  const folderLabel =
    folder === 'cc' ? 'Bilgi Edildiklerim (CC)' : folder === 'sent' ? 'Gönderdiklerim' : 'Gelen Kutusu (To)';

  return (
    <div className="msg-page">
      <div className="msg-shell">
        {/* 1. SOL PANEL: Klasörler ve Yeni Mesaj */}
        <aside className="msg-sidebar" aria-label="Mesaj klasörleri">
          <div className="msg-sidebar-top">
            <h1 className="msg-sidebar-title">
              <IconMail width={18} height={18} />
              <span>Mesajlar</span>
            </h1>
            <button type="button" className="msg-btn-compose" onClick={handleOpenCompose}>
              <IconPlus width={16} height={16} />
              <span>Yeni Mesaj</span>
            </button>
          </div>

          <nav className="msg-folder-list" aria-label="Klasör listesi">
            <button
              type="button"
              className={`msg-folder-btn ${folder === 'inbox' ? 'is-active' : ''}`}
              onClick={() => {
                setFolder('inbox');
                setMobileShowDetail(false);
              }}
            >
              <span className="msg-folder-left">
                <IconInbox width={15} height={15} />
                <span>Gelen Kutusu (To)</span>
              </span>
              {unreadCounts.inbox > 0 && <span className="msg-folder-badge">{unreadCounts.inbox}</span>}
            </button>

            <button
              type="button"
              className={`msg-folder-btn ${folder === 'cc' ? 'is-active' : ''}`}
              onClick={() => {
                setFolder('cc');
                setMobileShowDetail(false);
              }}
            >
              <span className="msg-folder-left">
                <IconUsers width={15} height={15} />
                <span>Bilgi Edildiklerim (CC)</span>
              </span>
              {unreadCounts.cc > 0 && <span className="msg-folder-badge">{unreadCounts.cc}</span>}
            </button>

            <button
              type="button"
              className={`msg-folder-btn ${folder === 'sent' ? 'is-active' : ''}`}
              onClick={() => {
                setFolder('sent');
                setMobileShowDetail(false);
              }}
            >
              <span className="msg-folder-left">
                <IconSend width={15} height={15} />
                <span>Gönderdiklerim</span>
              </span>
            </button>
          </nav>

          <div className="msg-security-note">
            <IconLock width={14} height={14} />
            <span>Konu ve içerikler veritabanında AES-256-GCM ile şifreli saklanır.</span>
          </div>
        </aside>

        {/* 2. ORTA PANEL: Konu Listesi ve Arama */}
        <section
          className={`msg-list-pane ${mobileShowDetail ? 'mobile-hidden' : ''}`}
          aria-label={folderLabel}
        >
          <div className="msg-list-header">
            <div className="msg-list-heading-row">
              <h2 className="msg-list-title">{folderLabel}</h2>
              <span className="msg-list-count">{threads.length}</span>
            </div>
            <div className="msg-search-box">
              <IconSearch width={14} height={14} />
              <input
                type="search"
                className="msg-search-input"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Konu veya gönderen ara..."
                aria-label="Mesaj konularında ara"
              />
            </div>
          </div>

          {listError && (
            <div className="msg-banner-error">
              <IconAlert width={14} height={14} />
              <span>{listError}</span>
            </div>
          )}

          <div className="msg-thread-list">
            {loadingList ? (
              <div className="msg-list-empty">
                <div className="spinner" />
                <span>Konular yükleniyor...</span>
              </div>
            ) : threads.length === 0 ? (
              <div className="msg-list-empty">
                <IconMail width={28} height={28} />
                <strong>{search ? 'Eşleşen konu bulunamadı' : 'Henüz mesaj konusu yok'}</strong>
                <span>
                  {search
                    ? 'Farklı bir arama terimi deneyebilirsiniz.'
                    : 'İlk şifreli konuyu başlatmak için "Yeni Mesaj" butonunu kullanın.'}
                </span>
              </div>
            ) : (
              threads.map((th) => {
                const isSelected = selectedThreadId === th.id;
                return (
                  <button
                    key={th.id}
                    type="button"
                    className={`msg-thread-card ${isSelected ? 'is-selected' : ''} ${!th.isRead ? 'is-unread' : ''}`}
                    onClick={() => openThread(th.id, th.isRead)}
                  >
                    <div className="msg-thread-card-top">
                      <span className="msg-thread-sender">
                        {!th.isRead && <span className="msg-unread-dot" aria-label="Okunmadı" />}
                        {th.lastSenderName || th.lastSenderUsername || 'Ekip Üyesi'}
                      </span>
                      <span className="msg-thread-time">{formatMessageTime(th.lastMessageAt)}</span>
                    </div>
                    <div className="msg-thread-subject">{th.subject}</div>
                    <div className="msg-thread-meta">
                      <span className="msg-enc-mini">
                        <IconLock width={10} height={10} />
                        <span>Şifreli</span>
                      </span>
                      <span className="msg-thread-count">{th.messageCount || 1} mesaj</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </section>

        {/* 3. SAĞ PANEL: Seçili Konu Akışı ve Hızlı Yanıt */}
        <section
          className={`msg-detail-pane ${!mobileShowDetail ? 'mobile-hidden' : ''}`}
          aria-label="Seçili mesaj konusu"
        >
          {previewError && (
            <div className="msg-banner-error msg-banner-floating">
              <IconAlert width={14} height={14} />
              <span>{previewError}</span>
              <button type="button" className="msg-banner-close" onClick={() => setPreviewError('')} aria-label="Kapat">
                <IconClose width={13} height={13} />
              </button>
            </div>
          )}

          {loadingThread ? (
            <div className="msg-detail-empty">
              <div className="spinner" />
              <span>Şifreli mesajlar çözülüyor...</span>
            </div>
          ) : threadError ? (
            <div className="msg-detail-empty">
              <IconAlert width={28} height={28} />
              <strong>Konu açılamadı</strong>
              <span>{threadError}</span>
            </div>
          ) : !activeThread ? (
            <div className="msg-detail-empty">
              <IconMail width={36} height={36} />
              <strong>Bir mesaj konusu seçin</strong>
              <span>Mesaj içerikleri yalnızca yetkili katılımcı görüntülediğinde bellekte çözülür.</span>
            </div>
          ) : (
            <>
              <div className="msg-detail-header">
                <div className="msg-detail-title-row">
                  <button
                    type="button"
                    className="msg-mobile-back"
                    onClick={() => setMobileShowDetail(false)}
                    aria-label="Konu listesine dön"
                  >
                    <IconArrowLeft width={16} height={16} />
                  </button>
                  <h2 className="msg-detail-subject">{activeThread.subject}</h2>
                  <span className="msg-aes-badge" title={`Anahtar sürümü v${activeThread.keyVersion || 1}`}>
                    <IconLock width={12} height={12} />
                    <span>AES-256 Şifreli</span>
                  </span>
                </div>

                <div className="msg-participants-bar">
                  <div className="msg-participant-group">
                    <span className="msg-part-label">Kime:</span>
                    {(activeThread.toParticipants || []).map((p) => (
                      <span key={`to-${p.userId}`} className="msg-part-chip is-to" title={`@${p.username}`}>
                        {p.fullName}
                      </span>
                    ))}
                  </div>
                  {(activeThread.ccParticipants || []).length > 0 && (
                    <div className="msg-participant-group">
                      <span className="msg-part-label">CC:</span>
                      {activeThread.ccParticipants.map((p) => (
                        <span key={`cc-${p.userId}`} className="msg-part-chip is-cc" title={`@${p.username}`}>
                          {p.fullName}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {(activeThread.linkedWorkItems || []).length > 0 && (
                  <div className="msg-linked-bar">
                    <span className="msg-part-label">Bağlı İş Öğeleri:</span>
                    {activeThread.linkedWorkItems.map((wi) =>
                      wi.isDeleted ? (
                        <span key={`lwi-${wi.id}`} className="msg-inline-wi is-deleted">
                          <IconHash width={11} height={11} />
                          <span>Silinmiş Öğe</span>
                        </span>
                      ) : (
                        <button
                          key={`lwi-${wi.id}`}
                          type="button"
                          className={`msg-inline-wi type-${String(wi.type || 'Task').toLowerCase()}`}
                          onClick={() => handlePreviewWorkItem(wi)}
                          disabled={previewLoading}
                        >
                          <WorkItemTypeIcon type={wi.type} />
                          <span>{wi.displayCode}</span>
                        </button>
                      )
                    )}
                  </div>
                )}
              </div>

              <div className="msg-stream">
                {(activeThread.messages || []).map((m) => {
                  const isMine = Number(m.senderId) === Number(user?.id);
                  return (
                    <article key={m.id} className={`msg-bubble-card ${isMine ? 'is-mine' : ''}`}>
                      <header className="msg-bubble-header">
                        <div className="msg-bubble-sender-wrap">
                          <span className="msg-bubble-avatar">{getInitials(m.senderName, m.senderUsername)}</span>
                          <div>
                            <strong className="msg-bubble-sender">{m.senderName || m.senderUsername}</strong>
                            <span className="msg-bubble-username">@{m.senderUsername}</span>
                          </div>
                        </div>
                        <span className="msg-bubble-time">{formatMessageTime(m.createdAt)}</span>
                      </header>

                      {m.decryptFailed ? (
                        <div className="msg-decrypt-warning">
                          <IconAlert width={14} height={14} />
                          <span>{m.body}</span>
                        </div>
                      ) : (
                        <SafeMessageBody
                          body={m.body}
                          linkedWorkItems={m.linkedWorkItems || []}
                          mentionedUsers={m.mentionedUsers || []}
                          mentionedTags={m.mentionedTags || []}
                          onPreviewWorkItem={handlePreviewWorkItem}
                        />
                      )}
                      {Array.isArray(m.mentionedTags) && m.mentionedTags.length > 0 && (
                        <div className="msg-bubble-tags">
                          <TagBadges tags={m.mentionedTags} max={6} compact prefixAt />
                        </div>
                      )}
                    </article>
                  );
                })}
                <div ref={threadEndRef} />
              </div>

              <form className="msg-reply-box" onSubmit={handleSendReply}>
                {replyError && (
                  <div className="msg-banner-error">
                    <IconAlert width={14} height={14} />
                    <span>{replyError}</span>
                  </div>
                )}
                {replyMentionTags.length > 0 && (
                  <div className="msg-selected-tags-row">
                    <span className="msg-part-label">Etiket Grupları:</span>
                    {replyMentionTags.map((tg) => (
                      <span key={tg.id} className="msg-chip" style={{ borderColor: tg.color || '#0078D4' }}>
                        <span>@{tg.name} ({tg.memberCount} kişi)</span>
                        <button
                          type="button"
                          className="msg-chip-remove"
                          aria-label={`${tg.name} kaldır`}
                          onClick={() => setReplyMentionTags((prev) => prev.filter((x) => x.id !== tg.id))}
                        >
                          <IconClose width={12} height={12} />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                <MentionAwareTextarea
                  id="msg-reply-input"
                  value={replyText}
                  onChange={setReplyText}
                  rows={3}
                  disabled={isReplying}
                  ariaLabel="Yanıt metni"
                  placeholder="Yanıtınızı yazın... (@ ile kişi/unvan grubu, # ile iş öğesi etiketleyin)"
                  onSelectMentionUser={(u) =>
                    setReplyMentionIds((prev) => (prev.includes(u.id) ? prev : [...prev, u.id]))
                  }
                  onSelectMentionTag={(tg) =>
                    setReplyMentionTags((prev) => (prev.some((x) => x.id === tg.id) ? prev : [...prev, tg]))
                  }
                  onSelectMentionDept={(d) =>
                    setReplyMentionDepts((prev) => (prev.some((x) => x.id === d.id) ? prev : [...prev, d]))
                  }
                  onSelectMentionRole={(r) =>
                    setReplyMentionRoles((prev) => (prev.some((x) => x.id === r.id) ? prev : [...prev, r]))
                  }
                  onSelectWorkItem={(wi) =>
                    setReplyWorkItemIds((prev) => (prev.includes(wi.id) ? prev : [...prev, wi.id]))
                  }
                  onSubmitShortcut={handleSendReply}
                />
                <div className="msg-reply-actions">
                  <span className="msg-hint">
                    <code>@kullanici</code> veya <code>@Unvan</code> otomatik CC ekler · <code>#Story-1</code> önizleme bağlantısı oluşturur
                  </span>
                  <div className="msg-reply-right">
                    <span className="msg-char-count">
                      {replyText.length}/{MESSAGE_BODY_MAX}
                    </span>
                    <button type="submit" className="msg-btn-send" disabled={isReplying || !replyText.trim()}>
                      <IconSend width={14} height={14} />
                      <span>{isReplying ? 'Gönderiliyor...' : 'Yanıtla'}</span>
                    </button>
                  </div>
                </div>
              </form>
            </>
          )}
        </section>
      </div>

      {/* YENİ MESAJ MODALI */}
      {isComposeOpen && (
        <div
          className="msg-modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !isSending) setIsComposeOpen(false);
          }}
        >
          <div className="msg-modal" role="dialog" aria-modal="true" aria-labelledby="compose-modal-title">
            <div className="msg-modal-header">
              <div className="msg-modal-title-wrap">
                <h2 id="compose-modal-title">Yeni Mesaj</h2>
                <span className="msg-aes-badge">
                  <IconLock width={11} height={11} />
                  <span>AES-256 Şifreli</span>
                </span>
              </div>
              <button
                type="button"
                className="msg-modal-close"
                aria-label="Kapat"
                disabled={isSending}
                onClick={() => setIsComposeOpen(false)}
              >
                <IconClose width={18} height={18} />
              </button>
            </div>

            <form className="msg-modal-form" onSubmit={handleSendNewThread}>
              {composeError && (
                <div className="msg-banner-error">
                  <IconAlert width={14} height={14} />
                  <span>{composeError}</span>
                </div>
              )}

              <RecipientPicker
                label="Kime (To)"
                inputId="compose-to-input"
                selectedUsers={toUsers}
                excludeIds={ccUsers.map((u) => u.id)}
                onAdd={(u) => setToUsers((prev) => [...prev, u])}
                onRemove={(id) => setToUsers((prev) => prev.filter((u) => u.id !== id))}
              />

              <RecipientPicker
                label="Bilgi (CC)"
                inputId="compose-cc-input"
                selectedUsers={ccUsers}
                excludeIds={toUsers.map((u) => u.id)}
                onAdd={(u) => setCcUsers((prev) => [...prev, u])}
                onRemove={(id) => setCcUsers((prev) => prev.filter((u) => u.id !== id))}
              />

              <div className="msg-field">
                <label htmlFor="compose-subject" className="msg-field-label">
                  Konu Başlığı
                </label>
                <input
                  id="compose-subject"
                  type="text"
                  className="msg-input"
                  value={composeSubject}
                  onChange={(e) => setComposeSubject(e.target.value)}
                  maxLength={MESSAGE_SUBJECT_MAX}
                  disabled={isSending}
                  placeholder="Örn: Q4 Yayın Kontrol Listesi Onayı"
                />
                <span className="msg-char-count msg-char-inline">
                  {composeSubject.length}/{MESSAGE_SUBJECT_MAX}
                </span>
              </div>

              <div className="msg-field">
                <label htmlFor="compose-body" className="msg-field-label">
                  Mesaj İçeriği
                </label>
                {composeMentionTags.length > 0 && (
                  <div className="msg-selected-tags-row">
                    <span className="msg-part-label">Etiket Grupları (Dahil Edilecek):</span>
                    {composeMentionTags.map((tg) => (
                      <span key={tg.id} className="msg-chip" style={{ borderColor: tg.color || '#0078D4' }}>
                        <span>@{tg.name} ({tg.memberCount} kişi)</span>
                        <button
                          type="button"
                          className="msg-chip-remove"
                          aria-label={`${tg.name} kaldır`}
                          onClick={() => setComposeMentionTags((prev) => prev.filter((x) => x.id !== tg.id))}
                        >
                          <IconClose width={12} height={12} />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                <MentionAwareTextarea
                  id="compose-body"
                  value={composeBody}
                  onChange={setComposeBody}
                  rows={7}
                  disabled={isSending}
                  ariaLabel="Yeni mesaj içeriği"
                  placeholder="Mesajınızı yazın... (@kullanici, @Backend veya #Story-1 referanslarını kullanabilirsiniz)"
                  onSelectMentionUser={(u) =>
                    setComposeMentionIds((prev) => (prev.includes(u.id) ? prev : [...prev, u.id]))
                  }
                  onSelectMentionTag={(tg) =>
                    setComposeMentionTags((prev) => (prev.some((x) => x.id === tg.id) ? prev : [...prev, tg]))
                  }
                  onSelectMentionDept={(d) =>
                    setComposeMentionDepts((prev) => (prev.some((x) => x.id === d.id) ? prev : [...prev, d]))
                  }
                  onSelectMentionRole={(r) =>
                    setComposeMentionRoles((prev) => (prev.some((x) => x.id === r.id) ? prev : [...prev, r]))
                  }
                  onSelectWorkItem={(wi) =>
                    setComposeWorkItemIds((prev) => (prev.includes(wi.id) ? prev : [...prev, wi.id]))
                  }
                  onSubmitShortcut={handleSendNewThread}
                />
                <span className="msg-char-count msg-char-inline">
                  {composeBody.length}/{MESSAGE_BODY_MAX}
                </span>
              </div>

              <div className="msg-modal-footer">
                <button
                  type="button"
                  className="msg-btn-cancel"
                  disabled={isSending}
                  onClick={() => setIsComposeOpen(false)}
                >
                  Vazgeç
                </button>
                <button type="submit" className="msg-btn-send" disabled={isSending}>
                  <IconSend width={14} height={14} />
                  <span>{isSending ? 'Şifrelenip Gönderiliyor...' : 'Gönder'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* SALT-OKUNUR WORK ITEM ÖNİZLEME ÇEKMECESİ */}
      <WorkItemDrawer
        isOpen={Boolean(previewItem)}
        item={previewItem}
        sprints={previewSprints}
        allWorkItems={previewItem ? [previewItem] : []}
        isReadOnly={true}
        previewMode={true}
        onClose={() => setPreviewItem(null)}
        onSave={() => {}}
        onSelectItem={() => {}}
        onPreviewItem={() => {}}
        onUpdateStatus={() => {}}
      />
    </div>
  );
}
