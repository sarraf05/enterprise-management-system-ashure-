import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import ErrorBoundary from './components/ErrorBoundary';
import ToastContainer from './components/ToastContainer';
import { SkeletonPage } from './components/Skeleton';
import AppShell from './components/AppShell';
import Dashboard from './pages/Dashboard';
import LandingPage from './pages/LandingPage';
import LoginPage from './pages/LoginPage';
import RegisterCompanyPage from './pages/RegisterCompanyPage';
import CompleteOnboardingModal from './components/CompleteOnboardingModal';
import './App.css';

// Heavy authenticated workspaces are code-split via React.lazy
const OverviewPage = lazy(() => import('./pages/OverviewPage'));
const TeamDetail = lazy(() => import('./pages/TeamDetail'));
const UsersManagement = lazy(() => import('./pages/UsersManagement'));
const MessagesView = lazy(() => import('./components/MessagesView'));
const OrgChartView = lazy(() => import('./components/OrgChartView'));
const CompanySettingsPage = lazy(() => import('./pages/CompanySettingsPage'));
const ProfilePage = lazy(() => import('./pages/ProfilePage'));

function ProtectedApp() {
  const { user, loading, isAuthenticated } = useAuth();

  if (loading) {
    return (
      <div className="auth-shell">
        <div className="state-container">
          <div className="spinner"></div>
          <p className="state-text">Oturum doğrulanıyor...</p>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterCompanyPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    );
  }

  if (user?.mustChangePassword || user?.profileCompleted === false) {
    return <CompleteOnboardingModal />;
  }

  return (
    <AppShell>
      <ToastContainer />
      <Suspense fallback={<SkeletonPage label="Çalışma alanı yükleniyor..." />}>
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/overview" element={<OverviewPage />} />
          <Route path="/teams/:id" element={<TeamDetail />} />
          <Route path="/messages" element={<MessagesView />} />
          <Route path="/users" element={<UsersManagement />} />
          <Route path="/org-chart" element={<OrgChartView />} />
          <Route path="/settings" element={<CompanySettingsPage />} />
          <Route path="/profile" element={<ProfilePage />} />
          <Route path="/login" element={<Navigate to="/" replace />} />
          <Route path="/register" element={<Navigate to="/" replace />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </AppShell>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <AuthProvider>
          <BrowserRouter>
            <ProtectedApp />
          </BrowserRouter>
        </AuthProvider>
      </ToastProvider>
    </ErrorBoundary>
  );
}

export default App;
