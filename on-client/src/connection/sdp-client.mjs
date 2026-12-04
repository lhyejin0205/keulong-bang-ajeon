// Trusted local runtime: neither private keys nor session tokens reach the browser.
import http from 'node:http';
import https from 'node:https';
import {join,resolve,relative,dirname,parse,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {lstatSync,mkdirSync,realpathSync,readFileSync,writeFileSync,renameSync,unlinkSync,openSync,closeSync,fstatSync,readSync} from 'node:fs';
import {generateKeyPairSync,createPrivateKey,createPublicKey,createHash,sign,X509Certificate,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {enrollmentMessage,sessionMessage} from './sdp-proof.mjs';

const fail=code=>{throw Object.assign(Error(code),{code});};
const sha=b=>createHash('sha256').update(b).digest('hex');
const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const uuid=s=>typeof s==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(s);
const token=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{43}$/.test(s);
const fields=(v,required)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===required.length&&required.every(k=>Object.hasOwn(v,k));

export function sdpControlOrigin(raw){
  try{const u=new URL(raw);if(u.origin!==raw||u.username||u.password||u.protocol!=='https:'&&!(u.protocol==='http:'&&u.hostname==='127.0.0.1'))throw 0;return u.origin;}catch{fail('SDP_SERVER_ADDRESS_INVALID');}
}

function assertConnectionDescriptor(connection,origin){
  if(!fields(connection,['schema','origin','projectId','issuer','audience','host','port','servername','resources'])
    ||connection.schema!=='keshev.sdp.connection.v1'||connection.origin!==origin
    ||connection.issuer!==origin+'/oidc/student'||connection.audience!=='keshev-sdp-lab')fail('SDP_RESPONSE_INVALID');
}

/** Bounded trusted HTTPS. Loopback HTTP is allowed only for a lab running on this PC. */
export function requestSdpControl(origin,path,body,{signal,ca}={}){
  sdpControlOrigin(origin);if(!['/v1/connection','/v1/enroll','/v1/session/challenge','/v1/session'].includes(path))fail('SDP_REQUEST_INVALID');
  return new Promise((resolvePromise,reject)=>{
    let req,res,done=false,timer;
    const finish=(code,data)=>{if(done)return;done=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);if(code){res?.destroy();req?.destroy();reject(Object.assign(Error(code),{code}));}else resolvePromise(data);};
    const abort=()=>finish('SDP_REQUEST_CANCELLED');if(signal?.aborted){abort();return;}signal?.addEventListener('abort',abort,{once:true});
    timer=setTimeout(()=>finish('SDP_SERVER_UNREACHABLE'),12000);
    try{
      const bytes=body===undefined?undefined:Buffer.from(JSON.stringify(body));
      req=(origin.startsWith('https:')?https:http).request(origin+path,{method:body===undefined?'GET':'POST',agent:false,rejectUnauthorized:true,...(ca?{ca}:{}),maxHeaderSize:8192,
        headers:{accept:'application/json',...(bytes?{'content-type':'application/json','content-length':bytes.length}:{})}},incoming=>{
        res=incoming;if(done){res.destroy();return;}
        res.on('error',()=>finish('SDP_SERVER_UNREACHABLE'));res.once('aborted',()=>finish('SDP_SERVER_UNREACHABLE'));
        if(res.statusCode!==200){finish(res.statusCode===403?'SDP_REGISTRATION_REJECTED':res.statusCode===429?'SDP_RETRY_LATER':'SDP_SERVER_UNREACHABLE');return;}
        if(!/^application\/json(?:;\s*charset=utf-8)?$/i.test(res.headers['content-type']??'')||res.headers['content-encoding']){finish('SDP_RESPONSE_INVALID');return;}
        let size=0;const chunks=[];res.on('data',chunk=>{size+=chunk.length;if(size>24576)finish('SDP_RESPONSE_INVALID');else chunks.push(chunk);});
        res.on('end',()=>{if(done)return;try{const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));if(!fields(data,['ok','data'])||data.ok!==true)throw 0;finish(null,data.data);}catch{finish('SDP_RESPONSE_INVALID');}});
      });req.on('error',()=>finish('SDP_SERVER_UNREACHABLE'));req.end(bytes);
    }catch{finish('SDP_SERVER_UNREACHABLE');}
  });
}

function inspectDirectory(path){
  let current=resolve(path);for(;;){const s=lstatSync(current);if(!s.isDirectory()||s.isSymbolicLink()||!same(realpathSync.native(current),current))fail('SDP_STORAGE_INVALID');const parent=dirname(current);if(parent===current)break;current=parent;}
}
function secureRead(file,max=24576){
  inspectDirectory(dirname(file));let fd;
  try{const named=lstatSync(file);if(!named.isFile()||named.isSymbolicLink()||named.nlink!==1||named.size>max||!same(realpathSync.native(file),file))fail('SDP_STORAGE_INVALID');
    fd=openSync(file,'r');const before=fstatSync(fd);if(before.ino!==named.ino||before.dev!==named.dev||before.size!==named.size)fail('SDP_STORAGE_INVALID');
    const bytes=Buffer.alloc(max+1);let size=0;while(size<bytes.length){const n=readSync(fd,bytes,size,bytes.length-size,null);if(!n)break;size+=n;}
    const after=fstatSync(fd),end=lstatSync(file);if(size>max||size!==before.size||before.mtimeMs!==after.mtimeMs||before.ctimeMs!==after.ctimeMs||end.ino!==before.ino||end.dev!==before.dev||end.nlink!==1||end.isSymbolicLink())fail('SDP_STORAGE_INVALID');
    return new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,size));
  }finally{if(fd!==undefined)closeSync(fd);}
}
function put(file,value){
  inspectDirectory(dirname(file));const tmp=file+'.'+randomUUID()+'.tmp';
  try{writeFileSync(tmp,typeof value==='string'?value:JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});renameSync(tmp,file);}finally{try{unlinkSync(tmp);}catch(error){if(error.code!=='ENOENT')throw error;}}
}
function optional(file){try{return secureRead(file);}catch(error){if(error.code==='ENOENT')return null;throw error;}}

/** One profile belongs to one PC key. The invitation is never saved. */
export function createSdpStudentConnection({directory,projectRoot,request=requestSdpControl}){
  if(typeof directory!=='string'||!same(resolve(directory),directory)||directory===parse(directory).root||process.platform==='win32'&&(!/^[A-Za-z]:\\/.test(directory)||directory.slice(2).includes(':')))fail('SDP_STORAGE_INVALID');
  inspectDirectory(resolve(projectRoot));const rel=relative(resolve(projectRoot),directory);if(!rel||!rel.startsWith('..'+sep)&&rel!=='..'&&!parse(rel).root)fail('SDP_STORAGE_IN_PROJECT');
  // The parent is chosen by the trusted launcher, never by a browser request.
  inspectDirectory(dirname(directory));
  try{mkdirSync(directory,{mode:0o700});if(process.platform==='win32'){
    const script=fileURLToPath(new URL('../../tools/sdp-private-directory.ps1',import.meta.url));
    execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script,'-Directory',directory],{windowsHide:true,stdio:'pipe',timeout:10000});
  }}catch(error){if(error.code!=='EEXIST')fail('SDP_STORAGE_INVALID');}
  inspectDirectory(directory);
  const p=name=>join(directory,name);let busy=false;
  const acquire=()=>{
    const file=p('operation.sqlite');let db;
    try{
      inspectDirectory(directory);
      try{const st=lstatSync(file);if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||st.size>1048576)fail('SDP_STORAGE_INVALID');}catch(e){if(e.code!=='ENOENT')throw e;}
      db=new DatabaseSync(file);db.exec('PRAGMA busy_timeout=0; BEGIN IMMEDIATE;');return db;
    }catch(e){db?.close();fail(e.errcode===5||e.errcode===6?'SDP_CONNECTION_BUSY':'SDP_STORAGE_INVALID');}
  };
  const locked=async work=>{
    if(busy)fail('SDP_CONNECTION_BUSY');busy=true;let db;
    // SQLite releases the OS file lock even after forced process termination.
    // Keep the transaction open while the PC key and registration are changed.
    try{db=acquire();return await work();}
    finally{try{if(db){try{db.exec('ROLLBACK');}finally{db.close();}}}finally{busy=false;}}
  };
  const state=()=>{const raw=optional(p('registration.json'));if(!raw)return null;let value;try{value=JSON.parse(raw);}catch{fail('SDP_STORAGE_INVALID');}
    if(!fields(value,['schema','origin','deviceId'])||value.schema!=='keshev.sdp.registration.v1'||value.deviceId!==null&&!uuid(value.deviceId))fail('SDP_STORAGE_INVALID');sdpControlOrigin(value.origin);return value;};
  const publicKey=()=>createPublicKey(createPrivateKey(secureRead(p('device.key'),8192)));
  const signed=bytes=>sign('sha256',bytes,createPrivateKey(secureRead(p('device.key'),8192))).toString('base64url');
  async function login(current,signal){
    if(!current?.deviceId)fail('SDP_NOT_REGISTERED');
    const challenge=await request(current.origin,'/v1/session/challenge',{deviceId:current.deviceId},{signal});
    if(!fields(challenge,['challenge','expiresAt'])||!token(challenge.challenge)||!Number.isSafeInteger(challenge.expiresAt)||challenge.expiresAt<=Date.now()||challenge.expiresAt>Date.now()+125000)fail('SDP_RESPONSE_INVALID');
    const result=await request(current.origin,'/v1/session',{deviceId:current.deviceId,challenge:challenge.challenge,signature:signed(sessionMessage(current.deviceId,challenge.challenge))},{signal});
    if(!fields(result,['token','expiresAt','connection'])||typeof result.token!=='string'||result.token.length>8192||!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(result.token))fail('SDP_RESPONSE_INVALID');
    const connection=result.connection;
    assertConnectionDescriptor(connection,current.origin);
    let claims;try{claims=JSON.parse(Buffer.from(result.token.split('.')[1],'base64url'));}catch{fail('SDP_RESPONSE_INVALID');}
    if(claims.iss!==connection.issuer||claims.aud!==connection.audience||typeof claims.sub!=='string'||!Number.isSafeInteger(claims.exp)||claims.exp*1000!==result.expiresAt||result.expiresAt<=Date.now()||result.expiresAt>Date.now()+905000)fail('SDP_RESPONSE_INVALID');
    const profile={schema:'alekov.sdp.host.v1',projectId:connection.projectId,host:connection.host,port:connection.port,servername:connection.servername,
      caFile:p('ca.pem'),certFile:p('device.pem'),keyFile:p('device.key'),tokenFile:p('token.txt'),resources:connection.resources};
    // Reconnect cannot silently retarget an existing trusted connection.
    const old=optional(p('profile.json')),text=JSON.stringify(profile,null,2)+'\n';if(old!==null&&old!==text)fail('SDP_SERVER_CONFIGURATION_CHANGED');
    put(p('token.txt'),result.token+'\n');if(old===null)put(p('profile.json'),text);
    return {profileFile:p('profile.json'),expiresAt:result.expiresAt};
  }
  const register=({origin,code},{signal,renew=false}={})=>locked(async()=>{
      let current=state();if(renew){if(!current?.deviceId)fail('SDP_NOT_REGISTERED');origin=current.origin;}
      sdpControlOrigin(origin);if(!token(code))fail('SDP_REGISTRATION_REJECTED');
      if(current?.deviceId&&!renew)fail('SDP_ALREADY_REGISTERED');
      if(!current||current.origin!==origin){
        assertConnectionDescriptor(await request(origin,'/v1/connection',undefined,{signal}),origin);
        if(signal?.aborted)fail('SDP_REQUEST_CANCELLED');
        if(!current){
          if(optional(p('device.key'))!==null)fail('SDP_STORAGE_INVALID');
          const pair=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
          writeFileSync(p('device.key'),pair.privateKey.export({type:'pkcs8',format:'pem'}),{flag:'wx',mode:0o600});
        }
        current={schema:'keshev.sdp.registration.v1',origin,deviceId:null};put(p('registration.json'),current);
      }
      const key=publicKey(),publicKeyPem=key.export({type:'spki',format:'pem'}),hash=sha(key.export({type:'spki',format:'der'}));
      const enrolled=await request(origin,'/v1/enroll',{code,publicKeyPem,signature:signed(enrollmentMessage(code,hash))},{signal});
      if(!fields(enrolled,['deviceId','certificate','ca'])||!uuid(enrolled.deviceId)||typeof enrolled.certificate!=='string'||enrolled.certificate.length>8192||typeof enrolled.ca!=='string'||enrolled.ca.length>8192)fail('SDP_RESPONSE_INVALID');
      try{const cert=new X509Certificate(enrolled.certificate),ca=new X509Certificate(enrolled.ca);
        if(!ca.ca||cert.ca||!cert.checkIssued(ca)||!cert.verify(ca.publicKey)||sha(cert.publicKey.export({type:'spki',format:'der'}))!==hash||Date.parse(cert.validFrom)>Date.now()+1000||Date.parse(cert.validTo)<=Date.now())throw 0;
      }catch{fail('SDP_RESPONSE_INVALID');}
      put(p('device.pem'),enrolled.certificate);put(p('ca.pem'),enrolled.ca);current={...current,deviceId:enrolled.deviceId};put(p('registration.json'),current);
      return login(current,signal);
    });
  return Object.freeze({
    status(){const current=state();return {registered:Boolean(current?.deviceId),pending:Boolean(current&&!current.deviceId),origin:current?.origin??null,busy};},
    enroll(input,options){return register(input,options);},
    renew({code},{signal}={}){return register({code},{signal,renew:true});},
    reconnect({signal}={}){return locked(()=>login(state(),signal));},
    disconnect(){if(busy)fail('SDP_CONNECTION_BUSY');const db=acquire();try{try{unlinkSync(p('token.txt'));}catch(error){if(error.code!=='ENOENT')throw error;}}finally{db.exec('ROLLBACK');db.close();}}
  });
}
