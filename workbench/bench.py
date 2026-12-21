"""RX1 floor pickup: CPU MuJoCo, mobile-base and parallel-jaw simulation proxies."""
import os
os.environ.setdefault('OPENBLAS_NUM_THREADS','1')
from pathlib import Path
import argparse, csv, json, math, time
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor
import multiprocessing as mp
import xml.etree.ElementTree as ET
import numpy as np
import mujoco as mj
from PIL import Image, ImageDraw

ROOT=Path(__file__).resolve().parent
DT=.004; TICKS=12; HZ=1/(DT*TICKS)
KINDS=('target_only','two_cloths','decoy_only','empty','muted_target')
MODES=('greedy','guarded')
PICK=np.array([.478,-.245,.010]); MOUNT=-.24
COLORS=((.92,.20,.095,1),(.16,.48,.93,1))

def add(p,tag,**attrs):
    return ET.SubElement(p,tag,{k:str(v) for k,v in attrs.items()})
def words(a):return ' '.join(f'{x:.8g}' for x in a)

FABRICS={'cotton':(.028,38000,.004,.58),'towel':(.052,28000,.005,.72),'slick':(.019,46000,.003,.26)}

def model(material='cotton'):
    r=ET.parse(ROOT/'rx1_glass.xml').getroot(); r.set('model','Official RX1 | Mobile cloth lab')
    r.find('option').attrib.update(timestep=str(DT),integrator='implicitfast',solver='CG',jacobian='sparse',iterations='12',tolerance='1e-7',cone='elliptic',impratio='15',noslip_iterations='2')
    w=r.find('worldbody'); rx=w.find('body[@name="base_link"]'); floor=w.find('geom[@name="floor"]'); a=r.find('actuator')
    for c in list(w):
        if c not in (rx,floor) and c.tag!='light':w.remove(c)
    r.remove(r.find('equality'))
    floor.attrib.update(size='4 3 .05',rgba='.32 .37 .44 1',contype='1',conaffinity='22',friction='.6 .002 .0001')
    w.remove(rx); base=add(w,'body',name='drive_base'); base.append(rx); rx.set('pos',f'0 0 {MOUNT}')
    add(base,'inertial',pos='0 0 .08',mass='22',diaginertia='.65 .65 1.2')
    for nm,kind,axis,d in [('base_x','slide','1 0 0',10),('base_y','slide','0 1 0',10),('base_yaw','hinge','0 0 1',7)]:
        add(base,'joint',name=nm,type=kind,axis=axis,damping=d,armature='.7');add(a,'motor',name=nm,joint=nm,ctrlrange='-180 180' if kind=='slide' else '-54 54')
    add(base,'geom',name='chassis',type='box',pos='-.11 0 .075',size='.21 .218 .048',rgba='.09 .13 .17 1',contype='8',conaffinity='24',mass='0')
    add(base,'geom',name='deck',type='box',pos='-.11 0 .129',size='.216 .22 .009',rgba='.21 .49 .59 1',contype='0',conaffinity='0',mass='0')
    for x in (-.21,.12):
        for y in (-.261,.261):
            add(base,'geom',type='cylinder',pos=words((x,y,.072)),size='.071 .025',euler='1.5707963 0 0',rgba='.055 .063 .075 1',contype='0',conaffinity='0',mass='0')
    for g in rx.findall('geom'): rx.remove(g)   # original fixed pedestal; official upper body stays
    add(rx,'geom',name='short_column',type='cylinder',pos='0 0 .39',size='.065 .21',rgba='.32 .39 .43 1',contype='0',conaffinity='0',mass='0')
    for body in rx.iter('body'):
        if body.get('name','').endswith('_armrot_link') or body.get('name','').endswith('_forearmrot_link'):
            add(body,'geom',name=body.get('name')+'_clearance',type='capsule',fromto='0 0 -.025 0 0 -.155',size='.023',mass='0',rgba='0 0 0 0',contype='16',conaffinity='9')
    for g in rx.findall('.//geom'):
        if g.get('name','').endswith('_wrist_shell'):g.attrib.update(contype='16',conaffinity='9')
    hand=rx.find('.//body[@name="right_hand_link"]'); hand.find('site').set('pos','0 0 -.123')
    for i in range(2):
        z=(-.007 if i==0 else .037); co,si=math.cos(.51),math.sin(.51)
        b=hand.find(f'body[@name="right_contact_finger_{i}"]');b.set('pos',words((0,z*co,-.123+z*si)))
        b.find('joint').attrib.update(range='-.048 .003',axis=words((0,(-1 if i==0 else 1)*co,(-1 if i==0 else 1)*si)))
        g=b.find(f'geom[@name="finger_pad_{i}"]');g.attrib.pop('quat',None);g.attrib.update(size='.018 .002 .029',euler='.51 0 0',condim='4',friction='1.45 .017 .0001',priority='1',contype='2',conaffinity='33',solref='.013 1.05',solimp='.92 .98 .001',rgba='.19 .74 .73 1')
        if i==0:g.set('size','.042 .0015 .068')
        if i==1:g.set('size','.042 .005 .063')
        for hidden in list(b.findall('geom')):
            if hidden!=g:b.remove(hidden)
        a.find(f'*[@name="finger_drive_{i}"]').attrib.update(kp='850',kv='10',forcerange='-13 13')
    add(w,'geom',name='crate',type='box',pos='.62 .16 .23',size='.13 .27 .23',rgba='.52 .46 .33 1',contype='8',conaffinity='28',friction='.65 .002 .0001')
    pair=r.find('contact')
    if pair is None:pair=add(r,'contact')
    add(pair,'pair',geom1='finger_pad_0',geom2='finger_pad_1',condim='3',solref='.008 1',solimp='.97 .995 .0005')
    # Two triangulated freely deforming sheets. Bodies have no joints or equality to the robot.
    for i,col in enumerate(COLORS):
        mass,young,thickness,mu=FABRICS[material if i==0 else 'cotton']
        coords=[(.052*(a-1.5),.052*(b-1.5),.045 if a in (0,3) or b in (0,3) else 0.) for a in range(4) for b in range(4)]
        faces=[tri for a in range(3) for b in range(3) for j in [4*a+b] for tri in [(j,j+4,j+5),(j,j+5,j+1)]]
        f=add(w,'flexcomp',name=f'cloth{i}',type='direct',dim='2',point=words(np.asarray(coords).ravel()),element=words(np.asarray(faces).ravel()),pos=f'{2.0+i*.25} 0 .032',mass=mass,radius='.009',rgba=words(col))
        add(f,'contact',contype='4',conaffinity='13',condim='3',friction=f'{mu} .005 .0001',selfcollide='none',solref='.026 1.2',solimp='.85 .96 .002')
        add(f,'edge',equality='true',damping='.08',solref='.022 1',solimp='.90 .98 .002')
        add(f,'elasticity',young=young,poisson='.3',thickness=thickness,damping='.015',elastic2d='bend')
    visual=ROOT/'visual-provenance.json'
    if visual.is_file():
        manifest=json.loads(visual.read_text())
        for asset in r.findall('./asset/mesh'):
            file=manifest[Path(asset.attrib['file']).name]['visual_file']
            asset.set('file','visual_meshes/'+file);asset.set('content_type','model/'+Path(file).suffix[1:])
    xml=ET.tostring(r,encoding='unicode'); assets={x.get('file'):(ROOT/x.get('file')).read_bytes() for x in r.findall('./asset/mesh')}
    # The low-resolution mesh uses collision beads at its vertices for the jaw contact only.
    # They share the same moving bodies as the cloth, not the gripper; no attachment is created.
    import tempfile
    m0=mj.MjModel.from_xml_string(xml,assets)
    with tempfile.TemporaryDirectory(dir=ROOT) as tmp:
        x=Path(tmp)/'expanded.xml'; mj.mj_saveLastXML(str(x),m0); expanded=ET.parse(x).getroot()
    for i in range(2):
        for j in range(16):
            b=expanded.find(f'.//body[@name="cloth{i}_{j}"]')
            add(b,'geom',name=f'bead_{i}_{j}',type='sphere',size='.009',mass='0',contype='32',conaffinity='2',friction='1.2 .01 .0001',rgba='0 0 0 0')
    return mj.MjModel.from_xml_string(ET.tostring(expanded,encoding='unicode'),assets)

def scenario(j):
    kind=KINDS[(j//2)%len(KINDS)]; seed=ifseed(j)
    rng=np.random.default_rng(seed); x=rng.uniform(1.52,2.16); y=rng.uniform(-.33,.44)
    # Swap which cloth is nearer (and which side it is on) to break positional shortcuts.
    dec=np.array([x+rng.uniform(-.20,.26),y+rng.choice([-1.,1.])*rng.uniform(.31,.43)])
    return dict(seed=seed,kind=kind,target=np.array([x,y]),decoy=dec,yaw=rng.uniform(-.18,.18),theta=rng.uniform(-math.pi,math.pi,2),
                start_y=rng.uniform(-.22,.28),mu=rng.uniform(1.2,2.4),cloth_friction=rng.uniform(.38,.78),drop=rng.uniform(.018,.075),
                light=rng.uniform(.65,1.08),noise=int(rng.integers(1,6)), muted=rng.uniform(.16,.40), force=rng.uniform(3.3,5.2))

def ifseed(j):return 960700+(j//2)

def angle(x):return (x+math.pi)%(2*math.pi)-math.pi

def smooth(x):x=np.clip(x,0,1);return x*x*(3-2*x)

M=None; IDX=None; Q=None
WORKDATA=None

def setup(load_path=True,material='cotton'):
    global M,IDX,Q,WORKDATA
    M=model(material); m=M
    j=m.actuator_trnid[:22,0]; b=[m.joint(n).id for n in ('base_x','base_y','base_yaw')]
    fverts=[]; elements=[]; qids=[]
    for f in range(2):
        start=m.flex_vertadr[f]; n=m.flex_vertnum[f]; fa=m.flex_elemadr[f]; count=m.flex_elemnum[f]
        fverts.append(slice(start,start+n)); elements.append(np.asarray(m.flex_elem).reshape(-1,3)[fa:fa+count].copy())
        qids.append(np.array([int(m.jnt_qposadr[m.body_jntadr[k]]) for k in m.flex_vertbodyid[start:start+n]]))
    IDX=dict(q=m.jnt_qposadr[j],v=m.jnt_dofadr[j],lo=m.jnt_range[j,0],hi=m.jnt_range[j,1],bq=m.jnt_qposadr[b],bv=m.jnt_dofadr[b],
             bp=m.geom('chassis').id,crate=m.geom('crate').id,pads=[m.geom(f'finger_pad_{i}').id for i in range(2)],floor=m.geom('floor').id,
             fverts=fverts,elem=elements,fq=qids,site=m.site('right_tool').id,
             bead=[[m.geom(f'bead_{i}_{j}').id for j in range(16)] for i in range(2)])
    if load_path:Q=np.load(ROOT/'path.npy',allow_pickle=False)
    WORKDATA=None

def ik():
    from scipy.optimize import least_squares
    from scipy.spatial.transform import Rotation
    setup(False); m=M; i=IDX; d=mj.MjData(m); q=i['q']; choose=np.array([0,1,2,8,9,10,11,12,13,14]); site=i['site']
    # Tip points outward for scooping; closure axis is vertical. Columns are hand axes.
    rotation=Rotation.from_euler('y',.51).as_matrix()@np.array([[0,0,-1],[-1,0,0],[0,1,0.]])
    lo=i['lo'][choose]+.012; hi=i['hi'][choose]-.012
    variant=np.array([-.04,.34,.20,.29,-.50,0.,-.55,-.52,-.05,.45]); rng=np.random.default_rng(292)
    def err(x,target,seed,weight=.12):
        d.qpos[q[choose]]=x; mj.mj_kinematics(m,d)
        rr=d.site_xmat[site].reshape(3,3)
        return np.r_[7*(d.site_xpos[site]-target),weight*Rotation.from_matrix(rotation@rr.T).as_rotvec(),.014*(x-seed)]
    solutions=[]
    for k in range(32):
        initial=np.clip(variant if k==0 else variant+rng.normal(0,.66,10),lo,hi)
        res=least_squares(err,initial,args=(PICK,variant),bounds=(lo,hi),max_nfev=135)
        sols=err(res.x,PICK,variant); solutions.append((float(np.linalg.norm(sols)),res.x,sols[:3]/7,sols[3:6]/.12))
    cost,bottom,pe,re=min(solutions,key=lambda r:r[0]); print('pickup IK',cost,pe,re)
    # Dynamic controller gets continuous joint references compiled offline in FK/IK only.
    pts=[PICK+[-.108,0,.255],PICK+[-.092,0,.075],PICK+[-.077,0,.004],PICK,PICK+[0,0,.132],PICK+[-.028,0,.235]]
    out=[]
    for target in pts:
        res=least_squares(err,bottom,args=(target,bottom),bounds=(lo,hi),max_nfev=95); px=err(res.x,target,bottom); print('path',target,px[:3]/7,px[3:6]/.12)
        row=np.zeros(22);row[choose]=res.x;row[15:22]=[-.13,.12,0,-.52,0,0,0]; out.append(row)
    np.save(ROOT/'path.npy',np.asarray(out)); print('saved',np.asarray(out))

# Small synthetic RGB camera: perspective rasterization of the current flex triangles and crate,
# with observed pixel colors only used for selection. No model ids are passed to the detector.
WIDTH=160; HEIGHT=128; F=93.; CAM_H=.63; TILT=.71
CF,SF=math.cos(TILT),math.sin(TILT)

def project(points,pose):
    c,s=math.cos(pose[2]),math.sin(pose[2]); xy=points[:,:2]-pose[:2]
    x=c*xy[:,0]+s*xy[:,1]-.09; y=-s*xy[:,0]+c*xy[:,1]; z=points[:,2]-CAM_H
    depth=CF*x-SF*z; up=SF*x+CF*z
    return np.c_[WIDTH/2-F*y/np.maximum(depth,.025),HEIGHT/2-F*up/np.maximum(depth,.025),depth]

def unproject(u,v,pose,z=.005):
    y=(WIDTH/2-u)/F; up=(HEIGHT/2-v)/F; dz=-SF+CF*up
    if dz>=-.025:return None
    dep=(z-CAM_H)/dz; x=.09+dep*(CF+SF*up); y=dep*y
    c,s=math.cos(pose[2]),math.sin(pose[2]);return pose[:2]+[c*x-s*y,s*x+c*y]

def camera(d,pose,spec,rng):
    canvas=Image.new('RGB',(WIDTH,HEIGHT),(89,100,113)); draw=ImageDraw.Draw(canvas); queue=[]
    for i in range(2):
        vs=d.flexvert_xpos[IDX['fverts'][i]]; uv=project(vs,pose); rgb=np.array(COLORS[i][:3])*255
        if i==0 and spec['kind']=='muted_target':rgb=np.array([163.,132.,116.])+spec['muted']*np.array([24.,-4.,-3.])
        rgb=tuple(np.clip(rgb*spec['light']+rng.normal(0,spec['noise'],3),0,255).astype(int))
        for v in IDX['elem'][i]:
            pts=uv[v]; z=float(pts[:,2].mean())
            if pts[:,2].min()>.035 and z<3.6 and pts[:,0].max()>0 and pts[:,0].min()<WIDTH:queue.append((z,pts[:,:2],rgb))
    x,y,z=.62,.16,.23; a,b,c=.13,.27,.23
    box=project(np.array([[x+i*a,y+j*b,z+k*c] for i,j,k in ((-1,-1,-1),(-1,-1,1),(-1,1,1),(-1,1,-1),(1,-1,-1),(1,-1,1),(1,1,1),(1,1,-1))]),pose)
    for inds in ([0,1,2,3],[4,5,6,7],[0,4,5,1],[2,6,7,3],[1,5,6,2]):
        pts=box[inds]
        if pts[:,2].min()>.035:queue.append((float(pts[:,2].mean()),pts[:,:2],(93,86,69)))
    for _,uv,rgb in sorted(queue,key=lambda i:-i[0]):draw.polygon([tuple(x) for x in uv],fill=rgb)
    return np.asarray(canvas,dtype=np.uint8)

def detect(im,pose,mode,requested=0):
    r,g,b=(im[:,:,k].astype(np.int16) for k in range(3)); colors=[(r-g>21)&(r-b>28)&(r>82),(b-r>50)&(b-g>23)]
    found=[]
    for i,mask in enumerate(colors):
        if i!=requested and mode=='guarded':continue
        ys,xs=np.nonzero(mask)
        if len(xs)<11:continue
        # Use the lower portion of the silhouette (nearest fabric edge), not its bounding-box centre.
        y=np.quantile(ys,.86); xx=xs[np.abs(ys-y)<2.4];
        if len(xx)<4:xx=xs
        u=float(np.median(xx)); xy=unproject(u,y,pose)
        if xy is not None and 1.10<xy[0]<2.55 and abs(xy[1])<.98:
            found.append((float(np.linalg.norm(xy-pose[:2])),xy,i,len(xs)))
    return min(found,key=lambda f:f[0]) if found else None

def configure(d,spec):
    m=M; idx=IDX; d.qpos[idx['q']]=Q[0];d.qpos[idx['bq']]=[0,spec['start_y'],spec['yaw']]
    for i,sl in enumerate(idx['fverts']):
        bid=m.flex_vertbodyid[sl]; rest=m.body_pos[bid].copy(); mid=rest.mean(axis=0); th=spec['theta'][i]; co,si=math.cos(th),math.sin(th)
        xy=(rest[:,:2]-mid[:2])@np.array([[co,si],[-si,co]])+(spec['target'] if i==0 else spec['decoy'])
        present=spec['kind'] in (('target_only','two_cloths','muted_target') if i==0 else ('two_cloths','decoy_only'))
        if not present: xy+=np.array([0.,18.+i*2])
        dz=spec['drop']+rest[:,2]-rest[:,2].min()+.021*np.cos(np.arange(16)*.39+i)**2
        for q,a in zip(idx['fq'][i],np.c_[xy-rest[:,:2],dz-rest[:,2]]): d.qpos[q:q+3]=a
    properties(spec)
    mj.mj_forward(m,d)

def properties(s):
    M.flex_friction[:,0]=[s['cloth_friction'],s.get('decoy_friction',s['cloth_friction'])]; M.geom_friction[IDX['pads'],0]=s['mu']
    if 'floor_mu' in s:
        M.geom_friction[IDX['floor'],0]=s['floor_mu']
    M.actuator_forcerange[22:24]=[-s['force'],s['force']]

def pinch_evidence(closing, opposed_now, cloth_z, relative_gap):
    return bool(closing and opposed_now and cloth_z>.088 and relative_gap<.088)

def world(j,keep=False,fault='',spec_override=None,on_frame=None):
    global WORKDATA
    spec=scenario(j) if spec_override is None else spec_override; mode=MODES[j%2]; rng=np.random.default_rng(spec['seed']+3020); m=M; idx=IDX
    requested=spec.get('requested',0); other=1-requested
    if WORKDATA is None:WORKDATA=mj.MjData(m)
    d=WORKDATA; mj.mj_resetData(m,d); configure(d,spec)
    flags=mj.mjtState.mjSTATE_INTEGRATION
    snapshot=np.empty(mj.mj_stateSize(m,flags)); warnings_total=0
    q, v, bq,bv=map(idx.get,('q','v','bq','bv')); lo,hi=idx['lo'],idx['hi']; caps=np.r_[19,23,23,3,3,3,2,2,13,16,12,14,7,7,6,11,13,9,10,6,6,5]
    kp=np.r_[210,310,270,28,25,26,16,16,230,240,165,160,70,75,75,70,95,60,68,35,35,35]; kd=np.r_[15,17,16,3,3,3,2,2,13,14,10,9,5,5,5,7,8,6,6,4,4,4]
    ps=Q[0].copy(); node=0; state='navigate'; started=-1.; sel=None; stable_sight=0; est=None; last_seen=0.; ready_steps=0; reached=False; selection_x=selection_y=None; path=0.; yaw_path=0.
    waypoints=((.08,-.72),(.60,-.78),(1.16,-.72)); frames=[]; cams=[]; statuses=[]; peak=[0.,0.]; hold=[0,0]; longest=[0,0]; pad=[0,0]; paired=[0,0]; wallhits=groundhits=0; minz=1.; first='none'; wrap=0; t_ready=0.; err=0.; ws=time.time(); tick=0; debug=[]; result_time=14.2
    goal=np.array(waypoints[0]); theta=0.; base_previous=d.qpos[bq].copy(); speed=0.; turn=0.
    pinch_hold=[0,0]; pinch_max=[0,0]; normal=np.zeros(6); latest_rgb=None; current=[False,False]; ending=[0,0]
    for step in range(round(14.2/DT)):
        if step%128==0:
            mj.mj_getState(m,d,snapshot,flags)
            warnings_total+=sum(int(w.number) for w in d.warning)
            yield step
            mj.mj_resetData(m,d)
            properties(spec)
            mj.mj_setState(m,d,snapshot,flags);mj.mj_forward(m,d)
        t=step*DT; pose=d.qpos[bq]; vel=d.qvel[bv]; gp=d.site_xpos[idx['site']]
        if step%TICKS==0:
            tick+=1; path+=float(np.linalg.norm(pose[:2]-base_previous[:2])); yaw_path+=abs(angle(pose[2]-base_previous[2]));base_previous=pose.copy()
            if state=='navigate':
                if np.linalg.norm(pose[:2]-goal)<.11:
                    node+=1
                    if node<len(waypoints):goal=np.array(waypoints[node])
                    else:state='scan'; t_ready=t; goal=pose[:2].copy();theta=.41
            if state in ('scan','dock'):
                im=camera(d,pose,spec,rng); latest_rgb=im; det=detect(im,pose,mode,requested)
                if det:
                    _,xy,which,pix=det
                    if which==sel and est is not None and np.linalg.norm(est-xy)<.13:
                        stable_sight+=1; est=.50*est+.50*xy
                    else:stable_sight=1;est=xy;sel=which
                    last_seen=t
                elif t-last_seen>.28:
                    stable_sight=0
                if state=='scan':
                    theta=.42+.55*math.sin(2.4*(t-t_ready))
                    if stable_sight>=(3 if mode=='guarded' else 1):state='dock';t_ready=t
                    elif t-t_ready>2.25:state='abstain';result_time=t+.36; goal=pose[:2].copy();theta=pose[2]
                if state=='dock':
                    if est is not None:
                        goal=est-PICK[:2]+np.array([.048,0.]);theta=0.
                        err=float(np.linalg.norm(pose[:2]-goal))
                        ready_steps=ready_steps+1 if err<.025 and abs(angle(pose[2]))<.070 and np.linalg.norm(vel[:2])<.13 and t-last_seen<.40 else 0
                        if ready_steps>=3:
                            state='reach';started=t;reached=True; selection_x,selection_y=map(float,est); goal=pose[:2].copy();theta=0.
                    if t-t_ready>5.0 and state=='dock':state='dock_timeout';result_time=t+.35;goal=pose[:2].copy();theta=pose[2]
            delta=goal-pose[:2]; dist=float(np.linalg.norm(delta))
            if state=='navigate':
                theta=math.atan2(delta[1],delta[0]); speed=min(.86,2.6*dist)*max(0.,math.cos(angle(theta-pose[2])))**3
            elif state=='dock' and dist>.09:
                heading=math.atan2(delta[1],delta[0]); theta=heading; speed=min(.57,2.2*dist)*max(0.,math.cos(angle(theta-pose[2])))**4
                if dist<.22: theta=angle(heading*float(np.clip((dist-.09)/.13,0,1)));speed=min(speed,.35)
            else:speed=0.
            turn=float(np.clip(5.*angle(theta-pose[2]),-3.4,3.4))
            if keep:
                frames.append(d.qpos.copy());cams.append(camera(d,pose,spec,np.random.default_rng(11)));statuses.append((t,state,int(sel if sel is not None else -1)))
                debug.append([t,*gp,*pose,*goal,err,max(peak)])
        if on_frame and step%36==0:
            on_frame(d,t,state,peak[requested],pinch_max[requested]*DT,latest_rgb,current[requested],sel)
        if t>=result_time:break
        if reached:
            at=t-started
            # time, reference index: hover -> align -> low approach -> slide under edge -> close -> lift -> hold.
            marks=(0.,.50,1.12,1.98,2.40,3.42,3.98,4.64); pos=(0,1,2,3,3,4,5,5)
            k=min(max(int(np.searchsorted(marks,at,side='right')-1),0),len(marks)-2)
            ps=Q[pos[k]]+(Q[pos[k+1]]-Q[pos[k]])*smooth((at-marks[k])/(marks[k+1]-marks[k])); grip=-.038*float(smooth((at-1.96)/.84))
            if at>4.67:result_time=min(result_time,t+.001)
        else:grip=0.
        d.ctrl[:22]=np.clip(d.qfrc_bias[v]+kp*(np.clip(ps,lo,hi)-d.qpos[q])-kd*d.qvel[v],-caps,caps)
        d.ctrl[22:24]=[0.,0. if fault=='no_grip' else grip]
        c,s=math.cos(pose[2]),math.sin(pose[2]); h=np.array([c,s]); lat=np.array([-s,c]);
        if state=='dock' and np.linalg.norm(goal-pose[:2])<.105:
            # Low-speed docking: short omnidirectional corrections on the planar test base.
            move=np.clip(2.95*(goal-pose[:2]),-.24,.24)
        elif state=='reach':move=np.clip(4.5*(goal-pose[:2]),-.18,.18)
        else:move=speed*h
        d.ctrl[24:26]=np.clip(145*(move-vel[:2]),-110,110);d.ctrl[26]=np.clip(35*(turn-vel[2]),-54,54)
        mj.mj_step(m,d)
        if not np.isfinite(d.qpos).all() or abs(d.time-(step+1)*DT)>DT*.4:break
        current=[False,False]
        if d.ncon:
            # Both jaws must touch collision vertices of the same cloth.
            ca=d.contact; geom=ca.geom; active=ca.dist<.0012
            hit0=np.any(geom==idx['pads'][0],axis=1)&active;hit1=np.any(geom==idx['pads'][1],axis=1)&active
            floor=np.any(geom==idx['floor'],axis=1)&active
            groundhits+=int(np.any(floor&(hit0|hit1))); wallhits+=int(np.any(np.any(geom==idx['crate'],axis=1)&active&np.any(geom==idx['bp'],axis=1)))
            for ci in range(2):
                ids=idx['bead'][ci]; is_f=((geom[:,0]>=ids[0])&(geom[:,0]<=ids[-1]))|((geom[:,1]>=ids[0])&(geom[:,1]<=ids[-1])); hits=(bool(np.any(hit0&is_f)),bool(np.any(hit1&is_f)))
                pad[ci]+=int(any(hits));paired[ci]+=int(all(hits))
                if all(hits) and first=='none' and reached:first=str(ci)
                if reached and all(hits) and t-started>2.35:
                    g0,g1=idx['pads']; axis=d.geom_xpos[g1]-d.geom_xpos[g0]; axis/=max(1e-8,np.linalg.norm(axis))
                    signs=[False,False]
                    for pi,(hit,gid) in enumerate(((hit0,g0),(hit1,g1))):
                        for k in np.flatnonzero(hit&is_f):
                            mj.mj_contactForce(m,d,int(k),normal)
                            con=ca[int(k)]; vec=con.frame[:3]*(1 if geom[k,0]==gid else -1)
                            if normal[0]>.045 and (vec@axis)*(1 if pi==0 else -1)>.45:signs[pi]=True;break
                    current[ci]=all(signs)
        if reached and t-started>2.35:
            minz=min(minz,float(gp[2]));
            for ci,sl in enumerate(idx['fverts']):
                vv=d.flexvert_xpos[sl]; zz=np.sort(vv[:,2]); z=float(zz[2]); peak[ci]=max(peak[ci],z)
                gap=float(np.min(np.linalg.norm(vv-gp,axis=1))); close=gap<.088
                lifted=z>.088 and close and paired[ci]>=3
                hold[ci]=hold[ci]+1 if lifted else 0;longest[ci]=max(longest[ci],hold[ci])
                verified=pinch_evidence(grip<-.01 and fault not in ('no_grip','no_jaw_contact'),current[ci],z,gap)
                pinch_hold[ci]=pinch_hold[ci]+1 if verified else 0
                pinch_max[ci]=max(pinch_max[ci],pinch_hold[ci]); ending[ci]=pinch_hold[ci]
    warnings=warnings_total+sum(int(x.number) for x in d.warning); good=not warnings and np.isfinite(d.qpos).all() and abs(d.time-step*DT)<DT*1.8
    target_expected=spec['kind'] in (('target_only','two_cloths','muted_target') if requested==0 else ('two_cloths','decoy_only')); wrong_reach=bool(reached and sel==other); good_lift=longest[requested]*DT>=.40 and hold[requested]*DT>=.18; wrong_lift=longest[other]*DT>=.40
    strict=pinch_max[requested]*DT>=.40 and ending[requested]*DT>=.18
    if not good:out='numerical'
    elif wallhits>2:out='base_collision'
    elif wrong_lift:out='wrong_lift'
    elif wrong_reach or paired[other]>=3:out='wrong_reach'
    elif not target_expected and not reached:out='correct_abstain'
    elif not reached:out=state if state!='abstain' else 'missed_target'
    elif not good_lift:out='lost_cloth' if longest[requested]*DT>=.40 else 'no_lift'
    else:out='pickup'
    row=dict(trial=j,seed=spec['seed'],kind=spec['kind'],mode=mode,outcome=out,success=out in ('pickup','correct_abstain'),fault=fault,
             base_m=round(path,5),yaw_rad=round(yaw_path,4),base_wall_steps=wallhits,pad_floor_steps=groundhits,reach=reached,selected=sel if reached else None,confirmed_pinch_first=first,
             target_peak_m=round(peak[0],5),decoy_peak_m=round(peak[1],5),target_hold_s=round(longest[0]*DT,4),target_end_hold_s=round(hold[0]*DT,4),
             decoy_hold_s=round(longest[1]*DT,4),target_contact_steps=pad[0],decoy_contact_steps=pad[1],target_bilateral_steps=paired[0],decoy_bilateral_steps=paired[1],
             steps=round(d.time/DT),sim_s=round(d.time,3),wall_s=round(time.time()-ws,4),wall_start_unix=ws,wall_end_unix=time.time(),pid=os.getpid(),warnings=warnings,
             goal_x=selection_x,goal_y=selection_y,target_x=float(spec['target'][0]),target_y=float(spec['target'][1]),end_state=state)
    if keep:return row,np.array(frames),np.array(cams),statuses,np.array(debug)
    if spec_override is not None:
        row.update(requested=requested,peak_m=round(peak[requested],4),lift_s=round(longest[requested]*DT,3),pinch_s=round(pinch_max[requested]*DT,3),pinch_end_s=round(ending[requested]*DT,3),verified_pinch=bool(strict and out=='pickup'))
    return row

def run_one(j,keep=False,fault=''):
    gen=world(j,keep,fault)
    while True:
        try:next(gen)
        except StopIteration as stop:return stop.value

BARRIER=None
def shard(spec):
    ids,dest=spec; active={j:world(j) for j in ids};rows=[]
    for gen in active.values():assert next(gen)==0
    now=time.time(); BARRIER.wait(timeout=300); synced=time.time(); rounds=0
    while active:
        rounds+=1
        for j,gen in list(active.items()):
            try:next(gen)
            except StopIteration as s:rows.append(s.value);del active[j]
        if rounds%4==0:
            Path(dest,f'shard-{ids[0]}-progress.json').write_text(json.dumps({'allocated':len(ids),'finished':len(rows),'rounds':rounds}))
    fn=Path(dest,f'shard-{ids[0]}.json');fn.write_text(json.dumps({'first_runnable':now,'barrier_release':synced,'rows':rows}))
    return rows

def init_shard(barrier,compile_model):
    global BARRIER
    BARRIER=barrier
    if compile_model:setup()

def batch(args):
    out=Path(args.out);out.mkdir(parents=True,exist_ok=False); ids=list(range(args.start,args.start+args.count)); start=time.perf_counter();rows=[]
    canfork='fork' in mp.get_all_start_methods()
    if canfork:setup()
    ctx=mp.get_context('fork' if canfork else 'spawn'); workers=min(args.workers,args.count)
    barrier=ctx.Barrier(workers) if args.together else None
    with ProcessPoolExecutor(max_workers=workers,mp_context=ctx,initializer=init_shard,initargs=(barrier,not canfork)) as ex:
        with open(out/'trials.csv','w',newline='',encoding='utf-8') as f:
            writer=None
            if args.together:
                work=((ids[k::workers],str(out)) for k in range(workers)); records=(row for group in ex.map(shard,work) for row in group)
            else:records=ex.map(run_one,ids,chunksize=2)
            for row in records:
                if writer is None:writer=csv.DictWriter(f,fieldnames=list(row));writer.writeheader()
                writer.writerow(row); rows.append(row)
                if len(rows)%20==0:f.flush()
                if len(rows)%100==0:print(len(rows),round(time.perf_counter()-start,1),flush=True)
    by=defaultdict(Counter);by_kind=defaultdict(Counter)
    for r in rows:by[r['mode']][r['outcome']]+=1;by_kind[r['mode']+'/'+r['kind']][r['outcome']]+=1
    events=sorted([(r['wall_start_unix'],1) for r in rows]+[(r['wall_end_unix'],-1) for r in rows]); active=concurrent=0
    for _,v in events:active+=v;concurrent=max(active,concurrent)
    summ=dict(trials=len(rows),seeds=len({r['seed'] for r in rows}),workers=workers,together=args.together,measured_concurrent_worlds=concurrent,wall_seconds=time.perf_counter()-start,
              physics_steps=sum(r['steps'] for r in rows),any_warnings=sum(r['warnings'] for r in rows),by_mode=by,by_kind=by_kind)
    (out/'summary.json').write_text(json.dumps(summ,indent=2)+'\n');print(json.dumps(summ))

def main():
    ap=argparse.ArgumentParser();ap.add_argument('kind',choices=('ik','one','batch'));ap.add_argument('--count',type=int,default=1000);ap.add_argument('--workers',type=int,default=16);ap.add_argument('--start',type=int,default=0);ap.add_argument('--out',default='run');ap.add_argument('--fault',choices=('', 'no_grip'),default='');ap.add_argument('--together',action='store_true'); args=ap.parse_args()
    if min(args.count,args.workers)<1 or args.start<0:ap.error('count/workers must be positive and start nonnegative')
    if args.kind=='ik':ik()
    elif args.kind=='batch':batch(args)
    else:
        setup();r,frames,im,stat,debug=run_one(args.start,True,args.fault);out=Path(args.out);out.mkdir(parents=True,exist_ok=True)
        np.savez_compressed(out/f'{args.start}_{args.fault}.npz',q=frames,rgb=im,status=np.array(stat),debug=debug);print(json.dumps(r))

if __name__=='__main__':main()
