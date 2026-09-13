import { useEffect, useRef } from 'preact/hooks';
import type { ArticleDocument, BlockMeasurements, LayoutConfig, PageCover, TableVariantMeasurement } from '../domain/document';
import type { ImageResourceIndex } from '../resources/image-resources';
import { cardContentWidth, cardStyle } from './card-style';
import { CardCover } from './CardCover';
import { BlockView } from './RichText';

export function MeasureStage({ article, config, cover, resources, onMeasure }: {
  article: ArticleDocument;
  config: LayoutConfig;
  cover?: PageCover;
  resources?: ImageResourceIndex;
  onMeasure: (measurements: BlockMeasurements) => void;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let cancelled = false;
    const collect = async () => {
      if ('fonts' in document) await document.fonts.ready;
      await Promise.all(Array.from(stageRef.current?.querySelectorAll('img') ?? []).map(async (image) => {
        if (!image.complete) await new Promise<void>((resolve) => image.addEventListener('load', () => resolve(), { once: true }));
        try { await image.decode(); } catch { /* broken images retain their native fallback height */ }
      }));
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      if (cancelled || !stageRef.current) return;
      const next: BlockMeasurements = { blocks: {}, continuationLabelHeight: 0 };
      const outerHeight = (element: HTMLElement) => {
        const computed = getComputedStyle(element);
        return element.getBoundingClientRect().height
          + Number.parseFloat(computed.marginTop || '0')
          + Number.parseFloat(computed.marginBottom || '0');
      };
      const tableMeasurement = (element: HTMLElement): TableVariantMeasurement | undefined => {
        const frame = element.querySelector<HTMLElement>('[data-table-frame]');
        const header = element.querySelector<HTMLElement>('[data-table-header]');
        if (!frame || !header) return undefined;
        const rowHeights = Array.from(element.querySelectorAll<HTMLElement>('[data-table-row]')).map((row) => row.getBoundingClientRect().height);
        const frameHeight = frame.getBoundingClientRect().height;
        const headerHeight = header.getBoundingClientRect().height;
        const measuredOuterHeight = outerHeight(element);
        const captionHeight = Math.max(0, measuredOuterHeight - frameHeight);
        return {
          outerHeight: measuredOuterHeight,
          headerHeight,
          rowHeights,
          frameExtraHeight: Math.max(0, frameHeight - headerHeight - rowHeights.reduce((sum, height) => sum + height, 0)),
          captionHeight,
        };
      };
      stageRef.current.querySelectorAll<HTMLElement>('[data-measure-id]').forEach((element) => {
        const id = element.dataset.measureId ?? '';
        const measurement = { outerHeight: outerHeight(element) };
        const normalTable = tableMeasurement(element);
        const compactElement = stageRef.current?.querySelector<HTMLElement>(`[data-measure-compact-id="${CSS.escape(id)}"]`);
        const compactTable = compactElement ? tableMeasurement(compactElement) : undefined;
        next.blocks[id] = normalTable && compactTable
          ? { ...measurement, table: { normal: normalTable, compact: compactTable } }
          : measurement;
      });
      const continuation = stageRef.current.querySelector<HTMLElement>('[data-measure-continuation]');
      if (continuation) next.continuationLabelHeight = outerHeight(continuation);
      onMeasure(next);
    };
    void collect();
    return () => { cancelled = true; };
  }, [article, config, resources, onMeasure]);

  return (
    <aside ref={stageRef} class={`measure-stage theme-${config.cardTheme} density-${config.density} code-appearance-${config.codeBlockAppearance}`} style={{ ...cardStyle(config), width: `${cardContentWidth(config)}px` }} aria-hidden="true">
      {cover?.mode === 'integrated' && <div data-measure-id={cover.id} class="measure-cover"><CardCover cover={cover} /></div>}
      {article.blocks.filter((block) => block.kind !== 'pageBreak').map((block) => (
        <div key={block.id} data-measure-id={block.id} class="measure-block">
          <BlockView block={block} config={config} resources={resources} />
        </div>
      ))}
      {article.blocks.filter((block) => block.kind === 'table').map((block) => (
        <div key={`${block.id}-compact`} data-measure-compact-id={block.id} class="measure-block measure-compact-table">
          <BlockView block={block} config={config} resources={resources} tableMode="compact" />
        </div>
      ))}
      <div class="continuation-label measure-continuation-label" data-measure-continuation>表格续 88/88</div>
    </aside>
  );
}
