import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Auth, Oauth } from "@/client";
import { generatedData } from "@/services/generatedClient";
import type { McpTokenResponse, ProtectedResourceMetadata } from "@/client/types.gen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export function McpSetup() {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Server URL from the API: PUBLIC_API_URL with /mcp appended.
  const resource = useQuery({
    queryKey: ["mcp-resource"],
    queryFn: () =>
      generatedData<ProtectedResourceMetadata>(Oauth.oauthProtectedResourceMcp()),
  });
  const mcpUrl = resource.data?.resource;

  const tokens = useQuery({
    queryKey: ["mcp-tokens"],
    queryFn: () => generatedData<McpTokenResponse[]>(Auth.authListMcpTokens()),
  });

  async function revoke(id: string) {
    setBusy(true);
    setError(null);
    try {
      await generatedData(Auth.authRevokeMcpToken({ path: { id } }));
      await queryClient.invalidateQueries({ queryKey: ["mcp-tokens"] });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not revoke access");
    } finally {
      setBusy(false);
    }
  }

  const active = (tokens.data ?? []).filter((token) => !token.revokedAt && token.clientName);

  return (
    <Card>
      <CardHeader>
        <CardTitle>MCP</CardTitle>
        <CardDescription>
          Connect an agent to this site.
          {mcpUrl ? ` The server is ${mcpUrl}.` : null}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <p>
          Add{" "}
          {mcpUrl ? <code className="text-xs">{mcpUrl}</code> : "the server URL"}{" "}
          as a remote MCP server in Claude, Codex, Cursor, or any client that supports OAuth. The
          client registers itself, opens this site in your browser, and you approve the connection
          here. There are no tokens to paste.
        </p>
        {resource.isError ? (
          <p className="text-destructive">Could not read the MCP server URL.</p>
        ) : null}
        {error ? <p className="text-destructive">{error}</p> : null}
        <ul className="divide-y divide-border rounded-md border border-border">
          {active.map((token) => (
            <li key={token.id} className="flex items-center justify-between gap-3 px-3 py-2">
              <span className="min-w-0 truncate">
                {token.clientName}
                <span className="ml-2 text-xs text-muted-foreground">{token.tokenPrefix}</span>
              </span>
              <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => revoke(token.id)}>
                Revoke
              </Button>
            </li>
          ))}
          {tokens.data && active.length === 0 ? (
            <li className="px-3 py-2 text-muted-foreground">No connected clients.</li>
          ) : null}
        </ul>
      </CardContent>
    </Card>
  );
}
