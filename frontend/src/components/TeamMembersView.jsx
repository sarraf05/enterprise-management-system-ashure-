import React, { useState, useMemo, useEffect, useCallback, Suspense, lazy } from 'react';
import { useAuth } from '../context/AuthContext';
import { teamsApi, usersApi } from '../services/api';
import { getDisplayCode } from '../utils/hierarchy';
import WideModal from './WideModal';
import UserManageModal from './UserManageModal';
import { TagBadges } from './TagSelector';
import { SkeletonSection } from './Skeleton';
import {
  MiniProgressRing,
  MemberPointsBarChart,
  StatusDonutChart,
  ProgressTrendChart,
} from './TransparencyCharts';
import {
  IconUsers,
  IconBuilding,
  IconCheck,
  IconAlert,
  IconLock,
  IconUserStory,
  IconClock,
  IconSearch,
  IconCalendar,
  IconArrowRight,
  IconClose,
  IconEye,
  IconEdit,
  IconHistory,
} from './Icons';
import './TeamMembersView.css';

const OrgTransparencyView = lazy(() => import('./OrgTransparencyView'));

const ROLE_LABELS = {
  Patron: 'Patron',
  Leader: 'Takım Lideri',
  Member: 'Ekip Üyesi',
};

const RANGE_OPTIONS = [
  { key: 'sprint', label: 'Aktif Sprint' },
  { key: '7d', label: 'Son 7 Gün' },
  { key: '14d', label: 'Son 14 Gün' },
];

const STATUS_FILTERS = ['Tümü', 'Tamamlandı', 'Hedefte', 'Dikkat', 'Atanmış İş Yok'];

const STATUS_BADGE_MAP = {
  Tamamlandı: { cls: 'on-target', Icon: IconCheck },
  Hedefte: { cls: 'on-target', Icon: IconCheck },
  İlerliyor: { cls: 'below-limit', Icon: IconClock },
  Dikkat: { cls: 'danger', Icon: IconAlert },
  'Atanmış İş Yok': { cls: 'no-work', Icon: IconUsers },
};

function getInitials(fullName, username) {
  const source = (fullName || username || 'U').trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

function formatLastModTime(value) {
  if (!value) return '';
  const normalized = String(value).includes('T')
    ? String(value)
    : `${String(value).replace(' ', 'T')}Z`;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return '';
  const diffMin = Math.floor((Date.now() - d.getTime()) / 60000);
  if (diffMin < 1) return 'az önce';
  if (diffMin < 60) return `${diffMin} dk önce`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours} sa önce`;
  return d.toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit' });
}

export default function TeamMembersView({
  teamId,
  teamName,
  members: initialMembers = [],
  loading: parentLoading = false,
  error: parentError = null,
  readOnly = false,
  initialRange = 'sprint',
  onSelectWorkItem,
  onPreviewWorkItem,
  onPreviewStoryObject,
  onGoToDependencies,
  onRetry,
}) {
  const { isPatron, isLeader, user: currentUser } = useAuth();
  const [scope, setScope] = useState('team'); // 'team' | 'org'
  const [range, setRange] = useState(initialRange || 'sprint');
  const [summary, setSummary] = useState(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryError, setSummaryError] = useState(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('Tümü');
  const [storyStatusFilter, setStoryStatusFilter] = useState(null);

  const [selectedMemberId, setSelectedMemberId] = useState(null);
  const [manageTarget, setManageTarget] = useState(null);
  const [limitDraft, setLimitDraft] = useState('');
  const [limitSaving, setLimitSaving] = useState(false);
  const [limitFeedback, setLimitFeedback] = useState('');
  const [limitError, setLimitError] = useState('');

  const fetchSummary = useCallback(async (selectedRange = range) => {
    if (!teamId) return;
    setSummaryLoading(true);
    setSummaryError(null);
    try {
      const data = await teamsApi.getTransparencySummary(teamId, selectedRange);
      setSummary(data);
    } catch (err) {
      setSummaryError(err?.message || 'Ekip şeffaflık özeti yüklenemedi.');
    } finally {
      setSummaryLoading(false);
    }
  }, [teamId, range]);

  useEffect(() => {
    setRange(initialRange || 'sprint');
  }, [initialRange, teamId]);

  useEffect(() => {
    if (scope === 'team') {
      fetchSummary(range);
    }
  }, [fetchSummary, range, scope]);

  useEffect(() => {
    const onOrgUpdated = () => {
      if (scope === 'team') {
        fetchSummary(range);
        if (onRetry) onRetry();
      }
    };
    window.addEventListener('ashure:org-updated', onOrgUpdated);
    return () => window.removeEventListener('ashure:org-updated', onOrgUpdated);
  }, [fetchSummary, range, scope, onRetry]);

  const effectiveMembers = useMemo(() => {
    if (Array.isArray(summary?.members)) return summary.members;
    return Array.isArray(initialMembers) ? initialMembers : [];
  }, [summary?.members, initialMembers]);

  const kpis = useMemo(() => {
    if (summary?.kpis) return summary.kpis;
    const totalAssignedPoints = effectiveMembers.reduce((s, m) => s + Number(m?.assignedPoints ?? 0), 0);
    const totalCompletedPoints = effectiveMembers.reduce((s, m) => s + Number(m?.completedPoints ?? 0), 0);
    const overallCompletionRate =
      totalAssignedPoints > 0
        ? Math.min(100, Math.round((totalCompletedPoints / totalAssignedPoints) * 100))
        : null;
    return {
      totalAssignedPoints,
      totalCompletedPoints,
      overallCompletionRate,
      activeUserStoriesCount: effectiveMembers.reduce((s, m) => s + Number(m?.activeStories ?? m?.activeStoryCount ?? 0), 0),
      testingStoriesCount: 0,
      undoneStoriesCount: 0,
      blockedStoriesCount: effectiveMembers.reduce((s, m) => s + Number(m?.blockedDependenciesCount ?? 0), 0),
      onTrackMembersCount: effectiveMembers.filter((m) => ['Tamamlandı', 'Hedefte'].includes(m?.statusLabel || m?.dailyStatus)).length,
      attentionMembersCount: effectiveMembers.filter((m) => (m?.statusLabel || m?.dailyStatus) === 'Dikkat').length,
      noWorkMembersCount: effectiveMembers.filter((m) => Number(m?.assignedPoints ?? 0) === 0).length,
      assignedMembersCount: effectiveMembers.filter((m) => Number(m?.assignedPoints ?? 0) > 0).length,
      unassignedOpenStoriesCount: 0,
    };
  }, [summary?.kpis, effectiveMembers]);

  const filteredMembers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return effectiveMembers.filter((m) => {
      const label = m?.statusLabel || m?.dailyStatus || 'İlerliyor';
      if (statusFilter !== 'Tümü' && label !== statusFilter) return false;
      if (q) {
        const name = String(m?.fullName || '').toLowerCase();
        const uname = String(m?.username || '').toLowerCase();
        const tagMatch = Array.isArray(m?.tags) && m.tags.some((t) => String(t?.name || '').toLowerCase().includes(q));
        if (!name.includes(q) && !uname.includes(q) && !tagMatch) return false;
      }
      if (storyStatusFilter) {
        const allMStories = [...(m?.openStories ?? []), ...(m?.recentStories ?? [])];
        if (!allMStories.some((st) => st.status === storyStatusFilter)) return false;
      }
      return true;
    });
  }, [effectiveMembers, searchQuery, statusFilter, storyStatusFilter]);

  const selectedMember = useMemo(
    () => effectiveMembers.find((m) => (m.userId ?? m.id) === selectedMemberId) || null,
    [effectiveMembers, selectedMemberId]
  );

  useEffect(() => {
    if (selectedMember) {
      const raw = selectedMember.dailyLimit;
      setLimitDraft(raw === null || raw === undefined || Number(raw) <= 0 ? '' : String(Number(raw)));
      setLimitFeedback('');
      setLimitError('');
    }
  }, [selectedMember?.userId, selectedMember?.id, selectedMember?.dailyLimit]);

  const effectiveReadOnly = Boolean(readOnly || summary?.isReadOnly);

  const canManageMember = (member) => {
    if (!member || effectiveReadOnly) return false;
    if (isPatron) return true;
    return isLeader && member.role === 'Member';
  };

  const canEditMemberLimit = (member) => canManageMember(member);

  const handleSaveLimit = async () => {
    if (!selectedMember) return;
    let parsed = null;
    if (limitDraft.trim() !== '') {
      const n = Number(limitDraft);
      if (!Number.isInteger(n) || n < 1 || n > 100) {
        setLimitError('Günlük SP limiti boş (Limit Atanmadı) veya 1 ile 100 arasında bir tam sayı olmalıdır.');
        return;
      }
      parsed = n;
    }
    setLimitSaving(true);
    setLimitError('');
    setLimitFeedback('');
    try {
      await usersApi.updateDailyLimit(selectedMember.userId ?? selectedMember.id, parsed);
      setLimitFeedback(
        parsed === null
          ? 'Günlük limit kaldırıldı (Limit Atanmadı).'
          : `Günlük limit ${parsed} SP olarak güncellendi.`
      );
      window.dispatchEvent(new CustomEvent('ashure:org-updated'));
      await fetchSummary(range);
      if (onRetry) await onRetry();
    } catch (err) {
      setLimitError(err?.message || 'Günlük limit güncellenemedi.');
    } finally {
      setLimitSaving(false);
    }
  };

  const handleStoryClick = (story) => {
    setSelectedMemberId(null);
    if (onPreviewStoryObject) {
      onPreviewStoryObject(story);
    } else if (onPreviewWorkItem) {
      onPreviewWorkItem(story.id);
    } else if (onSelectWorkItem && !effectiveReadOnly) {
      onSelectWorkItem(story.id);
    }
  };

  const isLoading = (summaryLoading || parentLoading) && !summary && effectiveMembers.length === 0;
  const activeError = summaryError || parentError;

  const teamTargetRatio =
    kpis.assignedMembersCount > 0
      ? Math.round((kpis.onTrackMembersCount / kpis.assignedMembersCount) * 100)
      : null;

  const showScopeBar = !readOnly;

  return (
    <div className="tmv-container">
      {/* 0. Görünüm Kapsam Anahtarı: Bu Ekip | Tüm Ekipler (Şirket) */}
      {showScopeBar && (
        <div className="tmv-scope-bar">
          <div className="tmv-scope-switch" role="tablist" aria-label="Şeffaflık kapsamı">
            <button
              type="button"
              role="tab"
              aria-selected={scope === 'team'}
              className={`tmv-scope-btn ${scope === 'team' ? 'is-active' : ''}`}
              onClick={() => setScope('team')}
            >
              <IconUsers width={14} height={14} />
              <span>Bu Ekip</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={scope === 'org'}
              className={`tmv-scope-btn ${scope === 'org' ? 'is-active' : ''}`}
              onClick={() => setScope('org')}
            >
              <IconBuilding width={14} height={14} />
              <span>Tüm Ekipler (Şirket)</span>
            </button>
          </div>
          {effectiveReadOnly && (
            <span className="tmv-readonly-pill">
              <IconEye width={13} height={13} />
              <span>Salt-Okunur</span>
            </span>
          )}
        </div>
      )}

      {!readOnly && scope === 'org' ? (
        <Suspense fallback={<SkeletonSection rows={5} label="Şirket geneli ekip şeffaflığı yükleniyor..." />}>
          <OrgTransparencyView currentTeamId={teamId} />
        </Suspense>
      ) : isLoading ? (
        <div className="tmv-container" aria-busy="true">
          <div className="tmv-skeleton-bar" />
          <div className="tmv-kpi-grid">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="tmv-skeleton-card tmv-skeleton-kpi" />
            ))}
          </div>
          <div className="tmv-charts-grid">
            {[1, 2, 3].map((i) => (
              <div key={i} className="tmv-skeleton-card tmv-skeleton-chart" />
            ))}
          </div>
        </div>
      ) : activeError && !summary && effectiveMembers.length === 0 ? (
        <div className="tmv-state tmv-error">
          <IconAlert width={24} height={24} />
          <p>{activeError}</p>
          <button
            type="button"
            className="tmv-btn-retry"
            onClick={() => {
              fetchSummary(range);
              if (onRetry) onRetry();
            }}
          >
            Tekrar Dene
          </button>
        </div>
      ) : (
        <>

      {/* 1. Üst Kontrol Şeridi */}
      <div className="tmv-control-bar">
        <div className="tmv-control-left">
          <div className="tmv-heading-row">
            <h2 className="tmv-title">
              Ekip Çalışma Şeffaflığı{teamName || summary?.teamName ? ` · ${teamName || summary.teamName}` : ''}
            </h2>
            {summary?.activeSprint ? (
              <span className="tmv-sprint-chip">
                <IconCalendar width={13} height={13} />
                <span>Aktif Sprint: {summary.activeSprint.name}</span>
              </span>
            ) : (
              <span className="tmv-sprint-chip is-empty">
                <IconCalendar width={13} height={13} />
                <span>Aktif sprint tanımlanmamış</span>
              </span>
            )}
          </div>
          <p className="tmv-subtitle">
            Canlı puan, tamamlanma oranı, durum dağılımı ve üye bazlı iş yükü kontrol paneli
          </p>
        </div>

        <div className="tmv-control-right">
          <div className="tmv-range-switch" role="tablist" aria-label="Dönem filtresi">
            {RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.key}
                type="button"
                role="tab"
                aria-selected={range === opt.key}
                className={`tmv-range-btn ${range === opt.key ? 'is-active' : ''}`}
                onClick={() => setRange(opt.key)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 2. 4'lü KPI Kart Şeridi */}
      <div className="tmv-kpi-grid">
        <div className="tmv-kpi-card">
          <div className="tmv-kpi-top">
            <span className="tmv-kpi-label">Sprint Tamamlanma Oranı</span>
            <span className={`tmv-kpi-badge ${kpis.overallCompletionRate === 100 ? 'is-success' : 'is-primary'}`}>
              {kpis.overallCompletionRate === null ? 'Boş' : kpis.overallCompletionRate === 100 ? 'Tamamlandı' : 'Aktif'}
            </span>
          </div>
          <div className="tmv-kpi-value-row">
            <strong className="tmv-kpi-value">
              {kpis.overallCompletionRate === null ? '—' : `%${kpis.overallCompletionRate}`}
            </strong>
            <span className="tmv-kpi-meta">
              {kpis.totalCompletedPoints} / {kpis.totalAssignedPoints} Puan
            </span>
          </div>
          <div className="tmv-kpi-track">
            <div
              className={`tmv-kpi-fill ${kpis.overallCompletionRate === 100 ? 'is-success' : ''}`}
              style={{ width: `${Math.min(100, kpis.overallCompletionRate ?? 0)}%` }}
            />
          </div>
          {Number(kpis.totalBonusPoints ?? 0) > 0 && (
            <div className="tmv-kpi-foot" style={{ marginTop: 6 }}>
              Ortak İş / Bonus Puanı: <strong className="tmv-bonus-text">+{Number(kpis.totalBonusPoints)} Puan</strong>
            </div>
          )}
        </div>

        <div className="tmv-kpi-card">
          <div className="tmv-kpi-top">
            <span className="tmv-kpi-label">Aktif Kullanıcı Hikayeleri</span>
            <span className="tmv-kpi-icon is-primary">
              <IconUserStory width={15} height={15} />
            </span>
          </div>
          <div className="tmv-kpi-value-row">
            <strong className="tmv-kpi-value">{kpis.activeUserStoriesCount ?? 0}</strong>
            <span className="tmv-kpi-meta">Açık Story</span>
          </div>
          <div className="tmv-kpi-foot">
            Testing: <strong>{kpis.testingStoriesCount ?? 0}</strong> · Undone: <strong>{kpis.undoneStoriesCount ?? 0}</strong>
            {(kpis.unassignedOpenStoriesCount ?? 0) > 0 && ` · Atanmamış: ${kpis.unassignedOpenStoriesCount}`}
          </div>
        </div>

        <button
          type="button"
          className={`tmv-kpi-card tmv-kpi-card--btn ${(kpis.blockedStoriesCount ?? 0) > 0 ? 'is-warn' : ''}`}
          onClick={() => {
            if (!effectiveReadOnly && onGoToDependencies) onGoToDependencies();
            else setStoryStatusFilter((prev) => (prev === 'Blocked' ? null : 'Blocked'));
          }}
        >
          <div className="tmv-kpi-top">
            <span className="tmv-kpi-label">Engelli / Bağımlılık Bekleyen</span>
            <span className={`tmv-kpi-icon ${(kpis.blockedStoriesCount ?? 0) > 0 ? 'is-danger' : 'is-neutral'}`}>
              <IconLock width={15} height={15} />
            </span>
          </div>
          <div className="tmv-kpi-value-row">
            <strong className={`tmv-kpi-value ${(kpis.blockedStoriesCount ?? 0) > 0 ? 'is-danger-text' : ''}`}>
              {kpis.blockedStoriesCount ?? 0}
            </strong>
            <span className="tmv-kpi-meta">Hikaye</span>
          </div>
          <div className="tmv-kpi-foot tmv-kpi-link-hint">
            <span>
              {(kpis.blockedStoriesCount ?? 0) > 0
                ? (!effectiveReadOnly && onGoToDependencies ? 'Bağımlılıklar sekmesine git' : 'Engelli hikayeleri filtrele')
                : 'Aktif engel bulunmuyor'}
            </span>
            {!effectiveReadOnly && onGoToDependencies && <IconArrowRight width={13} height={13} />}
          </div>
        </button>

        <div className="tmv-kpi-card">
          <div className="tmv-kpi-top">
            <span className="tmv-kpi-label">Ekip Hedefte Oranı</span>
            <span className={`tmv-kpi-icon ${kpis.attentionMembersCount > 0 ? 'is-warn' : 'is-success'}`}>
              <IconUsers width={15} height={15} />
            </span>
          </div>
          <div className="tmv-kpi-value-row">
            <strong className="tmv-kpi-value">
              {kpis.assignedMembersCount > 0 ? `${kpis.onTrackMembersCount} / ${kpis.assignedMembersCount}` : '0 / 0'}
            </strong>
            <span className="tmv-kpi-meta">
              {teamTargetRatio !== null ? `%${teamTargetRatio}` : 'Atanmış iş yok'}
            </span>
          </div>
          <div className="tmv-kpi-foot">
            Dikkat: <strong>{kpis.attentionMembersCount ?? 0}</strong> · Atanmamış üye: <strong>{kpis.noWorkMembersCount ?? 0}</strong>
          </div>
        </div>
      </div>

      {/* 3. Grafik Satırı (Desktop 3 sütun, Tablet 2 -> 1 sütun) */}
      <div className="tmv-charts-grid">
        <section className="tmv-chart-card">
          <div className="tmv-chart-header">
            <div>
              <h3 className="tmv-chart-title">Üye Bazlı Puan Karşılaştırması</h3>
              <p className="tmv-chart-sub">Atanan vs tamamlanan puan (tıklayarak üye detayını açın)</p>
            </div>
          </div>
          <MemberPointsBarChart
            members={effectiveMembers}
            onSelectMember={(uid) => setSelectedMemberId(uid)}
          />
        </section>

        <section className="tmv-chart-card">
          <div className="tmv-chart-header">
            <div>
              <h3 className="tmv-chart-title">İş Durum Dağılımı</h3>
              <p className="tmv-chart-sub">
                {storyStatusFilter ? `Filtre: ${storyStatusFilter}` : 'Kullanıcı hikayelerinin durum kırılımı'}
              </p>
            </div>
            {storyStatusFilter && (
              <button
                type="button"
                className="tmv-clear-chip"
                onClick={() => setStoryStatusFilter(null)}
              >
                <IconClose width={12} height={12} />
                <span>Temizle</span>
              </button>
            )}
          </div>
          <StatusDonutChart
            statusBreakdown={summary?.statusBreakdown}
            activeFilter={storyStatusFilter}
            onSelectStatus={(st) => setStoryStatusFilter((prev) => (prev === st ? null : st))}
          />
        </section>

        <section className="tmv-chart-card tmv-chart-card--trend">
          <div className="tmv-chart-header">
            <div>
              <h3 className="tmv-chart-title">Tamamlanma Trendi</h3>
              <p className="tmv-chart-sub">
                {range === '14d' ? 'Son 14 iş günü' : 'Son 7 iş günü'} tamamlanan puan akışı
              </p>
            </div>
          </div>
          <ProgressTrendChart
            data={summary?.progressTrend}
            hasActivity={Boolean(summary?.hasTrendActivity)}
          />
        </section>
      </div>

      {/* 4. Üye Arama & Durum Filtresi + Üye Performans Kartları */}
      <div className="tmv-members-section">
        <div className="tmv-members-toolbar">
          <div>
            <h3 className="tmv-section-title">Üye Performans Kartları ({filteredMembers.length})</h3>
            <p className="tmv-subtitle">
              Detaylı aktif User Story listesini salt-okunur görüntülemek için bir üye kartına tıklayınız.
            </p>
          </div>

          <div className="tmv-members-filters">
            <div className="tmv-search-wrap">
              <IconSearch width={14} height={14} />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Üye ara..."
                aria-label="Ekip üyesi ara"
              />
            </div>

            <div className="tmv-status-filters" role="tablist" aria-label="Durum filtresi">
              {STATUS_FILTERS.map((st) => (
                <button
                  key={st}
                  type="button"
                  className={`tmv-filter-btn ${statusFilter === st ? 'is-active' : ''}`}
                  onClick={() => setStatusFilter(st)}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>
        </div>

        {effectiveMembers.length === 0 ? (
          <div className="tmv-state">
            <IconUsers width={36} height={36} />
            <h3>Henüz Aktif Ekip Üyesi Bulunmuyor</h3>
            <p>Bu ekibe kullanıcı tanımlandığında performans kartları ve grafik verileri burada görünecektir.</p>
          </div>
        ) : filteredMembers.length === 0 ? (
          <div className="tmv-state">
            <IconSearch width={30} height={30} />
            <h3>Filtreye Uygun Üye Bulunamadı</h3>
            <p>Arama metnini veya seçili durum filtresini temizleyerek tekrar deneyebilirsiniz.</p>
            <button
              type="button"
              className="tmv-btn-retry"
              onClick={() => {
                setSearchQuery('');
                setStatusFilter('Tümü');
                setStoryStatusFilter(null);
              }}
            >
              Filtreleri Temizle
            </button>
          </div>
        ) : (
          <div className="tmv-cards-grid">
            {filteredMembers.map((member) => {
              const memberId = member.userId ?? member.id;
              const assignedPoints = Number(member?.assignedPoints ?? 0);
              const completedPoints = Number(member?.completedPoints ?? 0);
              const completionRate =
                member?.completionRate !== undefined && member?.completionRate !== null
                  ? Number(member.completionRate)
                  : assignedPoints > 0
                    ? Math.min(100, Math.round((completedPoints / assignedPoints) * 100))
                    : null;
              const hasConfiguredLimit =
                member?.dailyLimit !== null &&
                member?.dailyLimit !== undefined &&
                Number(member.dailyLimit) > 0;
              const effectiveLimit =
                member?.effectiveLimit !== undefined && member?.effectiveLimit !== null
                  ? Number(member.effectiveLimit)
                  : member?.effectiveDailyLimit !== undefined
                    ? Number(member.effectiveDailyLimit)
                    : assignedPoints > 0 && hasConfiguredLimit
                      ? Math.min(Number(member.dailyLimit), assignedPoints)
                      : 0;
              const statusLabel =
                assignedPoints === 0
                  ? 'Atanmış İş Yok'
                  : member?.statusLabel || member?.dailyStatus || 'İlerliyor';
              const statusMeta = STATUS_BADGE_MAP[statusLabel] || STATUS_BADGE_MAP.İlerliyor;
              const StatusIcon = statusMeta.Icon;
              const blockedCount = Number(member?.blockedDependenciesCount ?? 0);
              const memberCanManage = canManageMember(member);
              const showPatronOnlyBadge =
                !effectiveReadOnly && isLeader && !isPatron && (member.role === 'Leader' || member.role === 'Patron');

              return (
                <div
                  key={memberId}
                  role="button"
                  tabIndex={0}
                  className={`tmv-member-card ${selectedMemberId === memberId ? 'is-selected' : ''}`}
                  onClick={() => setSelectedMemberId(memberId)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedMemberId(memberId);
                    }
                  }}
                >
                  <div className="tmv-member-card-top">
                    <div className="tmv-member-cell">
                      <div className="tmv-avatar">{getInitials(member.fullName, member.username)}</div>
                      <div className="tmv-member-meta">
                        <span className="tmv-member-name" title={member.fullName || member.username}>
                          {member.fullName || member.username}
                        </span>
                        <div className="tmv-member-role-row">
                          <span className={`tmv-role-badge role-${String(member.role || 'Member').toLowerCase()}`}>
                            {ROLE_LABELS[member.role] || member.role}
                          </span>
                          {showPatronOnlyBadge && (
                            <span className="tmv-patron-only-badge">
                              <IconLock width={10} height={10} />
                              <span>Yalnızca Patron</span>
                            </span>
                          )}
                        </div>
                        <TagBadges tags={member.tags} max={3} compact />
                      </div>
                    </div>

                    <MiniProgressRing percent={completionRate} statusLabel={statusLabel} size={52} />
                  </div>

                  <div className="tmv-member-points-row">
                    <div>
                      <span className="tmv-points-label">Tamamlanan / Atanan</span>
                      <strong className="tmv-points-val">
                        {assignedPoints === 0 ? 'Atanmış İş Yok' : `${completedPoints} / ${assignedPoints} Puan`}
                      </strong>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <span className="tmv-points-label">Bugün / Efektif Limit</span>
                      <strong className="tmv-points-val tmv-points-muted">
                        {hasConfiguredLimit
                          ? `${Number(member?.completedTodayPoints ?? 0)} / ${effectiveLimit} SP`
                          : 'Limit Atanmadı'}
                      </strong>
                    </div>
                  </div>

                  <div className="tmv-member-counters">
                    <span className="tmv-counter-chip">
                      Açık: <strong>{Number(member?.activeStories ?? member?.activeStoryCount ?? 0)}</strong>
                    </span>
                    <span className="tmv-counter-chip is-done">
                      Biten: <strong>{Number(member?.completedStories ?? member?.completedStoryCount ?? 0)}</strong>
                    </span>
                    <span className={`tmv-counter-chip ${blockedCount > 0 ? 'is-blocked' : ''}`}>
                      Engelli: <strong>{blockedCount}</strong>
                    </span>
                    {Number(member?.bonusPoints ?? 0) > 0 && (
                      <span
                        className="tmv-counter-chip is-bonus"
                        title="Ortak İş / Bonus Puanı (UserStory StoryPoints hesabından bağımsızdır)"
                      >
                        +{Number(member.bonusPoints)} Bonus
                      </span>
                    )}
                  </div>

                  {isPatron && member?.lastModified && (
                    <div className="tmv-last-mod">
                      <IconHistory width={11} height={11} />
                      <span>
                        Son güncelleyen: {member.lastModified.actorName} ({member.lastModified.actorRole || 'Patron'}) ·{' '}
                        {formatLastModTime(member.lastModified.createdAt)}
                      </span>
                    </div>
                  )}

                  <div className="tmv-member-card-foot">
                    <span className={`tmv-status-badge ${statusMeta.cls}`}>
                      <StatusIcon width={12} height={12} />
                      <span>{statusLabel}</span>
                    </span>
                    <div className="tmv-card-foot-actions">
                      {memberCanManage && (
                        <button
                          type="button"
                          className="tmv-manage-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            setManageTarget(member);
                          }}
                          title="Düzenle / Yönet"
                        >
                          <IconEdit width={12} height={12} />
                          <span>Düzenle / Yönet</span>
                        </button>
                      )}
                      <span className="tmv-view-hint">
                        <span>Detay</span>
                        <IconArrowRight width={12} height={12} />
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Seçili Üye Salt-Okunur Önizleme Penceresi (WideModal) */}
      <WideModal
        isOpen={Boolean(selectedMember)}
        title={selectedMember ? selectedMember.fullName || selectedMember.username : ''}
        subtitle={
          selectedMember
            ? `${ROLE_LABELS[selectedMember.role] || selectedMember.role} · @${selectedMember.username} · Tanımlı Limit: ${
                selectedMember.dailyLimit === null ||
                selectedMember.dailyLimit === undefined ||
                Number(selectedMember.dailyLimit) <= 0
                  ? 'Limit Atanmadı'
                  : `${Number(selectedMember.dailyLimit)} SP`
              }`
            : ''
        }
        icon={
          selectedMember ? (
            <div className="tmv-avatar tmv-avatar-lg">
              {getInitials(selectedMember.fullName, selectedMember.username)}
            </div>
          ) : null
        }
        onClose={() => setSelectedMemberId(null)}
        footer={
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {selectedMember && canManageMember(selectedMember) && (
              <button
                type="button"
                className="btn-primary"
                onClick={() => {
                  const m = selectedMember;
                  setSelectedMemberId(null);
                  setManageTarget(m);
                }}
              >
                <IconEdit width={14} height={14} />
                <span>Düzenle / Yönet</span>
              </button>
            )}
            <button
              type="button"
              className="btn-cancel"
              onClick={() => setSelectedMemberId(null)}
            >
              Kapat
            </button>
          </div>
        }
      >
        {selectedMember && (
          <div className="wide-modal-grid">
            <div className="wide-modal-col">
              <div className="tmv-modal-stat-box">
                <MiniProgressRing
                  percent={selectedMember.completionRate ?? selectedMember.completionPercent ?? null}
                  statusLabel={selectedMember.statusLabel || selectedMember.dailyStatus || 'İlerliyor'}
                  size={68}
                  strokeWidth={6}
                />
                <div className="tmv-modal-stat-details">
                  <strong>
                    {Number(selectedMember.assignedPoints ?? 0) === 0
                      ? 'Atanmış İş Yok'
                      : `${Number(selectedMember.completedPoints ?? 0)} / ${Number(selectedMember.assignedPoints ?? 0)} Puan`}
                  </strong>
                  <span>
                    {selectedMember.dailyLimit === null ||
                    selectedMember.dailyLimit === undefined ||
                    Number(selectedMember.dailyLimit) <= 0
                      ? 'Günlük limit tanımlanmamış (Limit Atanmadı)'
                      : `Bugün tamamlanan: ${Number(selectedMember.completedTodayPoints ?? 0)} / ${Number(selectedMember.effectiveLimit ?? selectedMember.effectiveDailyLimit ?? 0)} SP efektif limit`}
                  </span>
                  {Number(selectedMember.bonusPoints ?? 0) > 0 && (
                    <span className="tmv-bonus-text" style={{ fontSize: '0.78rem', fontWeight: 700 }}>
                      Ortak İş / Bonus Puanı: +{Number(selectedMember.bonusPoints)} Puan
                    </span>
                  )}
                  <TagBadges tags={selectedMember.tags} max={6} compact />
                </div>
              </div>

              {canEditMemberLimit(selectedMember) && (
                <div className="tmv-limit-editor">
                  <label htmlFor="tmv-modal-limit-input" className="tmv-panel-section-title">
                    Günlük SP Limiti Güncelle
                  </label>
                  <div className="tmv-limit-editor-row">
                    <input
                      id="tmv-modal-limit-input"
                      type="number"
                      min="1"
                      max="100"
                      step="1"
                      placeholder="Limit Atanmadı"
                      value={limitDraft}
                      onChange={(e) => setLimitDraft(e.target.value)}
                    />
                    <button
                      type="button"
                      className="tmv-limit-clear-btn"
                      disabled={limitSaving}
                      onClick={() => setLimitDraft('')}
                    >
                      Temizle
                    </button>
                    <button
                      type="button"
                      className="tmv-limit-save-btn"
                      disabled={limitSaving}
                      onClick={handleSaveLimit}
                    >
                      {limitSaving ? 'Kaydediliyor...' : 'Kaydet'}
                    </button>
                  </div>
                  {limitFeedback && <span className="tmv-limit-ok">{limitFeedback}</span>}
                  {limitError && <span className="tmv-limit-err">{limitError}</span>}
                </div>
              )}
            </div>

            <div className="wide-modal-col">
              <div className="tmv-panel-section-title">
                Aktif User Story Kayıtları ({(selectedMember.openStories ?? []).length})
              </div>
              {(selectedMember.openStories ?? []).length === 0 ? (
                <div className="tmv-panel-empty">
                  Bu ekip üyesinin üzerinde atanmış aktif User Story bulunmamaktadır.
                </div>
              ) : (
                <div className="tmv-story-list">
                  {(selectedMember.openStories ?? []).map((story) => {
                    const hasLock = Number(story?.unresolvedDependencyCount ?? 0) > 0;
                    return (
                      <button
                        key={story.id}
                        type="button"
                        className="tmv-story-card"
                        onClick={() => handleStoryClick(story)}
                      >
                        <div className="tmv-story-top">
                          <span className="tmv-story-id">
                            <IconUserStory width={13} height={13} />
                            <span>{getDisplayCode(story)}</span>
                          </span>
                          <span className="tmv-story-points">{Number(story?.storyPoints ?? 0)} SP</span>
                        </div>
                        <div className="tmv-story-title">{story.title}</div>
                        <div className="tmv-story-footer">
                          <div style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                            <span className="tmv-story-status">{story.status}</span>
                            {story.priority && (
                              <span className={`priority-pill priority-pill--${String(story.priority).toLowerCase()}`}>
                                {story.priority}
                              </span>
                            )}
                          </div>
                          {hasLock && (
                            <span className="tmv-story-lock" title="Çözülmemiş dış bağımlılık bekleniyor">
                              <IconLock width={12} height={12} />
                              <span>Dış Bağımlılık Bekleniyor ({story.unresolvedDependencyCount})</span>
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </WideModal>

      <UserManageModal
        isOpen={Boolean(manageTarget)}
        user={manageTarget}
        onClose={() => setManageTarget(null)}
        onSaved={async () => {
          await fetchSummary(range);
          if (onRetry) await onRetry();
        }}
      />
        </>
      )}
    </div>
  );
}
