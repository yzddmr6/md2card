import { useCallback, useEffect, useMemo, useState } from "preact/hooks";
import type { BlockMeasurements, LayoutConfig, PageCover } from "../../domain/document";
import { createPagePlan } from "../../layout/paginate";
import { parseMarkdown } from "../../parser/parse-markdown";

function filenameStem(filename: string): string {
  return filename.replace(/\.[^./\\]+$/, "").trim();
}

export function measurementFingerprint(measurements: BlockMeasurements): string {
  return JSON.stringify(measurements, (_key, value) => typeof value === "number" ? Math.round(value * 10) / 10 : value);
}

/** Keeps parsing, hidden measurement, and visible pagination on one plan. */
export function useCardLayout({
  markdown,
  config,
  titleOverride,
  sourceFileName,
}: {
  markdown: string;
  config: LayoutConfig;
  titleOverride: string;
  sourceFileName: string;
}) {
  const [measurementSnapshot, setMeasurementSnapshot] = useState<{ key: string; value: BlockMeasurements }>({
    key: "",
    value: { blocks: {}, continuationLabelHeight: 0 },
  });
  const [suppressedCompactTableIds, setSuppressedCompactTableIds] = useState<Set<string>>(new Set());
  const article = useMemo(() => parseMarkdown(markdown), [markdown]);
  const inferredTitle =
    article.title.trim() || filenameStem(sourceFileName) || "未命名笔记";
  const articleName = titleOverride.trim() || inferredTitle;
  const titleSource = article.title.trim()
    ? "Markdown 首个 H1"
    : sourceFileName
      ? "导入文件名"
      : "默认名称";
  const cover = useMemo<PageCover | undefined>(
    () =>
      config.coverMode === "none"
        ? undefined
        : {
            id: "md2card-cover",
            mode: config.coverMode,
            title: articleName,
            kicker: config.coverKicker.trim(),
            subtitle: config.coverSubtitle.trim(),
          },
    [articleName, config.coverKicker, config.coverMode, config.coverSubtitle],
  );
  const layoutKey = useMemo(
    () => `${markdown}\u0000${titleOverride}\u0000${sourceFileName}\u0000${JSON.stringify(config)}\u0000${cover?.title ?? ""}`,
    [config, cover?.title, markdown, sourceFileName, titleOverride],
  );
  const layoutReady = measurementSnapshot.key === layoutKey;
  const pagePlan = useMemo(
    () => createPagePlan(article, config, layoutReady ? measurementSnapshot.value : {}, cover, suppressedCompactTableIds),
    [article, config, cover, layoutReady, measurementSnapshot.value, suppressedCompactTableIds],
  );
  const acceptMeasure = useCallback((next: BlockMeasurements) => {
    const fingerprint = measurementFingerprint(next);
    setMeasurementSnapshot((previous) => {
      const previousFingerprint = measurementFingerprint(previous.value);
      if (previous.key === layoutKey && previousFingerprint === fingerprint) return previous;
      return { key: layoutKey, value: next };
    });
  }, [layoutKey]);
  const invalidateLayout = useCallback(() => setMeasurementSnapshot({ key: "", value: { blocks: {}, continuationLabelHeight: 0 } }), []);
  const undoTableCompact = useCallback((blockId: string) => {
    setSuppressedCompactTableIds((previous) => new Set(previous).add(blockId));
  }, []);
  useEffect(() => {
    setSuppressedCompactTableIds(new Set());
  }, [markdown, config.cardTheme, config.ratio, config.tableFontSize]);

  return {
    acceptMeasure,
    article,
    articleName,
    cover,
    inferredTitle,
    invalidateLayout,
    layoutReady,
    pagePlan,
    titleSource,
    undoTableCompact,
  };
}
