import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { notificationsApi, messagesApi, auditApi } from '../services/api';
import {
  IconUsers,
  IconLogOut,
  IconLayers,
  IconBuilding,
  IconBell,
  IconCheck,
  IconCheckCheck,
  IconAlert,
  IconLink,
  IconMail,
  IconHistory,
} from './Icons';
import './Navbar.css';

const ROLE_DISPLAY = {
  Patron: 'Patron (Admin)',
  Leader: 'Takım Lideri',
  Member: 'Ekip Üyesi',
};

function getInitials(fullName, username) {
  const source = (fullName || username || 'U').trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

function formatNotificationTime(dateStr) {
  if (!dateStr) return '';
  try {
    const normalized = String(dateStr).includes('T') ? dateStr : `${String(dateStr).replace(' ', 'T')}Z`;
    const d = new Date(normalized);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString('tr-TR', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export default function Navbar() {
  const { user, isPatron, isAdminOrLeader, logout } = useAuth();
  const location = useLocation();

  const [isNotifOpen, setIsNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifLoading, setNotifLoading] = useState(false);
  const [notifError, setNotifError] = useState(null);
  const [msgUnreadCount, setMsgUnreadCount] = useState(0);
  const [auditUnreadCount, setAuditUnreadCount] = useState(0);
  const notifWrapperRef = useRef(null);

  const loadNotifications = useCallback(async (silent = false) => {
    if (!user?.id) return;
    if (!silent) setNotifLoading(true);
    try {
      const data = await notificationsApi.getAll();
      setNotifications(Array.isArray(data?.items) ? data.items : []);
      setUnreadCount(Number(data?.unreadCount ?? 0));
      setNotifError(null);
    } catch (err) {
      if (!silent) {
        setNotifError(err?.message || 'Bildirimler alınamadı.');
      }
    } finally {
      if (!silent) setNotifLoading(false);
    }
  }, [user?.id]);

  const loadUnreadMessages = useCallback(async () => {
    if (!user?.id) return;
    try {
      const counts = await messagesApi.getUnreadCount();
      setMsgUnreadCount(Number(counts?.total ?? 0));
    } catch {
      // silent background sync
    }
  }, [user?.id]);

  const loadUnreadAudit = useCallback(async () => {
    if (!user?.id || !isPatron) return;
    try {
      const data = await auditApi.getChanges('leader', 1);
      setAuditUnreadCount(Number(data?.unreadLeaderCount ?? 0));
    } catch {
      // silent background sync
    }
  }, [user?.id, isPatron]);

  useEffect(() => {
    loadNotifications(true);
    loadUnreadMessages();
    loadUnreadAudit();
    const interval = setInterval(() => {
      loadNotifications(true);
      loadUnreadMessages();
      loadUnreadAudit();
    }, 60000);
    return () => clearInterval(interval);
  }, [loadNotifications, loadUnreadMessages, loadUnreadAudit, location.pathname]);

  useEffect(() => {
    const onMessagesUpdated = (e) => {
      const nextTotal = e?.detail?.total;
      if (typeof nextTotal === 'number') {
        setMsgUnreadCount(nextTotal);
      } else {
        loadUnreadMessages();
      }
    };
    const onOrgUpdated = () => loadUnreadAudit();
    const onAuditSeen = () => setAuditUnreadCount(0);
    window.addEventListener('ashure:messages-updated', onMessagesUpdated);
    window.addEventListener('ashure:org-updated', onOrgUpdated);
    window.addEventListener('ashure:audit-seen', onAuditSeen);
    return () => {
      window.removeEventListener('ashure:messages-updated', onMessagesUpdated);
      window.removeEventListener('ashure:org-updated', onOrgUpdated);
      window.removeEventListener('ashure:audit-seen', onAuditSeen);
    };
  }, [loadUnreadMessages, loadUnreadAudit]);

  useEffect(() => {
    if (!isNotifOpen) return undefined;
    const handleOutsideClick = (e) => {
      if (notifWrapperRef.current && !notifWrapperRef.current.contains(e.target)) {
        setIsNotifOpen(false);
      }
    };
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setIsNotifOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isNotifOpen]);

  const handleToggleNotif = () => {
    const next = !isNotifOpen;
    setIsNotifOpen(next);
    if (next) {
      loadNotifications(false);
    }
  };

  const handleMarkRead = async (notifId) => {
    try {
      const res = await notificationsApi.markRead(notifId);
      setNotifications((prev) => prev.map((n) => (n.id === notifId ? { ...n, isRead: true } : n)));
      setUnreadCount(Number(res?.unreadCount ?? 0));
    } catch {
      setNotifError('Bildirim güncellenemedi.');
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await notificationsApi.markAllRead();
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
      setUnreadCount(0);
    } catch {
      setNotifError('Bildirimler güncellenemedi.');
    }
  };

  const roleLabel = ROLE_DISPLAY[user?.role] || user?.role || '';
  const subLabel = user?.teamName ? `${roleLabel} · ${user.teamName}` : roleLabel;

  return (
    <header className="navbar">
      <div className="navbar-container">
        {/* Sol: Logo ve Navigasyon */}
        <div className="navbar-left">
          <Link to="/" className="navbar-brand">
            <div className="brand-icon">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                <rect x="3" y="3" width="8" height="8" rx="2" fill="#FFFFFF" />
                <rect x="13" y="3" width="8" height="8" rx="2" fill="#E0F2FE" fillOpacity="0.85" />
                <rect x="3" y="13" width="8" height="8" rx="2" fill="#7DD3FC" fillOpacity="0.85" />
                <rect x="13" y="13" width="8" height="8" rx="2" fill="#38BDF8" />
              </svg>
            </div>
            <span className="brand-name">ASHURE</span>
            {user?.organizationName ? (
              <span className="brand-tag brand-tag--org" title={user.organizationName}>
                <IconBuilding width={12} height={12} />
                <span>{user.organizationName}</span>
              </span>
            ) : (
              <span className="brand-tag">DevOps Workspace</span>
            )}
          </Link>

          <nav className="navbar-links" aria-label="Ana navigasyon">
            <Link
              to="/"
              className={`navbar-link ${location.pathname === '/' || location.pathname.startsWith('/teams/') ? 'active' : ''}`}
            >
              <IconLayers width={15} height={15} />
              <span>Ekipler</span>
            </Link>

            <Link
              to="/messages"
              className={`navbar-link navbar-link--messages ${location.pathname.startsWith('/messages') ? 'active' : ''}`}
            >
              <IconMail width={15} height={15} />
              <span>Mesajlar</span>
              {msgUnreadCount > 0 && (
                <span className="nav-unread-badge" aria-label={`${msgUnreadCount} okunmamış mesaj`}>
                  {msgUnreadCount > 99 ? '99+' : msgUnreadCount}
                </span>
              )}
            </Link>

            {isAdminOrLeader && (
              <Link
                to="/users"
                className={`navbar-link ${location.pathname === '/users' && !location.search.includes('tab=changes') ? 'active' : ''}`}
              >
                <IconUsers width={15} height={15} />
                <span>Kullanıcı Yönetimi</span>
              </Link>
            )}

            {isPatron && (
              <Link
                to="/users?tab=changes"
                className={`navbar-link ${location.pathname === '/users' && location.search.includes('tab=changes') ? 'active' : ''}`}
              >
                <IconHistory width={15} height={15} />
                <span>Değişiklik Geçmişi</span>
                {auditUnreadCount > 0 && (
                  <span
                    className="nav-unread-badge"
                    style={{ fontVariantNumeric: 'tabular-nums' }}
                    aria-label={`${auditUnreadCount} okunmamış lider değişikliği`}
                  >
                    {auditUnreadCount > 99 ? '99+' : auditUnreadCount}
                  </span>
                )}
              </Link>
            )}
          </nav>
        </div>

        {/* Sağ: Bildirimler, Aktif Kullanıcı ve Çıkış */}
        <div className="navbar-user">
          <div className="notif-wrapper" ref={notifWrapperRef}>
            <button
              type="button"
              className={`notif-btn ${isNotifOpen ? 'open' : ''}`}
              onClick={handleToggleNotif}
              aria-label="Bildirimler"
              aria-expanded={isNotifOpen}
              aria-haspopup="menu"
              title="Bildirimler"
            >
              <IconBell width={18} height={18} />
              {unreadCount > 0 && (
                <span className="notif-badge">{unreadCount > 99 ? '99+' : unreadCount}</span>
              )}
            </button>

            {isNotifOpen && (
              <div className="notif-dropdown" role="menu" aria-label="Bildirim paneli">
                <div className="notif-dropdown-header">
                  <span className="notif-dropdown-title">Bildirimler</span>
                  {unreadCount > 0 && (
                    <button type="button" className="notif-mark-all" onClick={handleMarkAllRead}>
                      <IconCheckCheck width={14} height={14} />
                      <span>Tümünü Okundu Yap</span>
                    </button>
                  )}
                </div>

                {notifError && <div className="notif-error">{notifError}</div>}

                <div className="notif-list">
                  {notifLoading && notifications.length === 0 ? (
                    <div className="notif-empty">Yükleniyor...</div>
                  ) : notifications.length === 0 ? (
                    <div className="notif-empty">Okunmamış veya geçmiş bildiriminiz bulunmuyor.</div>
                  ) : (
                    notifications.map((n) => {
                      const isWarning = n.type === 'LowProgressWarning';
                      const isDep = n.type === 'DependencyCreated' || n.type === 'DependencyResolved';
                      const isMsgMention = n.type === 'MessageMention';
                      return (
                        <div
                          key={n.id}
                          className={`notif-item ${n.isRead ? 'read' : 'unread'}`}
                          role="menuitem"
                        >
                          <div className={`notif-item-icon ${isWarning ? 'warning' : isDep || isMsgMention ? 'dep' : 'info'}`}>
                            {isWarning ? (
                              <IconAlert width={15} height={15} />
                            ) : isDep ? (
                              <IconLink width={15} height={15} />
                            ) : isMsgMention ? (
                              <IconMail width={15} height={15} />
                            ) : (
                              <IconBell width={15} height={15} />
                            )}
                          </div>
                          <div className="notif-item-body">
                            <div className="notif-item-title-row">
                              <span className="notif-item-title">{n.title}</span>
                              {!n.isRead && (
                                <button
                                  type="button"
                                  className="notif-mark-single"
                                  onClick={() => handleMarkRead(n.id)}
                                  title="Okundu işaretle"
                                >
                                  <IconCheck width={13} height={13} />
                                </button>
                              )}
                            </div>
                            <p className="notif-item-message">{n.message}</p>
                            <span className="notif-item-time">{formatNotificationTime(n.createdAt)}</span>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="user-info">
            <span className="user-name">{user?.fullName || user?.username}</span>
            <span className="user-role">{subLabel}</span>
          </div>
          <div className="user-avatar" title={user?.fullName || user?.username}>
            <span>{getInitials(user?.fullName, user?.username)}</span>
          </div>
          <button type="button" className="btn-logout" onClick={logout} title="Oturumu kapat">
            <IconLogOut width={14} height={14} />
            <span>Çıkış Yap</span>
          </button>
        </div>
      </div>
    </header>
  );
}

