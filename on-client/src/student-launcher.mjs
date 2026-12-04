import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {mkdirSync,realpathSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {once} from 'node:events';
import {createSdpStudentConnection} from './connection/sdp-client.mjs';
import {readSdpHostConfiguration} from './engine/sdp-host-config.mjs';
import {createSdpHostEngine} from './engine/sdp-host.mjs';
import {createTrustedAppAssembly,readTrustedAppAssembly} from './engine/trusted-app-assembly.mjs';
import {readPersonalConfiguration} from './portable/personal-config.mjs';
import {createStandaloneServer} from './standalone-server.mjs';

const ROOT=fileURLToPath(new URL('../',import.meta.url));
export const SDP_MESSAGES=Object.freeze({
  SDP_SERVER_ADDRESS_INVALID:'서버 주소를 확인하세요. 선생님이 안내한 HTTPS 주소를 입력하세요.',
  SDP_REGISTRATION_REJECTED:'등록 코드가 만료됐거나 접속 등록이 회수됐습니다. 선생님께 새 등록 코드를 요청하세요.',
  SDP_ALREADY_REGISTERED:'이미 등록된 PC입니다. 다시 연결을 선택하세요.',
  SDP_NOT_REGISTERED:'서버 주소와 등록 코드로 이 PC를 먼저 등록하세요.',
  SDP_SERVER_UNREACHABLE:'실습 서버에 연결하지 못했습니다. 인터넷 연결과 서버 주소를 확인한 뒤 다시 시도하세요.',
  SDP_RESPONSE_INVALID:'서버 응답을 확인하지 못했습니다. 연결을 중단했습니다.',
  SDP_CONNECTION_BUSY:'연결 작업이 진행 중이거나 다른 앱이 접속 정보를 사용하고 있습니다. 잠시 후 다시 시도하세요.',
  SDP_RETRY_LATER:'요청이 많아 잠시 기다려야 합니다. 1분 후 다시 시도하세요.',
  SDP_STORAGE_INVALID:'PC의 접속 정보에 접근하지 못했습니다. 앱을 다시 실행한 뒤 같은 문제가 생기면 선생님께 알려주세요.',
  SDP_SERVER_CONFIGURATION_CHANGED:'실습 서버의 접속 설정이 변경됐습니다. 선생님께 연결 설정 갱신을 요청하세요.',
  SDP_REQUEST_CANCELLED:'연결 작업을 취소했습니다. 등록이 완료됐을 수 있으므로 현재 상태를 다시 확인하세요.',
  SDP_REQUEST_INVALID:'입력한 항목을 확인하세요.',SDP_ORIGIN_REJECTED:'이 앱의 연결 화면에서 다시 시도하세요.',
  SDP_CONNECTION_FAILED:'연결을 완료하지 못했습니다. 다시 연결을 선택하고, 계속 실패하면 선생님께 알려주세요.'
});
const error=code=>Object.assign(Error(code),{code});
const assets=new Map([['/connection/',['public/connection/index.html','text/html']],['/connection/connection.js',['public/connection/connection.js','text/javascript']],['/connection/connection.css',['public/connection/connection.css','text/css']]]);

/** One fixed local proxy keeps the student app URL stable across registration and reconnect. */
export async function startStudentLauncher({directory,projectRoot=ROOT,assetsRoot=projectRoot,config,port=5189,connection=createSdpStudentConnection({directory,projectRoot})}={}){
  let inner,innerSockets=new Set(),activeHost,closeAssembly,busy=false,expiresAt=0,generation=0,closed=false,operationTask;
  const sockets=new Set(),controllers=new Set();
  const stopInner=async()=>{const old=inner;inner=undefined;activeHost?.close();activeHost=undefined;for(const s of innerSockets)s.destroy();innerSockets.clear();if(old)await new Promise(r=>old.close(r));const finish=closeAssembly;closeAssembly=undefined;await finish?.();};
  const startInner=async result=>{
    await stopInner();if(closed)throw error('SDP_REQUEST_CANCELLED');let host,owned,server,finish;
    try{
      if(result){host=createSdpHostEngine(await readSdpHostConfiguration(result.profileFile,{projectRoot:resolve(projectRoot)}));
        // Confirm a live personal identity before displaying a connected state.
        await host.readIdentity();owned=await createTrustedAppAssembly({sdpHostEngine:host,studentModulePath:resolve(projectRoot,'student/engine-adapter.mjs')});finish=readTrustedAppAssembly(owned).close;
      }
      server=createStandaloneServer({config,assetsRoot,...(owned?{appAssembly:owned}:{})});
      const ownSockets=new Set();server.on('connection',s=>{ownSockets.add(s);s.once('close',()=>ownSockets.delete(s));});server.listen(0,'127.0.0.1');await once(server,'listening');
      if(closed)throw error('SDP_REQUEST_CANCELLED');
      inner=server;innerSockets=ownSockets;activeHost=host;closeAssembly=finish;expiresAt=result?.expiresAt??0;generation++;
    }catch(e){host?.close();server?.closeAllConnections();server?.close();await finish?.();throw e;}
  };
  await startInner();
  const server=http.createServer(async(req,res)=>{
    const send=(status,data)=>{if(res.destroyed||res.writableEnded)return;res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'}).end(JSON.stringify(data));};
    const controller=new AbortController();controllers.add(controller);const cancel=()=>controller.abort();req.once('aborted',cancel);res.once('close',cancel);
    let timer;const own=req.url?.startsWith('/api/sdp/')||assets.has(req.url);
    try{
      const address=server.address(),origin='http://127.0.0.1:'+address.port;
      const document=req.method==='GET'&&['/','/connection/','/personal/'].includes(req.url)&&req.headers['sec-fetch-mode']==='navigate'&&req.headers['sec-fetch-dest']==='document';
      if(closed||!req.url.startsWith('/')||req.url.startsWith('//')||req.headers.host!=='127.0.0.1:'+address.port||!['127.0.0.1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)
        ||req.headers.origin&&req.headers.origin!==origin||req.headers['sec-fetch-site']==='cross-site'&&!document||req.method==='POST'&&req.headers.origin!==origin)throw error('SDP_ORIGIN_REJECTED');
      if(assets.has(req.url)&&req.method==='GET'){
        const [file,type]=assets.get(req.url),bytes=await readFile(join(ROOT,file));
        res.writeHead(200,{'content-type':type+'; charset=utf-8','cache-control':'no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff','content-security-policy':"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"}).end(bytes);return;
      }
      if(req.url==='/api/sdp/status'&&req.method==='GET'){send(200,{ok:true,data:{...connection.status(),connected:Boolean(activeHost)&&expiresAt>Date.now(),expiresAt:expiresAt||null,busy,generation}});return;}
      if(own){
        if(req.method!=='POST'||!['/api/sdp/enroll','/api/sdp/renew','/api/sdp/reconnect','/api/sdp/disconnect'].includes(req.url))throw error('SDP_REQUEST_INVALID');
        if(busy)throw error('SDP_CONNECTION_BUSY');
        if(!/^application\/json(?:;\s*charset=utf-8)?$/i.test(req.headers['content-type']??'')||Number(req.headers['content-length']??0)>2048)throw error('SDP_REQUEST_INVALID');
        timer=setTimeout(cancel,35000);let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>2048)throw error('SDP_REQUEST_INVALID');chunks.push(chunk);}
        let body;try{body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));}catch{throw error('SDP_REQUEST_INVALID');}
        const keys=req.url==='/api/sdp/enroll'?['origin','code']:req.url==='/api/sdp/renew'?['code']:[];if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==keys.length||!keys.every(k=>Object.hasOwn(body,k)))throw error('SDP_REQUEST_INVALID');
        busy=true;operationTask=(async()=>{
          await stopInner();expiresAt=0;generation++;
          if(req.url==='/api/sdp/disconnect'){connection.disconnect();await startInner();send(200,{ok:true});return;}
          const result=await (req.url==='/api/sdp/enroll'?connection.enroll(body,{signal:controller.signal}):req.url==='/api/sdp/renew'?connection.renew(body,{signal:controller.signal}):connection.reconnect({signal:controller.signal}));
          if(controller.signal.aborted)throw error('SDP_REQUEST_CANCELLED');
          await startInner(result);send(200,{ok:true});
        })();try{await operationTask;}finally{busy=false;operationTask=undefined;}
        return;
      }
      if(!inner){send(503,{ok:false,error:{code:'ENGINE_NOT_CONNECTED',message:'SDP 연결 화면에서 다시 연결하세요.'}});return;}
      const target=inner.address();
      const headers={};for(const key of ['accept','content-type','content-length','sec-fetch-site','sec-fetch-mode','sec-fetch-dest','authorization','x-clco-mode','x-clco-work-mode','x-clco-eval-run-id','x-clco-eval-run-nonce','x-clco-capacity-run'])if(req.headers[key]!==undefined)headers[key]=req.headers[key];
      if(req.headers.origin)headers.origin='http://127.0.0.1:'+target.port;
      const forwarded=http.request({host:'127.0.0.1',port:target.port,path:req.url,method:req.method,headers,agent:false},response=>{
        if(res.destroyed){response.destroy();return;}
        const copied={};for(const key of ['content-type','content-security-policy','cache-control','x-content-type-options','referrer-policy'])if(response.headers[key]!==undefined)copied[key]=response.headers[key];
        res.writeHead(response.statusCode,copied);response.on('error',()=>res.destroy());response.pipe(res);
      });
      const abort=()=>forwarded.destroy();controller.signal.addEventListener('abort',abort,{once:true});
      res.once('close',()=>controller.signal.removeEventListener('abort',abort));
      forwarded.on('error',()=>send(503,{ok:false,error:{code:'ENGINE_NOT_CONNECTED',message:'연결이 변경됐습니다. 화면을 다시 불러오세요.'}}));
      req.pipe(forwarded);
      // The response lifetime owns the proxy cancellation hook.
      res.once('close',()=>{controllers.delete(controller);req.removeListener('aborted',cancel);});return;
    }catch(e){const code=Object.hasOwn(SDP_MESSAGES,e?.code)?e.code:'SDP_CONNECTION_FAILED';send(code==='SDP_ORIGIN_REJECTED'?403:code==='SDP_REQUEST_INVALID'?400:503,{ok:false,error:{code,message:SDP_MESSAGES[code]}});}
    finally{clearTimeout(timer);if(own||res.writableEnded){controllers.delete(controller);req.removeListener('aborted',cancel);res.removeListener('close',cancel);}}
  });
  server.on('connection',s=>{sockets.add(s);s.once('close',()=>sockets.delete(s));});server.requestTimeout=40000;server.headersTimeout=10000;
  const close=async()=>{if(closed)return;closed=true;for(const c of controllers)c.abort();for(const s of sockets)s.destroy();await new Promise(r=>server.close(r));await operationTask?.catch(()=>{});await stopInner();};
  try{server.listen(port,'127.0.0.1');await once(server,'listening');return {server,close};}catch(e){await close();throw e;}
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    const args=process.argv.slice(2);let personalConfig;for(let i=0;i<args.length;i++){if(args[i]==='--personal-config'&&!personalConfig&&args[i+1])personalConfig=args[++i];else throw error('SDP_REQUEST_INVALID');}
    const parent=process.env.LOCALAPPDATA;if(!parent)throw error('SDP_STORAGE_INVALID');
    const base=join(realpathSync.native(parent),'Keshev');mkdirSync(base,{recursive:true});
    const port=Number(process.env.ON_PORT??5189);if(!Number.isInteger(port)||port<1024||port>65535)throw error('SDP_REQUEST_INVALID');
    const config=await readPersonalConfiguration({file:personalConfig,projectRoot:resolve(ROOT)});
    const app=await startStudentLauncher({directory:join(base,'SdpConnection'),projectRoot:resolve(ROOT),config,port});
    console.log(`케셰브 SDP 연결: http://127.0.0.1:${port}/connection/`);
    process.once('SIGINT',()=>void app.close());process.once('SIGTERM',()=>void app.close());
  }catch(e){console.error(Object.hasOwn(SDP_MESSAGES,e?.code)?e.code:'SDP_LAUNCH_FAILED');process.exitCode=1;}
}
