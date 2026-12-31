/**
 * doc/import-file-utils/types — 文件导入共用类型
 */

export type ImportMode = "direct" | "upload_assets" | "embed_assets";

export interface AssetResult {
  original: string;
  type: string;
  cdnUrl?: string;
  embedDocId?: number;
  embedDocSlug?: string;
  error?: string;
}

export interface AssetRef {
  originalPath: string;
  absolutePath: string;
  type: "image" | "attachment";
  ext: string;
  cdnUrl?: string;
  embedDocId?: number;
  embedDocSlug?: string;
  error?: string;
}
