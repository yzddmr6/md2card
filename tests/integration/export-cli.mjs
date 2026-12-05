import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createServer } from 'node:http';
import { unzipSync } from 'fflate';
import { validatePng } from '../../scripts/export-support.mjs';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const temp=await mkdtemp(join(tmpdir(),'md2card-cli-e2e-'));
const exec=promisify(execFile);
const run=(args)=>exec(process.execPath,[join(root,'scripts/export.mjs'),...args],{cwd:root,timeout:60000,maxBuffer:1024*1024});
const stalled=createServer((_req,_res)=>{});
await new Promise(resolve=>stalled.listen(0,'127.0.0.1',resolve));
try {
  const input=join(temp,'article.md');
  const svg=join(temp,'figure.svg');
  await writeFile(svg,'<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect width="400" height="200" fill="white"/><text x="20" y="50">Local figure</text></svg>');
  await writeFile(input,'# 后台导出验收\n\n正文与本地图片。\n\n![示意图](figure.svg)');
  const output=join(temp,'success');
  const result=JSON.parse((await run(['--input',input,'--output',output,'--set','exportScale=2','--set','showPageNumber=false'])).stdout);
  assert.equal(result.status,'success');
  const meta=JSON.parse(await readFile(join(output,'conversion.json'),'utf8'));
  assert.equal(meta.config.exportScale,2);
  assert.equal(meta.config.showPageNumber,false);
  const zip=unzipSync(await readFile(join(output,'cards.zip')));
  assert.equal(Object.keys(zip).length,meta.page_count);
  for(const [name,bytes] of Object.entries(zip)) {
    validatePng(Buffer.from(bytes),2160,2880);
    assert.deepEqual(Buffer.from(bytes),await readFile(join(output,name)));
  }
  console.log('PASS: headless Chrome, local SVG, parameter overrides, PNG and ZIP parity');
  await assert.rejects(run(['--input',input,'--output',output]),e=>e.code===1&&JSON.parse(e.stdout).status==='error');
  console.log('PASS: existing output protected');
  await writeFile(input,'# Missing\n\n![missing](missing.png)');
  await assert.rejects(run(['--input',input,'--output',join(temp,'missing')]),e=>e.code===1&&JSON.parse(e.stdout).message.includes('图片加载失败'));
  assert(!(await readdir(temp)).some(name=>name.includes('partial')||name.endsWith('lock')||name==='missing'));
  console.log('PASS: missing image error, no partial output or lock');
  await writeFile(input,`# Timeout\n\n![slow](http://127.0.0.1:${stalled.address().port}/slow.png)`);
  await assert.rejects(run(['--input',input,'--output',join(temp,'timeout'),'--timeout','10']),e=>e.code===1&&JSON.parse(e.stdout).status==='error');
  assert(!(await readdir(temp)).some(name=>name.includes('partial')||name.endsWith('lock')||name==='timeout'));
  console.log('PASS: timeout releases renderer and staging');
} finally {
  stalled.closeAllConnections();
  await new Promise(resolve=>stalled.close(resolve));
  await rm(temp,{recursive:true,force:true});
}
