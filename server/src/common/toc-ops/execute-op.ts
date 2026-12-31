/**
 * common/toc-ops/execute-op — 批量 TOC 操作执行
 *
 * 执行单个 TOC 操作（createTitle/appendNode/removeNode/moveNode/prependDoc）。
 * 从 batch-update.ts 抽离，供批量 TOC 操作共用。
 */

import { apiPut, isErrorResult } from "../api-client.js";
import { getTocCached, invalidateTocCache } from "../toc-cache.js";
import { ensureTitle } from "./ensure.js";
import { resolveTarget } from "./resolve.js";
import { verifyDocPlacement, verifyNodePlacement } from "./verify.js";
import type { TocOp, MoveNodeOp } from "./op-types.js";

export async function executeOp(
  op: TocOp,
  bookId: string,
): Promise<{ success: boolean; detail?: string; error?: string; new_node_uuid?: string; observed_parent_uuid?: string | null }> {
  switch (op.action) {
    case "createTitle": {
      const opBookId = (op as any).book_id || bookId;
      const title = op.title;
      if (!title) return { success: false, error: "createTitle 缺少 title 字段" };

      // 支持 target_title：与 appendNode/moveNode 一致，按名称解析目标父节点。
      // 之前只认 target_uuid，传 target_title 会被静默忽略导致建到根目录。
      let targetUuid = op.target_uuid;
      if (!targetUuid && op.target_title) {
        targetUuid = await resolveTarget(opBookId, op as any);
      }

      const { uuid, created } = await ensureTitle(opBookId, title, targetUuid);
      if (created) {
        return { success: true, detail: `创建目录: ${title}`, new_node_uuid: uuid };
      } else {
        return { success: true, detail: `复用已有目录: ${title}`, new_node_uuid: uuid };
      }
    }

    case "appendNode": {
      const opBookId = (op as any).book_id || bookId;
      let docIds: number[];
      try {
        docIds = JSON.parse(op.doc_ids);
        if (!Array.isArray(docIds) || docIds.length === 0) {
          return { success: false, error: "appendNode doc_ids 必须是非空 JSON 数组" };
        }
      } catch {
        return { success: false, error: "appendNode doc_ids 格式无效" };
      }

      const targetUuid = await resolveTarget(opBookId, op as any);

      // 有目标目录时：先挂根再移（语雀 API 的 target_uuid 对 DOC 类型不可靠）
      if (targetUuid) {
        // Step 1: 挂到根目录
        const rootResult = await apiPut(`/repos/${opBookId}/toc`, {
          action: "appendNode",
          action_mode: "child",
          type: "DOC",
          doc_ids: docIds,
        }, `Append docs to root`);
        if (isErrorResult(rootResult)) {
          return { success: false, error: `挂载文档到根目录失败: ${docIds.join(",")}` };
        }

        // Step 2: 从 PUT 响应提取新节点 uuid，逐个 remove + append 到目标
        const rootToc = (rootResult as { data?: Array<Record<string, unknown>> }).data || [];
        invalidateTocCache(opBookId);

        const moved: number[] = [];
        for (const docId of docIds) {
          const newNode = rootToc.find((n: Record<string, unknown>) => n.doc_id === docId && !n.parent_uuid);
          if (!newNode?.uuid) continue;
          await apiPut(`/repos/${opBookId}/toc`, {
            action: "removeNode",
            action_mode: "sibling",
            node_uuid: newNode.uuid,
          }, `Move: remove ${newNode.uuid}`);
          await apiPut(`/repos/${opBookId}/toc`, {
            action: "appendNode",
            action_mode: "child",
            type: "DOC",
            doc_ids: [docId],
            target_uuid: targetUuid,
          }, `Move: append ${docId}`);
          moved.push(docId);
        }

        const verified = await verifyDocPlacement(opBookId, targetUuid, docIds);
        if (!verified.ok) {
          return {
            success: false,
            error: verified.unavailable
              ? `挂载结果无法确认（回读 TOC 失败，请手动 list_toc 核对）: 目标目录 ${targetUuid}`
              : `挂载未生效（回读 TOC 校验失败）: 目标目录 ${targetUuid}，未落位文档 ${verified.missing.join(",")}`,
          };
        }
        return { success: true, detail: `挂载文档 ${moved.join(",")} 到目录（已回读校验）` };
      }

      // 无目标目录：直接挂到根目录
      const payload: Record<string, unknown> = {
        action: "appendNode",
        action_mode: op.action_mode || "child",
        type: "DOC",
        doc_ids: docIds,
      };

      const data = await apiPut(`/repos/${opBookId}/toc`, payload, `Append docs to TOC`);
      if (isErrorResult(data)) {
        return { success: false, error: `挂载文档失败: ${docIds.join(",")}` };
      }

      invalidateTocCache(opBookId);
      return { success: true, detail: `挂载文档 ${docIds.join(",")} 到根目录` };
    }

    case "prependDoc": {
      const opBookId = (op as any).book_id || bookId;
      let docIds: number[];
      try {
        docIds = JSON.parse(op.doc_ids);
        if (!Array.isArray(docIds) || docIds.length === 0) {
          return { success: false, error: "prependDoc doc_ids 必须是非空 JSON 数组" };
        }
      } catch {
        return { success: false, error: "prependDoc doc_ids 格式无效" };
      }

      const targetUuid = await resolveTarget(opBookId, op as any);
      if (!targetUuid) {
        return { success: false, error: "prependDoc 需要 target_uuid 或 target_title（不能首插到根目录）" };
      }

      // Step 1: appendNode 到根目录 → 拿到新节点 uuid
      const rootResult = await apiPut(`/repos/${opBookId}/toc`, {
        action: "appendNode",
        action_mode: "child",
        type: "DOC",
        doc_ids: docIds,
      }, `Prepend: append to root`);
      if (isErrorResult(rootResult)) {
        return { success: false, error: `prependDoc 挂根失败: ${docIds.join(",")}` };
      }

      const rootToc = (rootResult as { data?: Array<Record<string, unknown>> }).data || [];
      invalidateTocCache(opBookId);

      // Step 2: 逐个 remove + prependNode 到目标最前面
      const moved: number[] = [];
      for (const docId of docIds) {
        const newNode = rootToc.find((n: Record<string, unknown>) => n.doc_id === docId && !n.parent_uuid);
        if (!newNode?.uuid) continue;
        await apiPut(`/repos/${opBookId}/toc`, {
          action: "removeNode",
          action_mode: "sibling",
          node_uuid: newNode.uuid,
        }, `Prepend: remove ${newNode.uuid}`);
        await apiPut(`/repos/${opBookId}/toc`, {
          action: "prependNode",
          action_mode: "child",
          type: "DOC",
          doc_ids: [docId],
          target_uuid: targetUuid,
        }, `Prepend: prepend ${docId}`);
        moved.push(docId);
      }

      const verified = await verifyDocPlacement(opBookId, targetUuid, docIds);
      if (!verified.ok) {
        return {
          success: false,
          error: verified.unavailable
            ? `首插结果无法确认（回读 TOC 失败，请手动 list_toc 核对）: 目标目录 ${targetUuid}`
            : `首插未生效（回读 TOC 校验失败）: 目标目录 ${targetUuid}，未落位文档 ${verified.missing.join(",")}`,
        };
      }
      return { success: true, detail: `首插文档 ${moved.join(",")} 到目录（已回读校验）` };
    }

    case "removeNode": {
      const opBookId = (op as any).book_id || bookId;
      if (!op.node_uuid) return { success: false, error: "removeNode 缺少 node_uuid 字段" };

      const data = await apiPut(`/repos/${opBookId}/toc`, {
        action: "removeNode",
        // 默认 sibling（只删该节点）；传 child 可连子节点一起删（2026-10-16 实测可用）
        action_mode: op.action_mode ?? "sibling",
        node_uuid: op.node_uuid,
      }, `Remove TOC node: ${op.node_uuid}`);
      if (isErrorResult(data)) {
        return { success: false, error: `删除节点失败: ${op.node_uuid}` };
      }
      invalidateTocCache(opBookId);
      return { success: true, detail: `删除节点: ${op.node_uuid}` };
    }

    case "moveNode": {
      const opBookId = (op as any).book_id || bookId;
      if (!op.node_uuid) return { success: false, error: "moveNode 缺少 node_uuid 字段" };

      const targetUuid = await resolveTarget(opBookId, op as any);

      let nodeUuid = op.node_uuid;
      let nodeDocId: number | undefined;

      const nodes = await getTocCached(opBookId);
      const node = nodes.find((n: Record<string, unknown>) => n.uuid === op.node_uuid);

      if (!node) {
        // 节点不在 TOC 中：需要 doc_id 来先挂根再移
        const docId = (op as MoveNodeOp).doc_id;
        if (!docId) {
          return { success: false, error: `节点不在 TOC 中: ${op.node_uuid}。请提供 doc_id 字段，工具会自动挂根再移` };
        }

        // 先挂到根目录
        const rootResult = await apiPut(`/repos/${opBookId}/toc`, {
          action: "appendNode",
          action_mode: "child",
          type: "DOC",
          doc_ids: [docId],
        }, `Move orphan: append to root ${docId}`);
        if (isErrorResult(rootResult)) {
          return { success: false, error: `游离文档挂根失败: ${docId}` };
        }

        // 从 PUT 响应提取新节点 uuid
        const rootToc = (rootResult as { data?: Array<Record<string, unknown>> }).data || [];
        invalidateTocCache(opBookId);
        const newNode = rootToc.find((n: Record<string, unknown>) => n.doc_id === docId && !n.parent_uuid);
        if (!newNode?.uuid) {
          return { success: false, error: `挂根后找不到文档: ${docId}` };
        }

        nodeUuid = newNode.uuid as string;
        nodeDocId = docId;
      } else {
        nodeDocId = node.doc_id as number;
      }

      // 移动节点：用 node_uuid 直移（appendNode + node_uuid + target_uuid）。
      // 语雀 v2 对 DOC 的 target_uuid 用 doc_ids 不可靠（会把目标目录顶到根目录 / 漏挂），
      // 故弃用 remove + append(doc_ids) 两段式，改为官方 node_uuid 移动，保留原 uuid。
      const movePayload: Record<string, unknown> = {
        action: "appendNode",
        action_mode: op.action_mode || "child",
        node_uuid: nodeUuid,
      };
      if (targetUuid) movePayload.target_uuid = targetUuid;

      const moveResult = await apiPut(`/repos/${opBookId}/toc`, movePayload, `Move node: ${nodeUuid}`);
      if (isErrorResult(moveResult)) {
        return { success: false, error: `移动节点失败: ${nodeUuid}` };
      }

      const verified = await verifyNodePlacement(opBookId, targetUuid ?? null, nodeUuid);
      if (!verified.ok) {
        return {
          success: false,
          error: verified.state === "unavailable"
            ? `移动结果无法确认（回读 TOC 失败，请手动 list_toc 核对）: 节点 ${nodeUuid}`
            : `移动未生效（回读 TOC 校验失败）: 节点 ${nodeUuid} 不在目标目录 ${targetUuid ?? "(根目录)"} 下（回读显示当前父目录：${verified.observedParent === undefined ? "未知" : (verified.observedParent ?? "根目录")}，可用 yuque_get_toc 复核）`,
          observed_parent_uuid: verified.observedParent,
        };
      }
      const detail = !node
        ? `移动游离节点: doc_id=${nodeDocId} → 目标目录（已回读校验）`
        : `移动节点: ${nodeUuid}（已回读校验）`;
      return { success: true, detail };
    }

    default:
      return { success: false, error: `未知操作: ${(op as any).action}` };
  }
}
