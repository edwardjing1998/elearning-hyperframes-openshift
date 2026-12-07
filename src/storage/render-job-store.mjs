/** Durable metadata for the existing /api/render and /api/jobs endpoints. */
import { pipeline } from 'node:stream/promises';
import { validateStorageConfig, videoBlobName } from './azure-blob-storage.mjs';

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TEMPLATE = /^[a-z0-9][a-z0-9-]{0,99}$/;
const missing = e => e?.statusCode === 404 && ['BlobNotFound','ContainerNotFound'].includes(e.code);

export async function createRenderJobStore({ env = process.env, containerClient } = {}) {
  const config = validateStorageConfig(env);
  if (!config) return null;
  const container = containerClient || (await import('@azure/storage-blob')).BlobServiceClient
    .fromConnectionString(config.connectionString).getContainerClient(config.container);
  const index = id => {
    if (!ID.test(id)) throw new Error('Invalid job ID');
    return container.getBlockBlobClient(`${config.prefix}/render-job-index/${id}.json`);
  };
  const storage = (template, id) => ({ provider:'azure_blob', container:config.container,
    blob_name:videoBlobName({prefix:config.prefix,template,jobId:id}) });
  const save = async record => {
    if (!TEMPLATE.test(record.template) || !ID.test(record.job_id)) throw new Error('Invalid job metadata');
    // Persist only the public status fields, never prepared HTML, narration text or credentials.
    const safe = { job_id:record.job_id, template:record.template, document:record.document ?? null,
      narration_enabled:record.narration_enabled ?? null, content_source:record.content_source ?? null,
      status:record.status, created_at:record.created_at ?? null, finished_at:record.finished_at ?? null,
      error:record.error ? 'Render failed or interrupted; inspect renderer logs' : null,
      storage:record.status==='completed' ? storage(record.template,record.job_id) : null,
      download_url:record.status==='completed' ? `/api/jobs/${record.job_id}/download` : null };
    await container.createIfNotExists();
    await index(record.job_id).uploadData(Buffer.from(JSON.stringify(safe,null,2)),{
      blobHTTPHeaders:{blobContentType:'application/json'} });
    return safe;
  };
  async function read(id) {
    try { return JSON.parse((await index(id).downloadToBuffer()).toString('utf8')); }
    catch(e) { if(missing(e)) return null; throw e; }
  }
  async function properties(name) {
    try { return await container.getBlobClient(name).getProperties(); }
    catch(e) { if(missing(e)) return null; throw e; }
  }
  async function find(id) {
    if (!ID.test(id)) return null;
    let record = await read(id);
    if (record && (record.job_id!==id || !TEMPLATE.test(record.template))) throw new Error('Invalid stored job metadata');
    if (record?.status==='completed') return record;
    // A final MP4 can survive a crash between upload and metadata commit.
    if (record) {
      const output = storage(record.template,id);
      const props = await properties(output.blob_name);
      if (props?.contentLength > 0) return save({...record,status:'completed',finished_at:props.lastModified?.toISOString() || null,error:null});
      if (['queued','running'].includes(record.status)) {
        // Only called on a cache miss: single-replica Recreate deployment, no worker owns this job.
        return save({...record,status:'failed',finished_at:new Date().toISOString(),error:'Interrupted'});
      }
      return record;
    }
    // Legacy jobs have no index. Match exactly prefix/template/UUID/final.mp4.
    const prefix = `${config.prefix}/`;
    let found;
    try {
      for await (const item of container.listBlobsFlat({prefix})) {
        const parts = item.name.slice(prefix.length).split('/');
        if(parts.length!==3 || !TEMPLATE.test(parts[0]) || parts[1]!==id || parts[2]!=='final.mp4' ||
           ['agentic-capture','recording-narrated','render-job-index'].includes(parts[0]) || !(item.properties.contentLength>0)) continue;
        if(found) throw new Error('Ambiguous historical job ID');
        found={template:parts[0],date:item.properties.lastModified?.toISOString() || null};
      }
    } catch(e) { if(missing(e)) return null; throw e; }
    if(!found) return null;
    return save({job_id:id,template:found.template,status:'completed',finished_at:found.date});
  }
  async function stream(req,res,record) {
    const blob = container.getBlobClient(storage(record.template,record.job_id).blob_name);
    const props = await blob.getProperties();
    const size = props.contentLength;
    if(!Number.isSafeInteger(size)||size<=0) throw new Error('Invalid MP4 size');
    const range = req.headers.range;
    let start=0,end=size-1;
    if(range) {
      const m=/^bytes=(\d*)-(\d*)$/.exec(range);
      if(m && (m[1]||m[2])) {
        if(!m[1]) start=Math.max(0,size-Number(m[2]));
        else { start=Number(m[1]); if(m[2]) end=Math.min(end,Number(m[2])); }
      }
      if(!m||(!m[1]&&!m[2])||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start>=size||end<start) {
        res.writeHead(416,{'content-range':`bytes */${size}`,'accept-ranges':'bytes'});res.end();return;
      }
    }
    const length=end-start+1;
    const controller=new AbortController();
    const cancel=()=>controller.abort();
    res.once('close',cancel);
    try {
      const result=await blob.download(start,length,{abortSignal:controller.signal,conditions:props.etag?{ifMatch:props.etag}:undefined});
      if(!result.readableStreamBody) throw new Error('Missing MP4 stream');
      res.writeHead(range?206:200,{'content-type':'video/mp4','content-length':length,'accept-ranges':'bytes',
        'cache-control':'no-store','x-content-type-options':'nosniff',
        'content-disposition':`attachment; filename="code-review-${record.job_id}.mp4"`,
        ...(range?{'content-range':`bytes ${start}-${end}/${size}`}:{})});
      await pipeline(result.readableStreamBody,res);
    } finally {res.removeListener('close',cancel);}
  }
  return {save,find,stream};
}
