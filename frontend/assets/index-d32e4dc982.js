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


const $ = id => document.getElementById(id);
const storage = localStorage;
const set = (id, text) => { $(id).textContent = text; };
let quiz, syncing = false, installPrompt;
const learner = () => $('learner').value;

async function api(path, body) {
  const options = body ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)} : {};
  const response = await fetch(path, {...options,cache:'no-store'});
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error ?? '服务请求失败'),{status:response.status});
  return data;
}

function showQuestion() {
  const item = quiz?.items[Number($('question').value)];
  if (!item) return;
  set('prompt',item.prompt);
  $('choices').replaceChildren(...item.options.map((option,i) => {
    const label = document.createElement('label');
    label.className = 'choice';
    const input = document.createElement('input');
    Object.assign(input,{type:'radio',name:'answer',value:String(i)});
    label.append(input,' ',option);
    return label;
  }));
  $('answers').disabled = $('submit').disabled = false;
}

function showQueue() {
  const items = getQueue(storage);
  set('pending',items.filter(item=>item.status==='pending').length);
  $('failed').replaceChildren(...items.filter(item=>item.status==='failed').map(item => {
    const line = document.createElement('li');
    const description = document.createElement('span');
    description.textContent = `题目 ${item.index+1} 未同步：${item.error} `;
    const retry = document.createElement('button');
    retry.textContent = '重试';
    retry.onclick = () => { updateFailed(storage,item.client_id,'retry'); showQueue(); void sync(); };
    const discard = document.createElement('button');
    discard.textContent = '丢弃';
    discard.onclick = () => { updateFailed(storage,item.client_id,'discard'); showQueue(); };
    line.append(description,retry,' ',discard);
    return line;
  }));
}

function network(connected) {
  set('network',connected?'在线':'离线或服务不可达');
  $('connection').hidden = connected;
}

async function refresh() {
  const id = learner();
  try {
    const report = await api(`/api/report/${id}`);
    if (id !== learner()) return;
    set('event-count',report.count);
    set('correct-count',`答对 ${report.correct} 次`);
    $('events').replaceChildren(...report.events.slice(-5).map(event=>{
      const line = document.createElement('li');
      line.textContent = `第 ${event.question_index+1} 题，${event.correct?'正确':'错误'}`;
      return line;
    }));
    network(true);
  } catch {
    network(false);
    set('event-count','—');
    set('correct-count','学习数据暂未更新');
    $('events').replaceChildren();
  }
}

async function sync() {
  showQueue();
  if (syncing || !navigator.onLine || !getQueue(storage).some(item=>item.status==='pending')) return;
  syncing = true;
  try {
    const run = () => flushQueue(storage,item=>api('/api/answer',item));
    const result = navigator.locks ? await navigator.locks.request('qisi-answer-replay', run) : await run();
    set('sync-status', `同步成功 ${result.success} 条，新增失败 ${result.failed} 条${result.paused?'，待联网后重试':''}。`);
    await refresh();
  } catch {
    set('sync-status','读取本地队列失败，请检查浏览器的站点存储。');
  } finally {
    syncing = false;
    showQueue();
  }
}

$('submit').onclick = async () => {
  const choice = document.querySelector('input[name="answer"]:checked');
  if (!choice) return set('feedback','请先选择一个答案。');
  const id=learner();
  const message = {learner_id:id,node_id:quiz.node_id,index:Number($('question').value),answer:Number(choice.value),client_id:`${id}_${Date.now()}_${crypto.randomUUID()}`};
  $('submit').disabled = true;
  try {
    if (!navigator.onLine) throw new TypeError('当前离线');
    const result = await api('/api/answer',message);
    set('feedback',result.correct?'答案正确，已提交。':'答案错误，已提交。');
    await refresh();
  } catch (error) {
    if (!error.status || error.status >= 500 || [408,429].includes(error.status)) {
      try {
        enqueueAnswer(storage,message);
        set('feedback','已离线保存，联网后自动同步。');
      } catch { set('feedback','本地保存失败，请检查站点存储空间后再试。'); }
      showQueue();
    } else set('feedback',error.message);
  } finally { $('submit').disabled=false; }
};

$('learner').onchange=()=>{set('feedback','');void refresh();};
$('question').onchange=()=>{set('feedback','');showQuestion();};
$('sync').onclick=sync;
addEventListener('offline',()=>network(false));
addEventListener('online',()=>{void refresh();void sync();});
addEventListener('storage',event=>{if ([QUEUE,DONE].includes(event.key)) showQueue();});
addEventListener('beforeinstallprompt',event=>{event.preventDefault(); installPrompt=event; $('install').hidden=false;});
$('install').onclick=async()=>{
  if (!installPrompt) return;
  const event = installPrompt;
  installPrompt = undefined;
  $('install').hidden=true;
  await event.prompt();
};
const displayMode = matchMedia('(display-mode: standalone)');
function showDisplayMode() {
  const standalone = displayMode.matches || navigator.standalone;
  set('display',standalone?'应用独立窗口':'浏览器窗口');
  if (standalone) $('install').hidden = true;
}
displayMode.addEventListener('change',showDisplayMode);
addEventListener('appinstalled',()=>{ $('install').hidden = true; showDisplayMode(); });
showDisplayMode();

async function start() {
  showQueue();
  if ('serviceWorker' in navigator) {
    let hadController = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.addEventListener('controllerchange',()=>{
      if (hadController) location.reload();
      hadController = true;
    });
    navigator.serviceWorker.register('/app/sw.js',{scope:'/app/'}).catch(error=>console.warn(error));
  }
  try {
    quiz = await api('/api/quiz');
    $('question').replaceChildren(...quiz.items.map(item=>new Option(`练习 ${item.index+1}`,item.index)));
    $('question').disabled=false;
    showQuestion();
  } catch {
    set('prompt','题库暂时不可用。重新联网并刷新后可出题。');
    network(false);
  }
  await refresh();
  await sync();
}
void start();
