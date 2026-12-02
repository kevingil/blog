import ArticleEditor from '@/components/blog/Editor';
import { useAuth } from '@/services/auth/auth';
import { redirect } from '@tanstack/react-router';
import { createFileRoute } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { useAdminDashboard } from '@/services/dashboard/dashboard';

export const Route = createFileRoute('/dashboard/blog/new')({
  component: NewArticlePage,
});

function NewArticlePage() {
  const { user } = useAuth();
  const { setPageTitle } = useAdminDashboard();
  const [session, setSession] = useState(0);

  useEffect(() => {
    setPageTitle("New Article");
  }, [setPageTitle]);

  useEffect(() => {
    const reset = () => setSession((value) => value + 1);
    window.addEventListener("writing-session-reset", reset);
    return () => window.removeEventListener("writing-session-reset", reset);
  }, []);

  if (!user) {
    redirect({ to: '/login' });
  }

  return (
    <ArticleEditor key={session} isNew={true} />
  );
}
