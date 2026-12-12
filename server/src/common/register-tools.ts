/**
 * 工具注册中心 — 所有工具的 import + 数组 + 注册逻辑
 *
 * 这是工具列表的唯一真实来源。index.ts 和 http.ts 都从这里引用。
 * 新增工具：在对应域的 index.ts 加 export + 数组，此处自动包含。
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { userTools } from "../user/index.js";
import { searchTools } from "../search/index.js";
import { groupTools } from "../group/index.js";
import { docTools } from "../doc/index.js";
import { tocTools } from "../toc/index.js";
import { repoTools } from "../repo/index.js";
import { statisticTools } from "../statistic/index.js";
import { noteTools } from "../note/index.js";
import { recycleTools } from "../recycle/index.js";
import { uploadTools } from "../upload/index.js";
import { boardTools } from "../board/index.js";
import { mineTools } from "../mine/index.js";
import { webDocTools } from "../web-doc/index.js";
import type { JsonSchema } from "./types.js";

/** 所有工具（按域展开，唯一真实来源） */
export const ALL_TOOLS = [
  ...userTools,
  ...searchTools,
  ...groupTools,
  ...docTools,
  ...tocTools,
  ...repoTools,
  ...statisticTools,
  ...noteTools,
  ...recycleTools,
  ...uploadTools,
  ...boardTools,
  ...mineTools,
  ...webDocTools,
];

/** 按域统计工具数 */
export const DOMAIN_COUNTS = {
  user: userTools.length,
  search: searchTools.length,
  group: groupTools.length,
  doc: docTools.length,
  toc: tocTools.length,
  repo: repoTools.length,
  statistic: statisticTools.length,
  note: noteTools.length,
  recycle: recycleTools.length,
  upload: uploadTools.length,
  board: boardTools.length,
  mine: mineTools.length,
  web_doc: webDocTools.length,
};

function unionOrSingle(types: z.ZodTypeAny[]): z.ZodTypeAny {
  if (types.length === 1) return types[0];
  return z.union(types as [z.ZodTypeAny, z.ZodTypeAny, ...z.ZodTypeAny[]]);
}

/** 将工具声明中的 JSON Schema 子集递归映射为 Zod，未知形态保持 unknown 而不是字符串。 */
function jsonSchemaToZod(schema: JsonSchema): z.ZodTypeAny {
  if (schema.const !== undefined) return z.literal(schema.const);
  if (schema.enum && schema.enum.length > 0) {
    return unionOrSingle(schema.enum.map(value => z.literal(value)));
  }
  const variants = schema.oneOf ?? schema.anyOf;
  if (variants && variants.length > 0) {
    return unionOrSingle(variants.map(jsonSchemaToZod));
  }
  if (Array.isArray(schema.type)) {
    return unionOrSingle(schema.type.map(type => jsonSchemaToZod({ ...schema, type })));
  }
  switch (schema.type) {
    case "string": return z.string();
    case "number": return z.number();
    case "integer": return z.number().int();
    case "boolean": return z.boolean();
    case "null": return z.null();
    case "array": {
      const itemType = schema.items ? jsonSchemaToZod(schema.items) : z.unknown();
      const arrayType = z.array(itemType);
      return schema.maxItems === undefined ? arrayType : arrayType.max(schema.maxItems);
    }
    case "object": {
      if (schema.properties) {
        const shape: Record<string, z.ZodTypeAny> = {};
        for (const [key, property] of Object.entries(schema.properties)) {
          const propertyType = jsonSchemaToZod(property);
          shape[key] = schema.required?.includes(key) ? propertyType : propertyType.optional();
        }
        return z.object(shape);
      }
      return z.record(z.string(), z.unknown());
    }
    default: return z.unknown();
  }
}

/** 将 JSON Schema 转为 Zod raw shape 并注册到 McpServer */
export function registerAllTools(server: McpServer): void {
  for (const tool of ALL_TOOLS) {
    if (tool.inputSchema) {
      const shape: Record<string, z.ZodTypeAny> = {};
      for (const [key, property] of Object.entries(tool.inputSchema.properties)) {
        let zodType = jsonSchemaToZod(property);
        if (property.description) zodType = zodType.describe(property.description);
        if (!tool.inputSchema.required?.includes(key)) zodType = zodType.optional();
        shape[key] = zodType;
      }
      server.registerTool(tool.name, {
        description: tool.description,
        inputSchema: shape,
      }, tool.handler);
    } else {
      server.registerTool(tool.name, { description: tool.description }, tool.handler);
    }
  }
}
