/** Trusted template metadata + bounded, filesystem-discovered Markdown documents. */
import fs from 'node:fs';
import path from 'node:path';

const ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/;
const FOLDER = /^[a-zA-Z0-9][a-zA-Z0-9_/-]{0,199}$/;
import {getParser} from './parser-registry.mjs';

export function validateTemplateConfig(name, config) {
  if (!ID.test(name)) throw new Error(`Invalid template identifier: ${name}`);
    if (!config || typeof config !== 'object' || Array.isArray(config) || typeof config.type !== 'string' || !ID.test(config.type)) throw new Error(`Invalid template registry entry: ${name}`);
    if (config.renderer !== 'html') throw new Error(`Unsupported renderer: ${config.renderer}`);
    const parser = getParser(config.parser);
    if (config.narrationScenes !== undefined && (!Array.isArray(config.narrationScenes) || !config.narrationScenes.length || config.narrationScenes.length > 100 || config.narrationScenes.some(text => typeof text !== 'string' || !text.trim() || text.length > 1200))) throw new Error(`Invalid narration scenes: ${name}`);
    const html = config.html;
    if (typeof html !== 'string' || !/^[a-zA-Z0-9_-]+\.html$/.test(html)) throw new Error(`Invalid HTML template filename: ${name}`);
    if (parser.requiresDocument) {
      if (typeof config.documents !== 'string' || !FOLDER.test(config.documents) || config.documents.split('/').some(part => !part || part === '..')) throw new Error(`Invalid document folder for ${name}`);
      if (typeof config.defaultDocument !== 'string' || !ID.test(config.defaultDocument)) throw new Error(`Invalid default document for ${name}`);
    }
  return Object.freeze({...config});
}

export function loadTemplateRegistry(compositionDir) {
  const directory = path.join(compositionDir, 'template-registry');
  const files = fs.readdirSync(directory, {withFileTypes:true})
    .filter(entry => entry.name.endsWith('.json'))
    .sort((a,b) => a.name.localeCompare(b.name));
  if (!files.length) throw new Error('Empty template registry');
  const registry = Object.create(null);
  for (const file of files) {
    const name = file.name.slice(0,-5);
    if (!file.isFile() || !ID.test(name)) throw new Error(`Invalid template registry filename: ${file.name}`);
    const config = JSON.parse(fs.readFileSync(path.join(directory,file.name),'utf8'));
    validateTemplateConfig(name, config);
    if (!fs.statSync(path.join(compositionDir, 'templates', config.html)).isFile()) throw new Error(`Template HTML missing: ${config.html}`);
    registry[name] = Object.freeze({...config});
  }
  return Object.freeze(registry);
}

export function listDocuments(compositionDir, config) {
  if (!config || !getParser(config.parser).requiresDocument) return [];
  const root = path.join(compositionDir, 'documents');
  const directory = path.resolve(root, config.documents);
  const rootReal = fs.realpathSync(root);
  const dirReal = fs.realpathSync(directory);
  if (!dirReal.startsWith(rootReal + path.sep)) throw new Error('Document folder escapes composition/documents');
  return fs.readdirSync(directory, {withFileTypes:true})
    .filter(entry => entry.isFile() && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}\.md$/.test(entry.name))
    .map(entry => entry.name.slice(0,-3)).sort();
}

export function resolveDocument(compositionDir, config, requested = null) {
  if (requested !== null && (typeof requested !== 'string' || !ID.test(requested))) throw new Error('Invalid document identifier');
  if (!config || !getParser(config.parser).requiresDocument) {
    if (requested !== null) throw new Error('This template does not support documents');
    return null;
  }
  const allowed = listDocuments(compositionDir, config);
  const id = requested ?? config.defaultDocument;
  if (!allowed.includes(id)) throw new Error(`Unknown Markdown document: ${id}. Available: ${allowed.join(', ')}`);
  const directory = path.join(compositionDir, 'documents', config.documents);
  const filename = path.join(directory, `${id}.md`);
  if (!fs.statSync(filename).isFile()) throw new Error('Invalid document file');
  return {id, filename, markdown:fs.readFileSync(filename,'utf8')};
}
