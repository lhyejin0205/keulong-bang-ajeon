import {validateXdrDashboard} from '/xdr-dashboard-contract.mjs';

export function mountXdrDashboard(root,{fetchImpl=fetch}={}){
  if(!root)return;const doc=root.ownerDocument;
  const el=(tag,text,cls)=>{const node=doc.createElement(tag);if(text!==undefined)node.textContent=text;if(cls)node.className=cls;return node;};
  const head=el('div',undefined,'xdr-heading'),titles=el('div'),eyebrow=el('p','PERSONAL SECURITY','xdr-eyebrow'),title=el('h2','내 XDR 보안 현황'),badge=el('span','조회 전','xdr-state');
  titles.append(eyebrow,title);head.append(titles,badge);
  const intro=el('p','실제 SDP 접속 기록을 분석한 본인 사건을 확인합니다. 이 실습은 관찰 모드로 동작합니다.','muted'),controls=el('div',undefined,'row');
  const refresh=el('button','XDR 현황 불러오기','btn'),cancel=el('button','조회 취소','btn');refresh.type=cancel.type='button';cancel.disabled=true;controls.append(refresh,cancel);
  const content=el('div');content.setAttribute('aria-live','polite');root.replaceChildren(head,intro,controls,content);
  let controller,generation=0;
  function clear(){generation++;controller?.abort();controller=null;refresh.disabled=false;cancel.disabled=true;content.replaceChildren();badge.textContent='조회 전';badge.dataset.state='unknown';}
  async function load(){
    clear();const current=generation,local=new AbortController();controller=local;const timer=setTimeout(()=>local.abort(),14500);refresh.disabled=true;cancel.disabled=false;badge.textContent='확인 중';content.replaceChildren(el('p','본인 접속 범위와 XDR 응답을 확인하고 있습니다.','muted'));
    try{
      const response=await fetchImpl('/api/xdr/dashboard',{credentials:'omit',cache:'no-store',redirect:'error',signal:local.signal}),json=await response.json();
      if(current!==generation||local.signal.aborted)return;
      if(!response.ok||json?.ok!==true)throw Error('SDP 연결과 로그인 유효시간을 확인한 뒤 다시 불러오세요.');
      const data=validateXdrDashboard(json.data);content.replaceChildren();badge.dataset.state=data.state;
      badge.textContent=data.state==='connected'?'관찰 모드':data.state==='not-configured'?'연결 설정 필요':'연결 확인 필요';
      if(data.state!=='connected'){
        content.append(el('p',data.state==='not-configured'?'실습 서버의 개인 XDR 연결이 아직 설정되지 않았습니다. 선생님께 연결 설정을 요청하세요.':'XDR 서버의 현재 상태를 확인하지 못했습니다. 사건이 없는 것으로 판단하지 않으며, 잠시 후 다시 조회할 수 있습니다.','xdr-notice'));
      }
      const cards=el('div',undefined,'xdr-metrics');
      for(const [label,value] of [['수집 완료',data.delivery.sent],['전송 대기',data.delivery.pending],['조회된 사건',data.incidents?.length??'미확인']]){
        const card=el('div',undefined,'xdr-metric');card.append(el('span',label),el('strong',String(value)));cards.append(card);
      }content.append(cards);
      if(data.incidents){
        if(data.incidents.length===0)content.append(el('p','현재 조회 범위에서 확인된 사건이 없습니다.','muted'));
        else{
          const list=el('div',undefined,'xdr-incidents');const levels={low:'낮음',medium:'보통',high:'높음',critical:'긴급'};
          for(const row of data.incidents){const card=el('article',undefined,'xdr-incident'),top=el('div',undefined,'xdr-heading'),severity=el('span',levels[row.severity],'xdr-severity');severity.dataset.severity=row.severity;
            top.append(el('h3',row.ruleId==='sdp-repeated-denial'?'SDP 자료 접근 거부 반복':row.ruleId),severity);
            card.append(top,el('p',`${row.eventCount}개 기록 · ${new Date(row.lastTs).toLocaleString('ko-KR')}`,'muted'),el('p','요청 경위와 접속 권한을 확인하세요. 이 기록만으로 침해를 판정하거나 기기를 자동 차단하지 않습니다.'),el('p','사건 ID: '+row.id,'xdr-id'));list.append(card);
          }content.append(list);
        }
      }
      content.append(el('p','확인 시각: '+new Date(data.checkedAt).toLocaleString('ko-KR'),'muted'));
    }catch(e){if(current===generation){badge.textContent='확인하지 못함';badge.dataset.state='unavailable';content.replaceChildren(el('p',local.signal.aborted?'조회가 취소됐거나 응답 시간이 지났습니다. 다시 조회할 수 있습니다.':e.code==='ENGINE_RESULT_UNVERIFIED'?'본인 XDR 응답 형식을 확인하지 못했습니다. 다시 조회하세요.':e.message,'xdr-notice'));}}
    finally{clearTimeout(timer);if(current===generation){controller=null;refresh.disabled=false;cancel.disabled=true;}}
  }
  refresh.addEventListener('click',load);cancel.addEventListener('click',()=>{clear();content.append(el('p','조회를 취소했습니다.','muted'));});
  const hide=()=>{if(doc.visibilityState==='hidden')clear();};doc.addEventListener('visibilitychange',hide);
  return {clear,destroy(){clear();doc.removeEventListener('visibilitychange',hide);root.replaceChildren();}};
}
