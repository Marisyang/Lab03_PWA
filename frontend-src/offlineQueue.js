export const QUEUE = 'qisi_offline_answers_v1';
export const DONE = 'qisi_offline_done_v1';

const read = (storage,key) => JSON.parse(storage.getItem(key) ?? '[]');
const write = (storage,key,value) => storage.setItem(key,JSON.stringify(value));
export const getQueue = storage => read(storage,QUEUE);

export function updateFailed(storage, id, action) {
  const queue = getQueue(storage);
  if (action === 'discard') write(storage,QUEUE,queue.filter(item => item.client_id !== id || item.status !== 'failed'));
  if (action === 'retry') write(storage,QUEUE,queue.map(item => item.client_id === id && item.status === 'failed'
    ? {...item,status:'pending',error:''} : item));
}

export function enqueueAnswer(storage, form, now = Date.now()) {
  const queue = getQueue(storage);
  if (read(storage,DONE).includes(form.client_id) || queue.some(item => item.client_id === form.client_id)) return;
  const item = {...form, ts:now, status:'pending', attempts:0};
  write(storage,QUEUE,[...queue,item]);
  return item;
}

const retryable = status => !status || status >= 500 || [408,429].includes(status);

export async function flushQueue(storage, send) {
  const snapshot = getQueue(storage).filter(item => item.status === 'pending').sort((a,b) => a.ts-b.ts);
  const result = {success:0, failed:0, paused:false};
  const remove = id => write(storage,QUEUE,getQueue(storage).filter(item => item.client_id!==id));
  for (const item of snapshot) {
    if (read(storage,DONE).includes(item.client_id)) {
      remove(item.client_id);
      continue;
    }
    try {
      await send(item);
      write(storage,DONE,[...read(storage,DONE),item.client_id].slice(-200));
      remove(item.client_id);
      result.success++;
    } catch (error) {
      const permanent = !retryable(error.status);
      write(storage,QUEUE,getQueue(storage).map(current => current.client_id===item.client_id ? {
        ...current, attempts:current.attempts+1, status:permanent?'failed':'pending', error:error.message
      } : current));
      if (permanent) result.failed++;
      else { result.paused=true; break; }
    }
  }
  return result;
}
