import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Trash2, Loader2, LogIn } from 'lucide-react';
import { useState } from 'react';
import { deleteAccount, useAuth } from '@/services/auth/auth';
import { isApiError, isAuthError } from '@/services/authenticatedFetch';
import { createFileRoute, useNavigate } from '@tanstack/react-router';

type ActionState = {
  error?: string;
  success?: string;
  needsSignIn?: boolean;
};

export const Route = createFileRoute('/dashboard/security')({
  component: SecurityPage,
});

function SecurityPage() {
  const navigate = useNavigate();
  const { user, signOut } = useAuth();
  const [deleteState, setDeleteState] = useState<ActionState>({});
  const [isDeletePending, setIsDeletePending] = useState(false);

  const signInAgain = async () => {
    await signOut();
    navigate({ to: '/login', search: { redirect: '/dashboard/security' } });
  };

  const handleDeleteSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const confirmEmail = String(formData.get('confirmEmail') ?? '').trim();

    if (!user || confirmEmail.toLowerCase() !== user.email.toLowerCase()) {
      setDeleteState({ error: 'Type your account email exactly to confirm.' });
      return;
    }

    setIsDeletePending(true);
    setDeleteState({});

    try {
      await deleteAccount(formData);
      setDeleteState({ success: 'Account deleted successfully' });
      navigate({ to: '/' });
    } catch (error) {
      if (isApiError(error) && error.status === 403) {
        setDeleteState({
          error: 'For safety, deleting your account needs a sign-in from the last 10 minutes.',
          needsSignIn: true,
        });
      } else if (isAuthError(error)) {
        setDeleteState({ error: 'Your session ended. Sign in again.', needsSignIn: true });
      } else if (isApiError(error)) {
        setDeleteState({ error: error.message || 'Failed to delete account' });
      } else {
        setDeleteState({ error: 'Failed to delete account' });
      }
    } finally {
      setIsDeletePending(false);
    }
  };

  return (
    <section className="flex-1 p-0 md:p-4">
      <h1 className="text-lg lg:text-2xl font-medium bold text-foreground mb-6">
        Security Settings
      </h1>
      <Card className="mb-8">
        <CardHeader>
          <CardTitle>Sign-in</CardTitle>
          <CardDescription>
            You sign in through WorkOS. Passwords, multi-factor authentication, and connected
            providers are managed there, and this site does not store a password once your
            account is linked.
          </CardDescription>
        </CardHeader>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Delete Account</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-foreground mb-4">
            Account deletion cannot be undone. It needs a sign-in from the last 10 minutes.
          </p>
          <form onSubmit={handleDeleteSubmit} className="space-y-4">
            <div>
              <Label htmlFor="delete-confirm-email">
                Type <span className="font-medium">{user?.email}</span> to confirm
              </Label>
              <Input
                id="delete-confirm-email"
                name="confirmEmail"
                type="email"
                autoComplete="off"
                required
                maxLength={255}
              />
            </div>
            {deleteState.error && (
              <p className="text-red-500 text-sm">{deleteState.error}</p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                type="submit"
                variant="destructive"
                className="bg-red-600 hover:bg-red-700"
                disabled={isDeletePending}
              >
                {isDeletePending ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Deleting...
                  </>
                ) : (
                  <>
                    <Trash2 className="mr-2 h-4 w-4" />
                    Delete Account
                  </>
                )}
              </Button>
              {deleteState.needsSignIn && (
                <Button type="button" variant="outline" onClick={() => void signInAgain()}>
                  <LogIn className="mr-2 h-4 w-4" />
                  Sign in again
                </Button>
              )}
            </div>
          </form>
        </CardContent>
      </Card>
    </section>
  );
}
