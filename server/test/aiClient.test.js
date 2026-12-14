import test from 'node:test';
import assert from 'node:assert/strict';
import { getAiIntelligence } from '../src/aiClient.js';
test('AI client fails closed when service URL is absent',async()=>{const old=process.env.AI_SERVICE_URL;delete process.env.AI_SERVICE_URL;try{const result=await getAiIntelligence({symbol:'TEST',candles:[],technicalScore:90,side:'LONG',marketRegime:'BULLISH'});assert.equal(result.status,'DISABLED')}finally{if(old!==undefined)process.env.AI_SERVICE_URL=old}});
