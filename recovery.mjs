import {REFERENCE,ROTATED,trialSpec} from './intent.mjs';
export const ANGLES=[145,REFERENCE,90];
export const TURNS=[0,...ANGLES.map(a=>Math.round(ROTATED-a))];
export const LIFT_CM=8.8;
export function auditPeaks(rows){
 const high=rows.filter(([,peak])=>peak>LIFT_CM);
 return {above:high.length,held:high.filter(([, ,result])=>result==='pickup').length};
}
export const predictionCopy={lift:'It will lift & hold',miss:'It will still miss'};
export function phaseFor({busy=false,row=null}={}){
 if(busy)return 'running';
 if(!row)return 'setup';
 if(row.warnings!==0||row.outcome==='numerical')return 'unscored';
 return row.outcome==='pickup'?'lift':'miss';
}
export function recoveryProgram({phase='setup',turn=0,prediction=null}={}){
 const model=turn?'model, ':'';
 const setup=`${turn?'model = ModelCall("AI forecast", '+turn+')\n':''}turn = ClothDial("Turn the cloth", ${TURNS.includes(turn)?turn:0})\ncall = OperatorPrediction("Your prediction", ${JSON.stringify(Object.hasOwn(predictionCopy,prediction)?prediction:'none')})\ngo = RetryPickup("Run my retry")`;
 if(phase==='running')return `root = RecoveryDesk([working])\nworking = RunningSolve("Running fresh physics", ${TURNS.includes(turn)?turn:0})`;
 if(phase==='lift')return 'root = RecoveryDesk([result, score, audit, hold, save, again])\naudit = HeightAudit("Would height alone fool you?")\nscore = CompareModel("Forecast vs. simulation")\nresult = OutcomePanel("Lift and hold")\nhold = HoldProbe("Inspect the hold")\nsave = EvidenceDownload("Download run evidence")\nagain = NewExperiment("Test another turn")';
 if(phase==='miss')return `root = RecoveryDesk([result, probe, turn, ${model}call, go])\nresult = OutcomePanel("Pickup not recovered")\nprobe = MissProbe("Inspect closest lift", "Try the next smaller turn")\n${setup}`;
 if(phase==='unscored')return `root = RecoveryDesk([result, turn, call, go])\nresult = OutcomePanel("Run not scored")\n${setup}`;
 return `root = RecoveryDesk([turn, ${model}call, go])\n${setup}`;
}
export const peakIndex=fs=>fs.reduce((m,f,i)=>f.height>fs[m].height?i:m,0);
export function matchFrame(frames,time){return frames.reduce((best,f)=>Math.abs(f.time-time)<Math.abs(best.time-time)?f:best,frames[0]);}
export function verifyPair(baseline,attempt){
 const a=baseline?.settings,b=attempt?.settings,x=baseline?.result,y=attempt?.result;
 // An outcome may end the rollout earlier. Step count is an output, not a matched input.
 return Boolean(a&&b&&x&&y&&Number.isInteger(x.seed)&&x.seed===y.seed&&x.mode===y.mode&&x.fault===y.fault&&a.red_angle_deg!==b.red_angle_deg&&['scene','layout','contact_disabled','material','red_xy','blue_xy','cloth_friction','floor_friction','requested'].every(k=>Object.hasOwn(a,k)&&Object.hasOwn(b,k)&&JSON.stringify(a[k])===JSON.stringify(b[k])));
}
export function plotDomain(a,b){
 const all=[...a,...b];return {start:all[0]?.time??0,end:Math.max(a.at(-1)?.time??0,b.at(-1)?.time??0),max:Math.max(18,...all.map(f=>f.height))};
}
// API validates exact angles server-side; this is never sourced from a model or free text.
export const angleFor=turn=>TURNS.indexOf(turn)>0?trialSpec({angle:ANGLES[TURNS.indexOf(turn)-1]}).angle:null;
