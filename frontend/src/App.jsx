import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import ErrorBoundary from './components/ErrorBoundary';
import ToastContainer from './components/ToastContainer';
import { SkeletonPage } from './components/Skeleton';
import Navbar from './components/Navbar';
import Dashboard from './pages/Dashboard';
import LandingPage from './pages/LandingPage';
import LoginPage from './pages/LoginPage';
import RegisterCompanyPage from './pages/RegisterCompanyPage';
import ForceChangePasswordModal from './components/ForceChangePasswordModal';
import './App.css';

// Heavy authenticated workspaces are code-split via React.lazy
const TeamDetail = lazy(() => import('./pages/TeamDetail'));
const UsersManagement = lazy(() => import('./pages/UsersManagement'));
const MessagesView = lazy(() => import('./components/MessagesView'));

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

  if (user?.mustChangePassword) {
    return <ForceChangePasswordModal />;
  }

  return (
    <div className="app">
      <Navbar />
      <ToastContainer />
      <main className="main-content">
        <Suspense fallback={<SkeletonPage label="Çalışma alanı yükleniyor..." />}>
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/teams/:id" element={<TeamDetail />} />
            <Route path="/messages" element={<MessagesView />} />
            <Route path="/users" element={<UsersManagement />} />
            <Route path="/login" element={<Navigate to="/" replace />} />
            <Route path="/register" element={<Navigate to="/" replace />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </main>
    </div>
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
