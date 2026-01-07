# Run Guide

Steps to get the app running locally with Docker Compose (recommended):

1) **Prerequisites**
   - Docker and Docker Compose installed.
   - Create a `.env` file in the repo root (or reuse the existing one) with required values. At minimum set:
     - `PORT=3080` (or your chosen port)
     - `SALESFORCE_CLIENT_ID`, `SALESFORCE_CLIENT_SECRET`, `SALESFORCE_INSTANCE_URL` (for Salesforce MCP OAuth)
     - Any other provider keys you need (Google, OpenID, etc.).
   - Make sure `.env` is not committed (it is already gitignored).

2) **Start the stack**
   ```bash
   docker compose up --build -d
   ```
   - Uses `docker-compose.yml` plus `docker-compose.override.yml` (which builds the local API and the Salesforce MCP HTTP service).

3) **Access the app**
   - Open `http://localhost:3080`.

4) **Check logs**
   ```bash
   docker compose logs -f api           # main app
   docker compose logs -f salesforce-mcp-http  # Salesforce MCP service
   ```

5) **Shut down**
   ```bash
   docker compose down
   ```

Notes:
- The app uses Meilisearch, MongoDB, Postgres (pgvector), and the Salesforce MCP HTTP service; all are managed by Compose.
- If you update environment values, restart the stack: `docker compose down && docker compose up --build -d`.
