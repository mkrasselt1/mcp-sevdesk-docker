import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ErrorCode,
  McpError,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { SevdeskClient } from "./client.js";
import {
  contactTools,
  invoiceTools,
  documentSearchTools,
  voucherTools,
  accountTools,
  partTools,
  tagTools,
  salesDocumentTools,
  documentActionTools,
  voucherEditingTools,
  contactDetailTools,
  exportTools,
  systemTools,
} from "./tools/index.js";
import { TOOL_SCOPES, type Scope } from "./permissions.js";

/** Server version, reported to MCP clients and in the startup log (keep in sync with package.json). */
export const VERSION = "2.0.0";

// Combine all tools
export const allTools = {
  ...contactTools,
  ...invoiceTools,
  ...documentSearchTools,
  ...voucherTools,
  ...accountTools,
  ...partTools,
  ...tagTools,
  ...salesDocumentTools,
  ...documentActionTools,
  ...voucherEditingTools,
  ...contactDetailTools,
  ...exportTools,
  ...systemTools,
};

export type ToolName = keyof typeof allTools;

// Compile-time check: every registered tool has a scope and vice versa.
const _scopeCheck: Record<ToolName, Scope> = TOOL_SCOPES;
void _scopeCheck;

/** Maximum length of an upstream error message passed back to the client. */
const MAX_ERROR_LENGTH = 500;

export function toolsForScopes(scopes: readonly Scope[]): ToolName[] {
  const granted = new Set(scopes);
  return (Object.keys(allTools) as ToolName[]).filter((name) => granted.has(TOOL_SCOPES[name]));
}

/**
 * Builds an MCP server instance bound to one sevdesk client and a set of granted scopes.
 * Tools outside the granted scopes are neither listed nor callable.
 */
export function createMcpServer(client: SevdeskClient, scopes: readonly Scope[]): Server {
  const allowed = new Set<string>(toolsForScopes(scopes));

  const server = new Server(
    { name: "mcp-sevdesk", version: VERSION },
    { capabilities: { tools: {} } }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const tools = [...allowed].map((name) => {
      const tool = allTools[name as ToolName];
      const scope = TOOL_SCOPES[name as ToolName];
      return {
        name,
        description: tool.description,
        inputSchema: zodToJsonSchema(tool.inputSchema),
        annotations: {
          readOnlyHint: scope === "sevdesk:read",
          destructiveHint: scope === "sevdesk:delete" || scope === "sevdesk:booking" || scope === "sevdesk:enshrine",
          openWorldHint: scope === "sevdesk:email",
        },
      };
    });
    return { tools };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;

    if (!Object.prototype.hasOwnProperty.call(allTools, name)) {
      throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${name}`);
    }
    if (!allowed.has(name)) {
      throw new McpError(
        ErrorCode.InvalidRequest,
        `Tool ${name} requires scope ${TOOL_SCOPES[name as ToolName]}, which was not granted`
      );
    }

    const tool = allTools[name as ToolName];

    try {
      const validatedArgs = tool.inputSchema.parse(args ?? {});
      const result = await (tool.handler as any)(client, validatedArgs);
      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
      };
    } catch (error) {
      if (error instanceof z.ZodError) {
        throw new McpError(
          ErrorCode.InvalidParams,
          `Invalid parameters: ${error.issues.map((e) => `${e.path.join(".")}: ${e.message}`).join(", ")}`
        );
      }
      let errorMessage = error instanceof Error ? error.message : String(error);
      if (errorMessage.length > MAX_ERROR_LENGTH) {
        errorMessage = errorMessage.slice(0, MAX_ERROR_LENGTH) + "…";
      }
      return {
        content: [{ type: "text", text: `Error: ${errorMessage}` }],
        isError: true,
      };
    }
  });

  return server;
}

// Convert Zod schema to JSON Schema
function zodToJsonSchema(schema: z.ZodType): object {
  const jsonSchema: Record<string, any> = {
    type: "object",
    properties: {},
    required: [],
  };

  if (schema instanceof z.ZodObject) {
    const shape = schema.shape;
    for (const [key, value] of Object.entries(shape)) {
      const zodValue = value as z.ZodType;
      jsonSchema.properties[key] = zodTypeToJsonSchema(zodValue);
      if (!(zodValue instanceof z.ZodOptional)) {
        jsonSchema.required.push(key);
      }
    }
  }

  if (jsonSchema.required.length === 0) {
    delete jsonSchema.required;
  }

  return jsonSchema;
}

function zodTypeToJsonSchema(zodType: unknown): object {
  const withDescription = (schema: Record<string, any>, t: { description?: string }) => {
    if (t.description) schema.description = t.description;
    return schema;
  };

  if (zodType instanceof z.ZodOptional) {
    // .optional().describe() puts the description on the wrapper; keep it.
    return withDescription({ ...zodTypeToJsonSchema(zodType.unwrap()) }, zodType);
  }
  if (zodType instanceof z.ZodString || zodType instanceof z.ZodEmail) {
    return withDescription({ type: "string" }, zodType);
  }
  if (zodType instanceof z.ZodNumber) {
    return withDescription({ type: zodType.format === "safeint" ? "integer" : "number" }, zodType);
  }
  if (zodType instanceof z.ZodBoolean) {
    return withDescription({ type: "boolean" }, zodType);
  }
  if (zodType instanceof z.ZodEnum) {
    return withDescription({ type: "string", enum: zodType.options }, zodType);
  }
  if (zodType instanceof z.ZodArray) {
    return withDescription({ type: "array", items: zodTypeToJsonSchema(zodType.element) }, zodType);
  }
  return { type: "string" };
}
