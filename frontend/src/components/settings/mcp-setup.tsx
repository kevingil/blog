import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Auth } from "@/client";
import { generatedData } from "@/services/generatedClient";
import { VITE_API_BASE_URL } from "@/services/constants";
import type { McpTokenCreatedResponse, McpTokenResponse } from "@/client/types.gen";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

const mcpUrl = `${VITE_API_BASE_URL.replace(/\/$/, "")}/mcp`;

export function McpSetup() {
  const queryClient = useQueryClient();
  const [name, setName] = useState("Cursor");
  const [created, setCreated] = useState<McpTokenCreatedResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const tokens = useQuery({
    queryKey: ["mcp-tokens"],
    queryFn: () => generatedData<McpTokenResponse[]>(Auth.authListMcpTokens()),
  });

  async function createToken(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const token = await generatedData<McpTokenCreatedResponse>(
        Auth.authCreateMcpToken({ body: { name: name.trim() || "MCP" } }),
      );
      setCreated(token);
      await queryClient.invalidateQueries({ queryKey: ["mcp-tokens"] });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create a token");
    } finally {
      setBusy(false);
    }
  }

  async function revoke(id: string) {
    setBusy(true);
    setError(null);
    try {
      await generatedData(Auth.authRevokeMcpToken({ path: { id } }));
      await queryClient.invalidateQueries({ queryKey: ["mcp-tokens"] });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not revoke the token");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>MCP</CardTitle>
        <CardDescription>
          Connect an agent to this site. The server is {mcpUrl}.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <p>
          Cursor can use a bearer token. Create one here, then set the MCP server URL to{" "}
          <code className="text-xs">{mcpUrl}</code> with header{" "}
          <code className="text-xs">Authorization: Bearer …</code>. The secret is shown once.
        </p>
        <p>
          Claude and Codex often connect with OAuth instead of a pasted token. Point them at the
          same URL. This API publishes the protected-resource and authorization-server metadata,
          so the client can register and you approve the login in the browser.
        </p>
        <form onSubmit={createToken} className="flex flex-wrap items-end gap-2">
          <div className="space-y-1">
            <Label htmlFor="mcp-token-name">Token name</Label>
            <Input
              id="mcp-token-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              className="w-48"
            />
          </div>
          <Button type="submit" disabled={busy}>
            {busy ? "Working…" : "Create token"}
          </Button>
        </form>
        {created ? (
          <p className="break-all rounded-md border border-border bg-muted/40 p-2 font-mono text-xs">
            {created.token}
          </p>
        ) : null}
        {error ? <p className="text-destructive">{error}</p> : null}
        <ul className="divide-y divide-border rounded-md border border-border">
          {(tokens.data ?? []).filter((token) => !token.revokedAt).map((token) => (
            <li key={token.id} className="flex items-center justify-between gap-3 px-3 py-2">
              <span className="min-w-0 truncate">
                {token.name}
                <span className="ml-2 text-xs text-muted-foreground">
                  {token.clientName ? `${token.clientName} · ` : ""}
                  {token.tokenPrefix}
                </span>
              </span>
              <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => revoke(token.id)}>
                Revoke
              </Button>
            </li>
          ))}
          {tokens.data && tokens.data.filter((token) => !token.revokedAt).length === 0 ? (
            <li className="px-3 py-2 text-muted-foreground">No active tokens.</li>
          ) : null}
        </ul>
      </CardContent>
    </Card>
  );
}
