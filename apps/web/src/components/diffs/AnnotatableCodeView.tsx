import { useStableCallback } from "~/hooks/useStableCallback";
import type {
  AnnotationSide,
  CodeViewDiffItem,
  CodeViewItem,
  DiffLineAnnotation,
  FileDiffMetadata,
  SelectedLineRange,
} from "@pierre/diffs";
import type { CodeViewHandle, CodeViewProps } from "@pierre/diffs/react";
import type { EnvironmentId, ProjectId, ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { QuoteIcon } from "lucide-react";
import { useEffect, useState, type ReactNode, type Ref } from "react";

import { DiffVimSearchBar } from "~/customizations/huy/DiffVimSearchBar";
import { useDiffVim } from "~/customizations/huy/useDiffVim";

import { type DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { fnv1a32, resolveFileDiffPath, resolveFileDiffPreviousPath } from "~/lib/diffRendering";
import {
  buildDiffReviewComment,
  relocateDiffReviewComment,
  restoreDiffReviewCommentRange,
  type ReviewCommentContext,
} from "~/reviewCommentContext";

import { nextFileCommentId } from "../files/fileCommentAnnotations";
import { DiffCommentAnnotation } from "./DiffCommentAnnotation";
import { StyledDiffCodeView, type StyledDiffCodeViewOptions } from "./StyledDiffCodeView";

interface DiffCommentAnnotationEntry {
  id: string;
  kind: "draft" | "comment";
  range: SelectedLineRange;
  rangeLabel: string;
  text: string;
}

interface DiffCommentAnnotationGroup {
  entries: DiffCommentAnnotationEntry[];
  imagePath?: string;
}

type DiffCommentLineAnnotation = DiffLineAnnotation<DiffCommentAnnotationGroup>;
export type AnnotatableCodeViewHandle = CodeViewHandle<DiffCommentAnnotationGroup, undefined>;
const EMPTY_REVIEW_COMMENTS: ReadonlyArray<ReviewCommentContext> = [];

function annotationSide(range: SelectedLineRange): AnnotationSide {
  return (range.endSide ?? range.side) === "deletions" ? "deletions" : "additions";
}

function draftAnnotation(comment: ReviewCommentContext): DiffCommentLineAnnotation | null {
  const range = comment.selection;
  if (!range) return null;
  return {
    side: annotationSide(range),
    lineNumber: range.end,
    metadata: {
      entries: [{ id: comment.id, kind: "draft", range, rangeLabel: comment.rangeLabel, text: "" }],
    },
  };
}

function appendAnnotationEntry(
  annotations: ReadonlyArray<DiffCommentLineAnnotation>,
  range: SelectedLineRange,
  entry: DiffCommentAnnotationEntry,
): DiffCommentLineAnnotation[] {
  const side = annotationSide(range);
  const annotationIndex = annotations.findIndex(
    (annotation) => annotation.side === side && annotation.lineNumber === range.end,
  );
  if (annotationIndex < 0) {
    return [
      ...annotations,
      {
        side,
        lineNumber: range.end,
        metadata: { entries: [entry] },
      },
    ];
  }
  return annotations.map((annotation, index) =>
    index === annotationIndex
      ? {
          ...annotation,
          metadata: { entries: [...annotation.metadata.entries, entry] },
        }
      : annotation,
  );
}

interface AnnotatableCodeViewProps {
  environmentId?: EnvironmentId | undefined;
  projectId?: ProjectId | null | undefined;
  codeViewKey: string;
  files: ReadonlyArray<{
    fileDiff: FileDiffMetadata;
    filePath: string;
    fileKey: string;
    fileVersion: number;
    collapsed: boolean;
  }>;
  pendingFiles: ReadonlyArray<FileDiffMetadata>;
  sectionId: string;
  sectionTitle: string;
  composerDraftTarget: ScopedThreadRef | DraftId;
  options: StyledDiffCodeViewOptions<DiffCommentAnnotationGroup>;
  viewerRef?: Ref<AnnotatableCodeViewHandle>;
  onScroll?: CodeViewProps<DiffCommentAnnotationGroup, undefined>["onScroll"];
  className?: string;
  renderCodeViewFooter?: () => ReactNode;
  unsafeCSSExtra?: string;
  renderHeaderMetadata?: (fileDiff: FileDiffMetadata) => ReactNode;
  renderHeaderFilenameSuffix: (fileDiff: FileDiffMetadata) => ReactNode;
  renderHeaderPrefix: (
    fileDiff: FileDiffMetadata,
    fileKey: string,
    collapsed: boolean,
  ) => ReactNode;
  /** Vim navigation folds, opens, refreshes, and shows its keys through these. */
  onToggleFileCollapsed?: (filePath: string) => void;
  onSetAllFilesCollapsed?: (collapsed: boolean) => void;
  onOpenFile?: (filePath: string, line: number | null) => void;
  onRefresh?: () => void;
  onShowKeys?: () => void;
  onFileCollapsedChange: (fileKey: string, collapsed: boolean) => void;
  /** Git sends no patch for an image, so its row can show the file at this path instead. */
  imagePreviewPath?: (fileDiff: FileDiffMetadata) => string | null;
  renderImagePreview?: (path: string) => ReactNode;
}

function assignViewerRef(
  ref: Ref<AnnotatableCodeViewHandle> | undefined,
  handle: AnnotatableCodeViewHandle | null,
) {
  if (typeof ref === "function") ref(handle);
  else if (ref) ref.current = handle;
}

interface DiffSelectionContext {
  item: CodeViewItem<DiffCommentAnnotationGroup>;
}

export function AnnotatableCodeView({
  environmentId,
  projectId,
  codeViewKey,
  files,
  pendingFiles,
  sectionId,
  sectionTitle,
  composerDraftTarget,
  options,
  viewerRef,
  onScroll,
  className,
  renderCodeViewFooter,
  unsafeCSSExtra,
  renderHeaderMetadata,
  renderHeaderFilenameSuffix,
  renderHeaderPrefix,
  onToggleFileCollapsed,
  onSetAllFilesCollapsed,
  onOpenFile,
  onRefresh,
  onShowKeys,
  onFileCollapsedChange,
  imagePreviewPath,
  renderImagePreview,
}: AnnotatableCodeViewProps) {
  const gt = useGT();
  const addReviewComment = useComposerDraftStore((store) => store.addReviewComment);
  const removeReviewComment = useComposerDraftStore((store) => store.removeReviewComment);
  const setReviewComments = useComposerDraftStore((store) => store.setReviewComments);
  const reviewComments = useComposerDraftStore(
    (store) => store.getComposerDraft(composerDraftTarget)?.reviewComments ?? EMPTY_REVIEW_COMMENTS,
  );
  const [selectedLines, setSelectedLines] = useState<{
    id: string;
    range: SelectedLineRange;
  } | null>(null);
  const [draft, setDraft] = useState<{
    fileKey: string;
    filePath: string;
    previousFilePath: string;
    fileVersion: number;
    comment: ReviewCommentContext;
  } | null>(null);
  const [draftText, setDraftText] = useState("");

  const filesByKey = new Map(files.map((file) => [file.fileKey, file]));
  if (
    draft !== null &&
    !filesByKey.has(draft.fileKey) &&
    // Lazy placeholders have provisional change types, so match both paths instead.
    !pendingFiles.some(
      (file) =>
        resolveFileDiffPath(file) === draft.filePath &&
        resolveFileDiffPreviousPath(file) === draft.previousFilePath,
    )
  ) {
    setDraft(null);
    setDraftText("");
    setSelectedLines(null);
  }
  const draftFile = draft ? filesByKey.get(draft.fileKey) : undefined;
  if (draft && draftFile && draftFile.fileVersion !== draft.fileVersion) {
    // A refresh can move the quoted lines; keep the draft on them, not on their old line numbers.
    const moved = relocateDiffReviewComment(draftFile.fileDiff, draft.comment);
    setDraft({ ...draft, fileVersion: draftFile.fileVersion, comment: moved ?? draft.comment });
    if (moved?.selection && selectedLines?.id === draft.fileKey) {
      setSelectedLines({ id: draft.fileKey, range: moved.selection });
    }
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- queued comments live in the composer draft store; a refreshed diff moves the lines they quote, so their label and excerpt follow
  useEffect(() => {
    let moved = false;
    const next = reviewComments.map((comment) => {
      const file = files.find((candidate) => candidate.filePath === comment.filePath);
      if (
        !file ||
        comment.sectionId !== sectionId ||
        (comment.fenceLanguage ?? "diff") !== "diff"
      ) {
        return comment;
      }
      const relocated = relocateDiffReviewComment(file.fileDiff, comment);
      if (!relocated || relocated.diff === comment.diff) return comment;
      moved = true;
      return { ...comment, ...relocated };
    });
    if (moved) setReviewComments(composerDraftTarget, next);
  }, [composerDraftTarget, files, reviewComments, sectionId, setReviewComments]);

  const draftEntry = draft ? draftAnnotation(draft.comment) : null;
  const items: CodeViewDiffItem<DiffCommentAnnotationGroup>[] = files.map(
    ({ fileDiff, filePath, fileKey, fileVersion, collapsed }) => {
      const persisted = reviewComments
        .filter(
          (comment) =>
            comment.sectionId === sectionId &&
            comment.filePath === filePath &&
            (comment.fenceLanguage ?? "diff") === "diff" &&
            comment.text.trim().length > 0,
        )
        .reduce<DiffCommentLineAnnotation[]>((annotations, comment) => {
          const range = restoreDiffReviewCommentRange(fileDiff, comment);
          if (!range) return annotations;
          return appendAnnotationEntry(annotations, range, {
            id: comment.id,
            kind: "comment",
            range,
            rangeLabel: comment.rangeLabel,
            text: comment.text,
          });
        }, []);
      const imagePath = imagePreviewPath?.(fileDiff) ?? null;
      const annotations = [
        ...persisted,
        ...(draftEntry && draft?.fileKey === fileKey ? [draftEntry] : []),
        ...(imagePath === null
          ? []
          : [{ side: "additions" as const, lineNumber: 0, metadata: { entries: [], imagePath } }]),
      ];
      return {
        id: fileKey,
        type: "diff",
        fileDiff,
        annotations,
        collapsed,
        version: fnv1a32(
          `${fileVersion}:${collapsed ? "1" : "0"}:${imagePath ?? ""}:${annotations
            .flatMap((annotation) =>
              annotation.metadata.entries.map(
                (entry) => `${entry.id}:${entry.rangeLabel}:${entry.text}`,
              ),
            )
            .join(":")}`,
        ),
      };
    },
  );

  const startDraft = (
    fileKey: string,
    filePath: string,
    fileDiff: FileDiffMetadata,
    range: SelectedLineRange,
  ) => {
    const file = filesByKey.get(fileKey);
    if (!file) return;
    const id = nextFileCommentId();
    const comment = buildDiffReviewComment({
      id,
      sectionId,
      sectionTitle,
      filePath,
      fileDiff,
      range,
      text: "",
    });
    if (!comment) return;
    setDraftText("");
    setDraft({
      fileKey,
      filePath,
      previousFilePath: resolveFileDiffPreviousPath(fileDiff),
      fileVersion: file.fileVersion,
      comment,
    });
  };
  const beginComment = (fileKey: string, range: SelectedLineRange) => {
    const file = filesByKey.get(fileKey);
    if (file) startDraft(fileKey, file.filePath, file.fileDiff, range);
  };
  const beginGutterComment = useStableCallback(
    (range: SelectedLineRange | null, context: DiffSelectionContext) => {
      if (!range) return;
      const item = context.item;
      if (item.type !== "diff") return;
      // Read from the item, not the file list, so this callback keeps its identity as
      // patches arrive; the viewer re-applies its options whenever it changes.
      startDraft(item.id, resolveFileDiffPath(item.fileDiff), item.fileDiff, range);
    },
  );

  const hasOpenComment = draft !== null;
  const [viewer, setViewer] = useState<AnnotatableCodeViewHandle | null>(null);
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const attachViewer = useStableCallback((handle: AnnotatableCodeViewHandle | null) => {
    setViewer(handle);
    assignViewerRef(viewerRef, handle);
  });
  const vim = useDiffVim({
    viewer,
    root,
    files,
    style: (options.diffStyle ?? "split") === "split" ? "split" : "unified",
    setSelectedLines,
    commentOpen: hasOpenComment,
    beginComment,
    ...(onToggleFileCollapsed ? { toggleFile: onToggleFileCollapsed } : {}),
    ...(onSetAllFilesCollapsed ? { setAllCollapsed: onSetAllFilesCollapsed } : {}),
    ...(onOpenFile ? { openFile: onOpenFile } : {}),
    ...(onRefresh ? { refresh: onRefresh } : {}),
    ...(onShowKeys ? { showKeys: onShowKeys } : {}),
  });
  const { settleAfterComment } = vim;

  const removeEntry = (entryId: string) => {
    const isDraft = draft?.comment.id === entryId;
    setSelectedLines(
      isDraft && draft.comment.selection
        ? settleAfterComment({ id: draft.fileKey, range: draft.comment.selection })
        : null,
    );
    if (isDraft) {
      setDraft(null);
      setDraftText("");
    } else {
      removeReviewComment(composerDraftTarget, entryId);
    }
  };

  const submitEntry = (entryId: string, text: string) => {
    if (draft?.comment.id !== entryId) return;
    addReviewComment(composerDraftTarget, { ...draft.comment, text: text.trim() });
    setSelectedLines(
      draft.comment.selection
        ? settleAfterComment({ id: draft.fileKey, range: draft.comment.selection })
        : null,
    );
    setDraft(null);
    setDraftText("");
  };

  return (
    <div className="relative h-full min-h-0">
      <StyledDiffCodeView<DiffCommentAnnotationGroup>
        key={codeViewKey}
        viewerRef={attachViewer}
        containerRef={setRoot}
        {...(onScroll ? { onScroll } : {})}
        {...(className ? { className } : {})}
        {...(unsafeCSSExtra ? { unsafeCSSExtra } : {})}
        {...(renderHeaderMetadata
          ? {
              renderHeaderMetadata: (item: CodeViewItem<DiffCommentAnnotationGroup>) =>
                item.type === "diff" ? renderHeaderMetadata(item.fileDiff) : null,
            }
          : {})}
        {...(renderCodeViewFooter ? { renderCodeViewFooter } : {})}
        items={items}
        selectedLines={selectedLines}
        onSelectedLinesChange={(selection) => {
          setSelectedLines(selection);
          vim.onPointerSelection(selection);
        }}
        options={{
          ...options,
          enableGutterUtility: !hasOpenComment,
          enableLineSelection: !hasOpenComment,
          onGutterUtilityClick: beginGutterComment,
          onItemCollapsedChange: (_item, nextItem) =>
            onFileCollapsedChange(nextItem.id, nextItem.collapsed === true),
        }}
        renderHeaderFilenameSuffix={(item) =>
          item.type === "diff" ? renderHeaderFilenameSuffix(item.fileDiff) : null
        }
        renderHeaderPrefix={(item) =>
          item.type === "diff" ? (
            <>
              {vim.headerCursorKey === item.id ? (
                // The header's Vim cursor: the line cursor's gutter bar, against the sticky header.
                <span
                  aria-hidden
                  className="pointer-events-none absolute inset-y-0 left-0 w-1 bg-(--diffs-modified-base)"
                />
              ) : null}
              {renderHeaderPrefix(item.fileDiff, item.id, item.collapsed === true)}
            </>
          ) : null
        }
        renderAnnotation={(...[annotation]) => {
          if (annotation.metadata.imagePath !== undefined) {
            return renderImagePreview?.(annotation.metadata.imagePath) ?? null;
          }
          const hasDraft = annotation.metadata.entries.some((entry) => entry.kind === "draft");
          return (
            <div
              className={hasDraft ? "py-1" : "divide-y divide-border/30 border-y border-border/30"}
            >
              {annotation.metadata.entries.map((entry) => (
                <DiffCommentAnnotation
                  key={entry.id}
                  environmentId={environmentId}
                  projectId={projectId}
                  ownerKey={JSON.stringify([
                    environmentId,
                    composerDraftTarget,
                    codeViewKey,
                    entry.id,
                  ])}
                  kind={entry.kind}
                  rangeLabel={entry.rangeLabel}
                  text={entry.kind === "draft" ? draftText : entry.text}
                  onTextChange={setDraftText}
                  onCancel={() => removeEntry(entry.id)}
                  onComment={(text) => submitEntry(entry.id, text)}
                  onDelete={() => removeEntry(entry.id)}
                  {...(entry.kind === "draft"
                    ? {
                        secondaryAction: {
                          label: gt({
                            context: "verb, quotes selected code into the prompt",
                          })`Quote`,
                          icon: <QuoteIcon className="size-3" aria-hidden="true" />,
                          allowEmpty: true,
                          onAction: (text: string) => submitEntry(entry.id, text),
                        },
                      }
                    : {})}
                />
              ))}
            </div>
          );
        }}
      />
      {/* The viewer's rows and sticky headers paint over its own focus outline; see workspace.css. */}
      <div
        aria-hidden
        data-focus-ring-overlay
        className="pointer-events-none absolute inset-0 z-20"
      />
      {vim.searchOpen ? <DiffVimSearchBar onClose={vim.closeSearch} /> : null}
    </div>
  );
}
