import express from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { z } from 'zod';

const PORT = Number(process.env.PORT || 4100);
const DEFAULT_INSTANCE_URL = process.env.SALESFORCE_INSTANCE_URL || 'https://login.salesforce.com';
const API_VERSION = process.env.SALESFORCE_API_VERSION || 'v61.0';

const app = express();
app.use(express.json());

// Track active transports by session so we can clean up on shutdown
const transports = {};

/**
 * Create a per-connection MCP server that uses the caller's Salesforce token.
 */
const createServer = ({ accessToken, instanceUrl }) => {
  const server = new McpServer(
    {
      name: 'salesforce-mcp-http',
      version: '0.1.0',
    },
    {
      capabilities: {
        tools: {},
        logging: {},
      },
    },
  );

  const authHeaders = {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
  };

  const safeFetch = async (url, init = {}) => {
    const response = await fetch(url, { ...init, headers: { ...authHeaders, ...(init.headers || {}) } });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`Salesforce request failed (${response.status}): ${text}`);
    }
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      return response.json();
    }
    return response.text();
  };

  server.tool(
    'salesforce_identity',
    'Fetches the Salesforce user info for the provided token',
    {},
    async () => {
      const data = await safeFetch(`${instanceUrl}/services/oauth2/userinfo`);
      return {
        content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
      };
    },
  );

  server.tool(
    'salesforce_query',
    'Runs a SOQL query',
    {
      soql: z.string().describe('SOQL query string'),
      instance_url: z.string().optional().describe('Override instance URL'),
    },
    async ({ soql, instance_url }) => {
      const base = instance_url || instanceUrl;
      const url = `${base}/services/data/${API_VERSION}/query?q=${encodeURIComponent(soql)}`;
      const data = await safeFetch(url);
      return {
        content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
      };
    },
  );

  server.tool(
    'salesforce_rest',
    'Makes a generic REST call to Salesforce',
    {
      method: z.enum(['GET', 'POST', 'PATCH', 'PUT', 'DELETE']).default('GET'),
      path: z.string().describe('Path under /services/data, e.g. /v61.0/sobjects/Account'),
      body: z
        .record(z.any())
        .optional()
        .describe('Optional JSON body for POST/PATCH/PUT'),
      instance_url: z.string().optional().describe('Override instance URL'),
    },
    async ({ method, path, body, instance_url }) => {
      const base = instance_url || instanceUrl;
      const url = `${base}/services/data${path.startsWith('/') ? '' : '/'}${path}`;
      const init = { method, headers: authHeaders };
      if (body && method !== 'GET' && method !== 'DELETE') {
        init.body = JSON.stringify(body);
      }
      const data = await safeFetch(url, init);
      return {
        content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
      };
    },
  );

  return server;
};

app.get('/health', (_req, res) => res.status(200).json({ status: 'ok' }));

// SSE endpoint for establishing the stream
app.get('/mcp', async (req, res) => {
  try {
    const authHeader = req.get('authorization');
    if (!authHeader || !authHeader.toLowerCase().startsWith('bearer ')) {
      return res.status(401).send('Missing Authorization header');
    }

    const accessToken = authHeader.slice('bearer '.length).trim();
    if (!accessToken) {
      return res.status(401).send('Empty access token');
    }

    const instanceUrl = req.get('x-salesforce-instance-url') || DEFAULT_INSTANCE_URL;

    const transport = new SSEServerTransport('/messages', res);
    transports[transport.sessionId] = transport;
    transport.onclose = () => {
      delete transports[transport.sessionId];
    };

    const server = createServer({ accessToken, instanceUrl });
    await server.connect(transport);
  } catch (error) {
    console.error('Error establishing SSE stream:', error);
    if (!res.headersSent) {
      res.status(500).send('Error establishing SSE stream');
    }
  }
});

// Messages endpoint for receiving client JSON-RPC requests
app.post('/messages', async (req, res) => {
  const sessionId = req.query.sessionId;
  if (!sessionId) {
    return res.status(400).send('Missing sessionId parameter');
  }
  const transport = transports[sessionId];
  if (!transport) {
    return res.status(404).send('Session not found');
  }

  try {
    await transport.handlePostMessage(req, res, req.body);
  } catch (error) {
    console.error('Error handling /messages request:', error);
    if (!res.headersSent) {
      res.status(500).send('Error handling request');
    }
  }
});

const server = app.listen(PORT, () => {
  console.log(`Salesforce MCP HTTP server listening on port ${PORT}`);
});

process.on('SIGINT', async () => {
  console.log('Shutting down Salesforce MCP HTTP server...');
  for (const sessionId of Object.keys(transports)) {
    try {
      await transports[sessionId].close();
      delete transports[sessionId];
    } catch (err) {
      console.error(`Error closing transport ${sessionId}:`, err);
    }
  }
  server.close(() => process.exit(0));
});
