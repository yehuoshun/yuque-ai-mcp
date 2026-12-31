/**
 * doc/import-file-utils/process-assets — 按模式处理引用（direct/upload_assets/embed_assets）
 */

import { existsSync } from "node:fs";
import { basename } from "node:path";
import { apiPost, isErrorResult } from "../../common/api-client.js";
import { fetchUserIdForUpload, uploadImage, uploadAttachmentFile } from "./upload.js";
import { isEmbeddable, parseAttachmentContent } from "./parse-attachment.js";
import type { AssetRef, AssetResult, ImportMode } from "./types.js";

export type { AssetResult } from "./types.js";

/**
 * 按模式处理所有本地引用，返回处理结果列表。
 * 从 import-file.ts handler 中抽离，保持 handler 简洁。
 */
export async function processAssets(
  mode: ImportMode,
  refs: AssetRef[],
  bookId: string,
  cfg: { cookie?: string; ctoken?: string; token: string; api_base: string },
): Promise<AssetResult[]> {
  const results: AssetResult[] = [];

  if (mode === "direct") {
    for (const ref of refs) {
      results.push({ original: ref.originalPath, type: ref.type });
    }
    return results;
  }

  if (mode === "upload_assets") {
    const cookie = cfg.cookie || "";
    const ctoken = cfg.ctoken || "";
    const hasCookie = !!cookie && !!ctoken;

    if (!hasCookie) {
      return [{ original: "", type: "error", error: "upload_assets 模式需要配置 Cookie 和 ctoken" }];
    }

    // 获取 user_id（失败就不再继续上传：以前静默置空后 attachable_id 空值混进上传 URL，根因被吞）
    const userIdResult = await fetchUserIdForUpload();
    if (!userIdResult.ok) {
      return [{ original: "", type: "error", error: userIdResult.error }];
    }
    const userId = userIdResult.userId;

    for (const ref of refs) {
      if (ref.error) {
        results.push({ original: ref.originalPath, type: ref.type, error: ref.error });
        continue;
      }
      if (!existsSync(ref.absolutePath)) {
        results.push({ original: ref.originalPath, type: ref.type, error: "文件不存在" });
        continue;
      }

      if (ref.type === "image") {
        const result = await uploadImage(ref.absolutePath, cookie, ctoken, userId);
        if (result.ok) {
          results.push({ original: ref.originalPath, type: "image", cdnUrl: result.url });
        } else {
          results.push({ original: ref.originalPath, type: "image", error: result.error });
        }
      } else {
        const result = await uploadAttachmentFile(ref.absolutePath, cookie, ctoken, userId);
        if (result.ok) {
          results.push({ original: ref.originalPath, type: "attachment", cdnUrl: result.url });
        } else {
          results.push({ original: ref.originalPath, type: "attachment", error: result.error });
        }
      }
    }
    return results;
  }

  if (mode === "embed_assets") {
    const cookie = cfg.cookie || "";
    const ctoken = cfg.ctoken || "";
    /** 懒取 user_id：只有真的遇到图片才多打一次 /user */
    let embedUserId: string | null = null;

    for (const ref of refs) {
      try {
        if (ref.error) {
          results.push({ original: ref.originalPath, type: ref.type, error: ref.error });
          continue;
        }
        if (!existsSync(ref.absolutePath)) {
          results.push({ original: ref.originalPath, type: ref.type, error: "文件不存在" });
          continue;
        }

        if (ref.type === "image") {
          // 图片在 embed_assets 下同样必须换成 CDN 地址：以前这里只 push 一个空结果，
          // 正文里的 ![](./x.png) 原样留在语雀文档里（必然裂图），而 assets 统计显示 failed=0。
          if (!cookie || !ctoken) {
            results.push({
              original: ref.originalPath,
              type: "image",
              error: "图片需上传到语雀 CDN，但未配置 Cookie/ctoken",
            });
            continue;
          }
          if (embedUserId === null) {
            const fetched = await fetchUserIdForUpload();
            if (!fetched.ok) {
              // 以前这里吞错后用空 user_id 继续，上传 URL 的 attachable_id 为空，难以定位根因
              results.push({ original: ref.originalPath, type: "image", error: fetched.error });
              continue;
            }
            embedUserId = fetched.userId;
          }
          const uploaded = await uploadImage(ref.absolutePath, cookie, ctoken, embedUserId);
          results.push(uploaded.ok
            ? { original: ref.originalPath, type: "image", cdnUrl: uploaded.url }
            : { original: ref.originalPath, type: "image", error: uploaded.error });
          continue;
        }

        if (!isEmbeddable(ref.ext)) {
          results.push({
            original: ref.originalPath,
            type: "attachment",
            error: `不支持转义的格式: ${ref.ext}`,
          });
          continue;
        }

        let content: string;
        try {
          content = parseAttachmentContent(ref.absolutePath, ref.ext);
        } catch (parseErr) {
          const errMsg = parseErr instanceof Error ? parseErr.message : String(parseErr);
          content = `*（${basename(ref.absolutePath)} 解析异常: ${errMsg}，请手动查看附件）*`;
          results.push({
            original: ref.originalPath,
            type: "attachment",
            error: `解析异常: ${errMsg}`,
          });
          continue;
        }

        const assetTitle = basename(ref.absolutePath).replace(/\.[^.]+$/, "");

        const payload: Record<string, unknown> = {
          title: assetTitle,
          body: content,
          format: "markdown",
        };
        const data = await apiPost(`/repos/${bookId}/docs`, payload, `Create embed doc: ${assetTitle}`);
        if (isErrorResult(data)) {
          results.push({
            original: ref.originalPath,
            type: "attachment",
            error: "创建子文档失败",
          });
          continue;
        }

        const newDoc = (data as { data?: { id: number; slug: string } }).data;
        if (!newDoc?.id) {
          results.push({
            original: ref.originalPath,
            type: "attachment",
            error: "子文档创建返回无 ID",
          });
          continue;
        }

        results.push({
          original: ref.originalPath,
          type: "attachment",
          embedDocId: newDoc.id,
          embedDocSlug: newDoc.slug,
        });
      } catch (err) {
        results.push({
          original: ref.originalPath,
          type: ref.type,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return results;
  }

  return results;
}
