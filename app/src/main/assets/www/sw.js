const CACHE="personal-ai-hub-v0104";
/* v1.0.4: extract104.js is a small core script and is pre-cached like pah103.js. Vendor libraries (vendor/*.min.js) are deliberately NOT pre-cached: they are lazy-loaded on demand only, and are runtime-cached by the fetch handler below on first use, so a vendor load failure can never break service-worker install. */
const ASSETS=["./","./index.html","./styles.css","./app.js","./pah103.js","./extract104.js","./manifest.webmanifest","./icon.svg"];
self.addEventListener("install",e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS)).then(()=>self.skipWaiting())));
self.addEventListener("activate",e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith("personal-ai-hub-")&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener("fetch",e=>{if(e.request.method!=="GET")return;const u=new URL(e.request.url);if(u.origin!==self.location.origin)return;e.respondWith(fetch(e.request).then(r=>{if(r&&r.ok){const copy=r.clone();caches.open(CACHE).then(c=>c.put(e.request,copy))}return r}).catch(()=>caches.match(e.request).then(r=>r||caches.match("./index.html"))))});
