"""Fit an angle-only, circular kernel regressor on fresh, no-image RX1 trials."""
import os,sys,json,math,subprocess,concurrent.futures
from pathlib import Path
os.chdir(Path(__file__).parent)
def trial(angle):
    text=subprocess.check_output([sys.executable,'sim.py','red',str(angle),'contact','headless'],env={**os.environ,'OPENBLAS_NUM_THREADS':'1','MUJOCO_GL':'egl'},text=True,timeout=100)
    result=next(row['result'] for row in map(json.loads,text.splitlines()) if row['type']=='result')
    assert not result['warnings'] and result['seed']==961320
    return [angle,round(result['target_peak_m']*100,4),result['outcome']]
if __name__=='__main__':
    # Fixed angle grid; no challenge position (90, 121.715..., 145, 166.715...) included.
    with concurrent.futures.ThreadPoolExecutor(6) as pool:
        data=list(pool.map(trial,range(3,180,6)))
    Path('training.json').write_text(json.dumps(data,indent=1)+'\n')
    print(len(data),sum(1 for a,h,y in data if y=='pickup'),sorted(data,key=lambda r:-r[1])[:6])
