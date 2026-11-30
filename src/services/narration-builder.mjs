// Generate a concise optional narration from the same resolved document used for visuals.
import {buildNarrationScenes} from './scene-narration.mjs';

export const MAX_NARRATION_LENGTH = 600;
export function makeNarration({config,markdown}) {
  return buildNarrationScenes({config,markdown}).map(scene=>scene.text).join(' ').slice(0,MAX_NARRATION_LENGTH);
}
export function validateNarrationRequest(value) {
  if (value === undefined) return {enabled:false};
  if (!value||typeof value!=='object'||Array.isArray(value)) throw new Error('narration must be an object');
  if (typeof value.enabled!=='boolean') throw new Error('narration.enabled must be a boolean');
  if (!value.enabled) return {enabled:false};
  if (value.provider!==undefined&&value.provider!=='azure') throw new Error('Only Azure narration is supported');
  if (value.text!==undefined&&(typeof value.text!=='string'||!value.text.trim()||value.text.length>MAX_NARRATION_LENGTH)) throw new Error(`narration.text must be a non-empty string up to ${MAX_NARRATION_LENGTH} chars`);
  return {enabled:true,text:value.text?.trim()};
}
