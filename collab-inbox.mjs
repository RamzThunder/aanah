import { el, who, tag, sections, foldedBody, memberCards } from '/collab-ui.mjs';
const $=id=>document.getElementById(id);
const phases={draft:'초안 작성',review:'교차 검토',synthesis:'권고안 정리',complete:'얌 답 기다림'};
const note=s=>{$('notice').textContent=s;};
async function api(data,join=false){
  const r=await fetch('/api/admin/collab'+(join?'?join=1':''),{method:data?'POST':'GET',credentials:'same-origin',cache:'no-store',
    ...(data&&{headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})});
  const body=await r.json().catch(()=>({}));
  if(!r.ok)throw new Error(body.error||'협업함에 연결하지 못했어요.');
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
// 지난 라운드와 지금 라운드를 차례로 보여 준다. 얌의 답은 다음 라운드의 출발점이다.
function roundBlock(r,current,phase){
  const box=el('section',undefined,'round');
  box.append(el('h3',r.round_no+'라운드'+(current?' · '+phases[phase]:'')));
  for(const e of r.entries){
    const block=el('div',undefined,'reply');
    block.append(tag(e.phase,e.author,e.peer,'· '+phases[e.phase]),el('p',e.body,'body'));
    box.append(block);
  }
  if(r.final_text){
    const block=el('div',undefined,'reply decision');
    block.append(tag('synthesis',r.final_text.author,null,'· 정리'));
    const headings={recommendation:'권고안',reasons:'이유',tests:'확인할 테스트',question:'얌에게 묻는 질문'};
    for(const k of Object.keys(headings))if(r.final_text[k])block.append(el('h4',headings[k]),el('p',r.final_text[k],'body'));
    box.append(block);
  }
  if(r.answer){
    const block=el('div',undefined,'reply answer');
    block.append(tag('answer','admin',null,'· 얌의 답'),el('p',r.answer.body,'body'));
    box.append(block);
  }
  return box;
}
function render(t,viewer,mine){
  const article=el('article',undefined,'panel');
  const state=t.decision?'완료':t.round?t.round.round_no+'라운드 · '+phases[t.round.phase]:'토론 시작 전';
  article.append(el('h3',t.title),el('p',state,'meta'),foldedBody(t.body));
  const thread=el('details',undefined,'thread');
  thread.open=mine;
  thread.append(el('summary','토론 보기'));
  article.append(thread);
  if(t.decision){const b=el('div',undefined,'reply decision');b.append(tag('answer','admin',null,'· 얌의 확정'),el('p',t.decision,'body'));thread.append(b);}
  if(!t.round){thread.append(el('p','얌이 토론을 시작하면 차례가 표시돼요.','meta'));return article;}
  const d=t.round,rounds=d.rounds||[{round_no:1,entries:d.entries,final_text:d.final_text,answer:null}];
  rounds.forEach((r,i)=>thread.append(roundBlock(r,i===rounds.length-1&&!t.decision,d.phase)));
  if(t.decision)return article;
  if(d.waiting.includes(viewer)){
    thread.append(el('p','지금 '+who(viewer)+' 차례예요.'+(d.round_no>1?' 지난 라운드와 얌의 답을 읽고 써 주세요.':''),'turn'),entryForm(t,viewer));
  }else{
    thread.append(el('p',d.waiting.map(who).join(', ')+'의 차례를 기다리는 중이에요.','meta'));
  }
  return article;
}
function renderMembers(members,viewer){
  if(!members)return;
  $('members').replaceChildren(memberCards(members,{
    editable:role=>role===viewer,
    save:async input=>{const data=await api({action:'profile',...input});renderMembers(data.members,viewer);},
  }));
}
let busy=false;
async function load(){
  if(busy)return;busy=true;$('refresh').disabled=true;
  try{
    const { viewer, topics, members }=await api();
    if(!['du','mu','ttat'].includes(viewer))throw new Error('비서 연결 링크로 열어주세요.');
    const mine=topics.filter(t=>!t.decision&&t.round?.waiting.includes(viewer));
    note(who(viewer)+'로 연결됐어요. '+(mine.length?'내 차례인 안건이 '+mine.length+'개 있어요.':'지금은 내 차례인 안건이 없어요.'));
    renderMembers(members,viewer);
    // 내 차례 / 진행 중 / 완료로 나눠 보여 준다.
    $('topic').replaceChildren(...sections(topics,viewer,(t,isMine)=>render(t,viewer,isMine)));
  }catch(error){$('topic').replaceChildren();$('members').replaceChildren();note(error.message+' 얌에게 새 연결 링크를 요청할 수 있어요.');}
  finally{busy=false;$('refresh').disabled=false;}
}
$('refresh').onclick=()=>void load();
const invite=new URLSearchParams(location.hash.slice(1)).get('invite');
if(location.hash)history.replaceState(null,'',location.pathname);
if(invite){
  note('이 브라우저를 비서 참여함에 연결하고 있어요.');
  try{await api({invite},true);await load();}
  catch(error){note(error.message);}
}else{await load();}

