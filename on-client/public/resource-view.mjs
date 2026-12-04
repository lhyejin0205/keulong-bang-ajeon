// 자료는 HTML로 실행하지 않고 텍스트로 표시한다. 사용자가 요청할 때만 원천을 조회한다.
export function mountResources(root,{fetchImpl=fetch}={}){
  if(!root)return;
  const doc=root.ownerDocument;
  const make=(tag,text,cls)=>{const node=doc.createElement(tag);if(text)node.textContent=text;if(cls)node.className=cls;return node;};
  const title=make('h2','보호 자료'),intro=make('p','SDP가 현재 계정과 기기의 접근 권한을 확인한 뒤 자료를 전달합니다.','muted');
  const load=make('button','연결된 자료 확인','btn'),cancel=make('button','요청 취소','btn');
  load.type=cancel.type='button';cancel.disabled=true;
  const controls=make('div',null,'actions'),list=make('div'),result=make('div');
  controls.append(load,cancel);result.setAttribute('aria-live','polite');result.dataset.testid='protected-resource-result';
  root.replaceChildren(title,intro,controls,list,result);
  let controller=null,generation=0;
  function clear(){generation++;controller?.abort();controller=null;cancel.disabled=true;load.disabled=false;list.replaceChildren();result.replaceChildren();delete result.dataset.outcome;}
  async function request(path,body){
    const current=++generation;controller?.abort();controller=new AbortController();const signal=controller.signal;
    const timer=setTimeout(()=>controller?.signal===signal&&controller.abort(),14500);
    load.disabled=true;cancel.disabled=false;
    delete result.dataset.outcome;if(!body)list.replaceChildren();
    for(const button of list.querySelectorAll('button'))button.disabled=true;
    result.replaceChildren(make('p',body?'보호 자료를 요청하고 있습니다…':'연결된 자료를 확인하고 있습니다…','muted'));
    try{
      const response=await fetchImpl(path,{method:body?'POST':'GET',headers:body?{'content-type':'application/json'}:{},
        ...(body?{body:JSON.stringify(body)}:{}),signal,cache:'no-store',credentials:'same-origin',redirect:'error'});
      const value=await response.json();if(current!==generation||signal.aborted)return;
      if(!response.ok||value?.ok!==true){
        const messages={RESOURCE_NOT_CONFIGURED:'보호 자료 연결 설정이 없습니다. 담당자에게 개인 연결 설정을 확인하세요.',
          SUBJECT_SCOPE_UNVERIFIED:'접속 정보가 바뀌었습니다. 다시 로그인한 뒤 자료 목록을 확인하세요.',
          ENGINE_NOT_CONNECTED:'SDP에 연결하지 못했습니다. 접속 설정과 로그인 유효기간을 확인하세요.',
          ENGINE_TIMEOUT:'서버 응답 시간이 초과됐습니다. 연결 상태를 확인한 뒤 다시 요청하세요.'};
        throw new Error(messages[value?.error?.code]??'자료를 확인하지 못했습니다. 연결 상태를 확인하세요.');
      }
      if(!body){
        if(!Array.isArray(value.data)||value.data.length>20||value.data.some(a=>!a||typeof a.id!=='string'||typeof a.name!=='string'))throw Error('자료 목록 형식을 확인할 수 없습니다.');
        list.replaceChildren();for(const app of value.data){const button=make('button',app.name+' 열기','btn');button.type='button';button.dataset.resourceApp=app.id;
          button.addEventListener('click',()=>request('/api/resources/open',{appId:app.id}));list.append(button);}
        result.replaceChildren(make('p',value.data.length?'자료를 선택하면 실제 접속을 요청합니다.':'현재 계정으로 열 수 있는 자료가 없습니다.','muted'));
      }else{
        const d=value.data;
        if(!d||d.appId!==body.appId||!['received','denied','challenge'].includes(d.outcome)
          ||typeof d.requestId!=='string'||typeof d.checkedAt!=='string'
          ||d.outcome==='received'&&(d.status!==200||typeof d.body!=='string'||d.body.length>65536||!['text/plain','application/json'].includes(d.contentType))
          ||d.outcome==='denied'&&(d.status!==403||d.body!==null)||d.outcome==='challenge'&&(d.status!==428||d.body!==null))throw Error('자료 응답 형식을 확인할 수 없습니다.');
        result.dataset.outcome=d.outcome;
        result.replaceChildren(make('p',d.outcome==='received'?'보호 자료를 받았습니다.':d.outcome==='denied'?'현재 정책에 따라 접근이 거부되었습니다.':'추가 로그인 확인이 필요합니다.'));
        if(d.outcome==='received'){let text=d.body;if(d.contentType==='application/json'){try{text=JSON.stringify(JSON.parse(text),null,2);}catch{throw Error('자료의 JSON 형식을 확인할 수 없습니다.');}}
          const pre=make('pre',text,'protected-resource-body');pre.tabIndex=0;result.append(pre);}
        result.append(make('p','요청 ID: '+d.requestId+' · 확인 시각: '+d.checkedAt,'muted'));
        root.dispatchEvent(new CustomEvent('sdp-resource-completed',{bubbles:true,detail:{outcome:d.outcome,requestId:d.requestId}}));
      }
    }catch(error){if(current===generation)result.replaceChildren(make('p',signal.aborted?'요청이 취소됐거나 응답 시간이 초과됐습니다.':error.message||'자료 요청에 실패했습니다.','error'));}
    finally{clearTimeout(timer);if(current===generation){controller=null;load.disabled=false;cancel.disabled=true;for(const button of list.querySelectorAll('button'))button.disabled=false;}}
  }
  load.addEventListener('click',()=>request('/api/resources'));
  cancel.addEventListener('click',()=>{clear();result.append(make('p','요청을 취소했습니다.','muted'));});
  const hide=()=>{if(doc.visibilityState==='hidden')clear();};doc.addEventListener('visibilitychange',hide);
  return {clear,destroy(){clear();doc.removeEventListener('visibilitychange',hide);root.replaceChildren();}};
}
