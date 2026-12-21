import {test} from 'node:test';import assert from 'node:assert/strict';
import {predict} from './predict.mjs';import {readFileSync} from 'node:fs';import {ANGLES,recoveryProgram} from './recovery.mjs';
const rows=JSON.parse(readFileSync('training.json'));
test('height-only lesson uses recorded outcomes, only on a scored hold',async()=>{
 const {auditPeaks}=await import('./recovery.mjs');
 assert.deepEqual(auditPeaks(rows),{above:5,held:1});
 assert.deepEqual(auditPeaks([[0,8.8,'no_lift'],[1,10,'no_lift']]),{above:1,held:0});
 assert.match(recoveryProgram({phase:'lift'}),/HeightAudit/);
 assert.doesNotMatch(recoveryProgram({phase:'unscored'}),/HeightAudit/);
});
test('no exact requested angle in training; same scene counterfactual',()=>{assert.equal(new Set(rows.map(x=>x[0])).size,30);for(const x of ANGLES)assert.ok(!rows.some(([a])=>a===x));assert.equal(predict(rows,ANGLES[1]).toFixed(2),'4.57');assert.equal(predict(rows,ANGLES[2]).toFixed(2),'6.93')});
test('OpenUI offers an AI comparison only after a choice',()=>{assert.doesNotMatch(recoveryProgram({}),/ModelCall/);assert.match(recoveryProgram({turn:45}),/ModelCall/);assert.match(recoveryProgram({phase:'lift',turn:45}),/CompareModel/)});
