import React,{createContext,useContext,useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Renderer,createLibrary,defineComponent} from '@openuidev/react-lang';
import {z} from 'zod';
import {LAYOUTS,PROMPTS,REFERENCE,ROTATED,STUDIES,observed,studyCode,studyPlan,studySpec} from './intent.mjs';
import './rig.css';
import './study.css';
import ChallengePage from './challenge.jsx';

const Context=createContext(null);
const useRig=()=>useContext(Context);
const component=(name,description,render)=>defineComponent({name,description,props:z.object({label:z.string()}),component:render});
const symbols={cube:'M8 1.6l6 3.2v6.4l-6 3.2-6-3.2V4.8zM2 4.8 8 8l6-3.2M8 8v6.4',chevron:'m6 3 4 5-4 5',down:'m3 6 5 4 5-4',camera:'M2 4h9v8H2zM11 7l3-2v6l-3-2',hand:'M4 8V4a1 1 0 0 1 2 0v3-4a1 1 0 0 1 2 0v4-3a1 1 0 0 1 2 0v4-2a1 1 0 0 1 2 0v4a4 4 0 0 1-4 4h-.5c-1.3 0-2-.5-3-1.7L2.3 9.7a1.1 1.1 0 0 1 1.6-1.4L5 9.4',split:'M2 3h12v10H2zM8 3v10',fit:'M6 2H2v4m8-4h4v4m0 4v4h-4m-4 0H2v-4',play:'m5 3 8 5-8 5z',pause:'M6 3v10m4-10v10',rew:'M3 3v10m9-10-7 5 7 5z',prev:'m10 4-5 4 5 4',next:'m6 4 5 4-5 4',target:'M8 1v4m0 6v4M1 8h4m6 0h4m-5 0a2 2 0 1 1-4 0 2 2 0 0 1 4 0',look:'M1 8s2.4-4.2 7-4.2S15 8 15 8s-2.4 4.2-7 4.2S1 8 1 8zM9.8 8a1.8 1.8 0 1 1-3.6 0 1.8 1.8 0 0 1 3.6 0',grid:'M2 2h12v12H2zM6 2v12m4-12v12M2 6h12M2 10h12',wave:'M1 11h3l2-6 3 8 3-10 2 8h1',terminal:'m3 4 4 4-4 4m5 0h5',arrow:'M2 8h11m-4-4 4 4-4 4',code:'m5 4-4 4 4 4m6-8 4 4-4 4M9 2 7 14',cloth:'M2 3h12v7l-3 3H2zM11 13V9h3',joint:'M3 3h4v4H3zM9 9h4v4H9zM7 7l2 2',layer:'M1 6l7-4 7 4-7 4zM1 9l7 4 7-4',lock:'M5 7V5a3 3 0 0 1 6 0v2M3 7h10v7H3z'};
function Icon({name,size=15}){return <svg width={size} height={size} viewBox="0 0 16 16" fill={name==='play'?'currentColor':'none'} stroke="currentColor" strokeWidth="1.12" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={symbols[name]}/></svg>}
const secs=n=>(n??0).toFixed(3);
const peak=run=>run?.result?.result?.target_peak_m*100;
const outcome=run=>({pickup:'Pickup',no_lift:'No lift',correct_abstain:'Correct abstention',lost_cloth:'Lost cloth'})[run?.result?.result?.outcome]??run?.result?.result?.outcome?.replaceAll('_',' ')??'—';
const quality=run=>run?.result?.result?.success?'positive':run?.result?'negative':'';
const selectionName=n=>n===0?'Red cloth':n===1?'Blue cloth':'None';
const stageName=s=>({navigate:'Navigate',scan:'Scan',dock:'Dock',reach:'Reach / lift',abstain:'Abstain',dock_timeout:'Dock timeout'})[s]??s??'—';
const mark=(frames,focus='peak')=>!frames?.length?0:focus==='start'?0:focus==='end'?frames.length-1:frames.findIndex(f=>f.height===Math.max(...frames.map(v=>v.height)));
const near=(frames,t)=>frames.reduce((best,f,i)=>Math.abs(f.time-t)<Math.abs(frames[best].time-t)?i:best,0);
const angleOK=s=>s!==''&&Number.isFinite(+s)&&+s>=-180&&+s<=180;
const sceneName=run=>({target_only:'Red target only',two_cloths:'Red + blue cloths',decoy_only:'Blue decoy only'})[run?.result?.settings?.layout]??LAYOUTS[run?.spec?.layout]??'—';

const centimeters=run=>Number.isFinite(peak(run))&&run.spec?.layout!=='blue'?`${peak(run).toFixed(2)} cm`:'—';
const reportOf=run=>run?.state==='completed'?run.result.result:null;
const matchDraft=(pair,kind,draft,prediction)=>Boolean(pair&&pair.spec.kind===kind&&pair.spec.prediction===prediction&&(kind!=='yaw'||pair.spec.takes[1].angle===Number(draft.angle)));
// JPEG base64 itself begins with /9j/. Only bundled asset paths are URLs.
const encodeFrame=(v)=>v?.startsWith('/capture/')?origin+v:v?`data:image/jpeg;base64,${v}`:'';

function Section({children,title,after}){return <section className="ins-section"><header><strong>{title}</strong>{after}</header>{children}</section>}
function Fields({rows}){return <dl className="fields">{rows.map(([key,v])=><div key={key}><dt>{key}</dt><dd>{v??'—'}</dd></div>)}</dl>}
function BenchNote({children}){return <p className="bench-note">{children}</p>}
function Outcome({run}){return <span className={`outcome ${quality(run)}`}><i/>{outcome(run)}</span>}
function Important({run}){return <div className="important"><div className="label">PEAK CLEARANCE</div><strong data-testid="peak">{Number.isFinite(peak(run))?peak(run).toFixed(3):'—'} <span>cm</span></strong><Outcome run={run}/></div>}
function Action({children,onClick,disabled,className='',icon='arrow'}){return <button type="button" className={`action ${className}`} onClick={onClick} disabled={disabled}>{children}<Icon name={icon}/></button>}
const ContactProbe=component('ContactProbe','Read-only contact evidence from the selected take.',({props})=>{
 const {active,frame,seek,setCamera,busy}=useRig(), r=active?.state==='completed'?active.result?.result:null;
 const first=active?.frames?.findIndex(f=>f.opposed);
 return <><Section title={props.label} after={<span className="micro">TAKE SUMMARY</span>}><Important run={active}/>
  <Fields rows={[["Pad contact steps",r?.target_contact_steps],["Bilateral steps",r?.target_bilateral_steps],["Best verified pinch",r?`${r.pinch_s.toFixed(3)} s`:'—'],["Solver warnings",r?.warnings]]}/>
  <BenchNote>{r?.outcome==='no_lift'?'The pads touched the red cloth, but it never met the 8.8 cm lift threshold.':r?.outcome==='pickup'?'The take met the Workbench lift-and-hold criterion. Peak alone does not establish a verified pinch.':'Contact data is read from the take, not inferred from the image.'}</BenchNote></Section>
 <Section title="At playhead"><Fields rows={[["Phase",stageName(frame?.stage)],["Opposing contact",frame?(frame.opposed?'Present':'None detected'):'—'],["Peak so far",frame?`${frame.height.toFixed(3)} cm`:'—'],["Cloth yaw",active?.result?`${active.result.settings.red_angle_deg.toFixed(2)}°`:'—']]}/>
  <div className="inline-actions"><button onClick={()=>seek(mark(active?.frames))} disabled={!r||busy}><Icon name="target"/> Jump to peak</button><button onClick={()=>{seek(mark(active?.frames));setCamera('hand');}} disabled={!r||busy}><Icon name="hand"/> Inspect hand</button>{first>=0&&<button onClick={()=>seek(first)} disabled={busy}><Icon name="wave"/> Contact</button>}</div>
 </Section></>
});
const AngleEdit=component('AngleEdit','Edit the red cloth’s initial angle only. Draft is not the recording.',({props})=>{
 const {draft,setDraft,busy}=useRig(), x=Number(draft.angle), ok=angleOK(draft.angle);
 return <Section title={props.label} after={<span className="micro tone">DRAFT</span>}>
   <div className="numberline"><label htmlFor="angle">Red cloth yaw</label><div><input id="angle" aria-label="Cloth angle" type="number" min={-180} max={180} step="any" value={draft.angle} disabled={busy} onChange={e=>setDraft({...draft,angle:e.target.value})}/><span>°</span></div></div>
   <div className="angle-range"><input type="range" min="-180" max="180" step=".1" aria-label="Adjust cloth angle" value={ok?x:0} disabled={busy} onChange={e=>setDraft({...draft,angle:e.target.value})}/><span>−180°</span><span>+180°</span></div>
   <div className="inline-actions"><button disabled={busy} onClick={()=>setDraft({...draft,angle:String(REFERENCE)})}>Reference</button><button disabled={busy} onClick={()=>setDraft({...draft,angle:String(ROTATED)})}>Failed angle</button></div>
   <BenchNote>{ok?'Only yaw changes. Position, cotton and grip contact stay fixed.':'Enter a number between −180 and +180.'}</BenchNote></Section>;
});
const SelectionTest=component('SelectionTest','Set a new cloth arrangement while retaining the red-only request.',({props})=>{
 const {draft,setDraft,busy}=useRig();
 return <Section title={props.label} after={<span className="micro tone">DRAFT</span>}><div className="arrangements" role="group" aria-label="Cloth arrangement">{Object.entries(LAYOUTS).map(([value,label])=><button key={value} aria-pressed={draft.layout===value} disabled={busy} onClick={()=>setDraft({...draft,layout:value})}><span className={`swatch ${value}`}/>{label}{draft.layout===value&&<Icon name="chevron"/>}</button>)}</div><Fields rows={[["Requested",'Red cloth'],["Red yaw if present",`${REFERENCE.toFixed(2)}°`]]}/></Section>
});
const SelectionForecast=component('SelectionForecast','Compare a scene-based prediction to actual selection and lift.',({props})=>{
 const {draft,trial}=useRig(), good=trial?.spec?.layout===draft.layout&&trial?.state==='completed';
 const expected=draft.layout==='blue'?'Abstain':'Select red';
 return <Section title={props.label}><Fields rows={[["Expected",expected],["Observed",good?(trial.result.result.reach?`Selected ${selectionName(trial.result.result.selected).toLowerCase()}`:outcome(trial)):'Not run for draft']]}/><BenchNote>{draft.layout==='blue'?'Red is absent. The guard should leave the blue cloth alone.':'Red is present. Selection does not guarantee a pickup.'}</BenchNote></Section>;
});
const Execute=component('Execute','Start a new simulation, never a hardware command, using the bounded draft.',({props})=>{
 const {busy,draft,start,trial}=useRig();
 return <div className="dispatch"><Action className="gold" icon="play" onClick={start} disabled={busy||!angleOK(draft.angle)}>{busy?'Solving in MuJoCo…':props.label}</Action>{busy&&<div role="status" className="run-progress">{trial?.frames.length||0} captured frames</div>}</div>
});
const TakeLedger=component('TakeLedger','Select takes and compare actual solver results and aligned recordings.',({props})=>{
 const {recorded,trial,take,select,compare,setCompare}=useRig();
 const comparable=trial?.state==='completed'&&trial.spec.layout==='red';
 const gain=peak(trial)-peak(recorded);
 return <Section title={props.label} after={comparable&&<span className="mono tone">{gain>=0?'+':''}{gain.toFixed(3)} cm</span>}>
 <div className="ledger">{[[recorded,'A','Reference capture'],[trial,'B','Fresh trial']].map(([run,k,label])=><button key={k} className="take" disabled={!run?.frames.length} aria-pressed={k===take} onClick={()=>select(k)}><b>{k}</b><span><strong>{label}</strong><small>{run?.result?(run.spec?.layout&&run.spec.layout!=='red'?sceneName(run):`${run.result.settings.red_angle_deg.toFixed(2)}°`):(run?.state==='running'?'Solving…':'No take yet')}</small></span><span className="take-metric"><strong className={quality(run)}>{outcome(run)}</strong><small>{Number.isFinite(peak(run))?`${peak(run).toFixed(3)} cm`:'—'}</small></span></button>)}</div>
 <div className="inline-actions"><button disabled={trial?.state!=='completed'} aria-pressed={compare} onClick={()=>setCompare(!compare)}><Icon name="split"/>{compare?'End comparison':'Compare A / B'}</button></div>
 {!comparable&&trial?.state==='completed'&&<BenchNote>A is the recorded angle miss, not a matched selection control.</BenchNote>}
 {trial?.state==='completed'&&<BenchNote>{trial.result.result.steps.toLocaleString('en-US')} solver steps · {trial.done.seconds.toFixed(1)} s wall · {trial.result.result.warnings} warnings</BenchNote>}</Section>
});
const YawProtocol=component('YawProtocol','Edit only the red cloth yaw in take B.',({props})=>{
 const {draft,setDraft,busy}=useRig();
 return <Section title={props.label} after={<span className="micro">01 / SETUP</span>}><Fields rows={[["A · Original",`${ROTATED.toFixed(2)}°`],["Same in A and B",'Position, grip, material']]}/>
  <div className="numberline"><label htmlFor="pair-yaw">B · Cloth yaw</label><div><input id="pair-yaw" aria-label="B cloth yaw" type="number" min={-180} max={180} step="any" value={draft.angle} disabled={busy} onChange={e=>setDraft({...draft,angle:e.target.value})}/><span>°</span></div></div>
  <div className="inline-actions pair-presets"><button onClick={()=>setDraft({...draft,angle:String(REFERENCE)})} disabled={busy}>−45° from A</button><button onClick={()=>setDraft({...draft,angle:'90'})} disabled={busy}>Set B to 90°</button></div>
 </Section>;
});
const TargetProtocol=component('TargetProtocol','Set up a red-absent control and red-present comparison.',({props})=><Section title={props.label} after={<span className="micro">01 / SETUP</span>}>
 <Fields rows={[["Request",'“Pick up the red cloth”'],["A",'Blue cloth only'],["B",'Same blue cloth + red'],["Fixed",'Controller and grip']]}/>
</Section>);
const OperatorCall=component('OperatorCall','Record the operator prediction before either solver run.',({props})=>{
 const {plan,prediction,setPrediction,busy}=useRig();
 return <Section title={props.label} after={<span className="micro">02 / PREDICT</span>}><div className="predict-group" role="group" aria-label="Your prediction">{STUDIES[plan.kind].predictions.map(value=><button key={value} aria-pressed={value===prediction} disabled={busy} onClick={()=>setPrediction(value)}><span/>{value}</button>)}</div></Section>;
});
const PairExecute=component('PairExecute','Run the immutable matched pair in the local MuJoCo solver.',({props})=>{
 const {plan,prediction,draft,busy,startPair,pair}=useRig();
 const invalid=plan.kind==='yaw'&&(!angleOK(draft.angle)||Number(draft.angle)===ROTATED);
 return <div className="dispatch pair-dispatch"><Action className="gold" icon="play" onClick={startPair} disabled={!prediction||invalid||busy}>{busy?'Running in MuJoCo…':props.label}</Action>{!busy&&pair?.state!=='completed'&&<BenchNote>{invalid?'Choose a different yaw from −180° to +180°.':!prediction?'Pick your prediction to unlock the run.':'Two fresh runs on the demo server. Allow about 1–2 minutes.'}</BenchNote>}</div>;
});
const PairEvidence=component('PairEvidence','Compare solver observations, replay the result and export its record.',({props})=>{
 const {pair,pairFresh,jumpPair,setCamera,downloadPair,busy}=useRig(), done=pair?.state==='completed';
 if(!pair)return null;
 const a=reportOf(pair.runs[0]),b=reportOf(pair.runs[1]),result=done?observed(pair.spec.kind,a,b):null;
 return <Section title={props.label} after={<span className="micro">03 / OBSERVE</span>}>
   {done?<><Fields rows={[["Predicted",pair.spec.prediction],["Observed",result??'Inconclusive'],["Prediction",result?(result===pair.spec.prediction?'Matches':'Does not match'):'Not scored'],["A → B peak",`${centimeters(pair.runs[0])} → ${centimeters(pair.runs[1])}`],["B force-verified pinch",b?.verified_pinch?'Met':'Not met']]}/>
   {!pairFresh&&<BenchNote>You edited the draft. The viewport still shows the last run’s settings.</BenchNote>}
   <div className="inline-actions"><button onClick={()=>{jumpPair('peak');setCamera('hand');}} disabled={busy}><Icon name="hand"/> Inspect peak</button><button onClick={()=>jumpPair('decision')} disabled={busy||!b?.reach}>Decision point</button><button onClick={downloadPair}><Icon name="code"/> Export record</button></div></>:
    <div className="solve-progress" role="status">{pair.runs.map((run,i)=><div key={i}><b>{i?'B':'A'}</b><span>{run.state==='completed'?'Complete':run.state==='queued'?'Queued':run.state==='failed'?'Failed':'Capturing'}</span><small>{run.frames.length} frames</small></div>)}</div>}
 </Section>;
});
const controls=[ContactProbe,AngleEdit,SelectionTest,SelectionForecast,Execute,TakeLedger,YawProtocol,TargetProtocol,OperatorCall,PairExecute,PairEvidence];
const Inspector=defineComponent({name:'Inspector',description:'Compose sections of the Inspector alongside the fixed simulation viewport.',props:z.object({items:z.array(z.union(controls.map(x=>x.ref)))}),component:({props,renderNode})=><>{renderNode(props.items)}</>});
const library=createLibrary({root:'Inspector',components:[Inspector,...controls]});

const nodes=[['RigLab','Scene','layer',0],['RX1','Assembly','cube',1],['UpperBody','22 axes','joint',2],['RightHand','Grip proxy','hand',2],['MobileBase','Planar','cube',2],['Bench_01','Static','cube',1],['RedCloth','Flex','cloth',1],['BlueCloth','Optional','cloth',1],['Ground','Static','grid',1]];
function Stage(){
 const {item,setItem,setProperty,active}=useRig();
 const [expanded,setExpanded]=useState(true);
 const layout=active?.result?.settings.layout??({red:'target_only',both:'two_cloths',blue:'decoy_only'})[active?.spec?.layout]??'target_only';
 return <aside className="stage" aria-label="Stage"><div className="paneltitle"><Icon name="layer"/><strong>Stage</strong><span>SCENE</span></div>
 <div className="stage-file"><Icon name="cube"/><div>lift_example<small>RX1 / Cloth pickup</small></div></div>
 <div className="tree" aria-label="Scene objects">{nodes.filter(([, , ,level])=>expanded||level!==2).map(([name,type,glyph,depth])=>{
  const absent=(name==='BlueCloth'&&layout==='target_only')||(name==='RedCloth'&&layout==='decoy_only');
  return <div className={`tree-row ${name===item?'selected':''} ${absent?'absent':''}`} style={{'--depth':depth}} key={name}>
   {name==='RX1'?<button className="fold" aria-expanded={expanded} aria-label="Toggle RX1 hierarchy" onClick={()=>setExpanded(!expanded)}><Icon name={expanded?'down':'chevron'} size={11}/></button>:<span className="fold">{!depth&&<Icon name="down" size={11}/>}</span>}
   <button className="node" aria-pressed={name===item} onClick={()=>{setItem(name);setProperty(true);}}><span className={`node-icon ${name==='RedCloth'?'red':name==='BlueCloth'?'blue':''}`}><Icon name={glyph} size={13}/></span><span>{name}</span>{absent?<small>off</small>:null}</button></div>
 })}</div>
 <div className="stage-foot"><div><Icon name="lock"/> Simulation only</div><small>No robot connected</small></div></aside>
}
function Properties(){
 const {item,frame,active}=useRig(), s=active?.result?.settings;
 const coord=x=>x?x.map(v=>v.toFixed(3)).join(' / '):'—';
 const data={RigLab:[['Case','Lift example · 1241'],['Solver','MuJoCo'],['Step','4 ms']],RX1:[['Source','Red Rabbit Robotics'],['Visuals','Official derived meshes'],['Physics','Workbench proxies']],UpperBody:[['Axes','22'],['Control','Scripted tracking']],RightHand:[['Display','RX1 hand mesh'],['Grip contact','Two simulated pads'],['Tool XYZ · m',coord(frame?.tool)]],MobileBase:[['Model','Planar proxy'],['X / Y / yaw',coord(frame?.base)]],Bench_01:[['Physics','Static collision fixture'],['Appearance','Display-only trim']],RedCloth:[['Material',s?.material],['XY · m',coord(s?.red_xy)],['Yaw',s?`${s.red_angle_deg.toFixed(2)}°`:'—'],['Present',s?s.layout==='decoy_only'?'No':'Yes':'—']],BlueCloth:[['Role','Selection decoy'],['Present',s?s.layout==='target_only'?'No':'Yes':'—']],Ground:[['Friction',s?.floor_friction],['Grid','Render only']]};
 return <Section title={item}><Fields rows={data[item]??[]}/><BenchNote>Values are read from the current capture. Selecting a stage object does not edit physics.</BenchNote></Section>
}
function Axes(){return <svg className="axes" viewBox="0 0 70 64" aria-label="World axis convention" role="img"><g fill="none" strokeWidth="1.55"><path stroke="#ea7868" d="M30 44L56 53"/><path stroke="#9fc576" d="M30 44L10 55"/><path stroke="#79a9dd" d="M30 44V14"/></g><g fontSize="9" fontFamily="monospace"><text fill="#ea7868" x="60" y="58">X</text><text fill="#9fc576" x="2" y="62">Y</text><text fill="#79a9dd" x="28" y="10">Z</text></g><circle r="2" cx="30" cy="44" fill="#eee"/></svg>}
function Picture({run,frame,letter,camera,label,study,time}){const src=encodeFrame(frame?.[camera]),final=reportOf(run);return <div className="picture" data-take={letter}>
 <div className="screen-label"><b>{letter}</b> {label??(run?.source==='fresh'?'Fresh trial':run?.source==='recorded'?'Recorded example':'Waiting for frame')}</div>
 {src?<img src={src} draggable="false" alt={`${camera==='view'?'Workcell':'Hand detail'} camera, take ${letter}, ${secs(frame.time)} seconds`}/>:<div className="await pending">{run?.state==='queued'?'Waiting for A':run?.state==='failed'?'Run failed':'Preparing simulation'}</div>}
 {study&&final&&<div className="view-result"><span className={`outcome ${quality(run)}`}><i/>{final.outcome==='pickup'?'Lift & hold':outcome(run)}</span><strong>{centimeters(run)}{run.spec.layout!=='blue'&&<small> peak</small>}</strong><small>{final.reach?`${selectionName(final.selected)} selected`:'No reach'}</small></div>}
 {frame&&<div className="phase-overlay"><span>{time>frame.time+.144&&run.state==='completed'?'End of take':stageName(frame.stage)}</span><strong>{secs(frame.time)} s</strong></div>}</div>}
function Viewport(){
 const {active,frame,recorded,trial,take,camera,setCamera,compare,setCompare,busy,pair,plan}=useRig();
 const [fit,setFit]=useState(false);
 const split=pair||compare&&trial?.state==='completed'&&recorded;
 const get=run=>run?.frames?.length?run.frames[near(run.frames,frame?.time??0)]:null;
 const names=pair?.spec.kind==='yaw'?pair.spec.takes.map(s=>`${s.angle.toFixed(2)}°`):['Blue only','Blue + red'];
 return <section className={`viewport ${fit?'expanded':''}`} aria-label="Simulation viewport"><div className="view-head"><div className="view-title"><Icon name="camera"/><strong>Viewport</strong><span className={busy?'live':''}><i/>{busy?'Capturing':pair?'Pair replay':'Replay'}</span></div><div className="view-tools" aria-label="Rendered views">
  <button title="Rendered workcell camera" aria-pressed={camera==='view'} onClick={()=>setCamera('view')}><Icon name="camera"/> <span>Workcell</span></button><button title="Rendered hand camera" aria-pressed={camera==='hand'} onClick={()=>setCamera('hand')}><Icon name="hand"/> <span>Hand detail</span></button>{plan.view!=='pair'&&<button title="Compare takes" aria-label="Split viewport" disabled={trial?.state!=='completed'} aria-pressed={Boolean(split)} onClick={()=>setCompare(!compare)}><Icon name="split"/></button>}<button title={fit?'Restore layout':'Expand viewport'} aria-label={fit?'Restore layout':'Expand viewport'} aria-pressed={fit} onClick={()=>setFit(!fit)}><Icon name="fit"/></button>
 </div></div><div className={`scene ${split?'split':''} ${pair?'pair-scene':''}`}>{pair?pair.runs.map((run,i)=><Picture key={i} run={run} frame={get(run)} letter={i?'B':'A'} camera={camera} label={names[i]} study time={frame?.time}/>):split?<><Picture run={recorded} frame={get(recorded)} letter="A" camera={camera}/><Picture run={trial} frame={get(trial)} letter="B" camera={camera}/></>:<Picture run={active} frame={frame} letter={take} camera={camera}/>} {!split&&camera==='view'&&<Axes/>}{busy&&!frame&&!pair&&<div className="await">Preparing live capture…</div>}</div>
 <div className="view-foot"><span>{camera==='view'?'CAM 01 / WORKCELL':'CAM 02 / HAND TRACK'}</span><span>{split?'A/B SYNC · BY SIMULATION TIME':camera==='hand'?'TEAL = SIMULATED CONTACT PADS':'MUJOCO RENDER · TWO CAMERAS'}</span><span>{pair||active?.source==='fresh'?'960 × 640':'1152 × 768'}</span></div></section>
}
function Timeline(){
 const {active,frame,index,seek,playing,setPlaying,busy,trial,recorded,compare,pair}=useRig();
 const frames=active?.frames??[], end=frames.at(-1)?.time??0;
 const span=end;
 const height=f=>pair?f.clearance:f.height;
 const x=t=>1000*t/(span||1), y=h=>46-42*h/Math.max(17,...(pair?pair.runs.flatMap(r=>r.frames.map(height)):frames.map(height)),...(compare&&trial?.state==='completed'?trial.frames.map(height):[]));
 const path=r=>r?.frames.filter(f=>f.time<=span&&Number.isFinite(height(f))).map(f=>`${x(f.time)},${y(height(f))}`).join(' ');
 const phases=frames.map((f,i)=>({phase:f.stage,i,t:f.time})).filter((f,i)=>!i||f.phase!==frames[i-1].stage);
 const disabled=!frames.length||busy;
 return <section className="timeline" aria-label="Timeline"><div className="timeline-head"><div className="panelname"><Icon name="wave"/><strong>Timeline</strong></div><div className="transport"><button aria-label="Go to first frame" title="Go to first frame" disabled={disabled} onClick={()=>seek(0)}><Icon name="rew"/></button><button aria-label="Previous frame" title="Previous frame" disabled={disabled||index===0} onClick={()=>seek(index-1)}><Icon name="prev"/></button><button className="play" aria-label={playing?'Pause playback':'Play recording'} disabled={disabled} onClick={()=>{if(!playing&&index===frames.length-1)seek(0);setPlaying(!playing);}}><Icon name={playing?'pause':'play'}/></button><button aria-label="Next frame" title="Next frame" disabled={disabled||index>=frames.length-1} onClick={()=>seek(index+1)}><Icon name="next"/></button></div><div className="counter"><strong>{secs(frame?.time)}</strong> / {secs(end)} s</div><div className="track-key">{pair?<><i className="key-a"/> A <i/> B <i className="key-limit"/> 8.8 cm gate</>:<><i/> Peak so far <b/> Opposed contact</>}</div></div>
 <div className="tracks"><div className="track-labels"><span>SIM TIME</span><span>{pair?'Red height / cm':'Red peak / cm'}</span><span>{pair?'Active phase':'Controller'}</span></div><div className="track-main"><div className="ruler">{Array.from({length:7},(_,i)=><span key={i}>{(span*i/6).toFixed(1)}s</span>)}</div>
 <div className="graph"><svg viewBox="0 0 1000 49" preserveAspectRatio="none" aria-hidden="true"><path className="graph-grid" d="M0 8H1000M0 23H1000M0 38H1000 M166.66 0V49M333.33 0V49M500 0V49M666.66 0V49M833.33 0V49"/>{pair?<><line className="lift-limit" x1="0" x2="1000" y1={y(8.8)} y2={y(8.8)}/><polyline className="trace refline" points={path(pair.runs[0])}/><polyline className="trace" points={path(pair.runs[1])}/></>:compare&&trial?.state==='completed'?<><polyline className="trace refline" points={path(recorded)}/><polyline className="trace" points={path(trial)}/></>:<polyline className="trace" points={path(active)}/>}{!pair&&frames.filter(f=>f.opposed).map(f=><rect key={f.time} className="touch" x={x(f.time)} width="4" height="5" y="2"/>)}<line className="playhead" x1={x(frame?.time??0)} x2={x(frame?.time??0)} y1="0" y2="49"/></svg>
 <input type="range" min="0" max={Math.max(0,frames.length-1)} value={index} disabled={disabled} aria-label="Scrub simulation time" onChange={e=>seek(Number(e.target.value))}/></div><div className="phase-track">{phases.map(({phase,i,t},n)=><button key={i} title={stageName(phase)} className={frame?.stage===phase?'here':''} disabled={disabled} style={{flexBasis:`${100*((phases[n+1]?.t??end)-t)/(span||1)}%`}} onClick={()=>seek(i)}>{stageName(phase)}</button>)}</div>
 </div></div></section>
}

const origin=location.origin;
const token=document.querySelector('meta[name="rx1-session"]')?.content??'';
const cacheKey='rx1-rig-app';
const cached=()=>{try{return JSON.parse(sessionStorage.getItem(cacheKey));}catch{return null;}};
function retain(data){try{sessionStorage.setItem(cacheKey,JSON.stringify(data));}catch{/* sandboxed iframe */}}
async function api(path,body){const response=await fetch(origin+path,{headers:{'X-RX1-Session':token,...(body&&{'Content-Type':'application/json'})},...(body&&{method:'POST',body:JSON.stringify(body)})});const data=await response.json();if(!response.ok)throw Error(data.error??'Request failed.');return data;}
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const modeLabel={inspect:'Inspect',edit:'Angle study',target:'Target test',pair:'A/B experiment'};
function App(){
 const [stored]=useState(cached), [recorded,setRecorded]=useState(null), [trial,setTrial]=useState(null), [take,setTake]=useState('A');
 const [plan,setPlan]=useState(studyPlan), [draft,setDraft]=useState({angle:String(REFERENCE),layout:'red'});
 const [lastPair,setPair]=useState(null),[prediction,setPrediction]=useState('');
 const [playing,setPlaying]=useState(false), [index,setIndex]=useState(0), [camera,setCamera]=useState('view'), [compare,setCompare]=useState(false);
 const [item,setItem]=useState('RedCloth'), [property,setProperty]=useState(false), [busy,setBusy]=useState(false), [composing,setComposing]=useState(false);
 const [question,setQuestion]=useState(''), [error,setError]=useState(''),[showCode,setShowCode]=useState(false);
 const runEpoch=useRef(0), promptEpoch=useRef(0), gate=useRef(false), focus=useRef('peak');
 const pair=plan.view==='pair'&&lastPair?.spec.kind===plan.kind?lastPair:null;
 const pairFresh=matchDraft(pair,plan.kind,draft,prediction);
 const timelineRun=runs=>runs[1].frames.length>=runs[0].frames.length?runs[1]:runs[0];
 const active=pair?(pair.state==='completed'?timelineRun(pair.runs):pair.runs[1].frames.length?pair.runs[1]:pair.runs[0]):take==='A'?recorded:trial, frame=active?.frames[index];
 const program=pair?.state==='completed'?studyCode(plan.kind,true):plan.code;
 function seek(i){setPlaying(false);setIndex(Math.min(Math.max(i,0),Math.max(0,(active?.frames.length??1)-1)));}
 function select(k){const r=k==='A'?recorded:trial;if(!r?.frames.length)return;setTake(k);setPlaying(false);setIndex(r.state==='running'?r.frames.length-1:mark(r.frames));}
 async function ask(q){
  const epoch=++promptEpoch.current;setError('');setComposing(true);
  try{const next=await api('/api/compose',{question:q});if(epoch!==promptEpoch.current)return;focus.current=next.focus;setPlan(next);setDraft({angle:String(next.angle),layout:next.layout});setProperty(false);setPlaying(false);setCamera('view');setCompare(false);setTake('A');
   if(next.view==='pair'){setPrediction('');setPair(null);}
   if(!gate.current)setIndex(mark(recorded?.frames,next.focus));
  }catch(e){if(epoch===promptEpoch.current)setError(e.message);}finally{if(epoch===promptEpoch.current)setComposing(false);}
 }
 const pairIndex=(frames,where='peak')=>{
  const reach=frames.findIndex(f=>f.stage==='reach');
  return where==='decision'?Math.max(0,reach):frames.reduce((best,f,i)=>f.stage==='reach'&&f.clearance>frames[best].clearance?i:best,Math.max(0,reach));
 };
 function jumpPair(where){const frames=pair?.runs[1].frames;if(frames?.length)seek(near(active.frames,frames[pairIndex(frames,where)].time));}
 function downloadPair(){
  if(pair?.state!=='completed')return;
  const record={format:'rx1-rig-study-1',id:pair.id,spec:pair.spec,program,observed:observed(pair.spec.kind,...pair.runs.map(reportOf)),takes:pair.runs.map(({frames,...run})=>({...run,telemetry:frames.map(({view,hand,...f})=>f)}))};
  const url=URL.createObjectURL(new Blob([JSON.stringify(record,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=`rx1-${pair.spec.kind}-${pair.id.slice(0,8)}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
 const pendingPair=(id,spec)=>({id,spec,state:'running',runs:spec.takes.map((s,i)=>({spec:s,frames:[],state:i?'queued':'running'}))});
 async function followPair(id,initial){
  const epoch=++runEpoch.current;
  let runs=initial.runs, failures=0;
  for(;;){
   try{
    const study=await api(`/api/studies/${id}`);
    runs=await Promise.all(study.takes.map(async (slot,i)=>{
      const old=runs[i];if(slot.state==='queued')return {...old,...slot};
      if(old.state===slot.state&&old.frames.length===slot.total)return {...old,...slot};
      const {frames, ...fresh}=await api(`/api/runs/${slot.id}?after=${old.frames.length}`);
      return {...fresh,frames:[...old.frames,...frames]};
    }));
    if(epoch!==runEpoch.current)return;
    failures=0;
    const fetched=runs.every(r=>r.state==='queued'||r.frames.length>=r.total), done=study.state==='completed'&&fetched;
    setPair({...study,state:done?'completed':study.state==='failed'?'failed':'running',runs});
    if(done||study.state==='failed'){
     gate.current=false;setBusy(false);
     if(done)setIndex(near(timelineRun(runs).frames,runs[1].frames[pairIndex(runs[1].frames)].time));
     else {retain(null);setError(runs.find(r=>r.state==='failed')?.status??'Experiment did not complete.');}
     return;
    }
    setIndex(Math.max(0,(runs[1].frames.length||runs[0].frames.length)-1));
    if(fetched)await wait(360);
   }catch(e){if(epoch!==runEpoch.current)return;
    if(e.message.includes('expired')||++failures===4){setPair(null);setTake('A');setIndex(mark(recorded?.frames));setError(e.message);setBusy(false);gate.current=false;retain(null);return;}
    await wait(650);
   }
  }
 }
 async function startPair(){
  if(gate.current||composing)return;
  const raw={kind:plan.kind,prediction,...(plan.kind==='yaw'?{angle:angleOK(draft.angle)?Number(draft.angle):NaN}:{})};
  let spec;
  try{spec=studySpec(raw);}catch(e){setError(e.message);return;}
  const id=crypto.randomUUID(), initial=pendingPair(id,spec);
  gate.current=true;setBusy(true);setError('');setPlaying(false);setCompare(false);setCamera('view');setIndex(0);setPair(initial);
  try{
   try{await api('/api/study',{id,...raw});}catch(e){if(!(e instanceof TypeError))throw e;await api('/api/study',{id,...raw});}
   retain({id,study:raw});await followPair(id,initial);
  }catch(e){retain(null);setPair(null);setError(e.message);gate.current=false;setBusy(false);setTake('A');setIndex(mark(recorded?.frames));}
 }
 async function follow(id){
  let frames=[], failures=0;const epoch=++runEpoch.current;
  for(;;){
   let r;
   try{r=await api(`/api/runs/${id}?after=${frames.length}`);failures=0;}
   catch(e){if(epoch!==runEpoch.current)return;if(e.message.includes('expired')||++failures===4){setError(e.message);setBusy(false);gate.current=false;retain(null);return;}await wait(650);continue;}
   if(epoch!==runEpoch.current)return;
   frames=[...frames,...r.frames];setTrial({...r,frames});
   const final=r.state!=='running'&&frames.length>=r.total;
   if(final){setBusy(false);gate.current=false;
    if(r.state==='completed'){setIndex(mark(frames));setCamera('view');setTake('B');}
    else {retain(null);setError(r.status);setTake('A');setIndex(mark(recorded?.frames));}
    return;
   }
   setIndex(Math.max(0,frames.length-1));if(frames.length>=r.total)await wait(380);
  }
 }
 async function start(){
  if(gate.current||!angleOK(draft.angle))return;
  const spec={angle:Number(draft.angle),layout:draft.layout,contact:true}, id=crypto.randomUUID();
  gate.current=true;setBusy(true);setError('');setPlaying(false);setCompare(false);setTake('B');setTrial({id,spec,state:'running',source:'fresh',frames:[]});setIndex(0);
  try{try{await api('/api/run',{id,...spec});}catch(e){if(!(e instanceof TypeError))throw e;await api('/api/run',{id,...spec});}retain({id,spec,view:plan.view});await follow(id);}
  catch(e){retain(null);setError(e.message);gate.current=false;setBusy(false);setTake('A');setIndex(mark(recorded?.frames));}
 }

 useEffect(()=>{
  let gone=false; fetch(origin+'/capture/index.json').then(res=>{if(!res.ok)throw Error('Capture is unavailable.');return res.json();}).then(run=>{if(!gone){setRecorded(run);if(!gate.current)setIndex(mark(run.frames,focus.current));}}).catch(e=>{if(!gone)setError(e.message);});
  const q=new URLSearchParams(location.hash.slice(1)).get('q');
  if(q)void ask(q);
  else if(stored?.id&&stored.study){
   try{const spec=studySpec(stored.study);gate.current=true;setBusy(true);setPlan(studyPlan(spec.kind,spec.takes[1].angle));setDraft({angle:String(spec.takes[1].angle),layout:spec.takes[1].layout});setPrediction(spec.prediction);setIndex(0);
    const initial=pendingPair(stored.id,spec);setPair(initial);void followPair(stored.id,initial);
   }catch{retain(null);}
  }
  else if(stored?.id&&stored.spec){void (async()=>{await ask(PROMPTS[stored.view]??PROMPTS.edit);if(gone)return;setDraft({angle:String(stored.spec.angle),layout:stored.spec.layout});gate.current=true;setBusy(true);setTake('B');setIndex(0);await follow(stored.id);})();}
  return()=>{gone=true;runEpoch.current++;promptEpoch.current++;};
 },[]);
 useEffect(()=>{if(!playing||!active?.frames.length)return;const frames=active.frames;if(index>=frames.length-1){setPlaying(false);return;}const timer=setTimeout(()=>setIndex(index+1),Math.max(25,(frames[index+1].time-frames[index].time)*1000));return()=>clearTimeout(timer);},[playing,active,index]);
 const values={recorded,trial,take,select,active,frame,index,seek,playing,setPlaying,camera,setCamera,compare,setCompare,item,setItem,property,setProperty,draft,setDraft,busy,start,plan,pair,pairFresh,prediction,setPrediction,startPair,jumpPair,downloadPair};
 const experiment=plan.view==='pair';
 return <Context.Provider value={values}><main className="rig" data-build="rig-app" data-view={plan.view} data-experiment={experiment?plan.kind:''}>
  <header className="topbar"><div className="brand"><span className="brand-mark"><Icon name="cube" size={21}/></span><strong>RX1 RIG</strong></div><div className="crumb"><strong>Cloth Pickup Lab</strong></div><span className="top-state"><i/> SIMULATION ONLY</span></header>
  <div className="command"><div className="mode-tabs" aria-label="Workspaces">{[['pair','Cloth rotation','joint'],['selection','Target presence','target'],['inspect','Inspect','look']].map(([k,label,icon])=>{const selected=k==='pair'?experiment&&plan.kind==='yaw':k==='selection'?experiment&&plan.kind==='selection':plan.view==='inspect';return <button key={k} className={selected?'current':''} aria-pressed={selected} disabled={busy||composing} onClick={()=>ask(PROMPTS[k])}><Icon name={icon}/>{label}</button>;})}</div><form className="prompt" onSubmit={e=>{e.preventDefault();if(question.trim()&&!busy)void ask(question);}}><Icon name="terminal"/><input aria-label="Compose an OpenUI workspace" placeholder="Describe a cloth pickup test…" maxLength={200} value={question} onChange={e=>setQuestion(e.target.value)}/><button type="submit" aria-label="Compose" title="Compose workspace" disabled={!question.trim()||composing||busy}><Icon name="arrow"/></button></form></div>
  <div className={`dock ${pair?'has-pair':''}`}><Stage/><Viewport/><aside className="inspector" aria-label="Inspector"><div className="paneltitle"><Icon name="joint"/><strong>Inspector</strong><button onClick={()=>setShowCode(!showCode)} title="View OpenUI Lang program" aria-label="View OpenUI Lang" aria-expanded={showCode}><Icon name="code" size={14}/><span>OpenUI Lang</span></button></div><div className="ins-tabs"><button aria-pressed={!property} onClick={()=>setProperty(false)}>{modeLabel[plan.view]}</button><button aria-pressed={property} onClick={()=>setProperty(true)}>Properties</button></div><div className="ins-body">{showCode&&<pre aria-label="OpenUI Lang program">{program}</pre>}{error&&<div className="error" role="alert">{error}<button aria-label="Dismiss error" onClick={()=>setError('')}>×</button></div>}{property?<Properties/>:<>{experiment&&!pair&&<div className="protocol-title">{STUDIES[plan.kind].question}</div>}<Renderer library={library} response={program}/></>}</div></aside></div>
  <Timeline/><footer className="statusbar"><span><i/> No physical robot connected</span><span>MuJoCo <b>3.3.7</b></span><span className="laststatus">Built with <b>OpenUI</b><span className="footer-divider"/><a href="/attribution.txt" target="_blank" rel="noreferrer">Credits</a></span></footer>
 </main></Context.Provider>
}

createRoot(document.getElementById('app')).render(new URLSearchParams(location.search).has('lab')?<App/>:<ChallengePage/>);
