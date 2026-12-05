"use strict";
const test=require("node:test"); const assert=require("node:assert/strict");
const {ByzPGIntrinsicFourAgent,rfaAggregate}=require("../script/ByzPGIntrinsicFourAgent");

test("authors-code RFA constants are reproduced",()=>{
    const result=rfaAggregate([Float64Array.from([0,0]),Float64Array.from([0.1,0]),Float64Array.from([100,100])],8,0.1);
    assert.ok(result[0]<1&&result[1]<1);
});

test("continuous intrinsic-four ByzPG port produces and applies finite PG gradients",()=>{
    const agent=new ByzPGIntrinsicFourAgent({stateSize:2,actionDimension:1,hiddenUnits:[4],seed:"TEST",fixedStd:0.2});
    try { const before=agent.extractParameters(); const trajectory={states:[[0,0],[1,0]],actions:[[0.1],[-0.1]],rewards:[1,0.5]};
        const gradient=agent.largeEstimate([trajectory]); assert.equal(gradient.length,before.length);
        assert.ok([...gradient].every(Number.isFinite)); agent.applyGradient(gradient); const after=agent.extractParameters();
        assert.ok(after.some((value,index)=>value!==before[index])); }
    finally { agent.dispose(); }
});
