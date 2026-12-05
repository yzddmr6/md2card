import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
// @ts-expect-error Node CLI is intentionally plain JavaScript.
import { resolveConfig, parseSet, validatePng, loadImage } from '../../scripts/export-support.mjs';
import { DEFAULT_CONFIG } from '../../src/domain/document';

const base = JSON.parse(readFileSync(new URL('../../presets/default.json', import.meta.url), 'utf8'));
describe('后台导出参数与文件校验', () => {
  it('固定默认与当前编辑器默认一致', () => expect(base).toEqual(DEFAULT_CONFIG));
  it('密度预设先展开，显式值覆盖；未指定值保留', () => {
    const value = resolveConfig(base, { density:'compact' }, parseSet(['bodyFontSize=32','showPageNumber=false']));
    expect(value).toMatchObject({density:'custom',bodyFontSize:32,bodyLineHeight:1.54,showPageNumber:false,tableFontSize:23});
  });
  it('拒绝未知参数和危险或非有限数值', () => {
    expect(()=>resolveConfig(base,{notAnOption:true})).toThrow();
    expect(()=>resolveConfig(base,{tableFontSize:1})).toThrow();
    expect(()=>resolveConfig(base,{bodyFontSize:Infinity})).toThrow();
    expect(()=>resolveConfig(base,{exportScale:3})).toThrow();
    expect(()=>resolveConfig(base,[])).toThrow();
  });
  it('PNG校验包含尺寸、截断和CRC', () => {
    const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
    expect(validatePng(png,1,1)).toEqual([1,1]);
    expect(()=>validatePng(png,1080,1440)).toThrow();
    expect(()=>validatePng(png.subarray(0,-5),1,1)).toThrow();
    const bad=Buffer.from(png); bad[40]^=1;
    expect(()=>validatePng(bad,1,1)).toThrow();
  });
  it('本地引用只允许asset-root内图片', async () => {
    const directory=resolve(process.cwd(),'examples');
    await expect(loadImage('../package.json',directory,directory)).rejects.toThrow('超出asset-root');
    await expect(loadImage('blob:old-browser',process.cwd(),process.cwd())).rejects.toThrow();
  });
});
