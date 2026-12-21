# What we measured

Three fresh trials each at 77° and 45° per build, on a Linux x86-64 Xeon E5-2696 v2 host pinned to logical CPUs 12 and 13. `MUJOCO_GL=egl`, `LIBGL_ALWAYS_SOFTWARE=1`, `GALLIUM_DRIVER=llvmpipe`, `LP_NUM_THREADS=2`, `OPENBLAS_NUM_THREADS=1`, `OMP_NUM_THREADS=1`. Python 3.13.12 and MuJoCo 3.3.7. Runtime GL readback was `llvmpipe (LLVM 20.1.2, 256 bits)` on all twelve trials. GNU time wall time includes interpreter/process startup, physics, rendering and JPEG serialization; excludes browser/network. These are small sequential runs on a shared host, not a device guarantee or a population estimate.

| Capture path | Resolution | Median process wall | Frames per run |
| --- | --- | ---: | ---: |
| Previous pickup camera | 960 × 640, original shadow and multisampling configuration, JPEG quality 83 | 12.43 s | 23 |
| Optimized pickup camera | 640 × 424, shadows and multisampling disabled, JPEG quality 80 | 7.325 s | 23 |

The median sum of decoded JPEG packet bytes fell 48.6%. Pairwise results matched exactly for seed, physics step count and time, peak lift, hold time, end hold, outcome, force-verified pinch flag, and warnings. These are **capture** changes, not solver speedups or changed physics fidelity. The fixed advanced camera path was not this benchmark.

## Reproduce one optimized trial

From the repo after installing the requirements, select two logical CPUs available to your process (`taskset -pc $$`). Replace `12,13` if needed.

```sh
MUJOCO_GL=egl LIBGL_ALWAYS_SOFTWARE=1 GALLIUM_DRIVER=llvmpipe \
LP_NUM_THREADS=2 OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 \
/usr/bin/time -f 'wall=%e s peak_RSS=%M KiB' \
taskset -c 12,13 .venv/bin/python -u sim.py red 121.71566761482687 contact challenge > run.jsonl
```

Use `90` instead of `121.71566761482687` for the 77° turn. These are absolute yaw inputs, measured relative to the starting 166.7157° in the UI. Compare `type=engine`, `type=result`, and `type=done`. To reproduce the earlier capture on a disposable copy, set `PICKUP_SIZE = (960, 640)`, remove the `if challenge` block that changes `offsamples` and `light_castshadow`, and restore its JPEG quality to 83. Do not modify the solver or the callback schedule. Raw measurements are in [benchmark.json](benchmark.json).
