import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { overviewApi } from '../services/api';
import { useAuth } from '../context/AuthContext';
import {
  IconLayers,
  IconCheck,
  IconLink,
  IconMail,
  IconAlert,
  IconArrowRight,
  IconBuilding,
  IconUsers,
} from '../components/Icons';
import './OverviewPage.css';

const STATUS_LABELS = {
  New: 'Yeni',
  Undone: 'Yapılıyor',
  Testing: 'Testte',
  Blocked: 'Engelli',
  Closed: 'Kapalı',
};

export default function OverviewPage() {
  const { user, roleName, hierarchyLevel, companyTypeLabel, departments } = useAuth();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    overviewApi
      .get()
      .then((res) => {
        if (!cancelled) {
          setData(res);
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message || 'Genel bakış verileri yüklenemedi.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const kpis = data?.kpis || data || {};
  const openTasks = Array.isArray(data?.myOpenTasks) ? data.myOpenTasks : [];
  const pendingDeps = Array.isArray(data?.myPendingDeps) ? data.myPendingDeps : [];

  return (
    <div className="overview-page">
      <div className="overview-header">
        <div className="min-w-0">
          <h1 className="overview-title">Merhaba, {user?.fullName || user?.username}</h1>
          <div className="overview-meta">
            <span className="role-level-chip">
              <span>{roleName}</span>
              <span className="tabular-nums">· Lv {hierarchyLevel}</span>
            </span>
            <span className="dept-chip">
              <IconBuilding width={12} height={12} />
              <span>{companyTypeLabel}</span>
            </span>
            {departments.slice(0, 3).map((d) => (
              <span key={d.id} className="dept-chip">
                <span className="dept-chip-dot" style={{ background: d.color || '#0078D4' }} />
                <span>{d.name}</span>
              </span>
            ))}
          </div>
        </div>
        <div className="overview-quick-actions">
          <Link to={user?.teamId ? `/teams/${user.teamId}` : '/'} className="btn-primary">
            <IconLayers width={15} height={15} />
            <span>İşler & Sprint</span>
          </Link>
        </div>
      </div>

      {error && (
        <div className="overview-error">
          <IconAlert width={16} height={16} />
          <span>{error}</span>
        </div>
      )}

      {/* Compact KPI Row */}
      <div className="overview-kpi-grid">
        <div className="overview-kpi-card">
          <div className="overview-kpi-icon blue">
            <IconLayers width={18} height={18} />
          </div>
          <div>
            <div className="overview-kpi-value tabular-nums">{loading ? '—' : kpis.myOpenWorkItems ?? kpis.openWorkItems ?? openTasks.length}</div>
            <div className="overview-kpi-label">Açık İş Öğem</div>
          </div>
        </div>
        <div className="overview-kpi-card">
          <div className="overview-kpi-icon amber">
            <IconLink width={18} height={18} />
          </div>
          <div>
            <div className="overview-kpi-value tabular-nums">{loading ? '—' : kpis.pendingDependencies ?? pendingDeps.length}</div>
            <div className="overview-kpi-label">Bekleyen Bağımlılık</div>
          </div>
        </div>
        <div className="overview-kpi-card">
          <div className="overview-kpi-icon emerald">
            <IconMail width={18} height={18} />
          </div>
          <div>
            <div className="overview-kpi-value tabular-nums">{loading ? '—' : kpis.unreadMessages ?? 0}</div>
            <div className="overview-kpi-label">Okunmamış Mesaj</div>
          </div>
        </div>
        <div className="overview-kpi-card">
          <div className="overview-kpi-icon slate">
            <IconUsers width={18} height={18} />
          </div>
          <div>
            <div className="overview-kpi-value tabular-nums">{loading ? '—' : kpis.teamCount ?? kpis.activeUsers ?? 0}</div>
            <div className="overview-kpi-label">{kpis.teamCount !== undefined ? 'Aktif Ekip' : 'Aktif Çalışan'}</div>
          </div>
        </div>
      </div>

      {/* Two-Column Action Lists */}
      <div className="overview-cols">
        <section className="overview-panel">
          <div className="overview-panel-head">
            <h2>Açık Görevlerim</h2>
            <Link to={user?.teamId ? `/teams/${user.teamId}` : '/'} className="overview-panel-link">
              <span>Tümü</span>
              <IconArrowRight width={13} height={13} />
            </Link>
          </div>
          {loading ? (
            <div className="overview-empty">Yükleniyor...</div>
          ) : openTasks.length === 0 ? (
            <div className="overview-empty">
              <IconCheck width={18} height={18} style={{ color: '#10B981' }} />
              <span>Üzerinize atanmış açık iş bulunmuyor.</span>
            </div>
          ) : (
            <div className="overview-list">
              {openTasks.slice(0, 8).map((item) => (
                <Link
                  key={item.id}
                  to={`/teams/${item.teamId}?item=${item.id}`}
                  className="overview-list-row"
                >
                  <div className="overview-list-main">
                    <span className="overview-list-title">{item.title}</span>
                    <span className="overview-list-sub">
                      {item.type} #{item.sequenceNumber ?? item.id} · {item.teamName || 'Ekip'}
                    </span>
                  </div>
                  <span className={`status-badge status-badge--${String(item.status || 'New').toLowerCase()}`}>
                    {STATUS_LABELS[item.status] || item.status}
                  </span>
                </Link>
              ))}
            </div>
          )}
        </section>

        <section className="overview-panel">
          <div className="overview-panel-head">
            <h2>Bekleyen Bağımlılıklarım</h2>
            <Link to={user?.teamId ? `/teams/${user.teamId}?tab=dependencies` : '/'} className="overview-panel-link">
              <span>Tümü</span>
              <IconArrowRight width={13} height={13} />
            </Link>
          </div>
          {loading ? (
            <div className="overview-empty">Yükleniyor...</div>
          ) : pendingDeps.length === 0 ? (
            <div className="overview-empty">
              <IconCheck width={18} height={18} style={{ color: '#10B981' }} />
              <span>Yanıt bekleyen bağımlılığınız yok.</span>
            </div>
          ) : (
            <div className="overview-list">
              {pendingDeps.slice(0, 8).map((dep) => (
                <Link
                  key={dep.id}
                  to={`/teams/${dep.targetTeamId || dep.sourceTeamId || user?.teamId || 1}?tab=dependencies`}
                  className="overview-list-row"
                >
                  <div className="overview-list-main">
                    <span className="overview-list-title">{dep.description || dep.workItemTitle || 'Bağımlılık'}</span>
                    <span className="overview-list-sub">
                      {dep.sourceTeamName || 'Kaynak'} → {dep.targetLabel || dep.targetTeamName || dep.targetUserName || 'Hedef'}
                    </span>
                  </div>
                  {Number(dep.bonusPoints || 0) > 0 && (
                    <span className="role-level-chip tabular-nums">+{dep.bonusPoints} Puan</span>
                  )}
                </Link>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
