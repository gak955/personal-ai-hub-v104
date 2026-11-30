/* AI API Hub v1.0.1 - bilingual guide contrast and first-run walkthrough fix */
const app = document.getElementById('app');
const STORAGE_KEY = 'pah_v04';
const PROJECTS_KEY = 'pah_projects_v1';
const CREDENTIALS_KEY = 'pah_credentials_v1';
const DB_NAME='personal-ai-hub-db'; const DB_STORE='kv'; const DB_VERSION=2; const FILE_STORE='files'; const REF_STORE='fileRefs'; let dbPromise=null; let persistQueue=Promise.resolve();
const state = { view:'chats', providers:[], chats:[], projects:[], activeChat:null, activeProject:null, editingProvider:null, credentialSession:{}, secureStorage:{mode:'unknown',migrated:false,invalidated:false,warningShown:false,decryptFailed:false}, selectedFiles:[], editingMessageIndex:null, draftText:'', replyTo:null, referenceContext:null, selectedContent:null, filesCache:[], fileRefsCache:[], filesView:{query:'',sort:'date',filter:'all',selected:[]}, migrationReport:null, activeController:null, generatingChat:null, deviceProfile:{name:'',cpu:'',cores:'',ramGb:'',os:'',browser:''}, settings:{language:'en',customInstructions:'',autoRepair:true,runnerSecurityMode:'secure'}, codeDraft:null, idCounters:{nextChatCode:'1000',nextTurnCode:'1'} };
const uid = p => p + '_' + Math.random().toString(36).slice(2,10);
const esc = s => String(s ?? '').replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[m]));
const protocols = ['OpenAI Compatible','Anthropic Compatible','Google Gemini Compatible','Generic REST (Configurable)','Higgsfield','Custom REST API','Local Offline Mock'];
function normalizeProtocol(value){const s=String(value??'').trim();if(/^باز کردن\s*AI Compatible$/i.test(s)||/^OpenAI Compatible$/i.test(s))return 'OpenAI Compatible';if(/^باز کردنAI Compatible$/i.test(s))return 'OpenAI Compatible';return s;}
const capOptions = ['chat','vision','file','image','video','image-edit','video-edit','code'];
const capLabels = {chat:'چت متنی',vision:'تحلیل تصویر (Vision)',file:'فایل‌ها',image:'تولید تصویر',video:'تولید ویدیو','image-edit':'ویرایش تصویر','video-edit':'ویرایش ویدیو',code:'کدنویسی'};
function capLabel(key){if(state.settings?.language==='en')return ({chat:'Text chat',vision:'Image analysis',file:'Files',image:'Image generation',video:'Video generation','image-edit':'Image editing','video-edit':'Video editing',code:'Coding'})[key]||key;return capLabels[key]||key;}
const DIAG_KEY='pah_diagnostic_logs_v1';
function diagRead(){try{return JSON.parse(localStorage.getItem(DIAG_KEY)||'[]')}catch{return []}}
function diagLog(event,details={}){try{const rows=diagRead();rows.push({time:new Date().toISOString(),event,...details});while(rows.length>250)rows.shift();localStorage.setItem(DIAG_KEY,JSON.stringify(rows))}catch(e){console.warn('Diagnostic log could not be saved',e)}}
function diagSafeText(text){const t=String(text||'');return /user\s+safety\s*:\s*safe|response\s+safety\s*:\s*safe/i.test(t)?t.slice(0,300):undefined}
function isSuspiciousSafetyMarker(text){return /user\s+safety\s*:\s*safe|response\s+safety\s*:\s*safe/i.test(String(text||''))}
function classifyStreamError(e){const n=String(e?.name||'Error');const m=String(e?.message||e);if(n==='AbortError')return 'aborted';if(/network|fetch|connection|reader|stream/i.test(m))return 'stream_transport_error';if(/API در جریان پاسخ|خطای API|quota|rate limit|401|403|429|5\d\d/i.test(m))return 'stream_api_error';return 'stream_processing_error'}
function exportDiagnosticLogs(){const data=JSON.stringify(diagRead(),null,2);const url=URL.createObjectURL(new Blob([data],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='Personal_AI_Hub_diagnostics.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
function clearDiagnosticLogs(){if(!confirm('همه گزارش‌های تشخیصی محلی پاک شوند؟'))return;localStorage.removeItem(DIAG_KEY);renderSecurity()}
const capConfigHelp = `نمونه تنظیم برای هر قابلیت (JSON): {"image":{"method":"POST","endpoint":"/images/generations","model":"نام-مدل","requestTemplate":"{\"model\":{{model}},\"prompt\":{{prompt}}}","responsePath":"data.0.url","outputType":"image-url"}}. مسیرها و قالب دقیق باید مطابق مستندات رسمی همان API باشند.`;
function openAppDB(){if(dbPromise)return dbPromise;dbPromise=new Promise((resolve,reject)=>{const req=indexedDB.open(DB_NAME,DB_VERSION);req.onupgradeneeded=()=>{const db=req.result;if(!db.objectStoreNames.contains(DB_STORE))db.createObjectStore(DB_STORE,{keyPath:'key'});if(!db.objectStoreNames.contains(FILE_STORE))db.createObjectStore(FILE_STORE,{keyPath:'id'});if(!db.objectStoreNames.contains(REF_STORE)){const rs=db.createObjectStore(REF_STORE,{keyPath:'refId'});rs.createIndex('byFileId','fileId',{unique:false})}};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error||Error('IndexedDB unavailable'))});return dbPromise}
async function dbGet(key){const db=await openAppDB();return new Promise((resolve,reject)=>{const tx=db.transaction(DB_STORE,'readonly'),req=tx.objectStore(DB_STORE).get(key);req.onsuccess=()=>resolve(req.result?.value);req.onerror=()=>reject(req.error)})}
async function dbSet(key,value){const db=await openAppDB();return new Promise((resolve,reject)=>{const tx=db.transaction(DB_STORE,'readwrite');tx.objectStore(DB_STORE).put({key,value});tx.oncomplete=()=>resolve(true);tx.onerror=()=>reject(tx.error||Error('IndexedDB write failed'));tx.onabort=()=>reject(tx.error||Error('IndexedDB transaction aborted'))})}
async function dbDelete(key){const db=await openAppDB();return new Promise((resolve,reject)=>{const tx=db.transaction(DB_STORE,'readwrite');tx.objectStore(DB_STORE).delete(key);tx.oncomplete=()=>resolve(true);tx.onerror=()=>reject(tx.error)})}
function queueDbSet(key,value){let snapshot=value;try{if(typeof structuredClone==='function')snapshot=structuredClone(value)}catch{}persistQueue=persistQueue.catch(()=>{}).then(()=>dbSet(key,snapshot));persistQueue.catch(e=>console.error('Local persistence error',e));return persistQueue}
async function getCredentialCryptoKey(){let key=await dbGet('credentialCryptoKey');if(key)return key;if(!crypto?.subtle)throw Error('رمزگذاری امن در این مرورگر پشتیبانی نمی‌شود؛ برنامه را از HTTPS باز کنید.');key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);await dbSet('credentialCryptoKey',key);return key}
async function encryptLocalCredentials(obj){const key=await getCredentialCryptoKey(),iv=crypto.getRandomValues(new Uint8Array(12)),bytes=new TextEncoder().encode(JSON.stringify(obj)),cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,bytes);return {format:'PAH-Credentials',version:1,iv:Array.from(iv),cipher:Array.from(new Uint8Array(cipher))}}
async function decryptLocalCredentials(box){const key=await getCredentialCryptoKey(),plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:new Uint8Array(box.iv)},key,new Uint8Array(box.cipher));return JSON.parse(new TextDecoder().decode(plain))}
const SECURE_STORAGE_KEY='secureStorageState';
function isAndroidWebView(){try{return !!(window.AndroidTokenNativeBridge||window.androidDownloadChannel||(/Android/.test(navigator.userAgent||'')&&/wv/.test(navigator.userAgent||'')))}catch(e){return false}}
var _secureSeq=0; var _securePending={};
function _secureReply(id, reply){var pending=_securePending[id];if(!pending)return;delete _securePending[id];clearTimeout(pending.timer);try{var data=PAH103.parseSecureStorageReply(reply,id);pending.resolve(data)}catch(e){pending.reject(e)}}
window.__pahSecureStorageReply=function(id,reply){_secureReply(id,reply)};
try{window.addEventListener('message',function(ev){try{var d=typeof ev.data==='string'?JSON.parse(ev.data):ev.data;if(d&&d.__pahSecure&&typeof d.id==='string')_secureReply(d.id,d)}catch(e){}})}catch(e){}
function _waitSecureToken(ms){return new Promise(function(resolve){var start=Date.now();(function poll(){if(window.__pahSecureToken){resolve(window.__pahSecureToken);return}if(Date.now()-start>=ms){resolve(null);return}setTimeout(poll,100)})()})}
async function secureStorageCall(action,payload,timeoutMs){
  payload=payload||{}; timeoutMs=timeoutMs||10000;
  var id='sec_'+(++_secureSeq)+'_'+Date.now();
  var req=PAH103.buildSecureStorageRequest(action,payload,id);
  var channel=window.androidSecureStorage;
  if(channel&&typeof channel.postMessage==='function'){
    return new Promise(function(resolve,reject){
      var timer=setTimeout(function(){delete _securePending[id];reject(new Error('Secure storage reply timed out.'))},timeoutMs);
      _securePending[id]={resolve:resolve,reject:reject,timer:timer};
      try{channel.postMessage(JSON.stringify(req))}catch(e){delete _securePending[id];clearTimeout(timer);reject(e)}
    });
  }
  var bridge=window.AndroidSecureStorageBridge;
  if(bridge&&typeof bridge.handleSecureStorage==='function'){
    var token=await _waitSecureToken(1000);
    if(!token)throw new Error('Secure storage token is unavailable.');
    var reply=bridge.handleSecureStorage(token,JSON.stringify(req));
    return PAH103.parseSecureStorageReply(reply,id);
  }
  throw new Error('secure-bridge-unavailable');
}
async function saveSecureCredentialsFromSession(){
  var errors=[];
  var ids=Object.keys(state.credentialSession||{});
  for(var i=0;i<ids.length;i++){var id=ids[i];var value=state.credentialSession[id];if(typeof value!=='string'||!value)continue;try{await secureStorageCall('putCredential',{providerId:id,value:value})}catch(e){errors.push(id+': '+(e.message||e))}}
  if(!errors.length){
    try{var list=await secureStorageCall('listProviderIds',{});var plan=PAH103.planKeystoreMigration(ids,(list&&list.providerIds)||[],{verified:false,errors:[]});for(var j=0;j<plan.deletes.length;j++){try{await secureStorageCall('deleteCredential',{providerId:plan.deletes[j]})}catch(e){errors.push(plan.deletes[j]+': '+(e.message||e))}}}catch(e){errors.push('list: '+(e.message||e))}
  }
  return {ok:errors.length===0,errors:errors};
}
async function migrateCredentialsToKeystore(){
  var ids=Object.keys(state.credentialSession||{}).filter(function(id){return PAH103.validateSecureProviderId(id)&&typeof state.credentialSession[id]==='string'&&state.credentialSession[id]});
  if(!ids.length){state.secureStorage.migrated=true;return true}
  var putErrors=[];
  for(var i=0;i<ids.length;i++){try{await secureStorageCall('putCredential',{providerId:ids[i],value:state.credentialSession[ids[i]]})}catch(e){putErrors.push(ids[i])}}
  if(putErrors.length)return false;
  var listed=[];
  try{var list=await secureStorageCall('listProviderIds',{});listed=(list&&list.providerIds)||[]}catch(e){return false}
  var verified=ids.every(function(id){return listed.indexOf(id)!==-1});
  var plan=PAH103.planKeystoreMigration(ids,listed,{verified:verified,errors:[]});
  if(!plan.deleteLegacyBox)return false;
  try{await dbDelete('credentialsEncrypted');await dbDelete('credentialCryptoKey')}catch(e){console.warn('Legacy credential box could not be deleted after migration',e);return false}
  state.secureStorage.migrated=true;
  return true;
}
async function loadSecureStorage(legacyBoxExists){
  var savedState=null; try{savedState=await dbGet(SECURE_STORAGE_KEY)}catch(e){}
  if(savedState&&savedState.migrated===true)state.secureStorage.migrated=true;
  if(!isAndroidWebView()){state.secureStorage.mode='indexeddb';return}
  if(state.secureStorage.decryptFailed){state.secureStorage.mode='indexeddb-fallback';return}
  try{
    var status=await secureStorageCall('status',{},3000);
    if(status&&status.status==='unavailable'){state.secureStorage.mode='indexeddb-fallback';return}
    var hadKeysAtInvalidation=Object.keys(state.credentialSession||{}).length>0;
    if(status&&status.status==='invalidated'){state.secureStorage.invalidated=true;state.secureStorage.migrated=false}
    state.secureStorage.mode='keystore';
    if(state.secureStorage.migrated&&!legacyBoxExists){
      var list=await secureStorageCall('listProviderIds',{});
      var providerIds=(list&&list.providerIds)||[];
      for(var i=0;i<providerIds.length;i++){var pid=providerIds[i];if(!PAH103.validateSecureProviderId(pid))continue;try{var got=await secureStorageCall('getCredential',{providerId:pid});if(got&&typeof got.value==='string'&&got.value)state.credentialSession[pid]=got.value}catch(e){console.warn('Credential could not be read from secure storage',pid)}}
    }else{
      var ok=await migrateCredentialsToKeystore();
      if(!ok){state.secureStorage.mode='indexeddb-fallback';return}
    }
    if(state.secureStorage.invalidated){
      state.secureStorage.invalidated=false;
      if(hadKeysAtInvalidation)alert('کلید ذخیره امن (Keystore) پس از تغییر قفل صفحه بازسازی شد؛ کلیدهای API موجود دوباره در Keystore ذخیره شدند. اگر کلیدی از دست رفته است، آن را دوباره وارد کنید.');
      else alert('کلید ذخیره امن (Keystore) پس از تغییر قفل صفحه بازسازی شد و کلیدهای ذخیره‌شده در آن قابل بازیابی نیستند؛ لطفاً کلیدهای API را دوباره وارد کنید.');
    }
  }catch(e){console.warn('Secure storage unavailable, using IndexedDB fallback',e);state.secureStorage.mode='indexeddb-fallback'}
  try{await dbSet(SECURE_STORAGE_KEY,{mode:state.secureStorage.mode,migrated:state.secureStorage.migrated,at:Date.now()})}catch(e){}
}
async function persistCredentials(){
  if(state.secureStorage.mode==='keystore'){
    var res=await saveSecureCredentialsFromSession().catch(function(e){return {ok:false,errors:[String(e.message||e)]}});
    if(res.ok){
      if(state.secureStorage.migrated){try{await dbDelete('credentialsEncrypted')}catch(e){}try{await dbDelete('credentialCryptoKey')}catch(e){}}
      return true;
    }
    state.secureStorage.mode='indexeddb-fallback';
    if(isAndroidWebView()&&!state.secureStorage.warningShown){
      state.secureStorage.warningShown=true;
      alert('ذخیره امن Keystore در دسترس نبود؛ کلیدهای API با رمزگذاری IndexedDB ذخیره شدند. وضعیت را در صفحه «امنیت» ببینید.');
    }
  }
  var snap={...state.credentialSession};
  persistQueue=persistQueue.catch(()=>{}).then(async()=>dbSet('credentialsEncrypted',await encryptLocalCredentials(snap)));
  await persistQueue.catch(function(e){console.error(e);alert('رمزگذاری یا ذخیره کلید API ناموفق بود: '+(e.message||e))});
  return true;
}
function extractionSummary(detail){
  if(!detail)return '';
  var parts=[];
  if(detail.pages)parts.push(detail.pages+' صفحه');
  if(detail.sheets&&detail.sheets.length)parts.push(detail.sheets.length+' شیت ('+detail.sheets.map(function(s){return s.name}).join('، ')+')');
  if(detail.slides&&detail.slides.length)parts.push(detail.slides.length+' اسلاید');
  if(detail.entries&&detail.entries.length)parts.push(detail.entries.length+' ورودی');
  if(detail.extractedEntries&&detail.extractedEntries.length)parts.push(detail.extractedEntries.length+' ورودی استخراج‌شده');
  if(detail.truncated)parts.push('بخشی از متن (بریده‌شده)');
  if(detail.library)parts.push('کتابخانه: '+detail.library);
  return parts.length?parts.join(' · '):'';
}

async function loadAll(){
  try { let x=await dbGet('main'); if(!x){x=JSON.parse(localStorage.getItem(STORAGE_KEY)||'{}');if(x&&Object.keys(x).length){await dbSet('main',x);localStorage.removeItem(STORAGE_KEY)}} state.providers=Array.isArray(x?.providers)?x.providers:[];state.chats=Array.isArray(x?.chats)?x.chats:[];state.idCounters={nextChatCode:String(x?.idCounters?.nextChatCode||'1000'),nextTurnCode:String(x?.idCounters?.nextTurnCode||'1')}; } catch(e){console.warn('Could not load main IndexedDB data',e);try{const x=JSON.parse(localStorage.getItem(STORAGE_KEY)||'{}');state.providers=Array.isArray(x.providers)?x.providers:[];state.chats=Array.isArray(x.chats)?x.chats:[];state.idCounters={nextChatCode:String(x.idCounters?.nextChatCode||'1000'),nextTurnCode:String(x.idCounters?.nextTurnCode||'1')}}catch{}}
  try { let x=await dbGet('projects');if(!x){x=JSON.parse(localStorage.getItem(PROJECTS_KEY)||'[]');if(Array.isArray(x)&&x.length){await dbSet('projects',x);localStorage.removeItem(PROJECTS_KEY)}}state.projects=Array.isArray(x)?x:[]; } catch(e){console.warn('Could not load projects',e);try{const x=JSON.parse(localStorage.getItem(PROJECTS_KEY)||'[]');state.projects=Array.isArray(x)?x:[]}catch{}}
  var legacyBoxExists=false; try {let box=await dbGet('credentialsEncrypted');legacyBoxExists=!!box;if(box)state.credentialSession=await decryptLocalCredentials(box);else{const legacy=JSON.parse(localStorage.getItem(CREDENTIALS_KEY)||'{}');state.credentialSession=legacy&&typeof legacy==='object'?legacy:{};if(Object.keys(state.credentialSession).length){await dbSet('credentialsEncrypted',await encryptLocalCredentials(state.credentialSession));legacyBoxExists=true;localStorage.removeItem(CREDENTIALS_KEY)}}}catch(e){console.warn('Could not decrypt stored credentials',e);state.credentialSession={};state.secureStorage.decryptFailed=true;alert('کلیدهای API ذخیره‌شده رمزگشایی نشدند. اگر این مشکل پس از انتقال مرورگر رخ داده، کلیدها را دوباره وارد کنید.');}
  try{await loadSecureStorage(legacyBoxExists)}catch(e){console.warn('Secure storage setup failed; IndexedDB fallback in use',e);if(state.secureStorage.mode==='unknown')state.secureStorage.mode='indexeddb-fallback'}
  try { state.deviceProfile={...state.deviceProfile,...(await dbGet('deviceProfile')||{})}; } catch(e) { console.warn('Device profile unavailable',e); }
  try { state.settings={...state.settings,...(await dbGet('appSettings')||{})}; if(!['en','fa'].includes(state.settings.language))state.settings.language='en'; if(!['secure','compatible','open'].includes(state.settings.runnerSecurityMode))state.settings.runnerSecurityMode='secure'; } catch(e) { console.warn('App settings unavailable',e); }
  try{await migrateToV2IfNeeded()}catch(e){console.warn('Migration failed; previous data kept',e)}
  try{await refreshFileCaches()}catch(e){console.warn('File registry unavailable',e)}
  document.documentElement.lang=state.settings.language; document.documentElement.dir=state.settings.language==='fa'?'rtl':'ltr';
  ensureChatCodes();
}
function saveSafe(){try{const snap={providers:state.providers,chats:state.chats,idCounters:state.idCounters};queueDbSet('main',snap).catch(e=>alert(uiText('ذخیره‌سازی محلی ناموفق بود؛ فضای ذخیره‌سازی مرورگر ممکن است پر شده باشد. جزئیات: ','Local save failed; browser storage may be full. Details: ')+(e.message||e)));return true}catch(e){alert(uiText('ذخیره‌سازی محلی ناموفق بود: ','Local save failed: ')+(e.message||e));return false}}
function saveProjects(){try{const snap=state.projects;queueDbSet('projects',snap).catch(e=>alert(uiText('ذخیره پروژه ناموفق بود؛ فضای ذخیره‌سازی مرورگر ممکن است پر شده باشد. ','Project save failed; browser storage may be full. ')+(e.message||e)));return true}catch(e){alert(uiText('ذخیره پروژه ناموفق بود: ','Project save failed: ')+(e.message||e));return false}}
function saveCredentials(){try{persistCredentials().catch(e=>{console.error(e);alert('رمزگذاری یا ذخیره کلید API ناموفق بود: '+(e.message||e))});return true}catch(e){alert(uiText('مرورگر نتوانست کلید API را رمزگذاری کند.','The browser could not encrypt the API key.'));return false}}
function seed(){if(!state.providers.length){state.providers=[{id:uid('p'),name:'Local Mock',protocol:'Local Offline Mock',baseUrl:'',endpoint:'',auth:'none',model:'mock-test-echo',models:['mock-test-echo'],caps:['chat','vision','code'],enabled:true,default:true,status:'Not Tested'}];saveSafe()}}
function nav(){return `<div class="nav"><button class="${state.view==='chats'||state.view==='chat'?'active':''}" onclick="go('chats')">گفتگو</button><button class="${state.view==='projects'||state.view==='project'?'active':''}" onclick="go('projects')">پروژه‌ها</button><button class="${state.view==='providers'||state.view==='providerEdit'?'active':''}" onclick="go('providers')">ارائه‌دهندگان API</button><button class="${state.view==='files'?'active':''}" onclick="go('files')">فایل‌ها</button><button class="${state.view==='codeLab'?'active':''}" onclick="go('codeLab')">اجرای کد</button><button class="${state.view==='security'?'active':''}" onclick="go('security')">امنیت</button><button class="${state.view==='settings'?'active':''}" onclick="go('settings')">تنظیمات</button><button class="${state.view==='guide'?'active':''}" onclick="go('guide')">${state.settings?.language==='fa'?'راهنمای استفاده':'User Guide'}</button></div>`}
function toggleTheme(){const next=document.documentElement.dataset.theme==='light'?'dark':'light';document.documentElement.dataset.theme=next;try{localStorage.setItem('pah_theme',next)}catch{}const meta=document.querySelector('meta[name="theme-color"]');if(meta)meta.content=next==='light'?'#f8fafc':'#111827';const btn=document.getElementById('theme-toggle');if(btn)btn.textContent=next==='light'?uiText('☾ تم تاریک','☾ Dark theme'):uiText('☀ تم روشن','☀ Light theme')}

const UI_EN={
'گفتگو':'Chats','گفتگوها':'Conversations','پروژه‌ها':'Projects','ارائه‌دهندگان API':'API Providers','اجرای کد':'Code Runner','امنیت':'Security','تنظیمات':'Settings',
'☾ تم تاریک':'☾ Dark theme','☀ تم روشن':'☀ Light theme','نصب':'Install','# هاب هوش مصنوعی Personal':'# Personal AI Hub','کلاینت چندارائه‌دهنده · Local-first':'Multi-provider client · Local-first',
'گفتگوی جدید':'New conversation','+ گفتگوی جدید':'+ New conversation','باز کردن':'Open','افزودن به پروژه':'Add to project','حذف':'Delete','حذف پروژه':'Delete project','ویرایش':'Edit','انصراف':'Cancel','ذخیره':'Save','آزمایش اتصال':'Test connection','دریافت مدل‌ها':'Fetch models','افزودن ارائه‌دهنده':'Add provider','ویرایش Provider':'Edit provider','افزودن Provider':'Add provider','نام':'Name','توضیحات':'Description','دستورالعمل‌های پروژه':'Project instructions',
'امنیت و حریم خصوصی':'Security & Privacy','حذف همه چت‌ها':'Delete all chats','حذف کلیدهای API':'Delete API keys','پاک‌سازی همه داده‌ها':'Clear all data','گزارش تشخیصی پاسخ‌های API':'API response diagnostics','دانلود گزارش تشخیصی':'Download diagnostics','پاک‌کردن گزارش‌ها':'Clear logs',
'محیط اجرای کد محلی':'Local code runner','مشخصات دستگاه برای تخمین':'Device profile for estimation','زبان رابط کاربری':'Interface language','زبان برنامه':'App language','دستورالعمل‌های سفارشی':'Custom Instructions','دستورالعمل‌های عمومی':'Global instructions','ذخیره دستورالعمل‌ها':'Save instructions','پاک‌کردن':'Clear','اصلاح خودکار پاسخ خراب':'Automatic response repair','فعال‌بودن اصلاح خودکار پاسخ‌های واقعاً خراب':'Enable automatic repair of genuinely corrupted responses',
'در حال بارگذاری هاب هوش مصنوعی…':'Loading Personal AI Hub…','در حال آزمایش اتصال…':'Testing connection…','در حال دریافت مدل‌ها…':'Fetching models…','در حال اجرا…':'Running…','اجرا شد؛ خروجی کنسول ثبت نشده است.':'Finished; no console output was captured.',
'متن درخواست نمی‌تواند خالی باشد.':'The prompt cannot be empty.','خواندن پیوست ناموفق بود.':'Could not read the attachment.','پاسخی دریافت نشد.':'No response was received.','تولید پاسخ توسط شما متوقف شد.':'Response generation was stopped.','درخواست اجرا شد.':'Request completed.','درخواست نامعتبر است؛ مدل، پارامترها یا قالب تصویر را بررسی کنید.':'Invalid request. Check the model, parameters, or image format.',
'نام پروژه:':'Project name:','نام پروژه نمی‌تواند خالی باشد.':'Project name cannot be empty.','توضیحات پروژه:':'Project description:','دستورالعمل‌های سفارشی پاک شوند؟':'Clear custom instructions?','دستورالعمل‌ها ذخیره شدند.':'Instructions saved.',
'Authentication Failed: کلید API یا مجوز دسترسی را بررسی کنید. ':'Authentication Failed: Check the API key and access permissions. ',
'کلیدهای API با AES-GCM در IndexedDB رمزگذاری می‌شوند؛ این کار در برابر اسکریپت مخرب هم‌مبدأ یا دستگاه آلوده محافظت کامل نمی‌دهد.':'API keys are encrypted with AES-GCM in IndexedDB. This does not provide complete protection against same-origin malicious scripts or a compromised device.',
'چت‌ها، پروژه‌ها و تنظیمات محلی ذخیره می‌شوند.':'Chats, projects, and settings are stored locally.',
'این نسخه VPS/Proxy/Relay ندارد.':'This version does not use a VPS, proxy, or relay.',
'APIها مستقیماً از مرورگر فراخوانی می‌شوند؛ برخی سرویس‌ها ممکن است به‌دلیل CORS اجازه ندهند.':'APIs are called directly from the browser; some services may block requests because of CORS.',
'نسخه APK نهایی باید ذخیره‌سازی امن مخصوص Android را پیاده‌سازی کند.':'A final APK should implement Android-specific secure storage.',
'همه گفتگوها حذف شوند؟':'Delete all conversations?','تمام کلیدهای API ذخیره‌شده در این مرورگر حذف شوند؟':'Delete all API keys stored in this browser?',
'از منوی مرورگر گزینه Add to Home screen را انتخاب کنید.':'Choose “Add to Home screen” from your browser menu.',
'گفتگوها':'Conversations','پروژه‌ها':'Projects','ارائه‌دهندگان API':'API Providers','اجرای کد':'Code Runner','امنیت':'Security','تنظیمات':'Settings',
'گفتگو':'Chat','مدل:':'Model:','OpenRouter را با پروتکل OpenAI Compatible تنظیم کنید.':'Configure OpenRouter using the OpenAI Compatible protocol.',
'Base URL':'Base URL','Endpoint':'Endpoint','روش احراز هویت':'Authentication method','Headerهای اضافی به‌شکل JSON':'Extra headers as JSON',
'مسیر فهرست مدل‌ها (نسبت به Base URL)':'Models list path (relative to Base URL)','قالب JSON درخواست برای Generic REST (اختیاری)':'JSON request template for Generic REST (optional)',
'مسیر پاسخ نهایی (dot path؛ مانند choices.0.message.content)':'Final response path (dot path, e.g. choices.0.message.content)',
'مسیر متن هر بخش Streaming برای Generic REST (اختیاری)':'Streaming chunk text path for Generic REST (optional)',
'قابلیت‌ها':'Capabilities','مدل اصلی':'Primary model','لیست مدل‌ها (با ویرگول)':'Model list (comma-separated)',
'تست اتصال':'Test connection','دریافت مدل‌ها':'Fetch models','حذف':'Delete','ویرایش':'Edit','انصراف':'Cancel','ذخیره':'Save',
'پشتیبان‌گیری و بازیابی کامل':'Full backup and restore','بازیابی از فایل یا متن':'Restore from file or text',
'دانلود پشتیبان کامل رمزگذاری‌شده':'Download full encrypted backup','دانلود پشتیبان بدون کلید':'Download backup without API keys',
'رمز عبور فایل پشتیبان کامل (حداقل ۸ نویسه)':'Full backup password (at least 8 characters)',
'راهنمای اتصال':'Connection guide','توضیحات':'Description','دستورالعمل اختصاصی که به مدل ارسال می‌شود:':'Project-specific instructions sent to the model:',
'برای این عملیات باید فایل در فیلد':'This operation requires a file in the field',
'برای این عملیات باید پیکربندی اختصاصی':'This operation requires a dedicated configuration',
'نام دستگاه':'Device name','ذخیره مشخصات':'Save device profile','تخمین مصرف این کد':'Estimate this code’s resource use',
'⚠️ هشدار ثابت درباره مصرف منابع':'⚠️ Persistent resource usage warning',
'مشخصات دستگاه برای تخمین':'Device profile for estimation','مدل CPU، اگر می‌دانید':'CPU model, if known','مثلاً 8':'e.g. 8','مثلاً 4':'e.g. 4',
'مثلاً Android 11 یا Windows 10':'e.g. Android 11 or Windows 10','مثلاً Chrome':'e.g. Chrome',
'در این نسخه، هیچ API key در فایل‌های منتشرشده قرار نمی‌گیرد.':'No API keys are included in published files in this version.',
'پروژه‌ها، گفتگوها و تنظیمات محلی ذخیره می‌شوند.':'Projects, conversations, and settings are stored locally.',
'برای انتقال کامل اطلاعات همراه کلیدها، از فایل رمزگذاری‌شده استفاده کن. متن پشتیبان و فایل بدون کلید، کلیدهای API را در خود ندارند.':'To transfer all data including keys, use the encrypted backup. Text backups and key-free files do not contain API keys.',
'تنظیمات Provider را بررسی کنید.':'Check the provider settings.',
'برای جلوگیری از هزینه تکراری، درخواست دوباره ارسال نشد.':'No retry was sent to avoid duplicate charges.',
'برای جلوگیری از هزینه تکراری، درخواست خودکار دوباره ارسال نشد.':'No automatic retry was sent to avoid duplicate charges.',
'بازیابی با موفقیت انجام شد.':'Restore completed successfully.',
'درخواست نامعتبر است؛ مدل، پارامترها یا قالب تصویر را بررسی کنید.':'Invalid request. Check the model, parameters, or image format.',
'کلید API در این مرورگر ذخیره نشده است. از تنظیمات Provider وارد کنید.':'No API key is saved in this browser. Enter it in the provider settings.',
'ابتدا یک ارائه‌دهنده انتخاب کنید.':'Select a provider first.',
'برای این سرویس، پروتکل یا قالب REST سازگار در تنظیمات وارد نشده است. برای API اختصاصی از Generic REST (Configurable) استفاده کنید.':'No compatible protocol or REST template is configured for this service. Use Generic REST (Configurable) for custom APIs.',
'ذخیره‌سازی محلی ناموفق بود؛ فضای ذخیره‌سازی مرورگر ممکن است پر شده باشد.':'Local save failed; browser storage may be full.',
'ذخیره پروژه ناموفق بود؛ فضای ذخیره‌سازی مرورگر ممکن است پر شده باشد.':'Project save failed; browser storage may be full.'
,
'پروژه‌ها، دستورالعمل‌ها و پیوند گفتگوها در همین مرورگر ذخیره می‌شوند.':'Projects, instructions, and conversation links are stored in this browser.',
'این محیط HTML/CSS/JavaScript را داخل iframe جداشده از برنامه اجرا می‌کند. کد در مرورگر همین دستگاه اجرا می‌شود؛ سرور یا API لازم نیست. این قابلیت جایگزین Python، C/C++ یا Java نیست.':'This environment runs HTML/CSS/JavaScript inside an isolated iframe. Code runs in this device’s browser; no server or API is required. It does not replace Python, C/C++, or Java.',
'این محیط HTML/CSS/JavaScript را داخل iframe جداشده از برنامه اجرا می‌کند. کد در مرورگر همین دستگاه اجرا می‌شود؛ سرور یا API لازم نیست.':'This environment runs HTML/CSS/JavaScript inside an isolated iframe. Code runs in this device’s browser; no server or API is required.',
'کلیدهای API و اطلاعات خصوصی نباید به کد اجراشده دسترسی داشته باشند. محیط اجرا از طریق iframe جداشده اجرا می‌شود، اما این موضوع جایگزین بررسی کد ناشناس نیست.':'The runner should not have access to API keys or private app data. It uses an isolated iframe, but this does not replace reviewing untrusted code.',
'این برآورد از طول کد و چند الگوی ساده استفاده می‌کند و تحلیل معنایی یا اجرای آزمایشی واقعی نیست.':'This estimate uses code length and a few simple patterns; it is not semantic analysis or a real test run.',
'برای بررسی، پس از بروز مشکل فایل گزارش را دانلود کنید.':'To investigate an issue, download the report after it occurs.',
'در وب‌اپ، کد جاوااسکریپت صفحه برای ارسال درخواست به API به کلید دسترسی دارد; در نتیجه کلید در برابر صفحه مخرب یا اسکریپت آلوده کاملاً محافظت‌شده نیست.':'In a web app, page JavaScript can access the key to send API requests; therefore, a malicious page or injected script could expose it.',
'این نسخه VPS/Proxy/Relay ندارد.':'This version does not use a VPS, proxy, or relay.',
'APIها مستقیماً از مرورگر فراخوانی می‌شوند؛ برخی سرویس‌ها ممکن است به‌دلیل CORS اجازه ندهند.':'APIs are called directly from the browser; some providers may block browser requests because of CORS.',
'کلیدهای API با AES-GCM در IndexedDB رمزگذاری می‌شوند؛ این کار در برابر اسکریپت مخرب هم‌مبدأ یا دستگاه آلوده محافظت کامل نمی‌دهد.':'API keys are encrypted with AES-GCM in IndexedDB. This does not fully protect them from same-origin malicious scripts or a compromised device.',
'تنظیمات، پروژه‌ها و کلیدهای API در حافظه محلی مرورگر ذخیره می‌شوند، نه در فایل‌های Cloudflare Pages.':'Settings, projects, and API keys are stored in this browser, not in the published Cloudflare Pages files.',
'این پشتیبان شامل Providerها، تنظیمات و کلیدهای API (در حالت کامل)، تاریخچه گفتگوها، پروژه‌ها، دستورالعمل هر پروژه، پیوند گفتگوها به پروژه‌ها و فهرست فایل‌های پروژه است. تصاویر و پیوست‌هایی که در تاریخچه گفتگو ذخیره شده‌اند نیز ممکن است حجم فایل را زیاد کنند.':'This backup includes providers, settings and (in full mode) API keys, conversation history, projects, project instructions, project links, and project file lists. Images and attachments in conversation history may increase the file size.',
'برای انتقال کامل اطلاعات همراه کلیدها، از فایل رمزگذاری‌شده استفاده کن. متن پشتیبان و فایل بدون کلید، کلیدهای API را در خود ندارند.':'To transfer all data including API keys, use the encrypted backup file. The text backup and key-free file do not contain API keys.',
'اطلاعات را دستی وارد کنید؛ برنامه برای این بخش به سخت‌افزار دسترسی خودکار نمی‌گیرد و مشخصات را به سرور ارسال نمی‌کند.':'Enter device details manually. The app does not automatically inspect hardware or send this information to a server.',
'کدهای تولیدشده توسط هوش مصنوعی ممکن است CPU و RAM مصرف کنند. عملیات سنگین یا حلقه‌های بی‌نهایت می‌توانند باعث کندشدن مرورگر، افزایش مصرف باتری، گرم‌شدن دستگاه یا توقف موقت برنامه شوند. پیش از اجرا، کد را بررسی کنید. تخمین منابع تقریبی است و تضمین ایمنی یا عملکرد نیست.':'AI-generated code may use CPU and RAM. Heavy operations or infinite loops can slow the browser, drain the battery, heat the device, or temporarily freeze the app. Review code before running it. Resource estimates are approximate and do not guarantee safety or performance.'
,
'شناسه چت:':'Chat ID:',' درخواست · ':' requests · ',' پیام · ':' messages · ','پروژه‌ها، دستورالعمل‌ها و پیوند گفتگوها در همین مرورگر ذخیره می‌شوند.':'Projects, instructions, and conversation links are stored in this browser.',
'می‌توانید هر گفتگوی موجود را به یک پروژه اضافه کنید.':'You can add any existing conversation to a project.',
'هنوز پروژه‌ای ندارید. یک پروژه بسازید تا گفتگوهای مرتبط را در آن نگه دارید.':'You have no projects yet. Create a project to keep related conversations together.',
'پشتیبان‌گیری و بازیابی کامل':'Full backup and restore',
'این پشتیبان شامل Providerها، تنظیمات و کلیدهای API (در حالت کامل)، تاریخچه گفتگوها، پروژه‌ها، دستورالعمل هر پروژه، پیوند گفتگوها به پروژه‌ها و فهرست فایل‌های پروژه است. تصاویر و پیوست‌هایی که در تاریخچه گفتگو ذخیره شده‌اند نیز ممکن است حجم فایل را زیاد کنند.':'This backup includes providers, settings and (in full mode) API keys, conversation history, projects, project instructions, project links, and project file lists. Images and attachments in conversation history may increase the file size.',
'برای انتقال کامل اطلاعات همراه کلیدها، از فایل رمزگذاری‌شده استفاده کن. متن پشتیبان و فایل بدون کلید، کلیدهای API را در خود ندارند.':'To transfer all data including keys, use the encrypted file. The text backup and key-free file do not contain API keys.',
'رمز عبور فایل پشتیبان کامل (حداقل ۸ نویسه)':'Full backup password (at least 8 characters)',
'رمز عبور دلخواه را وارد کن':'Enter a password of your choice',
'دانلود پشتیبان کامل رمزگذاری‌شده':'Download full encrypted backup','دانلود پشتیبان بدون کلید':'Download backup without API keys',
'وضعیت اتصال':'Connection status','OpenRouter را با پروتکل OpenAI Compatible تنظیم کنید.':'Configure OpenRouter with the OpenAI Compatible protocol.',
'روش احراز هویت':'Authentication method','Headerهای اضافی به‌شکل JSON':'Extra headers as JSON','مسیر فهرست مدل‌ها (نسبت به Base URL)':'Models list path (relative to Base URL)',
'قالب JSON درخواست برای Generic REST (اختیاری)':'JSON request template for Generic REST (optional)',
'هشدار ثابت درباره مصرف منابع':'Persistent resource usage warning',
'کدهای تولیدشده توسط هوش مصنوعی ممکن است CPU و RAM مصرف کنند. عملیات سنگین یا حلقه‌های بی‌نهایت می‌توانند باعث کندشدن مرورگر، افزایش مصرف باتری، گرم‌شدن دستگاه یا توقف موقت برنامه شوند. پیش از اجرا، کد را بررسی کنید. تخمین منابع تقریبی است و تضمین ایمنی یا عملکرد نیست.':'AI-generated code may use CPU and RAM. Heavy operations or infinite loops can slow the browser, drain the battery, heat the device, or temporarily freeze the app. Review code before running it. Resource estimates are approximate and do not guarantee safety or performance.',
'اطلاعات را دستی وارد کنید؛ برنامه برای این بخش به سخت‌افزار دسترسی خودکار نمی‌گیرد و مشخصات را به سرور ارسال نمی‌کند.':'Enter details manually. The app does not automatically inspect hardware or send these details to a server.',
'نام دستگاه':'Device name','ذخیره مشخصات':'Save device profile','تخمین مصرف این کد':'Estimate this code’s resource use',
'تخمین بر اساس مشخصات واردشده و نشانه‌های ساده کد در این صفحه نمایش داده می‌شود.':'The estimate shown here uses the entered device profile and simple code patterns.',
'این محیط HTML/CSS/JavaScript را داخل iframe جداشده از برنامه اجرا می‌کند. کد در مرورگر همین دستگاه اجرا می‌شود؛ سرور یا API لازم نیست.':'This environment runs HTML/CSS/JavaScript inside an isolated iframe. Code runs in this device’s browser; no server or API is required.',
'زبان برنامه':'App language','گفتگوها':'Conversations','پروژه جدید':'+ New project','حذف همه گفتگوها':'Delete all conversations',
'در حال بارگذاری هاب هوش مصنوعی…':'Loading Personal AI Hub…','نام Header سفارشی':'Custom header name',
'کلید API یا مجوز دسترسی را بررسی کنید.':'Check the API key or access permissions.',
'خطای API در جریان پاسخ':'API error during streaming','اتصال جریانی پایان یافت، اما هیچ بخش متنی قابل‌نمایشی از API دریافت نشد. ممکن است قالب Streaming ارائه‌دهنده متفاوت باشد یا مدل/درخواست پاسخ متنی نداده باشد. برای جلوگیری از هزینه تکراری، درخواست خودکار دوباره ارسال نشد.':'The stream ended without displayable API text. The provider may use a different streaming format, or the model/request may not have returned text. No automatic retry was sent to avoid duplicate charges.',
'پاسخ SSE از Anthropic دریافت شد اما رویداد متنی قابل استخراج نبود. قالب رویداد یا پشتیبانی مدل را بررسی کنید؛ برای جلوگیری از هزینه تکراری، درخواست دوباره ارسال نشد.':'Anthropic returned SSE but no text event could be extracted. Check the event format or model support. No retry was sent to avoid duplicate charges.',
'برای Generic REST باید قالب JSON درخواست را وارد کنید.':'For Generic REST, enter a JSON request template.',
'ذخیره‌سازی محلی ناموفق بود؛ فضای ذخیره‌سازی مرورگر ممکن است پر شده باشد. جزئیات: ':'Local save failed; browser storage may be full. Details: ',
'ذخیره پروژه ناموفق بود؛ فضای ذخیره‌سازی مرورگر ممکن است پر شده باشد. ':'Project save failed; browser storage may be full. ',
'مرورگر نتوانست کلید API را رمزگذاری کند.':'The browser could not encrypt the API key.',
'رمزگذاری یا ذخیره کلید API ناموفق بود:':'Could not encrypt or save the API key:',
'در حال تلاش برای بازنویسی فارسی…':'Attempting to repair the response text…',
'واژه‌های آمیخته و نویسه‌های نامرتبط تشخیص داده شد؛ در حال تلاش برای بازنویسی فارسی…':'Strong signs of mixed or unrelated scripts were detected; attempting text repair…',
'پاسخ متنی دریافت نشد.':'No text response was received.',
'درخواست نامعتبر است؛ مدل، پارامترها یا قالب تصویر را بررسی کنید.':'Invalid request. Check the model, parameters, or image format.',
'خطای شبکه یا CORS؛ آدرس API، اتصال اینترنت و اجازه درخواست از مرورگر را بررسی کنید.':'Network or CORS error. Check the API URL, internet connection, and browser request permissions.',
'از منوی مرورگر گزینه Add to Home screen را انتخاب کنید.':'Choose “Add to Home screen” from your browser menu.',
'گفتگوها':'Conversations','پروژه‌ها':'Projects','ارائه‌دهندگان API':'API Providers','اجرای کد':'Code Runner','امنیت':'Security','تنظیمات':'Settings',
'گفتگو':'Chat','مدل:':'Model:','OpenRouter را با پروتکل OpenAI Compatible تنظیم کنید.':'Configure OpenRouter using the OpenAI Compatible protocol.',
'Base URL':'Base URL','Endpoint':'Endpoint','روش احراز هویت':'Authentication method','Headerهای اضافی به‌شکل JSON':'Extra headers as JSON',
'مسیر فهرست مدل‌ها (نسبت به Base URL)':'Models list path (relative to Base URL)','قالب JSON درخواست برای Generic REST (اختیاری)':'JSON request template for Generic REST (optional)',
'مسیر پاسخ نهایی (dot path؛ مانند choices.0.message.content)':'Final response path (dot path, e.g. choices.0.message.content)',
'مسیر متن هر بخش Streaming برای Generic REST (اختیاری)':'Streaming chunk text path for Generic REST (optional)',
'قابلیت‌ها':'Capabilities','مدل اصلی':'Primary model','لیست مدل‌ها (با ویرگول)':'Model list (comma-separated)',
'تست اتصال':'Test connection','دریافت مدل‌ها':'Fetch models','حذف':'Delete','ویرایش':'Edit','انصراف':'Cancel','ذخیره':'Save',
'پشتیبان‌گیری و بازیابی کامل':'Full backup and restore','بازیابی از فایل یا متن':'Restore from file or text',
'دانلود پشتیبان کامل رمزگذاری‌شده':'Download full encrypted backup','دانلود پشتیبان بدون کلید':'Download backup without API keys',
'رمز عبور فایل پشتیبان کامل (حداقل ۸ نویسه)':'Full backup password (at least 8 characters)',
'راهنمای اتصال':'Connection guide','توضیحات':'Description','دستورالعمل اختصاصی که به مدل ارسال می‌شود:':'Project-specific instructions sent to the model:',
'برای این عملیات باید فایل در فیلد':'This operation requires a file in the field',
'برای این عملیات باید پیکربندی اختصاصی':'This operation requires a dedicated configuration',
'نام دستگاه':'Device name','ذخیره مشخصات':'Save device profile','تخمین مصرف این کد':'Estimate this code’s resource use',
'⚠️ هشدار ثابت درباره مصرف منابع':'⚠️ Persistent resource usage warning',
'مشخصات دستگاه برای تخمین':'Device profile for estimation','مدل CPU، اگر می‌دانید':'CPU model, if known','مثلاً 8':'e.g. 8','مثلاً 4':'e.g. 4',
'مثلاً Android 11 یا Windows 10':'e.g. Android 11 or Windows 10','مثلاً Chrome':'e.g. Chrome',
'در این نسخه، هیچ API key در فایل‌های منتشرشده قرار نمی‌گیرد.':'No API keys are included in published files in this version.',
'پروژه‌ها، گفتگوها و تنظیمات محلی ذخیره می‌شوند.':'Projects, conversations, and settings are stored locally.',
'برای انتقال کامل اطلاعات همراه کلیدها، از فایل رمزگذاری‌شده استفاده کن. متن پشتیبان و فایل بدون کلید، کلیدهای API را در خود ندارند.':'To transfer all data including keys, use the encrypted backup. Text backups and key-free files do not contain API keys.',
'تنظیمات Provider را بررسی کنید.':'Check the provider settings.',
'برای جلوگیری از هزینه تکراری، درخواست دوباره ارسال نشد.':'No retry was sent to avoid duplicate charges.',
'برای جلوگیری از هزینه تکراری، درخواست خودکار دوباره ارسال نشد.':'No automatic retry was sent to avoid duplicate charges.',
'بازیابی با موفقیت انجام شد.':'Restore completed successfully.',
'درخواست نامعتبر است؛ مدل، پارامترها یا قالب تصویر را بررسی کنید.':'Invalid request. Check the model, parameters, or image format.',
'کلید API در این مرورگر ذخیره نشده است. از تنظیمات Provider وارد کنید.':'No API key is saved in this browser. Enter it in the provider settings.',
'ابتدا یک ارائه‌دهنده انتخاب کنید.':'Select a provider first.',
'برای این سرویس، پروتکل یا قالب REST سازگار در تنظیمات وارد نشده است. برای API اختصاصی از Generic REST (Configurable) استفاده کنید.':'No compatible protocol or REST template is configured for this service. Use Generic REST (Configurable) for custom APIs.',
'ذخیره‌سازی محلی ناموفق بود؛ فضای ذخیره‌سازی مرورگر ممکن است پر شده باشد.':'Local save failed; browser storage may be full.',
'ذخیره پروژه ناموفق بود؛ فضای ذخیره‌سازی مرورگر ممکن است پر شده باشد.':'Project save failed; browser storage may be full.'
,
'پروژه‌ها، دستورالعمل‌ها و پیوند گفتگوها در همین مرورگر ذخیره می‌شوند.':'Projects, instructions, and conversation links are stored in this browser.',
'این محیط HTML/CSS/JavaScript را داخل iframe جداشده از برنامه اجرا می‌کند. کد در مرورگر همین دستگاه اجرا می‌شود؛ سرور یا API لازم نیست. این قابلیت جایگزین Python، C/C++ یا Java نیست.':'This environment runs HTML/CSS/JavaScript inside an isolated iframe. Code runs in this device’s browser; no server or API is required. It does not replace Python, C/C++, or Java.',
'این محیط HTML/CSS/JavaScript را داخل iframe جداشده از برنامه اجرا می‌کند. کد در مرورگر همین دستگاه اجرا می‌شود؛ سرور یا API لازم نیست.':'This environment runs HTML/CSS/JavaScript inside an isolated iframe. Code runs in this device’s browser; no server or API is required.',
'کلیدهای API و اطلاعات خصوصی نباید به کد اجراشده دسترسی داشته باشند. محیط اجرا از طریق iframe جداشده اجرا می‌شود، اما این موضوع جایگزین بررسی کد ناشناس نیست.':'The runner should not have access to API keys or private app data. It uses an isolated iframe, but this does not replace reviewing untrusted code.',
'این برآورد از طول کد و چند الگوی ساده استفاده می‌کند و تحلیل معنایی یا اجرای آزمایشی واقعی نیست.':'This estimate uses code length and a few simple patterns; it is not semantic analysis or a real test run.',
'برای بررسی، پس از بروز مشکل فایل گزارش را دانلود کنید.':'To investigate an issue, download the report after it occurs.',
'در وب‌اپ، کد جاوااسکریپت صفحه برای ارسال درخواست به API به کلید دسترسی دارد; در نتیجه کلید در برابر صفحه مخرب یا اسکریپت آلوده کاملاً محافظت‌شده نیست.':'In a web app, page JavaScript can access the key to send API requests; therefore, a malicious page or injected script could expose it.',
'این نسخه VPS/Proxy/Relay ندارد.':'This version does not use a VPS, proxy, or relay.',
'APIها مستقیماً از مرورگر فراخوانی می‌شوند؛ برخی سرویس‌ها ممکن است به‌دلیل CORS اجازه ندهند.':'APIs are called directly from the browser; some providers may block browser requests because of CORS.',
'کلیدهای API با AES-GCM در IndexedDB رمزگذاری می‌شوند؛ این کار در برابر اسکریپت مخرب هم‌مبدأ یا دستگاه آلوده محافظت کامل نمی‌دهد.':'API keys are encrypted with AES-GCM in IndexedDB. This does not fully protect them from same-origin malicious scripts or a compromised device.',
'تنظیمات، پروژه‌ها و کلیدهای API در حافظه محلی مرورگر ذخیره می‌شوند، نه در فایل‌های Cloudflare Pages.':'Settings, projects, and API keys are stored in this browser, not in the published Cloudflare Pages files.',
'این پشتیبان شامل Providerها، تنظیمات و کلیدهای API (در حالت کامل)، تاریخچه گفتگوها، پروژه‌ها، دستورالعمل هر پروژه، پیوند گفتگوها به پروژه‌ها و فهرست فایل‌های پروژه است. تصاویر و پیوست‌هایی که در تاریخچه گفتگو ذخیره شده‌اند نیز ممکن است حجم فایل را زیاد کنند.':'This backup includes providers, settings and (in full mode) API keys, conversation history, projects, project instructions, project links, and project file lists. Images and attachments in conversation history may increase the file size.',
'برای انتقال کامل اطلاعات همراه کلیدها، از فایل رمزگذاری‌شده استفاده کن. متن پشتیبان و فایل بدون کلید، کلیدهای API را در خود ندارند.':'To transfer all data including API keys, use the encrypted backup file. The text backup and key-free file do not contain API keys.',
'اطلاعات را دستی وارد کنید؛ برنامه برای این بخش به سخت‌افزار دسترسی خودکار نمی‌گیرد و مشخصات را به سرور ارسال نمی‌کند.':'Enter device details manually. The app does not automatically inspect hardware or send this information to a server.',
'کدهای تولیدشده توسط هوش مصنوعی ممکن است CPU و RAM مصرف کنند. عملیات سنگین یا حلقه‌های بی‌نهایت می‌توانند باعث کندشدن مرورگر، افزایش مصرف باتری، گرم‌شدن دستگاه یا توقف موقت برنامه شوند. پیش از اجرا، کد را بررسی کنید. تخمین منابع تقریبی است و تضمین ایمنی یا عملکرد نیست.':'AI-generated code may use CPU and RAM. Heavy operations or infinite loops can slow the browser, drain the battery, heat the device, or temporarily freeze the app. Review code before running it. Resource estimates are approximate and do not guarantee safety or performance.'

,
'تنظیمات، پروژه‌ها و کلیدهای API در حافظه محلی مرورگر ذخیره می‌شوند، نه در فایل‌های Cloudflare Pages.':'Settings, projects, and API keys are stored in this browser, not in the published Cloudflare Pages files.',
'در وب‌اپ، کد جاوااسکریپت صفحه برای ارسال درخواست به API به کلید دسترسی دارد; در نتیجه کلید در برابر صفحه مخرب یا اسکریپت آلوده کاملاً محافظت‌شده نیست.':'In a web app, page JavaScript can access the key to send API requests; therefore, a malicious page or injected script could expose it.',
'گفتگو':'Chat','درخواست':'requests','پیام':'messages','فایل':'files','بدون ارائه‌دهنده':'No provider','پروژه:':'Project:','شناسه چت:':'Chat ID:',
'متن توضیحی، تیترها، فهرست‌ها و قالب‌های آماده را به فارسی طبیعی بنویس.':'Write explanatory text, headings, lists, and templates in natural Persian.',
'# هاب هوش مصنوعی Personal':'# Personal AI Hub','کلاینت چندارائه‌دهنده · Local-first':'Multi-provider client · Local-first',
'هنوز گفتگویی ساخته نشده است.':'No conversations yet.','← گفتگوها':'← Conversations','نوشتن برنامه':'Write code','اصلاح کد':'Modify code','بررسی خطا':'Debug code','توضیح کد':'Explain code',
'ویرایش درخواست':'Edit prompt','کپی پیام':'Copy message','پاسخ به پیام':'Reply to message','حذف پیام':'Delete message','انتقال کد به محیط اجرا':'Send code to runner','پیام خود را بنویسید...':'Write your message...',
'لغو پاسخ':'Cancel reply','تست اتصال':'Test connection','دریافت مدل‌ها':'Fetch models','حذف این پیوست':'Remove this attachment','بازکردن ویدیو':'Open video','دریافت فایل خروجی':'Download output file',
'ارائه‌دهنده':'Provider','افزودن ارائه‌دهنده':'Add provider','افزودن Provider':'Add provider','ویرایش Provider':'Edit provider','Protocol':'Protocol','نام Header سفارشی':'Custom header name','بدون کلید':'No key',
'مسیر پاسخ نهایی (dot path؛ مانند choices.0.message.content)':'Final response path (dot path, e.g. choices.0.message.content)','مسیر متن هر بخش Streaming برای Generic REST (اختیاری)':'Streaming chunk text path for Generic REST (optional)',
'مدل اصلی':'Primary model','لیست مدل‌ها (با ویرگول)':'Model list (comma-separated)','قابلیت‌ها':'Capabilities','دریافت مدل‌ها از API':'Fetch models from API','حذف کلید ذخیره‌شده':'Delete saved key',
'توضیحات پروژه':'Project description','ذخیره دستورالعمل':'Save instructions','افزودن گفتگوی موجود':'Add existing conversation','برداشتن از پروژه':'Remove from project','ویرایش پروژه':'Edit project','کپی تمام گفتگوهای پروژه':'Copy all project conversations','+ گفتگوی جدید در پروژه':'+ New conversation in project','افزودن فایل':'Add file',
'پردازنده (CPU)':'Processor (CPU)','تعداد هسته‌ها':'Number of cores','RAM کل (GB)':'Total RAM (GB)','سیستم‌عامل':'Operating system','مرورگر':'Browser','عدد اول':'First number','عدد دوم':'Second number',
'کد JavaScript اجرا شد.':'JavaScript code executed.','ثانیه) به پایان رسید؛ محیط اجرا بازنشانی شد.':'seconds elapsed; the execution environment was reset.',
'نمونه تنظیم برای هر قابلیت (JSON):':'Example configuration for each capability (JSON):',
'فهرست مدل‌ها دریافت شد.':'Model list received.','در حال دریافت مدل‌ها…':'Fetching models…','مدل پیدا نشد':'Model not found','اتصال موفق':'Connected','آزمایش اتصال':'Test connection',
'خطا در بارگذاری داده‌های محلی. صفحه را دوباره باز کنید.':'Could not load local data. Reopen the page.',
'همه گزارش‌های تشخیصی محلی پاک شوند؟':'Clear all local diagnostic logs?','همه گفتگوها حذف شوند؟':'Delete all conversations?','تمام داده‌های محلی شامل Providerها، گفتگوها، پروژه‌ها و کلیدها پاک شوند؟':'Clear all local data, including providers, conversations, projects, and keys?',
'تنظیمات تغییر زبان رابط برنامه را تغییر می‌دهد':'Changing the interface language changes the app UI only.',
'گزارش‌ها فقط در همین مرورگر ذخیره می‌شوند':'Logs are stored only in this browser',
'کلید API یا مجوز دسترسی را بررسی کنید.':'Check the API key or access permissions.',
'خطای شبکه یا CORS؛ آدرس API، اتصال اینترنت و اجازه درخواست از مرورگر را بررسی کنید.':'Network or CORS error. Check the API URL, internet connection, and browser access permissions.',
'کلید API ذخیره‌شده رمزگشایی نشدند. اگر این مشکل پس از انتقال مرورگر رخ داده، کلیدها را دوباره وارد کنید.':'Stored API keys could not be decrypted. If this followed a browser transfer, enter the keys again.',
'درخواست نامعتبر است؛ مدل، پارامترها یا قالب تصویر را بررسی کنید.':'Invalid request. Check the model, parameters, or image format.',
'خطای API':'API error','پاسخ جریانی پایان یافت، اما هیچ بخش متنی قابل‌نمایشی از API دریافت نشد.':'The stream ended without any displayable text from the API.',
'از منوی مرورگر گزینه Add to Home screen را انتخاب کنید.':'Choose “Add to Home screen” from your browser menu.',
'گفتگوها':'Conversations','پروژه‌ها':'Projects','ارائه‌دهندگان API':'API Providers','اجرای کد':'Code Runner','امنیت':'Security','تنظیمات':'Settings',
'گفتگو':'Chat','مدل:':'Model:','OpenRouter را با پروتکل OpenAI Compatible تنظیم کنید.':'Configure OpenRouter using the OpenAI Compatible protocol.',
'Base URL':'Base URL','Endpoint':'Endpoint','روش احراز هویت':'Authentication method','Headerهای اضافی به‌شکل JSON':'Extra headers as JSON',
'مسیر فهرست مدل‌ها (نسبت به Base URL)':'Models list path (relative to Base URL)','قالب JSON درخواست برای Generic REST (اختیاری)':'JSON request template for Generic REST (optional)',
'مسیر پاسخ نهایی (dot path؛ مانند choices.0.message.content)':'Final response path (dot path, e.g. choices.0.message.content)',
'مسیر متن هر بخش Streaming برای Generic REST (اختیاری)':'Streaming chunk text path for Generic REST (optional)',
'قابلیت‌ها':'Capabilities','مدل اصلی':'Primary model','لیست مدل‌ها (با ویرگول)':'Model list (comma-separated)',
'تست اتصال':'Test connection','دریافت مدل‌ها':'Fetch models','حذف':'Delete','ویرایش':'Edit','انصراف':'Cancel','ذخیره':'Save',
'پشتیبان‌گیری و بازیابی کامل':'Full backup and restore','بازیابی از فایل یا متن':'Restore from file or text',
'دانلود پشتیبان کامل رمزگذاری‌شده':'Download full encrypted backup','دانلود پشتیبان بدون کلید':'Download backup without API keys',
'رمز عبور فایل پشتیبان کامل (حداقل ۸ نویسه)':'Full backup password (at least 8 characters)',
'راهنمای اتصال':'Connection guide','توضیحات':'Description','دستورالعمل اختصاصی که به مدل ارسال می‌شود:':'Project-specific instructions sent to the model:',
'برای این عملیات باید فایل در فیلد':'This operation requires a file in the field',
'برای این عملیات باید پیکربندی اختصاصی':'This operation requires a dedicated configuration',
'نام دستگاه':'Device name','ذخیره مشخصات':'Save device profile','تخمین مصرف این کد':'Estimate this code’s resource use',
'⚠️ هشدار ثابت درباره مصرف منابع':'⚠️ Persistent resource usage warning',
'مشخصات دستگاه برای تخمین':'Device profile for estimation','مدل CPU، اگر می‌دانید':'CPU model, if known','مثلاً 8':'e.g. 8','مثلاً 4':'e.g. 4',
'مثلاً Android 11 یا Windows 10':'e.g. Android 11 or Windows 10','مثلاً Chrome':'e.g. Chrome',
'در این نسخه، هیچ API key در فایل‌های منتشرشده قرار نمی‌گیرد.':'No API keys are included in published files in this version.',
'پروژه‌ها، گفتگوها و تنظیمات محلی ذخیره می‌شوند.':'Projects, conversations, and settings are stored locally.',
'برای انتقال کامل اطلاعات همراه کلیدها، از فایل رمزگذاری‌شده استفاده کن. متن پشتیبان و فایل بدون کلید، کلیدهای API را در خود ندارند.':'To transfer all data including keys, use the encrypted backup. Text backups and key-free files do not contain API keys.',
'تنظیمات Provider را بررسی کنید.':'Check the provider settings.',
'برای جلوگیری از هزینه تکراری، درخواست دوباره ارسال نشد.':'No retry was sent to avoid duplicate charges.',
'برای جلوگیری از هزینه تکراری، درخواست خودکار دوباره ارسال نشد.':'No automatic retry was sent to avoid duplicate charges.',
'بازیابی با موفقیت انجام شد.':'Restore completed successfully.',
'درخواست نامعتبر است؛ مدل، پارامترها یا قالب تصویر را بررسی کنید.':'Invalid request. Check the model, parameters, or image format.',
'کلید API در این مرورگر ذخیره نشده است. از تنظیمات Provider وارد کنید.':'No API key is saved in this browser. Enter it in the provider settings.',
'ابتدا یک ارائه‌دهنده انتخاب کنید.':'Select a provider first.',
'برای این سرویس، پروتکل یا قالب REST سازگار در تنظیمات وارد نشده است. برای API اختصاصی از Generic REST (Configurable) استفاده کنید.':'No compatible protocol or REST template is configured for this service. Use Generic REST (Configurable) for custom APIs.',
'ذخیره‌سازی محلی ناموفق بود؛ فضای ذخیره‌سازی مرورگر ممکن است پر شده باشد.':'Local save failed; browser storage may be full.',
'ذخیره پروژه ناموفق بود؛ فضای ذخیره‌سازی مرورگر ممکن است پر شده باشد.':'Project save failed; browser storage may be full.'
,
'پروژه‌ها، دستورالعمل‌ها و پیوند گفتگوها در همین مرورگر ذخیره می‌شوند.':'Projects, instructions, and conversation links are stored in this browser.',
'این محیط HTML/CSS/JavaScript را داخل iframe جداشده از برنامه اجرا می‌کند. کد در مرورگر همین دستگاه اجرا می‌شود؛ سرور یا API لازم نیست. این قابلیت جایگزین Python، C/C++ یا Java نیست.':'This environment runs HTML/CSS/JavaScript inside an isolated iframe. Code runs in this device’s browser; no server or API is required. It does not replace Python, C/C++, or Java.',
'این محیط HTML/CSS/JavaScript را داخل iframe جداشده از برنامه اجرا می‌کند. کد در مرورگر همین دستگاه اجرا می‌شود؛ سرور یا API لازم نیست.':'This environment runs HTML/CSS/JavaScript inside an isolated iframe. Code runs in this device’s browser; no server or API is required.',
'کلیدهای API و اطلاعات خصوصی نباید به کد اجراشده دسترسی داشته باشند. محیط اجرا از طریق iframe جداشده اجرا می‌شود، اما این موضوع جایگزین بررسی کد ناشناس نیست.':'The runner should not have access to API keys or private app data. It uses an isolated iframe, but this does not replace reviewing untrusted code.',
'این برآورد از طول کد و چند الگوی ساده استفاده می‌کند و تحلیل معنایی یا اجرای آزمایشی واقعی نیست.':'This estimate uses code length and a few simple patterns; it is not semantic analysis or a real test run.',
'برای بررسی، پس از بروز مشکل فایل گزارش را دانلود کنید.':'To investigate an issue, download the report after it occurs.',
'در وب‌اپ، کد جاوااسکریپت صفحه برای ارسال درخواست به API به کلید دسترسی دارد; در نتیجه کلید در برابر صفحه مخرب یا اسکریپت آلوده کاملاً محافظت‌شده نیست.':'In a web app, page JavaScript can access the key to send API requests; therefore, a malicious page or injected script could expose it.',
'این نسخه VPS/Proxy/Relay ندارد.':'This version does not use a VPS, proxy, or relay.',
'APIها مستقیماً از مرورگر فراخوانی می‌شوند؛ برخی سرویس‌ها ممکن است به‌دلیل CORS اجازه ندهند.':'APIs are called directly from the browser; some providers may block browser requests because of CORS.',
'کلیدهای API با AES-GCM در IndexedDB رمزگذاری می‌شوند؛ این کار در برابر اسکریپت مخرب هم‌مبدأ یا دستگاه آلوده محافظت کامل نمی‌دهد.':'API keys are encrypted with AES-GCM in IndexedDB. This does not fully protect them from same-origin malicious scripts or a compromised device.',
'تنظیمات، پروژه‌ها و کلیدهای API در حافظه محلی مرورگر ذخیره می‌شوند، نه در فایل‌های Cloudflare Pages.':'Settings, projects, and API keys are stored in this browser, not in the published Cloudflare Pages files.',
'این پشتیبان شامل Providerها، تنظیمات و کلیدهای API (در حالت کامل)، تاریخچه گفتگوها، پروژه‌ها، دستورالعمل هر پروژه، پیوند گفتگوها به پروژه‌ها و فهرست فایل‌های پروژه است. تصاویر و پیوست‌هایی که در تاریخچه گفتگو ذخیره شده‌اند نیز ممکن است حجم فایل را زیاد کنند.':'This backup includes providers, settings and (in full mode) API keys, conversation history, projects, project instructions, project links, and project file lists. Images and attachments in conversation history may increase the file size.',
'برای انتقال کامل اطلاعات همراه کلیدها، از فایل رمزگذاری‌شده استفاده کن. متن پشتیبان و فایل بدون کلید، کلیدهای API را در خود ندارند.':'To transfer all data including API keys, use the encrypted backup file. The text backup and key-free file do not contain API keys.',
'اطلاعات را دستی وارد کنید؛ برنامه برای این بخش به سخت‌افزار دسترسی خودکار نمی‌گیرد و مشخصات را به سرور ارسال نمی‌کند.':'Enter device details manually. The app does not automatically inspect hardware or send this information to a server.',
'کدهای تولیدشده توسط هوش مصنوعی ممکن است CPU و RAM مصرف کنند. عملیات سنگین یا حلقه‌های بی‌نهایت می‌توانند باعث کندشدن مرورگر، افزایش مصرف باتری، گرم‌شدن دستگاه یا توقف موقت برنامه شوند. پیش از اجرا، کد را بررسی کنید. تخمین منابع تقریبی است و تضمین ایمنی یا عملکرد نیست.':'AI-generated code may use CPU and RAM. Heavy operations or infinite loops can slow the browser, drain the battery, heat the device, or temporarily freeze the app. Review code before running it. Resource estimates are approximate and do not guarantee safety or performance.'
,
'شناسه چت:':'Chat ID:',' درخواست · ':' requests · ',' پیام · ':' messages · ','پروژه‌ها، دستورالعمل‌ها و پیوند گفتگوها در همین مرورگر ذخیره می‌شوند.':'Projects, instructions, and conversation links are stored in this browser.',
'می‌توانید هر گفتگوی موجود را به یک پروژه اضافه کنید.':'You can add any existing conversation to a project.',
'هنوز پروژه‌ای ندارید. یک پروژه بسازید تا گفتگوهای مرتبط را در آن نگه دارید.':'You have no projects yet. Create a project to keep related conversations together.',
'پشتیبان‌گیری و بازیابی کامل':'Full backup and restore',
'این پشتیبان شامل Providerها، تنظیمات و کلیدهای API (در حالت کامل)، تاریخچه گفتگوها، پروژه‌ها، دستورالعمل هر پروژه، پیوند گفتگوها به پروژه‌ها و فهرست فایل‌های پروژه است. تصاویر و پیوست‌هایی که در تاریخچه گفتگو ذخیره شده‌اند نیز ممکن است حجم فایل را زیاد کنند.':'This backup includes providers, settings and (in full mode) API keys, conversation history, projects, project instructions, project links, and project file lists. Images and attachments in conversation history may increase the file size.',
'برای انتقال کامل اطلاعات همراه کلیدها، از فایل رمزگذاری‌شده استفاده کن. متن پشتیبان و فایل بدون کلید، کلیدهای API را در خود ندارند.':'To transfer all data including keys, use the encrypted file. The text backup and key-free file do not contain API keys.',
'رمز عبور فایل پشتیبان کامل (حداقل ۸ نویسه)':'Full backup password (at least 8 characters)',
'رمز عبور دلخواه را وارد کن':'Enter a password of your choice',
'دانلود پشتیبان کامل رمزگذاری‌شده':'Download full encrypted backup','دانلود پشتیبان بدون کلید':'Download backup without API keys',
'وضعیت اتصال':'Connection status','OpenRouter را با پروتکل OpenAI Compatible تنظیم کنید.':'Configure OpenRouter with the OpenAI Compatible protocol.',
'روش احراز هویت':'Authentication method','Headerهای اضافی به‌شکل JSON':'Extra headers as JSON','مسیر فهرست مدل‌ها (نسبت به Base URL)':'Models list path (relative to Base URL)',
'قالب JSON درخواست برای Generic REST (اختیاری)':'JSON request template for Generic REST (optional)',
'هشدار ثابت درباره مصرف منابع':'Persistent resource usage warning',
'کدهای تولیدشده توسط هوش مصنوعی ممکن است CPU و RAM مصرف کنند. عملیات سنگین یا حلقه‌های بی‌نهایت می‌توانند باعث کندشدن مرورگر، افزایش مصرف باتری، گرم‌شدن دستگاه یا توقف موقت برنامه شوند. پیش از اجرا، کد را بررسی کنید. تخمین منابع تقریبی است و تضمین ایمنی یا عملکرد نیست.':'AI-generated code may use CPU and RAM. Heavy operations or infinite loops can slow the browser, drain the battery, heat the device, or temporarily freeze the app. Review code before running it. Resource estimates are approximate and do not guarantee safety or performance.',
'اطلاعات را دستی وارد کنید؛ برنامه برای این بخش به سخت‌افزار دسترسی خودکار نمی‌گیرد و مشخصات را به سرور ارسال نمی‌کند.':'Enter details manually. The app does not automatically inspect hardware or send these details to a server.',
'نام دستگاه':'Device name','ذخیره مشخصات':'Save device profile','تخمین مصرف این کد':'Estimate this code’s resource use',
'تخمین بر اساس مشخصات واردشده و نشانه‌های ساده کد در این صفحه نمایش داده می‌شود.':'The estimate shown here uses the entered device profile and simple code patterns.',
'این محیط HTML/CSS/JavaScript را داخل iframe جداشده از برنامه اجرا می‌کند. کد در مرورگر همین دستگاه اجرا می‌شود؛ سرور یا API لازم نیست.':'This environment runs HTML/CSS/JavaScript inside an isolated iframe. Code runs in this device’s browser; no server or API is required.',
'زبان برنامه':'App language','گفتگوها':'Conversations','پروژه جدید':'+ New project','حذف همه گفتگوها':'Delete all conversations',
'در حال بارگذاری هاب هوش مصنوعی…':'Loading Personal AI Hub…','نام Header سفارشی':'Custom header name',
'کلید API یا مجوز دسترسی را بررسی کنید.':'Check the API key or access permissions.',
'خطای API در جریان پاسخ':'API error during streaming','اتصال جریانی پایان یافت، اما هیچ بخش متنی قابل‌نمایشی از API دریافت نشد. ممکن است قالب Streaming ارائه‌دهنده متفاوت باشد یا مدل/درخواست پاسخ متنی نداده باشد. برای جلوگیری از هزینه تکراری، درخواست خودکار دوباره ارسال نشد.':'The stream ended without displayable API text. The provider may use a different streaming format, or the model/request may not have returned text. No automatic retry was sent to avoid duplicate charges.',
'پاسخ SSE از Anthropic دریافت شد اما رویداد متنی قابل استخراج نبود. قالب رویداد یا پشتیبانی مدل را بررسی کنید؛ برای جلوگیری از هزینه تکراری، درخواست دوباره ارسال نشد.':'Anthropic returned SSE but no text event could be extracted. Check the event format or model support. No retry was sent to avoid duplicate charges.',
'برای Generic REST باید قالب JSON درخواست را وارد کنید.':'For Generic REST, enter a JSON request template.',
'ذخیره‌سازی محلی ناموفق بود؛ فضای ذخیره‌سازی مرورگر ممکن است پر شده باشد. جزئیات: ':'Local save failed; browser storage may be full. Details: ',
'ذخیره پروژه ناموفق بود؛ فضای ذخیره‌سازی مرورگر ممکن است پر شده باشد. ':'Project save failed; browser storage may be full. ',
'مرورگر نتوانست کلید API را رمزگذاری کند.':'The browser could not encrypt the API key.',
'رمزگذاری یا ذخیره کلید API ناموفق بود:':'Could not encrypt or save the API key:',
'در حال تلاش برای بازنویسی فارسی…':'Attempting to repair the response text…',
'واژه‌های آمیخته و نویسه‌های نامرتبط تشخیص داده شد؛ در حال تلاش برای بازنویسی فارسی…':'Strong signs of mixed or unrelated scripts were detected; attempting text repair…',
'پاسخ متنی دریافت نشد.':'No text response was received.',
'درخواست نامعتبر است؛ مدل، پارامترها یا قالب تصویر را بررسی کنید.':'Invalid request. Check the model, parameters, or image format.',
'خطای شبکه یا CORS؛ آدرس API، اتصال اینترنت و اجازه درخواست از مرورگر را بررسی کنید.':'Network or CORS error. Check the API URL, internet connection, and browser request permissions.',
'از منوی مرورگر گزینه Add to Home screen را انتخاب کنید.':'Choose “Add to Home screen” from your browser menu.',
'گفتگوها':'Conversations','پروژه‌ها':'Projects','ارائه‌دهندگان API':'API Providers','اجرای کد':'Code Runner','امنیت':'Security','تنظیمات':'Settings',
'گفتگو':'Chat','مدل:':'Model:','OpenRouter را با پروتکل OpenAI Compatible تنظیم کنید.':'Configure OpenRouter using the OpenAI Compatible protocol.',
'Base URL':'Base URL','Endpoint':'Endpoint','روش احراز هویت':'Authentication method','Headerهای اضافی به‌شکل JSON':'Extra headers as JSON',
'مسیر فهرست مدل‌ها (نسبت به Base URL)':'Models list path (relative to Base URL)','قالب JSON درخواست برای Generic REST (اختیاری)':'JSON request template for Generic REST (optional)',
'مسیر پاسخ نهایی (dot path؛ مانند choices.0.message.content)':'Final response path (dot path, e.g. choices.0.message.content)',
'مسیر متن هر بخش Streaming برای Generic REST (اختیاری)':'Streaming chunk text path for Generic REST (optional)',
'قابلیت‌ها':'Capabilities','مدل اصلی':'Primary model','لیست مدل‌ها (با ویرگول)':'Model list (comma-separated)',
'تست اتصال':'Test connection','دریافت مدل‌ها':'Fetch models','حذف':'Delete','ویرایش':'Edit','انصراف':'Cancel','ذخیره':'Save',
'پشتیبان‌گیری و بازیابی کامل':'Full backup and restore','بازیابی از فایل یا متن':'Restore from file or text',
'دانلود پشتیبان کامل رمزگذاری‌شده':'Download full encrypted backup','دانلود پشتیبان بدون کلید':'Download backup without API keys',
'رمز عبور فایل پشتیبان کامل (حداقل ۸ نویسه)':'Full backup password (at least 8 characters)',
'راهنمای اتصال':'Connection guide','توضیحات':'Description','دستورالعمل اختصاصی که به مدل ارسال می‌شود:':'Project-specific instructions sent to the model:',
'برای این عملیات باید فایل در فیلد':'This operation requires a file in the field',
'برای این عملیات باید پیکربندی اختصاصی':'This operation requires a dedicated configuration',
'نام دستگاه':'Device name','ذخیره مشخصات':'Save device profile','تخمین مصرف این کد':'Estimate this code’s resource use',
'⚠️ هشدار ثابت درباره مصرف منابع':'⚠️ Persistent resource usage warning',
'مشخصات دستگاه برای تخمین':'Device profile for estimation','مدل CPU، اگر می‌دانید':'CPU model, if known','مثلاً 8':'e.g. 8','مثلاً 4':'e.g. 4',
'مثلاً Android 11 یا Windows 10':'e.g. Android 11 or Windows 10','مثلاً Chrome':'e.g. Chrome',
'در این نسخه، هیچ API key در فایل‌های منتشرشده قرار نمی‌گیرد.':'No API keys are included in published files in this version.',
'پروژه‌ها، گفتگوها و تنظیمات محلی ذخیره می‌شوند.':'Projects, conversations, and settings are stored locally.',
'برای انتقال کامل اطلاعات همراه کلیدها، از فایل رمزگذاری‌شده استفاده کن. متن پشتیبان و فایل بدون کلید، کلیدهای API را در خود ندارند.':'To transfer all data including keys, use the encrypted backup. Text backups and key-free files do not contain API keys.',
'تنظیمات Provider را بررسی کنید.':'Check the provider settings.',
'برای جلوگیری از هزینه تکراری، درخواست دوباره ارسال نشد.':'No retry was sent to avoid duplicate charges.',
'برای جلوگیری از هزینه تکراری، درخواست خودکار دوباره ارسال نشد.':'No automatic retry was sent to avoid duplicate charges.',
'بازیابی با موفقیت انجام شد.':'Restore completed successfully.',
'درخواست نامعتبر است؛ مدل، پارامترها یا قالب تصویر را بررسی کنید.':'Invalid request. Check the model, parameters, or image format.',
'کلید API در این مرورگر ذخیره نشده است. از تنظیمات Provider وارد کنید.':'No API key is saved in this browser. Enter it in the provider settings.',
'ابتدا یک ارائه‌دهنده انتخاب کنید.':'Select a provider first.',
'برای این سرویس، پروتکل یا قالب REST سازگار در تنظیمات وارد نشده است. برای API اختصاصی از Generic REST (Configurable) استفاده کنید.':'No compatible protocol or REST template is configured for this service. Use Generic REST (Configurable) for custom APIs.',
'ذخیره‌سازی محلی ناموفق بود؛ فضای ذخیره‌سازی مرورگر ممکن است پر شده باشد.':'Local save failed; browser storage may be full.',
'ذخیره پروژه ناموفق بود؛ فضای ذخیره‌سازی مرورگر ممکن است پر شده باشد.':'Project save failed; browser storage may be full.'
,
'پروژه‌ها، دستورالعمل‌ها و پیوند گفتگوها در همین مرورگر ذخیره می‌شوند.':'Projects, instructions, and conversation links are stored in this browser.',
'این محیط HTML/CSS/JavaScript را داخل iframe جداشده از برنامه اجرا می‌کند. کد در مرورگر همین دستگاه اجرا می‌شود؛ سرور یا API لازم نیست. این قابلیت جایگزین Python، C/C++ یا Java نیست.':'This environment runs HTML/CSS/JavaScript inside an isolated iframe. Code runs in this device’s browser; no server or API is required. It does not replace Python, C/C++, or Java.',
'این محیط HTML/CSS/JavaScript را داخل iframe جداشده از برنامه اجرا می‌کند. کد در مرورگر همین دستگاه اجرا می‌شود؛ سرور یا API لازم نیست.':'This environment runs HTML/CSS/JavaScript inside an isolated iframe. Code runs in this device’s browser; no server or API is required.',
'کلیدهای API و اطلاعات خصوصی نباید به کد اجراشده دسترسی داشته باشند. محیط اجرا از طریق iframe جداشده اجرا می‌شود، اما این موضوع جایگزین بررسی کد ناشناس نیست.':'The runner should not have access to API keys or private app data. It uses an isolated iframe, but this does not replace reviewing untrusted code.',
'این برآورد از طول کد و چند الگوی ساده استفاده می‌کند و تحلیل معنایی یا اجرای آزمایشی واقعی نیست.':'This estimate uses code length and a few simple patterns; it is not semantic analysis or a real test run.',
'برای بررسی، پس از بروز مشکل فایل گزارش را دانلود کنید.':'To investigate an issue, download the report after it occurs.',
'در وب‌اپ، کد جاوااسکریپت صفحه برای ارسال درخواست به API به کلید دسترسی دارد; در نتیجه کلید در برابر صفحه مخرب یا اسکریپت آلوده کاملاً محافظت‌شده نیست.':'In a web app, page JavaScript can access the key to send API requests; therefore, a malicious page or injected script could expose it.',
'این نسخه VPS/Proxy/Relay ندارد.':'This version does not use a VPS, proxy, or relay.',
'APIها مستقیماً از مرورگر فراخوانی می‌شوند؛ برخی سرویس‌ها ممکن است به‌دلیل CORS اجازه ندهند.':'APIs are called directly from the browser; some providers may block browser requests because of CORS.',
'کلیدهای API با AES-GCM در IndexedDB رمزگذاری می‌شوند؛ این کار در برابر اسکریپت مخرب هم‌مبدأ یا دستگاه آلوده محافظت کامل نمی‌دهد.':'API keys are encrypted with AES-GCM in IndexedDB. This does not fully protect them from same-origin malicious scripts or a compromised device.',
'تنظیمات، پروژه‌ها و کلیدهای API در حافظه محلی مرورگر ذخیره می‌شوند، نه در فایل‌های Cloudflare Pages.':'Settings, projects, and API keys are stored in this browser, not in the published Cloudflare Pages files.',
'این پشتیبان شامل Providerها، تنظیمات و کلیدهای API (در حالت کامل)، تاریخچه گفتگوها، پروژه‌ها، دستورالعمل هر پروژه، پیوند گفتگوها به پروژه‌ها و فهرست فایل‌های پروژه است. تصاویر و پیوست‌هایی که در تاریخچه گفتگو ذخیره شده‌اند نیز ممکن است حجم فایل را زیاد کنند.':'This backup includes providers, settings and (in full mode) API keys, conversation history, projects, project instructions, project links, and project file lists. Images and attachments in conversation history may increase the file size.',
'برای انتقال کامل اطلاعات همراه کلیدها، از فایل رمزگذاری‌شده استفاده کن. متن پشتیبان و فایل بدون کلید، کلیدهای API را در خود ندارند.':'To transfer all data including API keys, use the encrypted backup file. The text backup and key-free file do not contain API keys.',
'اطلاعات را دستی وارد کنید؛ برنامه برای این بخش به سخت‌افزار دسترسی خودکار نمی‌گیرد و مشخصات را به سرور ارسال نمی‌کند.':'Enter device details manually. The app does not automatically inspect hardware or send this information to a server.',
'کدهای تولیدشده توسط هوش مصنوعی ممکن است CPU و RAM مصرف کنند. عملیات سنگین یا حلقه‌های بی‌نهایت می‌توانند باعث کندشدن مرورگر، افزایش مصرف باتری، گرم‌شدن دستگاه یا توقف موقت برنامه شوند. پیش از اجرا، کد را بررسی کنید. تخمین منابع تقریبی است و تضمین ایمنی یا عملکرد نیست.':'AI-generated code may use CPU and RAM. Heavy operations or infinite loops can slow the browser, drain the battery, heat the device, or temporarily freeze the app. Review code before running it. Resource estimates are approximate and do not guarantee safety or performance.'


,

'هنوز گفتگویی ساخته نشده است.':'No conversations yet.',
'بدون ارائه‌دهنده':'No provider',
'تصویر پیوست':'Attached image','کپی پیام':'Copy message','پاسخ به پیام':'Reply to message','حذف پیام':'Delete message','ویرایش درخواست':'Edit prompt','انتقال کد به محیط اجرا':'Send code to runner','← گفتگوها':'← Chats','شناسه گفتگو:':'Conversation ID:','شناسه چت:':'Chat ID:',
'کپی گفتگو':'Copy conversation','فراخوانی گفتگوی دیگر':'Reference another conversation','حذف گفتگو':'Delete conversation','گسترش فضای پاسخ':'Expand response area','نوع درخواست، ابزارهای کدنویسی و پیوست‌ها':'Request type, coding tools, and attachments','نوع درخواست':'Request type','نوشتن برنامه':'Write code','اصلاح کد':'Fix code','بررسی خطا':'Debug code','توضیح کد':'Explain code','پیام خود را بنویسید...':'Write your message...','لغو پاسخ':'Cancel reply',
'ارائه‌دهنده':'Provider','Protocol':'Protocol','روش احراز هویت':'Authentication method','نام Header سفارشی':'Custom header name','قالب JSON درخواست برای Generic REST (اختیاری)':'JSON request template for Generic REST (optional)','مسیر پاسخ نهایی (dot path؛ مانند choices.0.message.content)':'Final response path (dot path, e.g. choices.0.message.content)','مسیر متن هر بخش Streaming برای Generic REST (اختیاری)':'Streaming chunk text path for Generic REST (optional)','لیست مدل‌ها (با ویرگول)':'Model list (comma-separated)','دریافت مدل‌ها از API':'Fetch models from API','حذف کلید ذخیره‌شده':'Delete saved key','ذخیره Provider':'Save provider','بدون کلید':'No key',
'بازکردن ویدیو':'Open video','دریافت فایل خروجی':'Download output file','افزودن فایل':'Add file','برداشتن از پروژه':'Remove from project','ویرایش پروژه':'Edit project','کپی تمام گفتگوهای پروژه':'Copy all project conversations','+ گفتگوی جدید در پروژه':'+ New conversation in project','دستورالعمل پروژه':'Project instructions','ذخیره دستورالعمل':'Save instructions','افزودن گفتگوی موجود':'Add existing conversation','نام دستگاه':'Device name','پردازنده (CPU)':'Processor (CPU)','تعداد هسته‌ها':'Number of cores','RAM کل (GB)':'Total RAM (GB)','سیستم‌عامل':'Operating system','مرورگر':'Browser','ذخیره مشخصات':'Save profile','تخمین مصرف این کد':'Estimate this code’s resource use',
'مثلاً: پاسخ‌ها را فارسی، دقیق و مرحله‌به‌مرحله بنویس. این دستورالعمل':'Example: Answer clearly and step by step. These instructions',
'مثلاً: همیشه فارسی روان و طبیعی بنویس.':'Example: Always write in clear, natural English.',
'گسترش فضای پاسخ':'Expand response area','جمع‌کردن فضای پاسخ':'Collapse response area','نمایش کامل تاریخچه':'Show full history','مخفی‌کردن تاریخچه':'Hide history',
'پشتیبان ساخته شد. تعداد گفتگوها:':'Backup created. Conversations:','بازیابی با موفقیت انجام شد. Providerها:':'Restore completed. Providers:','فهرست':'List','مدل دریافت شد.':'model(s) fetched.','قبل از خروج، Provider را ذخیره کنید.':'Save the provider before leaving.',
'در حال آزمایش اتصال…':'Testing connection…','در حال دریافت مدل‌ها…':'Fetching models…','در حال اجرا…':'Running…','اجرا شد؛ خروجی کنسول ثبت نشده است.':'Finished; no console output was captured.',
'کد JavaScript اجرا شد.':'JavaScript code executed.','بارگذاری محیط اجرا ناموفق بود:':'Failed to load the runner:','زمان انتخاب‌شده':'Selected time','ثانیه':'seconds','حذف این پیوست':'Remove this attachment','پاسخ آزمایشی محلی.':'Local test response.','تعداد پیام‌های تاریخچه:':'Number of messages in history:','برای این عملیات باید فایل در فیلد':'This operation requires a file in the field',
'دستورالعمل‌های سفارشی':'Custom Instructions','تنظیمات Provider را بررسی کنید.':'Check the provider settings.','خطای API':'API error','خطای شبکه':'Network error','احراز هویت ناموفق':'Authentication failed','سهمیه تمام شده است':'Quota exceeded','مدل پیدا نشد':'Model not found','اتصال برقرار شد':'Connected',

'می‌توانید هر گفتگوی موجود را به یک پروژه اضافه کنید.':'You can add any existing conversation to a project.',
'هنوز پروژه‌ای ندارید. یک پروژه بسازید تا گفتگوهای مرتبط را در آن نگه دارید.':'No projects yet. Create a project to keep related conversations together.',
'پروژه جدید': 'New project','+ پروژه جدید':'+ New project','پروژه: ':'Project: ',' فایل · ':' files · ',' گفتگو · ':' conversations · ',
'OpenRouter را با پروتکل OpenAI Compatible تنظیم کنید.':'Configure OpenRouter using the OpenAI Compatible protocol.',
'تخمین بر اساس مشخصات واردشده و نشانه‌های ساده کد در این صفحه نمایش داده می‌شود.':'An estimate based on the entered device profile and simple code patterns is shown here.',
'گزارش‌ها فقط در همین مرورگر ذخیره می‌شوند (حداکثر ۲۵۰ رویداد). متن کامل درخواست، متن چت، تصویر، کلید API و بدنه کامل پاسخ ذخیره نمی‌شود؛ فقط در صورت مشاهده عبارت Safety، همان عبارت کوتاه ثبت می‌شود. برای بررسی، پس از بروز مشکل فایل گزارش را دانلود کنید.':'Logs are stored only in this browser (up to 250 events). Full prompts, chat text, images, API keys, and full response bodies are not stored. Only a short Safety marker is recorded if detected. Download the report after an issue to investigate it.',
'گزارش شامل زمان، نوع درخواست، مدل تنظیم‌شده، وضعیت HTTP، شناسه/مدل برگشتی در صورت وجود، ساختار کلی پاسخ، تعداد رویدادهای Streaming، طول پاسخ و خطاهاست. پاسخ‌هایی که عبارت':'The report includes timestamps, request type, configured model, HTTP status, returned identifiers/models when available, response structure, streaming event count, response length, and errors. Responses containing the phrase',
'در این صفحه نمایش داده می‌شود.':'is displayed on this page.',
'مشخصات دستگاه برای تخمین':'Device profile for estimation',
'اطلاعات را دستی وارد کنید؛ برنامه برای این بخش به سخت‌افزار دسترسی خودکار نمی‌گیرد و مشخصات را به سرور ارسال نمی‌کند.':'Enter device details manually. The app does not automatically inspect hardware or send this information to a server.',
'کدهای تولیدشده توسط هوش مصنوعی ممکن است CPU و RAM مصرف کنند. عملیات سنگین یا حلقه‌های بی‌نهایت می‌توانند باعث کندشدن مرورگر، افزایش مصرف باتری، گرم‌شدن دستگاه یا توقف موقت برنامه شوند. پیش از اجرا، کد را بررسی کنید. تخمین منابع تقریبی است و تضمین ایمنی یا عملکرد نیست.':'AI-generated code may use CPU and RAM. Heavy operations or infinite loops can slow the browser, drain the battery, heat the device, or temporarily freeze the app. Review code before running it. Resource estimates are approximate and do not guarantee safety or performance.',
'تنظیمات، پروژه‌ها و کلیدهای API در حافظه محلی مرورگر ذخیره می‌شوند، نه در فایل‌های Cloudflare Pages.':'Settings, projects, and API keys are stored in this browser, not in the published Cloudflare Pages files.',
'در وب‌اپ، کد جاوااسکریپت صفحه برای ارسال درخواست به API به کلید دسترسی دارد; در نتیجه کلید در برابر صفحه مخرب یا اسکریپت آلوده کاملاً محافظت‌شده نیست.':'In a web app, page JavaScript can access the key to send API requests; therefore, a malicious page or injected script could expose it.',
'تمام داده‌های محلی شامل Providerها، گفتگوها، پروژه‌ها و کلیدها پاک شوند؟':'Delete all local data, including providers, conversations, projects, and keys?',
'تمام کلیدهای API ذخیره‌شده در این مرورگر حذف شوند؟':'Delete all API keys stored in this browser?',
'پروژه‌ها، گفتگوها و تنظیمات محلی ذخیره می‌شوند.':'Projects, conversations, and settings are stored locally.',
'این پشتیبان شامل Providerها، تنظیمات و کلیدهای API (در حالت کامل)، تاریخچه گفتگوها، پروژه‌ها، دستورالعمل هر پروژه، پیوند گفتگوها به پروژه‌ها و فهرست فایل‌های پروژه است. تصاویر و پیوست‌هایی که در تاریخچه گفتگو ذخیره شده‌اند نیز ممکن است حجم فایل را زیاد کنند.':'This backup includes providers, settings and (in full mode) API keys, conversation history, projects, project instructions, project links, and project file lists. Images and attachments in conversation history may increase file size.',
'فایل را خارج از داده‌های مرورگر نگه دارید.':'Keep the file outside browser storage.',
'تغییر زبان برنامه':'Change app language','انتخاب زبان':'Choose language','ذخیره‌سازی محلی':'Local storage','وضعیت اتصال':'Connection status','وضعیت ارائه‌دهنده':'Provider status',
'پاسخ متنی دریافت نشد.':'No text response was received.','درخواست ناموفق بود:':'Request failed:','خطای شبکه یا CORS':'Network or CORS error','خطای احراز هویت':'Authentication error','مدل اصلی':'Primary model','فعال':'Enabled','غیرفعال':'Disabled'
};

Object.assign(UI_EN, {
'شما':'You','دستیار':'Assistant','شناسه پیام:':'Message ID:','شماره درخواست ':'Turn number ',
'⚠️ پاسخ غیرمعمول؛ برای بررسی علامت‌گذاری شده است. این به‌تنهایی به معنی خطای API نیست.':'⚠️ Unusual response flagged for review. This alone does not mean an API error.',
'در حال دریافت پاسخ…':'Receiving response…','حذف این پیوست':'Remove this attachment','حذف پیام':'Delete message','پاسخ به پیام':'Reply to message','کپی پیام':'Copy message','کپی گفتگو':'Copy conversation','کپی تمام گفتگوهای پروژه':'Copy all project conversations','فراخوانی گفتگوی دیگر':'Use another conversation','ویرایش درخواست':'Edit prompt','انتقال کد به محیط اجرا':'Send code to runner',
'هنوز گفتگویی ساخته نشده است.':'No conversations yet.','گفتگوی جدید':'New conversation','+ گفتگوی جدید':'+ New conversation','پیام خود را بنویسید...':'Write your message...','ارسال':'Send','توقف':'Stop','افزودن فایل':'Add file','لغو پاسخ':'Cancel reply','نوع درخواست، ابزارهای کدنویسی و پیوست‌ها':'Request type, coding tools, and attachments','نوع درخواست':'Request type','بدون مدل':'No model','بدون ارائه‌دهنده':'No provider','مدل:':'Model:','شناسه چت:':'Chat ID:','درخواست':'request','پیام':'message',
'باز کردن':'Open','افزودن به پروژه':'Add to project','حذف پروژه':'Delete project','ویرایش پروژه':'Edit project','+ پروژه جدید':'+ New project','پروژه‌ها':'Projects','پروژه':'Project','پروژه‌ها، دستورالعمل‌ها و پیوند گفتگوها در همین مرورگر ذخیره می‌شوند.':'Projects, instructions, and conversation links are stored in this browser.','دستورالعمل پروژه':'Project instructions','ذخیره دستورالعمل':'Save instructions','پاک‌کردن کادر':'Clear field','می‌توانی دستورالعمل را هر زمان تغییر بدهی. برای اعمال تغییر در پیام‌های بعدی ذخیره کن؛ دستورالعمل برای آداپترها':'You can change these instructions at any time. Save changes to apply them to future messages; instructions are passed to adapters.',
'توضیحات پروژه:':'Project description:','بدون توضیحات':'No description','افزودن گفتگوی موجود':'Add existing conversation','برداشتن از پروژه':'Remove from project','+ گفتگوی جدید در پروژه':'+ New conversation in project','هنوز پروژه‌ای ندارید. یک پروژه بسازید تا گفتگوهای مرتبط را در آن نگه دارید.':'No projects yet. Create a project to keep related conversations together.','می‌توانید هر گفتگوی موجود را به یک پروژه اضافه کنید.':'You can add any existing conversation to a project.',
'ارائه‌دهندگان API':'API Providers','افزودن Provider':'Add provider','ویرایش Provider':'Edit provider','تست اتصال':'Test connection','آزمایش اتصال':'Test connection','دریافت مدل‌ها':'Fetch models','دریافت مدل‌ها از API':'Fetch models from API','نام':'Name','روش احراز هویت':'Authentication method','بدون کلید':'No key','نام Header سفارشی':'Custom header name','Headerهای اضافی به‌شکل JSON':'Extra headers as JSON','مسیر فهرست مدل‌ها (نسبت به Base URL)':'Models list path (relative to Base URL)','قالب JSON درخواست برای Generic REST (اختیاری)':'JSON request template for Generic REST (optional)','مسیر پاسخ نهایی (dot path؛ مانند choices.0.message.content)':'Final response path (dot path, e.g. choices.0.message.content)','مسیر متن هر بخش Streaming برای Generic REST (اختیاری)':'Streaming chunk text path for Generic REST (optional)','قابلیت‌ها':'Capabilities','مدل اصلی':'Primary model','لیست مدل‌ها (با ویرگول)':'Model list (comma-separated)','فعال':'Enabled','غیرفعال':'Disabled','وضعیت اتصال':'Connection status','پشتیبان‌گیری و بازیابی کامل':'Full backup and restore','بازیابی از فایل یا متن':'Restore from file or text','دانلود پشتیبان کامل رمزگذاری‌شده':'Download full encrypted backup','دانلود پشتیبان بدون کلید':'Download backup without API keys','رمز عبور فایل پشتیبان کامل (حداقل ۸ نویسه)':'Full backup password (at least 8 characters)','راهنمای اتصال':'Connection guide','در این نسخه، هیچ API key در فایل‌های منتشرشده قرار نمی‌گیرد.':'No API keys are included in published files in this version.','فایل را خارج از داده‌های مرورگر نگه دارید.':'Keep the file outside browser storage.',
'محیط اجرای کد محلی':'Local code runner','⚠️ هشدار ثابت درباره مصرف منابع':'⚠️ Persistent resource-usage warning','کدهای تولیدشده توسط هوش مصنوعی ممکن است CPU و RAM مصرف کنند. عملیات سنگین یا حلقه‌های بی‌نهایت می‌توانند باعث کندشدن مرورگر، افزایش مصرف باتری، گرم‌شدن دستگاه یا توقف موقت برنامه شوند. پیش از اجرا، کد را بررسی کنید. تخمین منابع تقریبی است و تضمین ایمنی یا عملکرد نیست.':'AI-generated code may use CPU and RAM. Heavy operations or infinite loops can slow the browser, drain the battery, heat the device, or temporarily freeze the app. Review code before running it. Resource estimates are approximate and do not guarantee safety or performance.','مشخصات دستگاه برای تخمین':'Device profile for estimation','اطلاعات را دستی وارد کنید؛ برنامه برای این بخش به سخت‌افزار دسترسی خودکار نمی‌گیرد و مشخصات را به سرور ارسال نمی‌کند.':'Enter device details manually. The app does not automatically inspect hardware or send this information to a server.','نام دستگاه':'Device name','پردازنده (CPU)':'Processor (CPU)','مدل CPU، اگر می‌دانید':'CPU model, if known','تعداد هسته‌ها':'Number of cores','RAM کل (GB)':'Total RAM (GB)','سیستم‌عامل':'Operating system','مرورگر':'Browser','ذخیره مشخصات':'Save device profile','تخمین مصرف این کد':'Estimate this code’s resource use','تخمین بر اساس مشخصات واردشده و نشانه‌های ساده کد در این صفحه نمایش داده می‌شود.':'The estimate shown here uses the entered device profile and simple code patterns.','نوشتن برنامه':'Write a program','اصلاح کد':'Fix code','توضیح کد':'Explain code','بررسی خطا':'Debug code','اجرا':'Run','لغو':'Cancel','زمان انتخاب‌شده':'Selected time','ثانیه':'seconds','اجرا شد؛ خروجی کنسول ثبت نشده است.':'Finished; no console output was captured.','دریافت فایل خروجی':'Download output file','بازکردن ویدیو':'Open video',
'امنیت و حریم خصوصی':'Security & Privacy','تنظیمات، پروژه‌ها و کلیدهای API در حافظه محلی مرورگر ذخیره می‌شوند، نه در فایل‌های Cloudflare Pages.':'Settings, projects, and API keys are stored in this browser, not in the published Cloudflare Pages files.','کلیدهای API با AES-GCM در IndexedDB رمزگذاری می‌شوند؛ این کار در برابر اسکریپت مخرب هم‌مبدأ یا دستگاه آلوده محافظت کامل نمی‌دهد.':'API keys are encrypted with AES-GCM in IndexedDB. This does not fully protect them from same-origin malicious scripts or a compromised device.','چت‌ها، پروژه‌ها و تنظیمات محلی ذخیره می‌شوند.':'Chats, projects, and settings are stored locally.','این نسخه VPS/Proxy/Relay ندارد.':'This version does not use a VPS, proxy, or relay.','APIها مستقیماً از مرورگر فراخوانی می‌شوند؛ برخی سرویس‌ها ممکن است به‌دلیل CORS اجازه ندهند.':'APIs are called directly from the browser; some services may block requests because of CORS.','نسخه APK نهایی باید ذخیره‌سازی امن مخصوص Android را پیاده‌سازی کند.':'A final APK should implement Android-specific secure storage.','حذف همه چت‌ها':'Delete all chats','حذف کلیدهای API':'Delete API keys','پاک‌سازی همه داده‌ها':'Clear all data','گزارش تشخیصی پاسخ‌های API':'API response diagnostics','گزارش‌ها فقط در همین مرورگر ذخیره می‌شوند (حداکثر ۲۵۰ رویداد). متن کامل درخواست، متن چت، تصویر، کلید API و بدنه کامل پاسخ ذخیره نمی‌شود؛ فقط در صورت مشاهده عبارت Safety، همان عبارت کوتاه ثبت می‌شود. برای بررسی، پس از بروز مشکل فایل گزارش را دانلود کنید.':'Logs are stored only in this browser (up to 250 events). Full prompts, chat text, images, API keys, and full response bodies are not stored. Only a short Safety marker is recorded if detected. Download the report after an issue to investigate it.','گزارش شامل زمان، نوع درخواست، مدل تنظیم‌شده، وضعیت HTTP، شناسه/مدل برگشتی در صورت وجود، ساختار کلی پاسخ، تعداد رویدادهای Streaming، طول پاسخ و خطاهاست.':'The report includes timestamps, request type, configured model, HTTP status, returned identifiers/models when available, response structure, streaming event count, response length, and errors.','دانلود گزارش تشخیصی':'Download diagnostics','پاک‌کردن گزارش‌ها':'Clear logs',
'نصب':'Install','کلاینت چندارائه‌دهنده · Local-first':'Multi-provider client · Local-first','در حال دریافت پاسخ…':'Receiving response…','در حال تلاش برای بازنویسی فارسی…':'Attempting to repair the response text…','واژه‌های آمیخته و نویسه‌های نامرتبط تشخیص داده شد؛ در حال تلاش برای بازنویسی فارسی…':'Strong signs of mixed or unrelated scripts were detected; attempting text repair…','برای این عملیات باید فایل در فیلد':'This operation requires a file in the field','بازیابی با موفقیت انجام شد.':'Restore completed successfully.','کلید API در این مرورگر ذخیره نشده است. از تنظیمات Provider وارد کنید.':'No API key is saved in this browser. Enter it in provider settings.','ابتدا یک ارائه‌دهنده انتخاب کنید.':'Select a provider first.','برای Generic REST باید قالب JSON درخواست را وارد کنید.':'For Generic REST, enter a JSON request template.','خطای شبکه یا CORS؛ آدرس API، اتصال اینترنت و اجازه درخواست از مرورگر را بررسی کنید.':'Network or CORS error. Check the API URL, internet connection, and browser request permissions.','نام پروژه نمی‌تواند خالی باشد.':'Project name cannot be empty.','دستورالعمل‌ها ذخیره شدند.':'Instructions saved.','همه گفتگوها حذف شوند؟':'Delete all conversations?','تمام کلیدهای API ذخیره‌شده در این مرورگر حذف شوند؟':'Delete all API keys stored in this browser?','تمام داده‌های محلی شامل Providerها، گفتگوها، پروژه‌ها و کلیدها پاک شوند؟':'Delete all local data, including providers, conversations, projects, and keys?'
});


Object.assign(UI_EN, {
'↻ تلاش مجدد با همین ارائه‌دهنده':'↻ Retry with this provider','در صورت خطای سرویس، می‌توانید ارائه‌دهنده را هم از فهرست بالا تغییر دهید.':'If the service fails, you can also switch providers using the list above.','حذف گفتگو':'Delete conversation','شناسه گفتگو:':'Conversation ID:','کپی شناسه':'Copy ID','ارائه‌دهنده':'Provider','گسترش فضای پاسخ':'Expand response area','پیام اول را ارسال کنید.':'Send the first message.','در حال ویرایش درخواست؛ ارسال، پاسخ‌های بعدی این درخواست را دوباره تولید می‌کند.':'Editing the prompt; sending will regenerate the subsequent response.','لغو ویرایش':'Cancel edit','روش اجرا':'Execution method','پیوست تصویر یا فایل متنی':'Attach an image or text file','در پاسخ به:':'Replying to:','گفتگوی مرجع:':'Referenced conversation:','لغو ارجاع':'Remove reference','■ توقف پاسخ':'■ Stop response','شما':'You','دستیار':'Assistant',
'ماشین حساب':'Calculator','عدد اول':'First number','عدد دوم':'Second number','محاسبه':'Calculate','نتیجه اینجا نمایش داده می‌شود.':'The result will appear here.','▶ اجرای کد':'▶ Run code','■ توقف اجرا':'■ Stop execution','پاک‌کردن خروجی':'Clear output','دریافت خروجی HTML':'Download HTML output','دریافت پروژه ZIP':'Download ZIP project','حداکثر زمان اجرا (ثانیه)':'Maximum run time (seconds)','۱۵ ثانیه':'15 seconds','۳۰ ثانیه':'30 seconds','۶۰ ثانیه':'60 seconds','۱۲۰ ثانیه':'120 seconds','۱۸۰ ثانیه':'180 seconds','۳۰۰ ثانیه (۵ دقیقه)':'300 seconds (5 minutes)','زمان دلخواه':'Custom duration','زمان دلخواه برحسب ثانیه':'Custom duration in seconds','خروجی برنامه':'Program output','کنسول':'Console','خروجی کنسول پس از اجرا اینجا نمایش داده می‌شود.':'Console output will appear here after execution.',
'پیکربندی اختصاصی قابلیت‌ها (JSON)':'Capability-specific configuration (JSON)','Provider پیش‌فرض':'Default provider','حذف کلید ذخیره‌شده':'Delete saved key','ذخیره':'Save','انصراف':'Cancel','ذخیره دستورالعمل‌ها':'Save instructions','پاک‌کردن':'Clear','تنظیمات':'Settings','گفتگو':'Chat','گفتگوها':'Conversations','← گفتگوها':'← Conversations','← پروژه‌ها':'← Projects','توضیحات':'Description','دستورالعمل‌های پروژه':'Project instructions','دستورالعمل اختصاصی که به مدل ارسال می‌شود:':'Project-specific instructions sent to the model:','تعداد پیام‌های تاریخچه:':'Messages in history:','پاسخ آزمایشی محلی.':'Local test response.','فهرست':'List','کلید API':'API key','رمز عبور دلخواه را وارد کن':'Enter a password of your choice','برای انتقال کامل اطلاعات همراه کلیدها، از فایل رمزگذاری‌شده استفاده کن. متن پشتیبان و فایل بدون کلید، کلیدهای API را در خود ندارند.':'To transfer all data including keys, use the encrypted backup. Text backups and key-free files do not contain API keys.',
'تنظیمات زبان':'Language settings','در حال اجرا…':'Running…','در حال بارگذاری هاب هوش مصنوعی…':'Loading Personal AI Hub…','در حال آزمایش اتصال…':'Testing connection…','در حال دریافت مدل‌ها…':'Fetching models…','در حال ذخیره…':'Saving…','پاسخی دریافت نشد.':'No response was received.','پاسخ متنی دریافت نشد.':'No text response was received.','متن درخواست نمی‌تواند خالی باشد.':'The prompt cannot be empty.','خواندن پیوست ناموفق بود.':'Could not read the attachment.','درخواست اجرا شد.':'Request completed.','تولید پاسخ توسط شما متوقف شد.':'Response generation was stopped.','درخواست ناموفق بود:':'Request failed:','کلید API یا مجوز دسترسی را بررسی کنید.':'Check the API key or access permissions.','اتصال برقرار شد':'Connected','مدل پیدا نشد':'Model not found','سهمیه تمام شده است':'Quota exceeded','خطای احراز هویت':'Authentication error','خطای API در جریان پاسخ':'API error during streaming'
});


Object.assign(UI_EN, {
'قابلیت‌های قابل انتخاب در گفتگو از این فهرست می‌آیند. انتخاب قابلیت به‌تنهایی توانایی را به API اضافه نمی‌کند؛ API/مدل باید واقعاً پشتیبان باشد.':'The capabilities selectable in chat come from this list. Selecting a capability does not add it to the API; the API/model must actually support it.',
'ساخت متن پشتیبان بدون کلید':'Create a key-free text backup','بازیابی از فایل پشتیبان JSON':'Restore from JSON backup file','یا متن پشتیبان را اینجا جای‌گذاری کن':'Or paste backup text here','رمز عبور فایل رمزگذاری‌شده':'Encrypted backup password','بازیابی از فایل':'Restore from file','بازیابی از متن':'Restore from text',
'می‌توانی دستورالعمل را هر زمان تغییر بدهی. برای اعمال تغییر در پیام‌های بعدی ذخیره کن؛ دستورالعمل برای آداپترهای چت پشتیبانی‌شده هنگام ارسال درخواست به مدل اضافه می‌شود.':'You can change these instructions at any time. Save changes to apply them to future messages; instructions are added to requests for supported chat adapters.',
'هنوز گفتگویی به این پروژه اضافه نشده است.':'No conversations have been added to this project yet.','فایل‌های پروژه':'Project files','افزودن فایل‌ها به فهرست پروژه فعال است. ارسال خودکار فایل‌های پروژه به API هنوز پشتیبانی نمی‌شود؛ برای استفاده در گفتگو، فایل را مستقیماً در همان گفتگو پیوست کنید.':'Adding files to the project list is supported. Automatically sending project files to the API is not yet supported; attach a file directly in the conversation to use it.','افزودن فایل':'Add file','فایلی اضافه نشده است.':'No files have been added.','برداشتن از پروژه':'Remove from project',
'OpenRouter را با پروتکل OpenAI Compatible تنظیم کنید.':'Configure OpenRouter using the OpenAI Compatible protocol.','+ افزودن Provider':'+ Add provider','ساخت متن پشتیبان بدون کلید':'Create key-free text backup','در وب‌اپ، کد جاوااسکریپت صفحه برای ارسال درخواست به API به کلید دسترسی دارد; در نتیجه کلید در برابر صفحه مخرب یا اسکریپت آلوده کاملاً محافظت‌شده نیست.':'In a web app, page JavaScript can access the key to send API requests; therefore, a malicious page or injected script could expose it.',
'ماشین حساب':'Calculator','محاسبه':'Calculate','نتیجه اینجا نمایش داده می‌شود.':'The result will appear here.','▶ اجرای کد':'▶ Run code','■ توقف اجرا':'■ Stop execution','پاک‌کردن خروجی':'Clear output','دریافت خروجی HTML':'Download HTML output','دریافت پروژه ZIP':'Download ZIP project','حداکثر زمان اجرا (ثانیه)':'Maximum run time (seconds)','۱۵ ثانیه':'15 seconds','۳۰ ثانیه':'30 seconds','۶۰ ثانیه':'60 seconds','۱۲۰ ثانیه':'120 seconds','۱۸۰ ثانیه':'180 seconds','۳۰۰ ثانیه (۵ دقیقه)':'300 seconds (5 minutes)','زمان دلخواه':'Custom duration','زمان دلخواه برحسب ثانیه':'Custom duration in seconds','خروجی برنامه':'Program output','کنسول':'Console','خروجی کنسول پس از اجرا اینجا نمایش داده می‌شود.':'Console output will appear here.'
});

Object.assign(UI_EN, {
'گفتگوهای پروژه':'Project conversations','پروژه جدید':'New project','ایجاد پروژه':'Create project','ویرایش پروژه':'Edit project','حذف پروژه':'Delete project','نام پروژه':'Project name','توضیحات پروژه':'Project description','بدون توضیحات':'No description','دستورالعمل پروژه':'Project instructions','ذخیره دستورالعمل':'Save instructions','پاک‌کردن کادر':'Clear field','افزودن گفتگوی موجود':'Add existing conversation','هنوز گفتگویی به این پروژه اضافه نشده است.':'No conversations have been added to this project yet.','فایل‌های پروژه':'Project files','افزودن فایل‌ها به فهرست پروژه فعال است.':'Adding files to the project list is supported.','ارسال خودکار فایل‌های پروژه به API هنوز پشتیبانی نمی‌شود؛ برای استفاده در گفتگو، فایل را مستقیماً در همان گفتگو پیوست کنید.':'Automatically sending project files to the API is not supported yet. Attach a file directly to a conversation to use it.','افزودن فایل':'Add file','فایلی اضافه نشده است.':'No files have been added.','برداشتن از پروژه':'Remove from project',
'می‌توانید هر گفتگوی موجود را به یک پروژه اضافه کنید.':'You can add any existing conversation to a project.','هنوز گفتگویی ساخته نشده است.':'No conversations have been created yet.','شناسه چت:':'Chat ID:','درخواست':'requests','پیام':'messages','پروژه:':'Project:','بدون ارائه‌دهنده':'No provider','افزودن به پروژه':'Add to project','باز کردن':'Open','حذف':'Delete','ویرایش':'Edit','انصراف':'Cancel','ذخیره':'Save','نام':'Name','توضیحات':'Description',
'هشدار: بازیابی، Providerها، گفتگوها و پروژه‌های فعلی را با اطلاعات پشتیبان جایگزین می‌کند. پیش از بازیابی، از وضعیت فعلی نیز پشتیبان بگیر. پشتیبان رمزگذاری‌شده را بدون رمز عبور نمی‌توان بازیابی کرد. فایل پشتیبان را خارج از داده‌های مرورگر و در محل امن نگه دار.':'Warning: restoring replaces the current providers, conversations, and projects with backup data. Back up your current data first. An encrypted backup cannot be restored without its password. Keep the backup file in a secure location outside browser data.','این پشتیبان شامل Providerها، تنظیمات و کلیدهای API (در حالت کامل)، تاریخچه گفتگوها، پروژه‌ها، دستورالعمل هر پروژه، پیوند گفتگوها به پروژه‌ها و فهرست فایل‌های پروژه است. تصاویر و پیوست‌هایی که در تاریخچه گفتگو ذخیره شده‌اند نیز ممکن است حجم فایل را زیاد کنند.':'This backup includes providers, settings and API keys (in full-backup mode), conversation history, projects, project instructions, project-conversation links, and project file lists. Images and attachments stored in conversation history may increase the file size.','برای انتقال کامل اطلاعات همراه کلیدها، از فایل رمزگذاری‌شده استفاده کن. متن پشتیبان و فایل بدون کلید، کلیدهای API را در خود ندارند.':'To transfer all data including keys, use an encrypted file. Text backups and key-free files do not contain API keys.','رمز عبور فایل پشتیبان کامل (حداقل ۸ نویسه)':'Full backup password (at least 8 characters)','رمز عبور دلخواه را وارد کن':'Enter a password of your choice','دانلود پشتیبان کامل رمزگذاری‌شده':'Download full encrypted backup','دانلود پشتیبان بدون کلید':'Download key-free backup','ساخت متن پشتیبان بدون کلید':'Create key-free text backup','بازیابی از فایل پشتیبان JSON':'Restore from JSON backup file','یا متن پشتیبان را اینجا جای‌گذاری کن':'Or paste backup text here','رمز عبور زمان ساخت پشتیبان':'Password used when creating the backup','بازیابی از فایل':'Restore from file','بازیابی از متن':'Restore from text',
'امنیت و حریم خصوصی':'Security & Privacy','تنظیمات، پروژه‌ها و کلیدهای API در حافظه محلی مرورگر ذخیره می‌شوند، نه در فایل‌های Cloudflare Pages.':'Settings, projects, and API keys are stored in this browser, not in the published Cloudflare Pages files.','کلیدهای API با AES-GCM در IndexedDB رمزگذاری می‌شوند؛ این کار در برابر اسکریپت مخرب هم‌مبدأ یا دستگاه آلوده محافظت کامل نمی‌دهد.':'API keys are encrypted with AES-GCM in IndexedDB. This does not fully protect them from same-origin malicious scripts or a compromised device.','چت‌ها، پروژه‌ها و تنظیمات محلی ذخیره می‌شوند.':'Chats, projects, and settings are stored locally.','این نسخه VPS/Proxy/Relay ندارد.':'This version does not use a VPS, proxy, or relay.','APIها مستقیماً از مرورگر فراخوانی می‌شوند؛ برخی سرویس‌ها ممکن است به‌دلیل CORS اجازه ندهند.':'APIs are called directly from the browser; some services may block requests because of CORS.','نسخه APK نهایی باید ذخیره‌سازی امن مخصوص Android را پیاده‌سازی کند.':'A final APK should implement Android-specific secure storage.','گزارش‌ها فقط در همین مرورگر ذخیره می‌شوند (حداکثر ۲۵۰ رویداد). متن کامل درخواست، متن چت، تصویر، کلید API و بدنه کامل پاسخ ذخیره نمی‌شود؛ فقط در صورت مشاهده عبارت Safety، همان عبارت کوتاه ثبت می‌شود. برای بررسی، پس از بروز مشکل فایل گزارش را دانلود کنید.':'Logs are stored only in this browser (up to 250 events). Full prompts, chat text, images, API keys, and full response bodies are not stored. Only a short Safety marker is recorded if detected. Download the report after an issue to investigate it.','گزارش شامل زمان، نوع درخواست، مدل تنظیم‌شده، وضعیت HTTP، شناسه/مدل برگشتی در صورت وجود، ساختار کلی پاسخ، تعداد رویدادهای Streaming، طول پاسخ و خطاهاست.':'The report includes timestamps, request type, configured model, HTTP status, returned identifiers/models when available, response structure, streaming event count, response length, and errors.','پاسخ‌هایی که عبارت «User Safety: safe / Response Safety: safe» را به‌جای پاسخ معمول برمی‌گردانند، برای بررسی علامت‌گذاری می‌شوند و خودکار خطای API محسوب نمی‌شوند.':'Responses that return “User Safety: safe / Response Safety: safe” instead of a normal answer are flagged for review and are not automatically treated as API errors.','خطای API که پس از دریافت بخشی از جریان رخ دهد نیز به‌عنوان شکست ثبت می‌شود؛ طول پاسخ ناقص، مدل واقعی، شناسه درخواست و نوع خطا ثبت می‌شوند، بدون ذخیره متن کامل چت، تصویر یا کلید API.':'API errors occurring after partial streaming are recorded as failures. Partial response length, actual model, request ID, and error type are recorded without saving full chat text, images, or API keys.','در وب‌اپ، کد جاوااسکریپت صفحه برای ارسال درخواست به API به کلید دسترسی دارد; در نتیجه کلید در برابر صفحه مخرب یا اسکریپت آلوده کاملاً محافظت‌شده نیست.':'In a web app, page JavaScript can access the key to send API requests; therefore, a malicious page or injected script could expose it.',
'محیط اجرای کد محلی':'Local code runner','هشدار ثابت درباره مصرف منابع':'Resource usage warning','کدهای تولیدشده توسط هوش مصنوعی ممکن است CPU و RAM مصرف کنند. عملیات سنگین یا حلقه‌های بی‌نهایت می‌توانند باعث کندشدن مرورگر، افزایش مصرف باتری، گرم‌شدن دستگاه یا توقف موقت برنامه شوند. پیش از اجرا، کد را بررسی کنید. تخمین منابع تقریبی است و تضمین ایمنی یا عملکرد نیست.':'AI-generated code may consume CPU and RAM. Heavy operations or infinite loops can slow the browser, drain the battery, heat the device, or temporarily freeze the app. Review code before running it. Resource estimates are approximate and do not guarantee safety or performance.','اطلاعات را دستی وارد کنید؛ برنامه برای این بخش به سخت‌افزار دسترسی خودکار نمی‌گیرد و مشخصات را به سرور ارسال نمی‌کند.':'Enter this information manually. The app does not automatically inspect hardware or send these details to a server.','نام دستگاه':'Device name','پردازنده (CPU)':'Processor (CPU)','تعداد هسته‌ها':'Number of cores','RAM کل (GB)':'Total RAM (GB)','سیستم‌عامل':'Operating system','مرورگر':'Browser','ذخیره مشخصات':'Save device profile','تخمین مصرف این کد':'Estimate this code’s resource use','تخمین بر اساس مشخصات واردشده و نشانه‌های ساده کد در این صفحه نمایش داده می‌شود.':'The estimate is based on the entered device profile and simple code indicators.','این محیط HTML/CSS/JavaScript را داخل iframe جداشده از برنامه اجرا می‌کند. کد در مرورگر همین دستگاه اجرا می‌شود؛ سرور یا API لازم نیست. این قابلیت جایگزین Python، C/C++، Java یا اجرای برنامه‌های سیستم‌عامل نیست.':'This environment runs HTML/CSS/JavaScript inside an iframe isolated from the app. Code runs in this device’s browser and does not require a server or API. It does not replace Python, C/C++, Java, or operating-system program execution.','پیش از اجرای هر کد، تأیید می‌گیرید. دکمه توقف و زمان‌سنج بهترین تلاش برای کنترل اجرا هستند؛ حلقه بی‌نهایت ممکن است رشته اجرای مرورگر را مسدود کند و در آن وضعیت توقف تضمین‌شده نیست.':'You will be asked to confirm before running code. Stop and timeout controls make a best effort to control execution; an infinite loop may block the browser thread, in which case stopping is not guaranteed.','زمان‌سنج در صفحه اصلی کنترل می‌شود و تلاش می‌کند با بازنشانی iframe اجرای کد را متوقف کند. برای کدهای ناشناس، دسترسی شبکه بسته و محیط از DOM اصلی جداست؛ با این حال هیچ محیط مرورگری را نباید کاملاً امن برای کد ناشناس فرض کرد. خروجی HTML برای برنامه‌های وب سبک است؛ APK در این محیط ساخته نمی‌شود.':'The timeout is controlled by the main page and attempts to stop code by resetting the iframe. Network access is blocked and the environment is isolated from the main DOM, but no browser environment should be considered completely safe for unknown code. HTML output is for lightweight web apps; this environment does not build APKs.',
'خروجی برنامه':'Program output','کنسول':'Console','خروجی کنسول پس از اجرا اینجا نمایش داده می‌شود.':'Console output will appear here.','اجرای کد':'Run code','توقف اجرا':'Stop execution','پاک‌کردن خروجی':'Clear output','دریافت خروجی HTML':'Download HTML output','دریافت پروژه ZIP':'Download ZIP project','حداکثر زمان اجرا (ثانیه)':'Maximum run time (seconds)','زمان دلخواه':'Custom duration','زمان دلخواه برحسب ثانیه':'Custom duration in seconds',
'ابتدا یک ارائه‌دهنده انتخاب کنید.':'Select a provider first.','کلید API در این مرورگر ذخیره نشده است. از تنظیمات Provider وارد کنید.':'No API key is stored in this browser. Enter it in provider settings.','برای این سرویس، پروتکل یا قالب REST سازگار در تنظیمات وارد نشده است. برای API اختصاصی از Generic REST (Configurable) استفاده کنید.':'No compatible protocol or REST template is configured for this service. For a custom API, use Generic REST (Configurable).','کلیدهای API ذخیره‌شده رمزگشایی نشدند. اگر این مشکل پس از انتقال مرورگر رخ داده، کلیدها را دوباره وارد کنید.':'Stored API keys could not be decrypted. If this happened after moving browsers, enter the keys again.','ذخیره‌سازی محلی ناموفق بود؛ فضای ذخیره‌سازی مرورگر ممکن است پر شده باشد. جزئیات: ':'Local save failed; browser storage may be full. Details: ','ذخیره پروژه ناموفق بود؛ فضای ذخیره‌سازی مرورگر ممکن است پر شده باشد. ':'Project save failed; browser storage may be full. ','رمزگذاری یا ذخیره کلید API ناموفق بود: ':'Could not encrypt or save the API key: ','بازیابی با موفقیت انجام شد. Providerها: ':'Restore completed. Providers: ','کلیدهای API نیز بازیابی شدند.':'API keys were also restored.','کلیدهای API فعلی حفظ شدند؛ اگر این مرورگر خالی است، کلیدها را دوباره وارد کن.':'Existing API keys were preserved; if this browser is empty, enter the keys again.',
'در حال آماده‌سازی خروجی…':'Preparing output…','در حال اجرای کد…':'Running code…','کد JavaScript آغاز شد؛ رویدادهای صفحه آماده‌اند.':'JavaScript started; page events are ready.','محیط اجرای کد آماده شد.':'Code execution environment is ready.','کد JavaScript اجرا شد.':'JavaScript execution started.','بارگذاری محیط اجرا ناموفق بود: ':'Could not load the execution environment: ','ساخت فایل HTML ناموفق بود: ':'Could not create the HTML file: ','ساخت بسته ZIP ناموفق بود: ':'Could not create the ZIP package: ','مرورگر نتوانست کلید API را رمزگذاری کند.':'The browser could not encrypt the API key.','همه گفتگوها حذف شوند؟':'Delete all conversations?','تمام کلیدهای API ذخیره‌شده در این مرورگر حذف شوند؟':'Delete all API keys stored in this browser?','تمام داده‌های محلی شامل Providerها، گفتگوها، پروژه‌ها و کلیدها پاک شوند؟':'Clear all local data, including providers, conversations, projects, and keys?','همه گزارش‌های تشخیصی محلی پاک شوند؟':'Clear all local diagnostic logs?','متن درخواست نمی‌تواند خالی باشد.':'The prompt cannot be empty.','کپی انجام نشد؛ مرورگر اجازه دسترسی به کلیپ‌بورد را نداد.':'Copy failed; the browser did not allow clipboard access.','گفتگو پیدا نشد.':'Conversation not found.','پروژه پیدا نشد.':'Project not found.','نام پروژه نمی‌تواند خالی باشد.':'Project name cannot be empty.','ذخیره تنظیمات ناموفق بود: ':'Could not save settings: ','درخواست اجرا شد.':'Request completed.','خطا در بارگذاری داده‌های محلی. صفحه را دوباره باز کنید.':'Could not load local data. Please reopen the page.',' مدل دریافت شد.':' models received.','فهرست مدل خالی بود. می‌توانید مدل‌ها را دستی وارد کنید.':'The model list was empty. You can enter models manually.',
'آزمایش نشده':'Not Tested','در حال آزمایش':'Testing','متصل':'Connected','احراز هویت ناموفق':'Authentication Failed','نشانی پایانی نامعتبر':'Invalid Endpoint','مدل پیدا نشد':'Model Not Found','خطای شبکه':'Network Error','سهمیه تمام شده':'Quota Exceeded','نیازمند پرداخت':'Payment Required','درخواست نامعتبر':'Invalid Request','خطای API':'API Error','فعال':'Enabled','غیرفعال':'Disabled','بدون ارائه‌دهنده':'No provider','بدون کلید':'Without key'
});

function localizeRenderedUI(){
 const lang=state.settings?.language||'en';
 document.documentElement.lang=lang;document.documentElement.dir=lang==='fa'?'rtl':'ltr';
 document.title=lang==='fa'?'هاب هوش مصنوعی شخصی':'Personal AI Hub';
 // Translate only visible interface text. Never touch chat bodies, user-entered fields,
 // model output, code, provider/model identifiers, or project/chat titles.
 const skip='textarea,input,code,pre,.message-body,.user-content,.file-name,[contenteditable="true"]';
 const pairs=Object.entries(UI_EN).filter(([fa,en])=>fa.length>=1&&en).sort((a,b)=>Math.max(a[0].length,a[1].length)-Math.max(b[0].length,b[1].length)).reverse();
 const translate=(value)=>{let out=String(value??'');for(const [fa,en] of pairs){const from=lang==='en'?fa:en,to=lang==='en'?en:fa;if(!from||!out.includes(from))continue;if(/^[A-Za-z]+$/.test(from)){const re=new RegExp('(^|[^A-Za-z0-9_])'+from.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?=$|[^A-Za-z0-9_])','g');out=out.replace(re,(_,prefix)=>prefix+to)}else{out=out.split(from).join(to)}}return out};
 const walker=document.createTreeWalker(app,NodeFilter.SHOW_TEXT);
 const nodes=[];while(walker.nextNode())nodes.push(walker.currentNode);
 for(const node of nodes){if(node.parentElement?.closest(skip))continue;const text=node.nodeValue;if(!text.trim())continue;node.nodeValue=translate(text);}
 for(const el of app.querySelectorAll('button,input[type="button"],input[type="submit"],[title],[aria-label],[placeholder]')){
   for(const attr of ['title','aria-label','placeholder'])if(el.hasAttribute(attr))el.setAttribute(attr,translate(el.getAttribute(attr)));
 }
}

const nativeAlert=window.alert.bind(window),nativeConfirm=window.confirm.bind(window),nativePrompt=window.prompt.bind(window);
function translateUiMessage(message){let out=String(message??'');const lang=state.settings?.language||'en';const entries=Object.entries(UI_EN).filter(([fa,en])=>fa&&en).sort((a,b)=>Math.max(a[0].length,a[1].length)-Math.max(b[0].length,b[1].length)).reverse();const replace=(from,to)=>{if(!from||!out.includes(from))return;if(/^[A-Za-z]+$/.test(from)){const escaped=from.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');const re=new RegExp('(^|[^A-Za-z0-9_])'+escaped+'(?=$|[^A-Za-z0-9_])','g');out=out.replace(re,(_,prefix)=>prefix+to)}else out=out.split(from).join(to)};if(lang==='en'){for(const [fa,en] of entries)replace(fa,en);return out;}for(const [fa,en] of entries)replace(en,fa);return out;}
window.alert=(m)=>nativeAlert(typeof m==='string'?translateUiMessage(m):m);
window.confirm=(m)=>nativeConfirm(typeof m==='string'?translateUiMessage(m):m);
window.prompt=(m,v)=>nativePrompt(typeof m==='string'?translateUiMessage(m):m,v);
function shell(body){app.innerHTML=`<div class="app" dir="${state.settings?.language==='fa'?'rtl':'ltr'}" data-view="${esc(state.view)}"><header><div class="top"><div><div class="brand">AI API Hub</div><div class="muted">${state.settings?.language==='fa'?'کلاینت چندارائه‌دهنده · Local-first':'Multi-provider AI client · Local-first'}</div></div><div class="row"><button class="btn" id="theme-toggle" onclick="toggleTheme()">${document.documentElement.dataset.theme==='light'?'☾ تم تاریک':'☀ تم روشن'}</button><button class="btn" onclick="installPwa()">نصب</button></div></div>${nav()}</header><main>${body}</main></div>`;localizeRenderedUI()}
function go(v){state.view=v; if(v!=='chat')state.activeChat=null; if(v!=='project')state.activeProject=null; render()}
function render(){({chats:renderChats,chat:renderChat,files:renderFiles,providers:renderProviders,providerEdit:renderProviderEdit,projects:renderProjects,project:renderProject,security:renderSecurity,settings:renderSettings,guide:renderGuide,codeLab:renderCodeLab}[state.view]||renderChats)()}
function projectForChat(c){return state.projects.find(p=>(p.chatIds||[]).includes(c.id))}
function renderChats(){const list=state.chats.map(c=>{const p=state.providers.find(x=>x.id===c.providerId),pr=projectForChat(c);return `<div class="card"><div class="space"><div><h3 class="user-content">${esc(c.title)}</h3><div class="muted">شناسه چت: ${esc(c.chatCode||"—")}</div><div class="muted">${(c.messages||[]).filter(m=>m.role==='user').length} درخواست · ${(c.messages||[]).length} پیام · ${esc(p?.name||'بدون ارائه‌دهنده')}${pr?' · پروژه: '+esc(pr.name):''}</div></div><div class="row"><button class="btn primary" onclick="openChat('${c.id}')">باز کردن</button><button class="btn" onclick="promptAddChatToProject('${c.id}')">افزودن به پروژه</button><button class="btn danger" onclick="deleteChat('${c.id}')">حذف</button></div></div></div>`}).join('');shell(`<div class="space"><div><h2>گفتگوها</h2><div class="muted">می‌توانید هر گفتگوی موجود را به یک پروژه اضافه کنید.</div></div><button class="btn primary" onclick="newChat()">+ گفتگوی جدید</button></div>${list||'<div class="card empty">هنوز گفتگویی ساخته نشده است.</div>'}`)}
function incrementDecimalString(value){let a=String(value||'0').replace(/\D/g,'')||'0',i=a.length-1,carry=1,out=a.split('');while(i>=0&&carry){const n=Number(out[i])+carry;out[i]=String(n%10);carry=n>9?1:0;i--}if(carry)out.unshift('1');return out.join('')}
function decimalGreater(a,b){a=String(a||'0').replace(/^0+(?=\d)/,'');b=String(b||'0').replace(/^0+(?=\d)/,'');return a.length!==b.length?a.length>b.length:a>b}
function nextNumericId(kind){const key=kind==='chat'?'nextChatCode':'nextTurnCode';let id=String(state.idCounters?.[key]|| (kind==='chat'?'1000':'1'));state.idCounters=state.idCounters||{nextChatCode:'1000',nextTurnCode:'1'};state.idCounters[key]=incrementDecimalString(id);return id}
function makeChatCode(){return nextNumericId('chat')}
function ensureChatCodes(){let changed=false;const used=new Set();let maxChat='999',maxTurn='0';for(const c of state.chats||[]){const code=String(c.chatCode||'');if(/^\d+$/.test(code)&&decimalGreater(code,maxChat))maxChat=code}
  state.idCounters=state.idCounters||{nextChatCode:'1000',nextTurnCode:'1'};if(decimalGreater(incrementDecimalString(maxChat),state.idCounters.nextChatCode||'1000')){state.idCounters.nextChatCode=incrementDecimalString(maxChat);changed=true}
  for(const c of state.chats||[]){let code=String(c.chatCode||'');if(!/^\d+$/.test(code)||used.has(code)){code=nextNumericId('chat');while(used.has(code))code=nextNumericId('chat');c.chatCode=code;changed=true}used.add(code);
    let turnNo=0,currentTurnCode=null;for(const m of c.messages||[]){if(m.role==='user'){turnNo++;if(!m.turnNo||!m.turnCode){m.turnNo=turnNo;m.turnCode=nextNumericId('turn');changed=true}else{turnNo=Number(m.turnNo)||turnNo;currentTurnCode=String(m.turnCode);if(decimalGreater(incrementDecimalString(currentTurnCode),state.idCounters.nextTurnCode))state.idCounters.nextTurnCode=incrementDecimalString(currentTurnCode)}}else if(m.role==='assistant'){if(!m.turnCode||!m.turnNo){m.turnCode=currentTurnCode||nextNumericId('turn');m.turnNo=turnNo||1;changed=true}else{currentTurnCode=String(m.turnCode);if(decimalGreater(incrementDecimalString(currentTurnCode),state.idCounters.nextTurnCode))state.idCounters.nextTurnCode=incrementDecimalString(currentTurnCode)}}if(m.role==='user')currentTurnCode=String(m.turnCode);const expectedCode=(m.role==='user'?'a':m.role==='assistant'?'b':'m')+String(m.turnNo||turnNo||1);if(m.messageCode!==expectedCode){m.messageCode=expectedCode;changed=true}}
  }if(changed)saveSafe()}

function newChat(projectId=''){const p=state.providers.find(x=>x.enabled&&x.default)||state.providers.find(x=>x.enabled),c={id:uid('chat'),chatCode:makeChatCode(),title:'گفتگوی جدید',providerId:p?.id||'',messages:[],createdAt:Date.now(),projectId:projectId||''};state.chats.unshift(c);if(projectId){const pr=state.projects.find(x=>x.id===projectId);if(pr){pr.chatIds=pr.chatIds||[];if(!pr.chatIds.includes(c.id))pr.chatIds.unshift(c.id);saveProjects()}}state.activeChat=c.id;saveSafe();state.view='chat';render()}
function openChat(id){state.activeChat=id;state.view='chat';render()}
function deleteChat(id){if(!confirm('این گفتگو برای همیشه حذف شود؟'))return;state.chats=state.chats.filter(c=>c.id!==id);state.projects.forEach(p=>p.chatIds=(p.chatIds||[]).filter(x=>x!==id));saveSafe();saveProjects();render()}
function promptAddChatToProject(chatId){if(!state.projects.length){alert('ابتدا از بخش پروژه‌ها یک پروژه بسازید.');return}const opts=state.projects.map((p,i)=>`${i+1}. ${p.name}`).join('\n');const answer=prompt('شماره یا نام پروژه را وارد کنید:\n'+opts);if(answer===null)return;const value=answer.trim();if(!value)return;let project=null;if(/^\d+$/.test(value)){const i=Number(value)-1;if(Number.isInteger(i)&&i>=0&&i<state.projects.length)project=state.projects[i]}if(!project){const matches=state.projects.filter(p=>p.name.trim().toLocaleLowerCase()===value.toLocaleLowerCase());if(matches.length===1)project=matches[0];else if(matches.length>1){alert('چند پروژه با این نام وجود دارد؛ لطفاً شماره پروژه را وارد کنید.');return}}if(!project){alert('پروژه پیدا نشد. نام دقیق یا شماره آن را وارد کنید.');return}addChatToProject(chatId,project.id)}
function addChatToProject(chatId,projectId){const pr=state.projects.find(p=>p.id===projectId);if(!pr)return;state.projects.forEach(other=>{other.chatIds=(other.chatIds||[]).filter(id=>id!==chatId)});pr.chatIds=pr.chatIds||[];pr.chatIds.unshift(chatId);const c=state.chats.find(x=>x.id===chatId);if(c)c.projectId=projectId;saveProjects();saveSafe();alert('گفتگو به پروژه «'+pr.name+'» اضافه شد.');render()}
function removeChatFromProject(chatId,projectId){const pr=state.projects.find(p=>p.id===projectId);if(pr)pr.chatIds=(pr.chatIds||[]).filter(id=>id!==chatId);const c=state.chats.find(x=>x.id===chatId);if(c&&c.projectId===projectId)c.projectId='';saveProjects();saveSafe();renderProject()}
function switchProvider(cid,pid){const c=state.chats.find(x=>x.id===cid);if(!c)return;if(c.providerId===pid){renderChat();return}if(state.generatingChat===cid){if(!confirm('درخواست جاری با ارائه‌دهنده فعلی در حال تولید پاسخ است. ارائه‌دهنده تغییر کند و درخواست جاری متوقف شود؟ پاسخ ناقص به‌صورت متوقف‌شده باقی می‌ماند و درخواست به‌صورت خودکار دوباره ارسال نمی‌شود.')){renderChat();return}diagLog('provider_switched_during_generation',{chatId:cid,from:c.providerId,to:pid});if(state.activeController){try{state.activeController.abort()}catch{}}}c.providerId=pid;saveSafe();renderChat()}
function operationOptions(p,selected='chat'){const caps=(p?.caps||['chat']).filter(x=>capLabels[x]);const allowed=caps.length?caps:['chat'];return allowed.map(x=>`<option value="${x}" ${x===selected?'selected':''}>${capLabel(x)}</option>`).join('')}
function operationHint(p,mode){const en=state.settings?.language==='en';if(mode==='chat')return en?'Sends a standard chat request. For vision, the selected model and adapter must support image input.':'ارسال گفتگوی معمولی؛ برای Vision باید مدل و آداپتر انتخابی تصویر را پشتیبانی کنند.';const cfg=p?.capabilityConfigs?.[mode];if(p?.protocol==='Google Gemini Compatible'&&(mode==='image'||mode==='image-edit')&&(!cfg||!cfg.endpoint||!cfg.requestTemplate))return en?'The built-in Gemini image adapter is available; default model: gemini-3.1-flash-image. Google must support the model and your region.':'آداپتر داخلی Gemini برای تولید/ویرایش تصویر آماده است؛ مدل پیش‌فرض: gemini-3.1-flash-image. دسترسی مدل و منطقه باید توسط Google پشتیبانی شود.';return cfg?.endpoint?(en?`Dedicated ${capLabel(mode)} configuration is active: ${cfg.method||'POST'} ${cfg.endpoint}`:`تنظیم اختصاصی ${capLabel(mode)} فعال است: ${cfg.method||'POST'} ${cfg.endpoint}`):(en?`No dedicated endpoint and request template are configured for ${capLabel(mode)}. Add them in Provider settings under “Dedicated capability configuration”.`:`برای ${capLabel(mode)} هنوز endpoint و قالب درخواست اختصاصی تعریف نشده است. آن را در تنظیمات Provider و بخش «پیکربندی اختصاصی قابلیت‌ها» وارد کنید.`)}
function setOperationMode(mode){const c=state.chats.find(x=>x.id===state.activeChat);if(c){c.operation=mode;saveSafe()}updateOperationHint()}
function updateOperationHint(){const mode=document.getElementById('operation-mode')?.value;const c=state.chats.find(x=>x.id===state.activeChat);if(c&&mode)c.operation=mode;const p=state.providers.find(x=>x.id===c?.providerId);const el=document.getElementById('operation-hint');if(el)el.textContent=operationHint(p,mode);if(c)saveSafe()}
function hasRunnableCode(text){return /```(?:html|css|javascript|js)\s*[\s\S]*?```/i.test(String(text||''))}
function prepareCodeFromMessage(index){const c=state.chats.find(x=>x.id===state.activeChat),m=c?.messages?.[index];if(!m||m.role!=='assistant')return;const blocks=[...String(m.text||'').matchAll(/```(html|css|javascript|js)\s*\n([\s\S]*?)```/gi)];const draft={html:'',css:'',js:''};for(const b of blocks){const lang=b[1].toLowerCase();if(lang==='html')draft.html=b[2].trim();else if(lang==='css')draft.css=b[2].trim();else draft.js=b[2].trim()}if(!draft.html&&!draft.css&&!draft.js){alert('بلوک کد قابل انتقال پیدا نشد. از هوش مصنوعی بخواه کد را داخل بلوک‌های ```html، ```css و ```javascript ارائه کند.');return}state.codeDraft=draft;state.view='codeLab';state.activeChat=null;render();}
function useCodingPrompt(kind){const promptsFa={write:'برای من یک برنامه بنویس. ابتدا نیازمندی‌ها را روشن کن و سپس کد کامل و قابل اجرا را ارائه بده. اگر برنامه وب است، HTML، CSS و JavaScript را در سه بلوک جداگانه با برچسب زبان مشخص کن و روش اجرا را توضیح بده.',fix:'کد زیر را بررسی و اصلاح کن. خطاها را توضیح بده، نسخه کامل اصلاح‌شده را ارائه کن و تغییرات را فهرست کن. اگر کد وب است، HTML، CSS و JavaScript را در بلوک‌های جداگانه بده.',debug:'این کد را از نظر خطاهای نحوی، منطقی، امنیتی و سازگاری بررسی کن. خطاهای محتمل، علت هرکدام و راه اصلاح را توضیح بده. اگر اطلاعات کافی نیست، سؤال بپرس.',explain:'کد زیر را مرحله‌به‌مرحله و به زبان ساده توضیح بده؛ نقش بخش‌های مهم، ورودی‌ها، خروجی‌ها و خطاهای احتمالی را شرح بده.',run:'روش اجرای این برنامه را متناسب با سیستم‌عامل و ابزارهای لازم توضیح بده. پیش‌نیازها، مراحل اجرا و روش رفع خطاهای رایج را بنویس.'};const promptsEn={write:'Write a program for me. Clarify requirements first, then provide complete, runnable code. For a web app, provide HTML, CSS, and JavaScript in three separate, language-labeled code blocks and explain how to run it.',fix:'Review and fix the following code. Explain the errors, provide the complete corrected version, and list the changes. If it is web code, provide HTML, CSS, and JavaScript in separate code blocks.',debug:'Check this code for syntax, logic, security, and compatibility issues. Explain likely errors, their causes, and fixes. Ask questions if essential information is missing.',explain:'Explain this code step by step in plain language, including important sections, inputs, outputs, and possible errors.',run:'Explain how to run this program for the relevant operating system and tools. List prerequisites, execution steps, and ways to resolve common errors.'};const prompts=state.settings?.language==='en'?promptsEn:promptsFa;const el=document.getElementById('prompt');if(!el)return;el.value=(el.value?el.value+'\n\n':'')+prompts[kind];el.focus();el.setSelectionRange(el.value.length,el.value.length)}

const DEFAULT_RESPONSE_INSTRUCTION = 'Respond clearly, naturally, and coherently. Follow the user’s explicit request about output language and format. If no output language is explicitly requested, use the language in which the user naturally wrote their latest message. Do not insert unrelated languages or garbled characters. Preserve proper names, model names, technical terms, code, identifiers, and URLs when needed. Before sending, silently check that the answer is readable and consistent. Do not mention internal checking or rewriting.';
function inferUserMessageLanguage(text=''){
 const t=String(text||'');
 const fa=(t.match(/[\u0600-\u06FF]/g)||[]).length;
 const latin=(t.match(/[A-Za-z]/g)||[]).length;
 if(fa>=3 && fa>=latin*0.35)return 'Persian';
 if(latin>=3 && latin>=fa*1.2)return 'English';
 return 'the language most clearly used in the user’s natural-language message';
}
function uiText(fa,en){return state.settings?.language==='en'?en:fa;}
function composeSystemInstruction(projectInstructions='',userText=''){
 const parts=[DEFAULT_RESPONSE_INSTRUCTION];
 const globalText=String(state.settings?.customInstructions||'').trim();
 if(globalText)parts.push('Global custom instructions (follow unless they conflict with the current request):\n'+globalText);
 if(String(projectInstructions||'').trim())parts.push('Project-specific instructions (follow alongside global instructions unless they conflict with the current request):\n'+String(projectInstructions).trim());
 const lang=inferUserMessageLanguage(userText);
 parts.push('Priority rules: (1) Follow an explicit output-language request in the current user message. (2) Otherwise, answer in the language used naturally in the current user message; the current message language takes precedence over general custom instructions that prescribe a different default language. (3) Respect non-conflicting project and global instructions. The app interface language is unrelated to answer language. For this message, the detected language is '+lang+'.');
 return parts.join('\n\n');
}
async function saveAppSettings(){try{await dbSet('appSettings',{...state.settings});return true}catch(e){alert('ذخیره تنظیمات ناموفق بود: '+(e.message||e));return false}}
function looksLikeMixedScriptCorruption(text){const t=String(text||'');if(!t.trim())return false;const visible=(t.match(/[^\s]/g)||[]).length;const alien=(t.match(/[\u0370-\u03FF\u0400-\u052F\u0590-\u05FF\u0900-\u097F\u0980-\u09FF\u0A00-\u0DFF\u3040-\u30FF\u3400-\u9FFF\uAC00-\uD7AF]/g)||[]).length;const persian=(t.match(/[\u0600-\u06FF]/g)||[]).length;const alienRuns=(t.match(/[\u0370-\u03FF\u0400-\u052F\u0590-\u05FF\u0900-\u097F\u0980-\u09FF\u0A00-\u0DFF\u3040-\u30FF\u3400-\u9FFF\uAC00-\uD7AF]{2,}/g)||[]).length;const gluedMixed=(t.match(/[A-Za-z]{2,}[\u0600-\u06FF]{2,}|[\u0600-\u06FF]{2,}[A-Za-z]{2,}/g)||[]).length;return (alien>=4&&alien/Math.max(visible,1)>=0.08&&(alienRuns>=2||persian>=20))||gluedMixed>=2;}
function expectsNonPersianOutput(text){return /(?:به انگلیسی(?: بنویس| ترجمه| پاسخ بده)|به زبان انگلیسی|به روسی|به آلمانی|به اسپانیایی|به فرانسوی|به هندی|به چینی|به ژاپنی|ترجمه(?: کن| کنید)? به (?:زبان )?(?:انگلیسی|روسی|آلمانی|اسپانیایی|فرانسوی|هندی|چینی|ژاپنی))/i.test(String(text||''));}
function updateAssistantBubble(text){const bubble=document.getElementById('assistant-bubble');if(!bubble)return;bubble.textContent=text;const indicator=document.getElementById('streaming-indicator');if(indicator)bubble.appendChild(indicator);const history=document.getElementById('chat-history');if(history)history.scrollTop=history.scrollHeight;}
async function repairPersianResponse(p,c,rawText,signal,onChunk,userText=''){const targetLanguage=inferUserMessageLanguage(userText);const prompt='The text below appears genuinely corrupted or contains anomalous mixed scripts. Carefully repair it while preserving its meaning, facts, numbering, and overall format. Follow any explicit output-language request in the current user message; otherwise use the language of the user’s natural-language message ('+targetLanguage+'). Do not translate proper names, model names, technical terms, identifiers, code, or URLs unnecessarily. Do not add facts. If a damaged phrase is ambiguous, use cautious wording rather than guessing. Return only the corrected final text, without an introduction or any mention of repair.\n\nCurrent user message (for language and intent only):\n'+String(userText||'')+'\n\nText to repair:\n'+String(rawText||'');const repairChat={id:c.id+'-response-repair',providerId:c.providerId,projectId:c.projectId||'',messages:[{role:'user',text:prompt}]};return callProvider(p,repairChat,onChunk,signal,'chat');}
function copyTextToClipboard(text, success='متن کپی شد.'){
  const value=String(text??'');
  if(navigator.clipboard&&window.isSecureContext){navigator.clipboard.writeText(value).then(()=>alert(success)).catch(()=>fallbackCopyText(value,success));}
  else fallbackCopyText(value,success);
}
function fallbackCopyText(value,success){
  const ta=document.createElement('textarea');ta.value=value;ta.setAttribute('readonly','');ta.style.position='fixed';ta.style.opacity='0';document.body.appendChild(ta);ta.select();
  try{const ok=document.execCommand('copy');if(ok)alert(success);else alert('کپی انجام نشد؛ مرورگر اجازه دسترسی به کلیپ‌بورد را نداد.');}catch(e){alert('کپی انجام نشد؛ مرورگر اجازه دسترسی به کلیپ‌بورد را نداد.')}finally{ta.remove()}
}
function messagePlainText(m){
  const parts=[String(m?.text||'')];
  for(const a of (m?.attachments||[])){if(a.image)parts.push('[تصویر: '+(a.name||'تصویر')+']');else if(a.video)parts.push('[ویدیو: '+(a.name||'ویدیو')+']');else parts.push('[فایل: '+(a.name||'فایل')+']'+(a.content?'\n'+a.content:''));}
  if(m?.image&&!(m.attachments||[]).some(a=>a.image))parts.push('[تصویر پیوست]');
  if(m?.file)parts.push('[فایل: '+(m.file.name||'فایل')+']');
  return parts.filter(Boolean).join('\n\n');
}
function copyCurrentChat(chatId=state.activeChat){
  const c=state.chats.find(x=>x.id===chatId);if(!c){alert('گفتگو پیدا نشد.');return}
  const text='عنوان گفتگو: '+c.title+'\n\n'+(c.messages||[]).map(m=>(m.role==='user'?'شما':'دستیار')+':\n'+messagePlainText(m)).join('\n\n--------------------\n\n');
  copyTextToClipboard(text,'متن کامل گفتگو کپی شد.');
}
function copyProjectChats(projectId){
  const p=state.projects.find(x=>x.id===projectId);if(!p)return;
  const chats=(p.chatIds||[]).map(id=>state.chats.find(c=>c.id===id)).filter(Boolean);
  if(!chats.length){alert('این پروژه گفتگویی ندارد.');return}
  const text='پروژه: '+p.name+'\n\n'+chats.map(c=>'عنوان گفتگو: '+c.title+'\n\n'+(c.messages||[]).map(m=>(m.role==='user'?'شما':'دستیار')+':\n'+messagePlainText(m)).join('\n\n--------------------\n\n')).join('\n\n====================\n\n');
  copyTextToClipboard(text,'متن گفتگوهای پروژه کپی شد.');
}
function copyOneMessage(chatId,index){
  const c=state.chats.find(x=>x.id===chatId),m=c?.messages?.[index];if(!m)return;
  copyTextToClipboard((m.role==='user'?'شما':'دستیار')+':\n'+messagePlainText(m),'متن پیام کپی شد.');
}
function deleteOneMessage(chatId,index){
  const c=state.chats.find(x=>x.id===chatId),m=c?.messages?.[index];if(!c||!m)return;
  if(m.streaming){alert('ابتدا تولید پاسخ را متوقف کنید.');return}
  if(!confirm('این پیام به‌تنهایی حذف شود؟ پیام‌های دیگر باقی می‌مانند.'))return;
  c.messages.splice(index,1);saveSafe();if(state.activeChat===chatId)renderChat();else render();
}
async function deleteMessageAttachment(chatId,messageIndex,attachmentIndex){
  const c=state.chats.find(x=>x.id===chatId),m=c?.messages?.[messageIndex],a=m?.attachments?.[attachmentIndex];if(!c||!m||!a)return;
  if(!confirm('فقط این پیوست حذف شود؟ فایل اصلی در مدیریت فایل‌ها باقی می‌ماند.'))return;
  const refId=a.refId||null;
  const name=String(a.name||'');
  if(a.content&&name){
    const escaped=name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    m.text=String(m.text||'').replace(new RegExp('\\n?\\[محتوای فایل '+escaped+'\\]\\n[\\s\\S]*?(?=\\n\\n\\[محتوای فایل |$)','g'),'').trim();
  }
  m.attachments.splice(attachmentIndex,1);
  if(m.image===a.image)m.image=(m.attachments||[]).find(x=>x.image)?.image||null;
  saveSafe();
  if(refId){try{await deleteFileRefOnly(refId)}catch(e){console.warn('Could not remove file reference',e)}}
  renderChat();
}
function beginReply(chatId,index){
  const c=state.chats.find(x=>x.id===chatId),m=c?.messages?.[index];if(!c||!m)return;
  state.replyTo={chatId,messageIndex:index,role:m.role,text:messagePlainText(m).slice(0,5000),attachments:[...(m.attachments||[]).map(a=>({name:a.name,type:a.type,size:a.size,fileId:a.fileId||null,refId:a.refId||null,note:a.note||''})),...((m.image&&!(m.attachments||[]).some(a=>a.image))?[{name:'تصویر پیوست',type:'image/jpeg',fileId:null}]:[])]};
  renderChat();
}
function cancelReply(){state.replyTo=null;renderChat()}
function copyChatCode(id){const c=state.chats.find(x=>x.id===id);if(c)copyTextToClipboard(String(c.chatCode||''),'شناسه گفتگو کپی شد.')}
function normalizeDigits(value){return String(value||'').replace(/[۰-۹]/g,d=>'۰۱۲۳۴۵۶۷۸۹'.indexOf(d)).replace(/[٠-٩]/g,d=>'٠١٢٣٤٥٦٧٨٩'.indexOf(d))}
function callFromAnotherChat(){
  const current=state.chats.find(c=>c.id===state.activeChat);if(!current)return;
  const q=prompt('شناسه گفتگو را وارد کن؛ برای انتخاب یک درخواست مشخص از الگوی شناسه/شماره (۸۲۰۰/۲) یا شناسه پیام (۸۲۰۰/a2 یا ۸۲۰۰/b2) استفاده کن. فقط شناسه یعنی کل گفتگو. می‌توانی به‌جای شناسه، بخشی از عنوان یا متن را هم جست‌وجو کنی:');if(q===null)return;
  const term=normalizeDigits(q.trim()).toLocaleLowerCase();if(!term)return;
  const target=term.match(/^(\d+)\s*(?:\/|[-:#])\s*([ab]?\d+)$/);
  const lookupCode=target?target[1]:term;const exact=state.chats.filter(c=>c.id!==current.id&&String(c.chatCode||'')===lookupCode);
  const matches=exact.length?exact:state.chats.filter(c=>c.id!==current.id&&((c.title||'').toLocaleLowerCase().includes(term)||(c.messages||[]).some(m=>String(m.text||'').toLocaleLowerCase().includes(term))));
  if(!matches.length){alert('گفتگوی مرتبطی پیدا نشد.');return}
  let chosen=matches[0];
  if(matches.length>1){const menu=matches.map((c,i)=>(i+1)+'. '+c.title+' (شناسه '+c.chatCode+'؛ '+(c.messages||[]).length+' پیام)').join('\n');const answer=normalizeDigits(prompt('چند گفتگو پیدا شد؛ شماره موردنظر را وارد کنید:\n'+menu)||'');if(!answer)return;const n=Number(answer);if(!Number.isInteger(n)||n<1||n>matches.length){alert('شماره معتبر نیست.');return}chosen=matches[n-1]}
  const sourceMessages=(chosen.messages||[]).filter(m=>!m.streaming);let requestedTurn=null,requestedMessageCode=null;if(target&&String(chosen.chatCode)===target[1]){if(/^[ab]\d+$/.test(target[2]))requestedMessageCode=target[2];else requestedTurn=Number(target[2])}
  if(!target&&exact.length&&/^\d+$/.test(term)){const answer=normalizeDigits(prompt('شناسه گفتگو پیدا شد. برای کل گفتگو عدد ۰ را وارد کن؛ برای انتخاب یک درخواست، شماره آن را وارد کن (مثلاً ۲).')||'');if(answer==='')return;const n=Number(answer);if(!Number.isInteger(n)||n<0){alert('شماره درخواست معتبر نیست.');return}if(n>0)requestedTurn=n}
  let branchMessages=sourceMessages;
  if(requestedTurn!==null){const userIndex=sourceMessages.findIndex(m=>m.role==='user'&&Number(m.turnNo)===requestedTurn);if(userIndex<0){alert('این شماره درخواست در گفتگوی انتخاب‌شده پیدا نشد.');return}let endIndex=userIndex;const turnCode=sourceMessages[userIndex].turnCode;for(let i=userIndex+1;i<sourceMessages.length;i++){if(sourceMessages[i].role==='user')break;endIndex=i;if(sourceMessages[i].role==='assistant'&&String(sourceMessages[i].turnCode)===String(turnCode))break}branchMessages=sourceMessages.slice(0,endIndex+1)}
  if(requestedMessageCode){const msgIndex=sourceMessages.findIndex(m=>String(m.messageCode||'').toLowerCase()===requestedMessageCode);if(msgIndex<0){alert('شناسه پیام در گفتگوی انتخاب‌شده پیدا نشد. اگر گفتگو قدیمی است، یک بار برنامه را دوباره باز کن تا شناسه‌ها ساخته شوند.');return}branchMessages=sourceMessages.slice(0,sourceMessages[msgIndex].role==='user'?msgIndex:msgIndex+1)}
  const scopeLabel=requestedMessageCode?'پیام '+requestedMessageCode:(requestedTurn!==null?'تا پایان درخواست '+requestedTurn:'کل گفتگو');
  const choice=prompt('گفتگوی «'+chosen.title+'» انتخاب شد ('+scopeLabel+').\n\n۱ = ادامه مستقل / شاخه جدید: تاریخچه تا این نقطه در یک گفتگوی تازه کپی می‌شود؛ می‌توانی سؤال جدید بپرسی یا مسیر بحث را عوض کنی. گفتگوی اصلی دست‌نخورده می‌ماند.\n۲ = فقط استفاده به‌عنوان زمینه در گفتگوی فعلی.\n\nعدد ۱ یا ۲ را وارد کن:');if(choice===null)return;const mode=normalizeDigits(choice.trim());if(mode!=='1'&&mode!=='2'){alert('گزینه معتبر نیست؛ ۱ یا ۲ را وارد کن.');return}
  if(mode==='1'){
    const cloneMessages=branchMessages.map(m=>({...m,attachments:Array.isArray(m.attachments)?m.attachments.map(a=>({...a})):m.attachments,replyTo:m.replyTo?{...m.replyTo}:m.replyTo,branchSourceChatId:chosen.id}));
    const branch={id:uid('chat'),chatCode:makeChatCode(),title:('ادامه: '+(chosen.title||'گفتگوی بدون عنوان')).slice(0,80),providerId:chosen.providerId||current.providerId,operation:chosen.operation||'chat',messages:cloneMessages,createdAt:Date.now(),projectId:current.projectId||'',branchOf:{chatId:chosen.id,chatCode:chosen.chatCode,throughTurn:requestedTurn||null,throughMessage:requestedMessageCode||null,createdAt:Date.now()}};
    state.chats.unshift(branch);if(branch.projectId){const pr=state.projects.find(x=>x.id===branch.projectId);if(pr){pr.chatIds=pr.chatIds||[];if(!pr.chatIds.includes(branch.id))pr.chatIds.unshift(branch.id);saveProjects()}}
    state.activeChat=branch.id;state.view='chat';state.referenceContext=null;state.replyTo=null;state.editingMessageIndex=null;state.draftText='';saveSafe();renderChat();requestAnimationFrame(()=>document.getElementById('prompt')?.focus());return;
  }
  const selectedMessages=requestedMessageCode?sourceMessages.filter(m=>String(m.messageCode||'').toLowerCase()===requestedMessageCode):(requestedTurn===null?sourceMessages:(()=>{const u=sourceMessages.find(m=>m.role==='user'&&Number(m.turnNo)===requestedTurn);if(!u)return [];const idx=sourceMessages.indexOf(u),pair=[u];for(let i=idx+1;i<sourceMessages.length&&sourceMessages[i].role!=='user';i++){pair.push(sourceMessages[i]);if(sourceMessages[i].role==='assistant'&&String(sourceMessages[i].turnCode)===String(u.turnCode))break}return pair})());
  const all=selectedMessages.map(m=>(m.role==='user'?'کاربر':'دستیار')+' [شناسه پیام '+String(m.messageCode||(m.role==='user'?'a':'b')+String(m.turnNo||'—'))+'؛ شماره درخواست '+String(m.turnNo||'—')+']:\n'+messagePlainText(m)).join('\n\n');
  state.referenceContext={chatId:chosen.id,chatCode:chosen.chatCode,title:chosen.title+(requestedMessageCode?' · پیام '+requestedMessageCode:requestedTurn!==null?' · درخواست '+requestedTurn:''),text:all.slice(-18000)};
  renderChat();const promptBox=document.getElementById('prompt');if(promptBox){promptBox.value=(promptBox.value?promptBox.value+'\n\n':'')+'لطفاً بر اساس زمینه ارجاع‌شده پاسخ بده و به سؤال تازه‌ای که در همین پیام می‌نویسم پاسخ بده. اگر پاسخ در متن مرجع نیست، صریحاً بگو؛ ادعا نکن که به تاریخچه دسترسی نداری، چون متن مرجع در همین درخواست آمده است.\n\nسؤال جدید: ';promptBox.focus();promptBox.setSelectionRange(promptBox.value.length,promptBox.value.length)}
}

function renderChat(){const c=state.chats.find(x=>x.id===state.activeChat);if(!c){state.view='chats';return render()}const p=state.providers.find(x=>x.id===c.providerId);const opts=state.providers.filter(x=>x.enabled).map(x=>`<option value="${x.id}" ${x.id===c.providerId?'selected':''}>${esc(x.name)} · ${esc(x.model||'بدون مدل')}</option>`).join('');const busy=state.generatingChat===c.id;const msgs=(c.messages||[]).map((m,idx)=>`<div class="msg ${m.role}"><b>${m.role==='user'?'شما':'دستیار'}</b><div class=\"muted small message-id\">${m.messageCode?'شناسه پیام: '+esc(m.messageCode)+' · شماره درخواست '+esc(m.turnNo||'—') : ''}</div>${m.reviewSuggested?'<div class="status wait" role="status">⚠️ پاسخ غیرمعمول؛ برای بررسی علامت‌گذاری شده است. این به‌تنهایی به معنی خطای API نیست.</div>':''}<div class="message-body" ${m.streaming?'id="assistant-bubble"':''}>${esc(m.text||'')}${m.streaming?'<span id="streaming-indicator" class="muted"> ▍در حال دریافت پاسخ…</span>':''}</div>${m.image&&!(m.attachments||[]).some(a=>a.image)?`<img src="${m.image}" alt="تصویر پیوست">`:''}${(m.attachments||[]).map((a,ai)=>`<div class="attachment-item">${a.image?`<img src="${a.image}" alt="${esc(a.name)}">`:a.video?`<video controls playsinline src="${a.video}" style="width:100%;max-height:45vh"></video><div class="file">🎬 ${esc(a.name)} · ${esc(a.type||'video')}</div>`:`<div class="file">📎 ${esc(a.name)} · ${esc(a.type||'file')}${a.note?' · '+esc(a.note):''}</div>`}<button class="btn danger small" type="button" onclick="deleteMessageAttachment('${c.id}',${idx},${ai})">حذف این پیوست</button></div>`).join('')}${m.file?`<div class="file">📎 ${esc(m.file.name)} · ${esc(m.file.type||'file')}${m.file.note?' · '+esc(m.file.note):''}</div>`:''}${m.outputUrl&&m.outputType==='image-url'?`<img src="${esc(m.outputUrl)}" alt="خروجی تولیدشده">`:''}${m.outputUrl&&m.outputType==='video-url'?`<video controls playsinline src="${esc(m.outputUrl)}" style="width:100%;max-height:60vh"></video><div><a href="${esc(m.outputUrl)}" target="_blank" rel="noopener">بازکردن ویدیو</a></div>`:''}${m.outputUrl&&m.outputType==='file-url'?`<div class="file"><a href="${esc(m.outputUrl)}" target="_blank" rel="noopener">دریافت فایل خروجی</a></div>`:''}${m.role==='user'&&!busy?`<div class="row" style="margin-top:8px"><button class="btn" onclick="editUserMessage(${idx})">ویرایش درخواست</button></div>`:''}<div class="row message-actions" style="margin-top:8px"><button class="btn tiny icon-action" title="کپی پیام" aria-label="کپی پیام" type="button" onclick="copyOneMessage('${c.id}',${idx})">📋 کپی پیام</button><button class="btn tiny icon-action" title="پاسخ به پیام" aria-label="پاسخ به پیام" type="button" onclick="beginReply('${c.id}',${idx})">↩ پاسخ به پیام</button><button class="btn tiny icon-action" title="محتوای انتخاب‌شده" aria-label="محتوای انتخاب‌شده" type="button" onclick="selectMessageContent('${c.id}',${idx})">◎ محتوای انتخاب‌شده</button>${!m.streaming?`<button class="btn danger tiny icon-action" title="حذف پیام" aria-label="حذف پیام" type="button" onclick="deleteOneMessage('${c.id}',${idx})">🗑 حذف پیام</button>`:''}</div>${m.role==='assistant'&&m.error&&!m.streaming?`<div class="row" style="margin-top:8px"><button class="btn primary" onclick="retryFailedTurn(${idx})">↻ تلاش مجدد با همین ارائه‌دهنده</button><span class="muted small">در صورت خطای سرویس، می‌توانید ارائه‌دهنده را هم از فهرست بالا تغییر دهید.</span></div>`:''}${m.role==='assistant'&&!m.streaming&&hasRunnableCode(m.text)?`<div class="row" style="margin-top:8px"><button class="btn primary" onclick="prepareCodeFromMessage(${idx})">انتقال کد به محیط اجرا</button></div>`:''}</div>`).join('');const pr=projectForChat(c);const previews=state.selectedFiles.map((f,i)=>`<div class="file" style="display:flex;align-items:center;gap:8px;justify-content:space-between"><span>${esc(f.name)} · ${(f.size/1024).toFixed(0)} KB</span><button class="btn danger" type="button" onclick="removeSelectedFile(${i})" aria-label="حذف پیوست">×</button></div>`).join('');const editing=state.editingMessageIndex!==null;shell(`<div class="space"><button class="btn" onclick="go('chats')">← گفتگوها</button><div class="row"><button class="btn" onclick="promptAddChatToProject('${c.id}')">افزودن به پروژه</button><button class="btn" onclick="copyCurrentChat('${c.id}')">📋 کپی گفتگو</button><button class="btn" onclick="callFromAnotherChat()">📚 فراخوانی گفتگوی دیگر</button><button class="btn danger" onclick="deleteChat('${c.id}')">حذف گفتگو</button></div></div><div class="card" style="margin-top:12px"><div class="space"><div><h2>${esc(c.title)}</h2><div class="muted">شناسه گفتگو: <b>${esc(c.chatCode||"—")}</b> · <button class="btn tiny" type="button" onclick="copyChatCode('${c.id}')">کپی شناسه</button><div class="muted small">هر پیام شناسه جداگانه دارد: سؤال اول a1 و پاسخ آن b1؛ سؤال دوم a2 و پاسخ آن b2. برای ارجاع، شناسه گفتگو/شماره درخواست (۸۲۰۰/۲) یا شناسه دقیق پیام (۸۲۰۰/a2 یا ۸۲۰۰/b2) را وارد کنید.</div></div><div class="muted">${pr?'پروژه: '+esc(pr.name):'گفتگوی مستقل'}</div></div><div style="min-width:220px"><label>ارائه‌دهنده</label><select onchange="switchProvider('${c.id}',this.value)">${opts}</select></div></div><div class="history-tools"><hr><button class="btn history-expand-btn" type="button" onclick="toggleChatHistory()" aria-expanded="false">گسترش فضای پاسخ</button></div><div id="chat-history">${msgs||'<div class="empty">پیام اول را ارسال کنید.</div>'}</div></div><div class="chatbox"><div class="card">${editing?'<div class="status wait">در حال ویرایش درخواست؛ ارسال، پاسخ‌های بعدی این درخواست را دوباره تولید می‌کند.</div><div class="row" style="margin-top:6px"><button class="btn" onclick="cancelEditMessage()">لغو ویرایش</button></div>':''}<details class="chat-advanced-tools"><summary>نوع درخواست، ابزارهای کدنویسی و پیوست‌ها</summary><div class="chat-advanced-inner"><label for="operation-mode">نوع درخواست</label><select id="operation-mode" ${busy?'disabled':''} onchange="setOperationMode(this.value)">${operationOptions(p,c.operation||'chat')}</select><div id="operation-hint" class="muted small">${operationHint(p,c.operation||'chat')}</div><div class="row coding-prompt-buttons"><button class="btn" type="button" onclick="useCodingPrompt('write')">نوشتن برنامه</button><button class="btn" type="button" onclick="useCodingPrompt('fix')">اصلاح کد</button><button class="btn" type="button" onclick="useCodingPrompt('debug')">بررسی خطا</button><button class="btn" type="button" onclick="useCodingPrompt('explain')">توضیح کد</button><button class="btn" type="button" onclick="useCodingPrompt('run')">روش اجرا</button></div><label for="attach">پیوست فایل (همه قالب‌ها)</label><input id="attach" type="file" multiple accept="*/*" onchange="handleFileSelection(this.files)" ${busy||editing?'disabled':''}><div id="attachment-preview">${previews}</div><div class="muted small">محدودیت ثابت ۲ مگابایتی حذف شده است؛ ظرفیت واقعی به فضای ذخیره‌سازی و حافظه دستگاه و محدودیت‌های API انتخابی بستگی دارد. هنگام ویرایش، پیوست‌های همان درخواست حفظ می‌شوند؛ برای تغییر پیوست، پیام جدید بفرستید.</div></div></details>${state.replyTo?`<div class="status wait reply-context"><b>در پاسخ به:</b> ${esc(state.replyTo.role==='user'?'پیام شما':'پیام دستیار')} · ${esc(state.replyTo.text.slice(0,180))}<button class="btn" type="button" onclick="cancelReply()">لغو پاسخ</button></div>`:''}${state.referenceContext?`<div class="status wait reply-context"><b>گفتگوی مرجع:</b> ${esc(state.referenceContext.title)} · متن گفتگو به درخواست بعدی افزوده می‌شود.<button class="btn" type="button" onclick="state.referenceContext=null;renderChat()">لغو ارجاع</button></div>`:''}${state.selectedContent?`<div class="status wait reply-context"><b>محتوای انتخاب‌شده:</b> ${esc(state.selectedContent.text.slice(0,180))}<button class="btn" type="button" onclick="cancelSelectedContent()">لغو</button></div>`:''}<textarea id="prompt" placeholder="پیام خود را بنویسید..." ${busy?'disabled':''}>${esc(editing?state.draftText:'')}</textarea><div class="row" style="margin-top:8px">${busy?'<button class="btn danger" id="stop-btn" onclick="stopGeneration()">■ توقف پاسخ</button>':`<button class="btn primary" id="send-btn" onclick="sendMessage()">${editing?'ذخیره و تولید دوباره پاسخ':'ارسال'}</button>`}</div></div></div>`);requestAnimationFrame(()=>{const h=document.getElementById('chat-history');if(h)h.scrollTop=h.scrollHeight;const ta=document.getElementById('prompt');if(ta){ta.style.height='auto';ta.style.height=Math.min(ta.scrollHeight,window.innerHeight*0.45)+'px';ta.addEventListener('input',()=>{ta.style.height='auto';ta.style.height=Math.min(ta.scrollHeight,window.innerHeight*0.45)+'px'})}})}
function toggleChatHistory(){const h=document.getElementById('chat-history'),b=document.querySelector('.history-expand-btn');if(!h||!b)return;const expanded=h.classList.toggle('expanded');b.textContent=expanded?'بازگشت به نمایش عادی':'گسترش فضای پاسخ';b.setAttribute('aria-expanded',String(expanded));if(expanded)h.scrollTop=h.scrollHeight}
function editUserMessage(index){const c=state.chats.find(x=>x.id===state.activeChat);if(!c||state.generatingChat===c.id)return;const m=c.messages[index];if(!m||m.role!=='user')return;state.editingMessageIndex=index;state.draftText=m.text||'';state.selectedFiles=[];renderChat();document.getElementById('prompt')?.focus()}
function retryFailedTurn(assistantIndex){const c=state.chats.find(x=>x.id===state.activeChat);if(!c||state.generatingChat===c.id)return;const failed=c.messages[assistantIndex];if(!failed||failed.role!=='assistant'||!failed.error)return;let userIndex=assistantIndex-1;while(userIndex>=0&&c.messages[userIndex].role!=='user')userIndex--;if(userIndex<0){alert('درخواست قبلی برای تلاش مجدد پیدا نشد.');return}const userMessage=c.messages[userIndex];state.editingMessageIndex=userIndex;state.draftText=userMessage.text||'';state.selectedFiles=[];diagLog('retry_clicked',{providerProtocol:state.providers.find(x=>x.id===c.providerId)?.protocol||'unknown',modelConfigured:state.providers.find(x=>x.id===c.providerId)?.model||'',failedTurnIndex:assistantIndex,userTurnIndex:userIndex});renderChat();const prompt=document.getElementById('prompt');if(prompt)prompt.value=state.draftText;sendMessage()}
function cancelEditMessage(){state.editingMessageIndex=null;state.draftText='';renderChat()}
function stopGeneration(){if(state.activeController){state.activeController.abort();const b=document.getElementById('stop-btn');if(b){b.disabled=true;b.textContent='در حال توقف…'}}}
function handleFileSelection(files){const incoming=Array.from(files||[]);const all=[...state.selectedFiles,...incoming];const total=all.reduce((n,f)=>n+(Number(f.size)||0),0);if(total>40*1048576&&!confirm('حجم مجموع فایل‌های انتخاب‌شده حدود '+(total/1048576).toFixed(1)+' مگابایت است. این حجم ممکن است حافظه گوشی یا مرورگر را تحت فشار بگذارد و ذخیره/ارسال ناموفق شود. محدودیت ثابت برنامه وجود ندارد، اما محدودیت واقعی مرورگر و API باقی است. ادامه می‌دهید؟')){const input=document.getElementById('attach');if(input)input.value='';return}if(all.length>PAH103.LIMITS.MAX_CONCURRENT_FILES&&!confirm('بیش از '+PAH103.LIMITS.MAX_CONCURRENT_FILES+' فایل هم‌زمان انتخاب شده است. فقط '+PAH103.LIMITS.MAX_CONCURRENT_FILES+' فایل اول نگه داشته شوند؟')){const input=document.getElementById('attach');if(input)input.value='';return}if(all.length>PAH103.LIMITS.MAX_CONCURRENT_FILES)all.splice(PAH103.LIMITS.MAX_CONCURRENT_FILES);state.selectedFiles=all;renderChat()}
function removeSelectedFile(index){state.selectedFiles.splice(index,1);renderChat()}
function readDataUrl(f){return new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(r.result);r.onerror=no;r.readAsDataURL(f)})}
function readTextFile(f){return new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(String(r.result||''));r.onerror=no;r.readAsText(f)})}
async function sendMessage(){const c=state.chats.find(x=>x.id===state.activeChat);if(!c||state.generatingChat===c.id)return;const p=state.providers.find(x=>x.id===c.providerId),input=document.getElementById('prompt'),text=input.value.trim(),files=[...state.selectedFiles],editingIndex=state.editingMessageIndex,operation=document.getElementById('operation-mode')?.value||'chat';if(editingIndex===null&&!text&&!files.length)return;if(editingIndex!==null&&!text){alert('متن درخواست نمی‌تواند خالی باشد.');return}const sendBtn=document.getElementById('send-btn');if(sendBtn)sendBtn.disabled=true;let bodyText=text,attachments=[];const replyMeta=state.replyTo?{...state.replyTo}:null;const referenceMeta=state.referenceContext?{...state.referenceContext}:null;const selectedMeta=state.selectedContent?{...state.selectedContent}:null;if(selectedMeta)bodyText=(bodyText?bodyText+'\n\n':'')+'[محتوای انتخاب‌شده از پیام '+(selectedMeta.messageCode||'')+']:\n'+selectedMeta.text;if(replyMeta)bodyText=(bodyText?bodyText+'\n\n':'')+'[ارجاع به پیام '+(replyMeta.role==='user'?'کاربر':'دستیار')+' در همین گفتگو]:\n'+replyMeta.text;if(referenceMeta)bodyText=(bodyText?bodyText+'\n\n':'')+'[زمینه از گفتگوی قبلی: '+referenceMeta.title+']\n'+referenceMeta.text;try{if(editingIndex!==null){attachments=(c.messages[editingIndex].attachments||[]);bodyText=text}else{for(const f of files){const a={name:f.name,type:f.type,size:f.size};if(f.type.startsWith('image/'))a.image=await readDataUrl(f);else if(f.type.startsWith('video/'))a.video=await readDataUrl(f);else if(/\.(txt|md|csv|json|xml|html|css|js|py|java|c|cpp|h|sql|yaml|yml|toml|log|sh|bat|ini)$/i.test(f.name)){a.content=await readTextFile(f);bodyText+=(bodyText?'\n\n':'')+'[محتوای فایل '+f.name+']\n'+a.content}else{const cls=PAH103.classifyFile({name:f.name,type:f.type,size:f.size});a.note=cls.note;a.supportLevel=cls.supportLevel;if(cls.canExtract&&typeof PAH104!=='undefined'&&PAH104){try{const ext=await PAH104.extractFileContent(f,{});a.content=ext.text;a.extraction=ext.detail;a.fileStatus='healthy';const summary=extractionSummary(ext.detail);bodyText+=(bodyText?'\n\n':'')+'[محتوای فایل '+f.name+(summary?' — '+summary:'')+']\n'+ext.text}catch(ex){a.fileStatus='incomplete';a.extractionError=String(ex.message||ex);a.note=cls.note+' استخراج ناموفق بود: '+a.extractionError}}else{a.fileStatus='detected-only';}}attachments.push(a)}if(replyMeta?.attachments?.length)attachments.push(...replyMeta.attachments)}}catch(e){if(sendBtn)sendBtn.disabled=false;alert(uiText('خواندن پیوست ناموفق بود.','Could not read the attachment.'));return}if(editingIndex!==null){const old=c.messages[editingIndex];old.text=bodyText;old.editedAt=Date.now();c.messages.splice(editingIndex+1);state.editingMessageIndex=null;state.draftText=''}else{const images=attachments.filter(a=>a.image),turnNo=(c.messages||[]).filter(m=>m.role==='user').reduce((n,m)=>Math.max(n,Number(m.turnNo)||0),0)+1,turnCode=nextNumericId('turn');c.messages.push({role:'user',text:bodyText,attachments,image:images[0]?.image||null,createdAt:Date.now(),turnNo,turnCode,messageCode:'a'+turnNo,replyTo:replyMeta?{chatId:replyMeta.chatId,messageIndex:replyMeta.messageIndex}:null,referenceChatId:referenceMeta?.chatId||null,selectedContentRef:selectedMeta?{chatId:selectedMeta.chatId,messageIndex:selectedMeta.messageIndex,messageCode:selectedMeta.messageCode}:null});state.replyTo=null;state.referenceContext=null;state.selectedContent=null;if(c.title==='گفتگوی جدید'&&text)c.title=text.slice(0,35)}try{await registerChatAttachments(c,c.messages[c.messages.length-1],attachments,files)}catch(e){console.warn('File registry update failed',e)}state.selectedFiles=[];const attachInput=document.getElementById('attach');if(attachInput)attachInput.value='';saveSafe();renderChat();const lastUserTurn=[...(c.messages||[])].reverse().find(m=>m.role==='user'),assistant={role:'assistant',text:'',streaming:true,createdAt:Date.now(),turnNo:lastUserTurn?.turnNo||1,turnCode:lastUserTurn?.turnCode||nextNumericId('turn'),messageCode:'b'+String(lastUserTurn?.turnNo||1)};c.messages.push(assistant);state.activeController=new AbortController();state.generatingChat=c.id;saveSafe();renderChat();diagLog('request_start',{providerProtocol:p?.protocol||'unknown',modelConfigured:p?.model||'',operation,hasImage:attachments.some(a=>!!a.image),imageCount:attachments.filter(a=>!!a.image).length,hasFile:attachments.some(a=>!!a.content),messageCount:contextMessages(c).length});try{const answer=await callProvider(p,c,chunk=>{assistant.text+=chunk;const bubble=document.getElementById('assistant-bubble');if(bubble){bubble.textContent=assistant.text;const indicator=document.getElementById('streaming-indicator');if(indicator)bubble.appendChild(indicator);const history=document.getElementById('chat-history');if(history)history.scrollTop=history.scrollHeight}},state.activeController.signal,operation);if(answer&&typeof answer==='object'){assistant.text=answer.text||uiText('درخواست اجرا شد.','Request completed.');assistant.outputUrl=answer.outputUrl||'';assistant.outputType=answer.outputType||'';assistant.rawResult=answer.rawResult||''}else assistant.text=answer??assistant.text;if(typeof answer!=='object'&&operation==='chat'&&p?.protocol!=='Local Offline Mock'&&state.settings.autoRepair!==false&&looksLikeMixedScriptCorruption(assistant.text)){const originalText=assistant.text;diagLog('mixed_language_response_detected',{providerProtocol:p?.protocol||'unknown',modelConfigured:p?.model||'',responseLength:originalText.length,alienScriptDetected:true});assistant.text=uiText('واژه‌های آمیخته و نویسه‌های نامرتبط تشخیص داده شد؛ در حال تلاش برای بازنویسی فارسی…','Strong signs of mixed or unrelated scripts detected; attempting repair…');updateAssistantBubble(assistant.text);try{let repairedText='';const repaired=await repairPersianResponse(p,c,originalText,state.activeController.signal,chunk=>{repairedText+=chunk;assistant.text=repairedText;updateAssistantBubble(assistant.text)},bodyText);assistant.text=typeof repaired==='string'&&repaired.trim()?repaired:(repairedText.trim()||originalText);diagLog('mixed_language_response_repaired',{providerProtocol:p?.protocol||'unknown',modelConfigured:p?.model||'',responseLength:assistant.text.length,repairSucceeded:assistant.text!==originalText});}catch(repairError){assistant.text=originalText;diagLog('mixed_language_repair_failed',{providerProtocol:p?.protocol||'unknown',modelConfigured:p?.model||'',errorName:repairError?.name||'Error',errorType:classifyStreamError(repairError),errorMessage:String(repairError?.message||repairError).slice(0,200)});}}assistant.streaming=false;if(!assistant.text)assistant.text=uiText('پاسخی دریافت نشد.','No response was received.');assistant.reviewSuggested=isSuspiciousSafetyMarker(assistant.text);if(assistant.reviewSuggested)diagLog('response_flagged_for_review',{reason:'safety_marker_instead_of_answer',providerProtocol:p?.protocol||'unknown',modelConfigured:p?.model||'',responseLength:String(assistant.text||'').length,safetyMarker:diagSafeText(assistant.text),isApiError:false});diagLog('request_complete',{providerProtocol:p?.protocol||'unknown',modelConfigured:p?.model||'',responseLength:String(assistant.text||'').length,streamingUsed:true,safetyMarker:diagSafeText(assistant.text),reviewSuggested:!!assistant.reviewSuggested,hasOutputUrl:!!assistant.outputUrl})}catch(e){assistant.streaming=false;assistant.reviewSuggested=isSuspiciousSafetyMarker(assistant.text);diagLog('request_error',{providerProtocol:p?.protocol||'unknown',modelConfigured:p?.model||'',errorName:e?.name||'Error',errorType:classifyStreamError(e),errorMessage:String(e?.message||e).slice(0,300),partialResponseLength:String(assistant.text||'').length,safetyMarker:diagSafeText(assistant.text),reviewSuggested:!!assistant.reviewSuggested});if(e?.name==='AbortError'){assistant.stopped=true;if(!assistant.text)assistant.text=uiText('تولید پاسخ توسط شما متوقف شد.','Response generation was stopped.');else assistant.text+='\n\n['+uiText('تولید پاسخ متوقف شد','Response generation stopped')+']'}else{assistant.error=true;assistant.text=(assistant.text?assistant.text+'\n\n':'')+uiText('خطا: ','Error: ')+diagnoseError(e)}}finally{state.activeController=null;state.generatingChat=null;saveSafe();if(state.view==='chat'&&state.activeChat===c.id)renderChat()}}
function diagnoseError(e){
 const m=String(e?.message||e||'');const en=state.settings?.language==='en';
 const cases=[
  [/Failed to fetch|NetworkError|Load failed|fetch failed|network request failed/i,'Network or CORS error. Check the API URL, internet connection, and whether the provider allows browser requests.','خطای شبکه یا CORS. نشانی API، اتصال اینترنت و اجازهٔ درخواست از مرورگر را بررسی کنید.'],
  [/\b401\b|unauthorized|invalid api key|invalid_api_key/i,'Authentication failed. Check the API key and authentication settings.','احراز هویت ناموفق بود. کلید API و تنظیمات احراز هویت را بررسی کنید.'],
  [/\b403\b|forbidden|permission denied/i,'The provider denied access. Check account permissions, region restrictions, and API access.','ارائه‌دهنده دسترسی را رد کرد. مجوز حساب، محدودیت منطقه و دسترسی API را بررسی کنید.'],
  [/\b404\b|model.{0,30}(not found|does not exist)|unknown model/i,'Model or endpoint not found. Check the model name and API endpoint.','مدل یا نقطهٔ پایانی پیدا نشد. نام مدل و نشانی API را بررسی کنید.'],
  [/\b429\b|quota|rate.?limit|too many requests|resource_exhausted/i,'Quota or request limit exceeded. Check the provider quota and try again later.','سهمیه یا محدودیت تعداد درخواست‌ها به پایان رسیده است. سهمیهٔ ارائه‌دهنده را بررسی کنید و بعداً دوباره تلاش کنید.'],
  [/\b400\b|invalid_request|bad request|unsupported.{0,20}image|invalid.{0,20}image/i,'The request is invalid. Check the model, parameters, message format, and image format.','درخواست نامعتبر است. مدل، پارامترها، قالب پیام و قالب تصویر را بررسی کنید.'],
  [/\b5\d\d\b|internal server error|service unavailable|bad gateway/i,'The provider service is temporarily unavailable. Try again later.','سرویس ارائه‌دهنده موقتاً در دسترس نیست. بعداً دوباره تلاش کنید.'],
  [/timeout|timed out|time out/i,'The request timed out. Check the connection or increase the timeout if available.','مهلت درخواست به پایان رسید. اتصال را بررسی کنید یا در صورت امکان زمان انتظار را افزایش دهید.'],
  [/indexeddb|storage.*(full|quota)|quota.*storage/i,'Local browser storage failed or is full. Check available storage and browser permissions.','ذخیره‌سازی محلی مرورگر ناموفق بود یا فضای آن کافی نیست. فضای آزاد و مجوزهای مرورگر را بررسی کنید.']
 ];
 for(const [re,enText,faText] of cases)if(re.test(m))return en?enText:faText;
 const clean=m.replace(/\s+/g,' ').trim().slice(0,240);
 if(!clean)return en?'An unexpected error occurred. Please try again.':'خطای پیش‌بینی‌نشده‌ای رخ داد. لطفاً دوباره تلاش کنید.';
 // Keep the main error message localized. Preserve raw technical detail only when it is not written in the opposite UI script.
 const hasPersian=/[\u0600-\u06FF]/.test(clean), hasLatin=/[A-Za-z]/.test(clean);
 if(en){const detail=hasPersian?'':clean;return 'An unexpected error occurred.'+(detail?' Technical details: '+detail:' Please try again or check the diagnostic log.');}
 const detail=hasLatin&&!hasPersian?clean:'';return 'خطای پیش‌بینی‌نشده‌ای رخ داد.'+(detail?' جزئیات فنی: '+detail:' لطفاً دوباره تلاش کنید یا گزارش تشخیصی را بررسی کنید.');
}async function callProvider(p,c,onChunk=()=>{},signal,operation='chat'){if(!p)throw Error('ابتدا یک ارائه‌دهنده انتخاب کنید.');if(operation!=='chat'&&operation!=='vision'&&operation!=='code'&&operation!=='file')return callConfiguredCapability(p,c,operation,onChunk,signal);c={...c,messages:c.messages.filter(m=>!m.streaming)};if(p.protocol==='Local Offline Mock'){const mock=`پاسخ آزمایشی محلی.\nتعداد پیام‌های تاریخچه: ${c.messages.length}\nProvider: ${p.name}\nModel: ${p.model}`;for(let i=0;i<mock.length;i+=8){if(signal?.aborted)throw new DOMException('Aborted','AbortError');onChunk(mock.slice(i,i+8));await new Promise(resolve=>setTimeout(resolve,12))}return mock;}const key=state.credentialSession[p.id];if(!key&&p.auth!=='none')throw Error('کلید API در این مرورگر ذخیره نشده است. از تنظیمات Provider وارد کنید.');if(p.protocol==='OpenAI Compatible'||p.protocol==='Custom REST API')return openAIChat(p,c,key,onChunk,signal);if(p.protocol==='Anthropic Compatible')return anthropicChat(p,c,key,onChunk,signal);if(p.protocol==='Google Gemini Compatible')return geminiChat(p,c,key,onChunk,signal);if(p.protocol==='Generic REST (Configurable)')return genericRestChat(p,c,key,onChunk,signal);throw Error('برای این سرویس، پروتکل یا قالب REST سازگار در تنظیمات وارد نشده است. برای API اختصاصی از Generic REST (Configurable) استفاده کنید.')}
async function callConfiguredCapability(p,c,operation,onChunk=()=>{},signal){
  const cfg=p.capabilityConfigs?.[operation];
  if(p.protocol==='Google Gemini Compatible'&&(operation==='image'||operation==='image-edit')&&(!cfg||!cfg.endpoint||!cfg.requestTemplate))return geminiImageCapability(p,c,operation,onChunk,signal,cfg||{});
  if(!cfg||!cfg.endpoint||!cfg.requestTemplate)throw Error(`برای «${capLabel(operation)}» هنوز پیکربندی اختصاصی ندارید. به تنظیمات Provider بروید و endpoint و قالب JSON را مطابق مستندات رسمی سرویس وارد کنید.`);
  const key=state.credentialSession[p.id];
  if(!key&&p.auth!=='none')throw Error('کلید API در این مرورگر ذخیره نشده است.');
  const pr=projectForChat(c),messages=normalizedMessages(c);
  messages.unshift({role:'system',content:composeSystemInstruction(pr?.instructions||'', [...(c.messages||[])].reverse().find(m=>m.role==='user')?.text||'')});
  const last=[...c.messages].reverse().find(m=>m.role==='user')||{};
  const imageDataUrl=(last.attachments||[]).find(a=>a.image)?.image||last.image||'';
  const videoDataUrl=(last.attachments||[]).find(a=>a.video)?.video||'';
  const textAttachment=(last.attachments||[]).find(a=>a.content)||{};
  const fileText=(last.attachments||[]).filter(a=>a.content).map(a=>a.content).join('\n\n');
  const fileBase64=(imageDataUrl||videoDataUrl).includes(',')?(imageDataUrl||videoDataUrl).split(',').slice(1).join(','):'';
  const values={model:cfg.model||p.model||'',prompt:last.text||'',messages,system:composeSystemInstruction(pr?.instructions||'', [...(c.messages||[])].reverse().find(m=>m.role==='user')?.text||''),imageDataUrl,videoDataUrl,fileText,fileBase64,fileName:textAttachment.name||(last.attachments||[]).find(a=>a.video)?.name||(last.attachments||[]).find(a=>a.image)?.name||'',mimeType:textAttachment.type||(last.attachments||[]).find(a=>a.video)?.type||(last.attachments||[]).find(a=>a.image)?.type||'',stream:false,apiKey:key||'',operation};
  const resolveUrl=(endpoint,vals=values)=>{
    const expanded=String(endpoint||'').replace(/{{(jobId|model|operation)}}/g,(_,k)=>encodeURIComponent(String(vals[k]??'')));
    return /^https?:\/\//i.test(expanded)?expanded:p.baseUrl.replace(/\/$/,'')+'/'+expanded.replace(/^\//,'');
  };
  const makeBody=(template,vals)=>{
    if(!template)return undefined;
    if(template.trim().startsWith('{')||template.trim().startsWith('['))return JSON.stringify(templateObject(template,vals));
    return template.replace(/{{(model|prompt|system|fileText|imageDataUrl|videoDataUrl|fileBase64|fileName|mimeType|apiKey|operation|jobId)}}/g,(_,k)=>String(vals[k]??''));
  };
  const request=async(url,method,body,extraHeaders={})=>{
    const headers=authHeaders(p,key);
    // Browser must generate the multipart boundary itself for FormData.
    if(body instanceof FormData)delete headers['Content-Type'];
    else if(cfg.contentType)headers['Content-Type']=cfg.contentType;
    Object.assign(headers,extraHeaders);
    const r=await fetch(url,{method,headers,body,signal});
    const ct=r.headers.get('content-type')||'';
    if(!r.ok){
      const d=ct.includes('json')?await r.json().catch(()=>({})):await r.text().catch(()=> '');
      throw Error(apiError(r,typeof d==='string'?{message:d}:d));
    }
    if(ct.includes('application/json')||/\+json(?:;|$)/i.test(ct))return {data:await r.json(),contentType:ct};
    if(ct.includes('text/'))return {data:{text:await r.text()},contentType:ct};
    return {blob:await r.blob(),contentType:ct};
  };
  const interpolate=(template,vals=values)=>String(template??'').replace(/{{(model|prompt|system|fileText|imageDataUrl|videoDataUrl|fileBase64|fileName|mimeType|apiKey|operation|jobId)}}/g,(_,k)=>String(vals[k]??''));
  const dataUrlBlob=(dataUrl)=>{
    const m=String(dataUrl||'').match(/^data:([^;,]+)?(;base64)?,([\\s\\S]*)$/);
    if(!m)return null;
    const mime=m[1]||'application/octet-stream';
    if(m[2]){const raw=atob(m[3]);const bytes=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);return new Blob([bytes],{type:mime});}
    return new Blob([decodeURIComponent(m[3])],{type:mime});
  };
  let url=resolveUrl(cfg.endpoint);
  const method=(cfg.method||'POST').toUpperCase();
  let body;
  if(method!=='GET'&&method!=='HEAD'){
    const requestFormat=String(cfg.requestFormat||'json').toLowerCase();
    if(requestFormat==='multipart'||requestFormat==='form-data'||requestFormat==='multipart/form-data'){
      body=new FormData();
      const fields=cfg.formFields&&typeof cfg.formFields==='object'?cfg.formFields:{};
      for(const [name,template] of Object.entries(fields)){
        if(name==='__file' || template===null || template===false)continue;
        const value=typeof template==='string'?interpolate(template):JSON.stringify(template);
        body.append(name,value);
      }
      const fileField=cfg.fileField||'file';
      const fileSource=cfg.fileSource||'image';
      const fileData=fileSource==='video'?videoDataUrl:(fileSource==='image'?imageDataUrl:(fileSource==='either'?(imageDataUrl||videoDataUrl):''));
      const fileBlob=dataUrlBlob(fileData);
      if(fileBlob)body.append(fileField,fileBlob,values.fileName||`upload.${fileSource==='video'?'mp4':'png'}`);
      else if(cfg.requireFile)throw Error(`برای این عملیات باید فایل در فیلد «${fileField}» پیوست شود.`);
    } else if(requestFormat==='raw'){
      body=interpolate(cfg.requestTemplate||'');
    } else {
      body=makeBody(cfg.requestTemplate,values);
    }
  }
  if(method==='GET'&&cfg.queryTemplate){
    const q=cfg.queryTemplate.replace(/{{(model|prompt|apiKey|operation|jobId|fileName)}}/g,(_,k)=>encodeURIComponent(String(values[k]??''))); 
    url+=(url.includes('?')?'&':'?')+q;
  }
  let result=await request(url,method,body);
  if(result.blob){
    const objectUrl=URL.createObjectURL(result.blob);
    return {text:'فایل خروجی از API دریافت شد.',outputUrl:objectUrl,outputType:cfg.outputType||'file-url'};
  }
  let data=result.data;
  let directResult;
  // Optional polling workflow for APIs that return a job/task ID first (commonly video generation).
  if(cfg.jobIdPath){
    const jobId=pathValue(data,cfg.jobIdPath);
    if(jobId==null||jobId==='')throw Error(`پاسخ API شناسه کار را در مسیر «${cfg.jobIdPath}» نداشت. مسیر jobIdPath را بررسی کنید.`);
    if(!cfg.statusEndpoint)throw Error('برای این API، jobIdPath تنظیم شده اما statusEndpoint خالی است.');
    const statusUrl=resolveUrl(cfg.statusEndpoint,{...values,jobId:String(jobId)});
    const statusMethod=String(cfg.statusMethod||'GET').toUpperCase();
    const completed=String(cfg.completedValues||'completed,succeeded,success,done').split(',').map(x=>x.trim().toLowerCase()).filter(Boolean);
    const failed=String(cfg.failedValues||'failed,error,cancelled,canceled').split(',').map(x=>x.trim().toLowerCase()).filter(Boolean);
    const maxPolls=Math.min(300,Math.max(1,Number(cfg.maxPolls)||90));
    const interval=Math.min(60000,Math.max(1000,Number(cfg.pollIntervalMs)||3000));
    let finished=false;
    for(let i=0;i<maxPolls;i++){
      if(signal?.aborted)throw new DOMException('Aborted','AbortError');
      await new Promise((resolve,reject)=>{
        const timer=setTimeout(resolve,interval);
        if(signal)signal.addEventListener('abort',()=>{clearTimeout(timer);reject(new DOMException('Aborted','AbortError'))},{once:true});
      });
      const poll=await request(statusUrl,statusMethod,undefined);
      if(poll.blob){result=poll;finished=true;break}
      const st=pathValue(poll.data,cfg.statusPath||'status');
      const status=String(st??'').toLowerCase();
      if(failed.includes(status))throw Error(`تولید در سرویس ناموفق شد. وضعیت کار: ${st}`);
      if(completed.includes(status)){
        data=poll.data;
        if(cfg.resultPath){
          const extracted=pathValue(data,cfg.resultPath);
          if(extracted==null)throw Error(`کار کامل شد، اما نتیجه در مسیر «${cfg.resultPath}» پیدا نشد.`);
          if(typeof extracted==='string')directResult=extracted;
          data=extracted;
        }
        finished=true;break;
      }
      onChunk(`در حال انجام ${capLabel(operation)}… (${i+1}/${maxPolls})`);
    }
    if(!finished)throw Error('زمان انتظار برای تکمیل کار API به پایان رسید. اگر سرویس هنوز مشغول است، maxPolls را افزایش دهید.');
    if(result.blob){
      const objectUrl=URL.createObjectURL(result.blob);
      return {text:'فایل خروجی از API دریافت شد.',outputUrl:objectUrl,outputType:cfg.outputType||'file-url'};
    }
  }
  let out=directResult!==undefined?directResult:pathValue(data,cfg.responsePath||'');
  if(out==null)out=data?.url||data?.output?.url||data?.data?.[0]?.url||data?.text||data?.message||'';
  let outputUrl='';
  if(out&&typeof out==='object'){
    if(typeof out.url==='string')out=out.url;
    else if(typeof out.image_url==='string')out=out.image_url;
    else if(typeof out.video_url==='string')out=out.video_url;
    else if(typeof out.b64_json==='string')out=out.b64_json;
    else if(typeof out.base64==='string')out=out.base64;
    else if(typeof out.bytesBase64Encoded==='string')out=out.bytesBase64Encoded;
    else if(typeof out.data==='string')out=out.data;
  }
  if(typeof out==='string'&&/^https?:\/\//i.test(out))outputUrl=out;
  else if(typeof out==='string'&&out.startsWith('data:'))outputUrl=out;
  else if(typeof out==='string'&&cfg.responseEncoding==='base64'){
    const mime=cfg.mimeType||({'image-url':'image/png','video-url':'video/mp4','file-url':'application/octet-stream'}[cfg.outputType]||'application/octet-stream');
    outputUrl=`data:${mime};base64,${out}`;
  } else if(typeof out==='string'&&cfg.outputType&&cfg.outputType.endsWith('-url'))outputUrl=out;
  const text=typeof out==='string'&&!outputUrl?out:(cfg.successMessage||`درخواست ${capLabel(operation)} به API ارسال شد.`);
  if(text)onChunk(text);
  return {text,outputUrl,outputType:cfg.outputType||'',rawResult:JSON.stringify(data).slice(0,5000)};
}
async function geminiImageCapability(p,c,operation,onChunk=()=>{},signal,cfg={}){
  const key=state.credentialSession[p.id];
  if(!key&&p.auth!=='none')throw Error('کلید API در این مرورگر ذخیره نشده است.');
  const last=[...(c.messages||[])].reverse().find(m=>m.role==='user')||{};
  const prompt=String(last.text||'').trim();
  if(!prompt)throw Error('برای تولید تصویر، ابتدا توضیح تصویر را در کادر پیام بنویسید.');
  const image=(last.attachments||[]).find(a=>a.image)?.image||last.image||'';
  if(operation==='image-edit'&&!image)throw Error('برای ویرایش تصویر، ابتدا تصویر موردنظر را به پیام پیوست کنید.');
  const model=String(cfg.model||'gemini-3.1-flash-image').replace(/^models\//,'');
  let base=String(p.baseUrl||'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/,'');
  if(/generativelanguage\.googleapis\.com\/v1beta$/i.test(base))base=base.replace(/\/v1beta$/i,'/v1');
  const url=base+'/models/'+encodeURIComponent(model)+':generateContent';
  const parts=[{text:prompt}];
  if(image){const m=image.match(/^data:([^;]+);base64,(.*)$/s);if(!m)throw Error('فرمت تصویر پیوست‌شده معتبر نیست.');parts.push({inlineData:{mimeType:m[1]||'image/jpeg',data:m[2]}})}
  const headers={'Content-Type':'application/json',...(p.auth==='x-goog-api-key'&&key?{'x-goog-api-key':key}:{}),...(p.auth==='custom'&&key?{[p.customHeader||'Authorization']:key}:{}),...(p.customHeaders||{})};
  const authUrl=p.auth==='x-goog-api-key'?url:url+(url.includes('?')?'&':'?')+'key='+encodeURIComponent(key||'');
  const response=await fetch(authUrl,{method:'POST',headers,signal,body:JSON.stringify({contents:[{role:'user',parts}],generationConfig:{responseModalities:['TEXT','IMAGE']}})});
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw Error(apiError(response,data));
  const outputParts=(data?.candidates||[]).flatMap(x=>x?.content?.parts||[]);
  const text=outputParts.filter(x=>x.text).map(x=>x.text).join('\n').trim();
  const img=outputParts.find(x=>x.inlineData?.data||x.inline_data?.data);
  const imageData=img?.inlineData||img?.inline_data;
  if(!imageData?.data){if(text){onChunk(text);throw Error('مدل پاسخ متنی داد اما تصویر تولیدشده‌ای در پاسخ نبود. متن پاسخ: '+text)}throw Error('پاسخ Gemini دریافت شد، اما داده تصویر در پاسخ وجود نداشت. مدل انتخابی باید از تولید تصویر پشتیبانی کند.');}
  if(text)onChunk(text);
  const mime=imageData.mimeType||imageData.mime_type||'image/png';
  return {text:text||'تصویر با موفقیت تولید شد.',outputUrl:`data:${mime};base64,${imageData.data}`,outputType:'image-url',rawResult:JSON.stringify(data).slice(0,5000)};
}
function authHeaders(p,key){const h={'Content-Type':'application/json'};if(p.auth==='bearer'&&key)h.Authorization='Bearer '+key;else if(p.auth==='x-api-key'&&key)h['x-api-key']=key;else if(p.auth==='custom'&&key)h[p.customHeader||'Authorization']=key;else if(p.auth==='x-goog-api-key'&&key)h['x-goog-api-key']=key;try{Object.entries(p.customHeaders||{}).forEach(([k,v])=>h[k]=String(v).replaceAll('{{apiKey}}',key||''))}catch{}return h}
function openAIContent(m){const parts=[];if(m.text)parts.push({type:'text',text:m.text});const imgs=[...(m.attachments||[]).filter(a=>a.image).map(a=>a.image),...(m.image&&!(m.attachments||[]).some(a=>a.image)?[m.image]:[])];for(const image of imgs)parts.push({type:'image_url',image_url:{url:image}});return parts.length?parts:(m.file?.content||'')}
function contextMessages(c){return (c?.messages||[]).filter(m=>!m.streaming&&!(m.role==='assistant'&&(m.error||m.stopped)))}
function normalizedMessages(c){return contextMessages(c).map(m=>({role:m.role,content:openAIContent(m)}))}
function pathValue(obj,path){if(!path)return obj;return path.split('.').reduce((v,k)=>v==null?undefined:(Array.isArray(v)?v[Number(k)]:v[k]),obj)}
function getResponseText(data,path){let out=pathValue(data,path);if(out==null)out=data?.choices?.[0]?.message?.content??data?.content?.map?.(x=>x.text||'').join('\n')??data?.candidates?.[0]?.content?.parts?.map?.(x=>x.text||'').join('\n');if(Array.isArray(out))return out.map(x=>typeof x==='string'?x:x.text||JSON.stringify(x)).join('\n');if(typeof out==='string')return out;return JSON.stringify(out??data)}
function contentToText(v){if(typeof v==='string')return v;if(Array.isArray(v))return v.map(x=>typeof x==='string'?x:(x?.text||x?.content||'')).join('');if(v&&typeof v==='object')return v.text||v.content||v.delta?.text||'';return ''}
async function readSSE(r,onChunk,extract,options={}){
 if(!r.body||!r.body.getReader)throw Error('مرورگر این پاسخ جریانی را پشتیبانی نمی‌کند.');
 const reader=r.body.getReader(),decoder=new TextDecoder();const streamTimeoutMs=(options&&options.timeoutMs)||120000;let streamTimer=null;const armStreamTimeout=()=>{clearTimeout(streamTimer);streamTimer=setTimeout(()=>{try{reader.cancel()}catch{}},streamTimeoutMs)};let buffer='',full='',eventData=[],eventCount=0,textEventCount=0,actualModel='',requestId=String(r.headers.get('x-request-id')||r.headers.get('request-id')||r.headers.get('cf-ray')||''),finishReason='',responseKeys=[],streamApiError=null;
 const safeErrorCategory=(er)=>{const code=String(er?.code??er?.status??'');const msg=String(er?.message||'');if(/(?:^|\D)502(?:\D|$)|bad gateway|upstream/i.test(code+' '+msg))return 'upstream_502';if(/(?:^|\D)503(?:\D|$)|overload|unavailable/i.test(code+' '+msg))return 'upstream_unavailable';if(/(?:^|\D)429(?:\D|$)|rate.?limit|quota/i.test(code+' '+msg))return 'rate_limit_or_quota';if(/(?:^|\D)401(?:\D|$)|unauthori[sz]ed/i.test(code+' '+msg))return 'authentication';if(/(?:^|\D)403(?:\D|$)|forbidden/i.test(code+' '+msg))return 'permission';if(/(?:^|\D)400(?:\D|$)|invalid request/i.test(code+' '+msg))return 'invalid_request';return 'provider_stream_error'};
 const consume=()=>{
  if(!eventData.length)return;const data=eventData.join('\n').trim();eventData=[];if(!data||data==='[DONE]')return;eventCount++;
  try{
   const obj=JSON.parse(data);
   if(obj.model)actualModel=String(obj.model).slice(0,160);if(obj.id)requestId=String(obj.id).slice(0,160);if(!responseKeys.length&&obj&&typeof obj==='object')responseKeys=Object.keys(obj).slice(0,30);
   const choice=obj?.choices?.[0];const er=(obj.error&&typeof obj.error==='object'?obj.error:(choice?.error&&typeof choice.error==='object'?choice.error:null));
   if(er||typeof obj.error==='string'){
    const raw=er||{message:obj.error};const category=safeErrorCategory(raw);streamApiError={type:String(raw.type||raw.name||'').slice(0,80),code:String(raw.code??'').slice(0,100),status:String(raw.status??'').slice(0,30),category};
    diagLog('stream_api_error',{httpStatus:r.status,actualModel,requestId,errorType:streamApiError.type||category,errorCode:streamApiError.code,errorStatus:streamApiError.status,errorCategory:category,partialResponseLength:full.length,eventCount,textEventCount,hasPartialResponse:!!full});
    return;
   }
   if(choice?.finish_reason)finishReason=String(choice.finish_reason);
   const piece=contentToText(extract(obj));if(piece){textEventCount++;full+=piece;onChunk(piece)}
  }catch(err){if(err instanceof SyntaxError)diagLog('stream_event_parse_issue',{message:'رویداد جریانی JSON قابل‌خواندن نبود'});else throw err}
 };
 try{
  while(true){armStreamTimeout();const {value,done}=await reader.read();buffer+=decoder.decode(value||new Uint8Array(),{stream:!done});const lines=buffer.split(/\r?\n/);buffer=lines.pop()||'';for(const line of lines){if(line===''){consume();continue}if(line.startsWith('data:'))eventData.push(line.slice(5).replace(/^ /,''))}if(done)break}
  if(buffer.startsWith('data:'))eventData.push(buffer.slice(5).replace(/^ /,''));else if(buffer.trim())diagLog('stream_incomplete_trailing_buffer',{partialLength:buffer.length,eventCount:eventCount,textEventCount:textEventCount,finishReason:finishReason});consume();
 }catch(e){diagLog('stream_read_error',{httpStatus:r.status,actualModel,requestId,errorName:e?.name||'Error',errorType:classifyStreamError(e),partialResponseLength:full.length,eventCount,textEventCount,finishReason,hasPartialResponse:!!full});try{await reader.cancel()}catch{}throw e}
 finally{clearTimeout(streamTimer);try{reader.releaseLock()}catch{}}
 if(!full&&eventCount===0)diagLog('stream_empty_response',{httpStatus:r.status,actualModel:actualModel,requestId:requestId,finishReason:finishReason});diagLog('stream_summary',{httpStatus:r.status,contentType:r.headers.get('content-type')||'',eventCount,textEventCount,actualModel,requestId,finishReason,responseKeys,responseLength:full.length,safetyMarker:diagSafeText(full),streamError:!!streamApiError});
 if(streamApiError){const detail=[...new Set([streamApiError.code,streamApiError.status,streamApiError.type].filter(Boolean))].join(' / ');const categoryText=streamApiError.category==='upstream_502'?'؛ خطای موقت در درگاه/سرور بالادستی (502) محتمل است':streamApiError.category==='upstream_unavailable'?'؛ سرویس بالادستی موقتاً در دسترس نیست':streamApiError.category==='rate_limit_or_quota'?'؛ محدودیت درخواست یا سهمیه محتمل است':'';const err=Error('خطای API در جریان پاسخ'+(detail?' ('+detail+')':'')+categoryText+(full?'؛ بخشی از پاسخ پیش از خطا دریافت شد و پاسخ ناقص موفق محسوب نمی‌شود.':'؛ پاسخ متنی دریافت نشد.')+' جزئیات امن در گزارش تشخیصی محلی ثبت شد.');err.name='StreamAPIError';err.partialResponseLength=full.length;err.streamApiError=streamApiError;throw err;}
 return full
}
async function openAIChat(p,c,key,onChunk=()=>{},signal){const url=p.baseUrl.replace(/\/$/,'')+(p.endpoint||'/chat/completions');const messages=[];const pr=projectForChat(c);messages.push({role:'system',content:composeSystemInstruction(pr?.instructions||'', [...(c.messages||[])].reverse().find(m=>m.role==='user')?.text||'')});messages.push(...normalizedMessages(c).filter(m=>m.role!=='assistant'||m.content));const headers=authHeaders(p,key);let r=await fetch(url,{method:'POST',headers,body:JSON.stringify({model:p.model,messages,stream:true}),signal});const ct=r.headers.get('content-type')||'';diagLog('http_response',{providerProtocol:p.protocol,modelConfigured:p.model,httpStatus:r.status,contentType:ct,requestId:r.headers.get('x-request-id')||r.headers.get('request-id')||'',streamRequested:true});if(!r.ok){const data=await r.json().catch(()=>({}));diagLog('api_error_payload',{httpStatus:r.status,errorType:data?.error?.type||data?.error?.code||'',errorCode:data?.error?.code||'',topLevelKeys:Object.keys(data||{}).slice(0,30),messagePresent:!!(data?.error?.message||data?.message)});throw Error(apiError(r,data))}if(ct.includes('text/event-stream')){const streamed=await readSSE(r,onChunk,o=>{const ch=o?.choices?.[0]||{};return contentToText(ch?.delta?.content??ch?.message?.content??ch?.text??o?.output_text??o?.content)});if(streamed)return streamed;throw Error('اتصال جریانی پایان یافت، اما هیچ بخش متنی قابل‌نمایشی از API دریافت نشد. ممکن است قالب Streaming ارائه‌دهنده متفاوت باشد یا مدل/درخواست پاسخ متنی نداده باشد. برای جلوگیری از هزینه تکراری، درخواست خودکار دوباره ارسال نشد.')}const data=await r.json().catch(()=>({}));const text=getResponseText(data,p.responsePath||'choices.0.message.content');diagLog('json_response_summary',{httpStatus:r.status,actualModel:data?.model||data?.model_id||'',requestId:data?.id||r.headers.get('x-request-id')||'',topLevelKeys:Object.keys(data||{}).slice(0,30),choiceKeys:Object.keys(data?.choices?.[0]||{}).slice(0,30),messageKeys:Object.keys(data?.choices?.[0]?.message||{}).slice(0,30),responseLength:String(text||'').length,safetyMarker:diagSafeText(text)});onChunk(text);return text}
function apiError(r,d){const msg=d?.error?.message||d?.message||d?.detail||'',en=state.settings?.language==='en';if(r.status===401||r.status===403)return (en?'Authentication failed: the API key may be invalid or lacks permission. ':'خطای احراز هویت: ممکن است کلید API نامعتبر باشد یا مجوز دسترسی نداشته باشد. ')+msg;if(r.status===402)return (en?'Payment required (402): this provider may require credits or a paid plan; a model name alone does not guarantee free access. ':'نیاز به پرداخت (۴۰۲): ممکن است این ارائه‌دهنده به اعتبار یا طرح پولی نیاز داشته باشد؛ نام مدل به‌تنهایی دسترسی رایگان را تضمین نمی‌کند. ')+msg;if(r.status===404)return (en?'Model not found or invalid endpoint: check the model name, base URL, and endpoint. ':'مدل پیدا نشد یا اندپوینت نامعتبر است: نام مدل، نشانی پایه و اندپوینت را بررسی کنید. ')+msg;if(r.status===429)return (en?'Quota exceeded or rate limit reached: wait and try again, or check the provider quota. ':'سهمیه یا محدودیت درخواست به پایان رسیده است: کمی صبر کنید و دوباره تلاش کنید یا سهمیه ارائه‌دهنده را بررسی کنید. ')+msg;if(r.status===400)return (en?'Invalid request: check the model, parameters, and image format. ':'درخواست نامعتبر است: مدل، پارامترها و قالب تصویر را بررسی کنید. ')+msg;if(r.status>=500)return (en?'Provider server error ('+r.status+'). ':'خطای سرور ارائه‌دهنده ('+r.status+'). ')+msg;return (en?'API error ('+r.status+'). ':'خطای API ('+r.status+'). ')+msg}
async function anthropicChat(p,c,key,onChunk=()=>{},signal){const endpoint=p.endpoint&&p.endpoint!=='/chat/completions'?p.endpoint:'/v1/messages';const url=p.baseUrl.replace(/\/$/,'')+endpoint;const pr=projectForChat(c),messages=contextMessages(c).filter(m=>m.role!=='system').map(m=>({role:m.role,content:[...(m.text?[{type:'text',text:m.text}]:[]),...(m.attachments||[]).filter(a=>a.image).map(a=>({type:'image',source:{type:'base64',media_type:a.type||'image/jpeg',data:a.image.split(',')[1]||''}})),...(!m.attachments?.length&&m.image?[{type:'image',source:{type:'base64',media_type:m.image.match(/^data:([^;]+)/)?.[1]||'image/jpeg',data:m.image.split(',')[1]||''}}]:[])]}));const body={model:p.model,max_tokens:1024,messages,stream:true};body.system=composeSystemInstruction(pr?.instructions||'', [...(c.messages||[])].reverse().find(m=>m.role==='user')?.text||'');const h={...authHeaders({...p,auth:'none'},key),'x-api-key':key||'','anthropic-version':'2023-06-01'};const r=await fetch(url,{method:'POST',headers:h,body:JSON.stringify(body),signal});if(!r.ok){const d=await r.json().catch(()=>({}));throw Error(apiError(r,d))}if((r.headers.get('content-type')||'').includes('text/event-stream')){const text=await readSSE(r,onChunk,o=>o?.type==='content_block_delta'&&o?.delta?.type==='text_delta'?contentToText(o.delta.text):'');if(text)return text;throw Error('پاسخ SSE از Anthropic دریافت شد اما رویداد متنی قابل استخراج نبود. قالب رویداد یا پشتیبانی مدل را بررسی کنید؛ برای جلوگیری از هزینه تکراری، درخواست دوباره ارسال نشد.')}const d=await r.json().catch(()=>({}));const text=getResponseText(d,p.responsePath||'content');onChunk(text);return text}
async function geminiChat(p,c,key,onChunk=()=>{},signal){const modelName=String(p.model||'').replace(/^models\//,'');if(!modelName)throw Error('نام مدل Gemini وارد نشده است.');const model=encodeURIComponent(modelName);const base=p.baseUrl.replace(/\/$/,'');const configured=p.endpoint&&p.endpoint!=='/chat/completions';let endpoint=configured?p.endpoint:`/models/${model}:streamGenerateContent`;let url=base+endpoint;if(!configured)url+=(url.includes('?')?'&':'?')+'alt=sse';if(p.auth!=='x-goog-api-key')url+=(url.includes('?')?'&':'?')+'key='+encodeURIComponent(key||'');const pr=projectForChat(c);const contents=contextMessages(c).map(m=>({role:m.role==='assistant'?'model':'user',parts:[...(m.text?[{text:m.text}]:[]),...(m.attachments||[]).filter(a=>a.image).map(a=>({inline_data:{mime_type:a.type||'image/jpeg',data:a.image.split(',')[1]||''}})),...(!m.attachments?.length&&m.image?[{inline_data:{mime_type:m.image.match(/^data:([^;]+)/)?.[1]||'image/jpeg',data:m.image.split(',')[1]||''}}]:[])]}));const body={contents};body.system_instruction={parts:[{text:composeSystemInstruction(pr?.instructions||'', [...(c.messages||[])].reverse().find(m=>m.role==='user')?.text||'')}]};const headers={'Content-Type':'application/json',...(p.auth==='x-goog-api-key'&&key?{'x-goog-api-key':key}:{})};try{Object.assign(headers,p.customHeaders||{})}catch{}const r=await fetch(url,{method:'POST',headers,body:JSON.stringify(body),signal});if(!r.ok){const d=await r.json().catch(()=>({}));throw Error(apiError(r,d))}if((r.headers.get('content-type')||'').includes('text/event-stream')){const text=await readSSE(r,onChunk,o=>contentToText(o?.candidates?.[0]?.content?.parts?.map(x=>x.text||'').join('')||o?.text||''));if(text)return text;throw Error('پاسخ SSE از Gemini دریافت شد اما بخش متنی قابل استخراج نبود. مسیر endpoint، قالب رویداد و پشتیبانی مدل را بررسی کنید؛ برای جلوگیری از هزینه تکراری، درخواست دوباره ارسال نشد.')}const d=await r.json().catch(()=>({}));const text=getResponseText(d,p.responsePath||'candidates.0.content.parts');onChunk(text);return text}
function templateObject(template,values){let raw=template;for(const [k,v] of Object.entries(values))raw=raw.replaceAll('{{'+k+'}}',JSON.stringify(v));return JSON.parse(raw)}
async function genericRestChat(p,c,key,onChunk=()=>{},signal){if(!p.requestTemplate)throw Error('برای Generic REST باید قالب JSON درخواست را وارد کنید.');const pr=projectForChat(c);const messages=normalizedMessages(c);messages.unshift({role:'system',content:composeSystemInstruction(pr?.instructions||'', [...(c.messages||[])].reverse().find(m=>m.role==='user')?.text||'')});const last=c.messages[c.messages.length-1]||{};const fileText=contextMessages(c).map(m=>m.file?.content||'').filter(Boolean).join('\n\n');const lastImage=(last.attachments||[]).find(a=>a.image)?.image||last.image||'';const lastVideo=(last.attachments||[]).find(a=>a.video)?.video||'';const body=templateObject(p.requestTemplate,{model:p.model,messages,prompt:last.text||'',system:composeSystemInstruction(pr?.instructions||'', [...(c.messages||[])].reverse().find(m=>m.role==='user')?.text||''),imageDataUrl:lastImage,videoDataUrl:lastVideo,fileText,stream:true,apiKey:key||'',operation:'chat'});const url=p.baseUrl.replace(/\/$/,'')+(p.endpoint||'');const r=await fetch(url,{method:'POST',headers:authHeaders(p,key),body:JSON.stringify(body),signal});if(!r.ok){const d=await r.json().catch(()=>({}));throw Error(apiError(r,d))}const ct=r.headers.get('content-type')||'';if(ct.includes('text/event-stream')){const streamed=await readSSE(r,onChunk,o=>{const v=pathValue(o,p.streamingPath||p.responsePath||'choices.0.delta.content');if(typeof v==='string')return v;if(Array.isArray(v))return v.map(x=>typeof x==='string'?x:x?.text||'').join('');return v?.text||v?.delta?.text||''});if(streamed)return streamed;throw Error('پاسخ جریانی Generic REST دریافت شد، اما متن قابل استخراج نبود. مسیر Streaming را در تنظیمات بررسی کنید.')}const d=await r.json().catch(()=>({}));const text=getResponseText(d,p.responsePath);onChunk(text);return text}
function renderProviders(){const list=state.providers.map(p=>`<div class="card"><div class="space"><div><h3 class="user-content">${esc(p.name)}</h3><div class="muted user-content">${esc(normalizeProtocol(p.protocol))} · مدل: ${esc(p.model||'—')}</div><div class="row">${(p.caps||[]).map(x=>`<span class="chip">${esc(x)}</span>`).join('')}</div><div class="muted small">${esc(state.settings?.language==='en'?translateUiMessage(p.lastError||''):(p.lastError||''))}</div></div><span class="status ${p.status==='Connected'?'ok':p.status?.includes('Failed')||p.status?.includes('Error')?'bad':p.status==='Testing'?'wait':''}">${esc(p.status||'Not Tested')}</span></div><hr><div class="row"><button class="btn" onclick="editProvider('${p.id}')">ویرایش</button><button class="btn" onclick="testProvider('${p.id}')">تست اتصال</button><button class="btn" onclick="fetchModels('${p.id}')">دریافت مدل‌ها</button><button class="btn danger" onclick="deleteProvider('${p.id}')">حذف</button></div></div>`).join('');shell(`<div class="space"><div><h2>ارائه‌دهندگان API</h2><div class="muted">OpenRouter را با پروتکل OpenAI Compatible تنظیم کنید.</div></div><button class="btn primary" onclick="addProvider()">+ افزودن Provider</button></div><div class="card"><h3>پشتیبان‌گیری و بازیابی کامل</h3><p>این پشتیبان شامل Providerها، تنظیمات و کلیدهای API (در حالت کامل)، تاریخچه گفتگوها، پروژه‌ها، دستورالعمل هر پروژه، پیوند گفتگوها به پروژه‌ها و فهرست فایل‌های پروژه است. تصاویر و پیوست‌هایی که در تاریخچه گفتگو ذخیره شده‌اند نیز ممکن است حجم فایل را زیاد کنند.</p><p class="muted">برای انتقال کامل اطلاعات همراه کلیدها، از فایل رمزگذاری‌شده استفاده کن. متن پشتیبان و فایل بدون کلید، کلیدهای API را در خود ندارند.</p><label for="backup-password">رمز عبور فایل پشتیبان کامل (حداقل ۸ نویسه)</label><input id="backup-password" type="password" autocomplete="new-password" placeholder="رمز عبور دلخواه را وارد کن"><div class="row" style="margin-top:8px"><button class="btn primary" onclick="downloadProviderBackup(true)">دانلود پشتیبان کامل رمزگذاری‌شده</button><button class="btn" onclick="downloadProviderBackup(false)">دانلود پشتیبان بدون کلید</button><button class="btn" onclick="showProviderBackupText()">ساخت متن پشتیبان بدون کلید</button></div><hr><label for="backup-file">بازیابی از فایل پشتیبان JSON</label><input id="backup-file" type="file" accept=".json,application/json"><label for="backup-text">یا متن پشتیبان را اینجا جای‌گذاری کن</label><textarea id="backup-text" rows="5" dir="ltr" placeholder="متن JSON پشتیبان را اینجا جای‌گذاری کن"></textarea><label for="restore-password">رمز عبور فایل رمزگذاری‌شده</label><input id="restore-password" type="password" autocomplete="current-password" placeholder="رمز عبور زمان ساخت پشتیبان"><div class="row" style="margin-top:8px"><button class="btn primary" onclick="restoreProviderBackupFromFile()">بازیابی از فایل</button><button class="btn" onclick="restoreProviderBackupFromText()">بازیابی از متن</button></div><p class="muted small">هشدار: بازیابی، Providerها، گفتگوها و پروژه‌های فعلی را با اطلاعات پشتیبان جایگزین می‌کند. پیش از بازیابی، از وضعیت فعلی نیز پشتیبان بگیر. پشتیبان رمزگذاری‌شده را بدون رمز عبور نمی‌توان بازیابی کرد. فایل پشتیبان را خارج از داده‌های مرورگر و در محل امن نگه دار.</p></div>${list}`)}
function providerBackupPayload(includeKeys){return {format:'PersonalAIHubBackup',version:3,createdAt:new Date().toISOString(),includesApiKeys:!!includeKeys,providers:state.providers,chats:state.chats,projects:state.projects,idCounters:state.idCounters,appSettings:state.settings,credentials:includeKeys?state.credentialSession:{},files:(state.filesCache||[]).map(function(f){var r={};Object.keys(f).forEach(function(k){if(k!=='blob')r[k]=f[k]});return r}),fileRefs:state.fileRefsCache||[],schemaVersion:2}}
function downloadBlob(name,content,type='application/json'){const blob=new Blob([content],{type}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1500)}
function b64(bytes){let s='';for(let i=0;i<bytes.length;i++)s+=String.fromCharCode(bytes[i]);return btoa(s)}
function unb64(s){const raw=atob(s),out=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)out[i]=raw.charCodeAt(i);return out}
async function encryptBackup(payload,password){const enc=new TextEncoder(),salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12)),material=await crypto.subtle.importKey('raw',enc.encode(password),'PBKDF2',false,['deriveKey']),key=await crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:250000,hash:'SHA-256'},material,{name:'AES-GCM',length:256},false,['encrypt']),cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,enc.encode(JSON.stringify(payload)));return {format:'PersonalAIHubEncryptedBackup',version:2,algorithm:'AES-GCM',kdf:'PBKDF2-SHA-256',iterations:250000,salt:b64(salt),iv:b64(iv),ciphertext:b64(new Uint8Array(cipher))}}
async function decryptBackup(box,password){if(!password)throw Error('رمز عبور پشتیبان را وارد کنید.');const dec=new TextDecoder(),material=await crypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveKey']),key=await crypto.subtle.deriveKey({name:'PBKDF2',salt:unb64(box.salt),iterations:box.iterations||250000,hash:'SHA-256'},material,{name:'AES-GCM',length:256},false,['decrypt']),plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:unb64(box.iv)},key,unb64(box.ciphertext));return JSON.parse(dec.decode(plain))}
async function downloadProviderBackup(includeKeys){try{let payload=await buildBackupV3Payload(includeKeys),output=payload,filename='Personal_AI_Hub_Full_Backup';if(includeKeys){const password=document.getElementById('backup-password')?.value||'';if(password.length<8){alert('برای پشتیبان کامل رمزگذاری‌شده، رمز عبور حداقل ۸ نویسه‌ای وارد کنید.');return}if(!globalThis.crypto?.subtle)throw Error('مرورگر از رمزگذاری امن پشتیبان پشتیبانی نمی‌کند. برنامه را از HTTPS یا محیط امن باز کنید.');output=await encryptBackup(payload,password);filename+='_encrypted'}else filename+='_no_api_keys';const json=JSON.stringify(output,null,2);downloadBlob(filename+'.json',json);alert(`پشتیبان ساخته شد. تعداد گفتگوها: ${payload.chats.length}؛ پروژه‌ها: ${payload.projects.length}؛ Providerها: ${payload.providers.length}. فایل را خارج از داده‌های مرورگر و در محل امن نگه دارید.`)}catch(e){alert('ساخت پشتیبان ناموفق بود: '+(e.message||e))}}
function showProviderBackupText(){const box=document.getElementById('backup-text');if(!box)return;box.value=JSON.stringify(providerBackupPayload(false),null,2);box.focus();box.select();alert('متن پشتیبان کامل بدون کلید API آماده است. آن را کپی و در فایلی امن ذخیره کن. برای انتقال کلیدهای API از فایل رمزگذاری‌شده استفاده کن.')}
function validateProviderBackup(data){const v=PAH103.validateBackup(data);if(!v.ok)throw Error('قالب پشتیبان معتبر نیست: '+v.errors.join('; '));if(v.kind==='v1-legacy'){return {...data,format:'PersonalAIHubBackup',version:2,chats:[],projects:[],legacyProviderOnly:true}}if(data.format==='PersonalAIHubBackup'&&(data.version===2||data.version===3)){if(!Array.isArray(data.chats)||!Array.isArray(data.projects))throw Error('بخش گفتگوها یا پروژه‌ها در پشتیبان ناقص است.');return data}throw Error('نسخه یا نوع پشتیبان پشتیبانی نمی‌شود.')}
async function parseProviderBackup(text,password){let data;try{data=JSON.parse(text)}catch{throw Error('محتوای فایل/متن JSON معتبر نیست.')}if(data?.format==='PersonalAIHubEncryptedBackup')data=await decryptBackup(data,password);return validateProviderBackup(data)}
async function applyProviderBackup(data){const hasKeys=data.includesApiKeys===true&&data.credentials&&typeof data.credentials==='object';const scope=data.legacyProviderOnly?'فقط Providerها (پشتیبان قدیمی)':'Providerها، گفتگوها و پروژه‌ها';if(!confirm(`بازیابی ${scope} انجام شود؟ اطلاعات فعلی مربوط به این بخش‌ها جایگزین می‌شود.${hasKeys?' کلیدهای API موجود در پشتیبان نیز بازیابی می‌شوند.':' کلیدهای API فعلی حفظ می‌شوند.'}`))return;const old={providers:state.providers,chats:state.chats,projects:state.projects,credentials:state.credentialSession,idCounters:state.idCounters,settings:state.settings};let oldFiles=null,oldRefs=null;try{oldFiles=await idbGetAll(FILE_STORE);oldRefs=await idbGetAll(REF_STORE)}catch(e){oldFiles=null;oldRefs=null}try{const nextProviders=data.providers;const nextChats=data.legacyProviderOnly?state.chats:data.chats;const nextProjects=data.legacyProviderOnly?state.projects:data.projects;let nextCredentials=hasKeys?data.credentials:{...state.credentialSession};const validIds=new Set(nextProviders.map(p=>p.id));if(hasKeys){for(const id of Object.keys(nextCredentials))if(!validIds.has(id))delete nextCredentials[id]}if(!nextProviders.some(p=>p.enabled&&p.default)&&nextProviders.some(p=>p.enabled))nextProviders.find(p=>p.enabled).default=true;state.providers=nextProviders;state.chats=nextChats;state.projects=nextProjects;state.credentialSession=nextCredentials;state.idCounters={nextChatCode:String(data.idCounters?.nextChatCode||'1000'),nextTurnCode:String(data.idCounters?.nextTurnCode||'1')};if(data.appSettings&&typeof data.appSettings==='object')state.settings={...state.settings,...data.appSettings};if(!['en','fa'].includes(state.settings.language))state.settings.language='en';if(!['secure','compatible','open'].includes(state.settings.runnerSecurityMode))state.settings.runnerSecurityMode='secure';state.settings.customInstructions=String(state.settings.customInstructions||'');state.settings.autoRepair=state.settings.autoRepair!==false;ensureChatCodes();await dbSet('main',{providers:nextProviders,chats:nextChats,idCounters:state.idCounters});await dbSet('projects',nextProjects);const restoreFilesReport=await restoreBackupFiles(data);await refreshFileCaches();if(restoreFilesReport&&restoreFilesReport.hashMismatches&&restoreFilesReport.hashMismatches.length)alert('هش برخی فایل‌های پشتیبان مطابقت نداشت: '+restoreFilesReport.hashMismatches.map(function(m){return m.name}).join(', ')+'. این فایل‌ها با وضعیت فعلی بازیابی شدند؛ محتوای آن‌ها را بررسی کنید.');await dbSet('appSettings',state.settings);document.documentElement.lang=state.settings.language||'en';document.documentElement.dir=state.settings.language==='fa'?'rtl':'ltr';await persistCredentials();localStorage.removeItem(STORAGE_KEY);localStorage.removeItem(PROJECTS_KEY);localStorage.removeItem(CREDENTIALS_KEY);state.activeChat=null;state.activeProject=null;state.view='providers';render();alert(`بازیابی با موفقیت انجام شد. Providerها: ${state.providers.length}؛ گفتگوها: ${state.chats.length}؛ پروژه‌ها: ${state.projects.length}.${hasKeys?' کلیدهای API نیز بازیابی شدند.':' کلیدهای API فعلی حفظ شدند؛ اگر این مرورگر خالی است، کلیدها را دوباره وارد کن.'}`)}catch(e){state.providers=old.providers;state.chats=old.chats;state.projects=old.projects;state.credentialSession=old.credentials;state.idCounters=old.idCounters;state.settings=old.settings;try{await dbSet('main',{providers:old.providers,chats:old.chats,idCounters:old.idCounters});await dbSet('projects',old.projects);await restoreFileStores(oldFiles,oldRefs);await dbSet('appSettings',old.settings);await persistCredentials()}catch{}throw Error('ذخیره اطلاعات بازیابی‌شده ممکن نشد؛ ممکن است فضای ذخیره‌سازی مرورگر کافی نباشد. اطلاعات قبلی تا حد امکان بازگردانده شدند. '+(e.message||e))}}
async function restoreProviderBackupFromFile(){const file=document.getElementById('backup-file')?.files?.[0];if(!file){alert('ابتدا فایل پشتیبان را انتخاب کنید.');return}try{const mb=(file.size/1048576).toFixed(2);if(file.size>100*1048576&&!confirm(`فایل پشتیبان ${mb} مگابایت است. پردازش آن ممکن است حافظه زیادی مصرف کند یا مرورگر را کند کند. ادامه می‌دهید؟`))return;const data=await parseProviderBackup(await file.text(),document.getElementById('restore-password')?.value||'');showBackupSummaryAlert(data);await applyProviderBackup(data)}catch(e){alert('بازیابی ناموفق بود: '+(e.message||e)+'؛ ممکن است فایل بزرگ‌تر از حافظه قابل‌استفاده مرورگر باشد. اگر فایل رمزگذاری شده است، رمز عبور را بررسی کنید.')}}
async function restoreProviderBackupFromText(){const value=document.getElementById('backup-text')?.value||'';if(!value.trim()){alert('ابتدا متن پشتیبان را وارد کنید.');return}try{const data=await parseProviderBackup(value,document.getElementById('restore-password')?.value||'');showBackupSummaryAlert(data);await applyProviderBackup(data)}catch(e){alert('بازیابی ناموفق بود: '+(e.message||e)+'؛ اگر فایل رمزگذاری شده است، رمز عبور را بررسی کنید.')}}
function addProvider(){state.editingProvider=null;state.view='providerEdit';render()}function editProvider(id){state.editingProvider=id;state.view='providerEdit';render()}
function displayCustomHeaders(value){try{const x=typeof value==='string'?JSON.parse(value||'{}'):(value||{});return JSON.stringify(x&&typeof x==='object'&&!Array.isArray(x)?x:{},null,2)}catch{return '{}'}}
function renderProviderEdit(){const p=state.providers.find(x=>x.id===state.editingProvider)||{name:'',protocol:'OpenAI Compatible',baseUrl:'',endpoint:'/chat/completions',auth:'bearer',model:'',models:[],caps:['chat'],enabled:true,default:false,status:'Not Tested',modelsEndpoint:'/models',requestTemplate:'',responsePath:'choices.0.message.content',customHeaders:{},capabilityConfigs:{},testMethod:'POST'};shell(`<div class="space"><h2>${state.editingProvider?'ویرایش Provider':'افزودن Provider'}</h2><button class="btn" onclick="go('providers')">انصراف</button></div><div class="card"><label>نام</label><input id="pn" value="${esc(p.name)}"><label>Protocol</label><select id="pp">${protocols.map(x=>`<option value="${esc(x)}" ${normalizeProtocol(x)===normalizeProtocol(p.protocol)?'selected':''}>${x}</option>`).join('')}</select><label>Base URL</label><input id="pb" value="${esc(p.baseUrl)}"><label>Endpoint</label><input id="pe" value="${esc(p.endpoint)}"><label>روش احراز هویت</label><select id="pa"><option value="bearer" ${p.auth==='bearer'?'selected':''}>Bearer</option><option value="x-api-key" ${p.auth==='x-api-key'?'selected':''}>x-api-key</option><option value="custom" ${p.auth==='custom'?'selected':''}>Custom Header</option><option value="x-goog-api-key" ${p.auth==='x-goog-api-key'?'selected':''}>x-goog-api-key (Google Gemini)</option><option value="none" ${p.auth==='none'?'selected':''}>بدون کلید</option></select><label>نام Header سفارشی</label><input id="pch" value="${esc(p.customHeader||'')}"><label>Headerهای اضافی به‌شکل JSON</label><textarea id="phj" placeholder="{&quot;HTTP-Referer&quot;:&quot;https://your-app.example&quot;}">${esc(displayCustomHeaders(p.customHeaders))}</textarea><label>مسیر فهرست مدل‌ها (نسبت به Base URL)</label><input id="pme" value="${esc(p.modelsEndpoint||'/models')}" placeholder="/models"><label>قالب JSON درخواست برای Generic REST (اختیاری)</label><textarea id="prt" placeholder="{&quot;model&quot;:&quot;{{model}}&quot;,&quot;messages&quot;:{{messages}}}">${esc(p.requestTemplate||'')}</textarea><label>مسیر پاسخ نهایی (dot path؛ مانند choices.0.message.content)</label><input id="prp" value="${esc(p.responsePath||'choices.0.message.content')}" placeholder="choices.0.message.content"><label>مسیر متن هر بخش Streaming برای Generic REST (اختیاری)</label><input id="psp" value="${esc(p.streamingPath||'choices.0.delta.content')}" placeholder="choices.0.delta.content"><div class="muted small">متغیرهای قالب: {{model}}، {{messages}}، {{prompt}}، {{system}}، {{imageDataUrl}}، {{fileText}}، {{stream}} و {{apiKey}}. برای Generic REST، اگر API از SSE پشتیبانی می‌کند، قالب درخواست باید مقدار {{stream}} را در محل مناسب استفاده کند و مسیر بخش‌های متنی را در فیلد Streaming بنویسید. APIهای غیرجریانی پاسخ کامل می‌دهند.</div><label>API Key / Credential</label><input id="pk" type="password" autocomplete="new-password" placeholder="کلید جدید را وارد کنید؛ برای حفظ کلید فعلی خالی بگذارید"><div class="muted small">${state.editingProvider&&state.credentialSession[state.editingProvider]?'کلید در همین مرورگر ذخیره شده است. برای حفظ آن کادر را خالی بگذارید.':'کلیدی ذخیره نشده است.'}</div>${state.editingProvider&&state.credentialSession[state.editingProvider]?`<button class="btn danger" style="margin-top:8px" onclick="clearEditingCredential()">حذف کلید ذخیره‌شده</button>`:''}<label>مدل اصلی</label><input id="pm" value="${esc(p.model||'')}"><label>لیست مدل‌ها (با ویرگول)</label><input id="pml" value="${esc((p.models||[]).join(', '))}"><div class="row"><button class="btn" onclick="fetchDraftModels()">دریافت مدل‌ها از API</button></div><label>قابلیت‌ها</label><input id="pc" value="${esc((p.caps||[]).join(', '))}" placeholder="chat, vision, image, video, code"><div class="muted small">قابلیت‌های قابل انتخاب در گفتگو از این فهرست می‌آیند. انتخاب قابلیت به‌تنهایی توانایی را به API اضافه نمی‌کند؛ API/مدل باید واقعاً پشتیبان باشد.</div><label>پیکربندی اختصاصی قابلیت‌ها (JSON)</label><textarea id="pcc" rows="10" dir="ltr" placeholder="{\&quot;image\&quot;:{\&quot;method\&quot;:\&quot;POST\&quot;,\&quot;endpoint\&quot;:\&quot;/images/generations\&quot;,\&quot;model\&quot;:\&quot;model-name\&quot;,\&quot;requestTemplate\&quot;:\&quot;{\\\&quot;model\\\&quot;:\\\&quot;{{model}}\\\&quot;,\\\&quot;prompt\\\&quot;:\\\&quot;{{prompt}}\\\&quot;}\&quot;,\&quot;responsePath\&quot;:\&quot;data.0.url\&quot;,\&quot;outputType\&quot;:\&quot;image-url\&quot;}}">${esc(JSON.stringify(p.capabilityConfigs||{},null,2))}</textarea><div class="muted small">${esc(capConfigHelp)} متغیرهای قالب: {{model}}, {{prompt}}, {{messages}}, {{system}}, {{imageDataUrl}}, {{fileText}}, {{apiKey}}, {{operation}}. فیلدهای هر قابلیت: method, endpoint, model, requestTemplate, responsePath, outputType (image-url / video-url / file-url), responseEncoding (برای Base64 مقدار base64), mimeType, successMessage. برای عملیات طولانی مثل ویدئو: jobIdPath, statusEndpoint (می‌تواند شامل {{jobId}} باشد), statusMethod, statusPath, completedValues, failedValues, resultPath, pollIntervalMs, maxPolls. نام فیلدها و مسیرها باید مطابق پاسخ واقعی API باشند. برخی APIها به آداپتور اختصاصی یا آپلود فایل جداگانه نیاز دارند.</div><label><input id="pen" type="checkbox" ${p.enabled!==false?'checked':''}> فعال</label><label><input id="pdf" type="checkbox" ${p.default?'checked':''}> Provider پیش‌فرض</label><div class="row"><button class="btn primary" onclick="saveProvider()">ذخیره</button><button class="btn" onclick="testDraftProvider()">تست اتصال</button></div>${state.secureStorage.mode==='keystore'?'<p class="muted small">کلید API در Android Keystore (EncryptedSharedPreferences) ذخیره می‌شود و هرگز از Keystore خارج نمی‌شود. این محافظت، کلید را در برابر خواندن از حافظه دستگاه محافظت می‌کند، اما در برابر اسکریپت مخرب هم‌مبدأ در حال اجرا محافظت کامل ایجاد نمی‌کند، چون جاوااسکریپت برای فراخوانی API به کلید متن نیاز دارد. پشتیبان رمزگذاری‌شده (v3) مستقل از Keystore است.</p>':'<p class="muted small">کلید API در حافظه محلی همین مرورگر با AES-GCM رمزگذاری و در IndexedDB ذخیره می‌شود. این رمزگذاری از خواندن ساده کلید از فایل‌های ذخیره‌سازی جلوگیری می‌کند، اما در برابر اسکریپت مخربِ در حال اجرا در همان مبدأ محافظت کامل ایجاد نمی‌کند. Cloudflare Pages فقط فایل‌های ثابت را میزبانی می‌کند.</p>'}</div>`)}
function collectProvider(){const old=state.providers.find(x=>x.id===state.editingProvider);let customHeaders={};const headerText=(document.getElementById('phj')?.value||'').trim();try{customHeaders=headerText?JSON.parse(headerText):{};if(!customHeaders||Array.isArray(customHeaders)||typeof customHeaders!=='object')throw Error()}catch{alert('اگر به Header سفارشی نیاز ندارید، این فیلد را خالی بگذارید یا {} وارد کنید. در صورت استفاده، باید یک شیء JSON معتبر باشد؛ نمونه: {"X-Header":"value"}');throw Error('Invalid custom headers JSON')}let capabilityConfigs={};try{const t=(document.getElementById('pcc')?.value||'{}').trim();capabilityConfigs=t?JSON.parse(t):{};if(!capabilityConfigs||Array.isArray(capabilityConfigs)||typeof capabilityConfigs!=='object')throw Error()}catch{alert('پیکربندی قابلیت‌ها باید JSON معتبر و یک شیء باشد.');throw Error('Invalid capability config JSON')}return{id:old?.id||uid('p'),name:document.getElementById('pn').value.trim()||'Provider جدید',protocol:normalizeProtocol(document.getElementById('pp').value),baseUrl:document.getElementById('pb').value.trim(),endpoint:document.getElementById('pe').value.trim(),auth:document.getElementById('pa').value,customHeader:document.getElementById('pch').value.trim(),customHeaders,capabilityConfigs,modelsEndpoint:document.getElementById('pme')?.value.trim()||'/models',requestTemplate:document.getElementById('prt')?.value.trim()||'',responsePath:document.getElementById('prp')?.value.trim()||'choices.0.message.content',streamingPath:document.getElementById('psp')?.value.trim()||'choices.0.delta.content',model:document.getElementById('pm').value.trim(),models:document.getElementById('pml').value.split(',').map(x=>x.trim()).filter(Boolean),caps:document.getElementById('pc').value.split(',').map(x=>x.trim()).filter(Boolean),enabled:document.getElementById('pen').checked,default:document.getElementById('pdf').checked,status:old?.status||'Not Tested',lastError:old?.lastError||''}}
function saveProvider(){const p=collectProvider(),key=document.getElementById('pk').value;if(key.trim())state.credentialSession[p.id]=key.trim();state.providers=state.providers.filter(x=>x.id!==p.id);state.providers.push(p);if(p.default)state.providers.forEach(x=>{if(x.id!==p.id)x.default=false});saveSafe();saveCredentials();state.view='providers';render()}
function testDraftProvider(){const p=collectProvider(),key=document.getElementById('pk').value;if(key.trim())state.credentialSession[p.id]=key.trim();state.providers=state.providers.filter(x=>x.id!==p.id);state.providers.push(p);if(p.default)state.providers.forEach(x=>{if(x.id!==p.id)x.default=false});saveSafe();saveCredentials();state.editingProvider=p.id;state.view='providers';testProvider(p.id)}
function testProvider(id){testProviderObject(state.providers.find(x=>x.id===id))}
async function testProviderObject(p){if(!p)return;p.protocol=normalizeProtocol(p.protocol);p.status='Testing';p.lastError='';saveSafe();renderProviders();if(p.protocol==='Local Offline Mock'){p.status='Connected';p.lastError='موتور آزمایشی محلی آماده است.';saveSafe();renderProviders();return}const key=state.credentialSession[p.id];if(!key&&p.auth!=='none'){p.status='Authentication Failed';p.lastError='کلید API در این مرورگر ذخیره نشده است.';saveSafe();renderProviders();return}if(!p.baseUrl){p.status='Invalid Endpoint';p.lastError='Base URL خالی است.';saveSafe();renderProviders();return}try{if(p.protocol==='OpenAI Compatible'||p.protocol==='Custom REST API'||p.protocol==='Generic REST (Configurable)'){if(p.protocol==='Generic REST (Configurable)'&&!p.requestTemplate)throw Error('قالب JSON درخواست برای Generic REST تنظیم نشده است.');const url=p.baseUrl.replace(/\/$/,'')+(p.endpoint||'/chat/completions');let body;if(p.protocol==='Generic REST (Configurable)')body=templateObject(p.requestTemplate,{model:p.model,messages:[{role:'user',content:'ping'}],prompt:'ping',system:'',imageDataUrl:'',fileText:''});else body={model:p.model,messages:[{role:'user',content:'ping'}],max_tokens:1};const r=await fetch(url,{method:'POST',headers:authHeaders(p,key),body:JSON.stringify(body)});const d=await r.json().catch(()=>({}));if(r.ok){p.status='Connected';p.lastError='درخواست آزمایشی پاسخ موفق دریافت کرد.'}else{p.status=r.status===401||r.status===403?'Authentication Failed':r.status===402?'Payment Required':r.status===404?'Model Not Found':r.status===429?'Quota Exceeded':r.status===400?'Invalid Request':'API Error';p.lastError=diagnoseError(new Error(apiError(r,d)))}}else if(p.protocol==='Anthropic Compatible'){const url=p.baseUrl.replace(/\/$/,'')+(p.endpoint&&p.endpoint!=='/chat/completions'?p.endpoint:'/v1/messages');const r=await fetch(url,{method:'POST',headers:{...authHeaders({...p,auth:'none'},key),'x-api-key':key||'','anthropic-version':'2023-06-01'},body:JSON.stringify({model:p.model,max_tokens:1,messages:[{role:'user',content:'ping'}]})});const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(apiError(r,d));p.status='Connected';p.lastError='Anthropic API پاسخ موفق داد.'}else if(p.protocol==='Google Gemini Compatible'){const modelName=String(p.model||'').replace(/^models\//,'');if(!modelName)throw Error('نام مدل Gemini وارد نشده است.');const url=p.baseUrl.replace(/\/$/,'')+((p.endpoint&&p.endpoint!=='/chat/completions')?p.endpoint:`/models/${encodeURIComponent(modelName)}:generateContent`)+(p.auth==='x-goog-api-key'?'':(p.baseUrl.includes('?')?'&':'?')+'key='+encodeURIComponent(key||''));const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',...(p.auth==='x-goog-api-key'&&key?{'x-goog-api-key':key}:{}),...(p.auth==='custom'&&key?{[p.customHeader||'Authorization']:key}:{}),...(p.customHeaders||{})},body:JSON.stringify({contents:[{parts:[{text:'ping'}]}],generationConfig:{maxOutputTokens:1}})});const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(apiError(r,d));p.status='Connected';p.lastError='Gemini API پاسخ موفق داد.'}else{p.status='Not Tested';p.lastError='این پروتکل برای تست خودکار نیازمند تنظیم آداپتر یا قالب درخواست اختصاصی است.'}}catch(e){p.status=/Authentication Failed/.test(String(e.message))?'Authentication Failed':/Model Not Found/.test(String(e.message))?'Model Not Found':/Quota Exceeded/.test(String(e.message))?'Quota Exceeded':/Payment Required|402/.test(String(e.message))?'Payment Required':/Invalid Endpoint/.test(String(e.message))?'Invalid Endpoint':/خطای شبکه یا CORS/.test(String(e.message))?'Network Error':'API Error';p.lastError=diagnoseError(e)}saveSafe();renderProviders()}
async function fetchModels(id){const p=state.providers.find(x=>x.id===id);if(!p)return;try{const models=await requestModels(p);if(!models.length)throw Error('فهرست مدل خالی بود. می‌توانید مدل‌ها را دستی وارد کنید.');p.models=models;if(!p.model||!models.includes(p.model))p.model=models[0];p.status='Connected';p.lastError=`${models.length} مدل دریافت شد.`;saveSafe();renderProviders();alert(`فهرست ${models.length} مدل دریافت شد.`)}catch(e){p.lastError=diagnoseError(e);saveSafe();renderProviders();alert('دریافت مدل‌ها ناموفق بود: '+p.lastError)}}
async function fetchDraftModels(){let p;try{p=collectProvider()}catch{return}const key=document.getElementById('pk').value;if(key.trim())state.credentialSession[p.id]=key.trim();saveCredentials();try{const models=await requestModels(p);document.getElementById('pml').value=models.join(', ');if(models.length&&!document.getElementById('pm').value)document.getElementById('pm').value=models[0];alert(`${models.length} مدل دریافت شد. قبل از خروج، Provider را ذخیره کنید.`)}catch(e){alert('دریافت مدل‌ها ناموفق بود: '+diagnoseError(e))}}
async function requestModels(p){const key=state.credentialSession[p.id];if(!key&&p.auth!=='none')throw Error('کلید API را وارد کنید.');if(!p.baseUrl)throw Error('Base URL خالی است.');let endpoint=p.modelsEndpoint||'/models';let url;if(/^https?:\/\//i.test(endpoint))url=endpoint;else url=p.baseUrl.replace(/\/$/,'')+'/'+endpoint.replace(/^\//,'');const headers=authHeaders(p,key);const r=await fetch(url,{method:'GET',headers});const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(apiError(r,d));const raw=Array.isArray(d)?d:(d.data||d.models||d.items||d.results||[]);return raw.map(x=>typeof x==='string'?x:x.id||x.name||x.model).filter(Boolean).sort()}
function clearEditingCredential(){if(!state.editingProvider||!confirm('کلید ذخیره‌شده از این مرورگر حذف شود؟'))return;delete state.credentialSession[state.editingProvider];saveCredentials();renderProviderEdit()}
function deleteProvider(id){if(!confirm('این Provider حذف شود؟'))return;delete state.credentialSession[id];saveCredentials();state.providers=state.providers.filter(p=>p.id!==id);state.chats.forEach(c=>{if(c.providerId===id)c.providerId=''});saveSafe();renderProviders()}
function renderProjects(){const list=state.projects.map(p=>`<div class="card"><div class="space"><div><h3 class="user-content">${esc(p.name)}</h3><div class="muted">${(p.chatIds||[]).length} گفتگو · ${(p.files||[]).length} فایل · ${esc((p.description||'').slice(0,120))}</div></div><div class="row"><button class="btn primary" onclick="openProject('${p.id}')">باز کردن</button><button class="btn" onclick="editProject('${p.id}')">ویرایش</button><button class="btn danger" onclick="deleteProject('${p.id}')">حذف پروژه</button></div></div></div>`).join('');shell(`<div class="space"><div><h2>پروژه‌ها</h2><div class="muted">پروژه‌ها، دستورالعمل‌ها و پیوند گفتگوها در همین مرورگر ذخیره می‌شوند.</div></div><button class="btn primary" onclick="createProject()">+ پروژه جدید</button></div>${list||'<div class="card empty">هنوز پروژه‌ای ندارید. یک پروژه بسازید تا گفتگوهای مرتبط را در آن نگه دارید.</div>'}`)}
function createProject(){const name=prompt('نام پروژه:');if(name===null)return;if(!name.trim()){alert('نام پروژه نمی‌تواند خالی باشد.');return}const p={id:uid('pr'),name:name.trim(),description:'',instructions:'',chatIds:[],files:[],createdAt:Date.now()};state.projects.unshift(p);saveProjects();openProject(p.id)}
function editProject(id){const p=state.projects.find(x=>x.id===id);if(!p)return;const returnTo=state.view;const name=prompt('نام پروژه:',p.name);if(name===null)return;if(!name.trim()){alert('نام پروژه نمی‌تواند خالی باشد.');return}const description=prompt('توضیحات پروژه:',p.description||'');if(description===null)return;const instructions=prompt('دستورالعمل اختصاصی که به مدل ارسال می‌شود:',p.instructions||'');if(instructions===null)return;p.name=name.trim();p.description=description.trim();p.instructions=instructions.trim();saveProjects();if(returnTo==='project'){state.view='project';renderProject()}else renderProjects()}
function saveProjectInstructions(id){const p=state.projects.find(x=>x.id===id);const field=document.getElementById('projectInstructions');if(!p||!field)return;p.instructions=field.value.trim();if(saveProjects()){alert('دستورالعمل پروژه ذخیره شد.');renderProject()}}
function openProject(id){state.activeProject=id;state.view='project';renderProject()}
function renderProject(){const p=state.projects.find(x=>x.id===state.activeProject);if(!p){state.view='projects';return renderProjects()}const chats=(p.chatIds||[]).map(id=>state.chats.find(c=>c.id===id)).filter(Boolean);const chatHtml=chats.map(c=>`<div class="card"><div class="space"><div><b>${esc(c.title)}</b><div class="muted">${(c.messages||[]).length} پیام</div></div><div class="row"><button class="btn primary" onclick="openChat('${c.id}')">باز کردن</button><button class="btn" onclick="copyCurrentChat('${c.id}')">📋 کپی گفتگو</button><button class="btn" onclick="removeChatFromProject('${c.id}','${p.id}')">برداشتن از پروژه</button></div></div></div>`).join('');shell(`<div class="space"><button class="btn" onclick="go('projects')">← پروژه‌ها</button><div class="row"><button class="btn" onclick="editProject('${p.id}')">ویرایش پروژه</button><button class="btn" onclick="copyProjectChats('${p.id}')">📋 کپی تمام گفتگوهای پروژه</button><button class="btn primary" onclick="newChat('${p.id}')">+ گفتگوی جدید در پروژه</button></div></div><div class="card" style="margin-top:12px"><h2 class="user-content">${esc(p.name)}</h2><p class="user-content">${esc(p.description||'بدون توضیحات')}</p><label for="projectInstructions">دستورالعمل پروژه</label><textarea id="projectInstructions" placeholder="مثلاً: پاسخ‌ها را فارسی، دقیق و مرحله‌به‌مرحله بنویس. این دستورالعمل در گفتگوهای این پروژه به مدل فرستاده می‌شود.">${esc(p.instructions||'')}</textarea><div class="row" style="margin-top:8px"><button class="btn primary" onclick="saveProjectInstructions('${p.id}')">ذخیره دستورالعمل</button><button class="btn" onclick="document.getElementById('projectInstructions').value=''">پاک‌کردن کادر</button></div><div class="muted small">می‌توانی دستورالعمل را هر زمان تغییر بدهی. برای اعمال تغییر در پیام‌های بعدی ذخیره کن؛ دستورالعمل برای آداپترهای چت پشتیبانی‌شده هنگام ارسال درخواست به مدل اضافه می‌شود.</div></div><div class="space"><h2>گفتگوهای پروژه (${chats.length})</h2><button class="btn" onclick="promptAddChatToProjectFromProject('${p.id}')">افزودن گفتگوی موجود</button></div>${chatHtml||'<div class="card empty">هنوز گفتگویی به این پروژه اضافه نشده است.</div>'}<div class="card"><h3>فایل‌های پروژه</h3><div class="muted">فایل‌های پروژه با محتوای واقعی در مدیریت فایل‌ها ذخیره می‌شوند. متن و کد استخراج می‌شود؛ محتوای PDF، DOCX، XLSX، PPTX و ZIP نیز با کتابخانه‌های داخلی استخراج و (در صورت ارسال در گفتگو) به API فرستاده می‌شود؛ صوت، ویدئو و بسته‌ها فقط شناسایی می‌شوند و محتوایشان به API ارسال نمی‌شود.</div><input id="projectFiles" type="file" multiple accept="*/*"><button class="btn" style="margin-top:8px" onclick="addProjectFiles('${p.id}')">افزودن فایل</button><div>${(p.files||[]).map((f,i)=>`<div class="file">📎 ${esc(f.name)} · ${esc(f.type||'file')} <button class="btn danger" onclick="removeProjectFile('${p.id}',${i})">حذف</button></div>`).join('')||'<div class="muted">فایلی اضافه نشده است.</div>'}</div></div>`)}
function promptAddChatToProjectFromProject(projectId){const available=state.chats.filter(c=>!(state.projects.find(p=>p.id===projectId)?.chatIds||[]).includes(c.id));if(!available.length){alert('گفتگوی دیگری برای افزودن وجود ندارد.');return}const opts=available.map((c,i)=>`${i+1}. ${c.title}`).join('\n');const answer=prompt('شماره گفتگوی موجود را وارد کنید:\n'+opts);if(answer===null)return;const i=Number(answer)-1;if(!Number.isInteger(i)||i<0||i>=available.length){alert('شماره گفتگو معتبر نیست.');return}addChatToProject(available[i].id,projectId)}
async function addProjectFiles(id){
  const p=state.projects.find(x=>x.id===id),input=document.getElementById('projectFiles');
  if(!p||!input.files.length)return;
  p.files=p.files||[];
  const failed=[];
  for(const f of input.files){
    try{
      const result=await registerProjectFile(f,id);
      p.files.push({id:uid('file'),fileId:result.file.id,refId:result.ref.refId,name:f.name,type:f.type,size:f.size,addedAt:Date.now(),status:result.file.status,supportLevel:result.file.supportLevel});
    }catch(e){failed.push(f.name+': '+(e.message||e))}
  }
  input.value='';
  saveProjects();renderProject();
  if(failed.length)alert('برخی فایل‌ها ثبت نشدند:\n'+failed.join('\n'));
}
async function removeProjectFile(id,index){const p=state.projects.find(x=>x.id===id);if(!p)return;const entry=(p.files||[])[index];if(!entry)return;p.files.splice(index,1);if(entry.refId){try{await deleteFileRefOnly(entry.refId)}catch(e){console.warn('Could not remove project file reference',e)}}saveProjects();renderProject()}
function deleteProject(id){const p=state.projects.find(x=>x.id===id);if(!p||!confirm(`پروژه «${p.name}» حذف شود؟ گفتگوها حذف نمی‌شوند و در بخش گفتگوها باقی می‌مانند.`))return;state.projects=state.projects.filter(x=>x.id!==id);state.chats.forEach(c=>{if(c.projectId===id)c.projectId=''});saveProjects();saveSafe();renderProjects()}
function renderCodeLab(){const d=state.codeDraft||{};const prof=state.deviceProfile||{};shell(`<h2>محیط اجرای کد محلی</h2><div class="card"><h3>⚠️ هشدار ثابت درباره مصرف منابع</h3><p>کدهای تولیدشده توسط هوش مصنوعی ممکن است CPU و RAM مصرف کنند. عملیات سنگین یا حلقه‌های بی‌نهایت می‌توانند باعث کندشدن مرورگر، افزایش مصرف باتری، گرم‌شدن دستگاه یا توقف موقت برنامه شوند. پیش از اجرا، کد را بررسی کنید. تخمین منابع تقریبی است و تضمین ایمنی یا عملکرد نیست.</p></div><div class="card"><h3>مشخصات دستگاه برای تخمین</h3><p class="muted small">اطلاعات را دستی وارد کنید؛ برنامه برای این بخش به سخت‌افزار دسترسی خودکار نمی‌گیرد و مشخصات را به سرور ارسال نمی‌کند.</p><label>نام دستگاه</label><input id="profile-name" value="${esc(prof.name||'')}" placeholder=""><label>پردازنده (CPU)</label><input id="profile-cpu" value="${esc(prof.cpu||'')}" placeholder="مدل CPU، اگر می‌دانید"><div class="row"><div style="flex:1"><label>تعداد هسته‌ها</label><input id="profile-cores" type="number" min="1" max="256" value="${esc(prof.cores||'')}" placeholder="مثلاً 8"></div><div style="flex:1"><label>RAM کل (GB)</label><input id="profile-ram" type="number" min="0.25" max="2048" step="0.25" value="${esc(prof.ramGb||'')}" placeholder="مثلاً 4"></div></div><label>سیستم‌عامل</label><input id="profile-os" value="${esc(prof.os||'')}" placeholder="مثلاً Android 11 یا Windows 10"><label>مرورگر</label><input id="profile-browser" value="${esc(prof.browser||'')}" placeholder="مثلاً Chrome"><div class="row"><button class="btn" onclick="saveDeviceProfile()">ذخیره مشخصات</button><button class="btn" onclick="estimateCodeResources()">تخمین مصرف این کد</button></div><div id="resource-estimate" class="muted small">${esc(state.lastResourceEstimate||'تخمین بر اساس مشخصات واردشده و نشانه‌های ساده کد در این صفحه نمایش داده می‌شود.')}</div></div><div class="card"><p>این محیط HTML/CSS/JavaScript را داخل iframe جداشده از برنامه اجرا می‌کند. کد در مرورگر همین دستگاه اجرا می‌شود؛ سرور یا API لازم نیست. این قابلیت جایگزین Python، C/C++، Java یا اجرای برنامه‌های سیستم‌عامل نیست.</p><div class="status wait">پیش از اجرای هر کد، تأیید می‌گیرید. دکمه توقف و زمان‌سنج بهترین تلاش برای کنترل اجرا هستند؛ حلقه بی‌نهایت ممکن است رشته اجرای مرورگر را مسدود کند و در آن وضعیت توقف تضمین‌شده نیست.</div><h3>سطح امنیتی اجرای کد</h3><label for="runner-security-mode">حالت امنیتی</label><select id="runner-security-mode" onchange="setRunnerSecurityMode(this.value)"><option value="secure" ${(state.settings.runnerSecurityMode||'secure')==='secure'?'selected':''}>${uiText('امن (پیش‌فرض)','Secure (default)')}</option><option value="compatible" ${state.settings.runnerSecurityMode==='compatible'?'selected':''}>${uiText('سازگاری بیشتر','More compatibility')}</option><option value="open" ${state.settings.runnerSecurityMode==='open'?'selected':''}>${uiText('دسترسی آزاد','Open access')}</option></select><p class="muted small">${runnerModeDescription(state.settings.runnerSecurityMode||'secure')}</p><label for="runner-html">HTML</label><textarea id="runner-html" rows="6" dir="ltr" spellcheck="false">${esc(d.html!==undefined?d.html:'<main><h1>ماشین حساب</h1><input id="a" type="number" placeholder="عدد اول"><select id="op"><option>+</option><option>-</option><option>*</option><option>/</option></select><input id="b" type="number" placeholder="عدد دوم"><button id="calc">محاسبه</button><p id="out">نتیجه اینجا نمایش داده می‌شود.</p></main>')}</textarea><label for="runner-css">CSS</label><textarea id="runner-css" rows="4" dir="ltr" spellcheck="false">${esc(d.css!==undefined?d.css:'body{font-family:sans-serif;padding:20px;background:#f8fafc;color:#111827}main{max-width:520px;margin:auto;padding:20px;background:white;border-radius:14px}input,select,button{padding:10px;margin:4px;max-width:100%}button{cursor:pointer}')}</textarea><label for="runner-js">JavaScript</label><textarea id="runner-js" rows="8" dir="ltr" spellcheck="false">${esc(d.js!==undefined?d.js:"document.getElementById('calc').addEventListener('click',()=>{const a=Number(document.getElementById('a').value),b=Number(document.getElementById('b').value),op=document.getElementById('op').value;let result;if(op==='+')result=a+b;else if(op==='-')result=a-b;else if(op==='*')result=a*b;else result=b===0?'تقسیم بر صفر مجاز نیست':a/b;document.getElementById('out').textContent='نتیجه: '+result;console.log('محاسبه انجام شد:',result)});")}</textarea><div class="row" style="margin-top:10px"><button class="btn primary" onclick="runCodeLab()">▶ اجرای کد</button><button class="btn danger" onclick="stopCodeLab()">■ توقف اجرا</button><button class="btn" onclick="clearCodeLab()">پاک‌کردن خروجی</button></div><div class="row"><button class="btn" onclick="downloadRunnerHtml()">دریافت خروجی HTML</button><button class="btn" onclick="downloadRunnerZip()">دریافت پروژه ZIP</button></div><label for="runner-timeout">حداکثر زمان اجرا (ثانیه)</label><select id="runner-timeout" onchange="syncRunnerTimeout()"><option value="15">۱۵ ثانیه</option><option value="30">۳۰ ثانیه</option><option value="60" selected>۶۰ ثانیه</option><option value="120">۱۲۰ ثانیه</option><option value="180">۱۸۰ ثانیه</option><option value="300">۳۰۰ ثانیه (۵ دقیقه)</option><option value="custom">زمان دلخواه</option></select><div id="runner-custom-time-wrap" style="display:none"><label for="runner-custom-time">زمان دلخواه برحسب ثانیه</label><input id="runner-custom-time" type="number" min="1" max="3600" step="1" value="90" inputmode="numeric" placeholder="مثلاً 90"></div><p class="muted small">${uiText('زمان‌سنج در صفحه اصلی کنترل می‌شود و تلاش می‌کند با بازنشانی iframe اجرای کد را متوقف کند. دسترسی شبکه مطابق حالت امنیتی انتخاب‌شده محدود می‌شود. در حالت امن نیز تصاویر خارجی مجازند و درخواست بارگذاری آن‌ها به میزبان تصویر ارسال می‌شود؛ CSP به‌تنهایی جلوی همه روش‌های خروج داده را نمی‌گیرد. محیط از DOM اصلی جداست، اما برای کد ناشناس تضمین امنیت کامل وجود ندارد. خروجی HTML برای برنامه‌های وب سبک است؛ APK در این محیط ساخته نمی‌شود.','The main page controls the timer and attempts to stop execution by resetting the iframe. Network access follows the selected security mode. External images are allowed even in Secure mode, and loading them sends requests to image hosts; CSP alone does not prevent every possible data-exfiltration method. The runner is separated from the app DOM, but it is not a guarantee of complete safety for untrusted code. HTML output is for lightweight web apps; this environment does not build APKs.')}</p></div><div class="card"><h3>خروجی برنامه</h3><iframe id="runner-frame" title="محیط اجرای کد" sandbox="allow-scripts" style="display:block;width:100%;min-height:320px;border:1px solid var(--border,#ccc);border-radius:10px;background:white"></iframe><h3>کنسول</h3><pre id="runner-console" dir="ltr" style="white-space:pre-wrap;overflow-wrap:anywhere;min-height:40px;background:#0b1220;color:#e5e7eb;padding:12px;border-radius:8px">خروجی کنسول پس از اجرا اینجا نمایش داده می‌شود.</pre></div>`);state.codeDraft=null;}
function saveDeviceProfile(){const num=id=>{const v=document.getElementById(id)?.value;return v===''||v==null?'':Number(v)};state.deviceProfile={name:document.getElementById('profile-name')?.value.trim()||'',cpu:document.getElementById('profile-cpu')?.value.trim()||'',cores:num('profile-cores'),ramGb:num('profile-ram'),os:document.getElementById('profile-os')?.value.trim()||'',browser:document.getElementById('profile-browser')?.value.trim()||''};dbSet('deviceProfile',state.deviceProfile).then(()=>alert('مشخصات دستگاه در همین مرورگر ذخیره شد؛ به سرور ارسال نمی‌شود.')).catch(e=>alert('ذخیره مشخصات ناموفق بود: '+(e.message||e)));}
function estimateCodeResources(){const html=document.getElementById('runner-html')?.value||'',css=document.getElementById('runner-css')?.value||'',js=document.getElementById('runner-js')?.value||'',all=html+'\n'+css+'\n'+js,profile=state.deviceProfile||{};const chars=all.length,loops=(all.match(/\b(for|while|do)\b/g)||[]).length,heavy=(all.match(/\b(canvas|webgl|wasm|crypto|sort\(|JSON\.parse|JSON\.stringify|fetch\(|setInterval|requestAnimationFrame)\b/gi)||[]).length,possibleInfinite=/while\s*\(\s*true\s*\)|for\s*\(\s*;\s*;\s*\)|while\s*\([^)]*\)/i.test(js),simple=chars<2500&&loops===0&&heavy===0;let cpu=simple?'کم':(possibleInfinite||loops>=4||heavy>=5?'زیاد':'متوسط');let ramLow=Math.max(8,Math.ceil(chars/1800)*4+heavy*4+loops*2),ramHigh=ramLow+(possibleInfinite?256:Math.max(24,Math.ceil(chars/700)*8+heavy*12+loops*6));const cores=Number(profile.cores)||0,ramTotal=Number(profile.ramGb)||0,cpuName=String(profile.cpu||'');const weakCpu=/pentium\s*[34]|atom|celeron|core\s*2|snapdragon\s*4[0-9]{2}|helio\s*p[0-9]{2}|exynos\s*7[0-9]{3}/i.test(cpuName);const strongerCpu=/core\s*i[5-9]|ryzen\s*[3579]|snapdragon\s*8[0-9]{2}|apple\s*m[1-9]|apple\s*a1[5-9]/i.test(cpuName);if(!simple&&((cores>0&&cores<=2)||(ramTotal>0&&ramTotal<=3)||weakCpu)&&cpu==='متوسط')cpu='زیادتر روی این دستگاه';if(!simple&&strongerCpu&&cores>=6&&ramTotal>=8&&cpu==='متوسط')cpu='متوسط؛ سخت‌افزار ثبت‌شده قوی‌تر است';if(ramTotal>0){const total=Math.round(ramTotal*1024);if(ramHigh>total*.25)cpu=cpu==='کم'?'متوسط':cpu;}let confidence=simple?'متوسط برای کد ساده':'کم؛ اجرای واقعی می‌تواند بسیار متفاوت باشد';let note=possibleInfinite?'نشانه‌ای شبیه حلقه نامحدود پیدا شد؛ اجرا توصیه نمی‌شود. ':'';const result=`تخمین تقریبی و غیراندازه‌گیری‌شده: CPU: بار نسبی ${cpu}؛ درصد دقیق CPU از روی متن کد قابل‌اعتماد نیست. RAM افزوده احتمالی: حدود ${ramLow} تا ${ramHigh} مگابایت (تخمین بسیار تقریبی، نه تضمین). دستگاه: ${profile.name||'نامشخص'}؛ CPU ثبت‌شده: ${profile.cpu||'نامشخص'}؛ RAM کل ثبت‌شده: ${profile.ramGb?profile.ramGb+' GB':'نامشخص'}؛ هسته‌ها: ${profile.cores||'نامشخص'}. اطمینان: ${confidence}. ${note}این برآورد از طول کد و چند الگوی ساده استفاده می‌کند و تحلیل معنایی یا اجرای آزمایشی واقعی نیست.`;state.lastResourceEstimate=result;const el=document.getElementById('resource-estimate');if(el)el.textContent=result;}
function stopCodeLab(){
  const frame=document.getElementById('runner-frame'),out=document.getElementById('runner-console');
  window.__pahRunnerToken=null;
  if(window.__pahRunnerTimer){clearTimeout(window.__pahRunnerTimer);window.__pahRunnerTimer=null}
  if(window.__pahRunnerTick){clearInterval(window.__pahRunnerTick);window.__pahRunnerTick=null}
  if(frame){frame.onload=null;try{frame.srcdoc='<!doctype html><html><body></body></html>'}catch{}}
  if(window.__pahRunnerBlobUrl){try{URL.revokeObjectURL(window.__pahRunnerBlobUrl)}catch{}window.__pahRunnerBlobUrl=null}
  if(out)out.textContent=uiText('محیط اجرای کد متوقف و بازنشانی شد.','Code execution stopped and the runner was reset.');
}
function clearCodeLab(){stopCodeLab();const out=document.getElementById('runner-console');if(out)out.textContent='';}
function syncRunnerTimeout(){const select=document.getElementById('runner-timeout'),wrap=document.getElementById('runner-custom-time-wrap');if(wrap)wrap.style.display=select?.value==='custom'?'block':'none'}
function selectedRunnerTimeout(){const select=document.getElementById('runner-timeout');let seconds=select?.value==='custom'?Number(document.getElementById('runner-custom-time')?.value):Number(select?.value||60);if(!Number.isFinite(seconds))seconds=60;return Math.max(1,Math.min(3600,Math.floor(seconds)))}
function runnerModeDescription(mode){
  const fa=state.settings?.language!=='en';
  const descriptions={
    secure:fa?'HTML/CSS/JavaScript داخلی آزاد؛ اسکریپت، فونت و تصویر خارجی مسدود؛ تصاویر داخلی، Base64 و Blob مجاز؛ اتصال شبکه، API و فرم‌ها مسدود.':'Inline HTML/CSS/JavaScript allowed; external scripts, fonts and images blocked; local, Base64 and Blob images allowed; network/API connections and forms blocked.',
    compatible:fa?'کتابخانه‌ها، اسکریپت‌ها، تصاویر و فونت‌های خارجی مجاز؛ اتصال fetch/XHR/WebSocket و فرم‌ها مسدود. منابع خارجی همچنان می‌توانند از طریق بارگذاری منابع داده ارسال کنند؛ فقط کد مورداعتماد را اجرا کنید.':'External libraries, scripts, images and fonts allowed; fetch/XHR/WebSocket and form connections blocked. External resources may still transmit data through resource requests; run trusted code only.',
    open:fa?'بارگذاری منابع خارجی و ارتباطات شبکه‌ای مجاز است. کد می‌تواند به سایت‌ها و APIها متصل شود و داده ارسال کند؛ فقط کد کاملاً مورداعتماد را اجرا کنید.':'External resources and network connections are allowed. Code can contact websites/APIs and transmit data; run only fully trusted code.'
  };
  return descriptions[mode]||descriptions.secure;
}
async function setRunnerSecurityMode(mode){
  if(!['secure','compatible','open'].includes(mode))mode='secure';
  const previous=state.settings.runnerSecurityMode||'secure';
  if(mode==='open'&&previous!=='open'&&!confirm(uiText('⚠️ حالت دسترسی آزاد به کد اجازه می‌دهد به سایت‌ها و APIهای اینترنتی متصل شود و اطلاعات ارسال کند. فقط کد کاملاً مورداعتماد را اجرا کنید. فعال شود؟','⚠️ Open access allows code to connect to internet sites/APIs and transmit data. Run only fully trusted code. Enable it?'))){
    const select=document.getElementById('runner-security-mode');if(select)select.value=previous;return;
  }
  if(mode==='compatible'&&previous!=='compatible'&&!confirm(uiText('⚠️ در حالت سازگاری، اسکریپت‌های خارجی اجرا می‌شوند. حتی با مسدودبودن fetch و اتصال API، منابعی مانند تصویر می‌توانند برای ارسال داده استفاده شوند. فقط کد مورداعتماد را اجرا کنید. فعال شود؟','⚠️ Compatibility mode executes external scripts. Even with fetch and API connections blocked, resources such as images can still be used to transmit data. Run trusted code only. Enable it?'))){
    const select=document.getElementById('runner-security-mode');if(select)select.value=previous;return;
  }
  state.codeDraft=runnerSource();
  state.settings.runnerSecurityMode=mode;
  if(!await saveAppSettings()){state.settings.runnerSecurityMode=previous;const select=document.getElementById('runner-security-mode');if(select)select.value=previous;return;}
  renderCodeLab();
}
function runnerCspPolicy(mode,forZip=false){
  const local=forZip?" 'self'":'';
  if(mode==='open')return `default-src 'none'; script-src${local} 'unsafe-inline' 'unsafe-eval' https: http:; style-src${local} 'unsafe-inline' https: http:; img-src${local} data: blob: https: http:; font-src${local} data: blob: https: http:; connect-src https: http: ws: wss:; media-src${local} data: blob: https: http:; frame-src https: http:; form-action https: http:; base-uri 'none'; object-src 'none'; worker-src blob: https: http:`;
  if(mode==='compatible')return `default-src 'none'; script-src${local} 'unsafe-inline' 'unsafe-eval' https: http:; style-src${local} 'unsafe-inline' https: http:; img-src${local} data: blob: https: http:; font-src${local} data: blob: https: http:; connect-src 'none'; media-src${local} data: blob: https: http:; form-action 'none'; base-uri 'none'; object-src 'none'; frame-src 'none'; worker-src 'none'`;
  return `default-src 'none'; script-src${local} 'unsafe-inline'; style-src${local} 'unsafe-inline'; img-src${local} data: blob:; font-src${local} data: blob:; connect-src 'none'; media-src${local} data: blob:; form-action 'none'; base-uri 'none'; object-src 'none'; frame-src 'none'; worker-src 'none'`;
}
function runnerCspMeta(mode,forZip=false){return '<meta http-equiv="Content-Security-Policy" content="'+runnerCspPolicy(mode,forZip)+'">'}
function injectRunnerCsp(source,mode){
  let html=String(source||'').replace(/<meta\b[^>]*http-equiv\s*=\s*["']?content-security-policy["']?[^>]*>/ig,'');
  const meta=runnerCspMeta(mode,true);
  if(/<head\b[^>]*>/i.test(html))return html.replace(/<head\b[^>]*>/i,m=>m+meta);
  if(/<html\b[^>]*>/i.test(html))return html.replace(/<html\b[^>]*>/i,m=>m+'<head><meta charset="utf-8">'+meta+'</head>');
  return '<!doctype html><html><head><meta charset="utf-8">'+meta+'</head><body>'+html+'</body></html>';
}
function runnerSource(){const html=document.getElementById('runner-html')?.value||'',css=document.getElementById('runner-css')?.value||'',js=document.getElementById('runner-js')?.value||'';return {html,css,js}}
function splitRunnerDocument(source){
  const raw=String(source||'');
  const full=/<html\b/i.test(raw)||/<head\b/i.test(raw)||/<body\b/i.test(raw);
  const htmlAttrs=(raw.match(/<html\b([^>]*)>/i)||[])[1]||'';
  const bodyOpen=(raw.match(/<body\b([^>]*)>/i)||[])[1]||'';
  const headMatch=raw.match(/<head\b[^>]*>([\s\S]*?)<\/head\s*>/i);
  const bodyMatch=raw.match(/<body\b[^>]*>([\s\S]*?)<\/body\s*>/i);
  let head=headMatch?headMatch[1]:'';
  let body=bodyMatch?bodyMatch[1]:raw;
  if(!bodyMatch) body=body.replace(/<!doctype[^>]*>/ig,'').replace(/<\/?html\b[^>]*>/ig,'').replace(/<head\b[^>]*>[\s\S]*?<\/head\s*>/ig,'').replace(/<\/?body\b[^>]*>/ig,'');
  // Remove conflicting CSP metadata from user HTML; the runner applies its own isolation policy.
  head=head.replace(/<meta\b[^>]*http-equiv\s*=\s*["']?content-security-policy["']?[^>]*>/ig,'');
  return {full,htmlAttrs,bodyOpen,head,body};
}
function composeRunnerHtml(html,css,js,opts={}){
  if((String(html||'').length+String(css||'').length+String(js||'').length)>1048576)throw Error('Runner output exceeds the 1 MB size limit.');
  const parts=splitRunnerDocument(html);
  const userCode=String(js||'').replace(/<\/script/gi,'<\\/script');
  const statusText=opts.exported?'':'<div id="pah-runner-status" aria-live="polite">Code output is ready…</div>';
  const runnerCode=opts.exported?(userCode?'<script>'+userCode+'<\/script>':''):`<script>(function(){
    const token=${JSON.stringify(window.__pahRunnerToken)};
    const send=(type,args)=>{try{parent.postMessage({__pahRunner:true,token,type,args:Array.from(args||[]).map(x=>{try{return typeof x==='string'?x:JSON.stringify(x)}catch{return String(x)}})},'*')}catch(e){}};
    ['log','info','warn','error'].forEach(k=>{const old=console[k];console[k]=function(){send(k,arguments);try{old.apply(console,arguments)}catch{}}});
    window.addEventListener('error',e=>send('error',[String(e.message||'JavaScript error')+' (line '+e.lineno+')']));
    window.addEventListener('unhandledrejection',e=>send('error',[String(e.reason)]));
    send('ready',['Page output created.']);
    try{${userCode}\n;send('started',['JavaScript execution started; page events are ready.'])}catch(e){send('error',[e&&e.stack||String(e)])}
  })();<\/script>`;
  const addedCss=String(css||'');
  const mode=opts.securityMode||state.settings.runnerSecurityMode||'secure';
  const runnerCsp=runnerCspMeta(mode,false);
  const htmlLang=parts.htmlAttrs.match(/\blang\s*=\s*(["'])(.*?)\1/i)?.[2]||((/[\u0600-\u06FF]/.test(parts.body+parts.head))?'fa':'en');
  const safeHtmlAttrs=parts.htmlAttrs.replace(/\s+lang\s*=\s*(["'])[^"']*\1/i,'').trim();
  const safeBodyAttrs=parts.bodyOpen.trim();
  const baseCss=opts.exported?'':'\nhtml,body{min-height:100%;}body{margin:0;}#pah-runner-status{font:12px sans-serif;color:#475569;padding:3px 8px;border-top:1px solid #e2e8f0;overflow-wrap:anywhere}';
  const head=`<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${runnerCsp}${parts.head}<style>${addedCss}${baseCss}</style>`;
  return '<!doctype html><html'+(safeHtmlAttrs?' '+safeHtmlAttrs:'')+' lang="'+esc(htmlLang)+'"><head>'+head+'</head><body'+(safeBodyAttrs?' '+safeBodyAttrs:'')+'>'+parts.body+statusText+runnerCode+'</body></html>';
}
function runCodeLab(){
  const {html,css,js}=runnerSource(),frame=document.getElementById('runner-frame'),out=document.getElementById('runner-console');
  if(!frame||!out)return;
  estimateCodeResources();
  const resourceEstimate=state.lastResourceEstimate||'';
  const suspicious=/while\s*\(\s*true\s*\)|for\s*\(\s*;\s*;\s*\)|while\s*\([^)]*\)/i.test(js);
  if(suspicious&&!confirm('⚠️ در کد الگویی شبیه حلقه بی‌نهایت پیدا شد. این بررسی قطعی نیست. اجرا ممکن است مرورگر را هنگ کند. آیا با مسئولیت خود ادامه می‌دهید؟'))return;
  if(!confirm('⚠️ پیش از اجرا: این کد ممکن است CPU، RAM و باتری مصرف کند یا مرورگر را کند کند. فقط کدی را اجرا کنید که بررسی کرده‌اید.\n\n'+resourceEstimate+'\n\nآیا اجرا شود؟'))return;
  const mode=state.settings.runnerSecurityMode||'secure';
  if(mode==='open'&&!confirm(uiText('⚠️ حالت دسترسی آزاد فعال است؛ این کد می‌تواند به اینترنت و APIها متصل شود و داده ارسال کند. ادامه می‌دهید؟','⚠️ Open access is enabled; this code can connect to the internet/APIs and transmit data. Continue?')))return;
  // Cancel the previous run without navigating the iframe to a blank page first.
  // Rapidly assigning srcdoc twice can race on some mobile WebViews and leave the runner silent.
  if(window.__pahRunnerTimer){clearTimeout(window.__pahRunnerTimer);window.__pahRunnerTimer=null}
  if(window.__pahRunnerTick){clearInterval(window.__pahRunnerTick);window.__pahRunnerTick=null}
  window.__pahRunnerToken=null;
  if(window.__pahRunnerHandler){window.removeEventListener('message',window.__pahRunnerHandler);window.__pahRunnerHandler=null}
  const token=uid('run');window.__pahRunnerToken=token;
  out.textContent=uiText('در حال اجرا…','Running…');
  frame.setAttribute('sandbox',mode==='open'?'allow-scripts allow-forms':'allow-scripts');
  const wrapped=composeRunnerHtml(html,css,js,{securityMode:mode});
  const handler=e=>{
    if(e.source!==frame.contentWindow||!e.data||e.data.__pahRunner!==true||e.data.token!==window.__pahRunnerToken)return;
    const line='['+e.data.type+'] '+(e.data.args||[]).join(' ');
    if(out.textContent===uiText('در حال اجرا…','Running…')||out.textContent===uiText('اجرا شد؛ خروجی کنسول ثبت نشده است.','Execution finished; no console output was recorded.'))out.textContent=line;
    else out.textContent+='\n'+line;
  };
  if(window.__pahRunnerHandler)window.removeEventListener('message',window.__pahRunnerHandler);
  window.__pahRunnerHandler=handler;window.addEventListener('message',handler);
  try{frame.srcdoc=wrapped}catch(e){out.textContent='[runner-error] '+uiText('بارگذاری محیط اجرا ناموفق بود: ','Could not load the execution environment: ')+(e&&e.message||String(e));return}
  const seconds=selectedRunnerTimeout();
  window.__pahRunnerTimer=setTimeout(()=>{
    if(window.__pahRunnerToken===token){stopCodeLab();out.textContent='[timeout] '+uiText('زمان انتخاب‌شده (','Selected time limit (')+seconds+uiText(' ثانیه) به پایان رسید؛ محیط اجرا بازنشانی شد.',' seconds) reached; the runner was reset.')}
  },seconds*1000);
  setTimeout(()=>{if(window.__pahRunnerToken===token&&out.textContent===uiText('در حال اجرا…','Running…'))out.textContent=uiText('اجرا شد؛ خروجی کنسول ثبت نشده است.','Execution finished; no console output was recorded.')},700);
}
function downloadRunnerHtml(){try{const mode=state.settings.runnerSecurityMode||'secure';if(mode==='open'&&!confirm(uiText('⚠️ فایل خروجی با دسترسی شبکه آزاد ساخته می‌شود. هنگام اجرای آن می‌تواند به سایت‌ها و APIها متصل شود و داده ارسال کند. ادامه می‌دهید؟','⚠️ The exported file will allow unrestricted network access. When run, it can contact websites/APIs and transmit data. Continue?')))return;const {html,css,js}=runnerSource();const source=composeRunnerHtml(html,css,js,{exported:true,securityMode:mode});downloadBlob('personal-ai-hub-project.html',source,'text/html;charset=utf-8');registerGeneratedFile('personal-ai-hub-project.html',source,'text/html')}catch(e){alert(uiText('ساخت فایل HTML ناموفق بود: ','Could not create HTML file: ')+(e.message||e))}}
function zipCrc32(bytes){let crc=-1;for(let i=0;i<bytes.length;i++){crc^=bytes[i];for(let j=0;j<8;j++)crc=(crc>>>1)^((crc&1)?0xEDB88320:0)}return (crc^-1)>>>0}
function zipStored(files){const enc=new TextEncoder(),locals=[],centrals=[];let offset=0;for(const f of files){const name=enc.encode(f.name),data=enc.encode(f.content),crc=zipCrc32(data),local=new Uint8Array(30+name.length+data.length),v=new DataView(local.buffer);v.setUint32(0,0x04034b50,true);v.setUint16(4,20,true);v.setUint16(6,0,true);v.setUint16(8,0,true);v.setUint32(14,crc,true);v.setUint32(18,data.length,true);v.setUint32(22,data.length,true);v.setUint16(26,name.length,true);local.set(name,30);local.set(data,30+name.length);locals.push(local);const central=new Uint8Array(46+name.length),c=new DataView(central.buffer);c.setUint32(0,0x02014b50,true);c.setUint16(4,20,true);c.setUint16(6,20,true);c.setUint16(8,0,true);c.setUint16(10,0,true);c.setUint32(16,crc,true);c.setUint32(20,data.length,true);c.setUint32(24,data.length,true);c.setUint16(28,name.length,true);c.setUint32(42,offset,true);central.set(name,46);centrals.push(central);offset+=local.length}const centralSize=centrals.reduce((n,a)=>n+a.length,0),end=new Uint8Array(22),ev=new DataView(end.buffer);ev.setUint32(0,0x06054b50,true);ev.setUint16(8,files.length,true);ev.setUint16(10,files.length,true);ev.setUint32(12,centralSize,true);ev.setUint32(16,offset,true);return new Blob([...locals,...centrals,end],{type:'application/zip'})}
function downloadRunnerZip(){try{
 const mode=state.settings.runnerSecurityMode||'secure';if(mode==='open'&&!confirm(uiText('⚠️ پروژه ZIP با دسترسی شبکه آزاد ساخته می‌شود. هنگام اجرای آن می‌تواند به سایت‌ها و APIها متصل شود و داده ارسال کند. ادامه می‌دهید؟','⚠️ The ZIP project will allow unrestricted network access. When run, it can contact websites/APIs and transmit data. Continue?')))return;
 const {html,css,js}=runnerSource();
 const split=splitRunnerDocument(html);
 const readme='Personal AI Hub - Web project\n\nOpen index.html in a modern browser. The original HTML document structure is preserved. Additional CSS and JavaScript entered in the runner are included as style.css and script.js. The selected runner security policy is embedded in index.html. Secure blocks external scripts and network APIs; compatibility allows external libraries but blocks connect-src; open allows network access. This ZIP does not contain an Android APK or compiler.\n';
 const htmlIsFull=split.full;
 let projectIndex;
 if(htmlIsFull){
   // Keep the original document intact and link the extra CSS/JS without discarding its head or body attributes.
   let source=injectRunnerCsp(String(html||''),state.settings.runnerSecurityMode||'secure');
   if(/<\/head\s*>/i.test(source))source=source.replace(/<\/head\s*>/i,'<link rel="stylesheet" href="style.css"></head>');
   else source=source.replace(/<html\b[^>]*>/i,m=>m+'<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="style.css"></head>');
   if(/<\/body\s*>/i.test(source))source=source.replace(/<\/body\s*>/i,'<script src="script.js"></script></body>');else source+='<script src="script.js"></script>';
   projectIndex=source;
 } else {
   projectIndex='<!doctype html><html lang="'+(/[\u0600-\u06FF]/.test(html)?'fa':'en')+'"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Web project</title>'+runnerCspMeta(state.settings.runnerSecurityMode||'secure',true)+'<link rel="stylesheet" href="style.css"></head><body>'+String(html||'')+'<script src="script.js"></script></body></html>';
 }
 const blob=zipStored([{name:'index.html',content:projectIndex},{name:'style.css',content:css},{name:'script.js',content:js},{name:'README.txt',content:readme}]);
 const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='personal-ai-hub-project.zip';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),3000);registerGeneratedFileRecord('personal-ai-hub-project.zip',blob.size,'application/zip')
 }catch(e){alert(uiText('ساخت بسته ZIP ناموفق بود: ','Could not create ZIP package: ')+(e.message||String(e)))}}

function renderGuide(){
 const fa=state.settings?.language==='fa';
 const chapters=fa?[
  ['فصل اول: آشنایی با AI API Hub',[
   ['AI API Hub چیست؟','AI API Hub یک رابط یکپارچه برای اتصال به سرویس‌ها و مدل‌های گوناگون هوش مصنوعی با کلید API خودتان است. از طریق ارائه‌دهندگان تنظیم‌شده می‌توانید گفت‌وگو کنید، تصویر یا فایل را برای تحلیل بفرستید و از قابلیت‌های دیگری که ارائه‌دهنده و مدل پشتیبانی می‌کنند استفاده کنید.'],
   ['تفاوت با سرویس‌های آماده','این برنامه خودش مدل هوش مصنوعی یا اعتبار رایگان ارائه نمی‌کند؛ شما ارائه‌دهنده و مدل را انتخاب می‌کنید و هزینه، سهمیه، سرعت و محدودیت‌ها تابع حساب و قوانین همان ارائه‌دهنده است.'],
   ['API و API Key','API راه ارتباط نرم‌افزارهاست. API Key کلید محرمانه‌ای است که ارائه‌دهنده برای شناسایی و مجازکردن درخواست‌ها صادر می‌کند. کلید را از وب‌سایت رسمی سرویس بگیرید و با هیچ‌کس به اشتراک نگذارید. اگر افشا شد، آن را از پنل ارائه‌دهنده باطل و جایگزین کنید.']
  ]],
  ['فصل دوم: راه‌اندازی و ارائه‌دهندگان',[
   ['ارائه‌دهنده چیست؟','ارائه‌دهنده (Provider) شرکتی یا سرویسی است که مدل‌های هوش مصنوعی و API را عرضه می‌کند. هر ارائه‌دهنده ممکن است نشانی، پروتکل، روش احراز هویت، مدل‌ها و قابلیت‌های متفاوتی داشته باشد.'],
   ['افزودن ارائه‌دهنده','به «ارائه‌دهندگان API» بروید و افزودن ارائه‌دهنده را انتخاب کنید. نام دلخواه، پروتکل، نشانی پایه API، مسیر Endpoint، روش احراز هویت، API Key و نام مدل را مطابق مستندات رسمی سرویس وارد کنید؛ سپس تنظیمات را ذخیره کنید. در صورت نیاز، قابلیت‌های پشتیبانی‌شده را نیز مشخص کنید.'],
   ['پروتکل و آزمایش اتصال','برخی سرویس‌ها با قالب OpenAI Compatible کار می‌کنند و برخی ساختار اختصاصی دارند. پس از ذخیره، اتصال را آزمایش کنید. Connected فقط نشان می‌دهد آزمون اتصال موفق بوده و تضمین نمی‌کند همه مدل‌ها یا قابلیت‌ها در دسترس باشند. خطاهایی مانند Quota Exceeded معمولاً به سهمیه یا محدودیت حساب مربوط‌اند.']
  ]],
  ['فصل سوم: گفت‌وگو و مدیریت پیام‌ها',[
   ['شروع گفت‌وگو','در بخش «گفت‌وگو» ارائه‌دهنده و مدل فعال را انتخاب کنید، پیام را در کادر بنویسید و ارسال کنید. می‌توانید پرسش، ترجمه، خلاصه‌سازی، آموزش، تحلیل یا ایده‌پردازی درخواست کنید. کیفیت پاسخ به مدل و دستور شما بستگی دارد.'],
   ['پیوست فایل','با زدن دکمه «+»، بخش آپلود فایل در دسترس شما قرار می‌گیرد. از آنجا فایل موردنظر را انتخاب کنید تا به پیام پیوست شود. نوع و اندازه فایل قابل استفاده به امکانات برنامه و پشتیبانی مدل/ارائه‌دهنده بستگی دارد.'],
   ['فراخوانی پیام در گفت‌وگوی جدید','می‌توانید یک پیام از گفت‌وگوی قبلی را با گزینه فراخوانی/ادامه در گفت‌وگوی جدید به مکالمه‌ای جداگانه منتقل کنید و موضوع را از همان نقطه ادامه دهید؛ گفت‌وگوی قبلی نیز جداگانه باقی می‌ماند.'],
   ['پاسخ به پیام مشخص (Reply)','با گزینه Reply می‌توانید به یک پیام مشخص در همان گفت‌وگو پاسخ دهید تا معلوم باشد پاسخ شما به کدام پیام مربوط است.'],
   ['حذف یک پیام','می‌توانید یک پیام مشخص را جداگانه حذف کنید؛ برای این کار لازم نیست کل گفت‌وگو را پاک کنید. حذف پیام با حذف کامل گفت‌وگو متفاوت است.'],
   ['توقف پاسخ','هنگام تولید پاسخ، دکمه توقف را بزنید تا درخواست جاری متوقف شود. توقف ممکن است پاسخ ناقص را باقی بگذارد.']
  ]],
  ['فصل چهارم: تصاویر',[
   ['تحلیل تصویر','اگر مدل انتخاب‌شده ورودی تصویر را پشتیبانی کند، می‌توانید تصویر را ارسال و درباره محتوای آن سؤال کنید؛ مانند توصیف صحنه، خواندن متن یا بررسی نمودار.'],
   ['تولید و ویرایش تصویر','در صورت پشتیبانی API و مدل، می‌توانید توضیح متنی برای تولید تصویر یا تصویر و دستور تغییرات برای ویرایش ارائه کنید. نتیجه به سرویس، مدل، تنظیمات و سهمیه حساب بستگی دارد.'],
   ['هشدار درباره آزمایش','⚠️ ساخت عکس و ویدئو بصورت عملی آزمایش نشده است. وجود گزینه یا تنظیمات مربوط به این قابلیت به‌تنهایی به معنی تأیید عملکرد آن نیست.']
  ]],
  ['فصل پنجم: ویدئو',[
   ['تولید و ویرایش ویدئو','در صورت پشتیبانی ارائه‌دهنده و مدل، تنظیمات API ممکن است امکان ارسال درخواست تولید یا ویرایش ویدئو را فراهم کند. این عملیات می‌تواند زمان‌بر باشد و هزینه یا سهمیه جداگانه داشته باشد.'],
   ['هشدار','⚠️ ساخت عکس و ویدئو بصورت عملی آزمایش نشده است. پیش از استفاده واقعی، مستندات سرویس، هزینه‌ها و محدودیت‌ها را بررسی کنید.']
  ]],
  ['فصل ششم: کدنویسی و اجرای کد',[
   ['کمک در برنامه‌نویسی','از مدل‌های مناسب می‌توانید برای نوشتن و توضیح کد، رفع خطا، طراحی صفحه وب و تبدیل ایده به نمونه اولیه کمک بگیرید.'],
   ['محیط Runner','محیط اجرای کد برای HTML و CSS و JavaScript است. می‌توانید کد را اجرا و خروجی را مشاهده کنید و در صورت طولانی‌شدن اجرا، آن را متوقف کنید. اجرای کد ممکن است منابع دستگاه را مصرف کند.'],
   ['Secure','حالت محدودتر برای امنیت بیشتر است. اسکریپت و ارتباط شبکه‌ای خارجی محدود است و تصاویر اینترنتی مسدودند؛ تصاویر داخلی، داده‌ای (Base64/data) و Blob مجازند.'],
   ['More Compatibility','برای سازگاری بیشتر با کتابخانه‌ها و منابع خارجی است. بارگذاری منابع خارجی می‌تواند نشانی IP و زمان درخواست شما را برای سرور مقصد آشکار کند.'],
   ['Open Access','دسترسی گسترده‌تری به منابع و ارتباطات اینترنتی می‌دهد. کد ناشناس ممکن است داده‌ها را به سرورهای خارجی بفرستد؛ فقط کد قابل اعتماد اجرا کنید.']
  ]],
  ['فصل هفتم: فایل‌ها و پروژه‌ها',[
   ['فایل‌ها','با دکمه «+» در گفت‌وگو می‌توانید فایل پیوست کنید. امکان خواندن یا تحلیل فایل به نوع فایل، اندازه آن و قابلیت‌های مدل انتخاب‌شده بستگی دارد.'],
   ['پروژه‌ها','در بخش پروژه‌ها می‌توانید گفتگوهای مرتبط را سازمان‌دهی و دستورالعمل‌ها و اطلاعات مربوط به یک کار را کنار هم نگه دارید.']
  ]],
  ['فصل هشتم: تنظیمات، امنیت و حریم خصوصی',[
   ['ذخیره‌سازی و ارتباط','گفتگوها، پروژه‌ها و تنظیمات در فضای محلی برنامه نگهداری می‌شوند. درخواست‌های API از برنامه مستقیماً به ارائه‌دهنده انتخاب‌شده ارسال می‌شوند و سرور واسطه اختصاصی AI API Hub در مسیر قرار ندارد. وقتی پیام، تصویر یا فایل را ارسال می‌کنید، محتوای لازم به ارائه‌دهنده منتقل می‌شود و پردازش آن تابع سیاست‌های همان سرویس است.'],
   ['کلیدهای API و پشتیبان','کلید API محرمانه است. دستگاه را ایمن نگه دارید و فایل پشتیبان را در محل امن ذخیره کنید؛ نسخه پشتیبان ممکن است حاوی اطلاعات حساس باشد. رمزگذاری محلی، محافظت مطلق در برابر دستگاه آلوده یا کد مخرب را تضمین نمی‌کند.'],
   ['زبان و تنظیمات','از تنظیمات می‌توانید زبان رابط را بین فارسی و English تغییر دهید. راهنمای داخلی نیز فقط در همین دو زبان ارائه می‌شود و با زبان برنامه هماهنگ است.'],
   ['نکات امنیتی','کلید API را منتشر نکنید؛ کد ناشناس را در Open Access اجرا نکنید؛ اطلاعات حساس را برای سرویس نامطمئن نفرستید؛ از HTTPS استفاده کنید و اعتبارسنجی گواهی TLS را غیرفعال نکنید. سیاست حریم خصوصی ارائه‌دهنده را بخوانید.']
  ]],
  ['فصل نهم: عیب‌یابی',[
   ['اتصال برقرار نمی‌شود','اینترنت، نشانی پایه، Endpoint، کلید API و روش احراز هویت را با مستندات ارائه‌دهنده تطبیق دهید. محدودیت شبکه، CORS یا اختلال سرویس نیز ممکن است مؤثر باشد.'],
   ['Connected است اما پاسخی نمی‌آید','ممکن است مدل در دسترس نباشد، سهمیه تمام شده باشد، قالب درخواست/پاسخ ناسازگار باشد یا شبکه ارتباط را قطع کند. مدل یا ارائه‌دهنده دیگری را آزمایش کنید.'],
   ['تصویر، ویدئو یا فایل کار نمی‌کند','بررسی کنید مدل و حساب شما قابلیت مربوط را پشتیبانی کنند، دسترسی و سهمیه کافی داشته باشید و تنظیمات API با مستندات رسمی مطابق باشد. تولید تصویر و ویدئو در این نسخه عملاً آزمایش نشده است.'],
   ['کد اجرا نمی‌شود','خطای کد و حالت امنیتی Runner را بررسی کنید. ممکن است منابع خارجی در حالت انتخاب‌شده مسدود باشند یا کد به API غیرقابل‌دسترسی وابسته باشد. در صورت کندی، اجرا را متوقف کنید.']
  ]],
  ['فصل دهم: نکات پایانی',[
   ['استفاده مسئولانه','قابلیت‌ها، کیفیت، سرعت و هزینه به ارائه‌دهنده و مدل وابسته‌اند. مستندات رسمی را بررسی کنید، کلیدها را محرمانه نگه دارید، نسخه پشتیبان امن داشته باشید و حالت Runner را متناسب با میزان اعتماد به کد انتخاب کنید.'],
   ['یادآوری','AI API Hub یک رابط چندارائه‌دهنده‌ای است؛ برای استفاده از سرویس‌ها، حساب و کلید API خودتان را به کار می‌برید.']
  ]]
 ]:[
  ['Chapter 1: About AI API Hub',[
   ['What is AI API Hub?','AI API Hub is a unified interface for connecting to different AI services and models using your own API keys. Depending on the configured provider and model, you can chat, submit images or files for analysis, and use other supported capabilities.'],
   ['How is it different from hosted AI apps?','The app does not provide its own AI model or free usage credits. You choose the provider and model. Pricing, quotas, speed and limits depend on your account and that provider.'],
   ['API and API key','An API is a way for software systems to communicate. An API key is a secret credential issued by a provider to identify and authorize requests. Obtain it from the provider’s official website. Never share it. Revoke and replace it if exposed.']
  ]],
  ['Chapter 2: Setup and providers',[
   ['What is a provider?','A provider is a company or service that offers AI models and an API. Providers may use different endpoints, protocols, authentication methods, models and capabilities.'],
   ['Add a provider','Open API Providers and choose to add a provider. Enter a name, protocol, API base URL, endpoint path, authentication method, API key and model name according to the provider’s official documentation. Save the settings and select supported capabilities where needed.'],
   ['Protocol and connection test','Some services use an OpenAI-compatible format; others have their own format. Test the connection after saving. Connected means the connection test succeeded; it does not guarantee that every model or capability is available. Quota Exceeded usually indicates an account quota or usage limit.']
  ]],
  ['Chapter 3: Chat and message controls',[
   ['Start a chat','In Chat, select an enabled provider and model, type your message and send it. You can ask questions, request translation or summaries, learn, analyze information or brainstorm. Results depend on the model and your instructions.'],
   ['Attach a file','Tap the “+” button to open the file-upload section. Choose a file to attach it to your message. Supported types and sizes depend on the app and the selected model/provider.'],
   ['Continue a message in a new chat','You can use the message recall/continue-in-new-chat action on a message from an earlier conversation. Its content is brought into a separate new chat so you can continue the topic there while keeping the original conversation separate.'],
   ['Reply to a message','Use Reply to respond to a specific message in the same conversation, keeping the context of your response clear.'],
   ['Delete one message','You can delete an individual message without deleting the entire conversation. Deleting a message is different from deleting a whole chat.'],
   ['Stop a response','While a response is being generated, tap Stop to cancel the current request. The displayed response may be incomplete.']
  ]],
  ['Chapter 4: Images',[
   ['Image analysis','If the selected model supports image input, attach an image and ask questions about it, such as describing a scene, reading text or examining a chart.'],
   ['Image generation and editing','If supported by the provider and model, you may submit a text prompt to generate an image, or provide an image and editing instructions. Results depend on the service, model, settings and account quota.'],
   ['Testing notice','⚠️ Image and video generation have not been practically tested. The presence of an option or configuration does not mean that its operation has been verified.']
  ]],
  ['Chapter 5: Video',[
   ['Video generation and editing','If supported by the provider and model, API configuration may allow video generation or editing requests. These operations can take time and may have separate costs or quotas.'],
   ['Notice','⚠️ Image and video generation have not been practically tested. Check the provider’s documentation, pricing and limits before relying on these features.']
  ]],
  ['Chapter 6: Coding and code execution',[
   ['AI coding assistance','Suitable models can help write and explain code, troubleshoot errors, design web pages and turn ideas into prototypes.'],
   ['Runner','The code runner supports HTML, CSS and JavaScript. Run code, view its output and stop a long-running execution. Code may consume device resources.'],
   ['Secure','The most restricted mode. External scripts and network connections are limited, and internet-hosted images are blocked. Local images, data/Base64 and Blob images are allowed.'],
   ['More Compatibility','Allows more external resources and libraries. Loading external resources may reveal your IP address and request time to the destination server.'],
   ['Open Access','Provides broader access to internet resources and connections. Untrusted code may send data to external servers. Run only code whose source and behavior you trust.']
  ]],
  ['Chapter 7: Files and projects',[
   ['Files','Use the “+” button in Chat to attach files. Reading or analyzing a file depends on its type, size and the capabilities of the selected model.'],
   ['Projects','Use Projects to organize related conversations and keep instructions and information for a task together.']
  ]],
  ['Chapter 8: Settings, security and privacy',[
   ['Local storage and network requests','Chats, projects and settings are stored in the app’s local storage. API requests are sent directly from the app to the selected provider; there is no dedicated AI API Hub relay server in the request path. When you send a message, image or file, the relevant content is transmitted to that provider and handled under its policies.'],
   ['API keys and backups','API keys are confidential. Secure your device and keep backups in a safe place; a backup may contain sensitive information. Local encryption does not guarantee complete protection against a compromised device or malicious code.'],
   ['Language and settings','You can switch the interface between Persian and English in Settings. The built-in guide is available only in these two languages and follows the app language.'],
   ['Security reminders','Do not publish API keys. Do not run unknown code in Open Access. Do not send sensitive information to untrusted services. Use HTTPS and do not disable TLS certificate validation. Read the provider’s privacy policy.']
  ]],
  ['Chapter 9: Troubleshooting',[
   ['Connection fails','Check your internet connection, base URL, endpoint, API key and authentication method against the provider’s documentation. Network restrictions, CORS or a provider outage may also be responsible.'],
   ['Connected but no response','The model may be unavailable, your quota may be exhausted, the request/response format may be incompatible, or the network may have interrupted the request. Try another model or provider.'],
   ['Image, video or file feature fails','Confirm that your model and account support the capability, that you have access and quota, and that the API configuration matches official documentation. Image and video generation have not been practically tested in this version.'],
   ['Code does not run','Check the code for errors and verify that the selected Runner security mode permits the resources it needs. External resources or APIs may be blocked. Stop execution if it becomes unresponsive.']
  ]],
  ['Chapter 10: Final notes',[
   ['Responsible use','Capabilities, quality, speed and cost depend on the provider and model. Read official documentation, protect API keys, keep secure backups and choose a Runner mode appropriate to how much you trust the code.'],
   ['Reminder','AI API Hub is a multi-provider interface. You use your own provider accounts and API keys to access AI services.']
  ]]
 ];
 const html=chapters.map((ch,i)=>`<details class="guide-chapter" ${i===0?'open':''}><summary>${esc(ch[0])}</summary><div class="guide-content">${ch[1].map(x=>`<section><h4>${esc(x[0])}</h4><p>${esc(x[1])}</p></section>`).join('')}</div></details>`).join('');
 shell(`<h2>${fa?'راهنمای استفاده از AI API Hub':'AI API Hub User Guide'}</h2><div class="card guide-intro"><p>${fa?'این راهنما برای آشنایی با برنامه و امکانات آن تهیه شده است. برای مطالعه هر موضوع، فصل مربوط را باز کنید. راهنما داخل برنامه قرار دارد و برای خواندن آن به اینترنت نیاز ندارید.':'This guide explains the app and its features. Expand a chapter to read about a topic. The guide is included in the app and does not require an internet connection.'}</p><p class="muted small">${fa?'راهنما فقط به فارسی و انگلیسی ارائه می‌شود و زبان آن با زبان رابط برنامه تغییر می‌کند.':'The guide is available only in Persian and English and follows the app interface language.'}</p></div>${html}`);
}
let firstRunIntroStep=0;
function dismissFirstRunIntro(){try{localStorage.setItem('ai_api_hub_intro_seen_1_0_0','1')}catch{}document.getElementById('first-run-intro')?.remove()}
function renderFirstRunIntroStep(){
 const overlay=document.getElementById('first-run-intro');if(!overlay)return;
 const fa=state.settings?.language==='fa';
 const steps=fa?[
  ['به AI API Hub خوش آمدید','AI API Hub یک کلاینت یکپارچه برای اتصال مستقیم به ارائه‌دهندگان و مدل‌های گوناگون هوش مصنوعی است. این برنامه خودش مدل یا اعتبار رایگان ارائه نمی‌کند؛ شما سرویس و مدل موردنظرتان را انتخاب می‌کنید.'],
  ['اتصال با API Key شخصی','برای استفاده، در بخش «ارائه‌دهندگان API» سرویس موردنظر را تنظیم کنید و API Key خودتان را وارد کنید. درخواست‌ها مستقیماً از برنامه به ارائه‌دهنده انتخابی ارسال می‌شوند؛ کلید خود را محرمانه نگه دارید.'],
  ['بخش‌های اصلی برنامه','در «گفتگو» با مدل‌ها مکالمه کنید و فایل بفرستید؛ در «پروژه‌ها» کارها را سازمان‌دهی کنید؛ در «اجرای کد» کدهای HTML، CSS و JavaScript را آزمایش کنید؛ و در «امنیت» و «تنظیمات» گزینه‌های مربوط را مدیریت کنید. امکانات در دسترس به ارائه‌دهنده و مدل انتخابی بستگی دارد.'],
  ['راهنمای کامل','برای آشنایی بیشتر با امکانات برنامه و آموزش کار با هر بخش، به «راهنمای استفاده» در انتهای منو، بعد از «تنظیمات»، مراجعه کنید. این راهنما به‌صورت آفلاین در دسترس است.']
 ]:[
  ['Welcome to AI API Hub','AI API Hub is a unified client for connecting directly to different AI providers and models. The app does not provide its own AI model or free credits; you choose the service and model you want to use.'],
  ['Connect with your own API key','To get started, configure a service in “API Providers” and enter your own API key. Requests are sent directly from the app to the selected provider. Keep your API key private.'],
  ['Main areas of the app','Use “Chat” to talk with models and attach files; “Projects” to organize your work; “Code Runner” to test HTML, CSS and JavaScript; and “Security” and “Settings” to manage related options. Available features depend on the provider and model you select.'],
  ['Full user guide','For more information and step-by-step instructions for every area, open “User Guide” at the end of the menu, after “Settings”. The guide is available offline.']
 ];
 const item=steps[firstRunIntroStep];
 overlay.innerHTML=`<div class="first-run-card" role="dialog" aria-modal="true" aria-labelledby="first-run-title"><div class="first-run-progress">${firstRunIntroStep+1} / ${steps.length}</div><h2 id="first-run-title">${item[0]}</h2><p>${item[1]}</p><div class="first-run-actions">${firstRunIntroStep>0?`<button class="btn" onclick="firstRunIntroBack()">${fa?'قبلی':'Back'}</button>`:''}<button class="btn primary" onclick="firstRunIntroNext()">${firstRunIntroStep===steps.length-1?(fa?'پایان معرفی':'Finish introduction'):(fa?'بعدی':'Next')}</button></div></div>`;
}
function firstRunIntroNext(){if(firstRunIntroStep<3){firstRunIntroStep++;renderFirstRunIntroStep()}else dismissFirstRunIntro()}
function firstRunIntroBack(){if(firstRunIntroStep>0){firstRunIntroStep--;renderFirstRunIntroStep()}}
function showFirstRunIntro(){
 firstRunIntroStep=0;
 const overlay=document.createElement('div');overlay.id='first-run-intro';overlay.className='first-run-overlay';
 document.body.appendChild(overlay);renderFirstRunIntroStep();
}
function renderSettings(){
 const lang=state.settings.language||'en',fa=lang==='fa';
 shell(`<h2>${fa?'تنظیمات':'Settings'}</h2>
 <div class="card"><h3>${fa?'زبان رابط کاربری':'Interface language'}</h3><p class="muted">${fa?'این انتخاب فقط زبان رابط برنامه را تغییر می‌دهد و متن گفتگوها یا پاسخ مدل‌ها را ترجمه نمی‌کند.':'This changes the app interface only. It does not translate chats or model responses.'}</p><label>${fa?'زبان برنامه':'App language'}</label><select id="app-language" onchange="changeAppLanguage(this.value)"><option value="en" ${lang==='en'?'selected':''}>English</option><option value="fa" ${lang==='fa'?'selected':''}>فارسی</option></select></div>
 <div class="card"><h3>${fa?'دستورالعمل‌های سفارشی':'Custom Instructions'}</h3><p class="muted">${fa?'برای گفتگوهای مستقل و پروژه‌ها اعمال می‌شود. دستور پروژه حفظ می‌شود و درخواست مشخص فعلی بر دستور عمومی متعارض اولویت دارد.':'Applied to standalone and project chats. Project instructions remain separate, and a specific current request takes priority over conflicting global instructions.'}</p><label>${fa?'دستورالعمل‌های عمومی':'Global instructions'}</label><textarea id="custom-instructions" rows="6" placeholder="${fa?'مثلاً: همیشه فارسی روان و طبیعی بنویس.':'For example: Write in clear, natural English unless I ask otherwise.'}">${esc(state.settings.customInstructions||'')}</textarea><div class="row"><button class="btn primary" onclick="saveCustomInstructions()">${fa?'ذخیره دستورالعمل‌ها':'Save instructions'}</button><button class="btn danger" onclick="clearCustomInstructions()">${fa?'پاک‌کردن':'Clear'}</button></div></div>
 <div class="card"><h3>${fa?'اصلاح خودکار پاسخ خراب':'Automatic response repair'}</h3><p class="muted">${fa?'اصلاح خودکار فقط برای نشانه‌های قوی خرابی متن انجام می‌شود. اصطلاحات فنی، نام مدل‌ها، کد، URL و واژه انگلیسی به‌تنهایی دلیل اصلاح نیستند. با خاموش‌کردن این گزینه، درخواست دوم برای اصلاح خودکار ارسال نمی‌شود. تشخیص همیشه بی‌نقص نیست.':'Automatic repair is reserved for strong signs of text corruption. Technical terms, model names, code, URLs, or English words alone do not trigger it. When disabled, no second request is sent for automatic repair. Detection is not perfect.'}</p><label><input id="auto-repair" type="checkbox" ${state.settings.autoRepair!==false?'checked':''} onchange="setAutoRepair(this.checked)"> ${fa?'فعال‌بودن اصلاح خودکار پاسخ‌های واقعاً خراب':'Enable automatic repair of genuinely corrupted responses'}</label><p class="muted small">${fa?'در صورت خاموش‌بودن، پاسخ اولیه بدون درخواست بازنویسی خودکار نمایش داده می‌شود.':'When off, the original response is shown without an automatic rewrite request.'}</p></div>`);
}
async function changeAppLanguage(lang){state.settings.language=['en','fa'].includes(lang)?lang:'en';await saveAppSettings();document.documentElement.lang=state.settings.language;document.documentElement.dir=state.settings.language==='fa'?'rtl':'ltr';document.title=state.settings.language==='fa'?'هاب هوش مصنوعی شخصی':'Personal AI Hub';render();}
async function saveCustomInstructions(){state.settings.customInstructions=document.getElementById('custom-instructions')?.value||'';if(await saveAppSettings())alert(state.settings.language==='fa'?'دستورالعمل‌ها ذخیره شدند.':'Custom instructions saved.');renderSettings();}
async function clearCustomInstructions(){if(!confirm(state.settings.language==='fa'?'دستورالعمل‌های سفارشی پاک شوند؟':'Clear custom instructions?'))return;state.settings.customInstructions='';await saveAppSettings();renderSettings();}
async function setAutoRepair(enabled){state.settings.autoRepair=!!enabled;await saveAppSettings();}
function renderSecurity(){shell(`<h2>امنیت و حریم خصوصی</h2><div class="card"><ul><li>تنظیمات، پروژه‌ها و کلیدهای API در حافظه محلی مرورگر ذخیره می‌شوند، نه در فایل‌های Cloudflare Pages.</li>${state.secureStorage.mode==='keystore'?'<li>کلیدهای API در Android Keystore با EncryptedSharedPreferences ذخیره می‌شوند؛ کلید هرگز از Keystore خارج نمی‌شود. این محافظت در برابر خواندن کلید از حافظه دستگاه است، اما در برابر اسکریپت مخرب هم‌مبدأ در حال اجرا محافظت کامل نمی‌دهد، چون جاوااسکریپت برای فراخوانی API به کلید متن نیاز دارد.</li>':'<li>کلیدهای API با AES-GCM در IndexedDB رمزگذاری می‌شوند؛ این کار در برابر اسکریپت مخرب هم‌مبدأ یا دستگاه آلوده محافظت کامل نمی‌دهد.</li>'}<li>چت‌ها، پروژه‌ها و تنظیمات محلی ذخیره می‌شوند.</li><li>مدیریت فایل‌ها: فایل‌ها در IndexedDB نسخه ۲ با هش SHA-256 و ارجاع‌های مستقل ذخیره می‌شوند؛ بکاپ نسخه ۳ محتوای واقعی فایل‌ها (تا ۱۰ مگابایت برای هر فایل) را هم شامل می‌شود.</li><li>این نسخه VPS/Proxy/Relay ندارد.</li><li>APIها مستقیماً از مرورگر فراخوانی می‌شوند؛ برخی سرویس‌ها ممکن است به‌دلیل CORS اجازه ندهند.</li>${state.secureStorage.mode==='keystore'?'<li>ذخیره امن Keystore فعال است و کلیدهای قدیمی IndexedDB پس از مهاجرت حذف شدند. پشتیبان رمزگذاری‌شده (v3) مستقل از Keystore است تا بازیابی بین دستگاه‌ها ممکن بماند.</li>':state.secureStorage.mode==='indexeddb-fallback'?'<li>هشدار: پل Keystore در این دستگاه در دسترس نبود؛ کلیدها با مسیر قدیمی IndexedDB (AES-GCM) ذخیره می‌شوند. این یک بازگشتِ آشکار است، نه پنهان؛ وضعیت دقیق در همین صفحه نمایش داده می‌شود.</li>':state.secureStorage.mode==='indexeddb'?'<li>در مرورگر وب، Keystore اندروید وجود ندارد؛ کلیدها با AES-GCM در IndexedDB ذخیره می‌شوند.</li>':'<li>وضعیت ذخیره امن هنوز مشخص نیست.</li>'}</ul></div><div class="card"><button class="btn danger" onclick="clearChats()">حذف همه چت‌ها</button> <button class="btn" onclick="clearCredentials()">حذف کلیدهای API</button> <button class="btn danger" onclick="clearAll()">پاک‌سازی همه داده‌ها</button></div><div class="card"><h3>گزارش تشخیصی پاسخ‌های API</h3><p class="muted small">گزارش‌ها فقط در همین مرورگر ذخیره می‌شوند (حداکثر ۲۵۰ رویداد). متن کامل درخواست، متن چت، تصویر، کلید API و بدنه کامل پاسخ ذخیره نمی‌شود؛ فقط در صورت مشاهده عبارت Safety، همان عبارت کوتاه ثبت می‌شود. برای بررسی، پس از بروز مشکل فایل گزارش را دانلود کنید.</p><div class="row"><button class="btn primary" onclick="exportDiagnosticLogs()">دانلود گزارش تشخیصی</button><button class="btn danger" onclick="clearDiagnosticLogs()">پاک‌کردن گزارش‌ها</button></div><div class="muted small">گزارش شامل زمان، نوع درخواست، مدل تنظیم‌شده، وضعیت HTTP، شناسه/مدل برگشتی در صورت وجود، ساختار کلی پاسخ، تعداد رویدادهای Streaming، طول پاسخ و خطاهاست. پاسخ‌هایی که عبارت «User Safety: safe / Response Safety: safe» را به‌جای پاسخ معمول برمی‌گردانند، برای بررسی علامت‌گذاری می‌شوند و خودکار خطای API محسوب نمی‌شوند. خطای API که پس از دریافت بخشی از جریان رخ دهد نیز به‌عنوان شکست ثبت می‌شود؛ طول پاسخ ناقص، مدل واقعی، شناسه درخواست و نوع خطا ثبت می‌شوند، بدون ذخیره متن کامل چت، تصویر یا کلید API.</div></div><div class="card muted">در وب‌اپ، کد جاوااسکریپت صفحه برای ارسال درخواست به API به کلید دسترسی دارد; در نتیجه کلید در برابر صفحه مخرب یا اسکریپت آلوده کاملاً محافظت‌شده نیست.</div>`)}
function clearChats(){if(confirm('همه گفتگوها حذف شوند؟')){state.chats=[];state.projects.forEach(p=>p.chatIds=[]);saveSafe();saveProjects();renderSecurity()}}
function clearCredentials(){if(!confirm('تمام کلیدهای API ذخیره‌شده در این مرورگر حذف شوند؟'))return;state.credentialSession={};saveCredentials();renderSecurity()}
async function clearAll(){if(!confirm('تمام داده‌های محلی شامل Providerها، گفتگوها، پروژه‌ها و کلیدها پاک شوند؟'))return;try{if(state.secureStorage.mode==='keystore'){try{var _list=await secureStorageCall('listProviderIds',{});for(var _i=0;_i<((_list&&_list.providerIds)||[]).length;_i++){try{await secureStorageCall('deleteCredential',{providerId:_list.providerIds[_i]})}catch(e){}}}catch(e){}}await Promise.all(['main','projects','credentialsEncrypted','credentialCryptoKey','deviceProfile','appSettings','secureStorageState'].map(dbDelete));await idbClear(FILE_STORE);await idbClear(REF_STORE)}catch{}localStorage.removeItem(STORAGE_KEY);localStorage.removeItem(PROJECTS_KEY);localStorage.removeItem(CREDENTIALS_KEY);state.providers=[];state.chats=[];state.projects=[];state.filesCache=[];state.fileRefsCache=[];state.credentialSession={};state.secureStorage={mode:'unknown',migrated:false,invalidated:false,warningShown:false,decryptFailed:false};state.idCounters={nextChatCode:'1000',nextTurnCode:'1'};state.deviceProfile={name:'',cpu:'',cores:'',ramGb:'',os:'',browser:''};state.settings={language:'en',customInstructions:'',autoRepair:true};document.documentElement.lang='en';document.documentElement.dir='ltr';seed();renderSecurity()}
async function installPwa(){if('serviceWorker'in navigator)try{await navigator.serviceWorker.register('./sw.js')}catch{}alert('از منوی مرورگر گزینه Add to Home screen را انتخاب کنید.')}
(async()=>{let introSeen=false;try{introSeen=localStorage.getItem('ai_api_hub_intro_seen_1_0_0')==='1'}catch{}await loadAll();seed();render();if(!introSeen)showFirstRunIntro()})().catch(e=>{console.error(e);app.innerHTML='<div class="card">خطا در بارگذاری داده‌های محلی. صفحه را دوباره باز کنید.</div>'});

/* ===== AI API Hub v1.0.3/v1.0.4 additions =====
 * Function declarations only at top level (hoisted), so they can be
 * called from loadAll()/render() even though this block is appended
 * at the end of app.js. Browser state lives in `state`; the pure
 * logic lives in window.PAH103 (pah103.js) and is unit-tested.
 */

/* ---- IndexedDB v2 stores ---- */
function idbPut(store, value) {
  return openAppDB().then(function (db) {
    return new Promise(function (resolve, reject) {
      var tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).put(value);
      tx.oncomplete = function () { resolve(true); };
      tx.onerror = function () { reject(tx.error || new Error('IndexedDB write failed')); };
      tx.onabort = function () { reject(tx.error || new Error('IndexedDB transaction aborted')); };
    });
  });
}
function idbGetAll(store) {
  return openAppDB().then(function (db) {
    return new Promise(function (resolve, reject) {
      var tx = db.transaction(store, 'readonly');
      var req = tx.objectStore(store).getAll();
      req.onsuccess = function () { resolve(req.result || []); };
      req.onerror = function () { reject(req.error); };
    });
  });
}
function idbDelete(store, key) {
  return openAppDB().then(function (db) {
    return new Promise(function (resolve, reject) {
      var tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).delete(key);
      tx.oncomplete = function () { resolve(true); };
      tx.onerror = function () { reject(tx.error); };
    });
  });
}
function idbClear(store) {
  return openAppDB().then(function (db) {
    return new Promise(function (resolve, reject) {
      var tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).clear();
      tx.oncomplete = function () { resolve(true); };
      tx.onerror = function () { reject(tx.error); };
    });
  });
}
async function refreshFileCaches() {
  try { state.filesCache = await idbGetAll(FILE_STORE); } catch (e) { state.filesCache = state.filesCache || []; }
  try { state.fileRefsCache = await idbGetAll(REF_STORE); } catch (e) { state.fileRefsCache = state.fileRefsCache || []; }
  state._filesLoaded = true;
  return { files: state.filesCache, refs: state.fileRefsCache };
}
function formatBytes(n) {
  var size = Number(n || 0);
  if (!size) return '0 B';
  var units = ['B', 'KB', 'MB', 'GB'];
  var i = 0;
  while (size >= 1024 && i < units.length - 1) { size /= 1024; i++; }
  return (i === 0 ? String(Math.round(size)) : size.toFixed(1)) + ' ' + units[i];
}
function fileStatusLabel(status) {
  var en = state.settings && state.settings.language === 'en';
  var map = en
    ? { healthy: 'Healthy', incomplete: 'Incomplete', missing: 'Missing', corrupt: 'Corrupt', encrypted: 'Encrypted', 'needs-reselection': 'Needs re-selection' }
    : { healthy: 'سالم', incomplete: 'ناقص', missing: 'مفقود', corrupt: 'خراب', encrypted: 'رمزگذاری‌شده', 'needs-reselection': 'نیازمند انتخاب مجدد' };
  return map[status] || status || '—';
}
async function hashOfString(input) {
  try { return await PAH103.sha256Hex(input); }
  catch (e) {
    var len = typeof input === 'string' ? input.length : (input && input.length) || 0;
    return 'no-crypto:' + len;
  }
}

/* ---- File registration (real content, chunked text extraction) ---- */
async function registerFileFromFile(file, opts) {
  opts = opts || {};
  var cls = PAH103.classifyFile({ name: file.name, type: file.type, size: file.size });
  var guards = PAH103.checkFileGuards({ size: file.size });
  if (!guards.ok) throw new Error(guards.reasons.join('; '));
  if (opts.cancelToken && opts.cancelToken.cancelled) throw new Error('cancelled');
  var content = null, truncated = false, extractionDetail = null, extractionError = null, extractionFailed = false;
  if (cls.canExtract) {
    var extName = PAH103.extensionOf(file.name);
    var ext104 = (typeof PAH104 !== 'undefined' ? PAH104 : null);
    if (ext104 && ['pdf', 'docx', 'odt', 'xlsx', 'xls', 'ods', 'pptx', 'odp', 'zip'].indexOf(extName) !== -1) {
      try {
        var extResult = await ext104.extractFileContent(file, {}, opts);
        content = extResult.text; truncated = !!extResult.truncated; extractionDetail = extResult.detail;
        if (opts.onProgress) opts.onProgress(1);
      } catch (ex) { extractionFailed = true; extractionError = String(ex.message || ex); content = null; }
    } else {
      var text = '';
      var chunkSize = PAH103.LIMITS.CHUNK_BYTES;
      var limit = Math.min(file.size, PAH103.LIMITS.MAX_EXTRACT_BYTES);
      var offset = 0;
      while (offset < limit) {
        if (opts.cancelToken && opts.cancelToken.cancelled) throw new Error('cancelled');
        var slice = file.slice(offset, Math.min(file.size, offset + chunkSize));
        text += await slice.text();
        offset += chunkSize;
        if (opts.onProgress) opts.onProgress(Math.min(1, offset / Math.max(1, limit)));
        if (text.length > PAH103.LIMITS.MAX_EXTRACT_CHARS) { text = text.slice(0, PAH103.LIMITS.MAX_EXTRACT_CHARS); truncated = true; break; }
      }
      content = text;
    }
  }
  var buf = await file.arrayBuffer();
  var hash = await hashOfString(new Uint8Array(buf));
  await refreshFileCaches();
  var existing = (state.filesCache || []).find(function (f) { return f.hash && f.hash === hash; });
  var id = existing ? existing.id : ('file_' + String(hash).replace(/[^a-zA-Z0-9]/g, '').slice(0, 24));
  var rec = { id: id, hash: hash, hashBasis: 'bytes', name: file.name, type: file.type, size: file.size, createdAt: Date.now(), status: extractionFailed ? PAH103.FILE_STATUS.INCOMPLETE : PAH103.FILE_STATUS.HEALTHY, content: content, truncated: truncated, extraction: extractionDetail, extractionError: extractionError, supportLevel: cls.supportLevel, category: cls.category, source: opts.source || 'file', hasBlob: true, blob: file };
  await idbPut(FILE_STORE, rec);
  await refreshFileCaches();
  return { file: rec, deduped: !!existing, classification: cls };
}
async function registerProjectFile(file, projectId) {
  var result = await registerFileFromFile(file, { source: 'project' });
  var ref = { refId: uid('ref'), fileId: result.file.id, kind: 'project', projectId: projectId };
  await idbPut(REF_STORE, ref);
  await refreshFileCaches();
  return { file: result.file, ref: ref, deduped: result.deduped, classification: result.classification };
}
async function registerChatAttachments(chat, userMessage, attachments, files) {
  if (!attachments || !attachments.length) return;
  var messageIndex = chat.messages.indexOf(userMessage);
  for (var i = 0; i < attachments.length; i++) {
    var a = attachments[i];
    if (a.fileId) continue;
    var payload = a.image || a.video || a.content || null;
    var matchedFile = (files || []).find(function (f) { return f.name === a.name && Number(f.size) === Number(a.size); }) || null;
    var rec, hash = null;
    if (payload) {
      hash = await hashOfString(payload);
      await refreshFileCaches();
      var existing = (state.filesCache || []).find(function (f) { return f.hash && f.hash === hash; });
      if (existing) { rec = existing; }
      else {
        rec = { id: 'file_' + String(hash).replace(/[^a-zA-Z0-9]/g, '').slice(0, 24), hash: hash, hashBasis: 'content-string', name: a.name || 'attachment', type: a.type || '', size: Number(a.size || 0), createdAt: Date.now(), status: a.fileStatus === 'incomplete' ? PAH103.FILE_STATUS.INCOMPLETE : PAH103.FILE_STATUS.HEALTHY, content: a.content || null, truncated: !!a.extraction?.truncated, extraction: a.extraction || null, extractionError: a.extractionError || null, supportLevel: a.supportLevel || (PAH103.classifyFile({ name: a.name, type: a.type, size: a.size }).supportLevel), category: PAH103.classifyFile({ name: a.name, type: a.type, size: a.size }).category, source: 'chat-attachment', hasBlob: !!matchedFile, blob: matchedFile || null };
        await idbPut(FILE_STORE, rec);
      }
    } else {
      rec = { id: uid('file'), hash: null, name: a.name || 'attachment', type: a.type || '', size: Number(a.size || 0), createdAt: Date.now(), status: PAH103.FILE_STATUS.INCOMPLETE, content: null, extraction: a.extraction || null, extractionError: a.extractionError || null, supportLevel: a.supportLevel || 'detected-only', category: PAH103.classifyFile({ name: a.name, type: a.type, size: a.size }).category, source: 'chat-attachment', hasBlob: !!matchedFile, blob: matchedFile || null };
      await idbPut(FILE_STORE, rec);
    }
    var ref = { refId: uid('ref'), fileId: rec.id, kind: 'chat-attachment', chatId: chat.id, messageIndex: messageIndex, messageCode: userMessage.messageCode || null };
    await idbPut(REF_STORE, ref);
    a.fileId = rec.id;
    a.refId = ref.refId;
  }
  await refreshFileCaches();
}
function registerGeneratedFile(name, content, type) {
  var rec = { id: uid('file'), hash: null, name: name, type: type || 'text/html', size: String(content || '').length, createdAt: Date.now(), status: PAH103.FILE_STATUS.HEALTHY, content: String(content || ''), supportLevel: 'extract', category: 'text-code', source: 'generated', hasBlob: false, blob: null };
  return idbPut(FILE_STORE, rec).then(refreshFileCaches).catch(function (e) { console.warn('Generated file could not be registered', e); });
}
function registerGeneratedFileRecord(name, size, type) {
  var rec = { id: uid('file'), hash: null, name: name, type: type || 'application/zip', size: Number(size || 0), createdAt: Date.now(), status: PAH103.FILE_STATUS.HEALTHY, content: null, supportLevel: 'detected-only', category: 'archive', source: 'generated', hasBlob: false, blob: null, note: 'Exported file lives in the downloaded file; only its record is kept here.' };
  return idbPut(FILE_STORE, rec).then(refreshFileCaches).catch(function (e) { console.warn('Generated file record could not be registered', e); });
}

/* ---- Three independent deletes ---- */
async function deleteFileRefOnly(refId) {
  if (!refId) return false;
  await idbDelete(REF_STORE, refId);
  state.fileRefsCache = (state.fileRefsCache || []).filter(function (r) { return r.refId !== refId; });
  return true;
}
function refsForFileId(fileId) {
  return (state.fileRefsCache || []).filter(function (r) { return r.fileId === fileId; });
}
function refDescription(r) {
  if (r.kind === 'project') {
    var p = state.projects.find(function (x) { return x.id === r.projectId; });
    return 'پروژه: ' + (p ? p.name : (r.projectId || '—'));
  }
  var c = state.chats.find(function (x) { return x.id === r.chatId; });
  return 'گفتگو: ' + (c ? c.title : (r.chatId || '—')) + (r.messageCode ? ' · پیام ' + r.messageCode : '');
}
async function deleteMasterFile(fileId) {
  var rec = (state.filesCache || []).find(function (f) { return f.id === fileId; });
  if (!rec) { alert('فایل پیدا نشد.'); return; }
  var refs = refsForFileId(fileId);
  var summary = refs.length ? refs.map(refDescription).join('\n') : 'ارجاعی ثبت نشده است.';
  if (!confirm('فایل اصلی «' + rec.name + '» حذف شود؟\n\nارجاع‌ها:\n' + summary + '\n\nپیوست‌های مرتبط از پیام‌ها پاک و فایل‌های پروژه مرتبط حذف می‌شوند. نسخه‌ای که قبلاً به حافظه عمومی گوشی صادر کرده‌اید دست نمی‌خورد.')) return;
  for (var ci = 0; ci < state.chats.length; ci++) {
    var chat = state.chats[ci];
    (chat.messages || []).forEach(function (m) {
      (m.attachments || []).forEach(function (a) {
        if (a.fileId === fileId) {
          delete a.image; delete a.video; delete a.content;
          a.status = 'missing'; a.note = 'فایل اصلی حذف شد؛ محتوای پیوست پاک شد.';
        }
      });
      var remainingImage = (m.attachments || []).find(function (a) { return a.image; });
      if (!remainingImage && m.image) {
        var stillHas = (m.attachments || []).some(function (a) { return a.fileId === fileId; });
        if (stillHas) m.image = null;
      }
    });
  }
  state.projects.forEach(function (p) { p.files = (p.files || []).filter(function (f) { return f.fileId !== fileId; }); });
  for (var ri = 0; ri < refs.length; ri++) { try { await idbDelete(REF_STORE, refs[ri].refId); } catch (e) {} }
  try { await idbDelete(FILE_STORE, fileId); } catch (e) {}
  saveSafe(); saveProjects();
  await refreshFileCaches();
  if (state.view === 'files') renderFiles(); else render();
}
async function deleteSelectedMasterFiles() {
  var selected = (state.filesView && state.filesView.selected) || [];
  if (!selected.length) { alert('ابتدا فایل‌هایی را انتخاب کنید.'); return; }
  var totalRefs = selected.reduce(function (n, id) { return n + refsForFileId(id).length; }, 0);
  if (!confirm(selected.length + ' فایل اصلی با ' + totalRefs + ' ارجاع حذف شوند؟ این عملیات پیوست‌های مرتبط را هم پاک می‌کند.')) return;
  for (var i = 0; i < selected.length; i++) {
    var rec = (state.filesCache || []).find(function (f) { return f.id === selected[i]; });
    if (!rec) continue;
    var refs = refsForFileId(rec.id);
    state.chats.forEach(function (chat) {
      (chat.messages || []).forEach(function (m) {
        (m.attachments || []).forEach(function (a) {
          if (a.fileId === rec.id) { delete a.image; delete a.video; delete a.content; a.status = 'missing'; a.note = 'فایل اصلی حذف شد؛ محتوای پیوست پاک شد.'; }
        });
      });
    });
    state.projects.forEach(function (p) { p.files = (p.files || []).filter(function (f) { return f.fileId !== rec.id; }); });
    for (var j = 0; j < refs.length; j++) { try { await idbDelete(REF_STORE, refs[j].refId); } catch (e) {} }
    try { await idbDelete(FILE_STORE, rec.id); } catch (e) {}
  }
  state.filesView.selected = [];
  saveSafe(); saveProjects();
  await refreshFileCaches();
  renderFiles();
}
function showFileUsage(fileId) {
  var rec = (state.filesCache || []).find(function (f) { return f.id === fileId; });
  var refs = refsForFileId(fileId);
  var text = refs.length ? refs.map(refDescription).join('\n') : 'ارجاعی ثبت نشده است.';
  alert('فایل: ' + (rec ? rec.name : fileId) + '\nوضعیت: ' + fileStatusLabel(rec ? rec.status : '') + '\n\nمحل استفاده:\n' + text);
}

/* ---- Central File Manager view ---- */
function setFilesQuery(value) { state.filesView.query = value; renderFiles(); }
function setFilesFilter(value) { state.filesView.filter = value; renderFiles(); }
function setFilesSort(value) { state.filesView.sort = value; renderFiles(); }
function toggleFileSelection(id, checked) {
  var sel = state.filesView.selected || (state.filesView.selected = []);
  if (checked && sel.indexOf(id) === -1) sel.push(id);
  if (!checked) state.filesView.selected = sel.filter(function (x) { return x !== id; });
  var el = document.getElementById('files-selected-count');
  if (el) el.textContent = String(state.filesView.selected.length);
}
function renderFiles() {
  if (!state._filesLoaded) {
    shell('<h2>مدیریت فایل‌ها</h2><div class="card">در حال بارگذاری فهرست فایل‌ها…</div>');
    refreshFileCaches().then(function () { if (state.view === 'files') renderFiles(); });
    return;
  }
  var view = state.filesView || { query: '', sort: 'date', filter: 'all', selected: [] };
  state.filesView = view;
  var q = String(view.query || '').toLowerCase();
  var files = (state.filesCache || []).slice();
  files = files.filter(function (f) {
    if (q && !(String(f.name || '').toLowerCase().includes(q) || String(f.type || '').toLowerCase().includes(q))) return false;
    if (view.filter === 'missing') return ['missing', 'needs-reselection', 'incomplete', 'corrupt'].indexOf(f.status) !== -1;
    if (view.filter === 'images') return f.category === 'image';
    if (view.filter === 'documents') return ['text-code', 'spreadsheet-text', 'document', 'spreadsheet', 'presentation'].indexOf(f.category) !== -1;
    if (view.filter === 'archives') return f.category === 'archive' || f.category === 'package';
    if (view.filter === 'temp') return f.source === 'temp';
    if (view.filter === 'generated') return f.source === 'generated';
    if (view.filter === 'backup') return f.source === 'backup-internal';
    return true;
  });
  files.sort(function (a, b) {
    if (view.sort === 'name') return String(a.name || '').localeCompare(String(b.name || ''));
    if (view.sort === 'size') return Number(b.size || 0) - Number(a.size || 0);
    if (view.sort === 'type') return String(a.type || a.category || '').localeCompare(String(b.type || b.category || ''));
    return Number(b.createdAt || 0) - Number(a.createdAt || 0);
  });
  var rows = files.map(function (f) {
    var refs = refsForFileId(f.id);
    var usage = refs.length ? refs.slice(0, 3).map(refDescription).join(' · ') + (refs.length > 3 ? ' · …' : '') : 'بدون ارجاع';
    var cls = PAH103.classifyFile({ name: f.name, type: f.type, size: f.size });
    return '<div class="card files-row"><label><input type="checkbox" ' + ((view.selected || []).indexOf(f.id) !== -1 ? 'checked' : '') + ' onchange="toggleFileSelection(\'' + f.id + '\',this.checked)"> انتخاب</label>'
      + '<div><b>' + esc(f.name) + '</b><div class="muted small">' + esc(f.type || f.category || 'file') + ' · ' + esc(f.extension || cls.extension || '') + ' · ' + formatBytes(f.size) + ' · ' + new Date(Number(f.createdAt || Date.now())).toLocaleDateString() + '</div>'
      + '<div class="muted small">وضعیت: ' + fileStatusLabel(f.status) + ' · پشتیبانی: ' + esc(f.supportLevel || cls.supportLevel) + (f.truncated ? ' · متن استخراج‌شده کوتاه شد' : '') + (f.extraction ? ' · ' + esc(extractionSummary(f.extraction)) : '') + (f.extractionError ? ' · استخراج ناموفق: ' + esc(f.extractionError) : '') + '</div>'
      + '<div class="muted small" title="' + esc(f.hash || '') + '">SHA-256: ' + esc(f.hash ? f.hash.slice(0, 16) + '…' : '—') + '</div>'
      + '<div class="muted small">استفاده: ' + esc(usage) + ' (' + refs.length + ' ارجاع)</div></div>'
      + '<div class="row"><button class="btn" onclick="showFileUsage(\'' + f.id + '\')">نمایش کاربرد</button><button class="btn danger" onclick="deleteMasterFile(\'' + f.id + '\')">حذف فایل اصلی</button></div></div>';
  }).join('');
  var fa = state.settings.language === 'fa';
  shell('<div class="space"><div><h2>' + (fa ? 'مدیریت فایل‌ها' : 'File Manager') + '</h2><div class="muted">' + (fa ? 'فایل‌ها به‌صورت مرکزی در IndexedDB نسخه ۲ ذخیره می‌شوند. حذف پیوست فقط ارجاع را حذف می‌کند؛ حذف فایل اصلی جداگانه و با تأیید انجام می‌شود.' : 'Files are stored centrally in IndexedDB schema v2. Deleting an attachment removes only the reference; deleting a master file is separate and confirmed.') + '</div></div><button class="btn" onclick="refreshFileCaches().then(renderFiles)">بازنشانی فهرست</button></div>'
    + '<div class="card"><label>' + (fa ? 'جست‌وجو بر اساس نام یا نوع' : 'Search by name or type') + '</label><input value="' + esc(view.query || '') + '" oninput="setFilesQuery(this.value)"><div class="row"><label>' + (fa ? 'فیلتر' : 'Filter') + '</label><select onchange="setFilesFilter(this.value)">'
    + '<option value="all"' + (view.filter === 'all' ? ' selected' : '') + '>' + (fa ? 'همه' : 'All') + '</option>'
    + '<option value="missing"' + (view.filter === 'missing' ? ' selected' : '') + '>' + (fa ? 'ناقص / مفقود / نیازمند انتخاب مجدد' : 'Incomplete / missing') + '</option>'
    + '<option value="images"' + (view.filter === 'images' ? ' selected' : '') + '>' + (fa ? 'تصاویر' : 'Images') + '</option>'
    + '<option value="documents"' + (view.filter === 'documents' ? ' selected' : '') + '>' + (fa ? 'متن و اسناد' : 'Text and documents') + '</option>'
    + '<option value="archives"' + (view.filter === 'archives' ? ' selected' : '') + '>' + (fa ? 'آرشیو و بسته‌ها' : 'Archives and packages') + '</option>'
    + '<option value="temp"' + (view.filter === 'temp' ? ' selected' : '') + '>' + (fa ? 'موقت' : 'Temporary') + '</option>'
    + '<option value="generated"' + (view.filter === 'generated' ? ' selected' : '') + '>' + (fa ? 'خروجی‌های تولیدشده' : 'Generated outputs') + '</option>'
    + '<option value="backup"' + (view.filter === 'backup' ? ' selected' : '') + '>' + (fa ? 'پشتیبان داخلی' : 'Internal backups') + '</option></select>'
    + '<label>' + (fa ? 'مرتب‌سازی' : 'Sort') + '</label><select onchange="setFilesSort(this.value)">'
    + '<option value="date"' + (view.sort === 'date' ? ' selected' : '') + '>' + (fa ? 'تاریخ' : 'Date') + '</option>'
    + '<option value="name"' + (view.sort === 'name' ? ' selected' : '') + '>' + (fa ? 'نام' : 'Name') + '</option>'
    + '<option value="size"' + (view.sort === 'size' ? ' selected' : '') + '>' + (fa ? 'حجم' : 'Size') + '</option>'
    + '<option value="type"' + (view.sort === 'type' ? ' selected' : '') + '>' + (fa ? 'نوع' : 'Type') + '</option></select></div>'
    + '<div class="row"><span>' + (fa ? 'انتخاب‌شده: ' : 'Selected: ') + '<b id="files-selected-count">' + String((view.selected || []).length) + '</b></span><button class="btn danger" onclick="deleteSelectedMasterFiles()">' + (fa ? 'حذف فایل‌های اصلی انتخاب‌شده' : 'Delete selected master files') + '</button></div>'
    + '<p class="muted small">' + (fa ? 'محتوای PDF، DOCX، XLSX، PPTX و ZIP با کتابخانه‌های داخلی استخراج می‌شود؛ صوت، ویدئو و بسته‌های اندرویدی فقط شناسایی می‌شوند و محتوای آن‌ها استخراج نمی‌شود. فایل‌های اجرایی (APK/EXE و…) هرگز به‌صورت خودکار اجرا نمی‌شوند و محتوای آن‌ها استخراج نمی‌شود.' : 'PDF, DOCX, XLSX, PPTX, audio, video, archive and Android package formats are detected only in this version; their contents are not extracted. Executable/package files are never auto-executed.') + '</p></div>'
    + (rows || '<div class="card empty">' + (fa ? 'فایلی در این دسته نیست.' : 'No files in this category.') + '</div>'));
}

/* ---- Migration v1 -> v2 ---- */
async function migrateToV2IfNeeded() {
  var done = null;
  try { done = await dbGet('schemaVersion'); } catch (e) { done = null; }
  if (done === 2) return { migrated: false };
  var snapMain = null, snapProjects = null, snapSettings = null;
  try { snapMain = await dbGet('main'); } catch (e) {}
  try { snapProjects = await dbGet('projects'); } catch (e) {}
  try { snapSettings = await dbGet('appSettings'); } catch (e) {}
  try { await dbSet('migration_backup_v2', { createdAt: new Date().toISOString(), main: snapMain, projects: snapProjects, appSettings: snapSettings }); } catch (e) { console.warn('Migration pre-backup could not be saved', e); }
  try {
    var result = await PAH103.migrateLegacySnapshot({ main: snapMain || { providers: state.providers, chats: state.chats, idCounters: state.idCounters }, projects: state.projects });
    var i;
    for (i = 0; i < result.files.length; i++) await idbPut(FILE_STORE, result.files[i]);
    for (i = 0; i < result.refs.length; i++) await idbPut(REF_STORE, result.refs[i]);
    result.chatLinks.forEach(function (link) {
      var chat = state.chats.find(function (x) { return x.id === link.chatId; });
      var m = chat && chat.messages && chat.messages[link.messageIndex];
      var a = m && m.attachments && m.attachments[link.attachmentIndex];
      if (a) { a.fileId = link.fileId; a.refId = link.refId; }
    });
    result.projectLinks.forEach(function (link) {
      var p = state.projects.find(function (x) { return x.id === link.projectId; });
      var entry = p && p.files && p.files[link.fileIndex];
      if (entry) { entry.fileId = link.fileId; entry.refId = link.refId; entry.status = 'needs-reselection'; }
    });
    saveSafe(); saveProjects();
    await dbSet('schemaVersion', 2);
    state.migrationReport = result.report;
    await refreshFileCaches();
    return { migrated: true, report: result.report };
  } catch (e) {
    try {
      if (snapMain) await dbSet('main', snapMain);
      if (snapProjects !== null && snapProjects !== undefined) await dbSet('projects', snapProjects);
      if (snapSettings !== null && snapSettings !== undefined) await dbSet('appSettings', snapSettings);
    } catch (restoreErr) { console.warn('Migration rollback could not restore snapshot', restoreErr); }
    state.migrationReport = { failed: true, error: String((e && e.message) || e) };
    throw e;
  }
}

/* ---- Backup v3 ---- */
async function buildBackupV3Payload(includeKeys) {
  await refreshFileCaches();
  var files = [];
  var list = state.filesCache || [];
  for (var i = 0; i < list.length; i++) {
    var f = list[i];
    var rec = {};
    Object.keys(f).forEach(function (k) { if (k !== 'blob') rec[k] = f[k]; });
    if (f.blob && Number(f.blob.size || 0) <= PAH103.LIMITS.MAX_BACKUP_FILE_BYTES) {
      try { rec.dataUrl = await readDataUrl(f.blob); } catch (e) { rec.dataUrl = null; rec.backupNote = 'blob could not be read for backup'; }
    } else if (f.blob) {
      rec.dataUrl = null;
      rec.backupNote = 'File content over 10 MB is not carried inside this backup; the file record, hash and references are included and the content must be re-selected/exported separately.';
    }
    files.push(rec);
  }
  return { format: 'PersonalAIHubBackup', version: 3, createdAt: new Date().toISOString(), includesApiKeys: !!includeKeys, providers: state.providers, chats: state.chats, projects: state.projects, idCounters: state.idCounters, appSettings: state.settings, credentials: includeKeys ? state.credentialSession : {}, files: files, fileRefs: state.fileRefsCache || [], schemaVersion: 2 };
}
function showBackupSummaryAlert(data) {
  var s = PAH103.backupSummary(data);
  var lines = ['خلاصه پشتیبان (پیش از جایگزینی):', 'قالب: ' + s.format + ' نسخه ' + s.version, 'Providerها: ' + s.providers + ' · گفتگوها: ' + s.chats + ' · پیام‌ها: ' + s.messages + ' · پروژه‌ها: ' + s.projects, 'فایل‌ها: ' + s.files + ' · ارجاع‌ها: ' + s.fileRefs + ' · فایل‌های نیازمند انتخاب مجدد: ' + s.filesNeedingReselection, 'کلیدهای API: ' + (s.includesApiKeys ? 'داخل پشتیبان است (رمزگذاری‌شده)' : 'داخل پشتیبان نیست')];
  if (s.fileNames.length) lines.push('فایل‌ها: ' + s.fileNames.join(', '));
  alert(lines.join('\n'));
}
async function restoreBackupFiles(data) {
  if (!data || data.version < 3 || !Array.isArray(data.files)) return { restored: false, reason: 'no v3 file section; existing file registry kept' };
  await idbClear(FILE_STORE);
  await idbClear(REF_STORE);
  var restored = 0, hashChecked = 0, hashMismatches = [];
  var check = await PAH103.verifyBackupFileHashes(data);
  hashChecked = check.checked; hashMismatches = check.mismatches;
  for (var i = 0; i < data.files.length; i++) {
    var f = data.files[i];
    var rec = {};
    Object.keys(f).forEach(function (k) { if (k !== 'dataUrl') rec[k] = f[k]; });
    if (f.dataUrl && !rec.content) rec.content = f.dataUrl;
    rec.hasBlob = false; rec.blob = null;
    if (!rec.status) rec.status = 'healthy';
    await idbPut(FILE_STORE, rec);
    restored++;
  }
  if (Array.isArray(data.fileRefs)) {
    for (var j = 0; j < data.fileRefs.length; j++) await idbPut(REF_STORE, data.fileRefs[j]);
  }
  return { restored: true, files: restored, hashChecked: hashChecked, hashMismatches: hashMismatches };
}
async function restoreFileStores(files, refs) {
  if (files === null || refs === null) return { restored: false, reason: 'snapshot unavailable; existing registry kept' };
  try { await idbClear(FILE_STORE); await idbClear(REF_STORE); } catch (e) {}
  var list = files || [], rlist = refs || [];
  for (var i = 0; i < list.length; i++) { try { await idbPut(FILE_STORE, list[i]); } catch (e) {} }
  for (var j = 0; j < rlist.length; j++) { try { await idbPut(REF_STORE, rlist[j]); } catch (e) {} }
  await refreshFileCaches();
}

/* ---- Selected Content (separate from Reference Context and Reply) ---- */
function selectMessageContent(chatId, index) {
  var c = state.chats.find(function (x) { return x.id === chatId; });
  var m = c && c.messages && c.messages[index];
  if (!c || !m) return;
  state.selectedContent = { chatId: chatId, messageIndex: index, messageCode: m.messageCode || null, role: m.role, text: messagePlainText(m).slice(0, 5000), kind: 'selected' };
  renderChat();
}
function cancelSelectedContent() { state.selectedContent = null; renderChat(); }
function stripAttachmentContentFromText(m, a) {
  var name = String(a.name || '');
  if (!a.content || !name) return;
  var escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  m.text = String(m.text || '').replace(new RegExp('\\n?\\[محتوای فایل ' + escaped + '\\]\\n[\\s\\S]*?(?=\\n\\n\\[محتوای فایل |$)', 'g'), '').trim();
}
