import assert from 'node:assert/strict';
import { createStudentView } from '../student/extension.mjs';

// DOM replacement is central to the record-filter regression being checked.
class Node {
  constructor(tag) { this.tagName = tag; this.childNodes = []; this.attributes = {}; this.events = {}; this.parentNode = null; this.value = ''; }
  set textContent(v) { this.content = String(v); this.childNodes = []; }
  get textContent() { return (this.content ?? '') + this.childNodes.map(n => n.textContent).join(' '); }
  setAttribute(k, v) { this.attributes[k] = String(v); }
  getAttribute(k) { return this.attributes[k] ?? null; }
  querySelectorAll() { return all(this).filter(n => n.tagName === 'select' || n.tagName === 'button'); }
  focus() { this.focused = true; }
  append(...nodes) { for (const n of nodes) { n.parentNode = this; this.childNodes.push(n); } }
  addEventListener(k, fn) { this.events[k] = fn; }
  replaceWith(n) { const p = this.parentNode; assert.ok(p, 'rendered root must be attached'); p.childNodes[p.childNodes.indexOf(this)] = n; n.parentNode = p; this.parentNode = null; }
}
globalThis.document = { createElement: tag => new Node(tag) };
const all = n => [n, ...n.childNodes.flatMap(all)];
const find = (n, predicate) => { const match = all(n).find(predicate); assert.ok(match, 'control exists'); return match; };
const button = (n, name) => find(n, e => e.tagName === 'button' && e.textContent === name);
const root = new Node('main');
const view = createStudentView();
const events = [
  {id: 'recent', kind: 'xdr', at: '2026-12-04T10:00:00Z', appId: 'a', summary: 'new', state: {access: 'denied'}, evidence: [{id:'ev',text:'source'}], rules: []},
  {id: 'older', kind: 'access', at: '2026-12-03T10:00:00Z', appId: 'b', summary: 'old', state: {access:'allowed'}, evidence: [], rules: []},
];
root.append(view.renderEvents({status: 'ok', data: events, mode: 'demo'}));
let select = find(root, e => e.attributes['aria-label'] === '기록 종류');
select.value = 'xdr'; select.events.change();
assert.match(root.textContent, /전체 2건 중 표시 1건/);
assert.equal(all(root).some(e => e.attributes['data-student-event-id'] === 'older'), false);
button(root, 'recent 상세').events.click();
assert.ok(all(root).some(e => e.attributes['data-student-event-detail'] === 'recent'));
button(root, '기록 필터 초기화').events.click();
assert.match(root.textContent, /표시 2건/);
assert.equal(all(root).some(e => e.attributes['data-student-event-detail']), false);
assert.match(view.renderEvents({status:'error', mode:'disconnected', error:{code:'ENGINE_NOT_CONNECTED'}}).textContent, /기본 실행에서는 정상적인 제한/);
assert.match(view.renderEvents({status:'ok', data: [], mode:'connected'}).textContent, /안전하다는 판정은 아닙니다/);
console.log('PASS: record filter, detail, reset, empty and disconnected states');

let response, calls = 0, changes = 0;
const pcView = createStudentView({api:{get: async path => {assert.equal(path,'/api/pc/status'); calls++; return response;}}, onChange: () => changes++});
const args = {mode:'disconnected', notifications:[{resource:'me',code:'ENGINE_NOT_CONNECTED',message:'offline'},{resource:'events',code:'ENGINE_NOT_CONNECTED',message:'offline'}]};
const sample = (cpu, memory, disk) => ({schema:'aleph.on.pc-status.v1', source:'local-pc', measuredAt:new Date().toISOString(), metrics:{cpu:{state:'ok',usagePercent:cpu}, memory:{state:'ok',usedBytes:memory,totalBytes:100}, disk:{state:'ok',freeBytes:disk,totalBytes:100}}});
let panel = pcView.renderStatus(args);
assert.equal(calls,0,'no automatic PC queries');
response = {ok:true,data:sample(90,90,5)};
await button(panel, 'PC 실측 비교 조회').events.click();
panel = pcView.renderStatus(args);
assert.match(panel.textContent, /CPU 사용률 85% 이상/);
assert.match(panel.textContent, /디스크 여유 10% 미만/);
assert.match(panel.textContent, /1개 안내로 묶었습니다/);
response = {ok:true,data:sample(20,30,40)};
await button(panel, 'PC 실측 비교 조회').events.click();
panel = pcView.renderStatus(args);
assert.match(panel.textContent, /-70.0%p/);
assert.match(panel.textContent, /\+35.0%p/);
assert.match(panel.textContent, /참고 기준을 넘은 주의 항목이 없습니다/);
response = {ok:false,error:{code:'FAIL'}};
await button(panel, 'PC 실측 비교 조회').events.click();
panel = pcView.renderStatus(args);
assert.match(panel.textContent, /과거 실측 기록/);
assert.match(panel.textContent, /현재 실측 확인 불가/);
assert.doesNotMatch(panel.textContent, /참고 기준을 넘은 주의 항목이 없습니다/);
response = {ok:true,data:{...sample(0,0,100), measuredAt:'2020-01-01T00:00:00Z'}};
await button(panel, 'PC 실측 비교 조회').events.click();
assert.match(pcView.renderStatus(args).textContent, /현재 PC의 실측 결과를 확인할 수 없습니다/);
assert.equal(calls,4);
assert.equal(changes,8);
console.log('PASS: PC comparison, threshold guidance, failed/stale results, grouped alerts');
const realTimer = globalThis.setTimeout;
let expire, expiryCalls = 0;
globalThis.setTimeout = fn => { expire = fn; return {unref(){}}; };
try {
  const timed = createStudentView({api:{get:async () => {expiryCalls++; return {ok:true,data:sample(90,90,5)};}}});
  await button(timed.renderStatus(args),'PC 실측 비교 조회').events.click();
  expire();
  const expired = timed.renderStatus(args).textContent;
  assert.match(expired,/과거 실측 기록/);
  assert.match(expired,/현재 실측 확인 불가/);
  assert.doesNotMatch(expired,/주의 · CPU 사용률/);
  assert.equal(expiryCalls,1,'expiry must not automatically collect PC data');
} finally { globalThis.setTimeout = realTimer; }
console.log('PASS: aging values lose current-status guidance without auto collection');
