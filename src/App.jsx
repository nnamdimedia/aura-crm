/**
 * @purpose Root router, Supabase session gate, and persistent mobile shell for AuraCRM.
 * @invariants Uses HashRouter for GitHub Pages compatibility; preloads secondary routes during browser idle time for zero-lag mobile tab switching.
 * @touches src/lib/supabase.js, src/views/*, src/styles/theme.css
 */
import { lazy, Suspense, useEffect, useState } from 'react';
import { HashRouter as Router, Routes, Route, NavLink, Navigate, useLocation } from 'react-router-dom';
import { supabase } from './lib/supabase';

import Login from './views/Login';
import Dashboard from './views/Dashboard';

const Contacts = lazy(() => import('./views/Contacts'));
const Contact = lazy(() => import('./views/Contact'));
const Capture = lazy(() => import('./views/Capture'));
const Release = lazy(() => import('./views/Release'));
const Research = lazy(() => import('./views/Research'));

function NavBar() {
  const loc = useLocation();
  if (loc.pathname.startsWith('/contact/')) return null;

  const items = [
    { to: '/dashboard', icon: '⚡', label: 'Dashboard' },
    { to: '/contacts',  icon: '👥', label: 'Contacts'  },
    { to: '/capture',   icon: '📷', label: 'Capture'   },
    { to: '/release',   icon: '📄', label: 'Release'   },
    { to: '/research',  icon: '🔬', label: 'Research'  },
  ];

  return (
    <nav className="bottom-nav">
      {items.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}
        >
          <span className="nav-icon">{item.icon}</span>
          {item.label}
        </NavLink>
      ))}
    </nav>
  );
}

function AppHeader({ user, onSignOut }) {
  const loc = useLocation();
  const isContact = loc.pathname.startsWith('/contact/');

  return (
    <header className="app-header">
      {isContact ? (
        <button className="btn btn-ghost" onClick={() => window.history.back()}>
          ← Back
        </button>
      ) : (
        <span className="brand">ΛURΛ</span>
      )}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <span style={{ fontSize: '.6rem', color: 'var(--text-muted)', fontWeight: 700, letterSpacing: '1px' }}>
          {user?.email?.split('@')[0]?.toUpperCase()}
        </span>
        <button className="btn btn-ghost btn-sm" onClick={onSignOut}>
          EXIT
        </button>
      </div>
    </header>
  );
}

export default function App() {
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session: activeSession } }) => {
      setSession(activeSession);
      setLoading(false);
    });
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
    });
    return () => subscription.unsubscribe();
  }, []);

  // Preload secondary route chunks during browser idle time after login
  useEffect(() => {
    if (!session) return;
    const warmRoutes = () => {
      import('./views/Contacts');
      import('./views/Contact');
      import('./views/Capture');
      import('./views/Release');
      import('./views/Research');
    };
    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      const id = window.requestIdleCallback(warmRoutes, { timeout: 1500 });
      return () => window.cancelIdleCallback(id);
    }
    const timer = setTimeout(warmRoutes, 400);
    return () => clearTimeout(timer);
  }, [session]);

  if (loading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh', background: '#0A0A0A' }}>
        <div className="spinner" />
      </div>
    );
  }

  if (!session) return <Login />;

  const handleSignOut = async () => {
    await supabase.auth.signOut();
  };

  return (
    <Router>
      <AppHeader user={session.user} onSignOut={handleSignOut} />
      <main className="app-content">
        <Suspense fallback={<div className="spinner" />}>
          <Routes>
            <Route path="/"            element={<Navigate to="/dashboard" replace />} />
            <Route path="/dashboard"   element={<Dashboard />} />
            <Route path="/contacts"    element={<Contacts />} />
            <Route path="/contact/:id" element={<Contact />} />
            <Route path="/capture"     element={<Capture />} />
            <Route path="/release"     element={<Release />} />
            <Route path="/research"    element={<Research />} />
            <Route path="*"            element={<Navigate to="/dashboard" replace />} />
          </Routes>
        </Suspense>
      </main>
      <NavBar />
    </Router>
  );
}