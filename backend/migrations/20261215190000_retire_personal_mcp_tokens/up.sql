-- MCP sign-in is OAuth only. Revoke the personal tokens minted at the retired
-- POST /auth/mcp-tokens route; they have no OAuth client.
UPDATE mcp_access_token
SET revoked_at = NOW()
WHERE oauth_client_id IS NULL
  AND revoked_at IS NULL;
