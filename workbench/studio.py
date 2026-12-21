"""Local-only RX1 scenario editor and live MuJoCo renderer."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import argparse, base64, io, json, logging, math, os, re, secrets, sys, threading, webbrowser
from contextlib import nullcontext
from urllib.parse import parse_qs, urlsplit
import bench
import numpy as np
import mujoco as mj
from PIL import Image

ROOT=Path(__file__).resolve().parent
TOKEN=secrets.token_hex(24)
LOCK=threading.Lock()
RUNS={}
RUN_ID_RE=re.compile(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}')


class Stopped(Exception):
    pass


def execute_job(job,spec):
    def emit(payload):
        with LOCK:
            if job['cancel']:raise Stopped
            if payload['type']=='frame':
                job['frame']=payload;job['frame_seq']+=1
            elif payload['type']=='result':job['result']=payload
            elif payload['type']=='status':job['message']=payload['message']
    error=None
    try:run(spec,emit)
    except Stopped:pass
    except Exception:
        logging.exception('Simulation failed');error='Simulation failed. Check the PowerShell window for details.'
    finally:
        with LOCK:
            if job['cancel']:
                job.pop('result',None);job['state']='stopped'
            elif error or 'result' not in job:
                job['state']='failed';job['message']=error or 'Simulation ended without a result.'
            else:job['state']='completed'


def parse(raw):
    if not isinstance(raw,dict): raise ValueError('Expected a scene object.')
    command=raw.get('command','pick up cloth')
    if not isinstance(command,str) or len(command)>100: raise ValueError('Type a pickup command.')
    match=re.fullmatch(r'pick\s+up\s+(?:(?:a|the)\s+)?(?:(red|blue)\s+)?(?:cloth|fabric|towel)[.!]?',command.strip().lower())
    if not match: raise ValueError('Try “pick up cloth”, “pick up red cloth”, or “pick up blue cloth”.')
    requested=int(match.group(1)=='blue')
    material=raw.get('material','cotton')
    if not isinstance(material,str) or material not in bench.FABRICS: raise ValueError('Choose a supported fabric preset.')
    def number(key,default,lo,hi):
        v=raw.get(key,default)
        if isinstance(v,bool) or not isinstance(v,(int,float)) or not lo<=v<=hi or not math.isfinite(v): raise ValueError(f'{key} must be between {lo} and {hi}.')
        return v
    def flag(key,default):
        v=raw.get(key,default)
        if not isinstance(v,bool): raise ValueError(f'{key} must be on or off.')
        return v
    _,_,_,mu=bench.FABRICS[material]
    layout=raw.get('layout','free')
    if layout not in ('free','lift_example'):raise ValueError('Choose a supported scene.')
    case=bench.scenario(1241 if layout=='lift_example' else 1)
    x=number('x',float(case['target'][0]),1.5,2.2); y=number('y',float(case['target'][1]),-.38,.44)
    decoy=flag('decoy',False); present=flag('present',True)
    friction=number('friction',.60 if layout=='lift_example' else mu,.1,1.4)
    cloth_mu=case['cloth_friction'] if layout=='lift_example' and material=='cotton' else mu
    blue_xy=case['decoy'] if layout=='lift_example' and not decoy else np.array([x+.035,y+(-.34 if y>.06 else .34)])
    case.update(target=np.array([x,y]),decoy=blue_xy,
                kind={(True,True):'two_cloths',(True,False):'target_only',(False,True):'decoy_only',(False,False):'empty'}[present,decoy],
                requested=requested,material=material,cloth_friction=cloth_mu,decoy_friction=case['cloth_friction'] if layout=='lift_example' else .58,floor_mu=friction,scene=layout,
                no_contact=flag('no_contact',False))
    if 'angle' in raw:case['theta'][0]=math.radians(number('angle',0,-180,180))
    return case


def jpeg(frame,quality=78):
    fp=io.BytesIO(); Image.fromarray(frame).save(fp,format='JPEG',quality=quality); return base64.b64encode(fp.getvalue()).decode('ascii')


def run(spec,emit,images=True):
    # All simulation state and renderer access are serialized. A new command resets MjData.
    if bench.M is None or run.material!=spec['material']:
        emit({'type':'status','message':'Preparing robot and cloth physics…'})
        bench.setup(material=spec['material']);run.material=spec['material']
    m=bench.M; ids=bench.IDX
    beads=[g for row in ids['bead'] for g in row]
    ct=m.geom_contype[beads].copy(); ca=m.geom_conaffinity[beads].copy()
    if spec['no_contact']:
        m.geom_contype[beads]=0;m.geom_conaffinity[beads]=0
    try:
        ctx=mj.Renderer(m,height=390,width=720) if images else nullcontext(None)
        with ctx as r:
            camera=mj.MjvCamera(); camera.type=mj.mjtCamera.mjCAMERA_FREE; camera.azimuth=139; camera.elevation=-24
            opts=mj.MjvOption(); opts.geomgroup[5]=0
            for flag in (mj.mjtVisFlag.mjVIS_FLEXVERT,mj.mjtVisFlag.mjVIS_FLEXEDGE): opts.flags[flag]=False
            opts.flags[mj.mjtVisFlag.mjVIS_FLEXFACE]=True
            def on_frame(d,t,stage,height,pinch,rgb,opposed,selection):
                pos=d.qpos[ids['bq']]
                camera.lookat[:]=[pos[0]+.24,pos[1]-.15,.43]; camera.distance=2.25
                packet=dict(type='frame',time=round(t,3),stage=stage,height=round(height*100,1),pinch=round(pinch,3),opposed=opposed,selected=selection,base=[round(float(v),4) for v in pos])
                if r is not None:
                    r.update_scene(d,camera=camera,scene_option=opts);r.scene.flags[mj.mjtRndFlag.mjRND_SHADOW]=0
                    packet['view']=jpeg(r.render()); packet['eye']=jpeg(rgb,82) if rgb is not None else None
                emit(packet)
            g=bench.world(1,fault='no_jaw_contact' if spec['no_contact'] else '',spec_override=spec,on_frame=on_frame)
            while True:
                try: next(g)
                except StopIteration as done:
                    row=done.value; break
            facts=dict(material=spec['material'],cloth_mass_g=round(1000*float(m.body_mass[m.flex_vertbodyid[ids['fverts'][0]]].sum()),1),floor_friction=spec['floor_mu'],cloth_friction=spec['cloth_friction'],contact_disabled=spec['no_contact'],red_xy=spec['target'].tolist(),blue_xy=spec['decoy'].tolist(),red_angle_deg=math.degrees(spec['theta'][0]),layout=spec['kind'],scene=spec['scene'])
            emit(dict(type='result',result=row,settings=facts))
            return row
    finally:
        m.geom_contype[beads]=ct;m.geom_conaffinity[beads]=ca
run.material=None


class Handler(BaseHTTPRequestHandler):
    protocol_version='HTTP/1.0'
    def host_ok(self): return self.headers.get('Host')==f'127.0.0.1:{self.server.server_port}'
    def authorized(self):return self.host_ok() and secrets.compare_digest(self.headers.get('X-RX1-Token','').encode(),TOKEN.encode())
    def send_bytes(self,code,content,mime):
        try:
            self.send_response(code);self.send_header('Content-Type',mime);self.send_header('Content-Length',str(len(content)));self.send_header('Cache-Control','no-store');self.send_header('X-Content-Type-Options','nosniff');self.end_headers();self.wfile.write(content)
        except ConnectionError:pass  # Browser closed or retried; no work is tied to this socket.
    def json(self,code,raw): self.send_bytes(code,json.dumps(raw).encode(),'application/json; charset=utf-8')
    def do_GET(self):
        if not self.host_ok():return self.json(403,{'error':'Open the workbench at the printed local URL.'})
        parsed=urlsplit(self.path);name=parsed.path
        if name=='/': return self.send_bytes(200,(ROOT/'index.html').read_bytes().replace(b'LOCAL_TOKEN_PLACEHOLDER',TOKEN.encode()),'text/html; charset=utf-8')
        if name=='/favicon.ico':return self.send_bytes(204,b'','image/x-icon')
        if name=='/state':
            if not self.authorized():return self.json(403,{'error':'Reload the local workbench.'})
            qs=parse_qs(parsed.query);rid=qs.get('run_id',[''])[0];seen=qs.get('after',[''])[0]
            with LOCK:
                job=RUNS.get(rid)
                if job is not None:
                    reply={k:job[k] for k in ('run_id','state','message','frame_seq')}
                    if 'frame' in job and str(job['frame_seq'])!=seen:reply['frame']=job['frame']
                    if job['state']=='completed':reply['result']=job['result']
            if job is None:return self.json(404,{'error':'Run no longer available. Start another run.'})
            return self.json(200,reply)
        return self.json(404,{'error':'Not found.'})
    def do_POST(self):
        if not self.authorized(): return self.json(403,{'error':'Reload the local workbench.'})
        if self.path not in ('/run','/stop'):return self.json(404,{'error':'Not found.'})
        if self.headers.get_content_type()!='application/json':return self.json(415,{'error':'JSON required.'})
        try:
            n=int(self.headers.get('Content-Length','0'))
            if not 1<=n<=4096: raise ValueError('Scene must be between 1 and 4,096 bytes.')
            payload=json.loads(self.rfile.read(n))
            rid=payload.get('run_id') if isinstance(payload,dict) else None
            if not isinstance(rid,str) or not RUN_ID_RE.fullmatch(rid):raise ValueError('Missing or invalid run ID.')
            if self.path=='/run':
                spec=parse(payload);request_key=json.dumps(payload,sort_keys=True,allow_nan=False)
        except (ValueError,TypeError,UnicodeError) as err:return self.json(400,{'error':str(err)})
        except ConnectionError:return
        with LOCK:
            job=RUNS.get(rid)
            if self.path=='/stop':
                if job is None:code,reply=404,{'error':'Run no longer available.'}
                else:
                    if job['state']=='running':job['cancel']=True
                    code,reply=200,{'run_id':rid,'state':'stopping' if job['cancel'] and job['state']=='running' else job['state']}
            elif job is not None:
                if job['key']!=request_key:code,reply=409,{'error':'Run ID already belongs to a different scene.'}
                else:code,reply=202,{'run_id':rid,'state':job['state']}
            elif any(j['state']=='running' for j in RUNS.values()):
                code,reply=409,{'error':'Another simulation is running. Wait for it to finish.'}
            else:
                if len(RUNS)>=6:del RUNS[next(iter(RUNS))]
                job={'run_id':rid,'state':'running','message':'Starting physics…','frame_seq':0,'cancel':False,'key':request_key}
                RUNS[rid]=job
                threading.Thread(target=execute_job,args=(job,spec),daemon=True).start()
                code,reply=202,{'run_id':rid,'state':'running'}
        return self.json(code,reply)


def main():
    p=argparse.ArgumentParser();p.add_argument('--port',type=int,default=8769);p.add_argument('--no-browser',action='store_true');p.add_argument('--probe',action='store_true');p.add_argument('--control',action='store_true');a=p.parse_args()
    if a.probe:
        print(json.dumps(run(parse({'no_contact':a.control}),lambda _:None,images=False),indent=2));return
    with ThreadingHTTPServer(('127.0.0.1',a.port),Handler) as httpd:
        url=f'http://127.0.0.1:{httpd.server_port}/';print(f'RX1 Workbench: {url}',flush=True)
        if not a.no_browser: webbrowser.open(url)
        try:httpd.serve_forever()
        except KeyboardInterrupt:pass

if __name__=='__main__':main()
