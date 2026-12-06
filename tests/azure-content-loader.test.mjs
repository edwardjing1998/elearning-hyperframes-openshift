import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createAzureContentLoader, CONTENT_PREFIX } from '../src/loaders/azure-content-loader.mjs';
import { loadTemplateRegistry, resolveDocument } from '../src/loaders/document-registry.mjs';
import { compileComposition } from '../src/loaders/parser-registry.mjs';
import { buildNarrationScenes } from '../src/services/scene-narration.mjs';
const root = new URL('../composition/',import.meta.url).pathname;
const env={AZURE_STORAGE_CONNECTION_STRING:'mock',AZURE_STORAGE_CONTAINER:'education'};
function fixture() {
  const blobs=new Map(); const reads=[];
  function walk(dir) { for(const entry of fs.readdirSync(path.join(root,dir),{withFileTypes:true})) {
    const name=path.posix.join(dir,entry.name);
    if(entry.isDirectory()) walk(name); else if(/\.(md|html|json)$/.test(name)) blobs.set(`${CONTENT_PREFIX}/${name}`,fs.readFileSync(path.join(root,name)));
  }}
  for(const dir of ['template-registry','templates','documents']) walk(dir);
  const createServiceClient=()=>({getContainerClient(name){assert.equal(name,'education');return {
    getBlobClient(name){return {async download(){reads.push(name);if(!blobs.has(name)) throw Object.assign(new Error('missing'),{statusCode:404});const body=Buffer.from(blobs.get(name));return {contentLength:body.length,readableStreamBody:Readable.from([body])};}}},
    async *listBlobsFlat({prefix}){for(const name of blobs.keys()) if(name.startsWith(prefix)) yield {name};}
  };}});
  return {blobs,reads,loader:()=>createAzureContentLoader({env,createServiceClient})};
}
test('all four Azure inputs compile and narrate identically to local content',async()=>{
  const f=fixture(), loader=await f.loader();
  const registry=loadTemplateRegistry(root);
  const listing=await loader.listTemplates();
  assert.deepEqual(listing.templates.map(t=>t.name),Object.keys(registry));
  for(const [id,config] of Object.entries(registry)) {
    const remote=await loader.prepare(id);
    const local=resolveDocument(root,config);
    assert.equal(remote.html,compileComposition(config,fs.readFileSync(path.join(root,'templates',config.html),'utf8'),local));
    assert.deepEqual(buildNarrationScenes({config:remote.config,markdown:remote.document?.markdown}),buildNarrationScenes({config,markdown:local?.markdown}));
  }
});
test('reads newly uploaded configuration on each request; no local fallback',async()=>{
  const f=fixture(),loader=await f.loader();
  const key=`${CONTENT_PREFIX}/template-registry/new-demo.json`;
  f.blobs.set(key,JSON.stringify({type:'new-subject',renderer:'html',parser:'none',html:'new-demo.html',narrationScenes:['First scene']}));
  await assert.rejects(loader.prepare('new-demo'),/Azure content not found: templates\/new-demo.html/);
  f.blobs.set(`${CONTENT_PREFIX}/templates/new-demo.html`,'<html>new</html>');
  assert.equal((await loader.prepare('new-demo')).html,'<html>new</html>');
  f.blobs.set(`${CONTENT_PREFIX}/templates/new-demo.html`,'<html>updated</html>');
  assert.equal((await loader.prepare('new-demo')).html,'<html>updated</html>');
});
test('rejects invalid paths, registry schemas, and oversized blobs',async()=>{
  const f=fixture(),loader=await f.loader();
  await assert.rejects(loader.prepare('../bad'),/Invalid content identifier/);
  await assert.rejects(loader.prepare('markdown-review','../bad'),/Invalid content identifier/);
  await assert.rejects(loader.prepare('code-review','java-code-review'),/does not support/);
  f.blobs.set(`${CONTENT_PREFIX}/template-registry/bad.json`,JSON.stringify({type:'bad',renderer:'html',parser:'none',html:'../secret.html'}));
  await assert.rejects(loader.prepare('bad'),/Invalid HTML template filename/);
  assert.equal((await loader.listTemplates()).errors[0].name,'bad');
  f.blobs.set(`${CONTENT_PREFIX}/templates/index.html`,Buffer.alloc(2*1024*1024+1));
  await assert.rejects(loader.prepare('code-review'),/exceeds 2 MiB/);
});
test('missing Azure configuration fails without reading local files',async()=>{
  await assert.rejects(createAzureContentLoader({env:{}}),/not configured/);
});
