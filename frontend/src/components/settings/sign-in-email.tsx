import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { getAccount, updateSignInEmail, type AccountDetails } from '@/services/auth/auth';
import { isApiError, isAuthError } from '@/services/authenticatedFetch';

const MAX_PASSWORD_BYTES = 72;

type FormState = { error?: string; success?: string };

/**
 * The email this account signs in with. A WorkOS-linked account shows it
 * read-only, because WorkOS owns that address and the app copies it on the
 * next sign-in. A password account changes it here after confirming the
 * current password.
 */
export function SignInEmailCard() {
  const [account, setAccount] = useState<AccountDetails | null>(null);
  const [loadError, setLoadError] = useState('');
  const [state, setState] = useState<FormState>({});
  const [isPending, setIsPending] = useState(false);

  useEffect(() => {
    let active = true;
    getAccount()
      .then((details) => {
        if (active) setAccount(details);
      })
      .catch(() => {
        if (active) setLoadError('Could not load your sign-in email.');
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!account) return;
    const form = event.currentTarget;
    const formData = new FormData(form);
    const email = String(formData.get('email') ?? '').trim();
    const currentPassword = String(formData.get('currentPassword') ?? '');

    if (!email) {
      setState({ error: 'Enter an email address.' });
      return;
    }
    if (email === account.email) {
      setState({ error: 'That is already your sign-in email.' });
      return;
    }
    if (!currentPassword) {
      setState({ error: 'Enter your current password to change your email.' });
      return;
    }
    if (new TextEncoder().encode(currentPassword).length > MAX_PASSWORD_BYTES) {
      setState({ error: 'Password must be at most 72 bytes when UTF-8 encoded.' });
      return;
    }

    setIsPending(true);
    setState({});
    try {
      await updateSignInEmail(account.name, email, currentPassword);
      setAccount({ ...account, email });
      setState({ success: 'Sign-in email updated.' });
      form.reset();
    } catch (error) {
      if (isAuthError(error)) {
        setState({ error: 'Current password is incorrect.' });
      } else if (isApiError(error) && error.status === 409) {
        setState({ error: 'Another account already uses that email.' });
      } else if (isApiError(error)) {
        setState({ error: error.message || 'Could not update your email.' });
      } else {
        setState({ error: 'Could not update your email.' });
      }
    } finally {
      setIsPending(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Sign-in email</CardTitle>
        <CardDescription>
          {account?.workosLinked
            ? 'This account signs in through WorkOS. Change your email there; it updates here the next time you sign in.'
            : 'The email you sign in with. It is private and separate from your public email.'}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {loadError && <p className="text-sm text-red-500">{loadError}</p>}
        {!account && !loadError && (
          <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading" />
        )}
        {account && account.workosLinked && (
          <p className="text-sm" data-testid="sign-in-email">{account.email}</p>
        )}
        {account && !account.workosLinked && (
          <form className="space-y-4" onSubmit={handleSubmit}>
            <p className="text-sm text-muted-foreground">
              Current: <span className="text-foreground" data-testid="sign-in-email">{account.email}</span>
            </p>
            <div className="space-y-2">
              <Label htmlFor="sign-in-email-new">New email</Label>
              <Input
                id="sign-in-email-new"
                name="email"
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                required
              />
              <p className="text-xs text-muted-foreground">
                Use the email you will sign in with through WorkOS, so the two accounts link.
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="sign-in-email-password">Current password</Label>
              <Input
                id="sign-in-email-password"
                name="currentPassword"
                type="password"
                autoComplete="current-password"
                required
              />
            </div>
            {state.error && <p className="text-sm text-red-500">{state.error}</p>}
            {state.success && <p className="text-sm text-green-500">{state.success}</p>}
            <Button type="submit" disabled={isPending}>
              {isPending ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Saving...
                </>
              ) : (
                'Change email'
              )}
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
