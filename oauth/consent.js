(() => {
'use strict';
const SERVICE_USERNAME='chatgpt_depcifry',cfg=window.MESSENGER_B_CONFIG||{},root=document,$=s=>root.querySelector(s);
const authorizationId=new URLSearchParams(location.search).get('authorization_id');
const statusEl=$('#status'),loginPanel=$('#login-panel'),consentPanel=$('#consent-panel'),grantsPanel=$('#grants-panel'),logoutButton=$('#logout-button'),loginButton=$('#login-button'),approveButton=$('#approve-button'),denyButton=$('#deny-button');
const setStatus=(message,isError=false)=>{statusEl.textContent=message;statusEl.style.color=isError?'#ff9da7':'#a8bdd2'};
const show=e=>e.hidden=false,hide=e=>e.hidden=true;
if(!window.supabase?.createClient||!cfg.SUPABASE_URL||!cfg.SUPABASE_ANON_KEY){setStatus('Не удалось загрузить конфигурацию Supabase.',true);return}
const sb=window.supabase.createClient(cfg.SUPABASE_URL,cfg.SUPABASE_ANON_KEY,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true,storage:localStorage,storageKey:'messenger-b-mcp-session-v1'}});
async function requireServiceAccount(){
 const {data:{user},error:userError}=await sb.auth.getUser();if(userError)throw userError;if(!user)return null;
 const {data:profile,error}=await sb.from('profiles').select('username').eq('id',user.id).maybeSingle();if(error)throw error;
 if(profile?.username!==SERVICE_USERNAME){await sb.auth.signOut({scope:'local'});throw new Error('В этой странице разрешён только служебный аккаунт '+SERVICE_USERNAME+'.')}
 return user;
}
function renderScopes(scopeValue){
 const list=$('#scopes');list.replaceChildren();const scopes=String(scopeValue||'').trim().split(/\s+/).filter(Boolean);
 if(!scopes.length){const li=root.createElement('li');li.textContent='Отдельные стандартные scopes не запрошены.';list.append(li);return}
 for(const scope of scopes){const li=root.createElement('li');li.textContent=scope;list.append(li)}
}
function redirectSafely(value){
 const target=new URL(String(value||''));
 const loopback=target.hostname==='localhost'||target.hostname==='127.0.0.1'||target.hostname==='[::1]';
 if(target.username||target.password||!(target.protocol==='https:'||(target.protocol==='http:'&&loopback)))throw new Error('Auth вернул небезопасный адрес перенаправления.');
 location.assign(target.href);
}
async function loadAuthorization(){
 const {data,error}=await sb.auth.oauth.getAuthorizationDetails(authorizationId);if(error)throw error;if(!data)throw new Error('Auth не вернул данные OAuth-запроса.');
 if(!Object.prototype.hasOwnProperty.call(data,'authorization_id')){if(!data.redirect_url)throw new Error('Адрес перенаправления отсутствует.');redirectSafely(data.redirect_url);return}
 $('#client-name').textContent=data.client?.name||'Неизвестный OAuth-клиент';$('#redirect-uri').textContent=data.redirect_uri||'Не указан';renderScopes(data.scope);show(consentPanel);setStatus('Проверьте приложение и разрешения.');
}
async function loadGrants(){
 const list=$('#grant-list');list.replaceChildren();if(typeof sb.auth.oauth?.listGrants!=='function')throw new Error('Текущая версия Supabase Auth SDK не поддерживает listGrants. Обновите страницу и повторите попытку.');
 const {data,error}=await sb.auth.oauth.listGrants();if(error)throw error;const grants=Array.isArray(data)?data:[];
 if(!grants.length){const p=root.createElement('p');p.className='muted';p.textContent='Пока нет авторизованных OAuth-клиентов.';list.append(p)}
 for(const grant of grants){
  const row=root.createElement('div');row.className='grant';const detail=root.createElement('div'),name=root.createElement('strong'),scopes=root.createElement('small');
  name.textContent=grant.client?.name||grant.client?.id||'OAuth-клиент';scopes.textContent=Array.isArray(grant.scopes)?grant.scopes.join(' '):'';detail.append(name,scopes);
  const revoke=root.createElement('button');revoke.type='button';revoke.textContent='Отозвать';
  revoke.addEventListener('click',async()=>{if(!confirm('Отозвать доступ этого OAuth-клиента?'))return;revoke.disabled=true;const {error}=await sb.auth.oauth.revokeGrant({clientId:grant.client?.id});if(error){setStatus(error.message,true);revoke.disabled=false;return}setStatus('OAuth-доступ отозван.');await loadGrants()});
  row.append(detail,revoke);list.append(row);
 }
 show(grantsPanel);
}
async function continueAfterLogin(){
 const user=await requireServiceAccount();if(!user){show(loginPanel);hide(consentPanel);hide(grantsPanel);hide(logoutButton);setStatus('Войдите под '+SERVICE_USERNAME+'.');return}
 show(logoutButton);hide(loginPanel);if(authorizationId){hide(grantsPanel);await loadAuthorization()}else{hide(consentPanel);await loadGrants();setStatus('Управление ранее выданными OAuth-доступами.')}
}
$('#login-form').addEventListener('submit',async e=>{e.preventDefault();loginButton.disabled=true;setStatus('Выполняется вход в Supabase Auth…');try{const {error}=await sb.auth.signInWithPassword({email:$('#email').value.trim(),password:$('#password').value});$('#password').value='';if(error)throw error;await continueAfterLogin()}catch(error){$('#password').value='';setStatus(error instanceof Error?error.message:'Не удалось войти.',true);show(loginPanel)}finally{loginButton.disabled=false}});
approveButton.addEventListener('click',async()=>{approveButton.disabled=true;denyButton.disabled=true;try{if(!await requireServiceAccount())throw new Error('Сессия истекла. Войдите повторно.');const {data,error}=await sb.auth.oauth.approveAuthorization(authorizationId);if(error)throw error;redirectSafely(data.redirect_url)}catch(error){setStatus(error instanceof Error?error.message:'Не удалось подтвердить OAuth-доступ.',true);approveButton.disabled=false;denyButton.disabled=false}});
denyButton.addEventListener('click',async()=>{approveButton.disabled=true;denyButton.disabled=true;try{if(!await requireServiceAccount())throw new Error('Сессия истекла. Войдите повторно.');const {data,error}=await sb.auth.oauth.denyAuthorization(authorizationId);if(error)throw error;redirectSafely(data.redirect_url)}catch(error){setStatus(error instanceof Error?error.message:'Не удалось отклонить OAuth-доступ.',true);approveButton.disabled=false;denyButton.disabled=false}});
logoutButton.addEventListener('click',async()=>{const {error}=await sb.auth.signOut({scope:'local'});if(error){setStatus(error.message,true);return}location.reload()});
continueAfterLogin().catch(error=>{show(loginPanel);hide(consentPanel);hide(grantsPanel);setStatus(error instanceof Error?error.message:'Не удалось проверить сессию.',true)});
})();
