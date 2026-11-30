import React, { useCallback, useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LandingPage } from './pages/LandingPage';
import { LoginPage } from './pages/LoginPage';
import { LeadPortal } from './pages/LeadPortal';
import { SalesRepPortal } from './pages/SalesRepPortal';
import { ManagerDashboard } from './pages/ManagerDashboard';
import type { SessionUser, UserRoleCode } from './types';

type RoutePath = '/' | '/login' | '/lead' | '/rep' | '/manager';

function roleHomeRoute(role: UserRoleCode): RoutePath {
  if (role === 'manager') return '/manager';
  if (role === 'sales_rep') return '/rep';
  return '/lead';
}

function normalizePath(pathname: string): RoutePath {
  if (
    pathname === '/login' ||
    pathname === '/lead' ||
    pathname === '/rep' ||
    pathname === '/manager'
  ) {
    return pathname;
  }
  return '/';
}

function AppRouter() {
  const { user, logout } = useAuth();
  const [route, setRoute] = useState<RoutePath>(() => normalizePath(window.location.pathname));

  const navigate = useCallback((nextPath: RoutePath) => {
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath);
    }
    setRoute(nextPath);
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setRoute(normalizePath(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Client-side RBAC route guard (paired with server-side RBAC on every API)
  useEffect(() => {
    if ((route === '/lead' || route === '/rep' || route === '/manager') && !user) {
      navigate('/login');
      return;
    }
    if (user) {
      const expected = roleHomeRoute(user.role);
      if (route === '/login' || (route !== '/' && route !== expected)) {
        navigate(expected);
      }
    }
  }, [route, user, navigate]);

  const handleAuthenticated = useCallback(
    (signedInUser: SessionUser) => {
      navigate(roleHomeRoute(signedInUser.role));
    },
    [navigate]
  );

  const handleLogout = useCallback(async () => {
    await logout();
    navigate('/');
  }, [logout, navigate]);

  if (route === '/login') {
    return (
      <LoginPage
        onBackHome={() => navigate('/')}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  if (route === '/lead' && user?.role === 'lead') {
    return <LeadPortal user={user} onLogout={handleLogout} />;
  }

  if (route === '/rep' && user?.role === 'sales_rep') {
    return <SalesRepPortal user={user} onLogout={handleLogout} />;
  }

  if (route === '/manager' && user?.role === 'manager') {
    return <ManagerDashboard user={user} onLogout={handleLogout} />;
  }

  return <LandingPage onNavigateLogin={() => navigate(user ? roleHomeRoute(user.role) : '/login')} />;
}

export default function App() {
  return (
    <AuthProvider>
      <AppRouter />
    </AuthProvider>
  );
}
