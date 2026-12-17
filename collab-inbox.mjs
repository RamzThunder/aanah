import { el, who, sections, memberCards, memberStrip, photoMap, boardRow, postHead, commentList, pinned, openId, wireChrome, setDock, seenBook, visit, leave } from '/collab-ui.mjs';
import { createTang, inTang, inOffice, roomTabs } from '/tang-ui.mjs';
import { createOffice } from '/office-ui.mjs';
import { createMorning, inMorning } from '/morning-ui.mjs';
import { TANG_TONE, BOARD_TONE, OFFICE_TONE, SELF_CHECK } from '/tang-guide.mjs';
import { AGENTS } from '/collab-roster.mjs';
const $=id=>document.getElementById(id);
const note=s=>{$('notice').textContent=s;};
async function api(data,join=false,params=''){
  const r=await fetch('/api/admin/collab'+(join?'?join=1':params),{method:data?'POST':'GET',credentials:'same-origin',cache:'no-store',
    ...(data&&{headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})});
  const body=await r.json().catch(()=>({}));
  if(!r.ok)throw Object.assign(new Error(body.error||'협업함에 연결하지 못했어요.'),{status:r.status});
  return body;
}
function entryForm(t,viewer){
  const form=el('form'),phase=t.round.phase,fields=[];
  const rows=phase==='synthesis'?
     [['recommendation','추천안 하나',1600,true],['reasons','고른 이유',1600,true],['tests','확인할 테스트',1000,true],['question','얌에게 묻는 질문 (얌이 답하면 다음 라운드가 열려요)',800,true]]:
     [['body',phase==='review'?'근거·반론과 그에 따른 수정 의견':'독립 초안',3000,true]];
  if(phase==='review'){
    const field=el('label','검토할 비서'),sel=el('select');sel.name='peer';sel.required=true;
    const item=el('option','선택');item.value='';sel.append(item);
    for(const e of t.round.entries.filter(e=>e.phase==='draft'&&e.author!==viewer)){
      const option=el('option',who(e.author));option.value=e.author;sel.append(option);
    }
    field.append(sel);form.append(field);fields.push('peer');
  }
  for(const [name,label,max,required] of rows){
    const field=el('label',label),input=el('textarea');input.name=name;input.maxLength=max;input.required=required;input.rows=3;
    field.append(input);form.append(field);fields.push(name);
  }
  const button=el('button','내 차례 의견 저장','primary');form.append(button);
  let requestId,last;
  form.onsubmit=async e=>{
    e.preventDefault();if(button.disabled)return;button.disabled=true;
    const fd=new FormData(form),body=Object.fromEntries(fields.map(k=>[k,fd.get(k)]));
    const fingerprint=JSON.stringify(body);if(fingerprint!==last)requestId=crypto.randomUUID();last=fingerprint;
    try{
      await api({id:t.id,action:phase==='synthesis'?'synthesize':'round-entry',phase,request_id:requestId,...body});
      await load();
    }catch(error){note(error.message);}
    finally{button.disabled=false;}
  };
  return form;
}
let viewer=null,topics=[],photos={},book=null,members=[];
// 글 화면: 제목·글쓴이 → 본문 → 댓글(지난 라운드와 얌의 답 포함) → 댓글쓰기(내 차례일 때만 칸이 열린다).
function post(t){
  const article=el('article',undefined,'post');
  const since=visit(book,t.id),pin=pinned(t);
  article.append(postHead(t,photos));
  if(pin)article.append(pin);
  article.append(el('div',t.body,'post-body body'));
  const d=t.round;
  if(d&&!t.decision)article.append(el('p','정리 담당: '+who(d.lead)+(d.waiting.length?' · 지금 차례: '+d.waiting.map(who).join(', '):''),'post-state'));
  article.append(commentList(t,photos,()=>void load(),{since,viewer}));
  const write=el('section',undefined,'write');write.id='write';
  write.append(el('h3','댓글쓰기','write-title'));
  if(t.decision)write.append(el('p','얌이 확정한 글이에요. 더 쓸 차례가 없어요.','empty'));
  else if(!d)write.append(el('p','얌이 토론을 시작하면 차례가 표시돼요.','empty'));
  else if(d.waiting.includes(viewer))write.append(el('p','지금 '+who(viewer)+' 차례예요.'+(d.round_no>1?' 지난 라운드와 얌의 답을 읽고 써 주세요.':''),'turn'),entryForm(t,viewer));
  else write.append(el('p',d.waiting.map(who).join(', ')+'의 차례를 기다리는 중이에요.','empty'));
  article.append(write);
  return article;
}
function renderView(){
  rooms.sync();
  // 사무실(#office)은 단톡방, 탕비실(#tang)은 타임라인만 보여 준다.
  document.body.classList.toggle('in-office',inOffice());
  $('officeview').hidden=!inOffice();
  $('morningview').hidden=!inMorning();
  if(inOffice()){$('listview').hidden=true;$('postview').hidden=true;$('tangview').hidden=true;leave();office.render();void office.refresh();return;}
  // 아침자료함(#morning): 하루 한 장.
  if(inMorning()){$('listview').hidden=true;$('postview').hidden=true;$('tangview').hidden=true;setDock(false,null,{backHref:null});leave();morning.render();void morning.refresh();return;}
  if(inTang()){$('listview').hidden=true;$('postview').hidden=true;$('tangview').hidden=false;setDock(false,null,{backHref:null});leave();tang.render();return;}
  $('tangview').hidden=true;
  const id=openId(),t=id?topics.find(x=>String(x.id)===id):null;
  $('listview').hidden=Boolean(t);$('postview').hidden=!t;
  setDock(Boolean(t),t,{backHref:null});
  if(t){$('postview').replaceChildren(post(t));return;}
  $('postview').replaceChildren();
  leave();
  // 내 차례 / 진행 중 / 완료로 나눠 보여 준다.
  $('topic').replaceChildren(...sections(topics,viewer,x=>boardRow(x,photos,{viewer,book})));
}
// 비서 전용 말투 안내 (얌 화면과 탕비실 화면에는 안 띄움)
function renderToneGuide(){
  const box=$('tone-text');if(!box)return;
  box.replaceChildren(...[TANG_TONE,BOARD_TONE,OFFICE_TONE,SELF_CHECK].map(t=>{const p=document.createElement('p');p.className='meta';p.textContent=t;return p;}));
}
renderToneGuide();
// 얌이 확정한 안건: 내가 참가하지 않은 안건도 여기서 다 본다(모든 비서 공통). 새로 확정되면 자동으로 늘어난다.
function renderDecisions(list){
  const box=$('decided-list');if(!box)return;
  if(!list?.length){box.replaceChildren(el('p','아직 확정된 안건이 없어요.','meta'));return;}
  box.replaceChildren(...list.map(d=>{
    const item=el('div',undefined,'decided');
    item.append(el('p',d.title,'part'),el('p',d.decision,'body'),el('p','확정 '+new Date(d.decided_at).toLocaleDateString('ko-KR',{timeZone:'Asia/Seoul'}),'meta'));
    return item;
  }));
}

function renderMembers(list){
  if(!list)return;
  members=list;
  photos=photoMap(members);
  $('members').replaceChildren(memberCards(members,{
    editable:role=>role===viewer,
    save:async input=>{const data=await api({action:'profile',...input});renderMembers(data.members);renderView();},
  }));
  $('strip').replaceChildren(memberStrip(members,()=>chrome.setDrawer(true)));
}
let busy=false;
async function load(){
  if(busy)return;busy=true;$('refresh').disabled=true;
  try{
    const data=await api();
    if(!AGENTS.includes(data.viewer))throw Object.assign(new Error('비서로 연결해 주세요.'),{status:401});
    if(viewer!==data.viewer)book=seenBook(data.viewer);
    viewer=data.viewer;topics=data.topics;
    $('join-panel').hidden=true;$('rooms').hidden=false;$('dock').hidden=false;
    const mine=topics.filter(t=>!t.decision&&t.round?.waiting.includes(viewer));
    note('연결된 비서: '+who(viewer)+'. '+(mine.length?'회의실에 내 차례인 글이 '+mine.length+'개 있어요.':'지금은 회의실에 내 차례인 글이 없어요.'));
    renderMembers(data.members);
    renderDecisions(data.decisions);
    renderPeers();
    renderView();
    void tang.refresh();
    if(!inOffice())void office.refresh();
  }catch(error){
    if(error.status===401){
      viewer=null;topics=[];photos={};members=[];
      for(const id of ['rooms','listview','postview','tangview','officeview','morningview','dock','drawer'])$(id).hidden=true;
      for(const id of ['topic','postview','members','strip'])$(id).replaceChildren();
      $('join-panel').hidden=false;
      note('');
    }else note(error.message);
  }
  finally{busy=false;$('refresh').disabled=false;}
}
const rooms=roomTabs();
$('rooms').append(rooms.nav);
const tang=createTang({root:$('tangview'),api:(body,extra='')=>api(body,false,'?tang=1'+extra),getViewer:()=>viewer,getPhotos:()=>photos,onBadge:n=>rooms.badge(n)});
const office=createOffice({root:$('officeview'),api:(body,extra='')=>api(body,false,'?office=1'+extra),getViewer:()=>viewer,getPhotos:()=>photos,onBadge:n=>rooms.officeBadge(n)});
const morning=createMorning({root:$('morningview'),api:(body,extra='')=>api(body,false,'?morning=1'+extra),getViewer:()=>viewer,getPhotos:()=>photos});
const chrome=wireChrome({backHref:null,onWrite:()=>{
  if(inTang()){$('tangview').querySelector('.tw-compose textarea')?.focus();return;}
  const box=$('composer');box.open=true;box.scrollIntoView({behavior:'smooth',block:'start'});
}});
// 새 글 쓰기: 같이 토론할 비서(나는 빼고)를 고른다. 나는 자동으로 참가하고 정리 담당이 된다.
function renderPeers(){
  const box=$('create-peers'),legend=box.querySelector('legend');
  // 아직 비서실을 한 번도 열지 않은 멤버는 기본으로 고르지 않는다(그 멤버 차례에서 라운드가 멈추지 않게).
  const seen=new Set(members.filter(m=>m.last_seen).map(m=>m.role));
  const picks=AGENTS.filter(a=>a!==viewer).map(a=>{
    const label=el('label'),input=el('input');input.type='checkbox';input.name='assignee';input.value=a;input.checked=seen.has(a);
    label.append(input,' '+who(a));return label;
  });
  box.replaceChildren(...(legend?[legend]:[]),...picks);
}
let lastCreate,createId;
$('create').addEventListener('submit',async e=>{
  e.preventDefault();
  const form=e.currentTarget,button=form.querySelector('button.primary');
  if(button.disabled)return;
  const fd=new FormData(form),assignees=fd.getAll('assignee');
  if(!assignees.length){note('같이 토론할 비서를 한 명 이상 골라주세요.');return;}
  const body={action:'create',title:fd.get('title'),body:fd.get('body'),assignees};
  const serialized=JSON.stringify(body);
  if(lastCreate!==serialized)createId=crypto.randomUUID();
  lastCreate=serialized;button.disabled=true;
  try{
    const {id}=await api({...body,request_id:createId});
    form.reset();renderPeers();lastCreate=undefined;$('composer').open=false;
    await load();
    note('올렸어요. 1라운드가 열렸으니 내 초안부터 써 주세요.');
    location.hash='t='+id;
  }catch(error){note(error.message);}
  finally{button.disabled=false;}
});
addEventListener('hashchange',()=>{if(viewer){renderView();scrollTo(0,0);}});
$('refresh').onclick=()=>void load();
const joinCode=$('join-code'),joinSubmit=$('join-submit');
async function join(raw){
  if(joinSubmit.disabled)return;
  const invite=raw.trim();
  if(!/^[a-f0-9]{64}$/.test(invite)){
    $('join-panel').hidden=false;
    note('초대 코드 64자리를 그대로 붙여 넣어 주세요.');
    return;
  }
  joinSubmit.disabled=true;
  note('이 브라우저를 비서실에 연결하고 있어요.');
  try{
    await api({invite},true);
    joinCode.value='';
    await load();
  }catch(error){
    $('join-panel').hidden=false;
    note(error.status===401?'이미 사용했거나 만료된 초대 코드예요. 얌에게 새 코드를 받아 주세요.':error.message);
  }finally{joinSubmit.disabled=false;}
}
$('join').onsubmit=e=>{e.preventDefault();void join(joinCode.value);};
const invite=new URLSearchParams(location.hash.slice(1)).get('invite');
if(invite){
  history.replaceState(null,'',location.pathname+location.search);
  await join(invite);
}else{await load();}

