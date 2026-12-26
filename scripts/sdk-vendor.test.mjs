import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const read=path=>readFileSync(new URL('../'+path,import.meta.url));
const meta=JSON.parse(read('vendor/supabase-js.json'));
test('vendored SDK and upstream license match recorded bytes and digest',()=>{
  assert.equal(meta.name,'@supabase/supabase-js');
  assert.match(meta.version,/^\d+\.\d+\.\d+$/);
  assert.equal(meta.sdk.path,'vendor/supabase-js-'+meta.version+'.js');
  assert.match(meta.npmIntegrity,/^sha512-[A-Za-z0-9+/=]+$/);
  for(const entry of [meta.sdk,meta.license]){
    const bytes=read(entry.path);
    assert.equal(bytes.length,entry.bytes);
    assert.equal(createHash('sha256').update(bytes).digest('hex'),entry.sha256);
  }
  assert.equal(meta.sdk.sri,'sha256-'+createHash('sha256').update(read(meta.sdk.path)).digest('base64'));
});
test('both entrypoints use local integrity-checked SDK and worker precaches it',()=>{
  for(const path of ['index.html','oauth/consent.html']){
    const html=read(path).toString();
    assert.ok(html.includes('src="/'+meta.sdk.path+'" integrity="'+meta.sdk.sri+'"'));
    assert.doesNotMatch(html,/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js/);
  }
  assert.ok(read('sw.js').toString().includes("'/"+meta.sdk.path+"'"));
});
