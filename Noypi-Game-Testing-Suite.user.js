// ==UserScript==
// @name         Noypi Game Testing Suite
// @namespace    https://noypi.pedronank.workers.dev/
// @version      1.9.3
// @updateURL    https://raw.githubusercontent.com/rckyvlnc1996/noypi-automation/main/Noypi-Game-Testing-Suite.user.js
// @downloadURL  https://raw.githubusercontent.com/rckyvlnc1996/noypi-automation/main/Noypi-Game-Testing-Suite.user.js
// @description  Full-coverage screen, workflow, career, farming, and read-only system investigation suite.
// @match        https://noypi.pedronank.workers.dev/*
// @match        http://noypi.pedronank.workers.dev/*
// @run-at       document-start
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_download
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @connect      noypi.pedronank.workers.dev
// @connect      api.github.com
// ==/UserScript==

(() => {
  'use strict';

  const APP = 'Noypi Game Testing Suite';
  const VERSION = '1.9.3';
  const STORE = 'noypi_qa_suite_v1';
  const ORIGIN = location.origin;
  // With GM_* grants Tampermonkey may isolate this script from page globals.
  // unsafeWindow is the explicit bridge to the game's own JavaScript context.
  const PAGE = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
  const MAX_PAGES = 100;
  const MAX_LINK_CHECKS = 180;
  const MAX_SOURCE_MODULES = 100;
  const MAX_SCROLL_CONTAINERS = 96;
  const MAX_DEEP_SAMPLES = 1800;
  const KEYWORDS = {
    careers: ['career','job','work','employment','profession','occupation','police','military','marine','mayor','politics','seminar','session','attendance','attend','register','registration','schedule','training','course','academy','qualification','certificate','license','promotion','rank','candidacy','campaign','election','application'],
    business: ['business','shop','store','company','entrepreneur','investment','profit','income','market'],
    activities: ['activity','mission','quest','task','event','training','school','education','skill'],
    economy: ['money','cash','peso','wallet','bank','salary','pay','reward','price','cost','expense','profit','revenue','fee','tax','rent','maintenance','interest','investment','capital','buy','sell','market']
  };

  const state = {
    startedAt: new Date().toISOString(),
    pages: {}, links: [], findings: [], errors: [], snapshots: [],
    running: false, autoExploring: false, exploreLog: [], gameAudits: [], visited: [], queue: [], lastRun: null, economics: [], economicTests: [], counters: { scans: 0, passed: 0, warnings: 0, failed: 0 }
  };

  const readStore = () => {
    try {
      const raw = typeof GM_getValue === 'function' ? GM_getValue(STORE, null) : localStorage.getItem(STORE);
      return raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : null;
    } catch (_) { return null; }
  };
  const saveStore = () => {
    try {
      const data = JSON.stringify(state);
      if (typeof GM_setValue === 'function') GM_setValue(STORE, data);
      else localStorage.setItem(STORE, data);
    } catch (e) { console.warn('[Noypi QA] Save failed', e); }
  };
  const prior = readStore();
  if (prior && typeof prior === 'object') Object.assign(state, prior, { running: false });
  for (const key of ['pages','links','findings','errors','snapshots','economics','economicTests','exploreLog','gameAudits','visited','queue']) {
    if (!Array.isArray(state[key])) state[key] = [];
  }
  if (!state.pages || typeof state.pages !== 'object' || Array.isArray(state.pages)) state.pages = {};
  if (!('activeMeasurement' in state)) state.activeMeasurement = null;
  state.autoExploring = false;
  // A same-origin route may perform a full document navigation mid-audit.
  // Recover cleanly on reload instead of leaving the UI stuck on "running".
  const interruptedFullRun = state.fullAutoRunning === true;
  state.fullAutoRunning = false;
  if (interruptedFullRun) {
    state.fullAutoProgress = 'Previous full test was interrupted by a page reload. Saved findings were retained; restart the test to continue.';
  } else {
    state.fullAutoProgress = state.fullAutoProgress || '';
  }

  const now = () => new Date().toISOString();
  const clean = s => String(s || '').replace(/\s+/g, ' ').trim();
  // Restore malformed/legacy persisted collections before any history writes.
  const prepend = (key, item, limit = 500) => {
    // Revalidate on every write: legacy storage or an older open tab may replace
    // a collection after startup. Never let malformed history abort a full run.
    const list = Array.isArray(state[key]) ? state[key] : [];
    list.unshift(item);
    if (list.length > limit) list.length = limit;
    state[key] = list;
    return list;
  };
  const unique = arr => [...new Set(arr)];
  const safeUrl = raw => {
    try {
      const u = new URL(raw, location.href);
      if (!['http:', 'https:'].includes(u.protocol) || u.origin !== ORIGIN) return null;
      u.hash = '';
      return u.href;
    } catch (_) { return null; }
  };
  const addFinding = (severity, category, message, url = location.href, detail = '') => {
    const item = { id: 'F' + Date.now().toString(36) + Math.random().toString(36).slice(2,6), time: now(), severity, category, message, url, detail };
    prepend('findings', item, 500);
    if (severity === 'error') state.counters.failed++;
    else if (severity === 'warning') state.counters.warnings++;
    else state.counters.passed++;
    saveStore(); render();
    return item;
  };

  // Capture runtime errors without interrupting the game.
  window.addEventListener('error', e => {
    const item = { time: now(), type: 'runtime', message: clean(e.message || 'Resource/runtime error'), source: e.filename || location.href, line: e.lineno || 0 };
    prepend('errors', item, 200); addFinding('error', 'JavaScript error', item.message, item.source, 'Line: ' + item.line);
  }, true);
  window.addEventListener('unhandledrejection', e => {
    const msg = clean(e.reason && (e.reason.message || e.reason) || 'Unhandled promise rejection');
    prepend('errors', { time: now(), type: 'promise', message: msg, source: location.href }, 200);
    addFinding('error', 'Unhandled promise', msg);
  });
  const originalConsoleError = console.error.bind(console);
  console.error = (...args) => {
    try {
      const msg = clean(args.map(x => x && x.message ? x.message : String(x)).join(' '));
      prepend('errors', { time: now(), type: 'console', message: msg, source: location.href }, 200);
      saveStore();
    } catch (_) {}
    originalConsoleError(...args);
  };

  const textOf = el => clean(el && (el.innerText || el.textContent));
  const visible = el => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
  // Read-only economy extraction. Values are evidence candidates, never assumed game rules.
  const MONEY_RE = /(?:₱|PHP\s*|P\s*)(\d[\d,]*(?:\.\d{1,2})?)/gi;
  const extractEconomyCandidates = (bodyText, url) => {
    const rows = [];
    const lines = String(bodyText || '').split(/\n+/).map(clean).filter(Boolean);
    const classify = line => {
      const t = line.toLowerCase();
      if (/salary|wage|payday|income|earn|reward|prize|sell|revenue|profit|commission/.test(t)) return 'income';
      if (/cost|price|buy|purchase|fee|tax|rent|maintenance|repair|expense|deposit|invest|capital|withdraw|upgrade/.test(t)) return 'cost';
      if (/balance|wallet|cash|money|bank|₱|php/.test(t)) return 'balance_or_amount';
      return 'uncategorized';
    };
    for (const line of lines) {
      const matches = [...line.matchAll(MONEY_RE)];
      if (!matches.length) continue;
      const type = classify(line);
      for (const m of matches.slice(0, 4)) {
        const amount = Number(String(m[1]).replace(/,/g, ''));
        if (!Number.isFinite(amount) || amount <= 0 || amount > 1e12) continue;
        rows.push({ page: url, line: line.slice(0, 240), amount, currency: 'PHP (inferred from symbol/label)', type, confidence: type === 'income' || type === 'cost' ? 'keyword-context' : 'amount-only' });
      }
    }
    return rows;
  };

  // Read-only, privacy-conscious snapshot of the game's exposed state and AutoPilot status.
  // Never serializes the complete save object, chat, or arbitrary player records.
  const auditCount = value => {
    if (Array.isArray(value)) return value.length;
    if (value && typeof value === 'object') return Object.keys(value).length;
    if (typeof value === 'number') return value;
    return value == null ? 0 : (value ? 1 : 0);
  };
  const workerCountFor = value => {
    if (Array.isArray(value)) return value.length;
    if (value && typeof value === 'object') {
      if (Array.isArray(value.workers)) return value.workers.length;
      if (typeof value.count === 'number') return value.count;
      return Object.keys(value).length;
    }
    return typeof value === 'number' ? value : (value ? 1 : 0);
  };
  // Discover structural metadata once per document. Never read storage values,
  // account tokens, chat, or full save data. The cached metadata keeps each audit small.
  let runtimeDiscoveryCache = null;
  const discoverPageRuntime = () => {
    if (runtimeDiscoveryCache) return runtimeDiscoveryCache;
    const match = /(game|noypi|app|state|store|save|persist|redux|zustand|firebase|supabase|react|vue|angular|database|worker)/i;
    const globalCandidates = [];
    try {
      for (const name of Object.getOwnPropertyNames(PAGE)) {
        if (!match.test(name)) continue;
        let kind = 'accessor', childKeys = [];
        try {
          const desc = Object.getOwnPropertyDescriptor(PAGE, name);
          if (desc && Object.prototype.hasOwnProperty.call(desc, 'value')) {
            const value = desc.value;
            kind = value === null ? 'null' : typeof value;
            if (value && (kind === 'object' || kind === 'function')) {
              childKeys = Object.getOwnPropertyNames(value).filter(k => match.test(k)).slice(0, 18);
            }
          }
        } catch (_) {}
        globalCandidates.push({ name:String(name).slice(0,100), type:kind, matchingChildKeys:childKeys });
        if (globalCandidates.length >= 60) break;
      }
    } catch (_) {}
    const scriptFiles = [];
    const addScript = (raw, meta = {}) => {
      try {
        const u = new URL(raw, location.href);
        const path = u.origin + u.pathname;
        if (/\.(js|mjs)$/i.test(u.pathname) && !scriptFiles.some(x => x.url === path)) {
          scriptFiles.push({
            url:path,
            initiatorType:String(meta.initiatorType || 'script').slice(0,30),
            durationMs:typeof meta.duration === 'number' ? Math.round(meta.duration) : null,
            transferBytes:typeof meta.transferSize === 'number' && meta.transferSize > 0 ? meta.transferSize : null,
            decodedBytes:typeof meta.decodedBodySize === 'number' && meta.decodedBodySize > 0 ? meta.decodedBodySize : null
          });
        }
      } catch (_) {}
    };
    try { for (const el of [...document.scripts].slice(0,80)) if (el.src) addScript(el.src); } catch (_) {}
    try {
      for (const entry of PAGE.performance.getEntriesByType('resource')) {
        let isScript = false;
        try {
          const path = new URL(entry.name, location.href).pathname;
          isScript = /\.(js|mjs)$/i.test(path) || entry.initiatorType === 'script';
        } catch (_) {}
        if (isScript) addScript(entry.name, entry);
        if (scriptFiles.length >= 80) break;
      }
    } catch (_) {}
    const storageKeyNames = [];
    const readStorageNames = store => {
      try {
        for (let i=0; i<store.length; i++) {
          const key=store.key(i);
          if (key && /(noypi|game|save|state|persist|firebase|redux|zustand)/i.test(key)) storageKeyNames.push(String(key).slice(0,100));
        }
      } catch (_) {}
    };
    try { readStorageNames(PAGE.localStorage); } catch (_) {}
    try { readStorageNames(PAGE.sessionStorage); } catch (_) {}
    const frameworkMarkers = [];
    try {
      for (const el of [...document.querySelectorAll('#root,[data-v-app],[ng-version],body')].slice(0,12)) {
        const props=Object.getOwnPropertyNames(el).filter(k=>/^(__react|__vue|__ng|_reactRoot)/i.test(k));
        if (props.length) frameworkMarkers.push({element:el.id || el.tagName.toLowerCase(),properties:props.slice(0,8)});
      }
    } catch (_) {}
    runtimeDiscoveryCache = {
      capturedAt:now(),
      accessContext: PAGE === window ? 'same-window fallback' : 'unsafeWindow page context',
      globalCandidates, scriptFiles:scriptFiles.slice(0,80),
      storageKeyNames:[...new Set(storageKeyNames)].slice(0,40), frameworkMarkers
    };
    return runtimeDiscoveryCache;
  };

  const objectShape = (value, limit = 60) => {
    if (!value || (typeof value !== 'object' && typeof value !== 'function')) return { type:value === null ? 'null' : typeof value, keys:[] };
    let keys=[];
    try { keys=Object.getOwnPropertyNames(value).slice(0,limit); } catch (_) {}
    return { type:Array.isArray(value) ? 'array' : typeof value, keyCount:keys.length, keys };
  };
  const scalarPreview = (value, keys) => {
    const out={};
    if (!value || typeof value !== 'object') return out;
    for (const k of keys) {
      try {
        const v=value[k];
        if (['string','number','boolean'].includes(typeof v)) out[k]=typeof v==='string'?v.slice(0,100):v;
      } catch (_) {}
    }
    return out;
  };
  const readGameStateAudit = () => {
    const discovery = discoverPageRuntime();
    let G = null, S = null;
    try { G = PAGE.GAME || null; S = G && G.S; } catch (_) {}
    if (!S || typeof S !== 'object') {
      const gameKeys = [];
      try { if (G && typeof G === 'object') gameKeys.push(...Object.getOwnPropertyNames(G).slice(0,80)); } catch (_) {}
      const api=PAGE.NOYPI_BOT;
      let botStatus=null;
      try {
        if (api && typeof api.status === 'function') {
          const st=api.status();
          botStatus={running:!!st.running,goal:st.goal||null,milestone:st.milestone||null,
            worth:typeof st.worth==='number'?st.worth:null,
            fields:st.fields||null,modulesOn:Array.isArray(st.modulesOn)?st.modulesOn.slice(0,50):[]};
        }
      } catch (e) { botStatus={readError:clean(e.message).slice(0,140)}; }
      state.runtimeDiagnostics = {
        capturedAt:now(), accessContext:discovery.accessContext, discovery,
        gameGlobalFound:!!G, gameKeys,
        noypiBot:{found:!!api, shape:objectShape(api,30), status:botStatus},
        buhayUI:{found:!!PAGE.BuhayUI, shape:objectShape(PAGE.BuhayUI,30),
          openType:typeof PAGE.BuhayUI?.open},
        botPanelPresent:!!document.getElementById('noypi-bot')
      };
      return {
        available:false, capturedAt:now(),
        reason:G ? 'Page GAME object exists but GAME.S is missing or not an object' : 'Page GAME global not found',
        gameKeys
      };
    }
    const workerMap = S.workers && typeof S.workers === 'object' ? S.workers : {};
    const fields = Array.isArray(S.fields) ? S.fields : [];
    const livestock = S.livestock && typeof S.livestock === 'object' ? S.livestock : {};
    const fieldRows = fields.slice(0,150).map((f,i) => {
      const id = f && f.id != null ? String(f.id) : String(i);
      const key = 'field:' + id, assigned = workerCountFor(workerMap[key]);
      const pick = {};
      for (const k of ['id','crop','type','status','stage','level','plantedAt','harvestAt']) {
        const v = f && f[k];
        if (['string','number','boolean'].includes(typeof v)) pick[k] = v;
      }
      return { id, workerCount:assigned, staffed:assigned>0, details:pick };
    });
    const livestockRows = Object.keys(livestock).slice(0,150).map(id => {
      const value = livestock[id], key = 'farm:' + id, assigned = workerCountFor(workerMap[key]), details = {};
      if (value && typeof value === 'object') for (const k of ['type','animal','kind','count','status','level','stage']) {
        const v=value[k]; if (['string','number','boolean'].includes(typeof v)) details[k]=v;
      }
      return { id:String(id), workerCount:assigned, staffed:assigned>0, details };
    });
    const workerKeys = Object.keys(workerMap);
    const extraWorkerSites = workerKeys.filter(k => !k.startsWith('field:') && !k.startsWith('farm:'))
      .map(k => ({ site:k.slice(0,100), workerCount:workerCountFor(workerMap[k]) }));
    const scalar = {};
    for (const k of ['cash','energy','day','month','year','age','lvl','side','stall','turn']) {
      if (typeof S[k] === 'number' || typeof S[k] === 'string' || typeof S[k] === 'boolean') scalar[k]=S[k];
    }
    if (S.bank && typeof S.bank === 'object') {
      const bank={}; for (const k of ['bal','balance']) if (typeof S.bank[k] === 'number') bank[k]=S.bank[k];
      scalar.bank=bank;
    }
    const counts = {
      fields:fields.length, livestock:auditCount(livestock), workers:auditCount(workerMap),
      bills:auditCount(S.bills), loans:auditCount(S.loans), vehicles:auditCount(S.veh),
      licenses:Object.keys(S.lic||{}).filter(k=>!!S.lic[k]).length,
      degrees:auditCount(S.degrees), documents:auditCount(S.docs)
    };
    // One compact structural snapshot for the report; do not duplicate it in every audit row.
    const api=PAGE.NOYPI_BOT;
    let botStatus=null;
    try {
      if(api && typeof api.status==='function') {
        const st=api.status();
        botStatus={running:!!st.running,goal:st.goal||null,milestone:st.milestone||null,
          worth:typeof st.worth==='number'?st.worth:null,
          fields:st.fields||null,modulesOn:Array.isArray(st.modulesOn)?st.modulesOn.slice(0,50):[]};
      }
    } catch(e) { botStatus={readError:clean(e.message).slice(0,140)}; }
    state.runtimeDiagnostics = {
      capturedAt:now(), accessContext:discovery.accessContext, discovery,
      gameKeys:objectShape(G,100), stateKeys:objectShape(S,160),
      keyGroups:Object.keys(S).filter(k=>/(job|career|school|educ|degree|licen|field|farm|worker|skill|profession|business|company|property|bank|veh|bill|loan|family|home|seminar|session|course|training|service|politic|election)/i.test(k)).slice(0,140),
      relevantStateShapes:Object.keys(S).filter(k=>/(job|career|school|educ|degree|licen|field|farm|worker|skill|profession|business|company|property|bank|veh|bill|loan|family|home|seminar|session|course|training|service|politic|election)/i.test(k)).slice(0,100).map(k=>{
        let value;try{value=S[k];}catch(_){value=null;}
        return {key:k,shape:objectShape(value,70),nestedShapes:value&&typeof value==='object'?Object.keys(value).slice(0,40).map(child=>{
          let nested;try{nested=value[child];}catch(_){nested=null;}
          return {key:String(child).slice(0,100),shape:objectShape(nested,35)};
        }):[]};
      }),
      jobShape:objectShape(S.job,50), jobPreview:scalarPreview(S.job,['id','name','type','lv','pay','gov','days','at','place','town','region','sh','adv','chg']),
      fieldSampleShapes:fields.slice(0,3).map(f=>objectShape(f,60)),
      workerMapSample:Object.entries(workerMap).slice(0,8).map(([key,value])=>({site:String(key).slice(0,100),shape:objectShape(value,20),assignedCount:workerCountFor(value)})),
      noypiBot:{found:!!api, shape:objectShape(api,30), status:botStatus},
      buhayUI:{found:!!PAGE.BuhayUI, shape:objectShape(PAGE.BuhayUI,30),openType:typeof PAGE.BuhayUI?.open},
      botPanelPresent:!!document.getElementById('noypi-bot'),
      botRelatedDomIds:[...document.querySelectorAll('[id]')].map(el=>el.id).filter(id=>/^noypi-bot/i.test(id)).slice(0,30)
    };
    const activityEl=document.getElementById('activity-summary');
    const dialogs=[...document.querySelectorAll('dialog[open]')].filter(visible).map(d=>clean(d.innerText||d.textContent).slice(0,240)).filter(Boolean).slice(0,8);
    const body=String(document.body?.innerText||'');
    let autopilot=null;
    try {
      const api=PAGE.NOYPI_BOT;
      if(api && typeof api.status==='function') {
        const st=api.status(), cfg=api.cfg||{};
        autopilot={running:!!st.running,goal:st.goal||cfg.goal||null,worth:typeof st.worth==='number'?st.worth:null,
          fields:st.fields||null,modulesOn:Array.isArray(st.modulesOn)?st.modulesOn.slice(0,50):[],
          moduleToggles:cfg.toggles&&typeof cfg.toggles==='object'?Object.fromEntries(Object.entries(cfg.toggles).map(([k,v])=>[k,!!v])):null};
      }
    } catch(e) { autopilot={available:true,readError:clean(e.message).slice(0,160)}; }
    const unstaffedFields=fieldRows.filter(x=>!x.staffed).length;
    const unstaffedLivestock=livestockRows.filter(x=>!x.staffed).length;
    return {
      available:true,capturedAt:now(),scalar,counts,
      workerCoverage:{fieldSites:fieldRows.length,staffedFields:fieldRows.length-unstaffedFields,unstaffedFields,
        livestockSites:livestockRows.length,staffedLivestock:livestockRows.length-unstaffedLivestock,unstaffedLivestock,
        extraWorkerSites,fieldRows,livestockRows},
      progression:{jobPresent:!!(S.job||S.jobs),careerPresent:!!(S.career||S.profession),
        schoolPresent:!!(S.school||S.education||S.in),jobKeys:S.job&&typeof S.job==='object'?Object.keys(S.job).slice(0,30):[],
        jobsCount:auditCount(S.jobs),educationCount:auditCount(S.degrees)},
      autopilot,
      uiSignals:{activitySummary:activityEl?clean(activityEl.textContent).slice(0,160):'',
        openDialogs:dialogs,saveSyncPaused:/save\s*sync\s*paused/i.test(body)}
    };
  };
  const recordGameAudit = audit => {
    if (!audit) return;
    if (!Array.isArray(state.gameAudits)) state.gameAudits = [];
    prepend('gameAudits', {time:now(),url:location.href,audit}, 100);
  };

  const getPageData = () => {
    const title = clean(document.title);
    const headings = [...document.querySelectorAll('h1,h2,h3,h4,[role="heading"]')].filter(visible).map(textOf).filter(Boolean);
    const buttons = [...document.querySelectorAll('button,[role="button"],[role="tab"],[role="menuitem"],[role="switch"],[role="checkbox"],[role="radio"],summary,[onclick],[tabindex]:not([tabindex="-1"]),input[type="button"],input[type="submit"],input[type="reset"]')].filter(visible).map(el => {
      const attrs={};
      for(const name of ['id','name','type','role','aria-label','aria-controls','aria-expanded','aria-haspopup','aria-pressed','data-action','data-testid','title']){
        const value=el.getAttribute(name); if(value) attrs[name]=String(value).slice(0,140);
      }
      const label=clean(textOf(el)||el.value||attrs['aria-label']||attrs.title||'');
      const risk=/(buy|purchase|sell|apply|submit|confirm|transfer|withdraw|deposit|pay|upgrade|repair|claim|collect|start|hire|invest|donate|delete|remove|send|build|craft|consume|travel|attack|fight|register|enroll|attend|vote|elect)/i.test(label+' '+Object.values(attrs).join(' '));
      const handlerPropertyNames=Object.getOwnPropertyNames(el).filter(k=>/^on[A-Z]|^__reactProps|^__reactEventHandlers|^__vueParentComponent/i.test(k)).slice(0,10);
      return {text:label,disabled:!!el.disabled,ariaDisabled:el.getAttribute('aria-disabled')==='true',
        type:el.getAttribute('type')||'',tag:el.tagName.toLowerCase(),className:String(el.className?.baseVal||el.className||'').slice(0,120),
        attributes:attrs,handlerPropertyNames,safetyClass:risk?'requires-supervised-review':'navigation-or-unknown'};
    });
    const links = [...document.querySelectorAll('a[href]')].filter(visible).map(a => ({
      text: textOf(a) || a.getAttribute('aria-label') || '',
      href: safeUrl(a.href),
      target: a.target || ''
    })).filter(x => x.href);
    const inputs = [...document.querySelectorAll('input,select,textarea')].filter(visible).map(el => ({
      type: el.type || el.tagName.toLowerCase(),
      name: el.name || '',
      label: clean(el.labels && [...el.labels].map(textOf).join(' ')) || el.getAttribute('aria-label') || '',
      placeholder: el.placeholder || '',
      required: !!el.required,
      disabled: !!el.disabled
    }));
    const bodyText = clean(document.body ? document.body.innerText : '').slice(0, 30000);
    const lower = bodyText.toLowerCase();
    const categories = {};
    for (const [group, words] of Object.entries(KEYWORDS)) {
      categories[group] = words.filter(w => lower.includes(w));
    }
    const brokenImages = [...document.images].filter(img => img.complete && img.naturalWidth === 0).map(img => img.src).slice(0,30);
    const emptyButtons = buttons.filter(b => !clean(b.text));
    const duplicateLinks = links.filter((x,i,a) => a.findIndex(y => y.href === x.href) !== i);
    return {
      url: location.href, title, scannedAt: now(), headings: unique(headings), buttons,
      links: unique(links.map(x => JSON.stringify(x))).map(x => JSON.parse(x)),
      inputs, bodyText, categories, brokenImages, emptyButtons, duplicateLinkCount: duplicateLinks.length,
      documentReady: document.readyState, viewport: { width: innerWidth, height: innerHeight },
      economyCandidates: extractEconomyCandidates(bodyText, location.href),
      gameStateAudit: readGameStateAudit(),
      appMeta: { description: document.querySelector('meta[name="description"]')?.content || '', lang: document.documentElement.lang || '' }
    };
  };


  // Deep, read-only viewport scan. Detects real overflow regions, samples nested
  // and virtualized lists, then restores every original scroll position.
  const scanCurrentPageDeep = async (sampleLimit = 240) => {
    const base = getPageData();
    // Inspect a wider DOM slice and prioritize nested, visible scroll regions.
    // Re-discover candidates after sampling because games often lazy-render lists.
    const nodes = [document.scrollingElement,document.documentElement,document.body,
      ...[...document.querySelectorAll('body *')].slice(0,12000)];
    const seenNodes = new Set(), candidates = [];
    for (const el of nodes) {
      if (!el || seenNodes.has(el) || !el.isConnected) continue;
      seenNodes.add(el);
      if (el.closest && el.closest('#noypi-qa-panel,#noypi-qa-launch')) continue;
      const max = Math.max(0,el.scrollHeight-el.clientHeight);
      if (max<=80 || el.clientHeight<80 || el.clientWidth<80) continue;
      let style; try { style=getComputedStyle(el); } catch (_) { continue; }
      const overflow=(style.overflowY||'')+' '+(style.overflow||'');
      const docScroller=el===document.scrollingElement||el===document.documentElement||el===document.body;
      if (!docScroller && !/(auto|scroll|overlay)/i.test(overflow)) continue;
      const rect=el.getBoundingClientRect();
      if (!docScroller && (rect.width<80||rect.height<80||style.display==='none'||style.visibility==='hidden')) continue;
      let depth=0,p=el; while(p&&depth<40){depth++;p=p.parentElement;}
      candidates.push({el,max,depth,area:Math.max(1,rect.width*rect.height),docScroller});
    }
    candidates.sort((a,b)=>Number(a.docScroller)-Number(b.docScroller)||b.depth-a.depth||b.max-a.max||b.area-a.area);
    const targets=candidates.slice(0,MAX_SCROLL_CONTAINERS).map(x=>x.el);
    const saved=targets.map(el=>({el,top:el.scrollTop,left:el.scrollLeft}));
    const merge=(key,value)=>{
      const seen=new Set((base[key]||[]).map(x=>JSON.stringify(x)));
      for(const item of value||[]){const k=JSON.stringify(item);if(!seen.has(k)){seen.add(k);base[key].push(item);}}
    };
    let samples=0,moved=0,expanded=0;
    const scrollCoverage=[];
    const maxSamples=Math.max(1,Math.min(MAX_DEEP_SAMPLES,Number(sampleLimit)||MAX_DEEP_SAMPLES));
    const capture=()=>{
      const part=getPageData(); samples++;
      for(const key of ['headings','buttons','links','inputs','brokenImages','emptyButtons'])merge(key,part[key]);
      if(part.bodyText && part.bodyText!==base.bodyText)base.bodyText=(base.bodyText+'\n'+part.bodyText).slice(0,160000);
    };
    try {
      if(!targets.length) capture();
      for(let index=0;index<targets.length && samples<maxSamples;index++){
        const target=targets[index];
        if(!target.isConnected)continue;
        const remainingTargets=Math.max(1,targets.length-index);
        const targetBudget=Math.max(1,Math.floor((maxSamples-samples)/remainingTargets));
        let localSamples=0, lastTop=-1, stagnant=0;
        const targetInfo={label:clean(target.getAttribute('aria-label')||target.id||target.getAttribute('role')||target.tagName.toLowerCase()).slice(0,100),className:String(target.className?.baseVal||target.className||'').slice(0,100),initialScrollHeight:target.scrollHeight,clientHeight:target.clientHeight,maxScroll:Math.max(0,target.scrollHeight-target.clientHeight),samples:0,reachedBottom:false,lazyExpanded:false};
        // Begin at the saved position, then traverse the complete scroll range.
        try{target.scrollTop=0;}catch(_){}
        await sleep(160); capture(); localSamples++; targetInfo.samples++;
        while(samples<maxSamples && localSamples<targetBudget){
          const max=Math.max(0,target.scrollHeight-target.clientHeight);
          const step=Math.max(90,Math.floor(target.clientHeight*.58));
          const next=Math.min(max,Math.max(0,target.scrollTop)+step);
          if(next<=target.scrollTop+2 || next===lastTop)break;
          lastTop=target.scrollTop;
          try{target.scrollTop=next;}catch(_){}
          await sleep(190);
          if(Math.abs(target.scrollTop-lastTop)>2)moved++;
          else stagnant++;
          const oldHeight=target.scrollHeight;
          capture(); localSamples++; targetInfo.samples++;
          if(target.scrollHeight>oldHeight+20){expanded++;targetInfo.lazyExpanded=true;}
          // Lazy/virtualized lists may extend as the bottom is approached.
          if(stagnant>=2)break;
        }
        targetInfo.finalScrollHeight=target.scrollHeight;
        targetInfo.finalScrollTop=target.scrollTop;
        targetInfo.reachedBottom=target.scrollTop+target.clientHeight>=target.scrollHeight-4;
        targetInfo.maxScroll=Math.max(targetInfo.maxScroll,target.scrollHeight-target.clientHeight);
        scrollCoverage.push(targetInfo);
      }
    } finally {
      for(const p of saved){try{if(p.el.isConnected){p.el.scrollTop=p.top;p.el.scrollLeft=p.left;}}catch(_){}}
    }
    base.headings=unique(base.headings);
    base.links=unique(base.links.map(x=>JSON.stringify(x))).map(x=>JSON.parse(x));
    base.deepScan={enabled:true,detectedScrollContainers:candidates.length,scrollContainers:targets.length,
      viewportSamples:samples,successfulScrollMoves:moved,lazyLoadExpansions:expanded,
      inspectedDomNodes:nodes.length,restoredScrollPositions:true,maxSamples,
      scrollCoverage,containersReachedBottom:scrollCoverage.filter(x=>x.reachedBottom).length,
      containersNotFullyReached:scrollCoverage.filter(x=>!x.reachedBottom).length,
      containerLimitReached:candidates.length>targets.length,sampleLimitReached:samples>=maxSamples,
      coverage:targets.length?'nested scrollable regions sampled':'no qualifying scrollable overflow regions found'};
    state.pages[base.url]=base; recordGameAudit(base.gameStateAudit);
    state.counters.scans++; state.lastRun=now();
    addFinding(targets.length?'pass':'warning','Deep page scan',
      'Scanned '+samples+' viewport position(s); detected '+candidates.length+' scrollable region(s), sampled '+targets.length+', reached bottom in '+scrollCoverage.filter(x=>x.reachedBottom).length+', incomplete '+scrollCoverage.filter(x=>!x.reachedBottom).length+', moved '+moved+' time(s), lazy expansions '+expanded+'.',
      base.url,base.deepScan.coverage+'. '+base.headings.length+' headings, '+base.links.length+' links, '+base.buttons.length+' controls, '+base.inputs.length+' inputs. Scroll positions restored; no game actions clicked.');
    saveStore(); render(); return base;
  };

  const scanCurrentPage = () => {
    const data = getPageData();
    state.pages[data.url] = data;
    recordGameAudit(data.gameStateAudit);
    state.counters.scans++;
    state.lastRun = now();
    addFinding('pass', 'Page scan', `Scanned "${data.title || data.url}"`, data.url,
      `${data.headings.length} headings, ${data.links.length} links, ${data.buttons.length} buttons, ${data.inputs.length} inputs.`);
    if (!data.title) addFinding('warning', 'Accessibility/metadata', 'Page has no document title.');
    if (!data.headings.length) addFinding('warning', 'Content structure', 'No visible headings found.');
    if (data.emptyButtons.length) addFinding('warning', 'Usability', `${data.emptyButtons.length} visible button(s) have no accessible text.`);
    if (data.brokenImages.length) addFinding('warning', 'Assets', `${data.brokenImages.length} image(s) appear broken.`, data.url, data.brokenImages.join('\n'));
    if (data.inputs.some(x => x.type === 'password') && !location.protocol.startsWith('https')) addFinding('error', 'Security', 'Password field detected on a non-HTTPS page.');
    saveStore(); render();
    return data;
  };

  const getCandidates = () => {
    const found = [];
    for (const page of Object.values(state.pages)) {
      for (const l of page.links || []) if (l.href && !state.visited.includes(l.href)) found.push(l.href);
    }
    return unique(found).slice(0, MAX_PAGES);
  };

  const crawlPages = async () => {
    if (state.running) return;
    state.running = true; state.queue = getCandidates(); state.visited = unique([...state.visited, location.href]);
    render();
    let opened = 0;
    addFinding('pass', 'Exploration', 'Exploration queue started. Open each discovered page in this tab to inspect it; this tool will not silently navigate away from the game.');
    while (state.queue.length && opened < MAX_PAGES) {
      const url = state.queue.shift();
      if (!url || state.visited.includes(url)) continue;
      state.visited.push(url); opened++;
      state.links.push({ url, discoveredAt: now(), status: 'discovered', note: 'Open URL to scan; cross-page fetching may be blocked by app routing or browser security.' });
    }
    state.running = false;
    saveStore(); render();
    addFinding('warning', 'Exploration', `${opened} page/link candidate(s) queued. Use Open next to visit and scan one at a time.`, location.href, 'Automatic navigation is intentionally avoided to protect unsaved game progress.');
  };

  const checkLinks = async () => {
    const urls = unique(Object.values(state.pages).flatMap(p => (p.links || []).map(l => l.href).filter(Boolean))).slice(0, MAX_LINK_CHECKS);
    if (!urls.length) return addFinding('pass', 'Link check', 'No same-site links were present in the scanned view; there was nothing to verify.');
    let done = 0;
    for (const url of urls) {
      try {
        const response = await fetch(url, { method: 'HEAD', credentials: 'same-origin', redirect: 'follow' });
        const status = response.status;
        state.links.push({ url, checkedAt: now(), status: status >= 400 ? 'failed' : 'ok', httpStatus: status });
        if (status >= 400) addFinding('error', 'Broken link', `Link returned HTTP ${status}`, url);
        else addFinding('pass', 'Link check', `Link responded HTTP ${status}`, url);
      } catch (e) {
        state.links.push({ url, checkedAt: now(), status: 'blocked/unknown', note: clean(e.message) });
        addFinding('warning', 'Link check', 'Could not verify link (possibly blocked by browser/CORS/server).', url, clean(e.message));
      }
      done++;
      if (done % 5 === 0) { saveStore(); render(); }
      await new Promise(r => setTimeout(r, 180));
    }
    saveStore(); render();
  };


  // Read-only same-origin page crawler. Uses GET only, parses returned HTML without
  // executing its scripts, and never submits forms or clicks transaction controls.
  const autoOpenDiscoveredPages = async () => {
    const blocked = /(logout|signout|delete|remove|purchase|checkout|payment|transfer|withdraw|deposit|claim|collect|apply|submit|buy|sell|upgrade|repair|invest|donate|send|build|craft|consume|attack|fight|work-now|clock-in|clock-out)/i;
    const seen = new Set([location.href]);
    const queue = [];
    const addUrls = (links) => {
      for (const link of links || []) {
        try {
          const u = new URL(typeof link === 'string' ? link : link.href, location.href);
          u.hash = '';
          if (u.origin !== ORIGIN || blocked.test(u.pathname) || blocked.test(u.search) || seen.has(u.href)) continue;
          seen.add(u.href); queue.push(u.href);
        } catch (_) {}
      }
    };
    addUrls(getPageData().links);
    for (const page of Object.values(state.pages)) addUrls(page.links);
    let inspected = 0;
    while (queue.length && inspected < MAX_PAGES) {
      const url = queue.shift();
      try {
        const response = await fetch(url, { method: 'GET', credentials: 'same-origin', redirect: 'follow', headers: { 'Accept': 'text/html' } });
        const type = response.headers.get('content-type') || '';
        if (!response.ok || !type.includes('text/html')) {
          state.links.push({ url, checkedAt: now(), status: response.ok ? 'non-html-skipped' : 'failed', httpStatus: response.status });
          continue;
        }
        const html = await response.text();
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const bodyText = clean(doc.body?.innerText || doc.body?.textContent || '').slice(0, 30000);
        const headings = [...doc.querySelectorAll('h1,h2,h3,h4,[role="heading"]')].map(textOf).filter(Boolean);
        const links = [...doc.querySelectorAll('a[href]')].map(a => ({ text: clean(a.textContent || a.getAttribute('aria-label') || ''), href: safeUrl(new URL(a.getAttribute('href'), url).href), target: a.target || '' })).filter(x => x.href);
        const buttons = [...doc.querySelectorAll('button,[role="button"],input[type="button"],input[type="submit"]')].map(b => ({ text: clean(b.textContent || b.value || b.getAttribute('aria-label') || ''), disabled: !!b.disabled, type: b.getAttribute('type') || '', tag: b.tagName.toLowerCase() }));
        const inputs = [...doc.querySelectorAll('input,select,textarea')].map(el => ({ type: el.type || el.tagName.toLowerCase(), name: el.name || '', label: el.getAttribute('aria-label') || '', placeholder: el.getAttribute('placeholder') || '', required: !!el.required, disabled: !!el.disabled }));
        const data = { url: response.url || url, title: clean(doc.title), scannedAt: now(), headings: unique(headings), buttons, links: unique(links.map(x => JSON.stringify(x))).map(x => JSON.parse(x)), inputs, bodyText, categories: {}, brokenImages: [], emptyButtons: buttons.filter(b => !clean(b.text)), duplicateLinkCount: 0, documentReady: 'fetched-html-not-executed', viewport: null, economyCandidates: extractEconomyCandidates(bodyText, url), appMeta: { description: doc.querySelector('meta[name="description"]')?.content || '', lang: doc.documentElement.lang || '' }, crawlMethod: 'same-origin GET; scripts not executed' };
        for (const [group, words] of Object.entries(KEYWORDS)) data.categories[group] = words.filter(w => bodyText.toLowerCase().includes(w));
        state.pages[data.url + '#fetched'] = data;
        state.counters.scans++; inspected++;
        state.links.push({ url, checkedAt: now(), status: 'fetched-read-only', httpStatus: response.status });
        prepend('exploreLog', { time: now(), label: 'Fetched page', tag: 'a', href: url, changed: true, from: location.href, to: data.title || url, headings: data.headings.slice(0, 20), evidence: data.economyCandidates.slice(0, 30), note: 'Same-origin HTML fetched and parsed without executing page scripts.' }, 500);
        addUrls(data.links);
        if (state.exploreLog.length > 500) state.exploreLog.length = 500;
      } catch (e) {
        state.links.push({ url, checkedAt: now(), status: 'blocked/unknown', note: clean(e.message) });
      }
      if (inspected % 4 === 0) { saveStore(); render(); }
      await sleep(150);
    }
    addFinding('pass', 'Automatic page discovery', `Read-only page crawl finished: ${inspected} same-site HTML page(s) fetched.`, location.href, 'Only GET requests were used. HTML scripts were not executed; single-page app content may require in-app navigation to reveal.');
    saveStore(); render();
  };

  // Read-only static audit of loaded same-origin JavaScript bundles. Source is fetched
  // as text, never executed. Only identifier names and keyword counts are retained.
  const SOURCE_MODULES = [
    ['game-core','/js/game.js'],
    ['npc-workers','/js/npc-workers.js'],
    ['buhay-ui','/js/buhay-ui.js'],
    ['buhay-rules','/js/buhay-rules.js'],
    ['homestead','/js/homestead.js'],
    ['business-rules','/js/business-rules.js'],
    ['business-ui','/js/business-ui.js'],
    ['estate-rules','/js/estate-rules.js'],
    ['estate-ui','/js/estate-ui.js'],
    ['diploma','/js/diploma.js'],
    ['exams','/js/exams.js'],
    ['lessons','/js/lessons.js'],
    ['service-rules','/js/service-rules.js'],
    ['service-ui','/js/service-ui.js'],
    ['activity','/js/activity.js'],
    ['money','/js/money.js'],
    ['money-ui','/js/money-ui.js'],
    ['next-tasks','/js/next-tasks.js'],
    ['profile-ui','/js/profile-ui.js'],
    ['gov-rules','/js/gov-rules.js']
  ];
  const SOURCE_SIGNAL_GROUPS = {
    farmingWorkers:/worker|hire|staff|field|farm|livestock|crop|harvest|plant|paddy/ig,
    careerEducation:/career|profession|job|license|licence|degree|school|skill|exam|diploma|promotion|rank|academy/ig,
    economyBusiness:/cash|bank|salary|pay|wage|income|profit|cost|price|bill|rent|business|company|sale|market|revenue/ig,
    timeAndProgress:/day|turn|hour|shift|schedule|energy|clock|cooldown|progress|level|experience|promotion/ig,
    saveAndSync:/save|sync|persist|storage|serialize|deserialize|revision|server|cloud/ig
  };
  const sourceNameRelevant = name => /(worker|hire|staff|field|farm|livestock|crop|harvest|job|career|license|licence|degree|school|skill|exam|pay|bank|cash|bill|rent|business|profit|sale|market|sync|save|time|clock|task)/i.test(name);
  const auditClientSource = async (force = false) => {
    const discovered = discoverPageRuntime();
    const available = (discovered.scriptFiles || []).map(x => typeof x === 'string' ? x : x.url).filter(Boolean);
    const known = SOURCE_MODULES.map(([id,suffix]) => {
      const url=available.find(raw => {
        try { const u=new URL(raw,location.href); return u.origin===ORIGIN && u.pathname.endsWith(suffix); } catch (_) { return false; }
      });
      return url ? {id,url,discoveryType:'known-module'} : null;
    }).filter(Boolean);
    const knownUrls=new Set(known.map(x=>x.url));
    const runtimeModules=available.filter(raw=>{
      try { const u=new URL(raw,location.href); return u.origin===ORIGIN && /\.(js|mjs)$/i.test(u.pathname); } catch(_) { return false; }
    }).filter(url=>!knownUrls.has(url)).map(url=>({id:'runtime:'+new URL(url,location.href).pathname.split('/').pop(),url,discoveryType:'runtime-discovered'}));
    const selected=[...known,...runtimeModules].slice(0,MAX_SOURCE_MODULES);
    const fingerprint = selected.map(x=>x.url).join('|');
    if (!force && state.sourceAudit?.status === 'complete' && state.sourceAudit.fingerprint === fingerprint) return state.sourceAudit;
    state.sourceAudit = {status:'running',startedAt:now(),fingerprint,selectedCount:selected.length,knownModuleCount:known.length,runtimeDiscoveredModuleCount:runtimeModules.length,moduleLimit:MAX_SOURCE_MODULES,modules:[],summary:null};
    saveStore(); render();
    const modules=[];
    const propertyRx=/(?:GAME\.S|window\.GAME\.S|\bS)\s*\.\s*([A-Za-z_$][\w$]*)/g;
    const functionRx=/(?:function\s+([A-Za-z_$][\w$]*)\s*\(|(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>))/g;
    const globalRx=/(?:window|globalThis)\.([A-Za-z_$][\w$]*)\s*=/g;
    const pageFetch=typeof PAGE.fetch==='function'?PAGE.fetch.bind(PAGE):fetch;
    for (const item of selected.slice(0,MAX_SOURCE_MODULES)) {
      const entry={id:item.id,url:item.url,discoveryType:item.discoveryType||'known-module',status:'pending',bytes:0,truncated:false,signalCounts:{},stateProperties:[],functionNames:[],globalNames:[]};
      try {
        const u=new URL(item.url,location.href);
        if (u.origin !== ORIGIN || !/\.(js|mjs)$/i.test(u.pathname)) throw new Error('Skipped non-same-origin or non-JavaScript URL.');
        const controller=new AbortController();
        const timeout=setTimeout(()=>controller.abort(),10000);
        let response;
        try { response=await pageFetch(u.href,{method:'GET',credentials:'same-origin',redirect:'follow',headers:{Accept:'application/javascript, text/javascript, */*'},signal:controller.signal}); }
        finally { clearTimeout(timeout); }
        if (!response.ok) throw new Error('HTTP '+response.status);
        const contentType=response.headers.get('content-type')||'';
        if (contentType && !/(javascript|ecmascript|text\/plain|octet-stream)/i.test(contentType)) throw new Error('Skipped unexpected content type: '+contentType.slice(0,80));
        let source=await response.text();
        entry.bytes=source.length;
        if (source.length>900000) { source=source.slice(0,900000); entry.truncated=true; }
        for (const [group,rx] of Object.entries(SOURCE_SIGNAL_GROUPS)) {
          rx.lastIndex=0; const matches=source.match(rx)||[]; entry.signalCounts[group]=matches.length;
        }
        const propSet=new Set(); let m;
        propertyRx.lastIndex=0;
        while ((m=propertyRx.exec(source)) && propSet.size<100) if(sourceNameRelevant(m[1])) propSet.add(m[1]);
        entry.stateProperties=[...propSet];
        const fnSet=new Set();
        functionRx.lastIndex=0;
        while ((m=functionRx.exec(source)) && fnSet.size<100) { const name=m[1]||m[2]; if(name && sourceNameRelevant(name)) fnSet.add(name); }
        entry.functionNames=[...fnSet].slice(0,60);
        const globalSet=new Set();
        globalRx.lastIndex=0;
        while ((m=globalRx.exec(source)) && globalSet.size<40) if(sourceNameRelevant(m[1])) globalSet.add(m[1]);
        entry.globalNames=[...globalSet];
        entry.status='scanned';
        source='';
      } catch(e) {
        entry.status='unavailable';
        entry.error=clean(e && e.message || e).slice(0,180);
      }
      modules.push(entry);
      state.sourceAudit.modules=modules.slice();
      saveStore(); render();
      await sleep(80);
    }
    const scanned=modules.filter(x=>x.status==='scanned').length;
    const aggregate={};
    for (const key of Object.keys(SOURCE_SIGNAL_GROUPS)) aggregate[key]=modules.reduce((n,x)=>n+(x.signalCounts?.[key]||0),0);
    state.sourceAudit={status:'complete',startedAt:state.sourceAudit.startedAt,completedAt:now(),fingerprint,selectedCount:selected.length,knownModuleCount:known.length,runtimeDiscoveredModuleCount:runtimeModules.length,moduleLimit:MAX_SOURCE_MODULES,
      scannedCount:scanned,unavailableCount:modules.length-scanned,modules,summary:aggregate};
    addFinding(scanned?'pass':'warning','Client source audit','Read-only source audit: '+scanned+'/'+modules.length+' selected game modules scanned.',
      location.href,'Only same-origin JavaScript was fetched as text; it was not executed. Stored output contains names/counts only, not source code.');
    saveStore(); render();
    return state.sourceAudit;
  };

  // Systematic, conservative SPA navigation explorer.
  // Re-discovers controls after EVERY interaction so dynamically rendered menus,
  // nested tabs, and custom clickable elements can be found without stale nodes.
  const NAV_ALLOW = /^(home|map|people|mine|chat|me|profile|explore|menu|dashboard|jobs?|work|career|careers|business|market|property|properties|bank|banking|activities|activity|education|school|training|politics|government|community|inventory|assets|finance|wallet|hospital|health|police|military|marine|fire|settings|farm|farms|farming|livestock|vehicles?|services?|seminars?|sessions?|courses?|skills?)$/i;
  const NAV_HINT = /(home|map|people|mine|chat|profile|explore|dashboard|career|job|work|business|market|property|bank|activit|education|school|training|politic|government|community|inventory|asset|finance|wallet|hospital|police|military|marine|fire|farm|livestock|vehicle|service|seminar|session|course|skill|menu|tab|nav|overview|details|records|history|stats|leaderboard|achievement|mission|quest)/i;
  const DANGEROUS = /(buy|purchase|sell|apply|submit|confirm|transfer|withdraw|deposit|pay|upgrade|repair|claim|collect|start|hire|invest|donate|delete|remove|send|build|craft|consume|use item|travel|attack|fight|work now|clock in|clock out|register|enroll|attend|vote|elect|harvest|plant|feed|breed|assign|move plot|manage plot)/i;
  const controlLabel = el => clean(
    textOf(el) || el.getAttribute('aria-label') || el.getAttribute('title') ||
    el.getAttribute('data-action') || el.getAttribute('data-tab') ||
    el.getAttribute('data-page') || el.getAttribute('data-route') ||
    el.getAttribute('name') || el.id || ''
  );
  const controlMeta = el => [
    el.getAttribute('aria-label'),el.getAttribute('title'),el.getAttribute('data-action'),
    el.getAttribute('data-tab'),el.getAttribute('data-page'),el.getAttribute('data-route'),
    el.getAttribute('aria-controls'),el.getAttribute('aria-current'),
    el.getAttribute('data-bs-toggle'),el.getAttribute('data-bs-target'),
    el.getAttribute('onclick'),el.id,
    typeof el.className==='string'?el.className:''
  ].filter(Boolean).join(' ');
  const getNavControls = () => {
    const selector = 'button,a,[role="button"],[role="tab"],[role="menuitem"],[onclick],[tabindex]:not([tabindex="-1"]),[data-action],[data-tab],[data-page],[data-route],[aria-controls],[aria-current],[data-bs-toggle],summary,input[type="button"],input[type="reset"]';
    return [...document.querySelectorAll(selector)]
      .filter(el => visible(el) && !el.disabled && el.getAttribute('aria-disabled')!=='true')
      .filter(el => !el.closest('#noypi-qa-panel') && !el.closest('#noypi-qa-launch') && !el.closest('#noypi-bot'))
      .map(el => {
        const label=controlLabel(el), meta=controlMeta(el), combined=(label+' '+meta).trim();
        const role=el.getAttribute('role')||'', tag=el.tagName.toLowerCase();
        const href=tag==='a'?safeUrl(el.href):null;
        const navSemantic=!!(el.closest('nav,[role="navigation"]') || /^(tab|menuitem)$/.test(role) ||
          ['data-tab','data-page','data-route','aria-controls','aria-current','data-bs-toggle'].some(a=>el.hasAttribute(a)));
        const handlerHint=!!(el.getAttribute('onclick') || el.onclick || /nav|tab|route|page|menu|open|show/i.test(combined));
        // Generic action labels are not safe navigation evidence by themselves.
        // In particular, "Work" may start a paid/game activity rather than open a menu.
        const ambiguousAction=/^(work|start|play|continue|enter|go|open|manage|select|confirm)$/i.test(label);
        const hasRoute=tag==='a' && !!href;
        const safe=!DANGEROUS.test(combined) &&
          (navSemantic || hasRoute || (!ambiguousAction && (NAV_ALLOW.test(label) || NAV_HINT.test(combined) || (handlerHint && NAV_HINT.test(combined)))));
        return {el,label:label||'[icon/unnamed navigation control]',meta,tag,href,navSemantic,handlerHint,safe};
      })
      .filter(x=>x.safe)
      .filter(x=>!x.href || x.href===location.href || new URL(x.href).origin===ORIGIN);
  };
  const pageFingerprint = () => {
    const d=getPageData();
    const active=[...document.querySelectorAll('[aria-selected="true"],[aria-current="page"],.active,.selected,[role="dialog"],dialog[open]')]
      .filter(visible).slice(0,100).map(el=>({
        tag:el.tagName.toLowerCase(),role:el.getAttribute('role')||'',
        label:clean(textOf(el)||el.getAttribute('aria-label')||el.id||'').slice(0,160),
        cls:String(el.className?.baseVal||el.className||'').slice(0,120)
      }));
    return {url:location.href,title:d.title,headings:d.headings,bodyText:d.bodyText.slice(0,20000),
      buttons:d.buttons.map(b=>b.text+'|'+b.tag+'|'+b.className+'|'+JSON.stringify(b.attributes||{})).filter(Boolean),
      links:d.links.map(l=>l.href),active};
  };
  const fingerprintKey = p => [p.url,p.title,(p.headings||[]).join('|'),
    (p.bodyText||'').slice(0,12000),(p.buttons||[]).join('|'),
    JSON.stringify(p.active||[]),(p.links||[]).join('|')].join('::');
  const sleep = ms => new Promise(r=>setTimeout(r,ms));
  // SPA views can render asynchronously. Wait for a changed fingerprint to settle
  // across consecutive samples instead of relying on one fixed delay.
  const waitForViewChange = async (beforeKey, maxWait = 2800) => {
    const started=Date.now();
    let lastChangedKey='', stableChangedSamples=0, latest=null;
    while(Date.now()-started<maxWait) {
      await sleep(220);
      latest=pageFingerprint();
      const key=fingerprintKey(latest);
      if(key===beforeKey) { lastChangedKey=''; stableChangedSamples=0; continue; }
      if(key===lastChangedKey) stableChangedSamples++;
      else { lastChangedKey=key; stableChangedSamples=1; }
      if(stableChangedSamples>=2) return latest;
    }
    return latest || pageFingerprint();
  };
  const autoExploreNavigation = async (askConfirmation = true) => {
    if(state.autoExploring) return;
    if(askConfirmation && !confirm('Start safe navigation exploration? It will click only navigation-like controls and re-discover them after every view change. It will NOT perform transactions or game actions. Keep this tab open.')) return;
    state.autoExploring=true; saveStore(); render();
    const qaPanel=document.getElementById('noypi-qa-panel');
    if(qaPanel) qaPanel.style.display='none';
    const attempted=new Set(); let inspected=0, actions=0, unchanged=0, capped=false, candidateCount=0;
    const MAX_NAV_ACTIONS=160, MAX_NAV_VIEWS=100;
    try {
      // Continue until no new safe control is found or a firm safety/time cap is reached.
      while(state.autoExploring && actions<MAX_NAV_ACTIONS && inspected<MAX_NAV_VIEWS) {
        const before=pageFingerprint(), viewKey=fingerprintKey(before);
        const controls=getNavControls();
        candidateCount=Math.max(candidateCount,controls.length);
        let next=null, nextKey='';
        for(const item of controls) {
          const signature=[item.tag,item.label,item.meta,item.href||''].join('|').toLowerCase();
          const key=viewKey+'##'+signature;
          if(!attempted.has(key)) { next=item; nextKey=key; break; }
        }
        if(!next) break;
        attempted.add(nextKey); actions++;
        const beforeUrl=location.href;
        try {
          // Native click is limited to visible, semantically navigation-like controls.
          next.el.click();
          const after=await waitForViewChange(viewKey);
          const changed=fingerprintKey(before)!==fingerprintKey(after);
          if(changed) {
            await sleep(250);
            const deepData=await scanCurrentPageDeep(220);
            const data=deepData||getPageData();
            const viewId='nav-'+actions+'-'+encodeURIComponent(next.label).slice(0,70);
            state.pages[data.url+'#'+viewId]=data;
            inspected++; unchanged=0;
          } else unchanged++;
          prepend('exploreLog',{time:now(),label:next.label,tag:next.tag,href:next.href||'',
            changed,from:before.title,to:after.title,fromUrl:beforeUrl,toUrl:location.href,
            headings:after.headings.slice(0,20),
            evidence:extractEconomyCandidates(after.bodyText,after.url).slice(0,30),
            note:changed?'Navigation changed visible game content; newly rendered controls will be rediscovered.'
              :'No visible view change detected; control recorded and not repeatedly clicked.'},500);
          saveStore(); render();
        } catch(err) {
          prepend('exploreLog',{time:now(),label:next.label,changed:false,error:clean(err.message)},500);
          saveStore();
        }
        await sleep(180);
      }
      capped=actions>=MAX_NAV_ACTIONS || inspected>=MAX_NAV_VIEWS;
      addFinding(capped?'warning':(inspected?'pass':'warning'),'Systematic exploration',
        `Navigation exploration ended: ${inspected} changed view(s), ${actions} safe control attempt(s), ${unchanged} unchanged attempt(s); maximum safe candidates seen on one view: ${candidateCount}.`,
        location.href,
        !candidateCount?'No controls matched the safe navigation rules. This is a discovery blocker, not proof that the game has no other screens.':
        !inspected?'Controls were found but none produced a detectable screen change. Review the control inventory and runtime/source evidence; do not claim navigation coverage.':
        capped?'Safety cap reached; additional navigation may remain undiscovered.':'Controls were re-discovered after each interaction. Hidden, locked, or transaction-gated screens may remain.');
    } finally {
      state.autoExploring=false;
      if(qaPanel) qaPanel.style.display='block';
      saveStore(); render();
    }
  };
  const stopAutoExplore = () => { state.autoExploring=false; addFinding('warning','Systematic exploration','Stop requested. The current safe navigation check will finish before stopping.'); saveStore(); render(); };

  // Career audit: classify captured UI and source evidence by lifecycle stage.
  // This remains read-only; button labels are recorded as evidence, never clicked.
  const careerAudit = () => {
    const pages = Object.values(state.pages);
    if (!pages.length) return addFinding('warning', 'Career audit', 'Scan game pages before running a career audit.');
    const lifecycle = [
      ['Career tracks and roles', ['police','marine','military','mayor','politics','career','profession','rank','officer']],
      ['Education and qualifications', ['school','education','degree','diploma','qualification','certificate','license','licence','exam']],
      ['Seminars, courses and training', ['seminar','course','training','academy','workshop','session']],
      ['Registration and attendance', ['register','registration','attend','attendance','present','enrol','enroll']],
      ['Schedules and deadlines', ['schedule','upcoming','deadline','date','time','calendar','available']],
      ['Experience and progression', ['experience','exp','promotion','promote','level','rank','service','duty']],
      ['Applications and candidacy', ['application','apply','candidate','candidacy','mayor','campaign','election']]
    ];
    const pageEvidence = pages.map(p => {
      const pageText = (p.title+'\n'+(p.headings||[]).join('\n')+'\n'+(p.bodyText||'')).toLowerCase();
      const buttons = (p.buttons||[]).map(b => clean(b.text)).filter(Boolean);
      const relevantButtons = buttons.filter(label =>
        /seminar|session|attend|attendance|register|registration|training|course|schedule|career|police|marine|military|mayor|politic|candidate|candidacy|rank|promotion|exam|license|qualification|certificate|academy/i.test(label)
      );
      return {
        page: p.title || p.url,
        url: p.url,
        matchedAreas: lifecycle.filter(([,words])=>words.some(w=>pageText.includes(w))).map(([label])=>label),
        relevantButtons: unique(relevantButtons).slice(0,80),
        relevantHeadings: (p.headings||[]).filter(h=>/career|seminar|session|attend|register|training|course|police|marine|military|mayor|politic|rank|promotion|exam|license|qualification|certificate|academy/i.test(h)).slice(0,40),
        evidenceSnippets: (p.bodyText||'').split(/(?<=[.!?])\s+/).filter(s=>/seminar|session|attend|attendance|register|registration|training|course|schedule|career|police|marine|military|mayor|politic|candidate|candidacy|rank|promotion|exam|license|qualification|certificate|academy/i.test(s)).slice(0,30).map(s=>clean(s).slice(0,300))
      };
    }).filter(p=>p.matchedAreas.length||p.relevantButtons.length||p.relevantHeadings.length||p.evidenceSnippets.length);
    const all = pages.map(p => `${p.title}\n${(p.headings||[]).join('\n')}\n${p.bodyText||''}`).join('\n').toLowerCase();
    const sourceNames=(state.sourceAudit?.modules||[]).flatMap(m=>[
      ...(m.stateProperties||[]).map(name=>({module:m.id,kind:'state',name})),
      ...(m.functionNames||[]).map(name=>({module:m.id,kind:'function',name}))
    ]);
    const careerSymbols=sourceNames.filter(x=>/career|profession|job|work|employ|promotion|promot|rank|skill|level|license|diploma|exam|salary|wage|pay|experience|xp|seminar|session|attend|register|course|training|academy|candidate|mayor|politic/i.test(x.name));
    const lifecycleSummary=lifecycle.map(([area,words])=>({
      area,
      status:words.some(w=>all.includes(w))?'evidence found':'not found in captured pages',
      termsFound:words.filter(w=>all.includes(w))
    }));
    const enriched={
      lifecycleSummary,
      capturedCareerPages:pageEvidence.slice(0,100),
      sourceEvidence:{
        careerSymbolCount:careerSymbols.length,
        careerSymbols:careerSymbols.slice(0,160),
        note:'Visible labels and source symbols are discovery evidence only. They do not prove an activity is available, completed, or safe to automate.'
      },
      coverageNote:'Read-only audit of screens actually captured. Missing evidence means not observed in this run, not proof that the game has no such feature.'
    };
    const found=KEYWORDS.careers.filter(t=>all.includes(t));
    addFinding('pass','Career lifecycle audit',
      `Captured ${pageEvidence.length} career-relevant page(s); ${careerSymbols.length} career-related source symbol(s); evidence terms: ${found.join(', ')||'none'}.`,
      location.href,JSON.stringify(enriched,null,2));
    return enriched;
  };

  const economyAudit = () => {
    const pages = Object.values(state.pages);
    if (!pages.length) return addFinding('warning', 'Economy audit', 'Scan game pages first. Open money, shop, work, business, property, banking, and activity screens, then scan each page.');
    const candidates = pages.flatMap(p => (p.economyCandidates && p.economyCandidates.length) ? p.economyCandidates : extractEconomyCandidates(p.bodyText || '', p.url));
    const deduped = [];
    const seen = new Set();
    for (const c of candidates) { const k = [c.page,c.line,c.amount,c.type].join('|'); if (!seen.has(k)) { seen.add(k); deduped.push(c); } }
    state.economics = deduped.slice(-1000);
    const income = deduped.filter(x => x.type === 'income');
    const costs = deduped.filter(x => x.type === 'cost');
    const balances = deduped.filter(x => x.type === 'balance_or_amount');
    const byLine = new Map();
    for (const x of deduped) { const k = x.page + '|' + x.line; if (!byLine.has(k)) byLine.set(k,x); }
    const ranked = [...byLine.values()].map(x => ({...x, decision: x.type === 'income' ? 'Potential earning source — verify repeatability and time/energy cost' : x.type === 'cost' ? 'Potential expense/investment — verify necessity and recurring costs' : 'Unclassified — needs manual review'}));
    const sourceNames=(state.sourceAudit?.modules||[]).flatMap(m=>[
      ...(m.stateProperties||[]).map(name=>({module:m.id,kind:'state',name})),
      ...(m.functionNames||[]).map(name=>({module:m.id,kind:'function',name}))
    ]);
    const economySymbols=sourceNames.filter(x=>/money|cash|wallet|bank|salary|wage|pay|income|revenue|profit|expense|cost|price|business|market|rent|tax|interest|capital|transaction|ledger/i.test(x.name));
    const report = {
      scannedPages: pages.length, amountMentions: deduped.length,
      incomeMentions: income.length, costMentions: costs.length, balanceOrOtherMentions: balances.length,
      incomeAmounts: income.map(x=>x.amount), costAmounts: costs.map(x=>x.amount),
      comparisonStatus: income.length && costs.length ? 'Income and cost evidence both found; pairings/periods are not yet known.' : 'Insufficient matched income-and-cost evidence for ROI or profit calculations.',
      sourceEvidence:{economySymbolCount:economySymbols.length,symbols:economySymbols.slice(0,120),
        note:'Source symbol names are discovery clues only; no profit, payout, or ROI is inferred from names.'},
      candidates: ranked.slice(0,250)
    };
    const summary = `Economy audit: ${pages.length} scanned page(s), ${income.length} possible income mention(s), ${costs.length} possible cost mention(s), ${balances.length} other/balance mention(s). No ROI is calculated unless matching amounts, time periods, and action costs are verified.`;
    addFinding(deduped.length ? 'pass' : 'warning', 'Economy audit', summary, location.href, JSON.stringify(report, null, 2));
    saveStore(); render();
    return report;
  };

  const addEconomicTest = (activity, income, cost, minutes, energy, notes) => {
    const name = clean(activity);
    const gross = Number(income), expense = Number(cost), mins = Number(minutes), energyUsed = Number(energy || 0);
    if (!name || ![gross, expense, mins, energyUsed].every(Number.isFinite) || gross < 0 || expense < 0 || mins <= 0 || energyUsed < 0) {
      addFinding('warning', 'Economic test', 'Enter an activity, non-negative income/cost/energy, and time greater than zero.');
      return;
    }
    const net = gross - expense;
    const test = { id:'E'+Date.now().toString(36), time:now(), activity:name, grossIncome:gross, totalCost:expense, netProfit:net, minutes:mins, energy:energyUsed, profitPerHour:net/(mins/60), roiPercent:expense > 0 ? (net/expense)*100 : null, notes:clean(notes), source:'manual measured test' };
    prepend('economicTests', test, 200);
    if (state.economicTests.length > 500) state.economicTests.length = 500;
    saveStore(); render();
    addFinding('pass', 'Economic test', `${name}: net ${net >= 0 ? 'profit' : 'loss'} ₱${Math.abs(net).toLocaleString('en-PH')}; estimated ₱${test.profitPerHour.toLocaleString('en-PH',{maximumFractionDigits:2})}/hour.`, location.href, JSON.stringify(test,null,2));
  };

  const economicRanking = () => [...(state.economicTests||[])].sort((a,b)=>b.profitPerHour-a.profitPerHour);

  // Measure a real activity by comparing the visible wallet and energy before/after.
  // The user starts and finishes the measurement manually; the tester never performs transactions.
  const readGameMetrics = () => {
    const body = String(document.body?.innerText || '');
    const moneyMatches = [...body.matchAll(/(?:₱|PHP\s*)([\d,]+(?:\.\d{1,2})?)\s*([KMB])?/gi)];
    const money = moneyMatches.length ? (() => {
      const m = moneyMatches[0];
      const n = Number(String(m[1]).replace(/,/g,''));
      const scale = ({K:1e3,M:1e6,B:1e9})[(m[2]||'').toUpperCase()] || 1;
      return Number.isFinite(n) ? n*scale : null;
    })() : null;
    const energyMatch = body.match(/(?:⚡|energy)\s*[:：]?\s*([\d,]+)/i);
    const energy = energyMatch ? Number(energyMatch[1].replace(/,/g,'')) : null;
    return { money, energy, capturedAt: now(), url: location.href };
  };
  const startActivityMeasurement = activity => {
    const name = clean(activity);
    if (!name) return addFinding('warning','Economic measurement','Enter an activity name before starting.');
    if (state.activeMeasurement) return addFinding('warning','Economic measurement','Finish or cancel the current measurement first.');
    const before = readGameMetrics();
    if (before.money === null) return addFinding('warning','Economic measurement','Could not read your visible wallet balance. Open a screen showing your ₱ balance and try again.');
    state.activeMeasurement = { activity:name, startedAt:Date.now(), before, startPage:location.href };
    saveStore(); render();
    addFinding('pass','Economic measurement',`Started measuring "${name}". Now perform the activity yourself, then press Finish measurement.`,location.href,JSON.stringify(before));
  };
  const finishActivityMeasurement = () => {
    const active = state.activeMeasurement;
    if (!active) return addFinding('warning','Economic measurement','No activity measurement is running.');
    const after = readGameMetrics();
    if (after.money === null) return addFinding('warning','Economic measurement','Could not read the ending wallet balance. Return to a screen showing your ₱ balance, then finish again.');
    const minutes = Math.max((Date.now()-active.startedAt)/60000, 1/60);
    const delta = after.money-active.before.money;
    const energyUsed = active.before.energy !== null && after.energy !== null ? active.before.energy-after.energy : null;
    const test = {
      id:'E'+Date.now().toString(36), time:now(), activity:active.activity,
      startBalance:active.before.money, endBalance:after.money,
      grossIncome:Math.max(0,delta), totalCost:Math.max(0,-delta), netProfit:delta,
      balanceChange:delta, minutes, energy:energyUsed,
      profitPerHour:delta/(minutes/60),
      profitPerEnergy:energyUsed !== null && energyUsed > 0 ? delta/energyUsed : null,
      roiPercent:null,
      notes:'Measured from visible wallet change. Avoid other purchases/income during the measurement window.',
      source:'screen-delta measured', startPage:active.startPage, endPage:location.href,
      energyBefore:active.before.energy, energyAfter:after.energy
    };
    prepend('economicTests', test, 200);
    if (state.economicTests.length>500) state.economicTests.length=500;
    state.activeMeasurement=null;
    saveStore(); render();
    addFinding('pass','Economic measurement',`${test.activity}: wallet ${delta>=0?'+':'−'}₱${Math.abs(delta).toLocaleString('en-PH',{maximumFractionDigits:2})}; ${test.profitPerHour>=0?'profit':'loss'} rate ₱${Math.abs(test.profitPerHour).toLocaleString('en-PH',{maximumFractionDigits:2})}/hour.`,location.href,JSON.stringify(test,null,2));
  };
  const cancelActivityMeasurement = () => {
    if (!state.activeMeasurement) return;
    state.activeMeasurement=null; saveStore(); render();
    addFinding('warning','Economic measurement','Active measurement cancelled; no result recorded.');
  };

  const makeSnapshot = () => {
    const snapshot = { time: now(), pages: Object.fromEntries(Object.entries(state.pages).map(([url,p]) => [url, {
      title:p.title, headings:p.headings, buttons:p.buttons.map(b=>b.text), links:p.links.map(l=>l.href), categories:p.categories
    }])) };
    const previous = state.snapshots[state.snapshots.length - 1];
    let diff = { addedPages: [], removedPages: [], changedPages: [] };
    if (previous) {
      const oldUrls = Object.keys(previous.pages), newUrls = Object.keys(snapshot.pages);
      diff.addedPages = newUrls.filter(u=>!oldUrls.includes(u));
      diff.removedPages = oldUrls.filter(u=>!newUrls.includes(u));
      diff.changedPages = newUrls.filter(u=>oldUrls.includes(u) && JSON.stringify(previous.pages[u]) !== JSON.stringify(snapshot.pages[u]));
    }
    snapshot.diff = diff; state.snapshots.push(snapshot); if (state.snapshots.length > 30) state.snapshots.shift();
    addFinding('pass', 'Regression snapshot', `Snapshot saved. Added: ${diff.addedPages.length}, removed: ${diff.removedPages.length}, changed: ${diff.changedPages.length}.`);
    saveStore(); return snapshot;
  };

  const exportData = (format='json') => {
    const payload = { app: APP, version: VERSION, exportedAt: now(), origin: ORIGIN, state };
    let content, mime, ext;
    if (format === 'csv') {
      const rows = [['section','time','severity','category','message','url','detail','amount','type','confidence'], ...state.findings.map(f=>['finding',f.time,f.severity,f.category,f.message,f.url,f.detail,'','','']), ...(state.economics||[]).map(e=>['economy','', '', 'Economic candidate', e.line, e.page, e.decision, e.amount, e.type, e.confidence]), ...(state.exploreLog||[]).map(e=>['navigation',e.time,'','Navigation exploration',e.label,e.href,e.note||e.error||'', '', '',e.changed?'changed':'no-change']), ...(state.economicTests||[]).map(e=>['measured-test',e.time,'','Economic experiment',e.activity,e.source,e.notes,`income=${e.grossIncome};cost=${e.totalCost};net=${e.netProfit};minutes=${e.minutes};energy=${e.energy};profitPerHour=${e.profitPerHour};ROI=${e.roiPercent ?? 'n/a'}`,'measured','manual'])];
      content = rows.map(r=>r.map(v=>'"'+String(v ?? '').replace(/"/g,'""')+'"').join(',')).join('\r\n');
      mime = 'text/csv'; ext = 'csv';
    } else { content = JSON.stringify(payload, null, 2); mime = 'application/json'; ext = 'json'; }
    const blob = new Blob([content], {type:mime});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = `noypi-qa-report-${new Date().toISOString().replace(/[:.]/g,'-')}.${ext}`;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(url), 3000);
  };

  // GitHub transport: QA and AutoPilot uploads are separate, independent actions.
  // The fine-grained token remains private in this userscript's Tampermonkey storage.
  const GITHUB_TOKEN_KEY = 'noypi_qa_github_token';
  const GITHUB_REPO = 'rckyvlnc1996/noypi-automation';

  const putGitHubJson = async (payload, reportPath, commitMessage) => {
    if (typeof GM_xmlhttpRequest !== 'function') throw new Error('Tampermonkey request permission is unavailable.');
    let token = '';
    try { token = typeof GM_getValue === 'function' ? GM_getValue(GITHUB_TOKEN_KEY, '') : ''; } catch (_) {}
    if (!token) {
      token = prompt('One-time setup: paste your GitHub fine-grained token. It will be saved privately in Tampermonkey on this device. Never share it in chat or in the repository.');
      if (!token) return false;
      token = String(token).trim();
      if (!token) return false;
      if (typeof GM_setValue === 'function') GM_setValue(GITHUB_TOKEN_KEY, token);
      else throw new Error('Private Tampermonkey storage is unavailable; token was not saved.');
    }

    const content = JSON.stringify(payload, null, 2);
    const encoded = btoa(unescape(encodeURIComponent(content)));
    const apiUrl = 'https://api.github.com/repos/' + GITHUB_REPO + '/contents/' + reportPath;
    await new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: 'PUT',
        url: apiUrl,
        headers: {
          'Authorization': 'Bearer ' + token,
          'Accept': 'application/vnd.github+json',
          'Content-Type': 'application/json',
          'X-GitHub-Api-Version': '2022-11-28'
        },
        data: JSON.stringify({ message: commitMessage, content: encoded, branch: 'main' }),
        timeout: 30000,
        onload: response => {
          if (response.status >= 200 && response.status < 300) resolve(response);
          else reject(new Error('GitHub upload failed (HTTP ' + response.status + '). Check token permissions and repository access.'));
        },
        onerror: () => reject(new Error('Network error while uploading the report to GitHub.')),
        ontimeout: () => reject(new Error('GitHub upload timed out.'))
      });
    });
    return true;
  };

  const uploadReportToGitHub = async () => {
    const payload = { app: APP, version: VERSION, exportedAt: now(), origin: ORIGIN, state };
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const reportPath = 'reports/qa/' + stamp.slice(0, 10) + '/noypi-qa-report-' + stamp + '.json';
    const uploaded = await putGitHubJson(payload, reportPath, 'Upload Noypi QA report ' + stamp);
    if (!uploaded) return false;
    state.githubUpload = { status: 'uploaded', path: reportPath, uploadedAt: now() };
    saveStore();
    return true;
  };

  const sendQAReport = async () => {
    const button = document.getElementById('noypi-qa-send-report');
    if (button) { button.disabled = true; button.textContent = 'Sending QA report…'; }
    try {
      const uploaded = await uploadReportToGitHub();
      if (!uploaded) {
        if (button) button.textContent = 'Send QA Report';
        return false;
      }
      if (button) button.textContent = '✓ QA Report Sent';
      render();
      return true;
    } catch (error) {
      state.githubUpload = { status: 'failed', error: clean(error.message || error), attemptedAt: now() };
      saveStore();
      if (button) { button.disabled = false; button.textContent = 'Retry QA Report Upload'; }
      addFinding('warning', 'QA report upload', clean(error.message || error));
      render();
      return false;
    }
  };

  // QA report uploads are handled only by the QA panel's own Send QA Report action.

  const reset = () => {
    if (state.fullAutoRunning || state.autoExploring) {
      addFinding('warning', 'Full reset', 'Wait for the current automatic test to finish before resetting.');
      return;
    }
    if (!confirm('FULL RESET: Permanently clear all Auto Tester settings, scans, findings, errors, economic records, navigation history, and snapshots stored by this script in this browser? This does not change your game account or GitHub files.')) return;
    const fresh = {
      startedAt: now(), pages: {}, links: [], findings: [], errors: [], snapshots: [],
      running: false, autoExploring: false, exploreLog: [], gameAudits: [], visited: [], queue: [],
      lastRun: null, economics: [], economicTests: [],
      counters: { scans: 0, passed: 0, warnings: 0, failed: 0 },
      fullAutoRunning: false, fullAutoProgress: '', activeMeasurement: null
    };
    for (const k of Object.keys(state)) delete state[k];
    Object.assign(state, fresh);
    try {
      if (typeof GM_setValue === 'function') GM_setValue(STORE, JSON.stringify(state));
      else localStorage.setItem(STORE, JSON.stringify(state));
    } catch (e) { console.warn('[Noypi QA] Full reset save failed', e); }
    render();
  };

  const style = document.createElement('style');
  style.textContent = `
  #noypi-qa-launch{position:fixed;z-index:2147483646;right:10px;bottom:14px;background:#172554;color:#fff;border:0;border-radius:24px;padding:12px 16px;font:600 14px system-ui;box-shadow:0 3px 14px #0005;touch-action:none;user-select:none;-webkit-user-select:none;cursor:grab}
  #noypi-qa-panel{position:fixed;z-index:2147483647;inset:0;background:#0b1220;color:#e5e7eb;font:14px system-ui;display:none;overflow:auto;padding:12px;box-sizing:border-box}
  #noypi-qa-panel *{box-sizing:border-box} #noypi-qa-panel .top{display:flex;align-items:center;gap:8px;position:sticky;top:-12px;background:#0b1220;padding:10px 0;z-index:2}
  #noypi-qa-panel h2{font-size:18px;margin:4px 0} #noypi-qa-panel h3{font-size:15px;margin:14px 0 8px}
  #noypi-qa-panel button{border:1px solid #475569;background:#1e293b;color:#f8fafc;border-radius:9px;padding:10px 12px;font:600 13px system-ui}
  #noypi-qa-panel button.primary{background:#1d4ed8;border-color:#2563eb} #noypi-qa-panel button.danger{background:#7f1d1d}
  #noypi-qa-panel .grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
  #noypi-qa-panel .stat,#noypi-qa-panel .card{background:#111c30;border:1px solid #26364f;border-radius:12px;padding:11px;margin:7px 0}
  #noypi-qa-panel .stat b{font-size:22px;display:block} #noypi-qa-panel .muted{color:#9ca3af;font-size:12px}
  #noypi-qa-panel .actions{display:flex;flex-wrap:wrap;gap:7px} #noypi-qa-panel .item{border-top:1px solid #26364f;padding:9px 0;overflow-wrap:anywhere}
  #noypi-qa-panel .pass{color:#86efac} #noypi-qa-panel .warning{color:#fcd34d} #noypi-qa-panel .error{color:#fca5a5}
  #noypi-qa-panel .completion-pill{display:inline-flex;align-items:center;gap:6px;background:#14532d;color:#bbf7d0;border:1px solid #16a34a;border-radius:999px;padding:5px 10px;font:700 11px system-ui;letter-spacing:.2px;white-space:nowrap}
  #noypi-qa-panel pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:11px;color:#cbd5e1} #noypi-qa-panel input{max-width:100%;box-sizing:border-box}
  `;
  const addUI = () => {
    if (!document.documentElement || document.getElementById('noypi-qa-launch')) return;
    document.documentElement.appendChild(style);
    const launch = document.createElement('button'); launch.id='noypi-qa-launch'; launch.textContent='🧪 Auto Tester';
    const panel = document.createElement('div'); panel.id='noypi-qa-panel';
    document.documentElement.append(launch,panel);
    // Drag the floating QA pill without triggering its normal open action.
    const posKey = 'noypi-qa-launch-position';
    try {
      const saved = JSON.parse(localStorage.getItem(posKey) || 'null');
      if (saved && Number.isFinite(saved.left) && Number.isFinite(saved.top)) {
        launch.style.left = Math.max(0, Math.min(innerWidth - launch.offsetWidth, saved.left)) + 'px';
        launch.style.top = Math.max(0, Math.min(innerHeight - launch.offsetHeight, saved.top)) + 'px';
        launch.style.right = 'auto'; launch.style.bottom = 'auto';
      }
    } catch (_) {}
    let drag = null, suppressClick = false;
    launch.addEventListener('pointerdown', e => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const r = launch.getBoundingClientRect();
      drag = { id:e.pointerId, x:e.clientX, y:e.clientY, left:r.left, top:r.top, moved:false };
      try { launch.setPointerCapture(e.pointerId); } catch (_) {}
    });
    launch.addEventListener('pointermove', e => {
      if (!drag || drag.id !== e.pointerId) return;
      const dx=e.clientX-drag.x, dy=e.clientY-drag.y;
      if (!drag.moved && Math.hypot(dx,dy) < 6) return;
      drag.moved=true; suppressClick=true;
      const left=Math.max(0,Math.min(innerWidth-launch.offsetWidth,drag.left+dx));
      const top=Math.max(0,Math.min(innerHeight-launch.offsetHeight,drag.top+dy));
      launch.style.left=left+'px'; launch.style.top=top+'px';
      launch.style.right='auto'; launch.style.bottom='auto';
    });
    const finishDrag = e => {
      if (!drag || drag.id !== e.pointerId) return;
      if (drag.moved) {
        const r=launch.getBoundingClientRect();
        try { localStorage.setItem(posKey,JSON.stringify({left:r.left,top:r.top})); } catch (_) {}
        setTimeout(()=>{ suppressClick=false; },0);
      }
      drag=null;
    };
    launch.addEventListener('pointerup',finishDrag);
    launch.addEventListener('pointercancel',finishDrag);
    launch.addEventListener('click',e=>{
      if (suppressClick) { e.preventDefault(); e.stopPropagation(); suppressClick=false; return; }
      panel.style.display='block'; render();
    });
    render();
  };

  const el = (tag, cls, text) => { const n=document.createElement(tag); if(cls)n.className=cls; if(text!==undefined)n.textContent=text; return n; };
  const action = (label, fn, cls='') => { const b=el('button',cls,label); b.addEventListener('click',async()=>{ try{await fn();}catch(e){addFinding('error','Test runner',clean(e.message));} }); return b; };
  const runAllInOne = async () => {
    if (state.fullAutoRunning) return;
    state.fullAutoRunning = true;
    state.fullAutoProgress = 'Starting safe audit…';
    saveStore(); render();
    try {
      state.fullAutoProgress = 'Deep-scanning visible and scrollable game lists'; saveStore(); render();
      await scanCurrentPageDeep(MAX_DEEP_SAMPLES);
      state.fullAutoProgress = 'Automatically opening discovered safe pages'; saveStore(); render();
      await autoOpenDiscoveredPages();
      state.fullAutoProgress = 'Auditing loaded game source modules (read-only)'; saveStore(); render();
      await auditClientSource(false);
      state.fullAutoProgress = 'Exploring safe in-app navigation'; saveStore(); render();
      await autoExploreNavigation(false);
      // Navigation may lazy-load additional game bundles. Refresh runtime discovery
      // and audit newly exposed same-origin modules before drawing career conclusions.
      state.fullAutoProgress = 'Rechecking game modules loaded during navigation'; saveStore(); render();
      runtimeDiscoveryCache = null;
      await auditClientSource(false);
      state.fullAutoProgress = 'Auditing careers and income evidence'; saveStore(); render();
      careerAudit(); economyAudit();
      state.fullAutoProgress = 'Checking discovered links'; saveStore(); render();
      await checkLinks();
      state.fullAutoProgress = 'Saving consolidated report'; saveStore(); render();
      makeSnapshot();
      try {
        exportData('json');
        state.fullAutoProgress = 'Finished — JSON report download was requested. Send it to GitHub separately when ready.';
      } catch (downloadError) {
        state.fullAutoProgress = 'Finished — report is saved locally, but automatic download failed: ' + clean(downloadError.message || downloadError);
        addFinding('warning','Report export','Automatic JSON download failed; use the saved QA data and review browser download permissions.');
      }
      saveStore();
    } catch (err) {
      addFinding('error', 'Auto test', clean(err.message || err));
      state.fullAutoProgress = 'Stopped with an error — review results below';
    } finally {
      state.fullAutoRunning = false; saveStore(); render();
    }
  };

  function render() {
    const panel=document.getElementById('noypi-qa-panel'); if(!panel)return;
    panel.replaceChildren();
    const top=el('div','top');
    top.append(el('h2','','Noypi Auto Tester'),el('span','muted','v'+VERSION));
    top.append(action('Close',()=>panel.style.display='none'));
    panel.append(top);

    const running=!!state.fullAutoRunning;
    const status=el('div','card');
    status.append(el('b','',running?'AUTOMATIC TEST RUNNING':(state.lastRun?'LATEST RESULTS':'READY')));
    if (!running && state.githubUpload?.status === 'uploaded') status.append(el('span','completion-pill','✓ SCAN FINISHED · REPORT SENT'));
    status.append(el('p','muted',state.fullAutoProgress || (state.lastRun?'Last run: '+state.lastRun:'Run one complete safe exploration and audit.')));
    if (!running) {
      const controls = el('div','actions');
      controls.append(action(state.lastRun?'Run full test again':'Start automatic test',runAllInOne,'primary'));
      const sendQA = el('button','',state.githubUpload?.status === 'uploaded' ? 'Send QA Report Again' : 'Send QA Report');
      sendQA.id = 'noypi-qa-send-report';
      sendQA.addEventListener('click', sendQAReport);
      controls.append(sendQA);
      controls.append(action('Full reset',reset,'danger'));
      status.append(controls);
    } else status.append(el('p','warning','Keep this browser tab open. Navigation checks are in progress.'));
    panel.append(status);
    const uploadInfo = state.githubUpload
      ? (state.githubUpload.status === 'uploaded'
          ? 'GitHub: uploaded · ' + state.githubUpload.path
          : 'GitHub: last upload failed · ' + (state.githubUpload.error || 'unknown error'))
      : 'QA GitHub upload is manual and independent from AutoPilot.';
    panel.append(el('p','muted', uploadInfo));

    const stats=el('div','grid');
    [['Screens',Object.keys(state.pages).length],['Scans',state.counters.scans],['Findings',state.findings.length],['Errors',state.errors.length],['Controls inventoried',Object.values(state.pages).reduce((n,p)=>n+(p.buttons||[]).length,0)],['Navigation checks',(state.exploreLog||[]).length]].forEach(([k,v])=>{const c=el('div','stat');c.append(el('span','muted',k),el('b','',String(v)));stats.append(c);});
    panel.append(stats);

    panel.append(el('h3','','Economic evidence'));
    const eco=state.economics||[];
    const inc=eco.filter(x=>x.type==='income'), costs=eco.filter(x=>x.type==='cost'), bal=eco.filter(x=>x.type==='balance_or_amount');
    const summary=el('div','card');
    summary.append(el('div','',`Potential income mentions: ${inc.length} · Cost mentions: ${costs.length} · Balance/other: ${bal.length}`));
    summary.append(el('p','muted','These are amounts found on-screen, not verified payouts. Profit-per-hour requires measured gameplay results.'));
    panel.append(summary);

    panel.append(el('h3','','Game-State Audit'));
    const ga=(state.gameAudits||[])[0]?.audit || readGameStateAudit();
    const auditCard=el('div','card');
    if(!ga.available) {
      auditCard.append(el('p','muted',ga.reason || 'Game state is not available.'));
      if (ga.discovery) {
        const d=ga.discovery;
        auditCard.append(el('p','muted','Page access: '+d.accessContext));
        if (d.globalCandidates?.length) auditCard.append(el('p','muted','Candidate page globals: '+d.globalCandidates.map(x=>x.name+' ['+x.type+(x.matchingChildKeys?.length?'; '+x.matchingChildKeys.join(', '):'')+']').join(' · ').slice(0,1800)));
        if (d.scriptFiles?.length) auditCard.append(el('p','muted','Loaded JS files: '+d.scriptFiles.join(' · ').slice(0,2200)));
        if (d.frameworkMarkers?.length) auditCard.append(el('p','muted','Framework markers: '+JSON.stringify(d.frameworkMarkers).slice(0,900)));
        if (d.storageKeyNames?.length) auditCard.append(el('p','muted','Matching storage key names only (values not read): '+d.storageKeyNames.join(', ')));
      }
    } else {
      const wc=ga.workerCoverage||{};
      auditCard.append(el('b','',`State captured: ${ga.capturedAt||'now'}`));
      auditCard.append(el('p','',`Fields: ${wc.fieldSites||0} · staffed: ${wc.staffedFields||0} · unstaffed: ${wc.unstaffedFields||0}`));
      auditCard.append(el('p','',`Livestock sites: ${wc.livestockSites||0} · staffed: ${wc.staffedLivestock||0} · unstaffed: ${wc.unstaffedLivestock||0}`));
      auditCard.append(el('p','',`Cash: ${ga.scalar?.cash??'n/a'} · Bank: ${ga.scalar?.bank?.bal??ga.scalar?.bank?.balance??'n/a'} · Energy: ${ga.scalar?.energy??'n/a'}`));
      auditCard.append(el('p','muted',`Bills: ${ga.counts?.bills??0} · Loans: ${ga.counts?.loans??0} · Vehicles: ${ga.counts?.vehicles??0} · Licenses: ${ga.counts?.licenses??0} · Degrees: ${ga.counts?.degrees??0}`));
      if(ga.autopilot) auditCard.append(el('p','muted',`AutoPilot: ${ga.autopilot.running?'RUNNING':'PAUSED/NOT FOUND'} · Goal: ${ga.autopilot.goal||'n/a'} · Modules on: ${(ga.autopilot.modulesOn||[]).join(', ')||'none'}`));
      else auditCard.append(el('p','muted','AutoPilot status was not available on this page.'));
      if(ga.uiSignals?.saveSyncPaused) auditCard.append(el('p','warning','Save Sync Paused warning detected on screen.'));
      if(ga.uiSignals?.openDialogs?.length) auditCard.append(el('p','muted','Open dialogs: '+ga.uiSignals.openDialogs.join(' | ')));
      auditCard.append(el('p','muted',`Game-state snapshots captured: ${(state.gameAudits||[]).length}. Only selected fields and counts are recorded; raw save/chat data is excluded.`));
      const unstaffed=[...(wc.fieldRows||[]).filter(x=>!x.staffed).map(x=>'Field '+x.id),...(wc.livestockRows||[]).filter(x=>!x.staffed).map(x=>'Livestock '+x.id)];
      if(unstaffed.length) auditCard.append(el('p','warning','Unstaffed tracked sites: '+unstaffed.slice(0,30).join(', ')));
    }
    panel.append(auditCard);
    if (state.sourceAudit) {
      const sa=state.sourceAudit;
      panel.append(el('h3','','Client Source Audit'));
      const sourceCard=el('div','card');
      sourceCard.append(el('p','', 'Status: '+sa.status+' · Modules scanned: '+(sa.scannedCount||0)+'/'+(sa.selectedCount||0)+' · Known: '+(sa.knownModuleCount||0)+' · Runtime discovered: '+(sa.runtimeDiscoveredModuleCount||0)+' · Unavailable: '+(sa.unavailableCount||0)));
      if (sa.summary) sourceCard.append(el('p','muted','Source signal counts (occurrences, not execution counts): '+Object.entries(sa.summary).map(([k,v])=>k+': '+v).join(' · ')));
      (sa.modules||[]).forEach(mod=>{
        sourceCard.append(el('b','',mod.id+' · '+mod.status+' · '+mod.bytes+' chars'));
        if(mod.error) sourceCard.append(el('p','warning',mod.error));
        if(mod.stateProperties?.length) sourceCard.append(el('p','muted','State properties: '+mod.stateProperties.join(', ')));
        if(mod.functionNames?.length) sourceCard.append(el('p','muted','Relevant functions: '+mod.functionNames.join(', ')));
        if(mod.globalNames?.length) sourceCard.append(el('p','muted','Global APIs: '+mod.globalNames.join(', ')));
      });
      sourceCard.append(action('Rescan client source modules',()=>auditClientSource(true)));
      panel.append(sourceCard);
    }
    if (state.runtimeDiagnostics) {
      const rd=state.runtimeDiagnostics;
      panel.append(el('h3','','Runtime Diagnostics'));
      const diag=el('div','card');
      diag.append(el('p','', 'Page context: '+(rd.accessContext||rd.discovery?.accessContext||'unknown')));
      diag.append(el('p','', 'GAME global: '+(rd.gameGlobalFound===false?'not found':rd.gameKeys?'found':'unknown')+' · AutoPilot API: '+(rd.noypiBot?.found?'found':'not found')+' · AutoPilot panel: '+(rd.botPanelPresent?'found':'not found')));
      if (rd.gameKeys?.keys?.length) diag.append(el('p','muted','GAME keys: '+rd.gameKeys.keys.join(', ').slice(0,1800)));
      if (rd.stateKeys?.keys?.length) diag.append(el('p','muted','GAME.S keys: '+rd.stateKeys.keys.join(', ').slice(0,2400)));
      if (rd.keyGroups?.length) diag.append(el('p','muted','Relevant state groups: '+rd.keyGroups.join(', ')));
      if (rd.jobPreview && Object.keys(rd.jobPreview).length) diag.append(el('p','muted','Job fields: '+JSON.stringify(rd.jobPreview)));
      if (rd.discovery?.scriptFiles?.length) diag.append(el('p','muted','Loaded JS files: '+rd.discovery.scriptFiles.map(x=>typeof x==='string'?x:(x.url+' ['+x.initiatorType+(x.decodedBytes?'; '+x.decodedBytes+' bytes':'')+']')).join(' · ').slice(0,2600)));
      if (rd.buhayUI?.keys?.length) diag.append(el('p','muted','BuhayUI keys: '+rd.buhayUI.keys.join(', ')));
      if (rd.noypiBot?.status) diag.append(el('p','muted','AutoPilot status: '+JSON.stringify(rd.noypiBot.status).slice(0,900)));
      if (rd.workerMapSample?.length) diag.append(el('p','muted','Worker map samples: '+rd.workerMapSample.map(x=>x.site+' ('+x.assignedCount+')').join(' · ').slice(0,1800)));
      if (rd.discovery?.frameworkMarkers?.length) diag.append(el('p','muted','Framework markers: '+JSON.stringify(rd.discovery.frameworkMarkers).slice(0,900)));
      if (rd.discovery?.storageKeyNames?.length) diag.append(el('p','muted','Matching storage key names only (values not read): '+rd.discovery.storageKeyNames.join(', ')));
      panel.append(diag);
    }

    panel.append(el('h3','','Measure real activity profitability'));
    const tracker=el('div','card');
    tracker.append(el('p','muted','Open a screen showing your wallet balance. Start, perform ONE activity yourself, then finish. The tester records wallet change, elapsed time and visible energy change. Do not do other transactions during the measurement.'));
    if(state.activeMeasurement) {
      tracker.append(el('b','warning','MEASUREMENT RUNNING · '+state.activeMeasurement.activity));
      tracker.append(el('p','muted','Started: '+new Date(state.activeMeasurement.startedAt).toLocaleTimeString()));
      tracker.append(action('Finish measurement',finishActivityMeasurement,'primary'));
      tracker.append(action('Cancel',cancelActivityMeasurement));
    } else {
      const activityInput=el('input'); activityInput.type='text'; activityInput.placeholder='Activity name (e.g. Technical support shift)';
      activityInput.style.cssText='width:100%;padding:10px;margin:6px 0;background:#0b1220;color:#fff;border:1px solid #475569;border-radius:8px';
      tracker.append(activityInput);
      tracker.append(action('Start measurement',()=>startActivityMeasurement(activityInput.value),'primary'));
    }
    panel.append(tracker);
    eco.slice(0,80).forEach(e=>{const row=el('div','item');row.append(el('b','',`${e.type.toUpperCase()} · ₱${Number(e.amount).toLocaleString('en-PH')}`),el('div','',e.line),el('div','muted',e.page));panel.append(row);});

    panel.append(el('h3','',`Navigation discoveries (${(state.exploreLog||[]).length})`));
    (state.exploreLog||[]).slice(0,60).forEach(x=>{const row=el('div','item');row.append(el('b','',`${x.changed?'[VIEW FOUND]':'[NO CHANGE]'} ${x.label}`),el('div','muted',`${x.from||''} → ${x.to||''}`));if(x.evidence?.length)row.append(el('div','muted',`Money evidence: ${x.evidence.map(e=>'₱'+e.amount+' ('+e.type+')').join(', ')}`));panel.append(row);});

    panel.append(el('h3','',`Career and game findings (${state.findings.length})`));
    state.findings.slice(0,100).forEach(f=>{const row=el('div','item');row.append(el('div',f.severity,`${f.category}: ${f.message}`));if(f.detail)row.append(el('pre','',f.detail));panel.append(row);});

    const rankedTests=economicRanking();
    panel.append(el('h3','',`Measured profitability (${rankedTests.length})`));
    if(!rankedTests.length) panel.append(el('p','muted','No verified profit-per-hour measurements yet. Automatic scanning cannot safely spend currency or perform paid activities to measure returns.'));
    rankedTests.slice(0,30).forEach((t,i)=>{const row=el('div','item');row.append(el('b','',`${i+1}. ${t.activity} — ₱${t.profitPerHour.toLocaleString('en-PH',{maximumFractionDigits:2})}/hour`),el('div','',`Net ₱${t.netProfit.toLocaleString('en-PH')} · ${t.minutes.toFixed(2)} min · Energy ${t.energy===null?'n/a':t.energy} · ₱${t.profitPerHour.toLocaleString('en-PH',{maximumFractionDigits:2})}/hr`));panel.append(row);});

    panel.append(el('h3','',`Screens captured (${Object.keys(state.pages).length})`));
    Object.values(state.pages).slice(0,80).forEach(pg=>{const row=el('div','item');row.append(el('b','',pg.title||pg.url),el('div','muted',`${pg.headings.length} headings · ${pg.links.length} links · ${pg.buttons.length} buttons`));panel.append(row);});
    panel.append(el('p','muted','Measured profitability uses wallet/energy changes during a user-supervised activity window. It is only reliable if no unrelated transactions occur during that window. '+ 'Safety: automatic exploration only clicks navigation-like controls. It does not buy, sell, apply, submit, transfer, upgrade, claim, spend currency, or call hidden APIs. Locked or transaction-based features may require separate supervised testing. One JSON report is downloaded automatically when the run finishes.'));
  }

  // Install UI after DOM becomes available.
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', addUI, {once:true});
  else addUI();
  const uiObserver = new MutationObserver(() => { if (!document.getElementById('noypi-qa-launch')) addUI(); });
  uiObserver.observe(document.documentElement, {childList:true});
})();
