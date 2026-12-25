import React, { useState, useEffect, useCallback, Suspense, lazy } from 'react';
import { teamsApi } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import TeamCard from '../components/TeamCard';
import TeamModal from '../components/TeamModal';
import { SkeletonCardGrid, SkeletonSection } from '../components/Skeleton';
import EmptyState from '../components/EmptyState';
import { IconPlus, IconAlert, IconEmpty, IconLayers, IconBuilding } from '../components/Icons';
import './Dashboard.css';

const OrgTransparencyView = lazy(() => import('../components/OrgTransparencyView'));

export default function Dashboard() {
  const { isPatron, user } = useAuth();
  const toast = useToast();
  const [activeView, setActiveView] = useState('teams'); // 'teams' | 'transparency'
  const [teams, setTeams] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState('create');
  const [selectedTeam, setSelectedTeam] = useState(null);

  const fetchTeams = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await teamsApi.getAll();
      setTeams(Array.isArray(data) ? data : []);
    } catch (err) {
      setError(err.message || 'Ekipler yüklenirken bir sorun oluştu.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchTeams();
  }, [fetchTeams]);

  const handleOpenCreate = () => {
    setModalMode('create');
    setSelectedTeam(null);
    setIsModalOpen(true);
  };

  const handleOpenEdit = (team) => {
    setModalMode('edit');
    setSelectedTeam(team);
    setIsModalOpen(true);
  };

  const handleSaveTeam = async (formData) => {
    if (modalMode === 'create') {
      await teamsApi.create(formData);
      toast.success('Yeni ekip çalışma alanı oluşturuldu.');
      await fetchTeams();
    } else if (modalMode === 'edit' && selectedTeam) {
      const id = selectedTeam.id ?? selectedTeam.Id;
      await teamsApi.update(id, formData);
      toast.success('Ekip bilgileri güncellendi.');
      await fetchTeams();
    }
  };

  return (
    <div className="dashboard page-enter">
      {/* Üst Başlık ve Aksiyon Barı */}
      <div className="dashboard-header">
        <div className="dashboard-heading">
          <h1 className="dashboard-title">Şirket Ekipleri</h1>
          <p className="dashboard-subtitle">
            {isPatron
              ? 'Şirket bünyesindeki organizasyonel departmanlar, çalışma alanları ve aktif takımlar'
              : 'Atandığınız çalışma alanı ve ekip bilgileri'}
          </p>
        </div>

        <div className="dashboard-header-actions">
          <div className="dashboard-view-switch" role="tablist" aria-label="Şirket görünümü">
            <button
              type="button"
              role="tab"
              aria-selected={activeView === 'teams'}
              className={`dashboard-view-btn ${activeView === 'teams' ? 'is-active' : ''}`}
              onClick={() => setActiveView('teams')}
            >
              <IconLayers width={14} height={14} />
              <span>Ekipler</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeView === 'transparency'}
              className={`dashboard-view-btn ${activeView === 'transparency' ? 'is-active' : ''}`}
              onClick={() => setActiveView('transparency')}
            >
              <IconBuilding width={14} height={14} />
              <span>Tüm Ekipler (Şirket)</span>
            </button>
          </div>

          {isPatron && activeView === 'teams' && (
            <button type="button" className="btn-primary" onClick={handleOpenCreate}>
              <IconPlus width={16} height={16} />
              <span>Yeni Ekip Oluştur</span>
            </button>
          )}
        </div>
      </div>

      {activeView === 'transparency' ? (
        <Suspense fallback={<SkeletonSection rows={5} label="Şirket geneli ekip şeffaflığı yükleniyor..." />}>
          <OrgTransparencyView currentTeamId={user?.teamId ?? null} />
        </Suspense>
      ) : (
        <>
          {/* Durum Göstergeleri: Yükleniyor / Hata / Boş Liste */}
          {loading && <SkeletonCardGrid count={4} />}

          {error && !loading && (
            <div className="error-banner" role="alert">
              <div className="error-icon-wrap">
                <IconAlert width={20} height={20} />
              </div>
              <div className="error-content">
                <h4>Bağlantı Hatası</h4>
                <p>{error}</p>
                <button type="button" className="btn-retry" onClick={fetchTeams}>
                  Yeniden Dene
                </button>
              </div>
            </div>
          )}

          {!loading && !error && teams.length === 0 && (
            <EmptyState
              icon={<IconEmpty width={36} height={36} />}
              title="Henüz Ekip Bulunmuyor"
              description={
                isPatron
                  ? 'Şirket organizasyonunu başlatmak için ilk ekibinizi oluşturun.'
                  : 'Hesabınız henüz bir ekibe atanmadı. Patron yöneticinizle iletişime geçiniz.'
              }
              action={
                isPatron ? (
                  <button type="button" className="btn-primary" onClick={handleOpenCreate}>
                    <IconPlus width={16} height={16} />
                    <span>İlk Ekibi Oluştur</span>
                  </button>
                ) : null
              }
            />
          )}

          {/* Ekipler Grid Listesi */}
          {!loading && !error && teams.length > 0 && (
            <div className="teams-grid">
              {teams.map((team) => (
                <TeamCard
                  key={team.id ?? team.Id}
                  team={team}
                  canEdit={isPatron}
                  onEdit={handleOpenEdit}
                />
              ))}
            </div>
          )}
        </>
      )}

      {/* Ekip Ekleme / Düzenleme Modalı */}
      <TeamModal
        isOpen={isModalOpen}
        mode={modalMode}
        team={selectedTeam}
        onClose={() => setIsModalOpen(false)}
        onSave={handleSaveTeam}
      />
    </div>
  );
}
