import { describe, expect, test } from 'bun:test';
import { consentReturnLabel, recognizeOauthClient } from './oauth-clients';

describe('recognizeOauthClient', () => {
  test('names Claude and claude.ai as Anthropic', () => {
    expect(
      recognizeOauthClient({
        clientName: 'Claude',
        redirectUri: 'https://claude.ai/api/mcp/auth_callback',
      }),
    ).toEqual({ id: 'anthropic', name: 'Anthropic', registeredName: 'Claude' });
  });

  test('names ChatGPT as OpenAI from the host alone', () => {
    expect(
      recognizeOauthClient({
        clientName: null,
        redirectUri: 'https://chatgpt.com/connector_platform_oauth_redirect',
      }).id,
    ).toBe('openai');
  });

  test('shows Cursor as Grok', () => {
    expect(
      recognizeOauthClient({
        clientName: 'Cursor',
        redirectUri: 'cursor://anysphere.cursor-mcp/oauth/callback',
        clientId: 'cursor',
      }),
    ).toEqual({ id: 'grok', name: 'Grok', registeredName: 'Cursor' });
  });

  test('matches Grok and x.ai directly', () => {
    expect(
      recognizeOauthClient({
        clientName: 'Grok',
        redirectUri: 'https://accounts.x.ai/oauth/callback',
      }),
    ).toEqual({ id: 'grok', name: 'Grok', registeredName: null });
  });

  test('keeps an unrecognized local client under its registered name', () => {
    expect(
      recognizeOauthClient({
        clientName: 'Desk Notes',
        redirectUri: 'http://127.0.0.1:3333/callback',
      }),
    ).toEqual({ id: 'unknown', name: 'Desk Notes', registeredName: null });
  });

  test('recognizes other MCP apps from the client name', () => {
    expect(recognizeOauthClient({ clientName: 'Windsurf' }).name).toBe('Windsurf');
    expect(recognizeOauthClient({ clientName: 'Zed' }).name).toBe('Zed');
    expect(recognizeOauthClient({ clientName: 'Continue' }).name).toBe('Continue');
    expect(recognizeOauthClient({ clientName: 'OpenCode' }).name).toBe('OpenCode');
    expect(recognizeOauthClient({ clientName: 'Goose' }).name).toBe('Goose');
    expect(recognizeOauthClient({ clientName: 'Cline' }).name).toBe('Cline');
    expect(recognizeOauthClient({ clientName: 'Raycast' }).name).toBe('Raycast');
    expect(recognizeOauthClient({ clientName: 'GitHub Copilot' }).name).toBe('GitHub Copilot');
    expect(recognizeOauthClient({ clientName: 'VS Code' }).name).toBe('VS Code');
    expect(recognizeOauthClient({ clientName: 'Gemini' }).id).toBe('gemini');
  });
});

describe('consentReturnLabel', () => {
  test('uses the host for https and the origin for a custom scheme', () => {
    expect(consentReturnLabel('https://claude.ai/api/mcp/auth_callback')).toBe('claude.ai');
    expect(consentReturnLabel('cursor://anysphere.cursor-mcp/oauth/callback')).toBe(
      'cursor://anysphere.cursor-mcp',
    );
  });
});
