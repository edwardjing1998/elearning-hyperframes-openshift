import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {loadTemplateRegistry,resolveDocument} from '../src/loaders/document-registry.mjs';
import {compileComposition,getParser,registerParser} from '../src/loaders/parser-registry.mjs';
import {buildNarrationScenes} from '../src/services/scene-narration.mjs';

test('new arbitrary content type uses raw Markdown and JSON-defined narration without source changes',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'hf-generic-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  for(const dir of ['template-registry','templates','documents/new-subject']) fs.mkdirSync(path.join(root,dir),{recursive:true});
  const config={type:'databricks-delta-table',renderer:'html',parser:'markdown',html:'delta.html',documents:'new-subject',defaultDocument:'delta',narrationScenes:['Introduce Delta tables.']};
  const markdown='# Delta\nLiteral $& and </script>';
  const html='<script>const data={{RENDER_DATA}};</script>';
  fs.writeFileSync(path.join(root,'template-registry/delta.json'),JSON.stringify(config));
  fs.writeFileSync(path.join(root,'templates/delta.html'),html);
  fs.writeFileSync(path.join(root,'documents/new-subject/delta.md'),markdown);
  const loaded=loadTemplateRegistry(root).delta;
  const doc=resolveDocument(root,loaded);
  const compiled=compileComposition(loaded,html,doc);
  assert.equal(JSON.parse(compiled.slice('<script>const data='.length,-';</script>'.length)).markdown,markdown);
  assert.equal((compiled.match(/<\/script>/g)||[]).length,1);
  assert.deepEqual(buildNarrationScenes({config:loaded,markdown}),[{id:'scene-1',text:'Introduce Delta tables.'}]);
});
test('unknown capabilities fail closed and generic narration must be explicit',()=>{
  assert.throws(()=>getParser('unknown'),/Unsupported parser/);
  assert.throws(()=>buildNarrationScenes({config:{parser:'none'}}),/Provide narrationScenes/);
  assert.throws(()=>compileComposition({parser:'markdown'},'<html/>',{markdown:'hello'}),/missing/);
  assert.throws(()=>registerParser('none',{requiresDocument:false,compile:x=>x}),/duplicate/);
});
