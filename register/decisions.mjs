import {buyer} from '../cloudmail/signals.mjs';

export const offer=/\b(?:we (?:sell|supply|export)|our (?:product catalog(?:ue)?|price list)|our (?:supplier )?directory|list your company|we are (?:a |an )?(?:supplier|exporter)|wir verkaufen|nous vendons)\b|我司(?:供应|主营)|厂家直销|欢迎询价|供应商名录/i;
export function sellerPitch(text){
  return offer.test(text)&&!buyer.test(text);
}

const excluded=new Set(['excluded','spam','supplier','editor']);

// Keep the mail's original evidence and the contact's edits separate. A decision
// on a single message must not silence later requests from the same buyer.
export function disposition(f,manual,folder){
  if(excluded.has(manual))return 'nonlead';
  if(!f)return 'pending';
  if(folder==='inbox'&&f.override)return f.override;
  if(excluded.has(f.stage))return 'nonlead';
  if(folder==='sent')return 'lead';
  if(f.triage)return f.triage.decision;
  if(!manual&&f.stage==='inquiry'&&sellerPitch(f.evidence||''))return 'nonlead';
  return (manual||f.stage)==='review'?'review':'lead';
}
