import test from 'node:test';
import assert from 'node:assert/strict';
import {compose,trialSpec,studySpec,observed,REFERENCE,ROTATED,PROMPTS} from './intent.mjs';

test('inspection, angle experiment and target audit compile to distinct OpenUI controls',()=>{
 const a=compose('Inspect the failed pinch'), b=compose('Compare the pickup after rotating back 45°'), c=compose('Predict what happens with only the blue decoy');
 assert.match(a.code,/ContactProbe/); assert.doesNotMatch(a.code,/Execute/);
 assert.match(b.code,/AngleEdit/); assert.equal(b.angle,REFERENCE);
 assert.match(c.code,/SelectionTest/); assert.equal(c.layout,'blue');
 assert.match(c.code,/Execute/); assert.equal(compose('Test both cloths').layout,'both');
});
test('only bounded trial settings are admitted',()=>{
 assert.deepEqual(trialSpec({angle:ROTATED}),{angle:ROTATED,contact:true,layout:'red'});
 for(const raw of [{angle:181},{angle:'10'},{angle:0,layout:'empty'},{angle:0,contact:1},{angle:0,command:'other'}]) assert.throws(()=>trialSpec(raw));
 for(const q of ['weather','run servo','Rotate 45° to 181°'])assert.throws(()=>compose(q));
});
test('pair protocol applies exactly one change and preserves the prediction',()=>{
 const a=compose(PROMPTS.pair),b=compose(PROMPTS.selection);
 assert.match(a.code,/YawProtocol/);assert.doesNotMatch(a.code,/TargetProtocol/);assert.match(b.code,/TargetProtocol/);assert.doesNotMatch(b.code,/YawProtocol/);
 assert.equal(compose('A/B cloth rotation to 90°').angle,90);
 const yaw=studySpec({kind:'yaw',angle:a.angle,prediction:'Both lift'});
 assert.deepEqual(yaw.takes,[{angle:ROTATED,contact:true,layout:'red'},{angle:REFERENCE,contact:true,layout:'red'}]);
 const presence=studySpec({kind:'selection',prediction:'Wait in A, reach in B'});
 assert.deepEqual(presence.takes,[{angle:REFERENCE,contact:true,layout:'blue'},{angle:REFERENCE,contact:true,layout:'both'}]);
 for(const bad of [{kind:'yaw',angle:ROTATED,prediction:'Both lift'},{kind:'yaw',angle:90},{kind:'selection',angle:90,prediction:'Wait in A, reach in B'},{kind:'selection',prediction:'Only B lifts'},{kind:'__proto__',prediction:'Both lift'}])assert.throws(()=>studySpec(bad));
 assert.equal(observed('yaw',{warnings:0,outcome:'no_lift'},{warnings:0,outcome:'pickup'}),'Only B lifts');
 assert.equal(observed('selection',{warnings:0,reach:false},{warnings:0,reach:true,outcome:'no_lift'}),'Wait in A, reach in B');
 assert.equal(observed('yaw',{warnings:1,outcome:'numerical'},{warnings:0,outcome:'pickup'}),null);
});
