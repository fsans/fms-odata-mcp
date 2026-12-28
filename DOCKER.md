# Docker Deployment Guide

This guide covers deploying the FileMaker OData MCP server using Docker.

## Quick Start (Recommended)

Use the included `start.sh` script — it handles BOM stripping from `.env`, TypeScript build,
image build, and container lifecycle:

```bash
cp .env.example .env
# Edit .env: set FM_* credentials, MCP_TRANSPORT=http, MCP_HOST=0.0.0.0, MCP_PORT=3333
./start.sh
```

## Manual Quick Start

```bash
# Run with environment variables
docker run -d \
  --name fms-odata-mcp \
  -p 3333:3333 \
  -e FM_SERVER=https://your-filemaker-server.com \
  -e FM_DATABASE=YourDatabase \
  -e FM_USER=your-username \
  -e FM_PASSWORD=your-password \
  -e MCP_TRANSPORT=http \
  -e MCP_HOST=0.0.0.0 \
  ghcr.io/fsans/fms-odata-mcp:latest
```

> **Important:** Always set `MCP_HOST=0.0.0.0` in Docker. The default `localhost` binds only to the
> container's loopback and makes the port unreachable via Docker port mapping.

## Configuration

### Environment Variables

All environment variables from the main README are supported in Docker:

| Variable      | Description                                    | Example                                         |
|---------------|------------------------------------------------|-------------------------------------------------|
| `FM_SERVER`   | FileMaker Server URL                           | `https://fms.example.com/fmi/odata/v4`          |
| `FM_DATABASE` | Database name                                  | `Contacts`                                      |
| `FM_USER`     | Username for Basic auth                        | `admin`                                         |
| `FM_PASSWORD` | Password for Basic auth                        | `secret`                                        |
| `FM_AUTH_TYPE` | Authentication method (`basic` or `bearer`)   | `basic`                                         |
| `FM_BEARER_TOKEN` | Bearer token when using Bearer auth         | `<token>`                                       |
| `FM_VERIFY_SSL` | SSL verification                              | `false`                                         |
| `FM_TLS_MAX_VERSION` | Maximum TLS version (`TLSv1.2` default) | `TLSv1.2`                                       |
| `FM_BATCH_MAX_ITEMS` | Bulk operation record cap                 | `100`                                           |
| `FM_MAX_RECORDS` | `query_all_records` safety cap                | `10000`                                         |
| `FM_ALLOW_SCHEMA_EDITS` | Enable schema (DDL) tools            | `false`                                         |
| `FM_ALLOW_WEBHOOKS` | Enable webhook create/invoke/delete tools | `false`                                      |
| `MCP_TRANSPORT` | Transport type                                | `http`                                          |
| `MCP_PORT`    | Server port                                    | `3333`                                          |
| `MCP_HOST`    | Bind address                                   | `0.0.0.0`                                       |
| `MCP_AUTH_TOKEN` | Bearer token required on `/mcp`              | random 32-byte hex                              |
| `MCP_MAX_BODY_SIZE` | JSON-RPC body limit (raise for large containers) | `50mb`                              |

### Persistent Storage

To save connection configurations:

```bash
docker run -d \
  --name fms-odata-mcp \
  -p 3333:3333 \
  -v ~/.fms-odata-mcp:/home/mcp/.fms-odata-mcp \
  -e FM_SERVER=... \
  ghcr.io/fsans/fms-odata-mcp:latest
```

## Docker Compose

### Basic Setup

Create `docker-compose.yml`:

```yaml
version: '3.8'

services:
  fms-odata-mcp:
    image: ghcr.io/fsans/fms-odata-mcp:latest
    restart: unless-stopped
    ports:
      - "3333:3333"
    environment:
      - FM_SERVER=https://your-filemaker-server.com/fmi/odata/v4
      - FM_DATABASE=YourDatabase
      - FM_USER=your-username
      - FM_PASSWORD=your-password
      - FM_VERIFY_SSL=false
    volumes:
      - ~/.fms-odata-mcp:/home/mcp/.fms-odata-mcp
```

Run with:

```bash
docker-compose up -d
```

### HTTPS with Nginx

For production deployments with HTTPS:

```yaml
version: '3.8'

services:
  fms-odata-mcp:
    image: ghcr.io/fsans/fms-odata-mcp:latest
    restart: unless-stopped
    environment:
      - FM_SERVER=...
    # No port exposed - accessed through Nginx

  nginx:
    image: nginx:alpine
    restart: unless-stopped
    ports:
      - "443:443"
      - "80:80"
    volumes:
      - ./nginx.conf:/etc/nginx/nginx.conf:ro
      - ./ssl:/etc/nginx/ssl:ro
    depends_on:
      - fms-odata-mcp
```

Create the `ssl/` directory and generate your own certificates (do not use
committed keys — generate a fresh keypair for each deployment):
```bash
mkdir -p ssl
openssl req -x509 -newkey rsa:4096 -keyout ssl/key.pem -out ssl/cert.pem -days 365 -nodes
```

## Building from Source

To build the Docker image locally:

```bash
# Clone the repository
git clone https://github.com/fsans/fms-odata-mcp.git
cd fms-odata-mcp

# Build the application
npm install
npm run build

# Build the Docker image
docker build -t fms-odata-mcp:local .

# Run the local image
docker run -d \
  --name fms-odata-mcp \
  -p 3333:3333 \
  -e FM_SERVER=... \
  fms-odata-mcp:local
```

## Health Checks

The Docker image includes built-in health checks:

```bash
# Check health status
docker ps

# View health logs
docker inspect --format='{{.State.Health}}' fms-odata-mcp

# Manual health check
curl http://localhost:3333/health
```

## Security Considerations

1. **Use environment files** for sensitive data:

```bash
docker run --env-file .env fms-odata-mcp:latest
```

2. **Network isolation**:

```bash
docker network create mcp-network
docker run --network mcp-network fms-odata-mcp:latest
```

3. **Resource limits**:

```yaml
deploy:
  resources:
    limits:
      cpus: '0.5'
      memory: 512M
```

## Troubleshooting

### View Logs

```bash
# Container logs
docker logs fms-odata-mcp

# Follow logs
docker logs -f fms-odata-mcp

# Docker Compose logs
docker-compose logs -f
```

### Common Issues

1. **Port already in use**:

```bash
# Check what's using the port
lsof -i :3333

# Use a different port — update MCP_PORT in .env and the -p mapping
docker run -p 3334:3333 -e MCP_PORT=3333 fms-odata-mcp:latest
```

2. **Connection refused / health check failing**:
- Ensure `MCP_HOST=0.0.0.0` is set (not `localhost`)
- Check FileMaker Server is accessible from Docker
- Verify SSL settings (`FM_VERIFY_SSL=false` for self-signed certs)

3. **403 Forbidden from Dify**:
- Dify uses a Squid SSRF proxy that blocks non-standard ports
- Add port 3333 to the `Safe_ports` ACL in `squid.conf` and restart the `aistack-dify-ssrf-proxy` container

4. **`.env` file with BOM causes `invalid env file` error**:
- Some editors (especially on Windows) add a BOM at the start of the file
- Fix: `sed -i '' $'s/^\xc3\xa7//' .env`
- The `start.sh` script handles this automatically

5. **Permission issues**:

```bash
# Fix volume permissions
sudo chown -R 1001:1001 ~/.fms-odata-mcp
```

### Production Deployment

For production use:

1. **Use a secret manager or orchestrator-injected environment variables** for passwords — the application reads `FM_PASSWORD` directly and does not expand `*_FILE` paths

2. **Enable HTTPS** with proper certificates

3. **Set up monitoring** with health checks

4. **Use restart policies**

5. **Log aggregation** (ELK stack, etc.)

Example production compose file:

```yaml
version: '3.8'

services:
  fms-odata-mcp:
    image: ghcr.io/fsans/fms-odata-mcp:latest
    restart: always
    deploy:
      replicas: 2
      resources:
        limits:
          cpus: '1'
          memory: 1G
    environment:
      - FM_SERVER=${FM_SERVER}
      - FM_DATABASE=${FM_DATABASE}
      - FM_USER=${FM_USER}
      - FM_PASSWORD=${FM_PASSWORD}
    volumes:
      - mcp-data:/home/mcp/.fms-odata-mcp
    healthcheck:
      test:
        - "CMD"
        - "node"
        - "--input-type=commonjs"
        - "-e"
        - >-
          require('http').get('http://localhost:3333/health',
          (res) => { process.exit(res.statusCode === 200 ? 0 : 1) })
      interval: 30s
      timeout: 10s
      retries: 3

volumes:
  mcp-data:

```
