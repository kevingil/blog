import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { createFileRoute, useRouter } from '@tanstack/react-router';
import { Loader2 } from 'lucide-react';
import { glassCardClass } from '@/components/blog/ArticleRow';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useAuth } from '@/services/auth/auth';
import {
  OAUTH_PARAMS,
  ConsentError,
  decideConsent,
  previewConsent,
} from '@/services/auth/oauthConsent';
import type { OauthAuthorizeRequest } from '@/client';

type ConsentSearch = Partial<Record<(typeof OAUTH_PARAMS)[number], string>>;

export const Route = createFileRoute('/_publicLayout/oauth/consent')({
  component: OauthConsent,
  validateSearch: (search: Record<string, unknown>): ConsentSearch => {
    const out: ConsentSearch = {};
    for (const key of OAUTH_PARAMS) {
      const value = search[key];
      if (typeof value === 'string') out[key] = value;
    }
    return out;
  },
});

/**
 * MCP clients send people here from `/oauth/authorize`. A signed-in admin
 * approves with their WorkOS session; nobody types a password.
 */
function OauthConsent() {
  const search = Route.useSearch();
  const router = useRouter();
  const { isAuthenticated, user } = useAuth();
  const request = useMemo<OauthAuthorizeRequest>(() => ({ ...search }), [search]);
  const [clientName, setClientName] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState<'approve' | 'deny' | null>(null);

  const framed = typeof window !== 'undefined' && window.top !== window.self;

  useEffect(() => {
    if (framed) return;
    if (!isAuthenticated) {
      const here = `${window.location.pathname}${window.location.search}`;
      router.history.replace(`/login?redirect=${encodeURIComponent(here)}`);
      return;
    }
    let active = true;
    previewConsent(request)
      .then((preview) => {
        if (!active) return;
        if (preview.kind === 'redirect') {
          window.location.assign(preview.redirectTo);
        } else {
          setClientName(preview.clientName);
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof ConsentError ? err.message : 'This request is not valid.');
      });
    return () => {
      active = false;
    };
  }, [framed, isAuthenticated, request, router]);

  const decide = async (decision: 'approve' | 'deny') => {
    setPending(decision);
    setError('');
    try {
      const redirectTo = await decideConsent(request, decision);
      window.location.assign(redirectTo);
    } catch (err) {
      if (err instanceof ConsentError && err.status === 403) {
        setError('Only an admin account can connect MCP clients.');
      } else if (err instanceof ConsentError && err.status === 401) {
        setError('Your session ended. Sign in again to continue.');
      } else {
        setError(err instanceof Error ? err.message : 'Could not complete the request.');
      }
      setPending(null);
    }
  };

  // One click grants access, so never let another site frame this page.
  if (framed) {
    return (
      <ConsentCard>
        <p className="text-sm text-red-500">
          Open this page directly in your browser to approve MCP access.
        </p>
      </ConsentCard>
    );
  }

  if (!isAuthenticated) {
    return null;
  }

  return (
    <ConsentCard>
      <h1 className="mb-6 text-3xl font-bold">Approve MCP access</h1>
      {error && <p className="text-sm text-red-500">{error}</p>}
      {!clientName && !error && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Checking the request
        </p>
      )}
      {clientName && (
        <div className="space-y-4">
          <p className="text-sm leading-relaxed">
            <span className="font-medium">{clientName}</span> wants to read and edit this
            blog&apos;s content as <span className="font-medium">{user?.email}</span>.
          </p>
          {request.redirect_uri && (
            <p className="break-all text-sm text-muted-foreground">
              It will return to {request.redirect_uri}
            </p>
          )}
          <div className="flex gap-3">
            <Button onClick={() => void decide('approve')} disabled={pending !== null}>
              {pending === 'approve' ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Approve'}
            </Button>
            <Button
              variant="outline"
              onClick={() => void decide('deny')}
              disabled={pending !== null}
            >
              {pending === 'deny' ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Deny'}
            </Button>
          </div>
        </div>
      )}
    </ConsentCard>
  );
}

function ConsentCard({ children }: { children: ReactNode }) {
  return (
    <div className="py-8">
      <div className={cn('mx-auto max-w-4xl p-5 sm:p-8', glassCardClass)}>{children}</div>
    </div>
  );
}
