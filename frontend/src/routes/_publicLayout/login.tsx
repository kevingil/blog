import { useState, useEffect } from 'react';
import { useRouter } from '@tanstack/react-router';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';
import { Orbit as OrbitIcon, Loader2 } from 'lucide-react';
import { startWorkosLogin, useAuth } from '../../services/auth/auth';
import { rememberNextPath, safeNextPath } from '../../services/auth/session';
import { isApiError } from '../../services/authenticatedFetch';
import { createFileRoute } from '@tanstack/react-router';

/**
 * A direct Google button skips the AuthKit page, but WorkOS answers
 * `{"message":"Not Found"}` unless Google OAuth is set up for this WorkOS
 * environment (production needs your own Google client credentials). Off
 * unless the build sets VITE_WORKOS_GOOGLE=true. AuthKit lists Google on its
 * own page once it is enabled there.
 */
const SHOW_GOOGLE_BUTTON = import.meta.env.VITE_WORKOS_GOOGLE === 'true';

export const Route = createFileRoute('/_publicLayout/login')({
  component: Login,
  validateSearch: (search: Record<string, unknown>): { redirect?: string } => ({
    redirect: typeof search.redirect === 'string' ? search.redirect : undefined,
  }),
});

function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState<'password' | 'Google' | 'authkit' | null>(null);
  const busy = pending !== null;
  const router = useRouter();
  const { redirect } = Route.useSearch();
  const { login, isAuthenticated } = useAuth();
  const nextPath = safeNextPath(redirect);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (new TextEncoder().encode(password).length > 72) {
      setError('Invalid email or password');
      return;
    }
    setPending('password');

    try {
      await login(email, password);
    } catch (err) {
      setError(
        isApiError(err) && err.status === 429
          ? 'Too many sign-in attempts. Try again in a few minutes.'
          : 'Invalid email or password. If you have signed in with WorkOS before, use Continue above.',
      );
    } finally {
      setPending(null);
    }
  };

  useEffect(() => {
    if (isAuthenticated) {
      router.history.replace(nextPath);
    }
  }, [isAuthenticated, nextPath, router]);

  const startProvider = async (provider: string) => {
    setError('');
    setPending(provider === 'authkit' ? 'authkit' : 'Google');
    rememberNextPath(nextPath);
    try {
      await startWorkosLogin(provider);
    } catch (err) {
      setError(isApiError(err) ? err.message : 'Could not start sign-in');
      setPending(null);
    }
  };

  return (
    <div className="flex flex-col justify-center py-12 px-4 sm:px-6 lg:px-8">
      <div className="sm:mx-auto sm:w-full sm:max-w-md">
        <div className="flex justify-center">
          <OrbitIcon className="h-12 w-12 text-primary" />
        </div>
        <h2 className="mt-6 text-center text-3xl font-extrabold">
          Sign in to your account
        </h2>
      </div>

      <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-md space-y-6">
        <div className="space-y-3">
          <Button
            type="button"
            className="w-full flex justify-center items-center h-12 px-4 border border-transparent rounded-full shadow-sm text-sm font-medium text-white bg-primary hover:bg-primary/80 focus:outline-none"
            disabled={busy}
            onClick={() => startProvider('authkit')}
          >
            {pending === 'authkit' ? (
              <Loader2 className="animate-spin h-4 w-4" />
            ) : (
              'Continue'
            )}
          </Button>
          {SHOW_GOOGLE_BUTTON && (
            <Button
              type="button"
              variant="outline"
              className="w-full flex justify-center items-center h-12 rounded-full text-sm font-medium"
              disabled={busy}
              onClick={() => startProvider('Google')}
            >
              {pending === 'Google' ? (
                <Loader2 className="animate-spin h-4 w-4" />
              ) : (
                'Continue with Google'
              )}
            </Button>
          )}
          <p className="text-center text-sm text-muted-foreground">
            Signing in with the same verified email links your existing account. After that it
            signs in only this way, and its password is removed.
          </p>
        </div>
        {error && <div className="text-red-500 text-sm">{error}</div>}
        <form className="space-y-6" onSubmit={handleSubmit}>
          <p className="text-sm font-medium">Or use your password</p>
          <p className="text-xs text-muted-foreground">
            Only for accounts not yet linked. This option is going away.
          </p>
          <div>
            <Label htmlFor="email" className="block text-sm font-medium">
              Email
            </Label>
            <div className="mt-1">
              <Input
                id="email"
                name="email"
                type="email"
                autoComplete="email"
                required
                maxLength={255}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="appearance-none rounded-full relative block w-full h-12 border border-gray-300 focus:outline-none focus:z-10 sm:text-sm"
                placeholder="Enter your email"
              />
            </div>
          </div>

          <div>
            <Label htmlFor="password" className="block text-sm font-medium">
              Password
            </Label>
            <div className="mt-1">
              <Input
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                minLength={8}
                maxLength={72}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="appearance-none rounded-full relative block w-full h-12 border border-gray-300 focus:outline-none focus:z-10 sm:text-sm"
                placeholder="Enter your password"
              />
            </div>
          </div>

          <div>
            <Button
              type="submit"
              className="w-full flex justify-center items-center h-12 px-4 border border-transparent rounded-full shadow-sm text-sm font-medium text-white bg-primary hover:bg-primary/80 focus:outline-none"
              disabled={busy}
            >
              {pending === 'password' ? (
                <>
                  <Loader2 className="animate-spin mr-2 h-4 w-4" />
                  Loading...
                </>
              ) : (
                'Sign in'
              )}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
