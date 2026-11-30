import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {loadTemplateRegistry, listDocuments, resolveDocument} from '../src/loaders/document-registry.mjs';

const composition = fileURLToPath(new URL('../composition/',import.meta.url));
test('all four configurations preserve original rendering capabilities',()=>{
  const registry=loadTemplateRegistry(composition);
  assert.deepEqual(Object.keys(registry).sort(),['code-review','kafka-sequence','markdown-review','sequence-diagram']);
  assert.deepEqual(Object.values(registry).map(c=>c.parser),['none','kafka','review','sequence']);
  assert.ok(Object.isFrozen(registry));
  for(const config of Object.values(registry)) assert.ok(Object.isFrozen(config));
});
test('default and explicitly selected documents remain compatible',()=>{
  const registry=loadTemplateRegistry(composition);
  assert.equal(resolveDocument(composition,registry['code-review']),null);
  assert.throws(()=>resolveDocument(composition,registry['code-review'],'java-code-review'),/does not support/);
  for(const [name,config] of Object.entries(registry)) {
    if(config.parser==='none') continue;
    assert.ok(listDocuments(composition,config).includes(config.defaultDocument),name);
    const doc=resolveDocument(composition,config);
    assert.equal(doc.id,config.defaultDocument);
    assert.ok(doc.markdown.length);
    assert.deepEqual(resolveDocument(composition,config,doc.id),doc);
  }
  assert.throws(()=>resolveDocument(composition,registry['markdown-review'],'../bad'),/Invalid document identifier/);
});
function fixture(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'hf-registry-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.mkdirSync(path.join(root,'template-registry'));
  fs.mkdirSync(path.join(root,'templates'));
  fs.writeFileSync(path.join(root,'templates','index.html'),'<html></html>');
  return {root,write:(name,config)=>fs.writeFileSync(path.join(root,'template-registry',name),JSON.stringify(config))};
}
test('discovers a new JSON definition without changing application code',t=>{
  const {root,write}=fixture(t);
  write('new-demo.json',{html:'index.html',type:'new-educational-subject',renderer:'html',parser:'none'});
  assert.deepEqual(loadTemplateRegistry(root)['new-demo'],{html:'index.html',type:'new-educational-subject',renderer:'html',parser:'none'});
});
test('rejects empty registry and invalid definitions',t=>{
  const {root,write}=fixture(t);
  assert.throws(()=>loadTemplateRegistry(root),/Empty template registry/);
  write('bad.json',{html:'../index.html',type:'demo',renderer:'html',parser:'none'});
  assert.throws(()=>loadTemplateRegistry(root),/Invalid HTML template filename/);
  write('bad.json',{html:'index.html',type:'demo',renderer:'html',parser:'unknown'});
  assert.throws(()=>loadTemplateRegistry(root),/Unsupported parser/);
  write('bad.json',{html:'index.html',type:'demo',renderer:'html',parser:'review',documents:'reviews'});
  assert.throws(()=>loadTemplateRegistry(root),/Invalid default document/);
});
