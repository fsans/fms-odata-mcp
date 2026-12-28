# FileMaker Server OData MCP

[![npm version](https://img.shields.io/npm/v/fms-odata-mcp.svg)](https://www.npmjs.com/package/fms-odata-mcp)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

Model Context Protocol (MCP) server providing FileMaker Server OData 4.01 API integration
for AI assistants like Claude Desktop, Windsurf, Cursor, and Cline.

## Features

- **54 MCP Tools** for FileMaker database operations (44 standard + 4 optional webhook + 6 optional schema editing)
- **Multi-File Support** - Connect to multiple databases simultaneously (`fm_odata_connect_multi`)
- **Session Management** - List and target active sessions per call
  (`fm_odata_list_active_sessions`, per-call `connection` param)
- **Schema Discovery** - Merged schema across all active sessions (`fm_odata_describe_sessions`)
- **Database Discovery** - Explore tables, fields, and metadata
- **CRUD Operations** - Create, read, update, and delete records
- **Relationships and Cross Joins** - Read, create, link and unlink related records; join unrelated tables
- **Webhooks** - List webhooks; create, invoke and delete them when `FM_ALLOW_WEBHOOKS=true`
- **Container Field Support** - Upload/download GIF, PNG, JPEG, TIFF, and PDF
  container content; read single scalar field values via `/{field}/$value`
- **Secure Connections** - SSL support for self-signed certificates
- **Connection Management** - Save and reuse database connections
- **OData 4.01 Standard** - Full query capabilities ($filter, $select, $orderby, $apply, etc.)
- **Password Redaction** - Credentials are scrubbed from debug logs
- **FileMaker 2025 Aggregation** - Server-side `$apply` via `fm_odata_aggregate` (v22.0.1+)
- **Type Casting & Parameterized Filters** - `fm_odata_cast` and `fm_odata_build_filter` (v21.1+)
- **Server Version Detection** - `fm_odata_get_server_version` reports the FM Server version
  and a feature-compatibility map; version-gated tools fall back gracefully on older servers
- **FileMaker 2026 Metadata Comments** - Table/field comments and AI annotations extracted
  from `$metadata` on v26+ servers (`fm_odata_list_tables` with `includeDetails`,
  enriched `fm_odata_describe_sessions` output)
- **Automatic FMFID Resolution (v26+)** - Non-ASCII field names are automatically resolved
  to stable internal `FMFID` IDs in `$filter` expressions, eliminating double-quote escaping
  and preventing breakage on field renames. Falls back to auto-quoting on older servers.
- **Script Execution by FMSID (v26+)** - Run FileMaker scripts by stable internal `FMSID`
  instead of script name, preventing integration breakage when scripts are renamed.
  `fm_odata_list_scripts` exposes IDs so agents can prefer ID-based calls.
- **Schema Editing (DDL)** - Create/alter/delete tables, fields, and indexes via
  FileMaker's OData schema endpoints (opt-in with `FM_ALLOW_SCHEMA_EDITS=true`)

## Quick Start

### Installation

```bash
# Via NPM (recommended)
npm install -g fms-odata-mcp

# Or local development
git clone https://github.com/fsans/fms-odata-mcp.git
cd fms-odata-mcp
npm install
npm run build
```

> **Note:** This package was previously published as `filemaker-odata-mcp`. It has been
> renamed to `fms-odata-mcp` to align with the related `fms-*` repositories
> (`fms-odata-js`, `fms-odata-spec`). The old name is deprecated on npm; update your
> installs to `fms-odata-mcp`.

## Deployment Modes

### 1. MCP Server Mode (Default)

For use with AI assistants that support MCP (Claude Desktop, Windsurf, Cursor, Cline).

#### Setup for Claude Desktop

1. **Locate your Claude config file:**
   - macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
   - Windows: `%APPDATA%\Claude\claude_desktop_config.json`

2. **Add the MCP server:**

```json
{
  "mcpServers": {
    "filemaker-odata": {
      "command": "npx",
      "args": ["-y", "fms-odata-mcp"],
      "env": {
        "FM_SERVER": "https://your-filemaker-server.com",
        "FM_DATABASE": "YourDatabase",
        "FM_USER": "your-username",
        "FM_PASSWORD": "your-password",
        "FM_VERIFY_SSL": "true",
        "FM_ALLOW_SCHEMA_EDITS": "false"
      }
    }
  }
}
```

> **Schema editing is disabled by default.** The 6 schema (DDL) tools (`fm_odata_create_table`,
> `fm_odata_add_fields`, `fm_odata_delete_table`, `fm_odata_delete_field`, `fm_odata_create_index`,
> `fm_odata_delete_index`) are **not registered** unless `FM_ALLOW_SCHEMA_EDITS` is set to `"true"`.
> When `"false"` (default), these tools are completely absent from the tool list and cannot be called.
> Set to `"true"` only if your FileMaker account has full-access (schema modification) privileges.

3. **For self-signed SSL certificates**, set `FM_VERIFY_SSL` to `"false"`

4. **Restart Claude Desktop**

#### Setup for Windsurf/Cursor

The server will be automatically detected when installed globally. For local development, add to your MCP config.

### 2. Standalone HTTP Server Mode

Run as a standalone HTTP server accessible from any application:

```bash
# Set environment variables for HTTP mode
export MCP_TRANSPORT=http
export MCP_PORT=3333
export MCP_HOST=0.0.0.0  # Listen on all interfaces

# Run the server
fms-odata-mcp
```

The server will start on `http://localhost:3333` with the following endpoints:

- **MCP endpoint**: `http://localhost:3333/mcp` (POST requests with JSON-RPC 2.0)
- **Health check**: `http://localhost:3333/health`
- **Server info**: `http://localhost:3333/mcp` (GET request)

#### Example HTTP Client Request

```bash
curl -X POST http://localhost:3333/mcp \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "id": 1,
    "method": "tools/list",
    "params": {}
  }'
```

#### HTTPS Mode

```bash
export MCP_TRANSPORT=https
export MCP_PORT=3443
export MCP_CERT_PATH=/path/to/cert.pem
export MCP_KEY_PATH=/path/to/key.pem
```

#### HTTP/HTTPS Authentication

When the server is accessible on a non-localhost network, set `MCP_AUTH_TOKEN` to require Bearer token authentication for `/mcp` POST requests. This prevents unauthorized tool invocation.

```bash
# Generate a random token
export MCP_AUTH_TOKEN=$(openssl rand -hex 32)

# Clients must now send the token in the Authorization header:
curl -X POST http://localhost:3333/mcp \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $MCP_AUTH_TOKEN" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

- When `MCP_AUTH_TOKEN` is set, POST requests to `/mcp` without a valid `Authorization: Bearer <token>` header receive a 401 response.
- The `/health` endpoint and `GET /mcp` (server info) remain open — no auth required.
- When unset, a warning is logged and the endpoint is open (suitable for local development only).

#### Integration Examples

**Python Example:**

```python
import requests

# List available tools
response = requests.post("http://localhost:3333/mcp", json={
    "jsonrpc": "2.0",
    "id": 1,
    "method": "tools/list",
    "params": {}
})
tools = response.json()

# Query records
response = requests.post("http://localhost:3333/mcp", json={
    "jsonrpc": "2.0",
    "id": 2,
    "method": "tools/call",
    "params": {
        "name": "fm_odata_query_records",
        "arguments": {
            "table": "Contacts",
            "filter": "City eq 'New York'"
        }
    }
})
```

**JavaScript Example:**

```javascript
// Connect to FileMaker
const response = await fetch('http://localhost:3333/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
            name: 'fm_odata_connect',
            arguments: {
                server: 'https://your-server.com/fmi/odata/v4',
                database: 'Contacts',
                user: 'admin',
                password: 'secret',
                verifySsl: false
            }
        }
    })
});
```

### 3. Docker Deployment

#### Option A: Using `start.sh` (Recommended)

The included `start.sh` script handles building, credential injection from `.env`, and container lifecycle:

```bash
git clone https://github.com/fsans/fms-odata-mcp.git
cd fms-odata-mcp
cp .env.example .env
# Edit .env with your FileMaker credentials and set MCP_TRANSPORT=http, MCP_HOST=0.0.0.0
./start.sh
```

The script will build TypeScript, build the Docker image, remove any existing container,
and start a fresh one. Logs are tailed automatically.

#### Option B: Using Docker Run

```bash
# Clone and build
git clone https://github.com/fsans/fms-odata-mcp.git
cd fms-odata-mcp
npm run build
docker build -t fms-odata-mcp:latest .

# Run the container
docker run -d \
  --name fms-odata-mcp \
  -p 3333:3333 \
  -e FM_SERVER=https://your-filemaker-server.com \
  -e FM_DATABASE=YourDatabase \
  -e FM_USER=your-username \
  -e FM_PASSWORD=your-password \
  -e FM_VERIFY_SSL=false \
  -e MCP_TRANSPORT=http \
  -e MCP_HOST=0.0.0.0 \
  -v ~/.fms-odata-mcp:/home/mcp/.fms-odata-mcp \
  fms-odata-mcp:latest
```

> **Important:** Set `MCP_HOST=0.0.0.0` when running in a container. Using `localhost` binds only to the container's loopback interface and makes the port unreachable from outside.

#### Option C: Using Docker Compose

1. **Clone and build:**

```bash
git clone https://github.com/fsans/fms-odata-mcp.git
cd fms-odata-mcp
npm run build
```

2. **Configure environment:**

```bash
cp docker-compose.yml my-docker-compose.yml
# Edit my-docker-compose.yml with your FileMaker credentials
```

3. **Start the server:**

```bash
docker-compose -f my-docker-compose.yml up -d
```

#### Option D: Docker Compose with HTTPS

```bash
# Start with Nginx reverse proxy for HTTPS
docker-compose -f docker-compose.yml --profile https up -d
```

Generate your own SSL certificates and place them in the `./ssl` directory:
```bash
mkdir -p ssl
openssl req -x509 -newkey rsa:4096 -keyout ssl/key.pem -out ssl/cert.pem -days 365 -nodes
```
- `ssl/cert.pem` - SSL certificate
- `ssl/key.pem` - SSL private key

#### Docker Features

- **Health checks** - Automatic monitoring of server status
- **Persistent connections** - Mount volume to save connection configurations
- **Non-root user** - Security best practices
- **Alpine Linux** - Small image size (~50MB)
- **Signal handling** - Graceful shutdown with dumb-init

#### Accessing the Server

Once running, access the server at:
- HTTP: `http://localhost:3333`
- HTTPS (with Nginx): `https://localhost`

Check the health endpoint:

```bash
curl http://localhost:3333/health
```

### 4. Dify Integration

To use this server as an MCP tool in [Dify](https://dify.ai):

1. Start the server in HTTP mode (see Docker Deployment above)
2. In Dify, add a new MCP tool with:
   - **Transport:** `streamable_http`
   - **URL:** `http://host.docker.internal:3333/mcp` (if Dify runs in Docker on the same host)
3. No authentication headers are required

> **Note:** If Dify returns a 403 error, check your SSRF proxy configuration. Dify uses a Squid proxy to prevent SSRF attacks — port 3333 must be added to the `Safe_ports` ACL in `squid.conf`.

### First Steps

Once connected, try these prompts in Claude:

```text
What tables are in my FileMaker database?

Show me the first 5 records from the Contacts table

Find all contacts where LastName equals "Smith"

Create a new contact with name "John Doe" and email "john@example.com"
```

## Documentation

- **[Docker Deployment](./DOCKER.md)** - Complete Docker guide with production examples
- **[Roadmap](./ROADMAP.md)** - Planned features and version history
- **[Changelog](./CHANGELOG.md)** - Detailed release notes

## Available Tools

| Category          | Tools                                                                 |
|-------------------|-----------------------------------------------------------------------|
| **Discovery**     | `fm_odata_list_databases`, `fm_odata_list_tables`, `fm_odata_get_metadata`, `fm_odata_get_service_document`, `fm_odata_crossjoin` |
| **Queries**       | `fm_odata_query_records`, `fm_odata_get_record`, `fm_odata_get_records`, `fm_odata_count_records` |
| **CRUD**          | `fm_odata_create_record`, `fm_odata_update_record`, `fm_odata_delete_record` |
| **FM 2024/2025+** | `fm_odata_aggregate`, `fm_odata_cast`, `fm_odata_build_filter` |
| **Connection**    | `fm_odata_connect`, `fm_odata_connect_multi`, `fm_odata_set_connection`, `fm_odata_list_connections`, `fm_odata_get_current_connection` |
| **Sessions**      | `fm_odata_list_active_sessions`, `fm_odata_describe_sessions` |
| **Diagnostics**   | `fm_odata_get_server_version` |
| **Config**        | `fm_odata_config_add_connection`, `fm_odata_config_remove_connection`, `fm_odata_config_list_connections`, `fm_odata_config_get_connection`, `fm_odata_config_set_default_connection` |
| **Relationships** | `fm_odata_get_related_records`, `fm_odata_create_related_record`, `fm_odata_link_records`, `fm_odata_unlink_records` |
| **Webhooks** | `fm_odata_list_webhooks`, `fm_odata_get_webhook`; with `FM_ALLOW_WEBHOOKS=true`: `fm_odata_create_webhook`, `fm_odata_invoke_webhook`, `fm_odata_delete_webhook`, `fm_odata_delete_all_webhooks` |
| **Containers**    | `fm_odata_upload_container`, `fm_odata_download_container`, `fm_odata_get_field_value` |
| **Schema (DDL)**  | `fm_odata_create_table`, `fm_odata_add_fields`, `fm_odata_delete_table`, `fm_odata_delete_field`, `fm_odata_create_index`, `fm_odata_delete_index` |

> The **FM 2024/2025+** tools are connection-free expression builders. `fm_odata_cast` and
> `fm_odata_build_filter` require FileMaker Server v21.1+ (FileMaker 2024); `fm_odata_aggregate`
> requires FileMaker Server v22.0.1+ (FileMaker 2025), and needs 26.1.1+ for `method: "count"`
> or a `filter`.
>
> All connection-dependent OData tools (including the 6 schema DDL tools when enabled) accept
> an optional `connection` parameter to target a specific session without changing the active
> connection. Useful in multi-file solutions.
>
> `fm_odata_get_server_version` detects the connected FileMaker Server version from `$metadata`
> (cached per session) and returns a feature-compatibility report covering `basic_odata`,
> `cast`, `build_filter`, `aggregate`, `metadata_comments` (v26+), and the 26.1.1 point-release
> features. When the server cannot run an `$apply` request, `fm_odata_aggregate` computes it
> client-side with a `[Compatibility]` advisory. An ungrouped count is exact; other results are
> computed from at most 10 000 records.
>
> The **Schema (DDL)** tools are hidden by default. Set `FM_ALLOW_SCHEMA_EDITS=true` to
> register them. See [Schema Editing](#schema-editing-ddl) below.

## Requirements

- **Node.js** 24.0.0 or higher
- **FileMaker Server** with OData API enabled
- **FileMaker Account** with appropriate access privileges

## Environment Variables

### FileMaker Connection

| Variable      | Description                                    | Required | Default |
|---------------|------------------------------------------------|----------|---------|
| `FM_SERVER`   | FileMaker Server URL                           | Yes      | -       |
| `FM_DATABASE` | Database name                                  | Yes      | -       |
| `FM_USER`     | Username for Basic auth                        | Basic auth | -     |
| `FM_PASSWORD` | Password for Basic auth                        | Basic auth | -     |
| `FM_AUTH_TYPE` | Authentication method: `basic` or `bearer`    | No       | `basic` |
| `FM_BEARER_TOKEN` | Bearer token for OAuth/Claris ID auth     | Bearer auth | -   |
| `FM_VERIFY_SSL` | Verify SSL certificates                       | No       | `true`  |
| `FM_TIMEOUT`  | Request timeout (ms)                           | No       | `30000` |
| `FM_TLS_MAX_VERSION` | Maximum TLS version; set `TLSv1.3` to opt in | No | `TLSv1.2` |
| `FM_BATCH_MAX_ITEMS` | Max records per bulk create/update/delete call | No | `100` |
| `FM_MAX_RECORDS` | Max records returned by `query_all_records` | No       | `10000` |
| `FM_ALLOW_SCHEMA_EDITS` | Enable schema (DDL) tools             | No       | `false` |
| `FM_ALLOW_WEBHOOKS` | Enable webhook create/invoke/delete tools | No | `false` |

### Credential scope and request boundaries

`FM_USER`, `FM_PASSWORD`, `FM_BEARER_TOKEN`, and credentials in the global
`filemaker` section of `~/.fms-odata-mcp/config.json` are fallback credentials
only for the normalized origin of `FM_SERVER` (scheme, host, and port). When
`fm_odata_connect` or `fm_odata_connect_multi` targets any other server, complete
explicit credentials must be supplied in the tool call. A partial explicit Basic
`user`/`password` pair is rejected rather than completed from configured secrets.

Server URLs must be absolute HTTP(S) URLs without embedded credentials. During
automatic pagination, `@odata.nextLink` URLs are followed only when they resolve
to the same origin as the current OData endpoint. Authentication headers and
cookies are also protected from cross-origin redirects.

### HTTP/HTTPS Transport

| Variable        | Description                                    | Required | Default                           |
|-----------------|------------------------------------------------|----------|-----------------------------------|
| `MCP_TRANSPORT` | Transport type: `stdio`, `http`, or `https`     | No       | `stdio`                           |
| `MCP_PORT`      | Port for HTTP/HTTPS server                     | No       | `3333` (HTTP), `3443` (HTTPS)    |
| `MCP_HOST`      | Host to bind to                                | No       | `localhost`                       |
| `MCP_CERT_PATH` | Path to SSL certificate (HTTPS only)           | No       | -                                 |
| `MCP_KEY_PATH`  | Path to SSL private key (HTTPS only)           | No       | -                                 |
| `MCP_AUTH_TOKEN` | Bearer token for `/mcp` auth (HTTP/HTTPS)     | No       | - (open endpoint, warning logged) |
| `MCP_MAX_BODY_SIZE` | Maximum JSON-RPC request body size        | No       | `50mb`                            |

## OData Query Syntax

The server supports OData 4.01 query options:

```text
$filter   - Filter records (e.g., "Age gt 18")
$select   - Select specific fields
$orderby  - Sort results
$top      - Limit results
$skip     - Skip records (pagination)
$expand   - Include related records
$count    - Include total count
$apply    - Server-side aggregation (FileMaker Server v22.0.1+ / FileMaker 2025)
```

**Example prompts:**

```text
Get contacts where Age is greater than 18

Show only Name and Email fields from Contacts

Sort contacts by LastName in descending order

Get the first 10 contacts, skip the first 20
```

### FileMaker 2025 Advanced Features

Three additional tools provide expression-builder helpers for newer FileMaker Server capabilities.
They require no active connection and return strings ready to use in the standard query tools.

**`fm_odata_aggregate`** — server-side aggregation (FileMaker Server v22.0.1+ / FileMaker 2025):

```text
Sum invoice amounts grouped by customer:
  table=Invoices, method=sum, field=Amount, alias=Total, groupBy=["Customer"]

Count open cases per user:
  table=Cases, method=count, alias=OpenCount, filter="Status eq 'Open'", groupBy=["AssignedTo"]
```

**`fm_odata_cast`** — server-side type coercion (FileMaker Server v21.1+ / FileMaker 2024):

```text
Return StartDate as a computed numeric field:
  fields=[{field:"StartDate", type:"Int64"}], context="select"
  → pass castExpression as the compute parameter of fm_odata_query_records
     or fm_odata_query_all_records; the response contains the generated alias

Cast Amount to String for text comparison in a filter:
  fields=[{field:"Amount", type:"String"}], context="filter"
  → embed result in a $filter expression: cast(Amount,Edm.String) eq '100'
```

**`fm_odata_build_filter`** — parameterized filter builder (FileMaker Server v21.1+ / FileMaker 2024):

```text
Reusable filter with named placeholders:
  template="Title eq @title and Age gt @minAge",
  params={"@title":"Wizard of Oz","@minAge":18}
  → filter: "Title eq 'Wizard of Oz' and Age gt 18"
```

### FileMaker Server 26.1.1

These require 26.1.1 or later; 26.0.x does not support them.

- `$count` in `$apply`, and chained transformations (documented maximum: three).
- Nested `$expand`, and `$count=true` inside `$expand` (returned as `<navigation>@count`).
- Custom field display names. They become the `$metadata` property names and response keys,
  with no mapping back to the original names; FMFID remains the stable identifier. Double-quote
  names containing spaces in expressions (`"Product ID" eq 5`).
- PATCH accepts `Prefer: maxpagesize`, but live testing recorded in `fms-odata-spec` found that
  it limits only the response: **all matching records are still updated**.

### FileMaker 2026 Metadata Comments

FileMaker Server 2026 (v26) exposes table and field comments — including AI annotations —
in the OData `$metadata` document. When connected to a v26+ server:

```text
List tables with their comments:
  fm_odata_list_tables with includeDetails=true
  → contact — Contact table

Merged schema with field comments and AI annotations:
  fm_odata_describe_sessions
  → tables include `comment`; fields include `comment` and `aiAnnotation`
```

On v25 and older servers these options are ignored safely — call
`fm_odata_get_server_version` first to check `metadata_comments` support.

## Cross Joins

`fm_odata_crossjoin` joins unrelated tables with `$crossjoin(T1,T2)`:

```text
tables: ["contact", "email"]
filter: "contact/email eq email/address"
expand: "contact($select=first_name),email($select=address)"
```

- Always pass `expand`. Without it FileMaker documents that only record references are
  returned; 26.1.1 was observed to return every field of every table merged into one object.
- Every table used in `filter` must also appear in `expand`, otherwise the server returns error 8309.
- Use `$select` only inside `expand`; a top-level `$select` is rejected by the server.
- Rows are flat. Same-named fields of different tables are returned as repeated JSON keys in
  table order, so the response text is passed through unparsed.
- `top` defaults to 100. `apply` and `orderby` need FileMaker Server 26.1.1+.

## The `id` field

FileMaker rejects an unquoted `id` in query expressions. The server adds the quotes for you, so
`id gt 10`, `select: "id,name"` and `orderby: "id desc"` work as written. If you call FileMaker
OData yourself, write `"id"`. In `apply`, avoid `top` as an alias name.

## Record keys

`recordId` is the primary key value shown in a record's `@id`, not the FileMaker ROWID. Tables
with a compound key accept everything between the parentheses, for example `42,'abc'`.

## Relationships

The relationship tools follow relationships defined in the database. `recordId` and
`relatedKey` are numeric primary key values; FileMaker rejects compound keys when changing references.

- `fm_odata_link_records` and `fm_odata_unlink_records` check that the records exist (and, for
  unlink, are related) because FileMaker reports success otherwise. Unlink requires `confirm: true`.
- FileMaker Server 26.1.1 rejects creating through a relationship (error -1009), even when the
  relationship allows record creation. `fm_odata_create_related_record` then creates the record in
  the related table, links it, and deletes it again if linking fails. This is not atomic.
- `$select` is not offered on related records: FileMaker reads a field named like a table
  (for example `address`) as a relationship and returns a different entity.

## Webhooks

A webhook sends database records to an outside URL, so a prompt-injected agent could use one
to leak data. The tools that create, invoke or delete webhooks are hidden and refused unless
`FM_ALLOW_WEBHOOKS=true`. Enable it only when you need it, with a least-privilege account.

- Destinations must be `http` or `https` URLs without embedded credentials.
- Header values, URL credentials and query values are shown as `***` in list and get results.
  Secrets placed in the URL path are not masked.
- `fm_odata_invoke_webhook` takes FileMaker ROWIDs, which differ from the key in `@id`. Read
  them with `$select=ROWID`.
- Delete tools require `confirm: true`. Before FileMaker Server 26.1.1,
  `fm_odata_delete_all_webhooks` deletes webhooks one by one.

## Container Fields

FileMaker excludes container-field content from normal record responses, so
container data must be read through the field's `/$value` endpoint. Three tools
cover the container lifecycle:

| Tool | Purpose |
|------|---------|
| `fm_odata_upload_container` | Upload GIF, PNG, JPEG, TIFF, or PDF content into a container field |
| `fm_odata_download_container` | Download container bytes as base64, with content type, size, and filename when available |
| `fm_odata_get_field_value` | Read one scalar field unwrapped via `/{field}/$value` without fetching the full record |

`fm_odata_upload_container` accepts raw base64 or a `data:...;base64,...` URI.
Its default `mode: "base64"` sends FileMaker's inline JSON annotations. If
FileMaker's magic-byte media-type inference does not match the declared type,
retry with `mode: "binary"` so the explicit `Content-Type` and
`Content-Disposition` headers are sent with raw bytes.

```text
Upload a PDF:
  fm_odata_upload_container with
    table="Invoices", recordId="42", field="PDF_Container",
    filename="invoice-42.pdf", contentType="application/pdf",
    base64Data="<base64>", mode="binary"

Download it:
  fm_odata_download_container with
    table="Invoices", recordId="42", field="PDF_Container"
  → { base64Data, contentType, sizeBytes, filename? }

Read one scalar field:
  fm_odata_get_field_value with
    table="Invoices", recordId="42", field="InvoiceNumber"
```

**Limitations:** FileMaker supports only GIF, PNG, JPEG, TIFF, and PDF for
container uploads. Uploads target the first repetition — repetition indexes are
supported only for downloads/scalar reads. Large base64 uploads over HTTP or
HTTPS transport may require increasing `MCP_MAX_BODY_SIZE` (default `50mb`).

## Schema Editing (DDL)

FileMaker Server exposes a proprietary OData schema extension through the
`FileMaker_Tables` and `FileMaker_Indexes` system endpoints. Six tools wrap it:

| Tool | Operation |
|------|-----------|
| `fm_odata_create_table` | Create a table with field definitions |
| `fm_odata_add_fields` | Add fields to an existing table |
| `fm_odata_delete_table` | Delete a table and ALL its records |
| `fm_odata_delete_field` | Delete a field and all its data |
| `fm_odata_create_index` | Create an index on a field |
| `fm_odata_delete_index` | Delete a field index (no data loss) |

**Safety model:**

- The tools are **not registered** unless the environment variable
  `FM_ALLOW_SCHEMA_EDITS=true` is set on the MCP server.
- `fm_odata_delete_table` and `fm_odata_delete_field` are irreversible and require an
  explicit `confirm: true` argument; without it they refuse and describe what would be deleted.
- The FileMaker account needs full access (schema modification) privileges. Claris recommends
  a dedicated account for table deletion.

**Field definitions** use SQL-style types: `NUMERIC`, `DECIMAL`, `INT`, `DATE`, `TIME`,
`TIMESTAMP`, `VARCHAR(n)`, `BLOB`, etc. Repetitions in brackets (`INT[4]`). Optional flags:
`primary`, `unique`, `global`, `nullable`, `default` (keyword such as `CURRENT_USER` or
`CURRENT_TIMESTAMP`), and `externalSecurePath` for container fields.

```text
Create a Company table:
  tableName="Company", fields=[
    {name:"Company ID", type:"int", primary:true},
    {name:"Company Name", type:"varchar(100)", nullable:false},
    {name:"Notes", type:"varchar(2000)", global:true}
  ]

Add a phone field:
  table="Company", fields=[{name:"Phone", type:"varchar(25)"}]

Index the State field:
  table="Company", field="State"
```

> **Limitations:** relationships, layouts, scripts, value lists, and calculation/summary
> fields cannot be created via OData — only base tables, regular fields, and indexes.

## Contributing

See [CONTRIBUTING.md](./CONTRIBUTING.md) for development guidelines.

## License

MIT License - see [LICENSE](./LICENSE) file for details.

## Support

- **Issues**: [GitHub Issues](https://github.com/fsans/fms-odata-mcp/issues)
- **Discussions**: [GitHub Discussions](https://github.com/fsans/fms-odata-mcp/discussions)

## Changelog

See [CHANGELOG.md](./CHANGELOG.md) for detailed release notes.

---

Made with ❤️ for the FileMaker and AI communities
