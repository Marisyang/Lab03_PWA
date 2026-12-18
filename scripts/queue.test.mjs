import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enqueueAnswer, flushQueue, getQueue, updateFailed, DONE } from '../frontend-src/offlineQueue.js';

function memory() {
  const keys = new Map();
  return {getItem:key=>keys.get(key) ?? null, setItem:(key,value)=>keys.set(key,value)};
}

test('replays serially in timestamp order and records completed IDs', async () => {
  const storage = memory();
  enqueueAnswer(storage,{client_id:'new'},2);
  enqueueAnswer(storage,{client_id:'old'},1);
  const seen = [];
  await flushQueue(storage, async item=>seen.push(item.client_id));
  assert.deepEqual(seen,['old','new']);
  assert.deepEqual(getQueue(storage),[]);
  assert.deepEqual(JSON.parse(storage.getItem(DONE)),seen);
});
test('retains retryable failures and pauses subsequent submissions', async () => {
  const storage = memory();
  enqueueAnswer(storage,{client_id:'first'},1);
  enqueueAnswer(storage,{client_id:'second'},2);
  const result = await flushQueue(storage, async()=>{throw Object.assign(new Error('busy'),{status:503});});
  assert.equal(result.paused,true);
  assert.deepEqual(getQueue(storage).map(x=>[x.status,x.attempts]),[['pending',1],['pending',0]]);
});
test('records 404 and continues with the next answer', async () => {
  const storage = memory();
  enqueueAnswer(storage,{client_id:'bad'},1);
  enqueueAnswer(storage,{client_id:'ok'},2);
  const result = await flushQueue(storage, async item=>{
    if (item.client_id==='bad') throw Object.assign(new Error('missing node'),{status:404});
  });
  assert.deepEqual([result.success,result.failed],[1,1]);
  assert.equal(getQueue(storage)[0].status,'failed');
  assert.equal((await flushQueue(storage, async()=>assert.fail('failed item retried'))).success,0);
});
test('skips IDs in the completed list', () => {
  const storage = memory();
  storage.setItem(DONE,'["done"]');
  assert.equal(enqueueAnswer(storage,{client_id:'done'}),undefined);
  assert.deepEqual(getQueue(storage),[]);
});
test('keeps an answer queued while another is in flight', async () => {
  const storage=memory();
  enqueueAnswer(storage,{client_id:'first'},1);
  await flushQueue(storage, async()=>enqueueAnswer(storage,{client_id:'new'},2));
  assert.deepEqual(getQueue(storage).map(item=>item.client_id),['new']);
});
test('failed items can be retried or discarded without changing pending items', async () => {
  const storage=memory();
  enqueueAnswer(storage,{client_id:'bad'},1);
  await flushQueue(storage,async()=>{throw Object.assign(new Error('missing'),{status:404});});
  updateFailed(storage,'bad','retry');
  assert.equal(getQueue(storage)[0].status,'pending');
  await flushQueue(storage,async()=>{throw Object.assign(new Error('missing'),{status:404});});
  enqueueAnswer(storage,{client_id:'keep'},2);
  updateFailed(storage,'bad','discard');
  assert.deepEqual(getQueue(storage).map(item=>item.client_id),['keep']);
});
