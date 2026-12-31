/**
 * common/toc-ops/op-types — 批量 TOC 操作的类型定义
 */

export interface CreateTitleOp {
  action: "createTitle";
  title: string;
  target_uuid?: string;
  target_title?: string;
  book_id?: string;
}

export interface AppendNodeOp {
  action: "appendNode";
  doc_ids: string;
  target_uuid?: string;
  target_title?: string;
  action_mode?: string;
  book_id?: string;
}

export interface RemoveNodeOp {
  action: "removeNode";
  node_uuid: string;
  /** sibling（默认）= 只删该节点；child = 连子节点一起删 */
  action_mode?: "sibling" | "child";
  book_id?: string;
}

export interface MoveNodeOp {
  action: "moveNode";
  node_uuid: string;
  doc_id?: number;
  target_uuid?: string;
  target_title?: string;
  action_mode?: string;
  book_id?: string;
}

export interface PrependDocOp {
  action: "prependDoc";
  doc_ids: string;
  target_uuid?: string;
  target_title?: string;
  book_id?: string;
}

export type TocOp = CreateTitleOp | AppendNodeOp | RemoveNodeOp | MoveNodeOp | PrependDocOp;

export interface OpResult {
  index: number;
  /** null = 传入的 op 本身是 null，连 action 都取不到 */
  action: string | null;
  success: boolean;
  detail?: string;
  error?: string;
  new_node_uuid?: string;
  observed_parent_uuid?: string | null;
}
