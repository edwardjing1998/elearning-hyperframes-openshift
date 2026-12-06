/** Read only trusted composition inputs from the configured private Blob container. */
import { validateTemplateConfig } from './document-registry.mjs';
import { getParser, compileComposition } from './parser-registry.mjs';

export const CONTENT_PREFIX = 'elearning-hyperframes-openshift/composition';
const MAX_BYTES = 2 * 1024 * 1024;
const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/;
// Output storage currently requires lowercase template IDs with hyphens.
const TEMPLATE_ID = /^[a-z0-9][a-z0-9-]{0,99}$/;
const TIMEOUT = 15000;
const MAX_LIST = 1000;
export class ContentError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
function checkedId(id, pattern = ID) {
  if (typeof id !== 'string' || !pattern.test(id)) throw new ContentError('Invalid content identifier');
  return id;
}
function storageError(err, relative) {
  if (err instanceof ContentError) return err;
  if (err?.statusCode === 404) return new ContentError(`Azure content not found: ${relative}`, 404);
  return new ContentError(`Unable to read Azure content: ${relative}. Check storage access and availability.`, 503);
}
export async function createAzureContentLoader({env = process.env, createServiceClient} = {}) {
  if (!env.AZURE_STORAGE_CONNECTION_STRING) throw new ContentError('Azure content storage is not configured', 503);
  const container = env.AZURE_STORAGE_CONTAINER || 'education';
  if (!/^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])?$/.test(container)) throw new ContentError('Invalid Azure content container configuration', 503);
  let client;
  try {
    const service = createServiceClient ? createServiceClient(env.AZURE_STORAGE_CONNECTION_STRING) :
      (await import('@azure/storage-blob')).BlobServiceClient.fromConnectionString(env.AZURE_STORAGE_CONNECTION_STRING, {retryOptions:{maxTries:2}});
    client = service.getContainerClient(container);
  } catch { throw new ContentError('Unable to initialize Azure content storage', 503); }
  async function read(relative) {
    const abortSignal = AbortSignal.timeout(TIMEOUT);
    let stream;
    try {
      const response = await client.getBlobClient(`${CONTENT_PREFIX}/${relative}`).download(0, undefined, {abortSignal});
      stream = response.readableStreamBody;
      if (!stream) throw new ContentError(`Empty Azure response: ${relative}`, 503);
      if (response.contentLength > MAX_BYTES) throw new ContentError(`Azure content exceeds 2 MiB: ${relative}`, 413);
      const chunks = []; let size = 0;
      for await (const chunk of stream) {
        const bytes = Buffer.from(chunk); size += bytes.length;
        if (size > MAX_BYTES) throw new ContentError(`Azure content exceeds 2 MiB: ${relative}`, 413);
        chunks.push(bytes);
      }
      if (!size) throw new ContentError(`Empty Azure content: ${relative}`);
      try { return new TextDecoder('utf-8', {fatal:true}).decode(Buffer.concat(chunks)); }
      catch { throw new ContentError(`Invalid UTF-8: ${relative}`); }
    } catch (err) { throw storageError(err, relative); }
    finally { stream?.destroy?.(); }
  }
  async function list(relative, extension, pattern) {
    const prefix = `${CONTENT_PREFIX}/${relative}/`;
    const result = []; let count = 0;
    try {
      for await (const blob of client.listBlobsFlat({prefix,abortSignal:AbortSignal.timeout(TIMEOUT)})) {
        if (++count > MAX_LIST) throw new ContentError(`Too many blobs under ${relative}; limit ${MAX_LIST}`, 413);
        const filename = blob.name.slice(prefix.length);
        if (blob.name.startsWith(prefix) && filename.endsWith(extension)) {
          const id = filename.slice(0,-extension.length);
          if (pattern.test(id)) result.push(id);
        }
      }
      return [...new Set(result)].sort();
    } catch (err) { throw storageError(err, relative); }
  }
  async function loadConfig(id) {
    checkedId(id, TEMPLATE_ID);
    const text = await read(`template-registry/${id}.json`);
    try { return validateTemplateConfig(id, JSON.parse(text)); }
    catch (err) { throw new ContentError(`Invalid Azure registry ${id}: ${err.message}`); }
  }
  async function listDocuments(config) {
    return getParser(config.parser).requiresDocument ? list(`documents/${config.documents}`, '.md', ID) : [];
  }
  async function listTemplates() {
    const ids = await list('template-registry', '.json', TEMPLATE_ID);
    // Return invalid configurations separately so one broken upload cannot hide valid templates.
    const templates = [], errors = [];
    for (const name of ids) {
      try {
        const config = await loadConfig(name);
        templates.push({name,type:config.type,parser:config.parser,renderer:config.renderer,default_document:config.defaultDocument??null,documents:await listDocuments(config)});
      } catch (err) {
        if (err.status === 503) throw err;
        errors.push({name,error:err.message});
      }
    }
    return {templates,errors,content_source:'azure'};
  }
  async function prepare(template, requested = null) {
    const config = await loadConfig(template);
    const requiresDocument = getParser(config.parser).requiresDocument;
    if (!requiresDocument && requested !== null) throw new ContentError('This template does not support documents');
    const documentId = requiresDocument ? checkedId(requested ?? config.defaultDocument) : null;
    const html = await read(`templates/${config.html}`);
    const document = requiresDocument ? {id:documentId,filename:`documents/${config.documents}/${documentId}.md`,markdown:await read(`documents/${config.documents}/${documentId}.md`)} : null;
    return {config, document, html:compileComposition(config,html,document)};
  }
  return {prepare,listTemplates};
}
