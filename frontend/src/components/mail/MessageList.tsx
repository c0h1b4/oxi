"use client";

import { useRef, useCallback, useEffect, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { AnimatePresence } from "framer-motion";
import { AnimatedDiv } from "@/lib/motion/AnimatedDiv";
import { PenLine, X, PanelRight, Loader2, ChevronLeft, ChevronRight } from "lucide-react";
import { useMessages } from "@/hooks/useMessages";
import { useMessageRemovals } from "@/hooks/pending-message-removals";
import { useTags, useTagMessages } from "@/hooks/useTags";
import { useListDrafts, useGetDraft, useDeleteDraft } from "@/hooks/useCompose";
import { createFadeSlideVariants, type MotionVariants } from "@/lib/motion/variants";
import type { AnimationMode } from "@/lib/motion/config";
import { ANIMATION_MODES } from "@/lib/motion/config";
import { useUiStore } from "@/stores/useUiStore";
import { useComposeStore } from "@/stores/useComposeStore";
import { useLocale } from "@/hooks/useI18n";
import { humanizeDate } from "@/lib/i18n/format";
import { MessageListItem } from "./MessageListItem";
import { formatFolderName, isDraftsFolder } from "./FolderTree";
import { BulkActionBar } from "./BulkActionBar";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Pre-computed fade-slide variants keyed by animation mode — avoids per-render allocation. */
const ROW_MOTION_VARIANTS_BY_MODE: Record<AnimationMode, MotionVariants> = Object.fromEntries(
  ANIMATION_MODES.map((mode) => [mode, createFadeSlideVariants(mode, "y")]),
) as Record<AnimationMode, MotionVariants>;

function SkeletonRows({ count, height }: { count: number; height: number }) {
  return (
    <div className="flex flex-col">
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className="flex items-center gap-3 border-b border-border px-3"
          style={{ height }}
        >
          <div className="h-3 w-3 animate-pulse rounded-full bg-muted" />
          <div className="h-3 w-24 animate-pulse rounded bg-muted" />
          <div className="h-3 flex-1 animate-pulse rounded bg-muted" />
          <div className="h-3 w-12 animate-pulse rounded bg-muted" />
        </div>
      ))}
    </div>
  );
}

function DraftItems() {
  const locale = useLocale();
  const { data } = useListDrafts(true);
  const deleteDraft = useDeleteDraft();
  const openDraft = useComposeStore((s) => s.openDraft);
  const isComposeOpen = useComposeStore((s) => s.isOpen);
  const [loadingDraftId, setLoadingDraftId] = useState<string | null>(null);
  const getDraft = useGetDraft(loadingDraftId);

  // When draft data arrives, open it in the compose dialog.
  useEffect(() => {
    if (!getDraft.data || !loadingDraftId) return;
    const d = getDraft.data;
    openDraft({
      id: d.id,
      to: d.to,
      cc: d.cc,
      bcc: d.bcc,
      subject: d.subject,
      body: d.html_body ?? d.text_body,
      inReplyTo: d.in_reply_to,
      references: d.references,
      attachments: d.attachments.map((a) => ({
        id: a.id,
        filename: a.filename,
        contentType: a.content_type,
        size: a.size,
      })),
    });
    setLoadingDraftId(null); // eslint-disable-line react-hooks/set-state-in-effect -- clearing after zustand store update
  }, [getDraft.data, loadingDraftId, openDraft]);

  const drafts = data?.drafts ?? [];
  if (drafts.length === 0) return null;

  return (
    <>
      {drafts.map((draft) => (
        <div
          key={draft.id}
          role="row"
          tabIndex={0}
          onClick={() => {
            if (!isComposeOpen) setLoadingDraftId(draft.id);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              if (!isComposeOpen) setLoadingDraftId(draft.id);
            }
          }}
          className={cn(
            "group flex h-16 cursor-pointer flex-col justify-center border-b border-border px-3 py-1.5 transition-colors",
            "hover:bg-muted bg-transparent",
          )}
        >
          {/* Top row: "Draft" label + date + delete */}
          <div className="flex items-center gap-2">
            <PenLine className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate text-xs font-normal text-muted-foreground">
              {draft.to || "No recipient"}
            </span>
            <span className="shrink-0 text-xs font-normal text-muted-foreground">
              {humanizeDate(locale, draft.updated_at)}
            </span>
            <button
              onClick={(e) => {
                e.stopPropagation();
                deleteDraft.mutate(draft.id);
              }}
              className="flex shrink-0 items-center justify-center rounded p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground md:invisible md:p-0.5 md:group-hover:visible md:group-focus-within:visible [@media(pointer:coarse)]:visible"
              title="Delete draft"
            >
              <X className="size-3" />
            </button>
          </div>

          {/* Bottom row: subject */}
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-sm font-normal text-foreground">
              {draft.subject || "(no subject)"}
            </span>
          </div>
        </div>
      ))}
    </>
  );
}

function ToggleReadingPaneButton() {
  const visible = useUiStore((s) => s.readingPaneVisible);
  const setVisible = useUiStore((s) => s.setReadingPaneVisible);

  return (
    <button
      type="button"
      aria-label={visible ? "Hide reading pane" : "Show reading pane"}
      onClick={() => setVisible(!visible)}
      className={cn(
        "hidden size-6 items-center justify-center rounded transition-colors hover:bg-accent lg:flex",
        !visible && "text-primary",
      )}
    >
      <PanelRight className="size-3.5" />
    </button>
  );
}

export function MessageList() {
  const pendingRemovals = useMessageRemovals({ includeUnconfirmed: true });
  const activeFolder = useUiStore((s) => s.activeFolder);
  const activeTagId = useUiStore((s) => s.activeTagId);
  const density = useUiStore((s) => s.density);
  const selectedMessageUid = useUiStore((s) => s.selectedMessageUid);
  const selectMessage = useUiStore((s) => s.selectMessage);
  const showDrafts = !activeTagId && isDraftsFolder(activeFolder);
  const selectedMessageUids = useUiStore((s) => s.selectedMessageUids);
  const bulkSelectMode = useUiStore((s) => s.bulkSelectMode);
  const keyboardNav = useUiStore((s) => s.keyboardNav);
  const effectiveAnimationMode = useUiStore((s) => s.effectiveAnimationMode);
  const locale = useLocale();
  const toggleBulkSelect = useUiStore((s) => s.toggleBulkSelect);
  const selectAllMessages = useUiStore((s) => s.selectAllMessages);
  const clearBulkSelection = useUiStore((s) => s.clearBulkSelection);
  const messagesPage = useUiStore((s) => s.messagesPage);
  const setMessagesPage = useUiStore((s) => s.setMessagesPage);
  const messagesPerPage = useUiStore((s) => s.messagesPerPage);
  const shouldAnimateRows = effectiveAnimationMode !== "off";

  const folderQuery = useMessages(activeFolder);
  const { data: localDrafts } = useListDrafts(showDrafts);
  const tagQuery = useTagMessages(activeTagId);
  const { data: tagsData } = useTags();

  // Select the right data source based on whether a tag filter is active.
  const isTagView = !!activeTagId;
  const data = isTagView ? undefined : folderQuery.data;
  const isLoading = isTagView ? tagQuery.isLoading : folderQuery.isLoading;
  const isFetching = isTagView ? tagQuery.isFetching : folderQuery.isFetching;
  const isError = isTagView ? tagQuery.isError : folderQuery.isError;
  const refetch = isTagView ? tagQuery.refetch : folderQuery.refetch;

  // The current page's messages (one page per query, see useMessages).
  const folderMessages = data?.messages ?? [];
  const tagMessages = isTagView ? (tagQuery.data?.messages ?? []) : [];
  const localDraftMessageIds = new Set(
    showDrafts ? localDrafts?.drafts.map((draft) => draft.imap_message_id) : [],
  );
  const visibleFolderMessages = folderMessages.filter(
    (message) => !message.message_id || !localDraftMessageIds.has(message.message_id),
  );
  const messages = isTagView ? tagMessages : visibleFolderMessages;
  const totalCount = isTagView
    ? (tagQuery.data?.total_count ?? 0)
    : (data?.total_count ?? 0);
  const isSyncing = isDraftsFolder(activeFolder) ? false : (data?.syncing ?? false);

  // Pagination state derived from the current page's response.
  const totalPages = Math.max(1, Math.ceil(totalCount / messagesPerPage));
  const rangeStart = totalCount === 0 ? 0 : messagesPage * messagesPerPage + 1;
  const rangeEnd = Math.min((messagesPage + 1) * messagesPerPage, totalCount);

  // Clamp when the folder shrank (e.g. after deletions) so the list never
  // sits on a page that no longer exists.
  if (!isTagView && data && messagesPage > totalPages - 1) {
    setMessagesPage(totalPages - 1);
  }

  // Resolve tag name for header display.
  const activeTagName = tagsData?.tags.find((t) => t.id === activeTagId)?.name;

  const parentRef = useRef<HTMLDivElement>(null);
  const rowHeight = density === "compact" ? 36 : 64;
  const prevSelectedUidRef = useRef<number | null>(null);

  // eslint-disable-next-line react-hooks/incompatible-library -- useVirtualizer is designed for this usage
  const virtualizer = useVirtualizer({
    count: messages.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => rowHeight,
    overscan: 10,
  });

  // Scroll the virtualizer to keep the keyboard-selected message visible
  // with a 3-row buffer so the user can preview upcoming messages.
  // Only runs when selectedMessageUid CHANGES (keyboard nav), not on every render.
  useEffect(() => {
    if (selectedMessageUid == null || selectedMessageUid === prevSelectedUidRef.current) return;
    prevSelectedUidRef.current = selectedMessageUid;

    const idx = messages.findIndex((m) => m.uid === selectedMessageUid);
    if (idx < 0) return;

    const scrollEl = parentRef.current;
    if (!scrollEl) return;

    const itemTop = idx * rowHeight;
    const itemBottom = itemTop + rowHeight;
    const viewTop = scrollEl.scrollTop;
    const viewBottom = viewTop + scrollEl.clientHeight;
    const buffer = rowHeight * 3;

    if (itemTop < viewTop + buffer) {
      scrollEl.scrollTop = Math.max(0, itemTop - buffer);
    } else if (itemBottom > viewBottom - buffer) {
      scrollEl.scrollTop = itemBottom - scrollEl.clientHeight + buffer;
    }
  }, [selectedMessageUid, messages, rowHeight]);

  // Fetch next page when scrolling near the bottom.
  const virtualItems = virtualizer.getVirtualItems();
  const rowMotionVariants = ROW_MOTION_VARIANTS_BY_MODE[effectiveAnimationMode];
  const prevVisibleUidsRef = useRef<Set<number>>(new Set());

  const changedVisibleDelays = new Map<number, number>();
  if (shouldAnimateRows) {
    const previous = prevVisibleUidsRef.current;
    let changedVisibleIndex = 0;
    for (const item of virtualItems) {
      const message = messages[item.index];
      if (!message) continue;
      if (!previous.has(message.uid)) {
        const boundedIndex = Math.min(changedVisibleIndex, 6);
        changedVisibleDelays.set(message.uid, boundedIndex * 0.03);
        changedVisibleIndex += 1;
      }
    }
  }

  useEffect(() => {
    const nextVisible = new Set<number>();
    for (const item of virtualItems) {
      const message = messages[item.index];
      if (message) {
        nextVisible.add(message.uid);
      }
    }
    prevVisibleUidsRef.current = nextVisible;
  }, [messages, virtualItems]);

  // Reset the scroll position when switching pages.
  useEffect(() => {
    const el = parentRef.current;
    if (el) el.scrollTop = 0;
  }, [messagesPage]);

  // Anchor UID for shift-click range selection.
  const anchorUidRef = useRef<number | null>(null);

  const handleClick = useCallback(
    (uid: number, e: React.MouseEvent) => {
      const isMod = e.metaKey || e.ctrlKey;
      const isShift = e.shiftKey;

      if (isMod) {
        // Cmd/Ctrl+click: toggle this message in bulk selection.
        // If entering bulk mode while reading a message, include the read message too.
        if (selectedMessageUids.length === 0 && selectedMessageUid != null && selectedMessageUid !== uid) {
          selectAllMessages([selectedMessageUid, uid]);
        } else {
          toggleBulkSelect(uid);
        }
        anchorUidRef.current = uid;
        return;
      }

      if (isShift && anchorUidRef.current != null) {
        // Shift+click: select range from anchor to clicked message.
        const uids = messages.map((m) => m.uid);
        const anchorIdx = uids.indexOf(anchorUidRef.current);
        const clickedIdx = uids.indexOf(uid);
        if (anchorIdx !== -1 && clickedIdx !== -1) {
          const start = Math.min(anchorIdx, clickedIdx);
          const end = Math.max(anchorIdx, clickedIdx);
          selectAllMessages(uids.slice(start, end + 1));
        }
        return;
      }

      // Plain click: normal single-message selection, clear bulk.
      clearBulkSelection();
      selectMessage(uid);
      anchorUidRef.current = uid;
    },
    [selectMessage, toggleBulkSelect, selectAllMessages, clearBulkSelection, messages, selectedMessageUid, selectedMessageUids],
  );

  const allUids = messages.map((m) => m.uid);
  const allSelected =
    messages.length > 0 && selectedMessageUids.length === messages.length;

  const handleSelectAllToggle = useCallback(() => {
    if (allSelected) {
      clearBulkSelection();
    } else {
      selectAllMessages(allUids);
    }
  }, [allSelected, allUids, clearBulkSelection, selectAllMessages]);

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      {/* Header bar */}
      <div className="flex shrink-0 items-center justify-between border-b border-border px-4 py-2">
        <div className="flex min-w-0 items-center gap-2">
          {/* Select all checkbox */}
          {!isLoading && !isError && messages.length > 0 && (
            <button
              type="button"
              aria-label={allSelected ? "Deselect all" : "Select all"}
              onClick={handleSelectAllToggle}
              className={cn(
                "flex size-4 shrink-0 items-center justify-center rounded border transition-colors",
                allSelected
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-muted-foreground/40 bg-transparent hover:border-primary",
              )}
            >
              {allSelected && (
                <svg
                  className="size-3"
                  viewBox="0 0 12 12"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M2.5 6l2.5 2.5 4.5-5" />
                </svg>
              )}
            </button>
          )}
          <h2 className="truncate text-sm font-semibold">
            {isTagView ? `Tag: ${activeTagName ?? "..."}` : formatFolderName(activeFolder)}
          </h2>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <span className="text-xs text-muted-foreground">
            {isLoading && !data ? "\u2026" : `${totalCount} messages`}
          </span>
          {isSyncing && (
            <span className="animate-pulse text-xs text-primary">syncing…</span>
          )}
          <ToggleReadingPaneButton />
        </div>
      </div>

      {/* Bulk action bar */}
      <BulkActionBar />

      {/* Non-blocking refetch indicator */}
      <div className="relative h-0">
        {isFetching && !isLoading && messages.length > 0 && (
          <div className="absolute inset-x-0 top-0 h-0.5 animate-pulse bg-primary/30" />
        )}
      </div>

      {/* Loading state (true initial load only) */}
      {isLoading && !data && (
        <SkeletonRows count={8} height={rowHeight} />
      )}

      {/* Error state */}
      {isError && (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4 py-8 text-center">
          <p className="text-sm text-muted-foreground">
            Failed to load messages
          </p>
          <Button variant="outline" size="sm" onClick={() => refetch()}>
            Retry
          </Button>
        </div>
      )}

      {/* Empty state (only when not a drafts folder or no drafts either) */}
      {!isLoading && !isError && messages.length === 0 && !showDrafts && (
        <div className="flex flex-1 items-center justify-center text-muted-foreground">
          {isTagView ? "No messages with this tag" : "No messages in this folder"}
        </div>
      )}

      {/* Scrollable content: drafts + virtualized message list */}
      {!isLoading && !isError && (showDrafts || messages.length > 0) && (
        <div
          ref={parentRef}
          className="flex-1 overflow-y-auto"
          onMouseMove={keyboardNav ? () => useUiStore.getState().setKeyboardNav(false) : undefined}
        >
          {/* Local drafts at top of the Drafts folder */}
          {showDrafts && <DraftItems />}

          {/* Virtualized IMAP messages */}
          {messages.length > 0 && (
            <div
              style={{
                height: virtualizer.getTotalSize(),
                width: "100%",
                position: "relative",
              }}
            >
              <AnimatePresence initial={false}>
                {virtualItems.map((virtualRow) => {
                  const message = messages[virtualRow.index];
                  if (!message) return null;

                  const staggerDelay = changedVisibleDelays.get(message.uid) ?? 0;
                  const animateValue = {
                    ...rowMotionVariants.animate,
                    transition: {
                      ...(rowMotionVariants.animate as { transition?: object }).transition,
                      delay: staggerDelay,
                    },
                  };

                  return (
                    <AnimatedDiv
                      key={message.uid}
                      data-testid="message-list-row-transition"
                      data-row-uid={String(message.uid)}
                      data-row-changed={changedVisibleDelays.has(message.uid) ? "true" : "false"}
                      data-row-stagger-delay={String(staggerDelay)}
                      variants={rowMotionVariants}
                      initial={rowMotionVariants.initial}
                      animate={animateValue}
                      exit={rowMotionVariants.exit}
                      exposeMotionProps={false}
                      data-motion-props={JSON.stringify({
                        initial: rowMotionVariants.initial,
                        animate: animateValue,
                        exit: rowMotionVariants.exit,
                      })}
                      style={{
                        position: "absolute",
                        top: virtualRow.start,
                        left: 0,
                        width: "100%",
                        height: virtualRow.size,
                      }}
                    >
                      {pendingRemovals.some(operation => operation.fromFolder === message.folder && operation.uid === message.uid) && (
                        <span role="status" aria-label="Message action pending" className="pointer-events-none absolute right-2 top-1 z-10 rounded bg-background p-0.5">
                          <Loader2 className="size-3 animate-spin" />
                        </span>
                      )}
                      <MessageListItem
                        message={message}
                        isSelected={selectedMessageUid === message.uid}
                        density={density}
                        onClick={(e) => handleClick(message.uid, e)}
                        bulkSelectMode={bulkSelectMode}
                        isBulkSelected={selectedMessageUids.includes(message.uid)}
                        onBulkToggle={toggleBulkSelect}
                        suppressHover={keyboardNav}
                        effectiveAnimationMode={effectiveAnimationMode}
                        locale={locale}
                      />
                    </AnimatedDiv>
                  );
                })}
              </AnimatePresence>
            </div>
          )}
        </div>
      )}

      {/* Pagination controls (folder view) */}
      {!isTagView && data && totalPages > 1 && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border px-3 py-1.5">
          <span className="text-xs text-muted-foreground">
            {rangeStart}–{rangeEnd} of {totalCount}
          </span>
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              className="h-7 gap-1 px-2"
              disabled={messagesPage === 0 || isFetching}
              onClick={() => setMessagesPage(messagesPage - 1)}
              aria-label="Previous page"
            >
              <ChevronLeft className="size-3.5" />
              Prev
            </Button>
            <span className="min-w-[64px] text-center text-xs text-muted-foreground">
              {messagesPage + 1} / {totalPages}
            </span>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 gap-1 px-2"
              disabled={messagesPage >= totalPages - 1 || isFetching}
              onClick={() => setMessagesPage(messagesPage + 1)}
              aria-label="Next page"
            >
              Next
              <ChevronRight className="size-3.5" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
