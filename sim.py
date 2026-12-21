"""Render the unchanged Workbench rollout with two presentation-only cameras."""
import json
import math
import sys
import time
from pathlib import Path
import os

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / 'workbench'))
import studio
import bench
import mujoco as mj
import numpy as np

OVERVIEW = (135, -21, 1.82)
DETAIL = (136, -34, .83)
WIDTH, HEIGHT = 960, 640
PICKUP_SIZE = (640, 424)


def presentation(m):
    # All edits below are visual fields, never contact shapes or solver parameters.
    m.vis.headlight.ambient[:] = [.28, .30, .33]
    m.vis.headlight.diffuse[:] = [.40, .41, .43]
    m.vis.headlight.specular[:] = [.17, .17, .17]
    m.vis.quality.shadowsize = 1024
    m.light_castshadow[:] = [1, 0]
    m.light_diffuse[:] = [[.77, .74, .68], [.31, .40, .53]]
    m.light_dir[:] = [[-.47, .28, -.837], [.30, -.60, -.742]]
    m.geom('floor').rgba[:] = [.18, .20, .22, 1]
    m.geom('crate').rgba[:] = [.32, .34, .35, 1]
    m.geom('deck').rgba[:] = [.18, .36, .40, 1]
    for name in ('finger_pad_0', 'finger_pad_1'):
        m.geom(name).rgba[:] = [.22, .36, .39, 1]


def ornament(scene, pos, size, color):
    if scene.ngeom >= scene.maxgeom:
        raise RuntimeError('Render-only geometry limit')
    mj.mjv_initGeom(scene.geoms[scene.ngeom], mj.mjtGeom.mjGEOM_BOX, np.asarray(size, dtype=float), np.asarray(pos, dtype=float), np.eye(3).ravel(), np.asarray(color, dtype=np.float32))
    scene.ngeom += 1


def stage_overlay(scene):
    # World-aligned floor marks and trim on existing fixture. Nothing added to MjModel.
    for n in range(-9, 22):
        bold = n % 5 == 0
        color = (.20, .23, .26, 1) if bold else (.15, .17, .19, 1)
        w = .0024 if bold else .0010
        ornament(scene, (.8, n*.2, .00045), (3.4, w, .0004), color)
        ornament(scene, (n*.2, 0, .00045), (w, 3.4, .0004), color)
    # A narrow edge extrusion and four feet make the collision fixture readable.
    ornament(scene, (.62, .16, .455), (.133, .273, .006), (.33, .39, .42, 1))
    for x in (.506, .734):
        for y in (-.086, .406):
            ornament(scene, (x,y,.025), (.022,.024,.026), (.09,.11,.13,1))
    for x in (.60, .64, .68, .72):
        ornament(scene, (x,-.111,.423), (.012,.0015,.0028), (.42,.34,.19,1))


def run(layout, angle, contact, emit, preview=None, images=True, challenge=False):
    spec = studio.parse(dict(layout='lift_example', angle=angle, no_contact=not contact,
                             present=layout!='blue', decoy=layout!='red', command='pick up red cloth'))
    bench.setup(material=spec['material'])
    m, ids = bench.M, bench.IDX
    beads = [g for row in ids['bead'] for g in row]
    if not contact:
        m.geom_contype[beads] = 0
        m.geom_conaffinity[beads] = 0
    opts = mj.MjvOption(); opts.geomgroup[5] = 0
    for flag in (mj.mjtVisFlag.mjVIS_FLEXVERT, mj.mjtVisFlag.mjVIS_FLEXEDGE):
        opts.flags[flag] = False
    opts.flags[mj.mjtVisFlag.mjVIS_FLEXFACE] = True
    cam = mj.MjvCamera(); cam.type = mj.mjtCamera.mjCAMERA_FREE
    presentation(m)
    width, height = PICKUP_SIZE if challenge else (WIDTH, HEIGHT)
    if challenge:
        # Presentation only: a smaller framebuffer, no MSAA or shadow map.
        m.vis.quality.offsamples = 0
        m.light_castshadow[:] = 0
    began = time.perf_counter()
    from contextlib import nullcontext
    with (mj.Renderer(m, width=width, height=height, max_geom=1500) if images else nullcontext(None)) as renderer:
        if renderer is not None:
            from OpenGL import GL
            name = GL.glGetString(GL.GL_RENDERER)
            emit(dict(type='engine',renderer=name.decode() if name else 'Unknown GL renderer', width=width,height=height,cameras=['wide','hand'] if challenge else ['workcell','hand']))
        def shot(d,look,params):
            cam.lookat[:] = look
            cam.azimuth, cam.elevation, cam.distance = params
            renderer.update_scene(d, camera=cam, scene_option=opts)
            stage_overlay(renderer.scene)
            return renderer.render()
        def callback(d,t,state,height,pinch,rgb,opposed,selected):
            base = d.qpos[ids['bq']]
            b = d.body('right_hand_link').xpos
            site = d.site('right_tool').xpos
            look = [base[0]+.26,base[1]-.07,.49]
            hand = b*.58 + site*.42
            if state in ('reach','abstain','dock','scan'):
                hand = hand*.80 + np.array([*spec['target'], .11])*.20
            if preview is not None:
                from PIL import Image
                frame,take = preview
                k = round(t/.144)
                if k==frame:
                    root = ROOT/'qa'/'camera'
                    root.mkdir(exist_ok=True)
                    for theta in (45, 75, 100, 115, 135, 160, 205, 315):
                        Image.fromarray(shot(d,look,(theta,-21,1.82))).save(root/f'{take}-{theta}.jpg',quality=92)
                    Image.fromarray(shot(d,hand,DETAIL)).save(root/f'{take}-hand.jpg',quality=92)
                return
            packet = dict(type='frame',time=round(t,3),stage=state,height=round(height*100,3),pinch=round(pinch,3),opposed=bool(opposed),selected=selected,base=[round(float(v),4) for v in base],tool=[round(float(v),4) for v in site])
            # Same third-lowest vertex as the solver's scoring; here sampled for the trace only.
            packet['clearance'] = round(float(np.partition(d.flexvert_xpos[ids['fverts'][0],2],2)[2])*100,3) if layout!='blue' else None
            if challenge and (state!='reach' or t<9.35):return
            if renderer is not None and challenge:
                packet['hand'] = studio.jpeg(shot(d,hand,DETAIL),90)
                packet['wide'] = studio.jpeg(shot(d,look,OVERVIEW),88)
            elif renderer is not None:
                packet['view'] = studio.jpeg(shot(d,look,OVERVIEW),84)
                packet['hand'] = studio.jpeg(shot(d,hand,DETAIL),80)
            emit(packet)
        g = bench.world(1, fault='' if contact else 'no_jaw_contact', spec_override=spec, on_frame=callback)
        while True:
            try: next(g)
            except StopIteration as done:
                row = done.value
                break
    emit(dict(type='result',result=row,settings=dict(scene=spec['scene'],layout=spec['kind'],red_angle_deg=math.degrees(spec['theta'][0]),contact_disabled=not contact,material=spec['material'],red_xy=spec['target'].tolist(),blue_xy=spec['decoy'].tolist(),cloth_friction=spec['cloth_friction'],floor_friction=spec['floor_mu'],requested='red')))
    emit(dict(type='done',seconds=round(time.perf_counter()-began,3)))
    return row


if __name__ == '__main__':
    def emit(packet):
        print(json.dumps(packet,separators=(',',':'),allow_nan=False),flush=True)
    layout, angle, mode, *flags = sys.argv[1:]
    run(layout,float(angle),mode=='contact',emit,preview=(int(flags[0]),flags[1]) if flags and flags[0] not in ('headless','challenge') else None,images=flags!=['headless'],challenge=flags==['challenge'])
