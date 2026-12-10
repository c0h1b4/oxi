/**
 * Builds a hierarchical folder tree from a flat IMAP folder list.
 *
 * IMAP servers return full mailbox paths (e.g. "INBOX/Clienti/2025") together
 * with a hierarchy delimiter ("/" or ".").  This module groups those flat
 * names into a tree so the sidebar can render collapsible branches instead of
 * one long scrolling list.
 */

import type { Folder } from "@/types/folder";

/** A node in the sidebar folder hierarchy. */
export interface FolderTreeNode {
  /** Full IMAP path of this node (e.g. "INBOX/Clienti/2025"). */
  path: string;
  /** Display label: the last component of the path. */
  label: string;
  /** True for intermediate folders that don't exist as actual mailboxes. */
  isVirtual: boolean;
  /** The underlying mailbox; only present when `isVirtual` is false. */
  folder?: Folder;
  /** Depth in the hierarchy (top level = 0). */
  depth: number;
  /** Sum of unread counts across all real mailboxes in the subtree. */
  unreadTotal: number;
  children: FolderTreeNode[];
}

/** Sort priority for well-known folder names.  Lower = higher in the list. */
export function folderSortOrder(component: string): number {
  const lower = component.toLowerCase();
  if (lower === "inbox") return 0;
  if (lower === "drafts" || lower.includes("draft")) return 1;
  if (lower === "sent" || lower.includes("sent")) return 2;
  if (
    lower === "junk" ||
    lower === "spam" ||
    lower.includes("junk") ||
    lower.includes("spam")
  )
    return 3;
  if (lower === "trash" || lower.includes("trash")) return 4;
  if (lower === "archive" || lower.includes("archive")) return 5;
  return 6; // everything else
}

/** Delimiters IMAP servers commonly use, tried in order as a fallback. */
const CANDIDATE_DELIMITERS = ["/", ".", "\\"];

/**
 * Determines the hierarchy delimiter for a folder list.
 *
 * Uses the delimiters reported by the server (most common one wins).  Falls
 * back to detecting which candidate delimiter appears in most folder names.
 * Returns null when the folders look flat (no usable delimiter).
 */
export function detectDelimiter(folders: Folder[]): string | null {
  const serverCounts = new Map<string, number>();
  for (const f of folders) {
    if (f.delimiter) {
      serverCounts.set(f.delimiter, (serverCounts.get(f.delimiter) ?? 0) + 1);
    }
  }
  let best: string | null = null;
  let bestCount = 0;
  for (const [delim, count] of serverCounts) {
    if (count > bestCount) {
      best = delim;
      bestCount = count;
    }
  }
  if (best) return best;

  let bestCandidate: string | null = null;
  let bestHits = 0;
  for (const candidate of CANDIDATE_DELIMITERS) {
    const hits = folders.filter((f) => f.name.includes(candidate)).length;
    if (hits > bestHits) {
      bestCandidate = candidate;
      bestHits = hits;
    }
  }
  // Require at least two matching names so a lone dot inside a leaf name
  // doesn't create a bogus hierarchy.
  return bestHits >= 2 ? bestCandidate : null;
}

/** Splits a full IMAP folder name into its non-empty components. */
export function splitFolderName(name: string, delimiter: string): string[] {
  return name.split(delimiter).filter((part) => part.length > 0);
}

/** All ancestor paths of a folder, excluding the folder itself. */
export function ancestorPaths(fullName: string, delimiter: string): string[] {
  const parts = splitFolderName(fullName, delimiter);
  const paths: string[] = [];
  for (let i = 1; i < parts.length; i++) {
    paths.push(parts.slice(0, i).join(delimiter));
  }
  return paths;
}

/** Internal mutable node used while building the tree. */
interface MutableNode {
  path: string;
  label: string;
  isVirtual: boolean;
  folder?: Folder;
  children: Map<string, MutableNode>;
}

function insertFolder(
  root: MutableNode,
  folder: Folder,
  delimiter: string,
): void {
  const parts = splitFolderName(folder.name, delimiter);
  if (parts.length === 0) return;
  let current = root;
  const prefix: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    prefix.push(parts[i]);
    const path = prefix.join(delimiter);
    let child = current.children.get(path);
    if (!child) {
      child = { path, label: parts[i], isVirtual: true, children: new Map() };
      current.children.set(path, child);
    }
    if (i === parts.length - 1) {
      child.isVirtual = false;
      child.folder = folder;
    }
    current = child;
  }
}

/**
 * Groups a flat folder list into a sorted tree.
 *
 * Pass `delimiter: null` (or omit it) to keep the list flat: every folder
 * becomes a top-level node with no children.
 */
export function buildFolderTree(
  folders: Folder[],
  delimiter?: string | null,
): FolderTreeNode[] {
  const root: MutableNode = {
    path: "",
    label: "",
    isVirtual: true,
    children: new Map(),
  };

  if (delimiter) {
    for (const folder of folders) {
      insertFolder(root, folder, delimiter);
    }
  } else {
    for (const folder of folders) {
      root.children.set(folder.name, {
        path: folder.name,
        label: folder.name,
        isVirtual: false,
        folder,
        children: new Map(),
      });
    }
  }

  const convert = (node: MutableNode, depth: number): FolderTreeNode => {
    const children = [...node.children.values()].map((c) =>
      convert(c, depth + 1),
    );
    children.sort((a, b) => a.path.localeCompare(b.path));
    const ownUnread = node.folder?.unread_count ?? 0;
    const unreadTotal =
      ownUnread + children.reduce((sum, c) => sum + c.unreadTotal, 0);
    return {
      path: node.path,
      label: node.label,
      isVirtual: node.isVirtual,
      folder: node.folder,
      depth,
      unreadTotal,
      children,
    };
  };

  const firstComponentOf = (path: string): string =>
    delimiter ? (splitFolderName(path, delimiter)[0] ?? path) : path;

  const roots = [...root.children.values()].map((c) => convert(c, 0));
  roots.sort(
    (a, b) =>
      folderSortOrder(firstComponentOf(a.path)) -
        folderSortOrder(firstComponentOf(b.path)) ||
      a.path.localeCompare(b.path),
  );
  return roots;
}
