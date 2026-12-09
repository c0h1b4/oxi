"use client";

import { useState, useRef, useEffect, useCallback, useMemo, Fragment } from "react";
import {
  Inbox,
  Send,
  FileText,
  Trash2,
  AlertCircle,
  Star,
  Folder,
  Loader2,
  FolderPlus,
  Check,
  X,
  ChevronRight,
} from "lucide-react";
import { useIsFetching } from "@tanstack/react-query";
import { useFolders, useRenameFolder } from "@/hooks/useFolders";
import { useQuota } from "@/hooks/useQuota";
import { useMoveMessage, usePrefetchAllFolders } from "@/hooks/useMessages";
import { useListDrafts } from "@/hooks/useCompose";
import { useUiStore } from "@/stores/useUiStore";
import { Button } from "@/components/ui/button";
import { FolderContextMenu } from "@/components/mail/FolderContextMenu";
import { CreateFolderDialog } from "@/components/mail/CreateFolderDialog";
import { AccountSwitcher } from "@/components/accounts/AccountSwitcher";
import { cn } from "@/lib/utils";
import { TagSection } from "@/components/mail/TagSection";
import {
  buildFolderTree,
  detectDelimiter,
  ancestorPaths,
  type FolderTreeNode,
} from "@/lib/folderTree";
import type { Folder as FolderType } from "@/types/folder";

/** Map raw folder names to user-friendly display names. */
export function formatFolderName(name: string): string {
  const lower = name.toLowerCase();
  if (lower === "inbox") return "Inbox";
  if (lower === "drafts" || lower === "[gmail]/drafts") return "Drafts";
  if (lower === "sent" || lower === "[gmail]/sent mail") return "Sent";
  if (lower === "trash" || lower === "[gmail]/trash") return "Trash";
  if (lower === "junk" || lower === "spam" || lower === "[gmail]/spam") return "Spam";
  if (lower === "archive" || lower === "[gmail]/all mail") return "Archive";
  if (lower === "starred" || lower === "flagged") return "Starred";
  return name;
}

/** Check whether a folder name refers to the Drafts folder. */
export function isDraftsFolder(name: string): boolean {
  const lower = name.toLowerCase();
  return lower === "drafts" || lower === "[gmail]/drafts";
}

function getFolderIcon(name: string) {
  const lower = name.toLowerCase();

  if (lower === "inbox") return <Inbox className="size-4" />;
  if (lower === "sent" || lower.includes("sent")) return <Send className="size-4" />;
  if (lower === "drafts" || lower.includes("draft")) return <FileText className="size-4" />;
  if (lower === "trash" || lower.includes("trash")) return <Trash2 className="size-4" />;
  if (lower === "junk" || lower === "spam" || lower.includes("junk") || lower.includes("spam"))
    return <AlertCircle className="size-4" />;
  if (lower === "starred" || lower === "flagged") return <Star className="size-4" />;

  return <Folder className="size-4" />;
}

function SkeletonList() {
  return (
    <div className="flex flex-col gap-1 p-2">
      {Array.from({ length: 5 }).map((_, i) => (
        <div
          key={i}
          className="h-9 animate-pulse rounded-md bg-sidebar-accent"
        />
      ))}
    </div>
  );
}

function InlineRenameInput({
  currentName,
  onDone,
}: {
  currentName: string;
  onDone: () => void;
}) {
  const [value, setValue] = useState(currentName);
  const inputRef = useRef<HTMLInputElement>(null);
  const renameFolder = useRenameFolder();

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  const handleSubmit = useCallback(() => {
    const trimmed = value.trim();
    if (!trimmed || trimmed === currentName) {
      onDone();
      return;
    }
    renameFolder.mutate(
      { name: currentName, newName: trimmed },
      {
        onSuccess: () => onDone(),
        onError: () => {
          // Keep input open on error so user can retry
        },
      },
    );
  }, [value, currentName, renameFolder, onDone]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === "Enter") {
        e.preventDefault();
        handleSubmit();
      } else if (e.key === "Escape") {
        onDone();
      }
    },
    [handleSubmit, onDone],
  );

  return (
    <div className="flex w-full items-center gap-1 px-3 py-1">
      <input
        ref={inputRef}
        type="text"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={handleKeyDown}
        onBlur={handleSubmit}
        className={cn(
          "flex-1 rounded border border-input bg-background px-2 py-1 text-sm text-foreground",
          "outline-none focus:border-ring focus:ring-1 focus:ring-ring/50",
        )}
        disabled={renameFolder.isPending}
        autoComplete="off"
        spellCheck={false}
      />
      {renameFolder.isPending ? (
        <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" />
      ) : (
        <>
          <button
            type="button"
            onClick={handleSubmit}
            className="rounded p-0.5 text-muted-foreground hover:text-foreground"
            aria-label="Confirm rename"
          >
            <Check className="size-3.5" />
          </button>
          <button
            type="button"
            onClick={onDone}
            className="rounded p-0.5 text-muted-foreground hover:text-foreground"
            aria-label="Cancel rename"
          >
            <X className="size-3.5" />
          </button>
        </>
      )}
      {renameFolder.isError && (
        <span className="text-xs text-destructive" title={renameFolder.error?.message}>
          Error
        </span>
      )}
    </div>
  );
}

function FolderItem({
  folder,
  label,
  depth,
  hasChildren,
  isExpanded,
  onToggle,
  isRenaming,
  onStartRename,
  onEndRename,
}: {
  folder: FolderType;
  /** Display label: the last component of the folder path. */
  label: string;
  depth: number;
  hasChildren: boolean;
  isExpanded: boolean;
  onToggle: () => void;
  isRenaming: boolean;
  onStartRename: () => void;
  onEndRename: () => void;
}) {
  const activeFolder = useUiStore((s) => s.activeFolder);
  const setActiveFolder = useUiStore((s) => s.setActiveFolder);
  const clearSearch = useUiStore((s) => s.clearSearch);
  const isActive = activeFolder === folder.name;
  const isFetching = useIsFetching({ queryKey: ["messages", folder.name] });
  const moveMessage = useMoveMessage({ confirmation: true });
  const [isDragOver, setIsDragOver] = useState(false);
  const dragCounter = useRef(0);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
  }, []);

  const handleDragEnter = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    dragCounter.current += 1;
    setIsDragOver(true);
  }, []);

  const handleDragLeave = useCallback(() => {
    dragCounter.current -= 1;
    if (dragCounter.current <= 0) {
      dragCounter.current = 0;
      setIsDragOver(false);
    }
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      dragCounter.current = 0;
      setIsDragOver(false);
      try {
        const raw = e.dataTransfer.getData("application/json");
        if (!raw) return;
        const data = JSON.parse(raw) as {
          uid: number;
          folder: string;
          subject: string;
        };
        if (data.folder === folder.name) return; // same folder, no-op
        moveMessage.mutate({
          fromFolder: data.folder,
          toFolder: folder.name,
          uid: data.uid,
        });
      } catch {
        // ignore malformed drag data
      }
    },
    [folder.name, moveMessage],
  );

  const isDrafts = isDraftsFolder(folder.name);
  const { data: draftsData } = useListDrafts(isDrafts);
  const badgeCount = isDrafts ? (draftsData?.drafts.length ?? 0) : folder.unread_count;

  if (isRenaming) {
    return (
      <div
        className={cn(
          "flex w-full items-center gap-3 rounded-md text-sm",
          "bg-sidebar-accent",
        )}
        style={{ paddingLeft: 8 + depth * 14 }}
      >
        {getFolderIcon(folder.name)}
        <InlineRenameInput currentName={folder.name} onDone={onEndRename} />
      </div>
    );
  }

  const isHighlighted = isDragOver || isActive;

  return (
    <FolderContextMenu
      folderName={folder.name}
      onRename={onStartRename}
      onDragOver={handleDragOver}
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <div
        className={cn(
          "flex items-center rounded-md transition-colors",
          isHighlighted
            ? "bg-primary/10"
            : "hover:bg-sidebar-foreground/10",
        )}
        style={{ paddingLeft: 8 + depth * 14 }}
        title={folder.name}
      >
        {hasChildren ? (
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={isExpanded}
            aria-label={isExpanded ? "Collapse folder" : "Expand folder"}
            className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground"
          >
            <ChevronRight
              className={cn(
                "size-3.5 transition-transform",
                isExpanded && "rotate-90",
              )}
            />
          </button>
        ) : (
          <span className="size-6 shrink-0" aria-hidden="true" />
        )}
        <button
          onClick={() => {
            clearSearch();
            setActiveFolder(folder.name);
          }}
          aria-current={isActive ? "page" : undefined}
          className={cn(
            "flex min-w-0 flex-1 items-center gap-2 rounded-md py-2 pr-3 text-sm transition-colors [@media(pointer:coarse)]:min-h-11",
            isHighlighted
              ? "font-semibold text-primary"
              : "font-medium text-sidebar-foreground",
          )}
        >
          {getFolderIcon(folder.name)}
          <span className="flex-1 truncate text-left">{formatFolderName(label)}</span>
          {badgeCount > 0 ? (
            <span
              className={cn(
                "min-w-[20px] rounded-full px-1.5 py-0.5 text-center text-xs font-semibold",
                isDrafts
                  ? "bg-muted-foreground/20 text-muted-foreground"
                  : "bg-primary text-primary-foreground",
              )}
            >
              {badgeCount}
            </span>
          ) : isFetching > 0 ? (
            <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" />
          ) : null}
        </button>
      </div>
    </FolderContextMenu>
  );
}

/** A collapsible group header for folders that only exist as path prefixes. */
function FolderGroupItem({
  node,
  isExpanded,
  onToggle,
}: {
  node: FolderTreeNode;
  isExpanded: boolean;
  onToggle: () => void;
}) {
  // Show the aggregated unread count only while the group is collapsed,
  // so numbers aren't double-counted with the visible children.
  const showUnread = !isExpanded && node.unreadTotal > 0;

  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={isExpanded}
      aria-label={isExpanded ? "Collapse folder group" : "Expand folder group"}
      title={node.path}
      className="flex w-full items-center rounded-md py-2 pr-3 text-sm font-medium text-sidebar-foreground/90 transition-colors hover:bg-sidebar-foreground/10"
      style={{ paddingLeft: 8 + node.depth * 14 }}
    >
      <span className="flex size-6 shrink-0 items-center justify-center text-muted-foreground">
        <ChevronRight
          className={cn(
            "size-3.5 transition-transform",
            isExpanded && "rotate-90",
          )}
        />
      </span>
      <Folder className="mr-2 size-4 shrink-0 text-muted-foreground" />
      <span className="flex-1 truncate text-left">{formatFolderName(node.label)}</span>
      {showUnread && (
        <span className="min-w-[20px] rounded-full bg-primary/20 px-1.5 py-0.5 text-center text-xs font-semibold text-primary">
          {node.unreadTotal}
        </span>
      )}
    </button>
  );
}

/** Recursively renders one level of the folder tree. */
function FolderTreeLevel({
  nodes,
  expanded,
  onToggle,
  renamingFolder,
  onStartRename,
  onEndRename,
}: {
  nodes: FolderTreeNode[];
  expanded: Set<string>;
  onToggle: (key: string) => void;
  renamingFolder: string | null;
  onStartRename: (name: string) => void;
  onEndRename: () => void;
}) {
  return (
    <>
      {nodes.map((node) => (
        <Fragment key={node.path}>
          {node.isVirtual || !node.folder ? (
            <FolderGroupItem
              node={node}
              isExpanded={expanded.has(node.path)}
              onToggle={() => onToggle(node.path)}
            />
          ) : (
            <FolderItem
              folder={node.folder}
              label={node.label}
              depth={node.depth}
              hasChildren={node.children.length > 0}
              isExpanded={expanded.has(node.path)}
              onToggle={() => onToggle(node.path)}
              isRenaming={renamingFolder === node.path}
              onStartRename={() => onStartRename(node.path)}
              onEndRename={onEndRename}
            />
          )}
          {node.children.length > 0 && expanded.has(node.path) && (
            <FolderTreeLevel
              nodes={node.children}
              expanded={expanded}
              onToggle={onToggle}
              renamingFolder={renamingFolder}
              onStartRename={onStartRename}
              onEndRename={onEndRename}
            />
          )}
        </Fragment>
      ))}
    </>
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function MailboxSpace({ usageBytes, limitBytes }: { usageBytes: number; limitBytes: number | null }) {
  const unlimited = !limitBytes || limitBytes <= 0;

  if (unlimited) {
    return (
      <div className="mt-1 px-1">
        <p className="text-[11px] leading-none text-muted-foreground">
          {formatBytes(usageBytes)} used
        </p>
      </div>
    );
  }

  const pct = Math.min((usageBytes / limitBytes) * 100, 100);
  const isHigh = pct >= 90;
  const isMedium = pct >= 75;

  return (
    <div className="mt-1 px-1">
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
        <div
          className={cn(
            "h-full rounded-full transition-all",
            isHigh ? "bg-destructive" : isMedium ? "bg-yellow-500" : "bg-primary/60",
          )}
          style={{ width: `${pct}%` }}
        />
      </div>
      <p className={cn(
        "mt-1 text-[11px] leading-none",
        isHigh ? "text-destructive" : "text-muted-foreground",
      )}>
        {formatBytes(usageBytes)} of {formatBytes(limitBytes)} used
      </p>
    </div>
  );
}

/** localStorage key for the expanded-folder state. */
const EXPANDED_STORAGE_KEY = "oxi.folder-tree-expanded.v1";

function loadExpandedFolders(): Set<string> {
  try {
    const raw = localStorage.getItem(EXPANDED_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((v): v is string => typeof v === "string"));
  } catch {
    return new Set();
  }
}

export function FolderTree() {
  const { data, isLoading, isError, refetch } = useFolders();
  const { data: quota } = useQuota();
  const activeFolder = useUiStore((s) => s.activeFolder);
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [renamingFolder, setRenamingFolder] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(loadExpandedFolders);

  const folders = data?.folders ?? [];

  // Prefetch messages for all folders in the background after folder list loads.
  usePrefetchAllFolders(
    folders.map((f) => f.name),
    activeFolder,
  );

  // Build the collapsible hierarchy from the flat IMAP folder list.
  const delimiter = useMemo(
    () => (data ? detectDelimiter(data.folders) : null),
    [data],
  );
  const tree = useMemo(
    () => (data ? buildFolderTree(data.folders, delimiter) : []),
    [data, delimiter],
  );

  // Persist the expanded state across reloads.
  useEffect(() => {
    try {
      localStorage.setItem(EXPANDED_STORAGE_KEY, JSON.stringify([...expanded]));
    } catch {
      // Ignore storage failures (e.g. private browsing mode).
    }
  }, [expanded]);

  // Keep the active folder visible: its ancestors are always expanded, on
  // top of whatever the user toggled.  Derived during render (no effect) so
  // there are no cascading re-renders.
  const effectiveExpanded = useMemo(() => {
    if (!activeFolder || !delimiter) return expanded;
    const ancestors = ancestorPaths(activeFolder, delimiter);
    if (ancestors.length === 0) return expanded;
    let next: Set<string> | null = null;
    for (const p of ancestors) {
      if (!expanded.has(p)) {
        if (!next) next = new Set(expanded);
        next.add(p);
      }
    }
    return next ?? expanded;
  }, [expanded, activeFolder, delimiter]);

  const toggleFolder = useCallback((key: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  }, []);

  return (
    <div className="flex h-full flex-col">
      {/* Account switcher */}
      <div className="border-b border-sidebar-border p-2">
        <AccountSwitcher />
      </div>

      {/* Folder list */}
      <nav className="flex-1 overflow-y-auto">
        {isLoading && <SkeletonList />}

        {isError && (
          <div className="flex flex-col items-center gap-3 px-4 py-8 text-center">
            <p className="text-sm text-muted-foreground">
              Failed to load folders
            </p>
            <Button variant="outline" size="sm" onClick={() => refetch()}>
              Retry
            </Button>
          </div>
        )}

        {data && tree.length > 0 && (
          <div className="flex flex-col gap-0.5">
            <FolderTreeLevel
              nodes={tree}
              expanded={effectiveExpanded}
              onToggle={toggleFolder}
              renamingFolder={renamingFolder}
              onStartRename={setRenamingFolder}
              onEndRename={() => setRenamingFolder(null)}
            />
          </div>
        )}

        {/* Tags section */}
        <TagSection />
      </nav>

      {/* New folder button + mailbox space */}
      <div className="border-t border-sidebar-border p-2">
        <Button
          variant="ghost"
          size="sm"
          className="w-full justify-start gap-2 text-muted-foreground hover:text-foreground"
          onClick={() => setCreateDialogOpen(true)}
        >
          <FolderPlus className="size-4" />
          New folder
        </Button>
        {quota?.usage_bytes != null && (
          <>
            <div className="my-1.5 border-t border-sidebar-border" />
            <MailboxSpace usageBytes={quota.usage_bytes} limitBytes={quota.limit_bytes} />
          </>
        )}
      </div>

      {/* Create folder dialog */}
      <CreateFolderDialog
        open={createDialogOpen}
        onClose={() => setCreateDialogOpen(false)}
      />
    </div>
  );
}
