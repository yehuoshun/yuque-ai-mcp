declare module "@modelcontextprotocol/sdk/server/mcp.js" {
  import { Server } from "@modelcontextprotocol/sdk/server/index.js";
  import { z } from "zod/v4";

  interface McpServerOptions {
    capabilities?: Record<string, unknown>;
    /** GHSA-46jr-4wx8-v453 缓解项（SDK >=1.32.0）：单个 tools/call arguments 的元素总数上限 */
    maxToolInputElements?: number;
  }

  interface ToolRegistration {
    description: string;
    inputSchema?: Record<string, unknown>;
  }

  export class McpServer {
    constructor(info: { name: string; version: string }, options?: McpServerOptions);
    server: Server;
    connect(transport: unknown): Promise<void>;
    registerTool(
      name: string,
      config: ToolRegistration,
      handler: (args: Record<string, unknown>) => Promise<{
        content: Array<{ type: "text"; text: string }>;
        isError?: boolean;
      }>
    ): void;
  }
}

declare module "@modelcontextprotocol/sdk/server/stdio.js" {
  export class StdioServerTransport {
    constructor();
  }
}

declare module "@modelcontextprotocol/sdk/server/sse.js" {
  import { IncomingMessage, ServerResponse } from "http";
  export class SSEServerTransport {
    readonly sessionId: string;
    constructor(endpoint: string, res: ServerResponse);
    handlePostMessage(req: IncomingMessage, res: ServerResponse): Promise<void>;
  }
}
