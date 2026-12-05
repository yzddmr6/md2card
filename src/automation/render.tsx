import { render } from 'preact';
import { getFontEmbedCSS } from 'html-to-image';
import '@fontsource-variable/noto-sans-sc/wght.css';
import '@fontsource-variable/jetbrains-mono/wght.css';
import 'katex/dist/katex.min.css';
import '../styles/app.css';
import '../styles/cards/base.css';
import '../styles/cards/themes/minimal.css';
import '../styles/cards/themes/editorial.css';
import '../styles/cards/themes/notebook.css';
import '../styles/cards/themes/research.css';
import '../styles/cards/code-appearance.css';
import { parseMarkdown } from '../parser/parse-markdown';
import { createPagePlan } from '../layout/paginate';
import { MeasureStage } from '../renderer/MeasureStage';
import { CardPage } from '../renderer/CardPage';
import { renderCardPng } from '../export/export-cards';
import type { Block, BlockMeasurements, LayoutConfig, PageCover } from '../domain/document';

const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
let cards: HTMLElement[] = [];
let fontCSS = '';
let scale: 1 | 2 = 1;

function bindImages(blocks: Block[], images: Record<string, string>) {
  for (const block of blocks) {
    if (block.kind === 'image') {
      if (!images[block.url]) throw new Error(`图片未解析：${block.url}`);
      block.url = images[block.url];
    }
    if (block.kind === 'blockquote') bindImages(block.children, images);
    if (block.kind === 'list') block.items.forEach(item => bindImages(item, images));
  }
}

const api = {
  async prepare(job: { markdown: string; config: LayoutConfig; images: Record<string, string>; title: string }) {
    const article = parseMarkdown(job.markdown);
    const errors = article.diagnostics.filter(x => x.level === 'error');
    if (errors.length) throw new Error(errors.map(x => x.message).join('; '));
    bindImages(article.blocks, job.images);
    // Decode resources before mounting MeasureStage (including broken-image failures).
    await Promise.all(Object.values(job.images).map(async src => { const image = new Image(); image.src = src; await image.decode(); }));
    const { config } = job;
    scale = config.exportScale;
    const cover: PageCover | undefined = config.coverMode === 'none' ? undefined : {
      id: 'md2card-cover', mode: config.coverMode, title: job.title || article.title,
      kicker: config.coverKicker, subtitle: config.coverSubtitle,
    };
    const measurements = await new Promise<BlockMeasurements>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('字体或布局测量超时')), 45000);
      render(<MeasureStage article={article} config={config} cover={cover} onMeasure={value => { clearTimeout(timer); resolve(value); }} />, document.getElementById('measure')!);
    });
    const plan = createPagePlan(article, config, measurements, cover);
    if (!article.blocks.length) throw new Error('没有可转换正文');
    render(<>{plan.pages.map(page => <CardPage key={page.id} page={page} totalPages={plan.pages.length} config={config} />)}</>, document.getElementById('cards')!);
    await document.fonts.ready;
    await frame();
    cards = Array.from(document.querySelectorAll<HTMLElement>('#cards .card-page'));
    for (const card of cards) {
      const elements = card.querySelectorAll<HTMLElement>('.card-content, pre, .table-frame, .math-display');
      for (const e of elements) {
        if (e.scrollHeight > e.clientHeight + 1 || e.scrollWidth > e.clientWidth + 1) {
          throw new Error(`第${card.dataset.cardPage}页 ${e.className} 溢出，不能安全导出`);
        }
      }
    }
    fontCSS = await getFontEmbedCSS(cards[0]);
    return { title: job.title || article.title, pages: cards.length, diagnostics: plan.diagnostics, optimizations: plan.optimizations };
  },
  async png(index: number) {
    if (!cards[index]) throw new Error('页码不存在');
    const bytes = await renderCardPng(cards[index], scale, fontCSS);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(binary);
  },
};

declare global { interface Window { md2cardExport: typeof api } }
window.md2cardExport = api;
