# RX1 Pickup Lab · Robot grasp simulation with OpenUI

[Run the updated simulator](https://everyone-identifies-orlando-grateful.trycloudflare.com/) · [Watch the updated demo](https://github.com/AalindOg/rx1-pickup-lab/releases/download/v2.0.0/RX1-vs-AI.mp4) · [OpenUI program builder](recovery.mjs) · [Prediction model](predict.mjs)

Updated after submission. [Original simulator source](https://github.com/AalindOg/rx1-pickup-lab/tree/91fd020622e2d29cb73a6f79c00aec6878b2de4a) · [Original video](https://github.com/AalindOg/rx1-pickup-lab/releases/download/v2.0.0/Original-RX1-vs-AI.mp4)

![The original miss next to the fresh simulation and its measured lift](docs/hold.png)

**Burn The Chat · Wildcard.** The hosted simulator is a temporary CPU-backed preview. The clip shows real browser interaction with a recorded baseline, two fresh solves and synthetic narration. One job runs at a time. The local install below works independently of the link.

Rotate the red cloth and rerun the same robot motion. A small model predicts the lift, MuJoCo measures it, and OpenUI turns the result into controls for diagnosing the miss or inspecting the hold.

1. Watch the two cameras on the recorded miss. Drag the cloth to 77°, predict a lift, run it. The model estimated 6.93 cm; our run reached 6.49 cm, below the 8.8 cm line. Switch to Close-up and inspect the miss.
2. Try the smaller 45° turn. The model estimates just 4.57 cm. Predict a lift anyway. In this scene the cloth reached 15.36 cm and held for 1.436 s. The stricter force-verified pinch test still failed.
3. Open “See the live OpenUI program”. The controls now let you inspect the hold, scrub synchronized cameras, and export the run. Reset to test a different choice. A turn is relative to the starting orientation and rounded for display; the export includes exact solver settings.

**Post-submission update:** After a successful lift, guess how many training trials above 8.8 cm actually held. Expand **See measured peaks** to check the five rows in `training.json`. Four cleared the line without passing. These are training examples, not a test of model accuracy. The camera replay and solver times belong to your own retry.

### Where AI and OpenUI fit

`fit.py` collected 30 headless MuJoCo trials for the same cotton scene, seed and scripted control policy. `training.json` is the fitted nonparametric model's reference set. `predict.mjs` runs Gaussian kernel regression in the browser on the circular cloth angle modulo 180°, bandwidth 6°. It predicts peak height, not a probability, force, motor command or hold duration. Demo angles are not exact training samples; the demo outcomes were known during design. This illustrates a failure of interpolation, not a blind benchmark or real-world validation. To regenerate the reference set, run `.venv/bin/python fit.py` before building.

`recovery.mjs` composes OpenUI Lang from user choices and measured outcomes. `challenge.jsx` registers the actual `ModelCall`, `MissProbe`, `CompareModel`, `HoldProbe` and evidence controls and renders them with @openuidev/react-lang. No LLM generates the program. `sim.py` streams two software-rendered cameras from a fresh MuJoCo run. The wide and detail cameras sample the same state. The visible RX1 model uses a simulated mobile base and simplified parallel contact pads, not a fully articulated fingertip grasp. Only the opening example is recorded. No motors or hardware involved. The comparison tests lift above 8.8 cm with the controller's proximity and contact conditions for at least 0.40 s, including at least 0.18 s at the end. See workbench/bench.py for the stricter force test.

## Run it locally

Tested on Linux x86-64 with Node 22.12+/24, Python 3.13 and Mesa EGL/llvmpipe. No discrete GPU or Open WebUI required.

```sh
python3.13 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
npm ci
node --test intent.test.mjs predict.test.mjs
npm run build
RX1_PYTHON="$PWD/.venv/bin/python" PORT=8767 node server.mjs
```

Open `http://127.0.0.1:8767/`. **Full workbench** opens the advanced paired tests. For browser acceptance, install Playwright and Chromium separately, set `PLAYWRIGHT_MODULE` to its module path and `RIG_TEST_URL` to the running origin, then run `node qa/recovery.mjs`.

## Limits and credits

One controlled cloth scene and a scripted controller, not learned control. Cloth contact uses approximations. The 45° trial met the lift-and-hold rule (1.436 s) but did **not** pass the stricter force-verified pinch check. No hardware was controlled or validated. RX1 assets are derived from [Red Rabbit Robotics RX1](https://github.com/Red-Rabbit-Robotics/rx1/tree/f74b7a96d18c52fbf12b6efc70b3652e66a740ff); see the [upstream license](workbench/RX1-UPSTREAM-LICENSE) and [attribution](THIRD-PARTY.md).
