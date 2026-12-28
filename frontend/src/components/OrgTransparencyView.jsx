import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { organizationsApi } from '../services/api';
import { OrgTeamsBarChart } from './TransparencyCharts';
import TeamMembersView from './TeamMembersView';
import WorkItemDrawer from './WorkItemDrawer';
import { TagBadges } from './TagSelector';
import { SkeletonSection } from './Skeleton';
import EmptyState from './EmptyState';
import {
  IconBuilding,
  IconUsers,
  IconUserStory,
  IconLock,
  IconSearch,
  IconAlert,
  IconArrowLeft,
  IconArrowRight,
  IconCalendar,
  IconCheck,
  IconEye,
} from './Icons';
import './OrgTransparencyView.css';

const PERIOD_OPTIONS = [
  { key: 'active', label: 'Aktif Sprint' },
  { key: '7d', label: 'Son 7 Gün' },
  { key: '14d', label: 'Son 14 Gün' },
];

const SORT_OPTIONS = [
  { key: 'completion', label: 'Tamamlanma Oranı' },
  { key: 'assigned', label: 'Atanan Puan' },
  { key: 'blocked', label: 'Engelli İşler' },
];

export default function OrgTransparencyView({
  currentTeamId = null,
  onSwitchToTeamView = null,
}) {
  const [period, setPeriod] = useState('active');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState('completion');

  // Seçili ekip salt-okunur drill-down state
  const [selectedTeam, setSelectedTeam] = useState(null);
  // Salt-okunur WorkItemDrawer state (başka ekibin UserStory önizlemesi için)
  const [previewStory, setPreviewStory] = useState(null);

  const fetchOrgSummary = useCallback(async (selectedPeriod = period) => {
    setLoading(true);
    setError(null);
    try {
      const res = await organizationsApi.getTransparencySummary(selectedPeriod);
      setData(res);
    } catch (err) {
      setError(err?.message || 'Şirket geneli ekip şeffaflık özeti yüklenemedi.');
    } finally {
      setLoading(false);
    }
  }, [period]);

  useEffect(() => {
    fetchOrgSummary(period);
  }, [fetchOrgSummary, period]);

  const kpis = data?.kpis ?? {
    totalTeams: 0,
    totalMembers: 0,
    orgAssignedPoints: 0,
    orgCompletedPoints: 0,
    orgCompletionRate: null,
    totalActiveUserStories: 0,
    totalCompletedUserStories: 0,
    totalBlockedDependencies: 0,
    onTrackMembersCount: 0,
    attentionMembersCount: 0,
    noWorkMembersCount: 0,
  };

  const allTeams = useMemo(() => (Array.isArray(data?.teams) ? data.teams : []), [data?.teams]);

  const filteredAndSortedTeams = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = allTeams.filter((t) => {
      if (!q) return true;
      const name = String(t?.teamName ?? '').toLowerCase();
      const leader = String(t?.leaderName ?? '').toLowerCase();
      const sprint = String(t?.activeSprintName ?? '').toLowerCase();
      return name.includes(q) || leader.includes(q) || sprint.includes(q);
    });

    return [...filtered].sort((a, b) => {
      if (sortBy === 'assigned') {
        return Number(b?.totalAssignedPoints ?? 0) - Number(a?.totalAssignedPoints ?? 0);
      }
      if (sortBy === 'blocked') {
        const diff = Number(b?.blockedDependenciesCount ?? 0) - Number(a?.blockedDependenciesCount ?? 0);
        if (diff !== 0) return diff;
        return Number(b?.totalAssignedPoints ?? 0) - Number(a?.totalAssignedPoints ?? 0);
      }
      // completion (null/Atanmış İş Yok en sonda)
      const rateA = a?.completionRate === null || a?.completionRate === undefined ? -1 : Number(a.completionRate);
      const rateB = b?.completionRate === null || b?.completionRate === undefined ? -1 : Number(b.completionRate);
      if (rateB !== rateA) return rateB - rateA;
      return Number(b?.totalAssignedPoints ?? 0) - Number(a?.totalAssignedPoints ?? 0);
    });
  }, [allTeams, searchQuery, sortBy]);

  // Salt-okunur ekip detay drill-down görünümü
  if (selectedTeam) {
    const mappedRange = period === 'active' ? 'sprint' : period;
    return (
      <div className="otv-drilldown">
        <div className="otv-drilldown-bar">
          <button
            type="button"
            className="otv-back-btn"
            onClick={() => setSelectedTeam(null)}
          >
            <IconArrowLeft width={15} height={15} />
            <span>Tüm Ekiplere Dön</span>
          </button>

          <div className="otv-drilldown-meta">
            <span
              className="otv-team-dot"
              style={{ backgroundColor: selectedTeam.color || '#0078D4' }}
            />
            <strong>{selectedTeam.teamName}</strong>
            <span className="otv-readonly-chip">
              <IconEye width={13} height={13} />
              <span>Salt-Okunur Görünüm</span>
            </span>
          </div>
        </div>

        <TeamMembersView
          teamId={selectedTeam.teamId}
          teamName={selectedTeam.teamName}
          readOnly
          initialRange={mappedRange}
          onPreviewStoryObject={(story) =>
            setPreviewStory({
              ...story,
              type: story.type || 'UserStory',
              teamId: selectedTeam.teamId,
              teamName: selectedTeam.teamName,
            })
          }
        />

        <WorkItemDrawer
          isOpen={Boolean(previewStory)}
          item={previewStory}
          sprints={[]}
          allWorkItems={[]}
          teamMembers={[]}
          teamsDirectory={[]}
          readOnly
          isReadOnly
          previewMode
          hideFeed
          onClose={() => setPreviewStory(null)}
        />
      </div>
    );
  }

  if (loading && !data) {
    return <SkeletonSection rows={5} label="Şirket geneli ekip şeffaflık özeti yükleniyor..." />;
  }

  if (error && !data) {
    return (
      <EmptyState
        icon={<IconAlert width={32} height={32} />}
        title="Şeffaflık Özeti Yüklenemedi"
        description={error}
        action={
          <button type="button" className="otv-retry-btn" onClick={() => fetchOrgSummary(period)}>
            Tekrar Dene
          </button>
        }
      />
    );
  }

  return (
    <div className="otv-container">
      {/* Üst Kontrol Şeridi */}
      <div className="otv-control-bar">
        <div className="otv-control-left">
          <div className="otv-heading-row">
            <h2 className="otv-title">
              <IconBuilding width={18} height={18} />
              <span>Tüm Ekipler (Şirket Şeffaflığı)</span>
            </h2>
            {data?.organizationName && (
              <span className="otv-org-chip">{data.organizationName}</span>
            )}
            <span className="otv-readonly-chip">
              <IconEye width={13} height={13} />
              <span>Salt-Okunur</span>
            </span>
          </div>
          <p className="otv-subtitle">
            Şirketinizdeki tüm ekiplerin çalışma miktarlarını, tamamlanma oranlarını ve bağımlılık yoğunluklarını karşılaştırın.
          </p>
        </div>

        <div className="otv-control-right">
          <div className="otv-period-switch" role="tablist" aria-label="Dönem filtresi">
            {PERIOD_OPTIONS.map((opt) => (
              <button
                key={opt.key}
                type="button"
                role="tab"
                aria-selected={period === opt.key}
                className={`otv-period-btn ${period === opt.key ? 'is-active' : ''}`}
                onClick={() => setPeriod(opt.key)}
              >
                {opt.label}
              </button>
            ))}
          </div>
          {onSwitchToTeamView && (
            <button
              type="button"
              className="otv-back-btn"
              onClick={onSwitchToTeamView}
            >
              <span>Bu Ekip</span>
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="otv-inline-error" role="alert">
          <IconAlert width={15} height={15} />
          <span>{error}</span>
          <button type="button" onClick={() => fetchOrgSummary(period)}>
            Tekrar Dene
          </button>
        </div>
      )}

      {/* 4'lü Şirket KPI Kartı */}
      <div className="otv-kpi-grid">
        <div className="otv-kpi-card">
          <div className="otv-kpi-top">
            <span className="otv-kpi-label">Toplam Atanan / Tamamlanan Puan</span>
            <span
              className={`otv-kpi-badge ${
                kpis.orgCompletionRate === 100
                  ? 'is-success'
                  : kpis.orgCompletionRate === null
                    ? 'is-neutral'
                    : 'is-primary'
              }`}
            >
              {kpis.orgCompletionRate === null
                ? 'Boş'
                : kpis.orgCompletionRate === 100
                  ? 'Tamamlandı'
                  : 'Aktif'}
            </span>
          </div>
          <div className="otv-kpi-value-row">
            <strong className="otv-kpi-value">
              {kpis.orgCompletionRate === null ? '—' : `%${kpis.orgCompletionRate}`}
            </strong>
            <span className="otv-kpi-meta">
              {kpis.orgCompletedPoints ?? 0} / {kpis.orgAssignedPoints ?? 0} Puan
            </span>
          </div>
          <div className="otv-kpi-track">
            <div
              className={`otv-kpi-fill ${kpis.orgCompletionRate === 100 ? 'is-success' : ''}`}
              style={{ width: `${Math.min(100, kpis.orgCompletionRate ?? 0)}%` }}
            />
          </div>
          {Number(kpis.orgBonusPointsTotal ?? 0) > 0 && (
            <div className="otv-kpi-foot" style={{ marginTop: 6 }}>
              Ortak İş / Bonus Puanı: <strong className="otv-bonus-text">+{Number(kpis.orgBonusPointsTotal)} Puan</strong>
            </div>
          )}
        </div>

        <div className="otv-kpi-card">
          <div className="otv-kpi-top">
            <span className="otv-kpi-label">Aktif Ekip / Üye Sayısı</span>
            <span className="otv-kpi-icon is-primary">
              <IconUsers width={15} height={15} />
            </span>
          </div>
          <div className="otv-kpi-value-row">
            <strong className="otv-kpi-value">{kpis.totalTeams ?? 0}</strong>
            <span className="otv-kpi-meta">Ekip · {kpis.totalMembers ?? 0} Üye</span>
          </div>
          <div className="otv-kpi-foot">
            Hedefte: <strong>{kpis.onTrackMembersCount ?? 0}</strong> · Dikkat: <strong>{kpis.attentionMembersCount ?? 0}</strong> · İş Yok: <strong>{kpis.noWorkMembersCount ?? 0}</strong>
          </div>
        </div>

        <div className="otv-kpi-card">
          <div className="otv-kpi-top">
            <span className="otv-kpi-label">Aktif User Story</span>
            <span className="otv-kpi-icon is-primary">
              <IconUserStory width={15} height={15} />
            </span>
          </div>
          <div className="otv-kpi-value-row">
            <strong className="otv-kpi-value">{kpis.totalActiveUserStories ?? 0}</strong>
            <span className="otv-kpi-meta">Açık Story</span>
          </div>
          <div className="otv-kpi-foot">
            Tamamlanan Story: <strong>{kpis.totalCompletedUserStories ?? 0}</strong>
          </div>
        </div>

        <div className={`otv-kpi-card ${(kpis.totalBlockedDependencies ?? 0) > 0 ? 'is-warn' : ''}`}>
          <div className="otv-kpi-top">
            <span className="otv-kpi-label">Bekleyen Bağımlılıklar</span>
            <span className={`otv-kpi-icon ${(kpis.totalBlockedDependencies ?? 0) > 0 ? 'is-danger' : 'is-neutral'}`}>
              <IconLock width={15} height={15} />
            </span>
          </div>
          <div className="otv-kpi-value-row">
            <strong className={`otv-kpi-value ${(kpis.totalBlockedDependencies ?? 0) > 0 ? 'is-danger-text' : ''}`}>
              {kpis.totalBlockedDependencies ?? 0}
            </strong>
            <span className="otv-kpi-meta">Bağımlılık</span>
          </div>
          <div className="otv-kpi-foot">
            {(kpis.totalBlockedDependencies ?? 0) > 0
              ? 'Ekipler arası çözüm bekleyen kayıt mevcut'
              : 'Şirket genelinde bekleyen engel yok'}
          </div>
        </div>
      </div>

      {/* Karşılaştırma Grafiği */}
      <section className="otv-chart-card">
        <div className="otv-chart-header">
          <div>
            <h3 className="otv-chart-title">Ekipler Arası Puan Karşılaştırması</h3>
            <p className="otv-chart-sub">
              Tüm ekiplerin atanan ve tamamlanan puan dağılımı (detay için bir ekibin çubuğuna tıklayın)
            </p>
          </div>
        </div>
        <OrgTeamsBarChart
          teams={filteredAndSortedTeams}
          onSelectTeam={(team) => setSelectedTeam(team)}
        />
      </section>

      {/* Arama + Sıralama Araç Çubuğu */}
      <div className="otv-teams-toolbar">
        <div>
          <h3 className="otv-section-title">Ekip Kartları ({filteredAndSortedTeams.length})</h3>
          <p className="otv-subtitle">
            Üye bazlı grafik ve User Story özetini salt-okunur incelemek için bir ekip kartına tıklayın.
          </p>
        </div>

        <div className="otv-teams-controls">
          <div className="otv-search-wrap">
            <IconSearch width={14} height={14} />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Ekip veya lider ara..."
              aria-label="Ekip ara"
            />
          </div>

          <label className="otv-sort-wrap">
            <span className="otv-sort-label">Sırala:</span>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              aria-label="Ekipleri sırala"
            >
              {SORT_OPTIONS.map((opt) => (
                <option key={opt.key} value={opt.key}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {/* Ekip Kartları Grid */}
      {allTeams.length === 0 ? (
        <EmptyState
          icon={<IconBuilding width={34} height={34} />}
          title="Henüz Ekip Bulunmuyor"
          description="Şirketiniz altında henüz aktif ekip tanımlanmamış."
        />
      ) : filteredAndSortedTeams.length === 0 ? (
        <EmptyState
          icon={<IconSearch width={30} height={30} />}
          title="Aramaya Uygun Ekip Bulunamadı"
          description="Arama filtresini temizleyerek tüm şirket ekiplerini görüntüleyebilirsiniz."
          action={
            <button
              type="button"
              className="otv-retry-btn"
              onClick={() => setSearchQuery('')}
            >
              Filtreyi Temizle
            </button>
          }
        />
      ) : (
        <div className="otv-cards-grid">
          {filteredAndSortedTeams.map((team) => {
            const assigned = Number(team?.totalAssignedPoints ?? 0);
            const completed = Number(team?.totalCompletedPoints ?? 0);
            const rate =
              team?.completionRate !== null && team?.completionRate !== undefined
                ? Number(team.completionRate)
                : assigned > 0
                  ? Math.min(100, Math.round((completed / assigned) * 100))
                  : null;
            const isOwn = Boolean(
              team?.isOwnTeam || (currentTeamId && Number(currentTeamId) === Number(team.teamId))
            );
            const isDone = assigned > 0 && completed >= assigned;
            const blocked = Number(team?.blockedDependenciesCount ?? 0);

            return (
              <button
                key={team.teamId}
                type="button"
                className={`otv-team-card ${isOwn ? 'is-own-team' : ''}`}
                onClick={() => setSelectedTeam(team)}
              >
                <div
                  className="otv-team-accent"
                  style={{ backgroundColor: team.color || '#0078D4' }}
                />

                <div className="otv-team-card-body">
                  <div className="otv-team-top">
                    <div className="otv-team-title-wrap">
                      <span
                        className="otv-team-dot"
                        style={{ backgroundColor: team.color || '#0078D4' }}
                      />
                      <span className="otv-team-name" title={team.teamName}>
                        {team.teamName}
                      </span>
                    </div>
                    {isOwn && <span className="otv-own-badge">Kendi Ekibiniz</span>}
                  </div>

                  <div className="otv-team-meta-row">
                    <span className="otv-leader-inline">
                      <span>Lider: <strong>{team.leaderName || 'Atanmamış'}</strong></span>
                      <TagBadges tags={team.leaderTags} max={2} compact />
                    </span>
                    <span>Üye: <strong>{Number(team?.memberCount ?? 0)}</strong></span>
                  </div>

                  <div className="otv-team-sprint">
                    <IconCalendar width={12} height={12} />
                    <span>{team.activeSprintName ? team.activeSprintName : 'Aktif sprint yok'}</span>
                  </div>

                  <div className="otv-team-progress-block">
                    <div className="otv-team-progress-head">
                      <span className="otv-points-text">
                        {assigned === 0 ? 'Atanmış İş Yok' : `${completed} / ${assigned} Puan`}
                      </span>
                      <span className={`otv-rate-pill ${isDone ? 'is-done' : rate === null ? 'is-empty' : ''}`}>
                        {isDone && <IconCheck width={11} height={11} />}
                        <span>{rate === null ? '—' : `%${rate}`}</span>
                      </span>
                    </div>
                    <div className="otv-mini-track">
                      <div
                        className={`otv-mini-fill ${isDone ? 'is-done' : ''}`}
                        style={{ width: `${Math.min(100, rate ?? 0)}%` }}
                      />
                    </div>
                  </div>

                  <div className="otv-team-counters">
                    <span className="otv-chip">
                      Aktif: <strong>{Number(team?.activeUserStoriesCount ?? 0)}</strong>
                    </span>
                    <span className="otv-chip is-done">
                      Biten: <strong>{Number(team?.completedUserStoriesCount ?? 0)}</strong>
                    </span>
                    <span className={`otv-chip ${blocked > 0 ? 'is-blocked' : ''}`}>
                      Engelli: <strong>{blocked}</strong>
                    </span>
                    {Number(team?.totalBonusPoints ?? 0) > 0 && (
                      <span
                        className="otv-chip is-bonus"
                        title="Ortak İş / Bonus Puanı (UserStory StoryPoints hesabından bağımsızdır)"
                      >
                        +{Number(team.totalBonusPoints)} Bonus
                      </span>
                    )}
                  </div>

                  <div className="otv-team-foot">
                    <span className="otv-readonly-hint">
                      <IconEye width={12} height={12} />
                      <span>Salt-Okunur İncele</span>
                    </span>
                    <IconArrowRight width={13} height={13} className="otv-foot-arrow" />
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
