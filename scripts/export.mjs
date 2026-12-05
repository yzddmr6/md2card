import { parseArgs } from 'node:util';
import { access, readFile, writeFile, mkdir, mkdtemp, rename, rm, open } from 'node:fs/promises';
import { resolve, dirname, basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import { zipSync } from 'fflate';
import { resolveConfig, parseSet, loadImage, validatePng } from './export-support.mjs';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const exists=async p=>{try{await access(p);return true;}catch{return false;}};
const progress=message=>process.stderr.write(`${message}\n`);
const completed=[];
let browser, server;
let interrupted=false;
const cleanup=async()=>{await browser?.close().catch(()=>{}); await server?.close().catch(()=>{});};
for (const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>{interrupted=true; void cleanup();});

async function main() {
  const {values:args}=parseArgs({options:{
    input:{type:'string',multiple:true},output:{type:'string'},config:{type:'string'},
    set:{type:'string',multiple:true},chrome:{type:'string'},title:{type:'string'},
    'asset-root':{type:'string'},timeout:{type:'string'},help:{type:'boolean'},
  },strict:true});
  if(args.help){
    console.log('Md2Card: node scripts/export.mjs --input article.md --output new-directory\nRepeat --input for a batch (one subdirectory per article).\n--config preset.json  --set key=value (repeatable)  --title title\n--chrome path/to/chrome.exe  --asset-root directory  --timeout 180\nJSON result on stdout, progress on stderr. Existing output is never overwritten.');
    return;
  }
  if(!args.input?.length || !args.output) throw new Error('需要 --input 和 --output，详情见 --help');
  if(args.title && args.input.length>1) throw new Error('--title仅适用于单篇');
  const timeout=Number(args.timeout ?? 180)*1000;
  if(!Number.isFinite(timeout)||timeout<10000||timeout>1800000) throw new Error('timeout必须为10–1800秒');
  const defaults=JSON.parse(await readFile(join(root,'presets/default.json'),'utf8'));
  const custom=args.config?JSON.parse(await readFile(resolve(args.config),'utf8')):{};
  const config=resolveConfig({},defaults,custom,parseSet(args.set??[]));
  const out=resolve(args.output);
  const jobs=args.input.map(input=>({input:resolve(input),output:args.input.length===1?out:join(out,basename(input).replace(/\.[^.]+$/,''))}));
  if(new Set(jobs.map(j=>j.output.toLowerCase())).size!==jobs.length) throw new Error('批量文章文件名冲突');
  for(const job of jobs) {
    if(await exists(job.output)) throw new Error(`输出已存在：${job.output}`);
    job.markdown=await readFile(job.input,'utf8');
    if(!job.markdown.trim()) throw new Error(`文章为空：${job.input}`);
    if(job.markdown.length>1000000) throw new Error('文章过大（上限100万字符）');
  }
  const candidates=[args.chrome, process.env.MD2CARD_CHROME,
    process.env.PROGRAMFILES && join(process.env.PROGRAMFILES,'Google/Chrome/Application/chrome.exe'),
    process.env['PROGRAMFILES(X86)'] && join(process.env['PROGRAMFILES(X86)'],'Google/Chrome/Application/chrome.exe'),
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA,'Google/Chrome/Application/chrome.exe'),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/google-chrome-stable'].filter(Boolean);
  let executable;
  if(args.chrome || process.env.MD2CARD_CHROME) {
    executable=resolve(args.chrome || process.env.MD2CARD_CHROME);
    if(!await exists(executable)) throw new Error('指定Chrome路径不存在');
  } else for(const candidate of candidates) if(await exists(candidate)){executable=candidate;break;}
  if(!executable) throw new Error('找不到系统Chrome，请安装Chrome或使用 --chrome 指定路径');
  progress('启动系统Chrome后台渲染器…');
  server=await createServer({root,cacheDir:join(root,'.cache/headless-vite'),optimizeDeps:{entries:['automation/index.html']},logLevel:'silent',server:{host:'127.0.0.1',port:0,open:false},clearScreen:false});
  await server.listen();
  const address=server.httpServer.address();
  const origin=`http://127.0.0.1:${address.port}`;
  const {parseMarkdown}=await server.ssrLoadModule('/src/parser/parse-markdown.ts');
  const {articleImageUrls}=await server.ssrLoadModule('/src/resources/image-resources.ts');
  browser=await chromium.launch({executablePath:executable,headless:true,chromiumSandbox:true,timeout:30000});
  for(const job of jobs){
    if(interrupted) throw new Error('已取消');
    progress(`排版：${basename(job.input)}`);
    const parent=dirname(job.output);
    await mkdir(parent,{recursive:true});
    const lockPath=job.output+'.md2card-lock';
    const lock=await open(lockPath,'wx');
    let staging,context;
    const controller=new AbortController();
    const timer=setTimeout(()=>{controller.abort(new Error('任务超时')); void browser.close();},timeout);
    try {
      if(await exists(job.output)) throw new Error(`输出已存在：${job.output}`);
      staging=await mkdtemp(join(parent,'.md2card-partial-'));
      const run=async()=>{
        const article=parseMarkdown(job.markdown);
        const images=Object.create(null);
        for(const reference of articleImageUrls(article)) {
          try {images[reference]=await loadImage(reference,dirname(job.input),resolve(args['asset-root']??dirname(job.input)),controller.signal);}
          catch(e){throw new Error(`图片加载失败 ${reference}: ${e.message}`);}
        }
        controller.signal.throwIfAborted();
        context=await browser.newContext({viewport:{width:1200,height:1600},deviceScaleFactor:1,acceptDownloads:false});
        // Rendering consumes only local bundled code/fonts and in-memory images.
        await context.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
        const page=await context.newPage();
        page.setDefaultTimeout(timeout);
        const browserErrors=[];
        page.on('pageerror',e=>{browserErrors.push(e.message); progress(`渲染错误：${e.message}`);});
        progress('载入渲染模块…');
        await page.goto(origin+'/automation/index.html');
        await page.waitForFunction(()=>Boolean(window.md2cardExport), undefined, {timeout:30000});
        progress('测量字体和页面…');
        const title=args.title || article.title || basename(job.input).replace(/\.[^.]+$/,'');
        let plan;
        // Vite may reload the isolated page once while prebundling on a cold cache.
        // No output has been written yet; re-running prepare is safe and bounded.
        for(let attempt=0;attempt<3;attempt++) {
          try {
            await page.waitForFunction(()=>Boolean(window.md2cardExport), undefined, {timeout:30000});
            plan=await page.evaluate(job=>window.md2cardExport.prepare(job),{markdown:job.markdown,config,images,title});
            break;
          } catch(error) {
            if(attempt===2 || !/Execution context was destroyed|navigation/.test(error.message)) throw error;
            progress('首次依赖预编译已刷新渲染器，重新测量…');
            await page.waitForLoadState('domcontentloaded');
          }
        }
        const warnings=[];
        if(plan.pages>18) warnings.push(`共${plan.pages}张，超过18张目标；内容完整保留`);
        if(/```(?:text|ascii)?\s*\n/.test(job.markdown)) warnings.push('含ASCII/文本图：使用现有代码块排版，请目检中文等宽和自动换行');
        if(/```mermaid\b/.test(job.markdown)) throw new Error('当前渲染器不支持Mermaid图表，请先提供渲染后的图片');
        const width=1080*config.exportScale, height=(config.ratio==='3:4'?1440:1620)*config.exportScale;
        const files={},cards=[];
        for(let i=0;i<plan.pages;i++){
          if(interrupted) throw new Error('已取消');
          controller.signal.throwIfAborted();
          const bytes=Buffer.from(await page.evaluate(index=>window.md2cardExport.png(index),i),'base64');
          validatePng(bytes,width,height);
          const name=String(i+1).padStart(2,'0')+'.png';
          files[name]=bytes;
          await writeFile(join(staging,name),bytes,{flag:'wx'});
          cards.push({file:name,width,height,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')});
          progress(`${basename(job.input)} ${i+1}/${plan.pages}`);
        }
        if(browserErrors.length) throw new Error(browserErrors.join('; '));
        await writeFile(join(staging,'cards.zip'),zipSync(files,{level:6}),{flag:'wx'});
        const result={status:'success',input:job.input,output:job.output,title:plan.title,page_count:plan.pages,
          config,config_source:{defaults:'presets/default.json',file:args.config?resolve(args.config):null,overrides:parseSet(args.set??[])},
          chrome:browser.version(),input_sha256:createHash('sha256').update(job.markdown).digest('hex'),
          warnings,diagnostics:plan.diagnostics,optimizations:plan.optimizations,cards};
        await writeFile(join(staging,'conversion.json'),JSON.stringify(result,null,2),'utf8');
        return result;
      };
      const result=await run();
      controller.signal.throwIfAborted();
      await context?.close(); context=undefined;
      if(await exists(job.output)) throw new Error(`输出已存在：${job.output}`);
      await rename(staging,job.output); staging=undefined;
      completed.push(result);
    } finally {
      clearTimeout(timer);
      await context?.close().catch(()=>{});
      if(staging) await rm(staging,{recursive:true,force:true});
      await lock.close(); await rm(lockPath,{force:true});
    }
  }
  console.log(JSON.stringify({status:'success',results:completed},null,2));
}

try {await main();}
catch(error){console.log(JSON.stringify({status:'error',message:error.message,completed:completed.map(x=>({input:x.input,output:x.output,page_count:x.page_count}))}));process.exitCode=1;}
finally {await cleanup();}
