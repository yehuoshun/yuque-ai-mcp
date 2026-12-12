/** 工具输入使用的 JSON Schema 子集。 */
export interface JsonSchema {
  type?: "object" | "array" | "string" | "number" | "integer" | "boolean" | "null" | Array<"object" | "array" | "string" | "number" | "integer" | "boolean" | "null">;
  description?: string;
  enum?: Array<string | number | boolean>;
  const?: string | number | boolean | null;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  oneOf?: JsonSchema[];
  anyOf?: JsonSchema[];
  maxItems?: number;
}

/** 公共类型定义 — 所有工具模块共享 */

export interface McpTool {
  name: string;
  description: string;
  inputSchema?: {
    type: "object";
    properties: Record<string, JsonSchema>;
    required?: string[];
  };
  handler(args?: Record<string, unknown>): Promise<{
    content: Array<{ type: "text"; text: string }>;
    isError?: boolean;
  }>;
}