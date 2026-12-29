import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { createPortal } from 'react-dom';
import { useAuth } from '../context/AuthContext';
import { notificationsApi, messagesApi, auditApi } from '../services/api';
import PortalTooltip from './PortalTooltip';
import CommandPalette from './CommandPalette';
import {
  IconHome,
  IconLayers,
  IconLink,
  IconMail,
  IconUsers,
  IconBuilding,
  IconGitBranch,
  IconHistory,
  IconSettings,
  IconUser,
  IconLogOut,
  IconBell,
  IconPlus,
  IconSearch,
  IconCheck,
  IconCheckCheck,
  IconAlert,
  IconPanelLeftClose,
  IconPanelLeftOpen,
  IconChevronDown,
  IconChevronRight,
  IconMenu,
  IconClose,
  IconCrown,
} from './Icons';
import './AppShell.css';

const SIDEBAR_STORAGE_KEY = 'ashure_sidebar_collapsed';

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

export default function AppShell({ children }) {
  const {
    user,
    isPatron,
    isAdminOrLeader,
    canManageUsers,
    canViewSubordinateAudit,
    hierarchyLevel,
    roleName,
    companyTypeLabel,
    logout,
  } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(SIDEBAR_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [mobileOpen, setMobileOpen] = useState(false);
  const [orgExpanded, setOrgExpanded] = useState(true);
  const [cmdOpen, setCmdOpen] = useState(false);

  const [isNotifOpen, setIsNotifOpen] = useState(false);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [isAvatarOpen, setIsAvatarOpen] = useState(false);
  const [popoverCoords, setPopoverCoords] = useState({ top: 56, right: 16 });

  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifLoading, setNotifLoading] = useState(false);
  const [notifError, setNotifError] = useState(null);
  const [msgUnreadCount, setMsgUnreadCount] = useState(0);
  const [auditUnreadCount, setAuditUnreadCount] = useState(0);

  const notifBtnRef = useRef(null);
  const createBtnRef = useRef(null);
  const avatarBtnRef = useRef(null);
  const activePopoverRef = useRef(null);

  const toggleCollapsed = useCallback(() => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  // Keyboard shortcuts: Ctrl+B / Cmd+B (sidebar toggle), Ctrl+K / Cmd+K (command palette)
  useEffect(() => {
    const onKey = (e) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'b') {
        const tag = (e.target?.tagName || '').toLowerCase();
        if (tag === 'input' || tag === 'textarea' || e.target?.isContentEditable) return;
        e.preventDefault();
        toggleCollapsed();
      } else if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggleCollapsed]);

  // Close mobile drawer on route change
  useEffect(() => {
    setMobileOpen(false);
    setIsNotifOpen(false);
    setIsCreateOpen(false);
    setIsAvatarOpen(false);
  }, [location.pathname, location.search]);

  // Close mobile drawer automatically when resizing to desktop width or pressing Escape
  useEffect(() => {
    const onResize = () => {
      if (window.innerWidth > 960) {
        setMobileOpen(false);
      }
    };
    const onEsc = (e) => {
      if (e.key === 'Escape') {
        setMobileOpen(false);
      }
    };
    window.addEventListener('resize', onResize);
    if (mobileOpen) {
      document.addEventListener('keydown', onEsc);
    }
    return () => {
      window.removeEventListener('resize', onResize);
      document.removeEventListener('keydown', onEsc);
    };
  }, [mobileOpen]);

  const loadNotifications = useCallback(async (silent = false) => {
    if (!user?.id) return;
    if (!silent) setNotifLoading(true);
    try {
      const data = await notificationsApi.getAll();
      setNotifications(Array.isArray(data?.items) ? data.items : []);
      setUnreadCount(Number(data?.unreadCount ?? 0));
      setNotifError(null);
    } catch (err) {
      if (!silent) setNotifError(err?.message || 'Bildirimler alınamadı.');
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
      // silent
    }
  }, [user?.id]);

  const loadUnreadAudit = useCallback(async () => {
    if (!user?.id || (!isPatron && !canViewSubordinateAudit)) return;
    try {
      const data = await auditApi.getChanges('leader', 1);
      setAuditUnreadCount(Number(data?.unreadLeaderCount ?? 0));
    } catch {
      // silent
    }
  }, [user?.id, isPatron, canViewSubordinateAudit]);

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
      if (typeof e?.detail?.total === 'number') setMsgUnreadCount(e.detail.total);
      else loadUnreadMessages();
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

  // Close popovers on outside click / Escape
  useEffect(() => {
    if (!isNotifOpen && !isCreateOpen && !isAvatarOpen) return undefined;
    const onDown = (e) => {
      if (activePopoverRef.current?.contains(e.target)) return;
      if (notifBtnRef.current?.contains(e.target)) return;
      if (createBtnRef.current?.contains(e.target)) return;
      if (avatarBtnRef.current?.contains(e.target)) return;
      setIsNotifOpen(false);
      setIsCreateOpen(false);
      setIsAvatarOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setIsNotifOpen(false);
        setIsCreateOpen(false);
        setIsAvatarOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [isNotifOpen, isCreateOpen, isAvatarOpen]);

  const openAnchoredPopover = (btnRef, setter, isOpen) => {
    setIsNotifOpen(false);
    setIsCreateOpen(false);
    setIsAvatarOpen(false);
    if (!isOpen && btnRef.current) {
      const rect = btnRef.current.getBoundingClientRect();
      setPopoverCoords({
        top: rect.bottom + 8,
        right: Math.max(8, window.innerWidth - rect.right),
      });
      setter(true);
      return true;
    }
    return false;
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

  const breadcrumbs = useMemo(() => {
    const p = location.pathname;
    const sp = new URLSearchParams(location.search);
    if (p === '/overview') return [{ label: 'Çalışma Alanı', to: '/' }, { label: 'Genel Bakış' }];
    if (p === '/') return [{ label: 'Çalışma Alanı', to: '/' }, { label: 'Ekipler' }];
    if (p.startsWith('/teams/')) {
      const tab = sp.get('tab');
      const tabLabel =
        tab === 'dependencies' ? 'Bağımlılıklar'
        : tab === 'members' ? 'Ekip & Şeffaflık'
        : tab === 'org' ? 'Tüm Ekipler'
        : tab === 'sprint' ? 'Sprint'
        : 'İşler & Sprint';
      return [{ label: 'Ekipler', to: '/' }, { label: tabLabel }];
    }
    if (p.startsWith('/messages')) return [{ label: 'Çalışma Alanı', to: '/' }, { label: 'Mesajlar' }];
    if (p.startsWith('/org-chart')) return [{ label: 'Organizasyon' }, { label: 'Organizasyon Şeması' }];
    if (p.startsWith('/settings')) return [{ label: 'Yönetim' }, { label: 'Şirket Ayarları' }];
    if (p.startsWith('/profile')) return [{ label: 'Hesap' }, { label: 'Profilim' }];
    if (p.startsWith('/users')) {
      const tab = sp.get('tab');
      const label =
        tab === 'changes' ? 'Denetim Kayıtları'
        : tab === 'departments' ? 'Departmanlar'
        : tab === 'pending' ? 'Bekleyen Hesaplar'
        : 'Çalışanlar & Departmanlar';
      return [{ label: 'Organizasyon' }, { label }];
    }
    return [{ label: 'ASHURE' }];
  }, [location.pathname, location.search]);

  const defaultTeamId = user?.teamId || null;

  const isNavActive = (path, matchFn) => {
    if (matchFn) return matchFn(location.pathname, location.search);
    return location.pathname === path;
  };

  const isSidebarCollapsedView = collapsed && !mobileOpen;

  const navLinkItem = ({ to, label, icon, badge = 0, active, sublabel }) => {
    const content = (
      <Link
        to={to}
        className={`shell-nav-link ${active ? 'active' : ''}`}
        aria-current={active ? 'page' : undefined}
        onClick={() => setMobileOpen(false)}
      >
        <span className="shell-nav-icon">{icon}</span>
        {!isSidebarCollapsedView && <span className="shell-nav-label">{label}</span>}
        {badge > 0 && (
          <span className={`shell-nav-badge tabular-nums ${isSidebarCollapsedView ? 'compact' : ''}`}>
            {badge > 99 ? '99+' : badge}
          </span>
        )}
      </Link>
    );
    if (isSidebarCollapsedView) {
      return (
        <PortalTooltip label={label} sublabel={sublabel} side="right" className="shell-tooltip-full">
          {content}
        </PortalTooltip>
      );
    }
    return content;
  };

  const createActions = [
    ...(defaultTeamId
      ? [
          {
            key: 'wi',
            label: 'İş Öğesi',
            icon: <IconLayers width={15} height={15} />,
            onClick: () => navigate(`/teams/${defaultTeamId}?action=create-workitem`),
          },
          {
            key: 'dep',
            label: 'Bağımlılık',
            icon: <IconLink width={15} height={15} />,
            onClick: () => navigate(`/teams/${defaultTeamId}?tab=dependencies`),
          },
        ]
      : []),
    {
      key: 'msg',
      label: 'Mesaj',
      icon: <IconMail width={15} height={15} />,
      onClick: () => navigate('/messages?compose=1'),
    },
    ...(canManageUsers
      ? [
          {
            key: 'user',
            label: 'Çalışan',
            icon: <IconUsers width={15} height={15} />,
            onClick: () => navigate('/users?action=create-user'),
          },
        ]
      : []),
    ...(isPatron
      ? [
          {
            key: 'team',
            label: 'Ekip',
            icon: <IconLayers width={15} height={15} />,
            onClick: () => navigate('/?action=create-team'),
          },
          {
            key: 'dept',
            label: 'Departman',
            icon: <IconBuilding width={15} height={15} />,
            onClick: () => navigate('/settings?tab=departments'),
          },
        ]
      : []),
  ];

  return (
    <div className="app">
      {/* Mobile backdrop */}
      {mobileOpen && (
        <div
          className="shell-mobile-backdrop"
          onClick={() => setMobileOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Collapsible Sidebar */}
      <aside
        className={`shell-sidebar ${isSidebarCollapsedView ? 'collapsed' : 'expanded'} ${mobileOpen ? 'mobile-open' : ''}`}
        aria-label="Ana menü"
      >
        <div className="shell-brand-area">
          {isSidebarCollapsedView ? (
            <PortalTooltip label="Menüyü Genişlet" sublabel="Ctrl+B" side="right" className="shell-tooltip-full">
              <button
                type="button"
                className="shell-brand shell-brand-btn"
                onClick={toggleCollapsed}
                aria-label="Yan menüyü aç"
              >
                <div className="shell-brand-logo">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                    <rect x="3" y="3" width="8" height="8" rx="2" fill="#FFFFFF" />
                    <rect x="13" y="3" width="8" height="8" rx="2" fill="#E0F2FE" fillOpacity="0.88" />
                    <rect x="3" y="13" width="8" height="8" rx="2" fill="#7DD3FC" fillOpacity="0.88" />
                    <rect x="13" y="13" width="8" height="8" rx="2" fill="#38BDF8" />
                  </svg>
                </div>
              </button>
            </PortalTooltip>
          ) : (
            <Link to="/" className="shell-brand" onClick={() => setMobileOpen(false)}>
              <div className="shell-brand-logo">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                  <rect x="3" y="3" width="8" height="8" rx="2" fill="#FFFFFF" />
                  <rect x="13" y="3" width="8" height="8" rx="2" fill="#E0F2FE" fillOpacity="0.88" />
                  <rect x="3" y="13" width="8" height="8" rx="2" fill="#7DD3FC" fillOpacity="0.88" />
                  <rect x="13" y="13" width="8" height="8" rx="2" fill="#38BDF8" />
                </svg>
              </div>
              <div className="shell-brand-meta">
                <span className="shell-brand-name">ASHURE</span>
                <span className="shell-brand-org" title={`${user?.organizationName || ''} · ${companyTypeLabel}`}>
                  {user?.organizationName || 'Kurumsal Alan'}
                </span>
              </div>
            </Link>
          )}

          {mobileOpen && (
            <button
              type="button"
              className="icon-btn shell-mobile-close"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setMobileOpen(false);
              }}
              aria-label="Menüyü kapat"
            >
              <IconClose width={18} height={18} />
            </button>
          )}
        </div>

        <nav className="shell-nav">
          {/* Group 1: Çalışma Alanı */}
          <div className="shell-nav-group">
            {!isSidebarCollapsedView && <span className="shell-nav-heading">Çalışma Alanı</span>}
            {navLinkItem({
              to: '/overview',
              label: 'Genel Bakış',
              icon: <IconHome width={18} height={18} />,
              active: isNavActive('/overview'),
            })}
            {navLinkItem({
              to: defaultTeamId ? `/teams/${defaultTeamId}` : '/',
              label: 'İşler & Sprint',
              icon: <IconLayers width={18} height={18} />,
              active: isNavActive('/', (p, s) => (p === '/' || (p.startsWith('/teams/') && !s.includes('tab=dependencies') && !s.includes('tab=members') && !s.includes('tab=org')))),
            })}
            {navLinkItem({
              to: defaultTeamId ? `/teams/${defaultTeamId}?tab=dependencies` : '/',
              label: 'Bağımlılıklar',
              icon: <IconLink width={18} height={18} />,
              active: location.pathname.startsWith('/teams/') && location.search.includes('tab=dependencies'),
            })}
            {navLinkItem({
              to: '/messages',
              label: 'Mesajlar',
              icon: <IconMail width={18} height={18} />,
              badge: msgUnreadCount,
              active: location.pathname.startsWith('/messages'),
            })}
          </div>

          <div className="shell-nav-sep" />

          {/* Group 2: Organizasyon */}
          <div className="shell-nav-group">
            {!isSidebarCollapsedView && (
              <button
                type="button"
                className="shell-nav-accordion-btn"
                onClick={() => setOrgExpanded((v) => !v)}
                aria-expanded={orgExpanded}
              >
                <span>Organizasyon</span>
                {orgExpanded ? <IconChevronDown width={13} height={13} /> : <IconChevronRight width={13} height={13} />}
              </button>
            )}
            {(orgExpanded || isSidebarCollapsedView) && (
              <>
                {navLinkItem({
                  to: '/',
                  label: 'Ekipler & Şeffaflık',
                  icon: <IconBuilding width={18} height={18} />,
                  active: location.pathname === '/' || (location.pathname.startsWith('/teams/') && (location.search.includes('tab=members') || location.search.includes('tab=org'))),
                })}
                {navLinkItem({
                  to: '/org-chart',
                  label: 'Organizasyon Şeması',
                  icon: <IconGitBranch width={18} height={18} />,
                  active: location.pathname.startsWith('/org-chart'),
                })}
                {(isAdminOrLeader || canManageUsers) &&
                  navLinkItem({
                    to: '/users',
                    label: 'Çalışanlar & Dept.',
                    icon: <IconUsers width={18} height={18} />,
                    active: location.pathname === '/users' && !location.search.includes('tab=changes'),
                  })}
                {(isPatron || canViewSubordinateAudit) &&
                  navLinkItem({
                    to: '/users?tab=changes',
                    label: 'Denetim Kayıtları',
                    icon: <IconHistory width={18} height={18} />,
                    badge: auditUnreadCount,
                    active: location.pathname === '/users' && location.search.includes('tab=changes'),
                  })}
              </>
            )}
          </div>
        </nav>

        {/* Bottom Pinned */}
        <div className="shell-sidebar-footer">
          {isPatron &&
            navLinkItem({
              to: '/settings',
              label: 'Şirket Ayarları',
              icon: <IconSettings width={18} height={18} />,
              active: location.pathname.startsWith('/settings'),
            })}
          {navLinkItem({
            to: '/profile',
            label: 'Profil & Oturum',
            icon: <IconUser width={18} height={18} />,
            active: location.pathname.startsWith('/profile'),
          })}

          <div className="shell-collapse-row">
            <PortalTooltip
              label={collapsed ? 'Menüyü Genişlet' : 'Menüyü Daralt'}
              sublabel="Ctrl+B"
              side="right"
              disabled={!isSidebarCollapsedView}
              className="shell-tooltip-full"
            >
              <button
                type="button"
                className="shell-collapse-btn"
                onClick={toggleCollapsed}
                aria-label={collapsed ? 'Menüyü genişlet' : 'Menüyü daralt'}
              >
                {collapsed ? <IconPanelLeftOpen width={17} height={17} /> : <IconPanelLeftClose width={17} height={17} />}
                {!isSidebarCollapsedView && <span>Daralt</span>}
              </button>
            </PortalTooltip>
          </div>
        </div>
      </aside>

      {/* Main Column */}
      <div className={`app-body ${collapsed ? 'app-body--collapsed' : 'app-body--expanded'}`}>
        {/* Slim Top Bar (56px) */}
        <header className="shell-topbar">
          <div className="shell-topbar-left">
            <button
              type="button"
              className="icon-btn shell-mobile-menu-btn"
              onClick={() => setMobileOpen(true)}
              aria-label="Menüyü aç"
            >
              <IconMenu width={19} height={19} />
            </button>

            <nav className="shell-breadcrumb" aria-label="Sayfa yolu">
              {breadcrumbs.map((b, i) => (
                <React.Fragment key={`${b.label}-${i}`}>
                  {i > 0 && <IconChevronRight width={13} height={13} className="shell-bc-sep" />}
                  {b.to && i < breadcrumbs.length - 1 ? (
                    <Link to={b.to} className="shell-bc-link">{b.label}</Link>
                  ) : (
                    <span className="shell-bc-current">{b.label}</span>
                  )}
                </React.Fragment>
              ))}
            </nav>
          </div>

          <div className="shell-topbar-right">
            {/* Compact Search / Command Palette Trigger */}
            <button
              type="button"
              className="shell-search-btn"
              onClick={() => setCmdOpen(true)}
              aria-label="Hızlı arama (Ctrl+K)"
            >
              <IconSearch width={15} height={15} />
              <span className="shell-search-text">Ara...</span>
              <kbd className="shell-search-kbd">Ctrl+K</kbd>
            </button>

            {/* Single "+" Quick Create */}
            <PortalTooltip label="Hızlı Oluştur" side="bottom" disabled={isCreateOpen}>
              <button
                ref={createBtnRef}
                type="button"
                className={`shell-create-btn ${isCreateOpen ? 'open' : ''}`}
                onClick={() => openAnchoredPopover(createBtnRef, setIsCreateOpen, isCreateOpen)}
                aria-label="Hızlı oluştur"
                aria-expanded={isCreateOpen}
              >
                <IconPlus width={17} height={17} />
              </button>
            </PortalTooltip>

            {/* Notifications */}
            <PortalTooltip label="Bildirimler" side="bottom" disabled={isNotifOpen}>
              <button
                ref={notifBtnRef}
                type="button"
                className={`icon-btn shell-notif-btn ${isNotifOpen ? 'open' : ''}`}
                onClick={() => {
                  const opened = openAnchoredPopover(notifBtnRef, setIsNotifOpen, isNotifOpen);
                  if (opened) loadNotifications(false);
                }}
                aria-label="Bildirimler"
                aria-expanded={isNotifOpen}
              >
                <IconBell width={18} height={18} />
                {unreadCount > 0 && (
                  <span className="shell-top-badge tabular-nums">{unreadCount > 99 ? '99+' : unreadCount}</span>
                )}
              </button>
            </PortalTooltip>

            {/* Avatar Dropdown */}
            <button
              ref={avatarBtnRef}
              type="button"
              className={`shell-avatar-btn ${isAvatarOpen ? 'open' : ''}`}
              onClick={() => openAnchoredPopover(avatarBtnRef, setIsAvatarOpen, isAvatarOpen)}
              aria-label="Hesap menüsü"
              aria-expanded={isAvatarOpen}
            >
              <span className="shell-avatar-circle">{getInitials(user?.fullName, user?.username)}</span>
            </button>
          </div>
        </header>

        <main className="main-content page-enter">{children}</main>
      </div>

      {/* Portal Popovers */}
      {isCreateOpen &&
        createPortal(
          <div
            ref={activePopoverRef}
            className="shell-popover shell-create-popover"
            style={{ top: popoverCoords.top, right: popoverCoords.right }}
            role="menu"
          >
            <div className="shell-popover-header">Hızlı Oluştur</div>
            {createActions.map((act) => (
              <button
                key={act.key}
                type="button"
                role="menuitem"
                className="shell-popover-item"
                onClick={() => {
                  setIsCreateOpen(false);
                  act.onClick();
                }}
              >
                <span className="shell-popover-icon">{act.icon}</span>
                <span>{act.label}</span>
              </button>
            ))}
          </div>,
          document.body
        )}

      {isNotifOpen &&
        createPortal(
          <div
            ref={activePopoverRef}
            className="shell-popover shell-notif-popover"
            style={{ top: popoverCoords.top, right: popoverCoords.right }}
            role="menu"
          >
            <div className="shell-notif-header">
              <span>Bildirimler</span>
              {unreadCount > 0 && (
                <button type="button" className="shell-notif-markall" onClick={handleMarkAllRead}>
                  <IconCheckCheck width={14} height={14} />
                  <span>Tümünü Okundu Yap</span>
                </button>
              )}
            </div>
            {notifError && <div className="shell-notif-err">{notifError}</div>}
            <div className="shell-notif-list">
              {notifLoading && notifications.length === 0 ? (
                <div className="shell-notif-empty">Yükleniyor...</div>
              ) : notifications.length === 0 ? (
                <div className="shell-notif-empty">Bildiriminiz bulunmuyor.</div>
              ) : (
                notifications.map((n) => {
                  const isWarning = n.type === 'LowProgressWarning';
                  const isDep = n.type === 'DependencyCreated' || n.type === 'DependencyResolved';
                  const isMsg = n.type === 'MessageMention';
                  return (
                    <div key={n.id} className={`shell-notif-item ${n.isRead ? 'read' : 'unread'}`}>
                      <div className={`shell-notif-ico ${isWarning ? 'warn' : isDep || isMsg ? 'info' : 'neutral'}`}>
                        {isWarning ? <IconAlert width={14} height={14} />
                          : isDep ? <IconLink width={14} height={14} />
                          : isMsg ? <IconMail width={14} height={14} />
                          : <IconBell width={14} height={14} />}
                      </div>
                      <div className="shell-notif-body">
                        <div className="shell-notif-title-row">
                          <span className="shell-notif-title">{n.title}</span>
                          {!n.isRead && (
                            <button type="button" className="shell-notif-check" onClick={() => handleMarkRead(n.id)} title="Okundu işaretle">
                              <IconCheck width={13} height={13} />
                            </button>
                          )}
                        </div>
                        <p className="shell-notif-msg">{n.message}</p>
                        <span className="shell-notif-time">{formatNotificationTime(n.createdAt)}</span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>,
          document.body
        )}

      {isAvatarOpen &&
        createPortal(
          <div
            ref={activePopoverRef}
            className="shell-popover shell-avatar-popover"
            style={{ top: popoverCoords.top, right: popoverCoords.right }}
            role="menu"
          >
            <div className="shell-avatar-head">
              <span className="shell-avatar-name">{user?.fullName || user?.username}</span>
              <span className="shell-avatar-meta">
                {isPatron && <IconCrown width={12} height={12} style={{ color: '#D97706' }} />}
                <span>{roleName}</span>
              </span>
              {user?.organizationName && (
                <span className="shell-avatar-org">{user.organizationName} · {companyTypeLabel}</span>
              )}
            </div>
            <div className="shell-popover-divider" />
            <button
              type="button"
              className="shell-popover-item"
              onClick={() => {
                setIsAvatarOpen(false);
                navigate('/profile');
              }}
            >
              <span className="shell-popover-icon"><IconUser width={15} height={15} /></span>
              <span>Profilim</span>
            </button>
            {isPatron && (
              <button
                type="button"
                className="shell-popover-item"
                onClick={() => {
                  setIsAvatarOpen(false);
                  navigate('/settings');
                }}
              >
                <span className="shell-popover-icon"><IconSettings width={15} height={15} /></span>
                <span>Şirket Ayarları</span>
              </button>
            )}
            <div className="shell-popover-divider" />
            <button
              type="button"
              className="shell-popover-item danger"
              onClick={() => {
                setIsAvatarOpen(false);
                logout();
              }}
            >
              <span className="shell-popover-icon"><IconLogOut width={15} height={15} /></span>
              <span>Çıkış Yap</span>
            </button>
          </div>,
          document.body
        )}

      <CommandPalette open={cmdOpen} onClose={() => setCmdOpen(false)} />
    </div>
  );
}
