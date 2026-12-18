export type OauthClientId =
  | 'anthropic'
  | 'openai'
  | 'grok'
  | 'copilot'
  | 'vscode'
  | 'windsurf'
  | 'zed'
  | 'continue'
  | 'opencode'
  | 'goose'
  | 'cline'
  | 'raycast'
  | 'gemini'
  | 'unknown';

export type RecognizedClient = {
  id: OauthClientId;
  /** Name shown on the consent card. */
  name: string;
  /** Name the client registered, when it differs from the name we show. */
  registeredName: string | null;
};

type Signal = {
  name: string;
  host: string;
  protocol: string;
  clientId: string;
};

type Rule = {
  id: Exclude<OauthClientId, 'unknown'>;
  name: string;
  test: (signal: Signal) => boolean;
};

function hostIs(host: string, domains: string[]) {
  return domains.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

function named(value: string, pattern: RegExp) {
  return pattern.test(value);
}

/**
 * Known MCP clients, most specific first. Cursor registers under its old
 * name; the card shows the current X / Grok identity.
 */
const RULES: Rule[] = [
  {
    id: 'grok',
    name: 'Grok',
    test: ({ name, host, protocol, clientId }) =>
      protocol === 'cursor:' ||
      hostIs(host, ['cursor.com', 'cursor.sh', 'anysphere.com', 'x.ai', 'grok.com']) ||
      named(name, /\b(cursor|anysphere|grok|xai|x\.ai)\b/) ||
      named(clientId, /\b(cursor|anysphere|grok|xai)\b/),
  },
  {
    id: 'copilot',
    name: 'GitHub Copilot',
    test: ({ name, host, clientId }) =>
      named(name, /\bcopilot\b/) ||
      named(clientId, /\bcopilot\b/) ||
      hostIs(host, ['githubcopilot.com']),
  },
  {
    id: 'vscode',
    name: 'VS Code',
    test: ({ name, host, clientId }) =>
      named(name, /\b(vscode|vs code|visual studio code)\b/) ||
      named(clientId, /\bvscode\b/) ||
      hostIs(host, ['vscode.dev', 'visualstudio.com']),
  },
  {
    id: 'anthropic',
    name: 'Anthropic',
    test: ({ name, host, clientId }) =>
      named(name, /\b(anthropic|claude)\b/) ||
      named(clientId, /\b(anthropic|claude)\b/) ||
      hostIs(host, ['claude.ai', 'claude.com', 'anthropic.com']),
  },
  {
    id: 'openai',
    name: 'OpenAI',
    test: ({ name, host, clientId }) =>
      named(name, /\b(openai|chatgpt|chat gpt)\b/) ||
      named(clientId, /\b(openai|chatgpt)\b/) ||
      hostIs(host, ['openai.com', 'chatgpt.com']),
  },
  {
    id: 'windsurf',
    name: 'Windsurf',
    test: ({ name, host, clientId }) =>
      named(name, /\b(windsurf|codeium)\b/) ||
      named(clientId, /\b(windsurf|codeium)\b/) ||
      hostIs(host, ['windsurf.com', 'codeium.com']),
  },
  {
    id: 'zed',
    name: 'Zed',
    test: ({ name, host, clientId }) =>
      named(name, /\bzed\b/) || named(clientId, /\bzed\b/) || hostIs(host, ['zed.dev']),
  },
  {
    id: 'continue',
    name: 'Continue',
    test: ({ name, host, clientId }) =>
      named(name, /\bcontinue\b/) ||
      named(clientId, /\bcontinue\b/) ||
      hostIs(host, ['continue.dev']),
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    test: ({ name, host, clientId }) =>
      named(name, /\bopencode\b/) ||
      named(clientId, /\bopencode\b/) ||
      hostIs(host, ['opencode.ai']),
  },
  {
    id: 'goose',
    name: 'Goose',
    test: ({ name, clientId }) => named(name, /\bgoose\b/) || named(clientId, /\bgoose\b/),
  },
  {
    id: 'cline',
    name: 'Cline',
    test: ({ name, clientId }) => named(name, /\bcline\b/) || named(clientId, /\bcline\b/),
  },
  {
    id: 'raycast',
    name: 'Raycast',
    test: ({ name, host, clientId }) =>
      named(name, /\braycast\b/) || named(clientId, /\braycast\b/) || hostIs(host, ['raycast.com']),
  },
  {
    id: 'gemini',
    name: 'Gemini',
    test: ({ name, host, clientId }) =>
      named(name, /\b(gemini|google ai studio)\b/) ||
      named(clientId, /\bgemini\b/) ||
      hostIs(host, ['gemini.google.com', 'aistudio.google.com']),
  },
];

function signalFrom(input: {
  clientName?: string | null;
  redirectUri?: string | null;
  clientId?: string | null;
}): Signal {
  let host = '';
  let protocol = '';
  const redirectUri = input.redirectUri?.trim() ?? '';
  if (redirectUri) {
    try {
      const url = new URL(redirectUri);
      host = url.hostname.toLowerCase();
      protocol = url.protocol;
    } catch {
      host = '';
    }
  }
  return {
    name: (input.clientName ?? '').trim().toLowerCase(),
    host,
    protocol,
    clientId: (input.clientId ?? '').trim().toLowerCase(),
  };
}

export function recognizeOauthClient(input: {
  clientName?: string | null;
  redirectUri?: string | null;
  clientId?: string | null;
}): RecognizedClient {
  const registered = input.clientName?.trim() || null;
  const signal = signalFrom(input);
  const rule = RULES.find((candidate) => candidate.test(signal));
  if (!rule) {
    return {
      id: 'unknown',
      name: registered || 'An MCP client',
      registeredName: null,
    };
  }
  const sameName = registered?.toLowerCase() === rule.name.toLowerCase();
  return {
    id: rule.id,
    name: rule.name,
    registeredName: registered && !sameName ? registered : null,
  };
}

/** Host, or the custom-scheme origin, shown as where the client returns. */
export function consentReturnLabel(redirectUri?: string | null): string | null {
  const value = redirectUri?.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.host;
    return `${url.protocol}//${url.host}`;
  } catch {
    return value;
  }
}
