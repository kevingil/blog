import { useEffect, useState } from 'react';
import { createFileRoute, Link, useRouter } from '@tanstack/react-router';
import { Loader2 } from 'lucide-react';
import { completeWorkosLogin } from '../../services/auth/auth';
import { takeNextPath } from '../../services/auth/session';
import { isApiError, isAuthError } from '../../services/authenticatedFetch';

export const Route = createFileRoute('/_publicLayout/login_/callback')({
  component: WorkosCallback,
  validateSearch: (search: Record<string, unknown>): {
    code?: string;
    state?: string;
    error?: string;
  } => ({
    code: typeof search.code === 'string' ? search.code : undefined,
    state: typeof search.state === 'string' ? search.state : undefined,
    error: typeof search.error === 'string' ? search.error : undefined,
  }),
});

function WorkosCallback() {
  const search = Route.useSearch();
  const router = useRouter();
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    const finish = async () => {
      if (search.error) {
        setError(search.error === 'access_denied' ? 'Sign-in was cancelled.' : 'Sign-in failed.');
        return;
      }
      if (!search.code || !search.state) {
        setError('Sign-in did not return a code.');
        return;
      }
      try {
        await completeWorkosLogin(search.code, search.state);
        if (!cancelled) {
          router.history.replace(takeNextPath());
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            isApiError(err) || isAuthError(err) ? err.message : 'Could not finish sign-in.',
          );
        }
      }
    };
    void finish();
    return () => {
      cancelled = true;
    };
  }, [router, search.code, search.error, search.state]);

  return (
    <div className="flex flex-col items-center justify-center py-24 px-4 text-center">
      {error ? (
        <>
          <p className="text-red-500 text-sm">{error}</p>
          <Link to="/login" className="mt-4 text-sm underline">
            Back to sign in
          </Link>
        </>
      ) : (
        <p className="flex items-center gap-2 text-sm">
          <Loader2 className="animate-spin h-4 w-4" />
          Signing in
        </p>
      )}
    </div>
  );
}
