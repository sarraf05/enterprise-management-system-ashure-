import React, { useState, useEffect, useCallback, Suspense, lazy } from 'react';
import { useParams, Link, useSearchParams } from 'react-router-dom';
import { teamsApi, sprintsApi, workItemsApi, dependenciesApi } from '../services/api';
import BacklogView from '../components/BacklogView';
import SprintView from '../components/SprintView';
import WorkItemDrawer from '../components/WorkItemDrawer';
import CreateWorkItemModal from '../components/CreateWorkItemModal';
import CreateSprintModal from '../components/CreateSprintModal';
import { SkeletonPage, SkeletonSection } from '../components/Skeleton';
import EmptyState from '../components/EmptyState';
import { IconAlert, IconCheck, IconUsers, IconLink } from '../components/Icons';
import { useAuth } from '../context/AuthContext';
import './TeamDetail.css';

const TeamMembersView = lazy(() => import('../components/TeamMembersView'));
const DependenciesView = lazy(() => import('../components/DependenciesView'));

export default function TeamDetail() {
  const { id } = useParams();
  const teamId = parseInt(id, 10);
  const [searchParams, setSearchParams] = useSearchParams();
  const { canCreateWorkItemType } = useAuth();

  const [team, setTeam] = useState(null);
  const [sprints, setSprints] = useState([]);
  const [workItems, setWorkItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [actionError, setActionError] = useState(null);
  const [actionSuccess, setActionSuccess] = useState(null);

  // Tab State: 'backlog' | 'sprints' | 'members' | 'dependencies'
  const [activeTab, setActiveTab] = useState('backlog');

  // Ekip Şeffaflığı & Birimler Arası Bağımlılıklar
  const [teamMembers, setTeamMembers] = useState([]);
  const [membersLoading, setMembersLoading] = useState(false);
  const [membersError, setMembersError] = useState(null);

  const [teamsDirectory, setTeamsDirectory] = useState([]);
  const [dependencies, setDependencies] = useState({ incoming: [], outgoing: [] });
  const [depsLoading, setDepsLoading] = useState(false);
  const [depsError, setDepsError] = useState(null);

  // Çift Yönlü Navigasyon Köprü State'leri
  const [focusBacklogItemId, setFocusBacklogItemId] = useState(null);
  const [preferredSprintId, setPreferredSprintId] = useState(null);

  // Drawer & Modal States
  const [selectedItem, setSelectedItem] = useState(null);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [isDrawerPreview, setIsDrawerPreview] = useState(false);

  const [isCreateWorkItemOpen, setIsCreateWorkItemOpen] = useState(false);
  const [createParent, setCreateParent] = useState(null);
  const [createType, setCreateType] = useState('Task');
  const [createSprintId, setCreateSprintId] = useState(null);

  const [isCreateSprintOpen, setIsCreateSprintOpen] = useState(false);

  const loadMembers = useCallback(async () => {
    try {
      setMembersLoading(true);
      setMembersError(null);
      const data = await teamsApi.getMembers(teamId);
      setTeamMembers(Array.isArray(data?.members) ? data.members : Array.isArray(data) ? data : []);
    } catch (err) {
      setMembersError(err?.message || 'Ekip üyeleri yüklenemedi.');
    } finally {
      setMembersLoading(false);
    }
  }, [teamId]);

  const loadDependencies = useCallback(async () => {
    try {
      setDepsLoading(true);
      setDepsError(null);
      const [dirData, depData] = await Promise.all([
        teamsApi.getDirectory().catch(() => []),
        dependenciesApi.getByTeamId(teamId),
      ]);
      setTeamsDirectory(Array.isArray(dirData) ? dirData : []);
      setDependencies({
        incoming: Array.isArray(depData?.incoming) ? depData.incoming : [],
        outgoing: Array.isArray(depData?.outgoing) ? depData.outgoing : [],
      });
    } catch (err) {
      setDepsError(err?.message || 'Bağımlılıklar yüklenemedi.');
    } finally {
      setDepsLoading(false);
    }
  }, [teamId]);

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);

      const [teamData, sprintsData, workItemsData, membersData, dirData, depData] = await Promise.all([
        teamsApi.getById(teamId),
        sprintsApi.getByTeamId(teamId).catch(() => []),
        workItemsApi.getByTeamId(teamId).catch(() => []),
        teamsApi.getMembers(teamId).catch(() => []),
        teamsApi.getDirectory().catch(() => []),
        dependenciesApi.getByTeamId(teamId).catch(() => ({ incoming: [], outgoing: [] })),
      ]);

      setTeam(teamData);
      setSprints(Array.isArray(sprintsData) ? sprintsData : []);
      setWorkItems(Array.isArray(workItemsData) ? workItemsData : []);
      setTeamMembers(Array.isArray(membersData?.members) ? membersData.members : Array.isArray(membersData) ? membersData : []);
      setTeamsDirectory(Array.isArray(dirData) ? dirData : []);
      setDependencies({
        incoming: Array.isArray(depData?.incoming) ? depData.incoming : [],
        outgoing: Array.isArray(depData?.outgoing) ? depData.outgoing : [],
      });
    } catch (err) {
      console.error('Ekip detay verileri alınamadı:', err);
      setError('Ekip bilgileri ve çalışma alanı verileri yüklenirken bir hata oluştu.');
    } finally {
      setLoading(false);
    }
  }, [teamId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    const tab = searchParams.get('tab');
    if (tab && ['backlog', 'sprints', 'members', 'dependencies'].includes(tab)) {
      setActiveTab(tab);
      if (tab === 'dependencies') loadDependencies();
      if (tab === 'members') loadMembers();
    } else if (tab === 'sprint') {
      setActiveTab('sprints');
    }
  }, [searchParams, loadDependencies, loadMembers]);

  useEffect(() => {
    const action = searchParams.get('action');
    if (action === 'create-workitem') {
      setCreateParent(null);
      if (canCreateWorkItemType('Epic')) setCreateType('Epic');
      else if (canCreateWorkItemType('Feature')) setCreateType('Feature');
      else if (canCreateWorkItemType('UserStory')) setCreateType('UserStory');
      else setCreateType('Task');
      setCreateSprintId(null);
      setIsCreateWorkItemOpen(true);
      const next = new URLSearchParams(searchParams);
      next.delete('action');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams, canCreateWorkItemType]);

  useEffect(() => {
    const itemIdParam = searchParams.get('item');
    if (!itemIdParam || loading || workItems.length === 0) return;
    const itemId = parseInt(itemIdParam, 10);
    const target = workItems.find((w) => w.id === itemId);
    if (target) {
      setSelectedItem(target);
      setIsDrawerPreview(false);
      setIsDrawerOpen(true);
      const next = new URLSearchParams(searchParams);
      next.delete('item');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, loading, workItems, setSearchParams]);

  // Bağımlılık oluşturulduğunda veya çözüldüğünde ilgili UserStory kilidini anında güncelle
  const handleDependencyChanged = useCallback((sourceWorkItemId, unresolvedCount) => {
    const numericCount = Number(unresolvedCount ?? 0);
    setWorkItems((prev) =>
      prev.map((item) =>
        item.id === sourceWorkItemId
          ? { ...item, unresolvedDependencyCount: numericCount }
          : item
      )
    );
    setSelectedItem((prev) =>
      prev && prev.id === sourceWorkItemId
        ? { ...prev, unresolvedDependencyCount: numericCount }
        : prev
    );
  }, []);

  const handleOpenWorkItemById = useCallback(
    (workItemId) => {
      const target = workItems.find((w) => w.id === workItemId);
      if (target) {
        setSelectedItem(target);
        setIsDrawerPreview(false);
        setIsDrawerOpen(true);
      }
    },
    [workItems]
  );

  // Sprint -> Backlog navigasyonu
  const handleGoToBacklogItem = useCallback((itemId) => {
    setFocusBacklogItemId(itemId);
    setActiveTab('backlog');
  }, []);

  const handleFocusConsumed = useCallback(() => {
    setFocusBacklogItemId(null);
  }, []);

  // Backlog -> Sprint navigasyonu
  const handleGoToSprint = useCallback((sprintId) => {
    setPreferredSprintId(sprintId);
    setActiveTab('sprints');
  }, []);

  const handlePreferredSprintConsumed = useCallback(() => {
    setPreferredSprintId(null);
  }, []);

  const handleSelectItem = (item) => {
    const freshItem = workItems.find((w) => w.id === item.id) || item;
    setSelectedItem(freshItem);
    setIsDrawerPreview(false);
    setIsDrawerOpen(true);
  };

  const handlePreviewItem = (item) => {
    const freshItem = workItems.find((w) => w.id === item.id) || item;
    setSelectedItem(freshItem);
    setIsDrawerPreview(true);
    setIsDrawerOpen(true);
  };

  const handleOpenCreateTop = () => {
    setCreateParent(null);
    if (canCreateWorkItemType('Epic')) setCreateType('Epic');
    else if (canCreateWorkItemType('Feature')) setCreateType('Feature');
    else if (canCreateWorkItemType('UserStory')) setCreateType('UserStory');
    else setCreateType('Task');
    setCreateSprintId(null);
    setIsCreateWorkItemOpen(true);
  };

  const handleAddSubItem = (parentNode) => {
    setCreateParent(parentNode);
    if (parentNode.type === 'Epic') setCreateType('Feature');
    else if (parentNode.type === 'Feature') setCreateType('UserStory');
    else setCreateType('Task');

    const parentSprint = sprints.find((s) => s.id === parentNode.sprintId);
    setCreateSprintId(parentSprint && !parentSprint.isClosed ? parentNode.sprintId : null);
    setIsCreateWorkItemOpen(true);
  };

  const handleOpenCreateForSprint = (targetSprintId, storyParent = null) => {
    setCreateSprintId(targetSprintId);
    if (storyParent) {
      setCreateParent(storyParent);
      setCreateType('Task');
    } else {
      setCreateParent(null);
      setCreateType('UserStory');
    }
    setIsCreateWorkItemOpen(true);
  };

  const handleCreateWorkItem = async (data) => {
    await workItemsApi.create(data);
    const updated = await workItemsApi.getByTeamId(teamId);
    setWorkItems(updated);
    if (Array.isArray(data?.dependencies) && data.dependencies.length > 0) {
      await loadDependencies();
    }
  };

  const handleQuickCreateTask = async ({ parentStory, title }) => {
    if (!parentStory || !title?.trim()) return;
    await workItemsApi.create({
      teamId,
      parentId: parentStory.id,
      sprintId: parentStory.sprintId || null,
      type: 'Task',
      title: title.trim(),
      description: '',
      storyPoints: null,
      estimatedHours: null,
      status: 'New',
    });
    const updated = await workItemsApi.getByTeamId(teamId);
    setWorkItems(updated);
  };

  const showSuccessFeedback = useCallback((message) => {
    setActionError(null);
    setActionSuccess(message);
  }, []);

  useEffect(() => {
    if (!actionSuccess) return undefined;
    const timer = setTimeout(() => {
      setActionSuccess(null);
    }, 3200);
    return () => clearTimeout(timer);
  }, [actionSuccess]);

  const handleSaveWorkItem = async (itemId, updateData) => {
    const previousItem = workItems.find((w) => w.id === itemId);
    const saved = await workItemsApi.update(itemId, updateData);
    const updated = await workItemsApi.getByTeamId(teamId);
    setWorkItems(updated);

    const freshItem = updated.find((w) => w.id === itemId) || saved;
    if (selectedItem?.id === itemId && freshItem) {
      setSelectedItem(freshItem);
    }

    if (updateData?.status && previousItem?.status !== updateData.status) {
      showSuccessFeedback(`Durum güncellendi: ${updateData.status}`);
      loadMembers();
    } else {
      showSuccessFeedback('Değişiklikler kaydedildi.');
    }
  };

  // Optimistic UI & Rollback
  const handleUpdateStatus = async (itemId, newStatus) => {
    setActionError(null);
    const previousItems = workItems;
    const previousSelected = selectedItem;

    setWorkItems((prev) =>
      prev.map((item) => (item.id === itemId ? { ...item, status: newStatus } : item))
    );
    if (selectedItem?.id === itemId) {
      setSelectedItem((prev) => (prev ? { ...prev, status: newStatus } : prev));
    }

    try {
      const saved = await workItemsApi.update(itemId, { status: newStatus });
      if (saved) {
        setWorkItems((prev) =>
          prev.map((item) => (item.id === itemId ? { ...item, ...saved } : item))
        );
        if (selectedItem?.id === itemId) {
          setSelectedItem(saved);
        }
      }
      showSuccessFeedback(`Durum güncellendi: ${newStatus}`);
      loadMembers();
    } catch (err) {
      console.error('Durum güncellenemedi, geri alınıyor:', err);
      setWorkItems(previousItems);
      setSelectedItem(previousSelected);
      setActionSuccess(null);
      setActionError(err.message || 'Durum güncellenirken hata oluştu. Değişiklik geri alındı.');
    }
  };

  const handleCreateSprint = async (data) => {
    const created = await sprintsApi.create(data);
    const updatedSprints = await sprintsApi.getByTeamId(teamId);
    setSprints(updatedSprints);
    if (Array.isArray(data?.dependencies) && data.dependencies.length > 0) {
      await loadDependencies();
    }
    if (created?.id) {
      setPreferredSprintId(created.id);
    }
  };

  const handleCloseSprint = async (sprintId, targetSprintId) => {
    setActionError(null);
    await sprintsApi.close(sprintId, targetSprintId);
    const [updatedSprints, updatedWorkItems] = await Promise.all([
      sprintsApi.getByTeamId(teamId),
      workItemsApi.getByTeamId(teamId),
    ]);
    setSprints(updatedSprints);
    setWorkItems(updatedWorkItems);
  };

  const handleReopenSprint = async (sprintId) => {
    setActionError(null);
    try {
      await sprintsApi.reopen(sprintId);
      const updatedSprints = await sprintsApi.getByTeamId(teamId);
      setSprints(updatedSprints);
    } catch (err) {
      setActionError(err.message || 'Sprint yeniden açılamadı.');
    }
  };

  if (loading) {
    return <SkeletonPage label="Ekip çalışma alanı ve iş listesi yükleniyor..." />;
  }

  if (error || !team) {
    return (
      <EmptyState
        icon={<IconAlert width={34} height={34} />}
        title="Ekip Bulunamadı"
        description={error || 'İstenen ekip veritabanında mevcut değil veya erişim yetkiniz yok.'}
        action={
          <Link to="/" className="btn-primary">
            Ekipler Listesine Dön
          </Link>
        }
      />
    );
  }

  const name = team.name ?? team.Name;
  const description = team.description ?? team.Description;
  const iconColor = team.iconColor ?? team.IconColor ?? '#0078D4';

  const selectedSprintForDrawer = selectedItem?.sprintId
    ? sprints.find((s) => s.id === selectedItem.sprintId)
    : null;
  const isDrawerReadOnly =
    Boolean(selectedSprintForDrawer?.isClosed) ||
    (selectedItem ? !canCreateWorkItemType(selectedItem.type) : false);

  return (
    <div className="team-detail-page page-enter">
      {/* Üst Navigasyon & Geri Butonu */}
      <div className="team-top-bar">
        <Link to="/" className="btn-back-link">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="15 18 9 12 15 6" />
          </svg>
          <span>Ekiplere Dön</span>
        </Link>

        <div className="team-header-card">
          <div className="team-identity">
            <span className="team-color-indicator" style={{ backgroundColor: iconColor }} />
            <h1 className="team-name-title">{name}</h1>
          </div>
          {description && <p className="team-description-sub">{description}</p>}
        </div>
      </div>

      {/* Başarılı Güncelleme Geri Bildirimi */}
      {actionSuccess && (
        <div
          role="status"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            padding: '10px 16px',
            borderRadius: '12px',
            backgroundColor: '#ECFDF5',
            border: '1px solid #A7F3D0',
            color: '#065F46',
            fontSize: '0.88rem',
            fontWeight: 600,
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
            <IconCheck width={16} height={16} strokeWidth={2.6} />
            <span>{actionSuccess}</span>
          </span>
          <button
            type="button"
            onClick={() => setActionSuccess(null)}
            style={{
              background: 'transparent',
              color: '#047857',
              fontWeight: 700,
              fontSize: '0.8rem',
            }}
          >
            Kapat
          </button>
        </div>
      )}

      {/* Optimistic Rollback / İşlem Hatası Uyarısı */}
      {actionError && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            padding: '12px 16px',
            borderRadius: '12px',
            backgroundColor: '#FEF2F2',
            border: '1px solid #FECACA',
            color: '#B91C1C',
            fontSize: '0.88rem',
            fontWeight: 500,
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
            <IconAlert width={16} height={16} />
            <span>{actionError}</span>
          </span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            style={{
              background: 'transparent',
              color: '#991B1B',
              fontWeight: 700,
              fontSize: '0.8rem',
            }}
          >
            Kapat
          </button>
        </div>
      )}

      {/* Sekmeler: Backlog | Sprint Yönetimi | Ekip | Bağımlılıklar */}
      <div className="team-tabs-bar">
        <button
          type="button"
          className={`tab-btn ${activeTab === 'backlog' ? 'active' : ''}`}
          onClick={() => setActiveTab('backlog')}
        >
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polygon points="12 2 2 7 12 12 22 7 12 2" />
            <polyline points="2 17 12 22 22 17" />
            <polyline points="2 12 12 17 22 12" />
          </svg>
          <span>Backlog Hiyerarşisi</span>
          <span className="tab-counter">{workItems.length}</span>
        </button>

        <button
          type="button"
          className={`tab-btn ${activeTab === 'sprints' ? 'active' : ''}`}
          onClick={() => setActiveTab('sprints')}
        >
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="4" width="18" height="18" rx="4" ry="4" />
            <line x1="16" y1="2" x2="16" y2="6" />
            <line x1="8" y1="2" x2="8" y2="6" />
            <line x1="3" y1="10" x2="21" y2="10" />
          </svg>
          <span>Sprint Yönetimi</span>
          <span className="tab-counter">{sprints.length}</span>
        </button>

        <button
          type="button"
          className={`tab-btn ${activeTab === 'members' ? 'active' : ''}`}
          onClick={() => {
            setActiveTab('members');
            loadMembers();
          }}
        >
          <IconUsers width={17} height={17} />
          <span>Ekip</span>
          <span className="tab-counter">{teamMembers.length}</span>
        </button>

        <button
          type="button"
          className={`tab-btn ${activeTab === 'dependencies' ? 'active' : ''}`}
          onClick={() => {
            setActiveTab('dependencies');
            loadDependencies();
          }}
        >
          <IconLink width={17} height={17} />
          <span>Bağımlılıklar</span>
          <span className="tab-counter">
            {(dependencies.incoming?.length ?? 0) + (dependencies.outgoing?.length ?? 0)}
          </span>
        </button>
      </div>

      {/* Aktif Sekme İçeriği */}
      <div className="team-tab-content tab-panel-enter" key={activeTab}>
        {activeTab === 'backlog' && (
          <BacklogView
            workItems={workItems}
            sprints={sprints}
            onSelectItem={handleSelectItem}
            onPreviewItem={handlePreviewItem}
            onUpdateStatus={handleUpdateStatus}
            onAddSubItem={handleAddSubItem}
            onOpenCreateModal={handleOpenCreateTop}
            onOpenSprint={handleGoToSprint}
            focusItemId={focusBacklogItemId}
            onFocusConsumed={handleFocusConsumed}
          />
        )}
        {activeTab === 'sprints' && (
          <SprintView
            sprints={sprints}
            workItems={workItems}
            preferredSprintId={preferredSprintId}
            onPreferredSprintConsumed={handlePreferredSprintConsumed}
            onOpenCreateSprint={() => setIsCreateSprintOpen(true)}
            onOpenCreateTask={handleOpenCreateForSprint}
            onQuickCreateTask={handleQuickCreateTask}
            onUpdateStatus={handleUpdateStatus}
            onSelectItem={handleSelectItem}
            onPreviewItem={handlePreviewItem}
            onGoToBacklogItem={handleGoToBacklogItem}
            onCloseSprint={handleCloseSprint}
            onReopenSprint={handleReopenSprint}
          />
        )}
        {activeTab === 'members' && (
          <Suspense fallback={<SkeletonSection rows={5} label="Ekip şeffaflık paneli yükleniyor..." />}>
            <TeamMembersView
              teamId={teamId}
              teamName={name}
              members={teamMembers}
              loading={membersLoading}
              error={membersError}
              onRetry={loadMembers}
              onSelectWorkItem={handleOpenWorkItemById}
              onPreviewWorkItem={(workItemId) => {
                const target = workItems.find((w) => w.id === workItemId);
                if (target) handlePreviewItem(target);
              }}
              onGoToDependencies={() => {
                setActiveTab('dependencies');
                loadDependencies();
              }}
            />
          </Suspense>
        )}
        {activeTab === 'dependencies' && (
          <Suspense fallback={<SkeletonSection rows={5} label="Bağımlılıklar yükleniyor..." />}>
            <DependenciesView
              teamId={teamId}
              workItems={workItems}
              teamsDirectory={teamsDirectory}
              dependencies={dependencies}
              loading={depsLoading}
              error={depsError}
              onRefresh={loadDependencies}
              onDependencyChanged={handleDependencyChanged}
              onSelectWorkItem={handleOpenWorkItemById}
            />
          </Suspense>
        )}
      </div>

      {/* Çekmece ve Modallar */}
      <WorkItemDrawer
        isOpen={isDrawerOpen}
        item={selectedItem}
        sprints={sprints}
        allWorkItems={workItems}
        teamMembers={teamMembers}
        teamsDirectory={teamsDirectory}
        isReadOnly={isDrawerPreview || isDrawerReadOnly}
        previewMode={isDrawerPreview}
        onClose={() => {
          setIsDrawerOpen(false);
          setIsDrawerPreview(false);
        }}
        onSave={handleSaveWorkItem}
        onSelectItem={handleSelectItem}
        onPreviewItem={handlePreviewItem}
        onUpdateStatus={handleUpdateStatus}
        onQuickCreateTask={handleQuickCreateTask}
        onDependencyCreated={(workItemId, count) => {
          handleDependencyChanged(workItemId, count);
          loadDependencies();
        }}
      />

      <CreateWorkItemModal
        isOpen={isCreateWorkItemOpen}
        teamId={teamId}
        sprints={sprints}
        allWorkItems={workItems}
        teamsDirectory={teamsDirectory}
        defaultParent={createParent}
        defaultType={createType}
        defaultSprintId={createSprintId}
        onClose={() => setIsCreateWorkItemOpen(false)}
        onCreate={handleCreateWorkItem}
      />

      <CreateSprintModal
        isOpen={isCreateSprintOpen}
        teamId={teamId}
        teamsDirectory={teamsDirectory}
        workItems={workItems}
        onClose={() => setIsCreateSprintOpen(false)}
        onCreate={handleCreateSprint}
      />
    </div>
  );
}