export const REFERENCE=121.71566761482687;
export const ROTATED=REFERENCE+45;
export const PROMPTS={pair:'Run an A/B test of cloth yaw',selection:'Run an A/B test with and without the red target',inspect:'Inspect the failed pinch',edit:'Compare the pickup after rotating back 45°',target:'Predict what happens with only the blue decoy'};
const validAngle=x=>typeof x==='number'&&Number.isFinite(x)&&x>=-180&&x<=180;
export const LAYOUTS={red:'Red target only',blue:'Blue decoy only',both:'Red + blue cloths'};
export function trialSpec(raw){
 if(!raw||Object.getPrototypeOf(raw)!==Object.prototype||Object.keys(raw).some(k=>!['angle','contact','layout'].includes(k))||!validAngle(raw.angle))throw Error('Enter a cloth angle between −180° and +180°.');
 const {angle,contact=true,layout='red'}=raw;
 if(typeof contact!=='boolean')throw Error('Contact must be on or off.');
 if(!Object.hasOwn(LAYOUTS,layout))throw Error('Choose a supported cloth layout.');
 return {angle,contact,layout};
}
const build=(view,angle,layout,focus,code)=>({view,angle,layout,focus,code});
const INSPECT='root = Inspector([probe])\nprobe = ContactProbe("Contact evidence")';
const EDIT='root = Inspector([angle, solve, runs])\nangle = AngleEdit("Cloth orientation")\nsolve = Execute("Run new trial")\nruns = TakeLedger("Run comparison")';
const TARGET='root = Inspector([choices, forecast, solve, runs])\nchoices = SelectionTest("Cloth arrangement")\nforecast = SelectionForecast("Prediction before physics")\nsolve = Execute("Run selection test")\nruns = TakeLedger("Run comparison")';
export const DEFAULT_PLAN=build('inspect',ROTATED,'red','peak',INSPECT);
export const STUDIES={yaw:{name:'Cloth rotation',question:'Can turning the cloth change the lift?',baseline:'Original angle',variant:'Edited angle',predictions:['Only B lifts','Both lift','Neither lifts','Only A lifts']},selection:{name:'Target presence',question:'Will RX1 leave the blue cloth alone?',baseline:'Blue only',variant:'Add red cloth',predictions:['Wait in A, reach in B','Reach in both','Wait in both','Reach in A, wait in B']}};
export const studyCode=(kind,complete=false)=>`root = Inspector([${complete?'runs, setup, forecast, solve':'setup, forecast, solve, runs'}])\nsetup = ${kind==='yaw'?'YawProtocol':'TargetProtocol'}("${STUDIES[kind].name}")\nforecast = OperatorCall("Your prediction")\nsolve = PairExecute("Run both trials")\nruns = PairEvidence("Experiment results")`;
export const studyPlan=(kind='yaw',angle=REFERENCE)=>({...build('pair',angle,kind==='yaw'?'red':'both','peak',studyCode(kind)),kind});
export function studySpec(raw){
 if(!raw||Object.getPrototypeOf(raw)!==Object.prototype||Object.keys(raw).some(k=>!['kind','angle','prediction'].includes(k))||!Object.hasOwn(STUDIES,raw.kind))throw Error('Choose a supported A/B experiment.');
 const {kind,prediction}=raw;
 if(!STUDIES[kind].predictions.includes(prediction))throw Error('Choose a prediction before running.');
 if(kind==='selection'&&raw.angle!==undefined)throw Error('Target presence changes only the red cloth’s presence.');
 const angle=kind==='selection'?REFERENCE:raw.angle;
 if(!validAngle(angle)||kind==='yaw'&&angle===ROTATED)throw Error('Set a different angle between −180° and +180°.');
 return {kind,prediction,takes:kind==='yaw'?[trialSpec({angle:ROTATED}),trialSpec({angle})]:[trialSpec({angle,layout:'blue'}),trialSpec({angle,layout:'both'})]};
}
export function observed(kind,a,b){
 if(!a||!b||[a,b].some(r=>r.warnings!==0||r.outcome==='numerical'))return null;
 if(kind==='yaw')return STUDIES.yaw.predictions[b.outcome==='pickup'?(a.outcome==='pickup'?1:0):(a.outcome==='pickup'?3:2)];
 return STUDIES.selection.predictions[b.reach?(a.reach?1:0):(a.reach?3:2)];
}
export function compose(question){
 if(typeof question!=='string'||!question.trim()||question.length>200)throw Error('Enter a short question (200 characters max).');
 const q=question.toLowerCase().replaceAll('−','-');
 if(/\b(hardware|serial|firmware|actuate|motor|servo|real robot)\b/.test(q))throw Error('Only simulated cloth trials are supported.');
 if(/\b(a\s*[/–-]\s*b|both trials|matched|paired?)\b/.test(q)){
  if(/\b(decoy|blue|red target|presence|absen\w*|selection)\b/.test(q))return studyPlan('selection');
  const values=[...q.matchAll(/([+-]?\d+(?:\.\d+)?)\s*(?:°|deg(?:rees?)?\b)/g)];
  if(values.length>1)throw Error('Give one angle for B.');
  let angle=values.length?Number(values[0][1]):REFERENCE;
  if(values.length&&/\bback\b/.test(q))angle=ROTATED-Math.abs(angle);
  else if(values.length&&/\bby\b/.test(q))angle+=ROTATED;
  if(!validAngle(angle)||angle===ROTATED)throw Error('Set a different angle between −180° and +180°.');
  return studyPlan('yaw',angle);
 }
 if(/\b(predict\w*|decoy|both cloths|target selection|blue cloth|target absent|red only)\b/.test(q)){
  const layout=/\b(both|two|red and blue|with a decoy)\b/.test(q)?'both':/\b(blue|decoy only|absent|no red)\b/.test(q)?'blue':'red';
  return build('target',REFERENCE,layout,'peak',TARGET);
 }
 if(/\b(edit|chang\w*|rotat\w*|turn|angle|rerun|re-run|compar\w*|try|new trial)\b/.test(q)){
  const values=[...q.matchAll(/([+-]?\d+(?:\.\d+)?)\s*(?:°|deg(?:rees?)?\b)/g)];
  if(values.length>1)throw Error('Give one draft angle or one rotation.');
  let angle=REFERENCE;
  if(values.length){const n=Number(values[0][1]);angle=/\bback\b/.test(q)?(Math.abs(n)===45?REFERENCE:ROTATED-Math.abs(n)):/\bby\b/.test(q)?ROTATED+n:n;}
  if(!validAngle(angle))throw Error('The resulting angle must be between −180° and +180°.');
  return build('edit',angle,'red','peak',EDIT);
 }
 if(/\b(why|fail\w*|inspect|diagnos\w*|timeline|scrub|contact|replay|slip|pinch)\b/.test(q))return {...DEFAULT_PLAN,focus:/\b(first|touch|approach)\b/.test(q)?'start':/\b(end|last|finish)\b/.test(q)?'end':'peak'};
 throw Error('Try an angle comparison or ask about a blue decoy.');
}
