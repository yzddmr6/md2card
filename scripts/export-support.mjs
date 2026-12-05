import { readFile, realpath, stat } from 'node:fs/promises';
import { resolve, relative, isAbsolute, extname } from 'node:path';

const ranges = {
  bodyFontSize: [26,34], bodyLineHeight: [1.45,1.78], blockGap: [0,32],
  headingH2BeforeSpacing:[0,72], headingH3BeforeSpacing:[0,40], codeFontSize:[20,26],
  tableFontSize:[20,25], mathScale:[.72,1], headingH2TailPercent:[10,35],
  headingH3TailPercent:[4,22], headingH4TailPercent:[0,14], cardHorizontalPadding:[60,92],
  cardVerticalPadding:[50,88], imageMaxHeightPercent:[35,68],
};
const choices = { ratio:['3:4','2:3'], density:['relaxed','balanced','compact','custom'],
  codeBlockAppearance:['macos','theme'], cardTheme:['minimal','research','editorial','notebook'],
  coverMode:['none','integrated','standalone'], exportScale:[1,2] };
const booleans = ['codeLineNumbers','showPageNumber'];
const strings = ['coverKicker','coverSubtitle'];
const densities = {
  relaxed:{bodyFontSize:32,bodyLineHeight:1.68,blockGap:21,headingH2BeforeSpacing:40,headingH3BeforeSpacing:24,codeFontSize:24},
  balanced:{bodyFontSize:30,bodyLineHeight:1.62,blockGap:16,headingH2BeforeSpacing:32,headingH3BeforeSpacing:20,codeFontSize:23},
  compact:{bodyFontSize:27,bodyLineHeight:1.54,blockGap:11,headingH2BeforeSpacing:24,headingH3BeforeSpacing:14,codeFontSize:21},
};

export function resolveConfig(base, ...layers) {
  let result = {...base};
  for (const layer of layers) {
    if (!layer || typeof layer !== 'object' || Array.isArray(layer)) throw new Error('配置必须为JSON对象');
    for (const [key,value] of Object.entries(layer)) {
      if (ranges[key]) {
        const [min,max] = ranges[key];
        if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw new Error(`${key} 必须在 ${min}–${max} 之间`);
      } else if (choices[key]) {
        if (!choices[key].includes(value)) throw new Error(`${key} 可用值：${choices[key].join(', ')}`);
      } else if (booleans.includes(key)) {
        if (typeof value !== 'boolean') throw new Error(`${key} 必须是布尔值`);
      } else if (strings.includes(key)) {
        if (typeof value !== 'string' || value.length > 500) throw new Error(`${key} 必须为不超过500字符的文本`);
      } else throw new Error(`未知配置项：${key}`);
    }
    result = {...result, ...(densities[layer.density] ?? {}), ...layer};
    if (!layer.density && Object.keys(densities.balanced).some(k => k in layer)) result.density = 'custom';
  }
  return result;
}

export function parseSet(items) {
  const result = Object.create(null);
  for (const item of items) {
    const at = item.indexOf('=');
    if (at < 1) throw new Error('--set 格式为 key=value');
    const key = item.slice(0,at), raw = item.slice(at+1);
    try { result[key] = JSON.parse(raw); } catch { result[key] = raw; }
  }
  return result;
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let b=0;b<8;b++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function validatePng(bytes, width, height) {
  if (!bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))) throw new Error('PNG signature无效');
  let pos=8, dimensions, hasData=false;
  while (pos+12 <= bytes.length) {
    const size = bytes.readUInt32BE(pos), end=pos+12+size;
    if (end > bytes.length) throw new Error('PNG截断');
    const type=bytes.toString('ascii',pos+4,pos+8);
    if (crc32(bytes.subarray(pos+4,end-4)) !== bytes.readUInt32BE(end-4)) throw new Error('PNG CRC失败');
    if (!dimensions && type !== 'IHDR') throw new Error('缺少IHDR');
    if (type === 'IHDR') {
      if (dimensions || size !== 13) throw new Error('IHDR无效');
      dimensions=[bytes.readUInt32BE(pos+8),bytes.readUInt32BE(pos+12)];
      if (dimensions[0] !== width || dimensions[1] !== height) throw new Error('PNG尺寸不匹配');
    }
    if (type === 'IDAT') hasData=true;
    if (type === 'IEND') {
      if (size || end !== bytes.length || !hasData) throw new Error('IEND无效');
      return dimensions;
    }
    pos=end;
  }
  throw new Error('PNG缺少IEND');
}

const MAX_IMAGE = 20 * 1024 * 1024;
const mimeTypes={'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.gif':'image/gif','.svg':'image/svg+xml','.avif':'image/avif'};
export async function loadImage(reference, inputDirectory, assetRoot, signal) {
  if (/^blob:/i.test(reference)) throw new Error('blob图片仅属于原浏览器，请提供实际文件');
  if (/^data:/i.test(reference)) {
    if (!/^data:image\/(png|jpeg|webp|gif|svg\+xml|avif);base64,/i.test(reference) || reference.length > MAX_IMAGE*1.4) throw new Error('不支持的data图片');
    return reference;
  }
  let bytes, mime;
  if (/^https?:/i.test(reference)) {
    const url = new URL(reference);
    if (url.username || url.password) throw new Error('图片URL不得携带凭据');
    const response = await fetch(url, {signal:signal ? AbortSignal.any([signal,AbortSignal.timeout(20000)]) : AbortSignal.timeout(20000),credentials:'omit'});
    if (!response.ok) throw new Error(`图床返回HTTP ${response.status}`);
    mime=(response.headers.get('content-type') ?? '').split(';')[0];
    if (!Object.values(mimeTypes).includes(mime)) throw new Error('图床未返回支持的图片类型');
    if (Number(response.headers.get('content-length')) > MAX_IMAGE) throw new Error('图片超过20MB');
    const chunks=[]; let size=0;
    for await (const chunk of response.body) { size+=chunk.length; if(size>MAX_IMAGE){throw new Error('图片超过20MB');} chunks.push(chunk); }
    bytes=Buffer.concat(chunks);
  } else {
    if (/^[a-z][a-z0-9+.-]*:/i.test(reference) && !/^[a-z]:[\\/]/i.test(reference)) throw new Error('不支持的图片协议');
    const file=await realpath(resolve(inputDirectory,decodeURIComponent(reference.split(/[?#]/)[0])));
    const root=await realpath(assetRoot);
    const rel=relative(root,file);
    if (rel === '..' || rel.startsWith('..\\') || rel.startsWith('../') || isAbsolute(rel)) throw new Error('本地图片超出asset-root，请显式指定包含附件的根目录');
    if ((await stat(file)).size > MAX_IMAGE) throw new Error('图片超过20MB');
    mime=mimeTypes[extname(file).toLowerCase()];
    if (!mime) throw new Error('不支持的图片扩展名');
    bytes=await readFile(file);
  }
  return `data:${mime};base64,${bytes.toString('base64')}`;
}
