import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { createFileRoute, useRouter } from '@tanstack/react-router';
import { Loader2 } from 'lucide-react';
import { glassCardClass } from '@/components/blog/ArticleRow';
import { ClientMark } from '@/components/oauth/ClientMark';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { consentReturnLabel, recognizeOauthClient } from '@/lib/oauth-clients';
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
  const [ready, setReady] = useState(false);

  const framed = typeof window !== 'undefined' && window.top !== window.self;
  const client = recognizeOauthClient({
    clientName,
    redirectUri: request.redirect_uri,
    clientId: request.client_id,
  });
  const returnsTo = consentReturnLabel(request.redirect_uri);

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
          setReady(true);
        }
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof ConsentError ? err.message : 'This request is not valid.');
        setReady(true);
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
      <ConsentStage>
        <ConsentCard>
          <p className="text-sm text-red-500">
            Open this page directly in your browser to approve MCP access.
          </p>
        </ConsentCard>
      </ConsentStage>
    );
  }

  if (!isAuthenticated) {
    return null;
  }

  return (
    <ConsentStage>
      <ConsentCard>
        {!ready && !error ? (
          <p className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            Checking the request
          </p>
        ) : (
          <div className="text-center">
            <ClientMark id={client.id} />
            <h1 className="mt-6 font-wordmark text-4xl leading-none tracking-tight">{client.name}</h1>
            {client.registeredName ? (
              <p className="mt-2 text-sm text-muted-foreground">Registered as {client.registeredName}</p>
            ) : null}
            <p className="mt-5 text-sm leading-relaxed text-foreground/90">
              Grants read and edit access to articles, pages, and projects
              {user?.email ? (
                <>
                  {' '}
                  as <span className="font-medium text-foreground">{user.email}</span>
                </>
              ) : null}
              .
            </p>
            {returnsTo ? (
              <p className="mt-4 text-sm text-muted-foreground">
                Returns to <span className="text-foreground/80">{returnsTo}</span>
              </p>
            ) : null}
            {request.redirect_uri && request.redirect_uri !== returnsTo ? (
              <p className="mt-1 break-all text-xs text-muted-foreground/80">{request.redirect_uri}</p>
            ) : null}
            {error ? <p className="mt-4 text-sm text-red-500">{error}</p> : null}
            {clientName ? (
              <div className="mt-8 grid grid-cols-2 gap-3">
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
            ) : null}
          </div>
        )}
      </ConsentCard>
    </ConsentStage>
  );
}

function ConsentStage({ children }: { children: ReactNode }) {
  return <div className="flex flex-1 items-center justify-center py-16">{children}</div>;
}

function ConsentCard({ children }: { children: ReactNode }) {
  return (
    <div className={cn('w-full max-w-[26rem] px-8 py-10 sm:px-10', glassCardClass)}>{children}</div>
  );
}
