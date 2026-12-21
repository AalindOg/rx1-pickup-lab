import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {createHmac,randomBytes,randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {compose,trialSpec,studySpec} from './intent.mjs';

const port=Number(process.env.PORT||8767), host=`127.0.0.1:${port}`;
const publicOrigin=process.env.RX1_DEMO_ORIGIN||'';
if(!Number.isInteger(port)||port<1||port>65535) throw Error('Invalid port.');
if(publicOrigin&&(!publicOrigin.startsWith('https://')||new URL(publicOrigin).origin!==publicOrigin)) throw Error('Use an exact HTTPS demo origin.');
const publicHost=publicOrigin?new URL(publicOrigin).host:'';
const key=randomBytes(32), jobs=new Map(), limits=new Map();
const sign=id=>createHmac('sha256',key).update(id).digest('hex');
const visitor=req=>/(?:^|;\s*)rx1_visit=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie||'')?.[1];
const runRoute=/^\/api\/runs\/([0-9a-f-]{36})$/;
const studyRoute=/^\/api\/studies\/([0-9a-f-]{36})$/;
const studies=new Map();
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const mime={js:'text/javascript',css:'text/css',html:'text/html; charset=utf-8',json:'application/json',jpg:'image/jpeg',svg:'image/svg+xml',txt:'text/plain; charset=utf-8'};
const dist=name=>new URL(`./dist/${name}`,import.meta.url);
function reply(res,status,payload){res.writeHead(status,{'Content-Type':mime.json});res.end(JSON.stringify(payload));}
let running=null, child=null;
function run(id,spec,owner,finished=()=>{},challenge=false){
 const job={id,spec,owner,state:'running',source:'fresh',status:'Preparing the workcell…',frames:[]};
 if(jobs.size>=16) jobs.delete(jobs.keys().next().value);
 jobs.set(id,job); running=id;
 const py=process.env.RX1_PYTHON||'python3';
 const simulate=[py,'-u',fileURLToPath(new URL('./sim.py',import.meta.url)),spec.layout,String(spec.angle),spec.contact?'contact':'no_contact'];
 if(challenge)simulate.push('challenge');
 const cpu=process.env.RX1_CPUSET;
 const args=cpu?['taskset','-c',cpu,...simulate]:simulate;
 const proc=spawn(args[0],args.slice(1),{env:{PATH:process.env.PATH,HOME:process.env.HOME,PYTHONDONTWRITEBYTECODE:'1',MUJOCO_GL:'egl',LIBGL_ALWAYS_SOFTWARE:'1',GALLIUM_DRIVER:'llvmpipe',LP_NUM_THREADS:process.env.RX1_RENDER_THREADS||'2',OPENBLAS_NUM_THREADS:'1',OMP_NUM_THREADS:'1'},stdio:['ignore','pipe','pipe']});
 child=proc;
 const clock=setTimeout(()=>{job.status='Run timed out.';proc.kill('SIGKILL');},120000);
 function fail(error){console.error('RX1 trial',id,error);job.state='failed';if(!job.status.includes('timed out'))job.status='The simulation stopped. Please run the experiment again.';}
 proc.on('error',fail);
 proc.stderr.on('data',b=>process.stderr.write(b));
 const lines=createInterface({input:proc.stdout});
 lines.on('line',line=>{
  try{
   const {type,...packet}=JSON.parse(line);
   if(type==='frame'&&job.frames.length<180)job.frames.push(packet);
   if(type==='status')job.status=packet.message;
   if(['engine','result','done'].includes(type))job[type]=packet;
  }catch(e){fail(e);proc.kill();}
 });
 proc.on('close',code=>{
  clearTimeout(clock); running=null; child=null;
  if(code===0&&job.state!=='failed'&&job.done&&job.result&&job.frames.length){job.state='completed';job.status='Complete';}
  else if(job.state!=='failed')fail(code);
  finished(job);
 });
 return job;
}
function readStudy(study){return {id:study.id,spec:study.spec,state:study.state,takes:study.ids.map(id=>{const job=jobs.get(id);return {id,state:job?.state??'queued',total:job?.frames.length??0,status:job?.status};})};}
let shuttingDown=false;
function runStudy(id,spec,owner){
 const study={id,spec,owner,state:'running',ids:[randomUUID(),randomUUID()]};
 if(studies.size>=8)studies.delete(studies.keys().next().value);
 studies.set(id,study);
 run(study.ids[0],spec.takes[0],owner,a=>{
  if(shuttingDown||a.state!=='completed'){study.state='failed';return;}
  run(study.ids[1],spec.takes[1],owner,b=>{study.state=b.state;});
 });
 return study;
}
function admit(req,res){
 if(!publicOrigin)return true;
 const ip=req.headers['cf-connecting-ip'], now=Date.now();
 if(typeof ip!=='string'||!/^[0-9a-f:.]{3,45}$/i.test(ip)){reply(res,403,{error:'Please use the shared demo link.'});return false;}
 for(const [k,v] of limits)if(v.until<=now)limits.delete(k);
 const k=sign(ip), row=limits.get(k)??{count:0,until:now+900000};
 if(row.count>=6||limits.size>=1000&&!limits.has(k)){res.setHeader('Retry-After','120');reply(res,429,{error:'Demo run limit reached. Try again in a few minutes.'});return false;}
 row.count++;limits.set(k,row);return true;
}
const server=createServer({requestTimeout:10000,headersTimeout:8000,keepAliveTimeout:4000,maxHeaderSize:8192},async(req,res)=>{
 res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
 res.setHeader('Referrer-Policy','no-referrer');
 res.setHeader('X-Robots-Tag','noindex, nofollow');
 res.setHeader('Permissions-Policy','serial=(), camera=(), microphone=(), usb=(), geolocation=()');
 const secure=Boolean(publicHost&&req.headers.host===publicHost);
 if(!secure&&(publicOrigin||req.headers.host!==host))return reply(res,403,{error:'Use the workbench link.'});
 if(!req.url?.startsWith('/')||req.url.startsWith('//'))return reply(res,400,{error:'Invalid path.'});
 const origin=secure?publicOrigin:`http://${host}`;
 const url=new URL(req.url,origin), path=url.pathname, api=path.startsWith('/api/');
 const sampleAsset=/^\/capture\/([wh]\d{3}\.jpg|index\.json)$/.test(path);
 const asset=/^\/assets\/index-[a-zA-Z0-9_-]+\.(js|css)$/.test(path)||sampleAsset||/^\/challenge\/(base\.json|[aw]\d{3}\.jpg)$/.test(path)||['/rig.svg','/robots.txt','/attribution.txt'].includes(path);
 res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
 try{
  if(['GET','HEAD'].includes(req.method)&&(path==='/'||asset)){
   const filename=asset?path.slice(1):'index.html';
   let file=await readFile(dist(filename));
   if(!asset){const current=visitor(req), id=current||randomBytes(32).toString('hex');if(!current&&req.method==='GET')res.setHeader('Set-Cookie',`rx1_visit=${id}; Path=/; HttpOnly; SameSite=Lax${secure?'; Secure':''}`);file=file.toString().replace('</head>',`<meta name="rx1-session" content="${sign(id)}"></head>`);}
   if(asset)res.setHeader('Cache-Control',path.startsWith('/assets/')?'public, max-age=86400, immutable':'public, max-age=300');
   res.writeHead(200,{'Content-Type':mime[filename.split('.').pop()],'Content-Length':Buffer.byteLength(file)});return res.end(req.method==='HEAD'?undefined:file);
  }
  if(req.method==='GET'&&path==='/health')return reply(res,200,{ok:true,running:Boolean(running),mode:'standalone'});
  if(!api)return reply(res,404,{error:'Not found.'});
  const owner=visitor(req);
  if(!owner||req.headers['x-rx1-session']!==sign(owner)||(req.headers.origin&&req.headers.origin!==origin)||(req.method==='POST'&&req.headers.origin!==origin))return reply(res,403,{error:'Reload the workbench and try again.'});
  const match=path.match(runRoute);
  const pair=path.match(studyRoute);
  if(req.method==='GET'&&pair){const study=studies.get(pair[1]);return study?.owner===owner&&study.ids.every((id,i)=>jobs.has(id)||(study.state!=='completed'&&i===1))?reply(res,200,readStudy(study)):reply(res,404,{error:'Experiment expired; start a new pair.'});}
  if(req.method==='GET'&&match){
   const job=jobs.get(match[1]);if(job?.owner!==owner)return reply(res,404,{error:'Trial expired; start a new run.'});
   const after=Number(url.searchParams.get('after')??0);
   if(!Number.isInteger(after)||after<0||after>180)return reply(res,400,{error:'Invalid frame offset.'});
   const {frames,owner:_,result,...rest}=job;
   const {pid,wall_start_unix,wall_end_unix,...metrics}=result?.result??{};
   return reply(res,200,{...rest,...(result&&{result:{...result,result:metrics}}),total:frames.length,frames:frames.slice(after,after+6)});
  }
  if(req.method!=='POST'||!['/api/run','/api/compose','/api/study','/api/challenge'].includes(path))return reply(res,404,{error:'Not found.'});
  if(req.headers['content-type']?.split(';')[0]!=='application/json')return reply(res,415,{error:'JSON required.'});
  if(Number(req.headers['content-length']||0)>1600)return reply(res,413,{error:'Request too large.'});
  let size=0;const chunks=[];
  for await(const chunk of req){size+=chunk.length;if(size>1600)return reply(res,413,{error:'Request too large.'});chunks.push(chunk);}
  const body=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if(path==='/api/compose')return reply(res,200,compose(body?.question));
  const {id,...raw}=body??{};
  if(typeof id!=='string'||!uuid.test(id))return reply(res,400,{error:'A valid trial ID is required.'});
  if(path==='/api/challenge'){
   const spec=trialSpec(raw);
   if(Object.keys(raw).length!==1)return reply(res,400,{error:'Only the cloth angle can change in the challenge.'});
   const existing=jobs.get(id);
   if(existing&&(existing.owner!==owner||!existing.challenge||existing.spec.angle!==spec.angle))return reply(res,409,{error:'Start a new attempt.'});
   if(!existing&&running)return reply(res,409,{error:'The simulator is busy. Try again in a moment.'});
   if(!existing&&!admit(req,res))return;
   const job=existing||run(id,spec,owner,undefined,true);job.challenge=true;
   return reply(res,202,{id,state:job.state});
  }
  if(path==='/api/study'){
   const spec=studySpec(raw), saved=studies.get(id);
   if(saved&&saved.owner!==owner)return reply(res,404,{error:'Not found.'});
   if(saved&&JSON.stringify(saved.spec)!==JSON.stringify(spec))return reply(res,409,{error:'Experiment ID already owns different settings.'});
   if(!saved&&running)return reply(res,409,{error:'One experiment at a time. Let the active run finish.'});
   if(!saved&&!admit(req,res))return;
   return reply(res,202,readStudy(saved||runStudy(id,spec,owner)));
  }
  const spec=trialSpec(raw), existing=jobs.get(id);
  if(existing&&existing.owner!==owner)return reply(res,404,{error:'Not found.'});
  if(existing&&JSON.stringify(existing.spec)!==JSON.stringify(spec))return reply(res,409,{error:'Trial ID already owns different settings.'});
  if(!existing&&running)return reply(res,409,{error:'One trial at a time. Let the active run finish.'});
  if(!existing&&!admit(req,res))return;
  const job=existing||run(id,spec,owner);
  return reply(res,202,{id,state:job.state});
 }catch(error){if(!res.headersSent)reply(res,error.code==='ENOENT'?404:400,{error:error.code==='ENOENT'?'Build the lab with npm run build.':error.message});}
});
server.listen(port,'127.0.0.1',()=>console.log(`RX1 Rig standalone: ${publicOrigin||`http://${host}`}/`));
for(const event of ['SIGINT','SIGTERM'])process.on(event,()=>{shuttingDown=true;child?.kill('SIGKILL');server.close(()=>process.exit(0));});
