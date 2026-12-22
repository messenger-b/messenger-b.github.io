import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const app = read('app.js'), html = read('index.html');
test('retired module is absent from all client runtime assets', () => {
  for (const path of ['app.js','supabase-bridge.js','index.html','styles.css','sw.js','manifest.webmanifest','icons.js','fcm-bridge.js','config.js']) assert.doesNotMatch(read(path), /alce/i, path);
  const desktop = [...html.matchAll(/class="rail-btn[^"]*" data-section="([^"]+)"/g)].map(m=>m[1]).sort();
  const mobile = [...html.matchAll(/class="mnav-btn[^"]*" data-section="([^"]+)"/g)].map(m=>m[1]).sort();
  assert.deepEqual(desktop,mobile);
  assert.deepEqual(desktop,['admin','announcements','chats','homework','schedule','settings','widgets']);
  for (const section of desktop.filter(s=>s!=='announcements')) assert.ok(html.includes('id="section-'+section+'"'));
});
test('chat list skips identical renders and preserves focused chat on changed markup', () => {
  const start=app.indexOf('  const chatListMarkup = new WeakMap();'),end=app.indexOf('  let chatListRenderQueued',start);
  assert.ok(start>=0&&end>start);
  const focused={closest:()=>({dataset:{chatId:'42'}})};
  let writes=0, focus=0;
  const list={contains:n=>n===focused,set innerHTML(value){writes++;},querySelector:selector=>({focus:()=>{assert.equal(selector,'[data-chat-id="42"]');focus++;}})};
  const context={document:{activeElement:focused}};
  vm.runInNewContext(app.slice(start,end),context);
  context.updateChatListHtml(list,'first'); context.updateChatListHtml(list,'first');
  assert.equal(writes,1);
  context.updateChatListHtml(list,'second'); assert.equal(writes,2); assert.equal(focus,2);
});
test('chat composer ignores IME composition keys and provides accessible search', () => {
  assert.match(app,/e\.isComposing \|\| e\.keyCode === 229/);
  assert.match(html,/id="chat-search-clear"[^>]*aria-label="Очистить поиск"/);
  assert.match(app,/class="chat-item .*aria-current=/);
});
