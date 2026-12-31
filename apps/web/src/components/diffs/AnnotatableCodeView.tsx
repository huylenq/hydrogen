import type {
  AnnotationSide,
  CodeViewDiffItem,
  CodeViewItem,
  DiffLineAnnotation,
  FileDiffMetadata,
  SelectedLineRange,
} from "@pierre/diffs";
import type { CodeViewHandle, CodeViewProps } from "@pierre/diffs/react";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react";
import { QuoteIcon } from "lucide-react";
import { useEffect, useState, type ReactNode, type Ref } from "react";

import { DiffVimSearchBar } from "~/customizations/huy/DiffVimSearchBar";
import { useDiffVim } from "~/customizations/huy/useDiffVim";

import { type DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { useStableCallback } from "~/hooks/useStableCallback";
import { fnv1a32, resolveFileDiffPath, resolveFileDiffPreviousPath } from "~/lib/diffRendering";
import {
  buildDiffReviewComment,
  diffSelectionBottom,
  relocateDiffReviewComment,
  resolveDiffReviewPosition,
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
const EMPTY_ANNOTATIONS: DiffCommentLineAnnotation[] = [];

interface DraftTextStore {
  readonly get: (entryId: string) => string;
  readonly set: (entryId: string, text: string) => void;
  readonly clear: (entryId?: string) => void;
}

function createDraftTextStore(): DraftTextStore {
  let activeId: string | null = null;
  let activeText = "";
  return {
    get: (entryId) => (activeId === entryId ? activeText : ""),
    set: (entryId, text) => {
      activeId = entryId;
      activeText = text;
    },
    clear: (entryId) => {
      if (entryId === undefined || activeId === entryId) {
        activeId = null;
        activeText = "";
      }
    },
  };
}

interface DiffCommentDraftComposerProps {
  readonly entryId: string;
  readonly draftTextStore: DraftTextStore;
  readonly environmentId?: EnvironmentId | undefined;
  readonly projectId?: ProjectId | null | undefined;
  readonly ownerKey: string;
  readonly rangeLabel: string;
  readonly onCancel: (entryId: string) => void;
  readonly onSubmit: (entryId: string, text: string) => void;
}

function DiffCommentDraftComposer({
  entryId,
  draftTextStore,
  environmentId,
  projectId,
  ownerKey,
  rangeLabel,
  onCancel,
  onSubmit,
}: DiffCommentDraftComposerProps) {
  const gt = useGT();
  const [text, setText] = useState(() => draftTextStore.get(entryId));
  const handleTextChange = (nextText: string) => {
    draftTextStore.set(entryId, nextText);
    setText(nextText);
  };
  return (
    <DiffCommentAnnotation
      environmentId={environmentId}
      projectId={projectId}
      ownerKey={ownerKey}
      kind="draft"
      rangeLabel={rangeLabel}
      text={text}
      onTextChange={handleTextChange}
      onCancel={() => onCancel(entryId)}
      onComment={(submittedText) => onSubmit(entryId, submittedText)}
      onDelete={() => onCancel(entryId)}
      secondaryAction={{
        label: gt({
          context: "verb, quotes selected code into the prompt",
        })`Quote`,
        icon: <QuoteIcon className="size-3" aria-hidden="true" />,
        allowEmpty: true,
        onAction: (submittedText) => onSubmit(entryId, submittedText),
      }}
    />
  );
}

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

function pushAnnotationEntry(
  annotations: DiffCommentLineAnnotation[],
  range: SelectedLineRange,
  entry: DiffCommentAnnotationEntry,
): void {
  const side = annotationSide(range);
  const existing = annotations.find(
    (annotation) => annotation.side === side && annotation.lineNumber === range.end,
  );
  if (existing) {
    existing.metadata.entries.push(entry);
    return;
  }
  annotations.push({
    side,
    lineNumber: range.end,
    metadata: { entries: [entry] },
  });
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
  const [draftTextStore] = useState(createDraftTextStore);

  const filesByKey = new Map(files.map((file) => [file.fileKey, file]));
  const selectedFileDiff = selectedLines ? filesByKey.get(selectedLines.id)?.fileDiff : undefined;
  if (selectedLines && selectedFileDiff && !draft && options.diffStyle === "unified") {
    // Pierre pins the + to the lower endpoint. Stacked context rows have no left-side gutter.
    const bottom = diffSelectionBottom(selectedFileDiff, selectedLines.range);
    if (
      bottom.side === "deletions" &&
      resolveDiffReviewPosition(selectedFileDiff, bottom.lineNumber, bottom.side)?.kind !==
        "deleted"
    ) {
      setSelectedLines(null);
    }
  }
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
    if (reviewComments.length === 0) return;
    let hasSectionDiffComment = false;
    for (const comment of reviewComments) {
      if (comment.sectionId === sectionId && (comment.fenceLanguage ?? "diff") === "diff") {
        hasSectionDiffComment = true;
        break;
      }
    }
    if (!hasSectionDiffComment) return;
    const filesByPath = new Map<string, (typeof files)[number]>();
    for (const candidate of files) {
      if (!filesByPath.has(candidate.filePath)) filesByPath.set(candidate.filePath, candidate);
    }
    let moved = false;
    const next = reviewComments.map((comment) => {
      if (comment.sectionId !== sectionId || (comment.fenceLanguage ?? "diff") !== "diff") {
        return comment;
      }
      const file = filesByPath.get(comment.filePath);
      if (!file) return comment;
      const relocated = relocateDiffReviewComment(file.fileDiff, comment);
      if (!relocated || relocated.diff === comment.diff) return comment;
      moved = true;
      return { ...comment, ...relocated };
    });
    if (moved) setReviewComments(composerDraftTarget, next);
  }, [composerDraftTarget, files, reviewComments, sectionId, setReviewComments]);

  const draftEntry = draft ? draftAnnotation(draft.comment) : null;
  const commentsByFilePath =
    reviewComments.length === 0 ? null : new Map<string, Array<(typeof reviewComments)[number]>>();
  if (commentsByFilePath !== null) {
    for (const comment of reviewComments) {
      if (
        comment.sectionId !== sectionId ||
        (comment.fenceLanguage ?? "diff") !== "diff" ||
        comment.text.trim().length === 0
      ) {
        continue;
      }
      const existing = commentsByFilePath.get(comment.filePath);
      if (existing) existing.push(comment);
      else commentsByFilePath.set(comment.filePath, [comment]);
    }
  }
  const items: CodeViewDiffItem<DiffCommentAnnotationGroup>[] = files.map(
    ({ fileDiff, filePath, fileKey, fileVersion, collapsed }) => {
      const fileComments = commentsByFilePath?.get(filePath);
      const hasDraftForFile = draftEntry !== null && draft?.fileKey === fileKey;
      const imagePath = imagePreviewPath?.(fileDiff) ?? null;
      let annotations: DiffCommentLineAnnotation[];
      if (fileComments === undefined && !hasDraftForFile && imagePath === null) {
        annotations = EMPTY_ANNOTATIONS;
      } else {
        annotations = [];
        if (fileComments !== undefined) {
          for (const comment of fileComments) {
            const range = restoreDiffReviewCommentRange(fileDiff, comment);
            if (!range) continue;
            pushAnnotationEntry(annotations, range, {
              id: comment.id,
              kind: "comment",
              range,
              rangeLabel: comment.rangeLabel,
              text: comment.text,
            });
          }
        }
        if (hasDraftForFile && draftEntry !== null) {
          annotations.push(draftEntry);
        }
        if (imagePath !== null) {
          annotations.push({
            side: "additions" as const,
            lineNumber: 0,
            metadata: { entries: [], imagePath },
          });
        }
      }
      let versionInput = `${fileVersion}:${collapsed ? "1" : "0"}:${imagePath ?? ""}:`;
      if (annotations.length > 0) {
        let firstEntry = true;
        for (const annotation of annotations) {
          for (const entry of annotation.metadata.entries) {
            versionInput += `${firstEntry ? "" : ":"}${entry.id}:${entry.rangeLabel}:${entry.text}`;
            firstEntry = false;
          }
        }
      }
      return {
        id: fileKey,
        type: "diff",
        fileDiff,
        annotations,
        collapsed,
        version: fnv1a32(versionInput),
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
    draftTextStore.clear();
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
      draftTextStore.clear(entryId);
      setDraft(null);
    } else {
      removeReviewComment(composerDraftTarget, entryId);
    }
  };
  const removeEntryStable = useStableCallback(removeEntry);

  const submitEntry = (entryId: string, text: string) => {
    if (draft?.comment.id !== entryId) return;
    draftTextStore.clear(entryId);
    addReviewComment(composerDraftTarget, { ...draft.comment, text: text.trim() });
    setSelectedLines(
      draft.comment.selection
        ? settleAfterComment({ id: draft.fileKey, range: draft.comment.selection })
        : null,
    );
    setDraft(null);
  };
  const submitEntryStable = useStableCallback(submitEntry);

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
              {annotation.metadata.entries.map((entry) => {
                const ownerKey = JSON.stringify([
                  environmentId,
                  composerDraftTarget,
                  codeViewKey,
                  entry.id,
                ]);
                if (entry.kind === "draft") {
                  return (
                    <DiffCommentDraftComposer
                      key={entry.id}
                      entryId={entry.id}
                      draftTextStore={draftTextStore}
                      environmentId={environmentId}
                      projectId={projectId}
                      ownerKey={ownerKey}
                      rangeLabel={entry.rangeLabel}
                      onCancel={removeEntryStable}
                      onSubmit={submitEntryStable}
                    />
                  );
                }
                return (
                  <DiffCommentAnnotation
                    key={entry.id}
                    environmentId={environmentId}
                    projectId={projectId}
                    ownerKey={ownerKey}
                    kind="comment"
                    rangeLabel={entry.rangeLabel}
                    text={entry.text}
                    onCancel={() => removeEntryStable(entry.id)}
                    onComment={(text) => submitEntryStable(entry.id, text)}
                    onDelete={() => removeEntryStable(entry.id)}
                  />
                );
              })}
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
