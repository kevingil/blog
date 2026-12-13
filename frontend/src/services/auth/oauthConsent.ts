import { Oauth } from '@/client';
import type { OauthAuthorizeRequest } from '@/client';
import '../generatedClient';

/** The OAuth parameters `/oauth/authorize` forwarded to the consent page. */
export const OAUTH_PARAMS = [
  'response_type',
  'client_id',
  'redirect_uri',
  'code_challenge',
  'code_challenge_method',
  'state',
  'scope',
] as const;

export type ConsentPreview =
  | { kind: 'consent'; clientName: string }
  | { kind: 'redirect'; redirectTo: string };

export class ConsentError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ConsentError';
    this.status = status;
  }
}

function failure(error: unknown, status: number): ConsentError {
  const body = error as { error_description?: string; error?: string } | undefined;
  return new ConsentError(
    body?.error_description || body?.error || 'The request could not be completed.',
    status,
  );
}

export async function previewConsent(request: OauthAuthorizeRequest): Promise<ConsentPreview> {
  const result = await Oauth.oauthAuthorizePreview({ body: request });
  if (result.error !== undefined || !result.data) {
    throw failure(result.error, result.response?.status ?? 0);
  }
  if (result.data.redirectTo) {
    return { kind: 'redirect', redirectTo: result.data.redirectTo };
  }
  return { kind: 'consent', clientName: result.data.clientName ?? 'An MCP client' };
}

/** Sends the decision with the signed-in session and returns where to go next. */
export async function decideConsent(
  request: OauthAuthorizeRequest,
  decision: 'approve' | 'deny',
): Promise<string> {
  const result = await Oauth.oauthAuthorizeDecision({ body: { ...request, decision } });
  if (result.error !== undefined || !result.data) {
    throw failure(result.error, result.response?.status ?? 0);
  }
  return result.data.redirectTo;
}
