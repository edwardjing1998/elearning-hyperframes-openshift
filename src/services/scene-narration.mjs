/** Scene-aligned narration derived from the same resolved document as the visual template. */
import {getParser} from '../loaders/parser-registry.mjs';

export const SCENE_GAP_SECONDS = 0.65;
export const TAIL_SECONDS = 1;
const MAX_SCENE_TEXT = 1200;

export function buildNarrationScenes({config, markdown}) {
  const parser = getParser(config.parser);
  const texts = config.narrationScenes ?? parser.narrate?.(markdown);
  if (!Array.isArray(texts) || !texts.length) throw new Error('Provide narrationScenes in the template configuration or explicit narration.text in the render request');
  return texts.map((text,i)=>{
    const trimmed=text.trim();
    if (!trimmed || trimmed.length>MAX_SCENE_TEXT) throw new Error(`Invalid narration in scene ${i+1}`);
    return {id:`scene-${i+1}`,text:trimmed};
  });
}

export function makeSceneTiming(durations,{gapSeconds=SCENE_GAP_SECONDS,tailSeconds=TAIL_SECONDS,minimumDuration=0}={}) {
  if (!Array.isArray(durations)||!durations.length||durations.some(d=>!Number.isFinite(d)||d<=0)) throw new Error('Scene durations must be positive');
  if (![gapSeconds,tailSeconds,minimumDuration].every(v=>Number.isFinite(v)&&v>=0)) throw new Error('Invalid timing options');
  const scenes=[];
  let cursor=0;
  durations.forEach((duration,i)=>{
    scenes.push({index:i,start:Number(cursor.toFixed(3)),duration:Number(duration.toFixed(3)),end:Number((cursor+duration).toFixed(3))});
    cursor+=duration+gapSeconds;
  });
  return {scenes,duration:Number(Math.max(minimumDuration,scenes.at(-1).end+tailSeconds).toFixed(3))};
}

export function injectSceneTiming(html,timing) {
  if (!html.includes('</head>')) throw new Error('Template head closing tag missing');
  if (!timing||!Array.isArray(timing.scenes)) throw new Error('Invalid scene timing');
  return html.replace('</head>',`<script>window.__sceneTiming=${JSON.stringify(timing).replace(/</g,'\\u003c')};</script></head>`);
}
