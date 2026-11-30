/** Trusted application capabilities, not educational subject categories. */
import {parseReviewMarkdown} from './markdown-loader.mjs';
import {parseSequenceDiagram, compileKafkaComposition} from './diagram-loader.mjs';

const parsers = new Map();
export function registerParser(name, capability) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/.test(name) || parsers.has(name)) throw new Error(`Invalid or duplicate parser: ${name}`);
  if (typeof capability?.requiresDocument !== 'boolean' || typeof capability.compile !== 'function') throw new Error('Invalid parser capability');
  parsers.set(name, Object.freeze({...capability}));
}
export function getParser(name) {
  const parser = parsers.get(name);
  if (!parser) throw new Error(`Unsupported parser: ${name}`);
  return parser;
}
function inject(html, value) {
  if (!html.includes('{{RENDER_DATA}}')) throw new Error('Template missing {{RENDER_DATA}}');
  const json = JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4,'0')}`);
  return html.replace('{{RENDER_DATA}}', () => json);
}
registerParser('none', {requiresDocument:false, compile:html=>html});
registerParser('markdown', {requiresDocument:true, compile:(html,markdown)=>inject(html,{markdown})});
registerParser('review', {requiresDocument:true, compile:(html,markdown)=>{
  const result = parseReviewMarkdown(markdown);
  if (result.diagramMarkdown) result.diagram = parseSequenceDiagram(result.diagramMarkdown);
  delete result.diagramMarkdown;
  return inject(html,result);
}, narrate:markdown=>{
  const data = parseReviewMarkdown(markdown);
  return [...data.findings.map(f=>`${f.title}. ${f.description}`), data.diagramMarkdown
    ? 'Review the related call sequence and check how the service and repository exchange values.'
    : 'Code review complete. Verify each finding against the surrounding code and the application contract.'];
}});
registerParser('sequence', {requiresDocument:true, compile:(html,markdown)=>inject(html,parseSequenceDiagram(markdown)),
  narrate:markdown=>parseSequenceDiagram(markdown).messages.map((m,i)=>`Step ${i+1}. ${m.label}.`)});
// Compatibility adapter for the existing fixed-layout three-message HTML template.
registerParser('kafka', {requiresDocument:true, compile:compileKafkaComposition,
  narrate:markdown=>{
    const {messages}=parseSequenceDiagram(markdown);
    if(messages.length!==3) throw new Error('Legacy Kafka animation needs exactly three messages');
    return ['The producer prepares an event that represents a business change.',
      `The producer publishes the event. ${messages[0].label}.`,
      `The consumer receives and processes the event. ${messages[1].label}.`,
      `The flow finishes. ${messages[2].label}. Acknowledgment behavior depends on the consumer design.`];
  }});
export function compileComposition(config, html, document) {
  const parser=getParser(config.parser);
  if(parser.requiresDocument && typeof document?.markdown !== 'string') throw new Error('Markdown document required');
  return parser.compile(html,document?.markdown);
}
