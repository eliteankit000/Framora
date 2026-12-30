import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import DesktopWorkspace from './pages/DesktopWorkspace';
import { useAuth } from './lib/auth';
import { isTauriDesktop } from './lib/desktop-bridge';
import { ButtonLink, Card, EmptyState, Skeleton } from './components/ui';
import { Icon } from './components/Icons';

const Landing = lazy(() => import('./pages/Landing'));
const AuthSplitRoute = lazy(() =>
  import('./pages/Auth').then((m) => ({ default: m.AuthSplitRoute })),
);
const ForgotPassword = lazy(() =>
  import('./pages/Auth').then((m) => ({ default: m.ForgotPassword })),
);
const ResetPassword = lazy(() =>
  import('./pages/Auth').then((m) => ({ default: m.ResetPassword })),
);
const VerifyEmail = lazy(() =>
  import('./pages/Auth').then((m) => ({ default: m.VerifyEmail })),
);

const LegacyClaudeShell = lazy(() =>
  import('./claude-shell/ClaudeCodeShell').then((m) => ({ default: m.ClaudeCodeShell })),
);

const routeFallback = <div className="min-h-screen bg-bg" />;

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-bg">
        <div className="w-full max-w-md space-y-3 px-6">
          <Skeleton className="h-6 w-40" />
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
        </div>
      </div>
    );
  }
  if (!user) {
    return (
      <Navigate
        to="/signin"
        replace
        state={{ from: `${location.pathname}${location.search}${location.hash}` }}
      />
    );
  }
  return <>{children}</>;
}

export default function App() {
  const desktopShell = isTauriDesktop();
  return (
    <Routes>
      <Route
        path="/"
        element={
          desktopShell ? (
            <DesktopWorkspace />
          ) : (
            <Suspense fallback={routeFallback}>
              <Landing />
            </Suspense>
          )
        }
      />
      <Route path="/desktop" element={<DesktopWorkspace />} />
      <Route path="/code" element={<Navigate to="/legacy-ui" replace />} />
      <Route path="/classic" element={<Navigate to="/" replace />} />
      <Route
        element={
          <Suspense fallback={routeFallback}>
            <AuthSplitRoute />
          </Suspense>
        }
      >
        <Route path="/signin" element={null} />
        <Route path="/signup" element={null} />
      </Route>
      <Route
        path="/forgot-password"
        element={
          <Suspense fallback={routeFallback}>
            <ForgotPassword />
          </Suspense>
        }
      />
      <Route
        path="/reset-password"
        element={
          <Suspense fallback={routeFallback}>
            <ResetPassword />
          </Suspense>
        }
      />
      <Route
        path="/verify-email"
        element={
          <Suspense fallback={routeFallback}>
            <VerifyEmail />
          </Suspense>
        }
      />

      {/* Main FRAMORA workspace entry point */}
      <Route
        path="/legacy-ui"
        element={
          <RequireAuth>
            <Suspense
              fallback={
                <div className="flex min-h-screen items-center justify-center bg-bg text-sm text-muted">
                  Loading workspace…
                </div>
              }
            >
              <LegacyClaudeShell />
            </Suspense>
          </RequireAuth>
        }
      />

      {/* Redirect /app, /app/studios/*, and legacy shell routes strictly to /legacy-ui */}
      <Route path="/app/studios/*" element={<Navigate to="/legacy-ui" replace />} />
      <Route path="/app/studios" element={<Navigate to="/legacy-ui" replace />} />
      <Route path="/app/*" element={<Navigate to="/legacy-ui" replace />} />
      <Route path="/app" element={<Navigate to="/legacy-ui" replace />} />

      <Route
        path="*"
        element={
          <main
            id="main-content"
            tabIndex={-1}
            className="flex min-h-screen items-center justify-center bg-bg px-6 focus:outline-none"
          >
            <Card className="max-w-md">
              <EmptyState
                headingLevel="h1"
                icon={<Icon.search size={18} />}
                title="Page not found"
                description="That route does not exist."
                action={
                  <ButtonLink to="/legacy-ui" variant="primary">
                    Back to workspace
                  </ButtonLink>
                }
              />
            </Card>
          </main>
        }
      />
    </Routes>
  );
}
