const $=id=>document.getElementById(id);let active=null,generation=0,last=null;
const known=new Set(['SDP_SERVER_ADDRESS_INVALID','SDP_REGISTRATION_REJECTED','SDP_ALREADY_REGISTERED','SDP_NOT_REGISTERED','SDP_SERVER_UNREACHABLE','SDP_RESPONSE_INVALID','SDP_CONNECTION_BUSY','SDP_RETRY_LATER','SDP_STORAGE_INVALID','SDP_SERVER_CONFIGURATION_CHANGED','SDP_REQUEST_CANCELLED','SDP_REQUEST_INVALID','SDP_ORIGIN_REJECTED','SDP_CONNECTION_FAILED']);
function busy(value){for(const button of document.querySelectorAll('button'))button.disabled=value;for(const input of document.querySelectorAll('input'))input.disabled=value;}
function message(text,isError=false){$('message').textContent=text;$('message').dataset.error=String(isError);}
function draw(value){
  if(!value||typeof value.registered!=='boolean'||typeof value.connected!=='boolean'||value.origin!==null&&typeof value.origin!=='string'||value.expiresAt!==null&&!Number.isSafeInteger(value.expiresAt))throw Error('상태를 확인하지 못했습니다. 현재 상태 다시 확인을 선택하세요.');
  last=value;$('enrollment').hidden=value.registered;$('registered').hidden=!value.registered;
  const connected=value.connected&&value.expiresAt>Date.now();$('badge').textContent=connected?'연결 확인됨':value.registered?'등록됨 · 연결 필요':'PC 등록 전';$('badge').dataset.connected=String(connected);
  $('description').textContent=connected?'이 PC의 접속을 확인했습니다. 대시보드에서 보호 자료를 열어보세요.':value.registered?'등록한 PC입니다. 다시 연결을 선택하면 새 세션으로 접속합니다.':'선생님이 안내한 서버 주소와 일회용 등록 코드를 입력하세요.';
  $('server-address').textContent=value.origin??'';$('expires').textContent=connected?new Date(value.expiresAt).toLocaleTimeString('ko-KR')+'까지':'연결 전';
  $('dashboard').hidden=!connected;$('disconnect').hidden=!connected;$('retry-status').hidden=true;if(value.pending&&value.origin)$('origin').value=value.origin;
}
async function run(path,body){
  if(active)return;const op={controller:new AbortController(),id:++generation};active=op;busy(true);$('dashboard').hidden=true;message(body===undefined?'현재 연결 상태를 확인하고 있습니다.':'연결 정보를 확인하고 있습니다. 잠시 기다려주세요.');
  const timer=setTimeout(()=>op.controller.abort(),40000);
  try{
    const request=async(url,payload)=>{const res=await fetch(url,{method:payload===undefined?'GET':'POST',credentials:'omit',cache:'no-store',redirect:'error',signal:op.controller.signal,...(payload===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(payload)})});const data=await res.json();if(!res.ok||data?.ok!==true)throw Error(known.has(data?.error?.code)&&typeof data.error.message==='string'?data.error.message:'연결 상태를 확인하지 못했습니다. 다시 시도하세요.');return data.data;};
    let status=await request(path,body);if(body!==undefined)status=await request('/api/sdp/status');
    if(active!==op||op.id!==generation)return;draw(status);if(body!==undefined){$('code').value='';$('renew-code').value='';message(path.endsWith('/disconnect')?'연결을 해제했습니다.':'연결됐습니다. 내 대시보드로 이동하세요.');}else message('');
  }catch(e){if(active!==op)return;message(e.name==='AbortError'?'응답을 기다리는 시간이 지났습니다. 현재 상태를 확인한 뒤 다시 시도하세요.':e.message,true);$('retry-status').hidden=false;
    // Registration may have succeeded before a response was lost. Keep the
    // user's inputs so that the same PC can recover its registration.
  }finally{clearTimeout(timer);if(active===op){active=null;busy(false);}}
}
$('enrollment').addEventListener('submit',event=>{event.preventDefault();if($('enrollment').reportValidity())void run('/api/sdp/enroll',{origin:$('origin').value.trim().replace(/\/$/,''),code:$('code').value.trim()});});
$('renewal').addEventListener('submit',event=>{event.preventDefault();if($('renewal').reportValidity())void run('/api/sdp/renew',{code:$('renew-code').value.trim()});});
$('reconnect').addEventListener('click',()=>void run('/api/sdp/reconnect',{}));$('disconnect').addEventListener('click',()=>void run('/api/sdp/disconnect',{}));$('retry-status').addEventListener('click',()=>void run('/api/sdp/status'));
addEventListener('pagehide',()=>{generation++;active?.controller.abort();active=null;$('code').value='';$('renew-code').value='';});
addEventListener('pageshow',event=>{if(event.persisted)void run('/api/sdp/status');});
setInterval(()=>{if(last?.connected&&last.expiresAt<=Date.now()){draw({...last,connected:false});message('연결 유효시간이 지났습니다. 다시 연결을 선택하세요.');}},1000);
void run('/api/sdp/status');
