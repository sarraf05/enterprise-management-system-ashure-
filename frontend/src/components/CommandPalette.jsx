import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { teamsApi, departmentsApi, usersApi } from '../services/api';
import {
  IconSearch,
  IconHome,
  IconLayers,
  IconMail,
  IconUsers,
  IconBuilding,
  IconGitBranch,
  IconHistory,
  IconSettings,
  IconUser,
  IconArrowRight,
  IconLink,
} from './Icons';
import './CommandPalette.css';

export default function CommandPalette({ open, onClose }) {
  const navigate = useNavigate();
  const { isPatron, canManageUsers, canViewSubordinateAudit } = useAuth();
  const [query, setQuery] = useState('');
  const [teams, setTeams] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [users, setUsers] = useState([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
    setTimeout(() => inputRef.current?.focus(), 20);
    Promise.all([
      teamsApi.getDirectory().catch(() => []),
      departmentsApi.getAll().catch(() => []),
      usersApi.getDirectory().catch(() => []),
    ]).then(([t, d, u]) => {
      setTeams(Array.isArray(t) ? t : []);
      setDepartments(Array.isArray(d) ? d : []);
      setUsers(Array.isArray(u) ? u : []);
    });
  }, [open]);

  const items = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('tr-TR');
    const navItems = [
      { key: 'nav-overview', group: 'Sayfalar', label: 'Genel Bakış', sub: 'Kişisel özet ve KPI', path: '/overview', icon: <IconHome width={15} height={15} /> },
      { key: 'nav-teams', group: 'Sayfalar', label: 'Ekipler & İşler', sub: 'Tüm ekipler ve sprintler', path: '/', icon: <IconLayers width={15} height={15} /> },
      { key: 'nav-messages', group: 'Sayfalar', label: 'Mesajlar', sub: 'AES-256-GCM şifreli kutu', path: '/messages', icon: <IconMail width={15} height={15} /> },
      ...(canManageUsers
        ? [
            { key: 'nav-users', group: 'Organizasyon', label: 'Çalışanlar & Departmanlar', sub: 'Dizin, roller ve bekleyen hesaplar', path: '/users', icon: <IconUsers width={15} height={15} /> },
            { key: 'nav-depts', group: 'Organizasyon', label: 'Departmanlar', sub: 'Departman ağacını yönet', path: '/users?tab=departments', icon: <IconBuilding width={15} height={15} /> },
          ]
        : []),
      { key: 'nav-orgchart', group: 'Organizasyon', label: 'Organizasyon Şeması', sub: 'Hiyerarşi ağacı', path: '/org-chart', icon: <IconGitBranch width={15} height={15} /> },
      ...(isPatron || canViewSubordinateAudit
        ? [{ key: 'nav-audit', group: 'Organizasyon', label: 'Denetim Kayıtları', sub: 'Audit Logs geçmişi', path: '/users?tab=changes', icon: <IconHistory width={15} height={15} /> }]
        : []),
      ...(isPatron
        ? [{ key: 'nav-settings', group: 'Yönetim', label: 'Şirket Ayarları', sub: 'Sektör, departman ve rol hiyerarşisi', path: '/settings', icon: <IconSettings width={15} height={15} /> }]
        : []),
      { key: 'nav-profile', group: 'Hesap', label: 'Profilim & Oturum', sub: 'İletişim ve şifre ayarları', path: '/profile', icon: <IconUser width={15} height={15} /> },
    ];

    const teamItems = teams.map((t) => ({
      key: `team-${t.id}`,
      group: 'Ekipler',
      label: t.name,
      sub: 'Ekip çalışma alanını aç',
      path: `/teams/${t.id}`,
      icon: <IconLayers width={15} height={15} style={{ color: t.iconColor || '#0078D4' }} />,
    }));

    const depShortcutItems = teams.slice(0, 3).map((t) => ({
      key: `team-dep-${t.id}`,
      group: 'Bağımlılıklar',
      label: `${t.name} · Bağımlılıklar`,
      sub: 'Ortak bağımlılık listesi',
      path: `/teams/${t.id}?tab=dependencies`,
      icon: <IconLink width={15} height={15} />,
    }));

    const deptItems = q
      ? departments.map((d) => ({
          key: `dept-${d.id}`,
          group: 'Departmanlar',
          label: d.name,
          sub: d.parentName ? `${d.parentName} altı` : 'Ana departman',
          path: canManageUsers ? '/users?tab=departments' : '/org-chart',
          icon: <IconBuilding width={15} height={15} style={{ color: d.color || '#0078D4' }} />,
        }))
      : [];

    const userItems = q
      ? users.slice(0, 30).map((u) => ({
          key: `user-${u.id}`,
          group: 'Çalışanlar',
          label: u.fullName || u.username,
          sub: u.roleName ? `${u.roleName} · Lv ${u.hierarchyLevel ?? '-'}` : `@${u.username}`,
          path: canManageUsers ? `/users?search=${encodeURIComponent(u.username || '')}` : '/org-chart',
          icon: <IconUser width={15} height={15} />,
        }))
      : [];

    const all = [...navItems, ...teamItems, ...depShortcutItems, ...deptItems, ...userItems];
    if (!q) return all.slice(0, 14);
    return all
      .filter((it) => `${it.label} ${it.sub} ${it.group}`.toLocaleLowerCase('tr-TR').includes(q))
      .slice(0, 16);
  }, [query, teams, departments, users, isPatron, canManageUsers, canViewSubordinateAudit]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => (items.length ? (prev + 1) % items.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) => (items.length ? (prev - 1 + items.length) % items.length : 0));
      } else if (e.key === 'Enter' && items[activeIndex]) {
        e.preventDefault();
        navigate(items[activeIndex].path);
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, items, activeIndex, navigate, onClose]);

  if (!open) return null;

  return createPortal(
    <div className="cmdp-backdrop" onMouseDown={onClose}>
      <div className="cmdp-dialog" role="dialog" aria-modal="true" aria-label="Hızlı arama" onMouseDown={(e) => e.stopPropagation()}>
        <div className="cmdp-input-row">
          <IconSearch width={17} height={17} className="cmdp-search-icon" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Sayfa, ekip, departman veya çalışan ara..."
            className="cmdp-input"
          />
          <kbd className="cmdp-kbd">Esc</kbd>
        </div>

        <div className="cmdp-results">
          {items.length === 0 ? (
            <div className="cmdp-empty">Eşleşen sonuç bulunamadı.</div>
          ) : (
            items.map((it, idx) => (
              <button
                key={it.key}
                type="button"
                className={`cmdp-item ${idx === activeIndex ? 'active' : ''}`}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => {
                  navigate(it.path);
                  onClose();
                }}
              >
                <span className="cmdp-item-icon">{it.icon}</span>
                <span className="cmdp-item-text">
                  <span className="cmdp-item-label">{it.label}</span>
                  <span className="cmdp-item-sub">{it.sub}</span>
                </span>
                <span className="cmdp-item-group">{it.group}</span>
                <IconArrowRight width={14} height={14} className="cmdp-item-arrow" />
              </button>
            ))
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
