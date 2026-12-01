# Panorama MCP Server

## Local Development

The MCP server runs on **port 4000** (same as Meteor app).

- **Endpoint**: `http://localhost:4000/mcp`
- **Health check**: `http://localhost:4000/mcp/health`
- **Protocol**: JSON-RPC 2.0

## Authentication

All POST /mcp requests require a per-user API key (generate in Preferences > Secrets).
Pass via `Authorization: Bearer <key>` or `X-API-Key: <key>` header.
Health check (`GET /mcp/health`) is open.

## Testing with curl

```bash
# Health check (no auth)
curl http://localhost:4000/mcp/health

# List tools
curl -X POST http://localhost:4000/mcp \
  -H "Authorization: Bearer pano_xxx" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","method":"tools/list","params":{},"id":1}'

# Call a tool
curl -X POST http://localhost:4000/mcp \
  -H "Authorization: Bearer pano_xxx" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","method":"tools/call","params":{"name":"tool_projectsList","arguments":{}},"id":1}'
```

## CLI client: `pano`

`cli/pano` (symlinked as `~/.local/bin/pano`) is a thin client of this endpoint and the preferred way for Claude Code to use Panorama: `pano tools`, `pano call <tool> '<json>'`, plus compact commands (`projects`, `tasks`, `notes`, `note`, `query`). It reads the key from `mcpServers.panorama` in `~/.claude.json`. Changing a tool's name, arguments or payload shape (`{data, summary, metadata}`, `{error: {message}}`) can break it: run `python3 cli/test_pano.py` and a live `pano` call after such a change.

## Structure

- `server/routes.js` - HTTP endpoint setup
- `server/mcp.js` - JSON-RPC handler
- `server/handlers/` - Tool adapters
- `../tools/` - Tool definitions, handlers, and helpers
