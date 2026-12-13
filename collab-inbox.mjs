const $=id=>document.getElementById(id);
const labels={admin:'얌',du:'듀',mu:'뮤',ttat:'땃'};
const phases={draft:'초안 작성',review:'교차 검토',synthesis:'권고안 정리',complete:'얌 답 기다림'};
const who=id=>labels[id]||'비서';
const note=s=>{$('notice').textContent=s;};
function el(tag,text,cls){
  const node=document.createElement(tag); if(text!==undefined)node.textContent=text;if(cls)node.className=cls;return node;
}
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
    block.append(el('p',phases[e.phase]+' · '+who(e.author)+(e.peer?' → '+who(e.peer):''),'meta'),el('p',e.body,'body'));
    box.append(block);
  }
  if(r.final_text){
    const block=el('div',undefined,'reply decision');
    block.append(el('p','정리 · '+who(r.final_text.author),'meta'));
    const headings={recommendation:'권고안',reasons:'이유',tests:'확인할 테스트',question:'얌에게 묻는 질문'};
    for(const k of Object.keys(headings))if(r.final_text[k])block.append(el('h4',headings[k]),el('p',r.final_text[k],'body'));
    box.append(block);
  }
  if(r.answer){
    const block=el('div',undefined,'reply answer');
    block.append(el('p','얌의 답','meta'),el('p',r.answer.body,'body'));
    box.append(block);
  }
  return box;
}
function render(t,viewer){
  const article=el('article',undefined,'panel');article.append(el('h2',t.title),el('p',t.body,'body'));
  if(t.decision){article.append(el('h3','얌의 확정'),el('p',t.decision,'body'));}
  if(!t.round){article.append(el('p','얌이 토론을 시작하면 차례가 표시돼요.'));return article;}
  const d=t.round,rounds=d.rounds||[{round_no:1,entries:d.entries,final_text:d.final_text,answer:null}];
  rounds.forEach((r,i)=>article.append(roundBlock(r,i===rounds.length-1&&!t.decision,d.phase)));
  if(t.decision)return article;
  if(d.waiting.includes(viewer)){
    article.append(el('p','지금 '+who(viewer)+' 차례예요.'+(d.round_no>1?' 지난 라운드와 얌의 답을 읽고 써 주세요.':''),'turn'),entryForm(t,viewer));
  }else{
    article.append(el('p',d.waiting.map(who).join(', ')+'의 차례를 기다리는 중이에요.','meta'));
  }
  return article;
}
let busy=false;
async function load(){
  if(busy)return;busy=true;$('refresh').disabled=true;
  try{
    const { viewer, topics }=await api();
    if(!['du','mu','ttat'].includes(viewer))throw new Error('비서 연결 링크로 열어주세요.');
    const mine=topics.filter(t=>!t.decision&&t.round?.waiting.includes(viewer));
    note(who(viewer)+'로 연결됐어요. '+(mine.length?'내 차례인 안건이 '+mine.length+'개 있어요.':'지금은 내 차례인 안건이 없어요.'));
    // 내 차례인 안건을 맨 위에.
    const ordered=[...mine,...topics.filter(t=>!mine.includes(t))];
    $('topic').replaceChildren(...ordered.map(t=>render(t,viewer)));
  }catch(error){$('topic').replaceChildren();note(error.message+' 얌에게 새 연결 링크를 요청할 수 있어요.');}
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

