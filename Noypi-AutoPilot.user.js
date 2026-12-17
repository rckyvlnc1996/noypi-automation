// ==UserScript==
// @name         Noypi AutoPilot
// @namespace    noypi-bot
// @version      9.9.4
// @updateURL    https://raw.githubusercontent.com/rckyvlnc1996/noypi-automation/main/Noypi-AutoPilot.user.js
// @downloadURL  https://raw.githubusercontent.com/rckyvlnc1996/noypi-automation/main/Noypi-AutoPilot.user.js
// @description  Plays Noypi: Buhay at Bayan on its own. Smart, safety-first automation with independent module toggles and presets. Role-model character: no crime, no gambling, no bothering other players - ever.
// @match        https://noypi.pedronank.workers.dev/*
// @match        http://noypi.pedronank.workers.dev/*
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @connect      api.github.com
// ==/UserScript==


/*
  VERSION 9.9.1
  - Repairs startup: build the panel as soon as the document body exists instead of waiting forever for optional game UI selectors.
  - Keep game-dependent automation safe: the normal tick loop already waits for the character/game state before acting.
  - Uses QA findings to clarify that the landing-page scanner cannot discover SPA-only panels.
  - Disables automatic page reload by default and migrates older saved settings safely.
  - Stops auto-clicking the game update refresh prompt; the player decides when to refresh.
  - Leaves post-academy uniformed-service selection to the player.
  - Groups Actions into collapsible categories; all categories start collapsed.
  - Keeps each category expanded/collapsed state during action-list redraws.
  - Search temporarily expands matching categories without changing saved toggles.
  - Enforces permanent safety restrictions even against old saved configs/presets.
  - Disables life-stage auto-decisions and unknown-action tryAll automation.
  - Adds a worker-hire pending/confirmation lock and cooldown.
  - Adds a persistent profession/ownership focus toggle and dropdown (all paths, officer, politics, beachfront owner/co-owner, other).
  - Expands anti-stuck fingerprint to include career/work/bill state.
  - Reports task clicks as attempts, not confirmed completions.
  - Blocks rally/public-project/election scenes before opening risky choices.
  - Extends worker-hire pending protection and failure cooldown.
  - Avoids recently empty-handed destinations for longer.
  - Adds an immediate exit for government panels exposing election actions.
  - Adds safe incremental scrolling for long and lazily-rendered game lists across panels.
  - Improves worker-card detection across nested/virtualized Workers lists and confirms hires against live game state.
  - Cycles through nested scroll containers instead of repeatedly selecting only the largest one.
  - Retries unfinished worker staffing after a short cooldown instead of waiting 30 minutes.
  - Adds a cautious site-card fallback when the game omits explicit unstaffed wording.

  WHAT IT DOES
  The game keeps a priority-sorted "what to do next" list (eat, work shift, attend
  class, harvest, pay bills...). The bot clicks the top allowed task, then handles
  whatever opens: the location sheet (category tabs, walk/tricycle chooser),
  confirm dialogs, place lists, and lesson/exam quizzes (answered from the game's
  own lesson data, so it aces school).


  MODULES - each is a toggle in CFG.toggles, combine them any way you like:
    work         jobs: applications, shifts, Time In/Out, overtime (highest pay first)
    sideWork     all gigs: carry sacks/bags, fishing, fruit, souvenirs, supplier
                 cuts, tour guiding, night watch, tricycle fares
    rideApps     Grab-style apps: sign up and drive daily shifts (needs license,
                 papers and an own vehicle)
    paperwork    resume, valid IDs, NBI clearance, driver's license exam - the
                 documents that unlock jobs and ride apps
    study        enroll, attend class, take exams, OJT, skills training
    farming      plant and harvest rice on open land (field cap applies)
    livestock    feed animals, collect eggs, sell grown stock
    hireWorkers  staff farm plots / livestock / beach sites with NPC workers so
                 they run themselves (needs a logged-in account, not guest)
    banking      open a savings account once (pay then routes to the bank)
    eat          buy a meal when energy is low
    goodCitizen  voter registration, community service, mass when idle
    restock      keep market stalls stocked
    collectRent  collect rent from properties you already own
    buyLand      ALLOW property purchases (off = never buys land/houses/paddies)
    buyVehicle   ALLOW buying a tricycle/motorcycle (unlocks ride apps)
    milestones   the wealth ladder may change goal and field cap as worth grows
    autoReload   OPTIONAL: reload the page if wedged for 10 min (OFF by default)


  Bills, tuition and medical care are always handled - never toggleable, because
  skipping them wrecks the character.


  HARD LINES - enforced in the decision layer, not merely default toggles:
  no crime, gambling, elections/campaigning, loans/pawning, or interactions that
  bother real players. Life-stage and service-unit choices are left to the human. Game-update refreshes are manual by default. Unknown-action
  sweeping (tryAll) is disabled because it cannot guarantee those boundaries.


  PRESETS - whole combinations in one go, from the console:
    NOYPI_BOT.preset('allinone')    EVERYTHING safe: all modules + buying land/vehicles/stalls (first-run default)
    NOYPI_BOT.preset('everything')  all earning + study + citizen (default-ish)
    NOYPI_BOT.preset('worker')      jobs and gigs only
    NOYPI_BOT.preset('farmer')      farm, livestock, workers, market gigs
    NOYPI_BOT.preset('student')     school first, gigs pay the tuition
    NOYPI_BOT.preset('tycoon')      everything + vehicle and land purchases allowed
    NOYPI_BOT.preset('minimal')     survival only: eat, bills, nothing else
  Or flip one module live:  NOYPI_BOT.set('rideApps', false)


  USE
  - Desktop Chrome: Tampermonkey -> new userscript -> paste this file
    (chrome://extensions -> Tampermonkey -> Details -> Allow User Scripts).
  - Android: Firefox + Tampermonkey add-on - see ANDROID-SETUP.md.
  - Controls: floating panel bottom-right, or console:
      NOYPI_BOT.stop() .start() .status() .report() .check() .resetReport() .dev() .step() .goal('money') .preset('farmer') .cfg
*/


(function () {
  'use strict';
  if (window.NOYPI_BOT || (typeof unsafeWindow !== 'undefined' && unsafeWindow.NOYPI_BOT)) return; // don't double-install

  // Tampermonkey isolates granted userscripts. Bridge to the game's page context.
  const PAGE = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;

  const CFG = {
    tickMs: 3000,          // how often the bot thinks (ms)
    maxSpend: 20000,       // auto-confirm allowed payments up to this many pesos
    eatBelow: 55,          // eat when energy drops under this
    keepCash: 5000,
    userPauseSec: 15,      // pause this long after you touch the game (0 = never pause)
    gigMaxKm: 6,           // gig trips only go to places this close (km)        // reserve: investments never drop cash+bank below this
    maxFields: 1, bizEvery: 200000, bizMax: 600000, farmStep: 50000, farmPerStep: 5, farmMax: 60,          // most rice fields at once (milestones raise this)
    // WHAT THE BOT GRINDS FOR: 'money' | 'career' | 'farmer' | 'balanced'
    goal: 'balanced',
    // User-selected long-term profession/property ambition; preference only until a matching game action is verified.
    professionFocusEnabled: true,
    professionFocus: 'all',
    toggles: {
      work: true,
      sideWork: true,
      rideApps: true,
      paperwork: true,
      study: true,
      farming: true,
      livestock: true,
      hireWorkers: true,
      banking: true,
      eat: true,
      goodCitizen: true,
      restock: true,
      collectRent: true,
      business: true,      // sell snacks, open/place market stalls (stalls cost money)
      health: true,        // checkups, medicine, hospital care when sick
      lifeChoices: false,
      fishing: true,       // fish at your pinned water spots (map pins) - see Options > Fishing
      schedule: true,      // day plan: farm at dawn, jobs/school by day, fishing/fares at dusk, night watch at night
      businesses: true,    // run your Karinderya / Piso Net: collect the till, pay bills, restock, repair   // answer life-stage cards (college/work at 18, heir at old age)
      buyLand: false,
      buyVehicle: false,
      office: false,       // run for office: file candidacy when eligible and campaign
                           // at the plaza. Never chats, never uses Dirty tricks; public
                           // project decisions are left to you
      payEssentials: true, // pay bills, permits and tuition when due (turning this
                           // off lets debts pile up - the game will punish it)
      gamble: false,       // budget-capped betting (lotto tickets and simple picks);
                           // every game pays out less than it takes - see gambleBudget
      milestones: true,
      growBiz: true,       // build a piggery / poultry house on land you own and buy farmland when rich (never rentals, never loans)
      growFarm: true,      // every farmStep pesos of worth, allow farmPerStep more crop fields and go plant them
      service: true,       // uniformed service: daily duty, screening tests (never joins or changes unit by itself)
      tryAll: false,       // disabled by the hard safety policy: unknown actions are not auto-clicked
      autoReload: false,
    },
    priority: [],          // options: module order, first = done first (empty = built-in order)
    alwaysWords: '',       // dev tools: comma list - click these first when seen
    neverWords: '',        // dev tools: comma list - never click these
    debug: { highlight: false, watchOnly: false, step: false },
    fishPins: [],
    spots: [],             // Setup pins for other places [{kind, name, lon, lat}] - gig trips use these first
    setupDone: false,          // pinned water spots [{name, lon, lat}] for fishing trips
    ui: { theme: 'midnight', size: 'normal', pos: 'br', opacity: 96 },
    gambleBudget: 500,     // most pesos the gamble module may lose per game month
    // the wealth ladder: first stage whose upTo is above cash+bank is active
    milestones: [
      { name: 'Get on your feet',         upTo: 25000,    set: { goal: 'money',  maxFields: 1 } },
      { name: 'Build the money farm',     upTo: 120000,   set: { goal: 'money',  maxFields: 3 } },
      { name: 'Diploma for the big jobs', upTo: 300000,   set: { goal: 'career', maxFields: 3 }, skip: 'degree' },
      { name: 'Wealthy - keep it rolling', upTo: Infinity, set: { goal: 'money', maxFields: 5 } },
    ],
  };


  const PRESETS = {
    everything: { goal: 'balanced', on: ['work','sideWork','rideApps','paperwork','study','farming','livestock','hireWorkers','banking','eat','goodCitizen','restock','collectRent','milestones'], off: ['buyLand','buyVehicle'] },
    worker:     { goal: 'money',    on: ['work','sideWork','paperwork','banking','eat'], off: ['rideApps','study','farming','livestock','hireWorkers','goodCitizen','restock','collectRent','buyLand','buyVehicle','milestones'] },
    farmer:     { goal: 'farmer',   on: ['growBiz','growFarm','farming','livestock','hireWorkers','sideWork','banking','eat','restock','milestones'], off: ['work','rideApps','paperwork','study','goodCitizen','collectRent','buyLand','buyVehicle'] },
    student:    { goal: 'career',   on: ['study','sideWork','paperwork','banking','eat','goodCitizen'], off: ['work','rideApps','farming','livestock','hireWorkers','restock','collectRent','buyLand','buyVehicle','milestones'] },
    allinone:   { goal: 'balanced', on: ['growBiz','growFarm','work','sideWork','rideApps','paperwork','study','farming','livestock','hireWorkers','banking','eat','goodCitizen','restock','collectRent','business','health','schedule','businesses','fishing','service','buyLand','buyVehicle','milestones'], off: ['office','gamble','lifeChoices','tryAll'] },
    tycoon:     { goal: 'money',    on: ['growBiz','growFarm','work','sideWork','rideApps','paperwork','study','farming','livestock','hireWorkers','banking','eat','goodCitizen','restock','collectRent','buyLand','buyVehicle','milestones'], off: [] },
    minimal:    { goal: 'balanced', on: ['eat'], off: ['work','sideWork','rideApps','paperwork','study','farming','livestock','hireWorkers','banking','goodCitizen','restock','collectRent','buyLand','buyVehicle','milestones','office','gamble'] },
    politician: { goal: 'balanced', on: ['goodCitizen','work','sideWork','paperwork','study','banking','eat'], off: ['rideApps','farming','livestock','hireWorkers','restock','collectRent','buyLand','buyVehicle','milestones','gamble'] },
  };


  // what the bot clicks inside a location sheet, best first; t names the module
  // (null = always on). Patterns are forgiving on purpose: game updates that
  // reword a button slightly usually still match.
  const ACTIONS = [
    { t: 'work',          rx: /^time (in|out)/i },
    { t: 'work',          rx: /shift|overtime|report for duty|start duty|^work\b/i },
    { t: 'study',         rx: /take the (midterm|final)|midterm|final exam/i },
    { t: 'study',         rx: /attend|class|lesson|on-the-job|training session/i },
    { t: 'payEssentials', rx: /pay tuition/i },
    { t: 'study',         rx: /enrol|take the entrance exam|entrance exam/i },
    { t: 'farming',       rx: /harvest/i },
    { t: 'farming',       rx: /start a farm plot|plant rice|plant\b|sow/i },
    { t: 'livestock',     rx: /feed |collect eggs|sell (the )?(pigs?|eggs|chickens?)/i },
    { t: 'farming',       rx: /sell (the )?(rice|palay|harvest|crops?|produce)/i },
    // every gig button carries a note: "side work, ₱x to ₱y", "... sells for ...", or "your cut is ..."
    { t: 'sideWork',      rx: /side work,|sells for|cut is|side work|carry sacks|carry bags|odd jobs|help a farmer|guide visitors|night watch|wild fruit|sell vegetables/i },
    { t: 'sideWork',      rx: /go fishing|cast (a |the )?line|fish here|sell (the )?(fish|catch)/i },
    { t: 'sideWork',      rx: /your cut is|sell souvenirs|for a supplier/i },
    { t: 'eat',           rx: /eat|order|meal|buy food/i, food: true },
    { t: 'work',          rx: /apply/i },
    { t: 'payEssentials', rx: /pay (the )?(bill|bills|permit)/i },
    { t: 'gamble',        rx: /buy a (lotto )?ticket|sa pula|sa asul/i, bet: true },
    { t: 'banking',       rx: /open a savings account/i },
    { t: 'paperwork',     rx: /print your resume/i },
    { t: 'paperwork',     rx: /get (your|an) [\w' -]{0,24}(id\b|clearance|passport)|renew your nbi/i },
    { t: 'paperwork',     rx: /driver'?s license exam/i },
    { t: 'rideApps',      rx: /drive for |drive (your|a rented) tricycle/i },
    { t: 'rideApps',      rx: /sign up as a [\w -]+ driver/i },
    { t: 'restock',       rx: /restock/i },
    { t: 'collectRent',   rx: /collect rent/i },
    { t: 'goodCitizen',   rx: /register as a voter|do community service/i },
    { t: 'goodCitizen',   rx: /^volunteer|clean-up drive|plant trees|donate blood/i },
    { t: 'health',        rx: /receive hospital care|buy and take medicine|rest and checkup/i },
    { t: 'study',         rx: /^train:|attend training|review in the library/i },
    { t: 'business',      rx: /sell snacks|open another stall|set this as a stall location/i },
    { t: 'office',        rx: /^campaign\b|give a (campaign )?speech|file (your )?candidacy|run for [a-z]/i },
    { t: 'goodCitizen',   rx: /^spend time with your (children|kids|family)|^teach them|^play with/i },
    { t: null,            rx: /sleep|rest/i },
    { t: 'study',         rx: /study|review/i },
    { t: 'goodCitizen',   rx: /attend (sunday )?mass|hear mass/i },
  ];


  // goal presets: what to grab first when the goal's chance is on screen
  const GOALS = {
    money: /time (in|out)|shift|overtime|^work\b|side work|carry sacks|carry bags|harvest|sell souvenirs|sell (the )?(pigs?|eggs|chickens?|rice|palay|harvest|crops?|produce|fish|catch)|your cut is|for a supplier|fishing|restock|apply|job|collect rent|drive for |tricycle for fares|resume|clearance|license exam/i,
    career: /entrance exam|midterm|final exam|attend|class|lesson|tuition|enrol|training|on-the-job|study|review|school/i,
    farmer: /plant rice|plant\b|sow|harvest|water|weed|feed |collect eggs|farm|field|rice/i,
    balanced: null,
  };
  const goalRx = () => GOALS[CFG.goal] || null;


  // DAY PLAN by game hour: what to grab first, and where gig trips go.
  // Gigs reset every game day, so the bot repeats them day after day.
  const SCHEDULE = [
    { name: 'early morning', from: 5,  to: 8,  boost: /harvest|plant|sow|feed |collect eggs|help a farmer|wild fruit|sell vegetables|eat|meal|lugaw|silog|time in/i, spots: ['market', 'forest', 'river'] },
    { name: 'day',           from: 8,  to: 17, boost: /time (in|out)|shift|class|exam|training|on-the-job|carry sacks|carry bags|guide visitors|souvenirs|restock|drive for/i, spots: ['market', 'terminal', 'port', 'river', 'forest'] },
    { name: 'evening',       from: 17, to: 20, boost: /odd jobs|go fishing|tricycle for fares|drive (your|a rented) tricycle|drive for|sell |collect rent|eat|meal/i, spots: ['river', 'terminal', 'market'] },
    { name: 'night',         from: 20, to: 29, boost: /night watch|night shift|overtime|time (in|out)|shift|sleep|rest/i, spots: ['police', 'terminal'] },
  ];
  const gameHour = () => { try { return PAGE.CLOCK && PAGE.CLOCK.hour ? ((PAGE.CLOCK.hour() % 24) + 24) % 24 : new Date().getHours(); } catch (e) { return 12; } };
  function block() { const h = gameHour(), hh = h < 5 ? h + 24 : h; return SCHEDULE.find((b) => hh >= b.from && hh < b.to) || SCHEDULE[1]; }


  // things the bot must never do. The first block is the hard line - no toggle
  // can turn any of it on. The rest blocks tasks of modules that are switched off.
  function enforceHardRules() {
    // These are intentionally non-configurable safety invariants.
    CFG.toggles.office = false;
    CFG.toggles.gamble = false;
    CFG.toggles.lifeChoices = false;
    CFG.toggles.tryAll = false;
    // Temporary blocker: worker hiring can misidentify staffed plots and loop
    // in the Workers/farm-manage panels. Keep it OFF even for old configs/presets.
    CFG.toggles.hireWorkers = false;
  }

  function buildAvoid() {
    enforceHardRules();
    // the hard line: crime (lowers the shared town Safety meter, cutting every
    // player's earnings), elections, and real players - no toggle reaches these
    // Absolute deny-list. These rules remain active even if old saved settings,
    // presets, or console commands try to enable a risky module.
    let p = 'rob|steal|snatch|holdup|syndicate|crime|smuggl|club\\b|duel|fight|dirty trick|meet someone|visit friend|borrow|loan|pawn|mortgage|drink|videoke|review a life event|visit a town plaza|find a gym|switch to the|resign|sell house|sell property|sell farm|sell your|give up|move out|marry|propose|date\\b|chat|troll|fixer|bribe|pay the council|lagay|baby|babies|another child|have a child|try for|pregnan|adopt|cheat|gossip|scam|litter|vandal|skip work|skip class|cut class|absent|quit|abandon|neglect|lie to|insult|prank|street race|drag race|jaywalk|loiter|tambay|-\\d+ ?(trust|reputation|rep\\b)|casino|sabong|lotto|bet\\b|gamble|billiard|campaign|election|run for office|run for |candidacy|political rally|join the rally|farmers.? rally|decide your public project|public project|departments? and agencies|voting|vote for|ballot|player chat|send message|invite player|friend request';
    const T = CFG.toggles;
    if (!T.payEssentials) p += '|pay (the )?(bill|bills|permit)|pay tuition';
    if (!T.buyLand) p += '|buy (a |this |the )?(house|lot|land|paddy|building|farm ?plot|property|beach)|purchase price|browse buildings|buy or rent a map property|move in';
    if (!T.buyVehicle) p += '|buy (a |the )?(tricycle|motorcycle|motorbike|scooter|car\\b|sedan|van)|(buy|get) (it )?on installment';
    if (!T.work) p += '|apply|shift\\b|look for a night job';
    if (!T.sideWork) p += '|side work|your cut is|sell souvenirs';
    if (!T.rideApps) p += '|sign up as a [\\w -]+ driver|drive for ';
    if (!T.study) p += '|entrance exam|enrol|attend.*class|school';
    if (!T.farming) p += '|plant rice|find open farmland';
    if (!T.goodCitizen) p += '|register as a voter|mass\\b';
    const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    for (const w of (CFG.neverWords || '').split(',').map((x) => x.trim()).filter(Boolean)) p += '|' + esc(w);
    return new RegExp(p, 'i');
  }
  let AVOID = buildAvoid();


  const $ = (id) => document.getElementById(id);
  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const pesoIn = (t) => { const m = [...(t || '').matchAll(/₱\s?([\d,]+)/g)].map((x) => parseInt(x[1].replace(/,/g, ''), 10)); return m.length ? Math.max(...m) : 0; };
  const log = [];


  // ---- activity report: what the bot really did, kept across reloads ----
  const REPORT_KEY = 'noypi-bot-report';
  let R = null;
  function freshReport() {
    return { since: Date.now(), worthStart: null, worthNow: 0, ticks: 0,
      mods: {}, labels: {}, declined: [], problems: [], errors: [], recent: [],
      probT: [], errT: [], decl: {}, worthHist: [], alerts: [] };
  }
  function loadReport() {
    try { R = JSON.parse(localStorage.getItem(REPORT_KEY) || 'null'); } catch (e) { R = null; }
    if (!R || !R.mods) R = freshReport();
    const f0 = freshReport(); for (const k of Object.keys(f0)) if (!(k in R)) R[k] = f0[k];
  }
  function saveReport() { try { localStorage.setItem(REPORT_KEY, JSON.stringify(R)); } catch (e) {} }
  const push = (arr, v, max) => { arr.push(v); if (arr.length > max) arr.shift(); };
  const stamp = () => new Date().toLocaleString();
  // which module a clicked label belongs to (first matching ACTIONS entry)
  const moduleOf = (label) => { const a = ACTIONS.find((x) => x.rx.test(label)); return a ? (a.t || 'rest') : 'goal pick'; };
  function rec(mod, label) {
    if (!R) loadReport();
    const m = R.mods[mod] || (R.mods[mod] = { n: 0, last: 0 });
    m.n++; m.last = Date.now();
    if (label) { label = label.replace(/([a-z\)])(₱|side work|\+|energy|\d)/g, '$1 $2'); const k = mod + ' | ' + label.slice(0, 60); R.labels[k] = (R.labels[k] || 0) + 1; }
  }
  // every log line is sorted into the report here, so handlers need no changes
  function classify(msg) {
    if (!R) loadReport();
    push(R.recent, stamp() + '  ' + msg, 200);
    if (msg.startsWith('WATCH') || msg.startsWith('dev: ')) return;
    const after = (p) => msg.slice(p.length).trim();
    let m;
    if (msg.startsWith('scene: ')) rec(moduleOf(after('scene: ')), after('scene: '));
    else if (msg.startsWith('task: ')) rec('tasks attempted', after('task: '));
    else if ((m = /^(paying|rent|house bills): ?(.*)/.exec(msg))) { if (!/nothing due|no house/.test(msg)) rec('payEssentials', m[2]); }
    else if (msg.startsWith('business: ') && !/checking|none yet|checked/.test(msg)) rec('businesses', after('business: '));
    else if (/^(career|school): /.test(msg) && !/checking|nothing/.test(msg)) rec('study', msg);
    else if (msg.startsWith('estate: ') && !/checking|no free/.test(msg)) rec('growBiz', after('estate: '));
    else if (msg.startsWith('service: ') && !/checking|nothing/.test(msg)) rec('service', after('service: '));
    else if (msg.startsWith('hiring: ')) rec('hireWorkers', after('hiring: '));
    else if (msg.startsWith('life choice: ')) rec('lifeChoices', after('life choice: '));
    else if (/^quiz: answered/.test(msg)) rec('study', 'quiz answered from book');
    else if (/^quiz: guessing/.test(msg)) rec('study', 'quiz guessed');
    else if (msg.startsWith('gig trip: ')) rec('sideWork', after('gig trip: '));
    else if (msg.startsWith('confirm: ')) rec('payments confirmed', after('confirm: '));
    else if (msg.startsWith('declined dialog: ')) { rec('payments declined'); push(R.declined, stamp() + '  ' + after('declined dialog: '), 40); const dk = after('declined dialog: ').slice(0, 40); R.decl[dk] = (R.decl[dk] || 0) + 1; }
    else if (msg.startsWith('travel: ')) rec('travel', after('travel: '));
    else if (msg.startsWith('place: ')) rec('places visited', after('place: '));
    else if (/^(looping|stuck|task ".*" not progressing|recovering|backed out|places: nothing)/.test(msg)) { rec('problems'); push(R.problems, stamp() + '  ' + msg, 40); push(R.probT, Date.now(), 100); }
    else if (msg.startsWith('error: ')) { rec('errors'); push(R.errors, stamp() + '  ' + msg, 30); push(R.errT, Date.now(), 100); }
    else if (msg.startsWith('watchdog')) { rec('page reloads'); push(R.problems, stamp() + '  ' + msg, 40); }
    else if (msg.startsWith('left the place')) rec('left place empty-handed');
    else if (msg.startsWith('farming: skipped')) rec('farm cap reached');
    else if (msg.startsWith('fishing: tapped')) rec('fishing', after('fishing: '));
    else if (msg.startsWith('gig trip: none')) rec('gig trips skipped (far)');
  }
  // ---- automatic log check: runs every 10 min, raises plain-language alerts ----
  const EXPECT = { fishing: 0, businesses: 0, schedule: 0, // module -> how long it may stay silent while ON before we warn (minutes)
    work: 180, sideWork: 120, eat: 240, study: 240, farming: 360, livestock: 360,
    payEssentials: 720, goodCitizen: 720, restock: 720, paperwork: 1440, banking: 1440,
    service: 0, business: 720, hireWorkers: 1440, rideApps: 720, collectRent: 1440, health: 0, lifeChoices: 0 };
  let nextHealth = 0;
  function healthCheck(force) {
    if (!R) loadReport();
    if (!force && Date.now() < nextHealth) return R.alerts;
    nextHealth = Date.now() + 10 * 60000;
    const A = [], now = Date.now(), runMin = (now - R.since) / 60000, S = PAGE.GAME && PAGE.GAME.S;
    const recent = (arr, min) => arr.filter((x) => now - x < min * 60000).length;
    // 1) modules switched on that are not happening
    for (const [k, lim] of Object.entries(EXPECT)) {
      if (!lim || !CFG.toggles[k]) continue;
      if (S && (k === 'farming' || k === 'livestock' || k === 'hireWorkers') && !unmannedSites()) continue; // none owned, or workers run them all
      const m = R.mods[k] || { n: 0, last: 0 };
      if (!m.n && runMin > lim) A.push(k + ' is ON but has not happened once in ' + Math.round(runMin) + ' min');
      else if (m.n && now - m.last > lim * 60000) A.push(k + ' stopped: last done ' + ago(m.last));
    }
    // 2) looping / errors / reloads
    const p30 = recent(R.probT, 30), e30 = recent(R.errT, 30);
    if (p30 >= 10) A.push('stuck a lot: ' + p30 + ' loop/stuck events in the last 30 min - see PROBLEMS');
    if (e30 >= 3) A.push(e30 + ' script errors in the last 30 min - the game may have changed');
    if ((R.mods['page reloads'] || {}).n >= 3 && now - R.mods['page reloads'].last < 3600000) A.push('watchdog had to reload the page several times recently');
    // 3) the same payment refused again and again
    for (const [txt, n] of Object.entries(R.decl)) if (n >= 3) A.push('keeps refusing (' + n + 'x): ' + txt);
    // 4) money and body
    if (R.worthHist.length >= 2) {
      const hourAgo = R.worthHist.find((x) => now - x[0] <= 75 * 60000) || R.worthHist[0];
      const w = worth();
      if (hourAgo[1] > 5000 && w < hourAgo[1] * 0.85) A.push('money falling: P' + hourAgo[1].toLocaleString() + ' -> P' + w.toLocaleString() + ' in about an hour');
    }
    if (S) {
      if ((S.energy || 0) < 15) A.push('energy very low (' + Math.round(S.energy) + ') - eating may be failing');
      const late = (S.bills || []).filter((b) => b.late);
      if (late.length) A.push(late.length + ' LATE bill(s) unpaid: ' + late.map((b) => b.name).join(', '));
      if (S.sick) A.push('character is sick' + (CFG.toggles.health ? '' : ' and the health module is OFF'));
    }
    // 5) not doing anything useful at all
    const useful = Object.entries(R.mods).filter(([k]) => k in CFG.toggles).reduce((a, [, m]) => Math.max(a, m.last), 0);
    if (timer && runMin > 30 && now - useful > 45 * 60000) A.push('no useful action for ' + ago(useful).replace(' ago', '') + ' - the bot is idling');
    R.alerts = A;
    if (A.length) note('check: ' + A.length + ' alert(s) - ' + A[0]);
    const line = $('noypi-bot-alert');
    if (line) { line.textContent = A.length ? '⚠ ' + A.length + ' alert(s): ' + A[0] + (A.length > 1 ? ' …tap for all' : '') : '✓ check OK'; line.style.color = A.length ? '#ff9b8a' : '#9fd6b8'; }
    saveReport();
    return A;
  }


  const ago = (ms) => { if (!ms) return 'never'; const s = Math.round((Date.now() - ms) / 1000); return s < 90 ? s + 's ago' : s < 5400 ? Math.round(s / 60) + 'm ago' : Math.round(s / 3600) + 'h ago'; };
  function reportText() {
    if (!R) loadReport();
    const L = [], hrs = ((Date.now() - R.since) / 3600000).toFixed(1);
    const w0 = R.worthStart || 0, w1 = worth() || R.worthNow;
    L.push('NOYPI AUTOPILOT REPORT', 'Made: ' + stamp(), 'Covers: ' + new Date(R.since).toLocaleString() + '  (' + hrs + ' h)',
      'Worth: P' + w0.toLocaleString() + ' -> P' + w1.toLocaleString() + '  (' + (w1 - w0 >= 0 ? '+' : '') + 'P' + (w1 - w0).toLocaleString() + ')',
      'Goal: ' + CFG.goal + '   Milestone: ' + (msName || '-') + '   Game time: ' + gameHour().toFixed(1) + 'h (' + block().name + ')', '');
    const alerts = healthCheck(true);
    L.push('AUTO-CHECK: ' + (alerts.length ? alerts.length + ' ALERT(S)' : 'all OK'));
    alerts.forEach((a) => L.push('   ! ' + a));
    L.push('');
    L.push('MODULE COVERAGE  (! = switched ON but never done)');
    for (const k of Object.keys(CFG.toggles)) {
      const on = CFG.toggles[k], m = R.mods[k] || { n: 0, last: 0 };
      const flag = on && !m.n && !['milestones', 'growFarm', 'buyLand', 'buyVehicle', 'health', 'lifeChoices', 'payEssentials', 'collectRent', 'schedule', 'businesses', 'fishing'].includes(k) ? '!' : ' ';
      L.push(' ' + flag + ' ' + (k + '              ').slice(0, 15) + (on ? 'ON ' : 'off') + '  done ' + String(m.n).padStart(4) + '   last ' + ago(m.last));
    }
    L.push('', 'OTHER COUNTS');
    for (const k of ['tasks attempted', 'goal pick', 'rest', 'places visited', 'travel', 'payments confirmed', 'payments declined', 'left place empty-handed', 'farm cap reached', 'gig trips skipped (far)', 'problems', 'page reloads', 'errors']) {
      const m = R.mods[k] || { n: 0, last: 0 };
      L.push('   ' + (k + '                         ').slice(0, 25) + String(m.n).padStart(5) + '   last ' + ago(m.last));
    }
    L.push('', 'TOP 25 ACTIONS');
    Object.entries(R.labels).sort((a, b) => b[1] - a[1]).slice(0, 25).forEach(([k, n]) => L.push('   ' + String(n).padStart(4) + 'x  ' + k));
    const section = (title, arr) => { L.push('', title + ' (' + arr.length + ')'); (arr.length ? arr.slice(-15) : ['   none']).forEach((x) => L.push('   ' + x)); };
    section('DECLINED DIALOGS - payments it refused', R.declined);
    section('PROBLEMS - loops, stuck, recoveries', R.problems);
    section('ERRORS', R.errors);
    L.push('', 'LAST 40 LOG LINES');
    R.recent.slice(-40).forEach((x) => L.push('   ' + x));
    return L.join('\n');
  }
  const AP_GITHUB_TOKEN_KEY = 'noypi_autopilot_github_token';
  const uploadAutoPilotReport = async () => {
    if (typeof GM_xmlhttpRequest !== 'function') throw new Error('Tampermonkey request permission is unavailable. Please update/reinstall AutoPilot.');
    let token = '';
    try { token = typeof GM_getValue === 'function' ? GM_getValue(AP_GITHUB_TOKEN_KEY, '') : ''; } catch (_) {}
    if (!token) {
      token = prompt('AutoPilot GitHub setup: paste your fine-grained GitHub token. It will be saved privately for AutoPilot on this device. This is separate from the QA token.');
      if (!token) return false;
      token = String(token).trim();
      if (!token) return false;
      if (typeof GM_setValue === 'function') GM_setValue(AP_GITHUB_TOKEN_KEY, token);
      else throw new Error('Private Tampermonkey storage is unavailable; token was not saved.');
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const reportPath = 'reports/autopilot/' + stamp.slice(0, 10) + '/noypi-autopilot-report-' + stamp + '.json';
    const payload = { app: 'Noypi AutoPilot', version: '9.8.9', exportedAt: new Date().toISOString(), origin: location.origin, reportText: reportText(), activityData: R };
    const encoded = btoa(unescape(encodeURIComponent(JSON.stringify(payload, null, 2))));
    await new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: 'PUT',
        url: 'https://api.github.com/repos/rckyvlnc1996/noypi-automation/contents/' + reportPath,
        headers: { 'Authorization': 'Bearer ' + token, 'Accept': 'application/vnd.github+json', 'Content-Type': 'application/json', 'X-GitHub-Api-Version': '2022-11-28' },
        data: JSON.stringify({ message: 'Upload Noypi AutoPilot report ' + stamp, content: encoded, branch: 'main' }),
        timeout: 30000,
        onload: response => response.status >= 200 && response.status < 300 ? resolve(response) : reject(new Error('GitHub upload failed (HTTP ' + response.status + '). Check token permissions and repository access.')),
        onerror: () => reject(new Error('Network error while uploading the AutoPilot report.')),
        ontimeout: () => reject(new Error('GitHub upload timed out.'))
      });
    });
    return reportPath;
  };

  function showReport() {
    let box = $('noypi-bot-report');
    if (box) { box.remove(); return; }
    const text = reportText();
    box = document.createElement('div');
    box.id = 'noypi-bot-report';
    box.style.cssText = 'position:fixed;inset:8px;z-index:100000;background:#101a16f5;color:#e8f3ec;font:11px/1.45 monospace;border-radius:10px;display:flex;flex-direction:column;box-shadow:0 4px 24px #000a';
    box.innerHTML = '<div style="display:flex;gap:6px;padding:8px;border-bottom:1px solid #3a544a;flex-wrap:wrap">' +
      '<b style="flex:1;align-self:center">Bot report</b>' +
      '<button id="nbr-copy">Copy</button><button id="nbr-save">Download</button>' +
      '<button id="nbr-send">Send AutoPilot Report</button><span id="nbr-send-status" style="align-self:center;color:#9fd6b8">Ready</span>' +
      '<button id="nbr-reset">Reset</button><button id="nbr-close">Close</button></div>' +
      '<pre id="nbr-text" style="margin:0;padding:8px;overflow:auto;flex:1;white-space:pre-wrap"></pre>';
    document.body.append(box);
    $('nbr-text').textContent = text;
    $('nbr-close').onclick = () => box.remove();
    $('nbr-send').onclick = async () => {
      const sendButton = $('nbr-send'), status = $('nbr-send-status');
      if (sendButton.disabled) return;
      sendButton.disabled = true;
      status.textContent = 'Sending AutoPilot report only…';
      status.style.color = '#f4d58a';
      try {
        const reportPath = await uploadAutoPilotReport();
        if (!reportPath) {
          status.textContent = 'Upload cancelled';
          status.style.color = '#ff9b8a';
        } else {
          status.textContent = '✓ AutoPilot report sent';
          status.style.color = '#9fd6b8';
          sendButton.textContent = 'Send AutoPilot Again';
        }
      } catch (error) {
        status.textContent = error.message || 'AutoPilot upload failed';
        status.style.color = '#ff9b8a';
      } finally {
        sendButton.disabled = false;
      }
    };
    $('nbr-copy').onclick = () => {
      const done = () => { $('nbr-copy').textContent = 'Copied'; };
      try { navigator.clipboard.writeText(text).then(done, () => { const r = document.createRange(); r.selectNodeContents($('nbr-text')); getSelection().removeAllRanges(); getSelection().addRange(r); document.execCommand('copy'); done(); }); } catch (e) {}
    };
    $('nbr-save').onclick = () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
      a.download = 'noypi-bot-report-' + new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-') + '.txt';
      document.body.append(a); a.click(); a.remove();
    };
    $('nbr-reset').onclick = () => { if (confirm('Clear the report and start counting from now?')) { R = freshReport(); R.worthStart = worth(); saveReport(); box.remove(); showReport(); } };
  }
  let timer = null, lastClick = '', lastClickAt = 0, stuckCount = 0, lastProgress = Date.now();
  const snoozed = new Map();
  const seenTabs = new Map(); // venue|tab -> retry time
  const tabSeen = (k) => (seenTabs.get(k) || 0) > Date.now();


  function note(msg, progress) {
    if (progress) { lastProgress = Date.now(); clicksSinceChange++; }
    log.push(new Date().toTimeString().slice(0, 8) + ' ' + msg);
    if (log.length > 60) log.shift();
    const box = $('noypi-bot-log');
    if (box) { box.textContent = log.slice(-6).join('\n'); }
    console.log('[NOYPI_BOT]', msg);
    try { classify(msg); } catch (e) {}
  }
  const snooze = (key, min) => snoozed.set(norm(key), Date.now() + min * 60000);
  const isSnoozed = (key) => (snoozed.get(norm(key)) || 0) > Date.now();
  // repeat offenders get longer and longer timeouts (10, 30, 90, 240 min), so a
  // dead-end task can't trap the bot in a loop forever
  const strikes = new Map();
  function snoozeHard(key) {
    const k = norm(key), n = (strikes.get(k) || 0) + 1;
    strikes.set(k, n);
    snooze(k, Math.min(240, 10 * Math.pow(3, n - 1)));
  }
  // you touched the game (not the bot panels): the bot steps back for 45 s
  let userUntil = 0;
  for (const ev of ['pointerdown', 'keydown']) document.addEventListener(ev, (e) => {
    if (!e.isTrusted) return; // the bot's own clicks are not "trusted" - only real fingers count
    if (e.target && e.target.closest && e.target.closest('#noypi-bot-panel,#noypi-bot-dev,#noypi-bot-report')) return;
    if (CFG.userPauseSec > 0) userUntil = Date.now() + CFG.userPauseSec * 1000;
  }, true);
  const energyNow = () => { const e = PAGE.GAME && PAGE.GAME.S && PAGE.GAME.S.energy; return typeof e === 'number' ? e : 100; };
  const lowEnergy = () => energyNow() < 25;
  const foodRx = /eat|meal|food|lugaw|silog|ulam|merienda|snack|sleep|rest\b|nap/i;
  const nameOf = (b) => norm(((b.querySelector('.tx') || b).childNodes[0] || {}).textContent || b.textContent).slice(0, 40);
  // every action button ever seen, with your switch: auto | on (always do) | off (never)
  const SEEN_KEY = 'noypi-bot-seen';
  let SEEN = {}; try { SEEN = JSON.parse(localStorage.getItem(SEEN_KEY) || '{}') || {}; } catch (e) {}
  if (!localStorage.getItem('noypi-bot-stars')) { // one-time: do-first for the essentials
    for (const k of ['time in', 'time out', 'pay tuition', 'receive hospital care', 'buy and take medicine', 'harvest your rice', 'collect rent', 'restock your stalls', 'collect eggs']) if (!SEEN[k]) SEEN[k] = { p: '', n: 0, st: 'on', full: k };
    try { localStorage.setItem('noypi-bot-stars', '1'); localStorage.setItem(SEEN_KEY, JSON.stringify(SEEN)); } catch (e) {}
  }
  let seenDirty = 0;
  function seeAll(btns, place) {
    for (const b of btns) { const k = nameOf(b); if (!k) continue; const s = SEEN[k] || (SEEN[k] = { p: place.slice(0, 30), n: 0, st: 'auto', full: b.textContent.trim().slice(0, 80) }); s.n++; s.p = place.slice(0, 30); }
    const keys = Object.keys(SEEN); if (keys.length > 500) keys.sort((a, b) => SEEN[a].n - SEEN[b].n).slice(0, keys.length - 500).forEach((k) => { if (SEEN[k].st === 'auto') delete SEEN[k]; });
    if (++seenDirty % 5 === 0) saveSeen();
  }
  const saveSeen = () => { try { localStorage.setItem(SEEN_KEY, JSON.stringify(SEEN)); } catch (e) {} };
  // smart defaults: things that waste money/time or need your judgement start OFF
  const DEFAULT_OFF = /^(withdraw|deposit|time deposit|stop schooling|switch to|turn yourself in|look at|buy a bigger bag|browse|edit profile|change |friends|private messages|betting history|loan schedule)/i;
  function userSays(b) { const n = nameOf(b); if (!SEEN[n] && DEFAULT_OFF.test(n)) return 'off'; if (SEEN[n] && SEEN[n].st !== 'auto') return SEEN[n].st; const full = norm(b.textContent); for (const [k, s] of Object.entries(SEEN)) if (s.st !== 'auto' && k.length >= 4 && full.startsWith(k)) return s.st; return 'auto'; }
  // taps that do nothing useful: hints, list expanders, browsing
  const WASTE = /^(find something to eat|food is|show \d+ locked|show more|browse courses|browse )/i;
  const WASTE_TASK = /^choose your course/i;
  let foodTries = { k: '', e: 0, n: 0 };
  let visitKey = '', visitClicked = new Set(), afterClickUntil = 0;
  let lastTask = '', lastLeaveAt = 0, gigSearchUntil = 0, lastCapNote = 0;


  // ---- anti-stuck: loop and ping-pong detection ----
  const history = [];
  function looping(label) {
    history.push(label);
    if (history.length > 8) history.shift();
    if (history.filter((x) => x === label).length >= 3) return true;
    const h = history.slice(-4);
    if (h.length === 4 && h[0] === h[2] && h[1] === h[3] && h[0] !== h[1]) {
      snoozeHard(h[0]); snoozeHard(h[1]);
      return true;
    }
    return false;
  }


  // ---- anti-stuck: clicks that change nothing in the game ----
  let clicksSinceChange = 0, lastFinger = '';
  const worth = () => {
    const S = PAGE.GAME && PAGE.GAME.S;
    if (!S) return 0;
    try { if (window.MONEY && MONEY.sum) return MONEY.sum(S); } catch (e) {}
    return (S.cash || 0) + ((S.bank || {}).bal || 0);
  };
  const fieldsNow = () => ((PAGE.GAME && PAGE.GAME.S && PAGE.GAME.S.fields) || []).length;
  function fingerprint() {
    const S = PAGE.GAME && PAGE.GAME.S;
    if (!S) return '';
    // Include career, work, bills and ownership changes so non-cash progress
    // does not trigger a false anti-stuck recovery. Game clock is excluded.
    const keys = ['jobs','job','school','education','career','day','month','year',
      'sick','bills','workers','livestock','stall','rideApps','license','papers','side'];
    let extra = '';
    try { extra = JSON.stringify(keys.filter((k) => k in S).map((k) => [k, S[k]])); }
    catch (e) { extra = String(S.day || '') + '|' + String(S.month || ''); }
    return [worth(), Math.round(S.energy || 0), fieldsNow(), (S.side || 0), extra].join('|');
  }
  function softRecover(reason) {
    note('recovering (' + reason + ')');
    for (const d of document.querySelectorAll('dialog[open]')) {
      if (d.id === 'exam') continue; // never abandon a quiz
      const out = [...d.querySelectorAll('button')].find((b) => /cancel|close|not now|later|^no\b/i.test(b.textContent));
      try { if (out) out.click(); else d.close(); } catch (e) {}
    }
    const min = $('s-min');
    if (min && $('sheet') && !$('sheet').hidden) min.click();
    for (const label of [...new Set(history)].slice(-3)) snoozeHard(label);
    if (lastTask) snoozeHard(lastTask);
    history.length = 0; lastClick = ''; stuckCount = 0; clicksSinceChange = 0;
  }


  // ---- anti-stuck: a "busy" status that never ends ----
  let lastSummaryText = '', summarySince = 0;
  function busyProgress(summary) {
    if (summary !== lastSummaryText) { lastSummaryText = summary; summarySince = Date.now(); }
    if (Date.now() - summarySince < 8 * 60000) lastProgress = Date.now();
  }


  // money discipline
  const essentialRx = /meal|food|eat|snack|medicine|treat|check-?up|hospital|botika|fare|ride|ticket|jeep|bus|tuition|school fee|bill|permit|rent\b|fine/i;
  const spendOk = /review center|tuition|enrol|seed|plant|stock|restock|meal|food|eat|snack|fare|ride|ticket|jeep|bus|fuel|rent\b|school fee|exam|class|training|medicine|treat|check-?up|hospital|botika|pay bill|bills|permit|payment|voter|registration|id\b|hire|worker|wage|feed|resume|clearance|license|savings account|candidacy|filing fee/i;
  // the exact bills the character owes right now (town bills are 'Pay <name>' buttons)
  const billNames = () => (((PAGE.GAME && PAGE.GAME.S && PAGE.GAME.S.bills) || []).map((b) => norm(b.name)).filter(Boolean));
  const isBillText = (txt) => { const s = norm(txt); return /house bills?|pay all ·/.test(s) || billNames().some((n) => s.includes('pay ' + n)); };
  // money you OWE (not purchases): always paid when you can afford it, spending cap ignored
  const oweRx = /\brent\b|lease|permit|\btax|taxes|\bfees?\b|installment|amortization|dues\b|\bfine\b|penalt|surcharge|\bbills?\b|tuition|utilit|house bills|overdue|late fee|pay (it|now|in full)/i;
  const plantRx = /start a farm plot|plant rice|plant\b|sow|find open farmland/i;
  const plantBlocked = () => fieldsNow() >= CFG.maxFields;


  // gamble module: hard monthly budget, counted per game month
  let gambleSpent = { turn: -1, amt: 0 };
  function gambleLeft(cost) {
    const S = PAGE.GAME && PAGE.GAME.S, turn = S ? S.turn : 0;
    if (gambleSpent.turn !== turn) gambleSpent = { turn, amt: 0 };
    if (gambleSpent.amt + cost > CFG.gambleBudget) return false;
    gambleSpent.amt += cost;
    return true;
  }


  // the account as it is today - fresh or established, same handling
  const hasDegree = () => { const S = PAGE.GAME && PAGE.GAME.S; return !!S && ((S.degrees || []).length > 0 || S.lvl >= 17); };
  const enrolled = () => { const S = PAGE.GAME && PAGE.GAME.S; return !!(S && S.in); };


  // ---- farm growth: +farmPerStep fields for every farmStep of worth ----
  let farmCapNote = 0;
  function growFarm() {
    if (!CFG.toggles.growFarm || !CFG.farmStep) return;
    const cap = Math.min(CFG.farmMax || 60, Math.floor(worth() / CFG.farmStep) * (CFG.farmPerStep || 5));
    if (cap > CFG.maxFields) { CFG.maxFields = cap; if (cap !== farmCapNote) { farmCapNote = cap; note('farm growth: field cap now ' + cap + ' (' + fieldsNow() + ' planted)'); } }
  }
  // go plant: the game walks you to the nearest open paddy, where "Start a farm plot" is free
  let nextPlant = 0;
  function maybePlant() {
    if (!CFG.toggles.growFarm || !CFG.toggles.farming || Date.now() < nextPlant || fieldsNow() >= CFG.maxFields || energyNow() < 35) return false;
    if (!PAGE.GAME || !PAGE.GAME.openField) return false;
    const summary = norm($('activity-summary') ? $('activity-summary').textContent : '');
    if (summary && summary !== 'free to explore') return false;
    nextPlant = Date.now() + 4 * 60000;
    lastTask = 'plant rice';
    try { PAGE.GAME.openField(); note('farm growth: going to the nearest open paddy (' + fieldsNow() + '/' + CFG.maxFields + ' fields)', true); return true; } catch (e) { return false; }
  }
  // ---- milestones ----
  let msName = '';
  function milestone() {
    growFarm();
    if (!CFG.toggles.milestones) return;
    const money = worth();
    const ms = (CFG.milestones || []).find((m) =>
      money < m.upTo && !(m.skip === 'degree' && (hasDegree() || !CFG.toggles.study)));
    if (!ms || ms.name === msName) return;
    msName = ms.name;
    const keepCap = CFG.maxFields; Object.assign(CFG, ms.set || {}); if (CFG.toggles.growFarm) CFG.maxFields = Math.max(CFG.maxFields, keepCap);
    note('milestone: ' + ms.name + ' (worth P' + money.toLocaleString() + ', goal ' + CFG.goal + ', max ' + CFG.maxFields + ' fields)');
    const line = $('noypi-bot-ms');
    if (line) line.textContent = ms.name;
  }


  // ---- quiz answer book from the game's own data (optional) ----
  let BOOK = null;
  function book() {
    if (BOOK) return BOOK;
    BOOK = new Map();
    const feed = (items) => { for (const it of items || []) if (it && it.q && it.a && it.a.length) BOOK.set(norm(it.q), norm(it.a[0])); };
    try {
      const L = window.LESSONS || {};
      feed(L.ALL);
      for (const c of Object.values(L.COURSE || {})) feed(c);
      for (const c of Object.values(L.CAREERS || {})) feed(c);
      const E = window.EXAMS || {};
      for (const bank of [E.BANK, E.MIX]) {
        if (!bank) continue;
        if (Array.isArray(bank)) feed(bank);
        else for (const v of Object.values(bank)) feed(Array.isArray(v) ? v : []);
      }
    } catch (e) { /* book stays partial */ }
    note('answer book: ' + BOOK.size + ' questions');
    return BOOK;
  }


  // ---- safe incremental scanning for long / virtualized panels ----
  // Scroll only a panel-owned overflow container. Each tick advances one viewport,
  // then the normal handler re-queries the DOM on the next tick. This supports
  // lists that append or render entries only after scrolling without blindly
  // scrolling the whole page or clicking duplicate entries.
  const panelScrollState = new WeakMap();
  function scanMore(root, label) {
    if (!root || !root.isConnected) return false;
    const candidates = [root, ...[...root.querySelectorAll('*')].slice(0, 1200)];
    const scrollables = [];
    for (const el of candidates) {
      if (!el || !el.isConnected) continue;
      const range = el.scrollHeight - el.clientHeight;
      if (range <= 12 || el.clientHeight < 60) continue;
      let style;
      try { style = getComputedStyle(el); } catch (e) { continue; }
      if (!/(auto|scroll|overlay)/.test((style.overflowY || '') + ' ' + (style.overflow || ''))) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 40 || rect.height < 40 || rect.bottom < 0 || rect.top > innerHeight) continue;
      let depth = 0, node = el;
      while (node && node !== root && depth < 30) { depth++; node = node.parentElement; }
      scrollables.push({ el, range, depth });
    }
    // Inner lists first. Once one reaches its end, the next call advances
    // another nested/outer list; the root page is never scrolled blindly.
    scrollables.sort((a, b) => b.depth - a.depth || b.range - a.range);
    for (const item of scrollables) {
      const target = item.el, maxTop = Math.max(0, target.scrollHeight - target.clientHeight);
      const before = target.scrollTop;
      if (before >= maxTop - 8) continue;
      const step = Math.max(100, Math.floor(target.clientHeight * 0.72));
      const next = Math.min(maxTop, before + step);
      try { target.scrollTop = next; } catch (e) { continue; }
      if (target.scrollTop <= before + 2) continue;
      const prior = panelScrollState.get(root), now = Date.now();
      if (!prior || prior.label !== label || now - prior.notedAt > 12000) {
        note('scanning more ' + label + ' (' + Math.round(target.scrollTop) + '/' + Math.round(maxTop) + ')');
        panelScrollState.set(root, { label, notedAt: now });
      }
      return true;
    }
    return false;
  }


  // ---- handlers, checked in order each tick ----


  function handleExam() {
    const d = $('exam');
    if (!d || !d.open) return false;
    lastProgress = Date.now();
    const buttons = [...d.querySelectorAll('button')].filter((b) => !b.disabled && !/remove 2 wrong/i.test(b.textContent));
    if (!buttons.length) return true;
    if (buttons.length === 1) { buttons[0].click(); note('lesson: continue'); return true; }
    const qEl = d.querySelector('p.q') || d.querySelector('p');
    const want = qEl ? book().get(norm(qEl.textContent)) : null;
    let pick = want ? buttons.find((b) => norm(b.textContent) === want) : null;
    if (!pick) {
      const help = [...d.querySelectorAll('button')].find((b) => /remove 2 wrong/i.test(b.textContent) && !b.disabled);
      if (help) { help.click(); return true; }
      const alive = buttons.filter((b) => b.classList.contains('alt'));
      pick = (alive.length ? alive : buttons)[Math.floor(Math.random() * (alive.length ? alive.length : buttons.length))];
      note('quiz: guessing');
    } else note('quiz: answered');
    if (pick) pick.click();
    return true;
  }


  function handleLifeChange() {
    const d = $('life-change');
    if (!d || !d.open) return false;
    if (d.querySelector('input[type=text],input:not([type]),textarea')) { lastProgress = Date.now(); return true; } // a name box: that is yours, leave it
    const text = d.textContent || '';
    const ok = d.querySelector('button[type="submit"]');
    const cancel = d.querySelector('button.alt');
    const amount = pesoIn(text);
    const danger = ok && ok.classList.contains('bad');
    const withinBudget = amount <= CFG.maxSpend &&
      (essentialRx.test(text) || worth() - amount >= CFG.keepCash);
    const purposeOk = spendOk.test(text) ||
      (CFG.toggles.buyVehicle && /tricycle|motorcycle|motorbike|scooter|vehicle|bicycle/i.test(text)) ||
      (CFG.toggles.business && /stall|snacks/i.test(text)) ||
      (CFG.toggles.growBiz && /construction|buy this land|land price|another stall/i.test(text) && amount <= CFG.bizMax && worth() - amount >= CFG.keepCash) ||
      (CFG.toggles.businesses && /restock|portions|repair|computer|pay bills/i.test(text));
    const billPay = CFG.toggles.payEssentials && (isBillText(text) || /house bill|auto-pay/i.test(text) || oweRx.test(text));
    const bigBiz = CFG.toggles.growBiz && /construction|buy this land|land price|another stall/i.test(text) && amount <= CFG.bizMax && worth() - amount >= CFG.keepCash;
    const allowed = !danger && !AVOID.test(text) && (bigBiz || (purposeOk && withinBudget) || (billPay && amount <= worth()));
    if (allowed && ok) { note('confirm: ' + text.slice(0, 60) + (amount ? ' (P' + amount + ')' : ''), true); ok.click(); }
    else {
      note('declined dialog: ' + text.slice(0, 60), true);
      const title = d.querySelector('h1');
      if (title) snooze(title.textContent, 30);
      if (cancel) cancel.click(); else if (d.open) d.close();
    }
    return true;
  }


  function handlePlaces() {
    const d = $('places');
    if (!d || !d.open) return false;
    const km = (b) => { const m = /([\d.]+)\s*km/i.exec(b.textContent); return m ? +m[1] : /\d+\s*m\b/.test(b.textContent) ? 0 : 99; };
    const gigSearch = Date.now() < gigSearchUntil;
    const rows = [...d.querySelectorAll('button.act')].filter(
      (b) => !AVOID.test(b.textContent) && !isSnoozed('place ' + b.textContent.slice(0, 30)) && (!gigSearch || km(b) <= CFG.gigMaxKm)
    );
    if (!rows.length && scanMore(d, 'nearby places')) return true;
    if (gigSearch && !rows.length) {
      gigSearchUntil = 0;
      const close = [...d.querySelectorAll('button')].find((b) => /close/i.test(b.textContent));
      if (close) close.click(); else d.close();
      note('gig trip: none within ' + CFG.gigMaxKm + ' km, skipped');
      return true;
    }
    gigSearchUntil = 0;
    if (rows.length) {
      const pick = rows[0]; // list is nearest-first
      snooze('place ' + pick.textContent.slice(0, 30), 30);
      note('place: ' + pick.textContent.trim().slice(0, 40), true);
      pick.click();
    } else {
      const close = [...d.querySelectorAll('button')].find((b) => /close/i.test(b.textContent));
      if (close) close.click();
      note('places: nothing suitable, closed');
    }
    return true;
  }


  // Buhay -> Workers panel: staff every unmanned site. One hire per tick.
  let nextWorkerCheck = 0;
  let workerHirePending = null;
  const workerHireCooldowns = new Map();
  function unmannedSites() {
    const S = PAGE.GAME && PAGE.GAME.S;
    if (!S) return 0;
    const worked = (k) => ((S.workers || {})[k] || []).length;
    let n = 0;
    for (const f of S.fields || []) if (!worked('field:' + f.id)) n++;
    for (const id of Object.keys(S.livestock || {})) if (!worked('farm:' + id)) n++;
    return n;
  }
  function maybeOpenWorkers() {
    if (!CFG.toggles.hireWorkers || !window.BuhayUI || Date.now() < nextWorkerCheck) return false;
    const summary = norm($('activity-summary') ? $('activity-summary').textContent : '');
    if (summary && summary !== 'free to explore') return false; // only when idle
    if (!unmannedSites()) { nextWorkerCheck = Date.now() + 30 * 60000; return false; }
    // If the panel cannot staff every site in one pass, retry soon rather
    // than leaving the remaining fields unattended for half an hour.
    nextWorkerCheck = Date.now() + 5 * 60000;
    try { window.BuhayUI.open('workers'); note('opening Workers panel (' + unmannedSites() + ' site(s) need staff)', true); return true; }
    catch (e) { return false; }
  }
  function handleBuhayPanel() {
    const d = $('buhay-panel');
    if (!d || !d.open) return false;
    // Wait for the game state to confirm a hire before considering another one.
    if (workerHirePending) {
      if (unmannedSites() < workerHirePending.before) {
        note('hiring confirmed by worker-count change');
        workerHirePending = null;
      } else if (Date.now() < workerHirePending.until) {
        return true;
      } else {
        workerHireCooldowns.set(workerHirePending.key, Date.now() + 60 * 60000);
        note('hiring not confirmed; cooling down this option for 60 min');
        workerHirePending = null;
      }
    }
    const hires = [...d.querySelectorAll('button,[role="button"]')].filter((b) => {
      const label = norm(b.textContent || b.getAttribute('aria-label') || b.getAttribute('title') || '');
      return /^hire(?:\s|$)/i.test(label) && !b.disabled && b.getAttribute('aria-disabled') !== 'true' && !b.classList.contains('bad');
    });
    for (const b of hires) {
      let card = b, needs = false, cardText = '';
      for (let up = 0; up < 8 && card; up++) {
        card = card.parentElement;
        if (!card) break;
        const txt = norm(card.textContent);
        const explicitNeed = /no workers? (?:yet|assigned)|un(?:staffed|manned)|workers? needed|no staff|without (?:a )?worker|not staffed/i.test(txt);
        const siteCard = /field|farm|livestock|paddy|beach|plot|rice/i.test(txt);
        const alreadyStaffed = /already staffed|worker assigned|workers assigned|currently working/i.test(txt);
        if (explicitNeed || (unmannedSites() > 0 && siteCard && !alreadyStaffed)) {
          needs = true; cardText = txt.slice(0, 180); break;
        }
      }
      if (!needs) continue;
      const price = pesoIn(b.textContent || b.getAttribute('aria-label') || '');
      if (price > CFG.maxSpend) continue;
      const hireKey = norm((b.textContent || b.getAttribute('aria-label') || '') + ' ' + cardText.slice(0, 80));
      if ((workerHireCooldowns.get(hireKey) || 0) > Date.now()) continue;
      workerHirePending = { key: hireKey, before: unmannedSites(), until: Date.now() + 60000 };
      note('hiring: ' + (b.textContent || 'Hire').trim().slice(0, 40) + ' (waiting for game-state confirmation)', true);
      b.click();
      return true;
    }
    if (scanMore(d, 'Workers')) return true;
    const close = [...d.querySelectorAll('button')].find((b) => /^(close|x|×)$/i.test(b.textContent.trim()));
    if (close) close.click(); else d.close();
    const remaining = unmannedSites();
    nextWorkerCheck = Date.now() + (remaining ? 5 : 30) * 60000;
    note(remaining ? ('workers panel paused; ' + remaining + ' site(s) still need staff, retry in 5 min') : 'workers panel done; all sites staffed');
    return true;
  }


  // ---- house bills (utilities): turn on auto-pay once, else pay what is due ----
  let nextHouseCheck = 0, houseStep = '', lifeOpenSince = 0;
  function maybeHouseBills() {
    if (!CFG.toggles.payEssentials || Date.now() < nextHouseCheck || !PAGE.GAME || !PAGE.GAME.lifePanel) return false;
    const summary = norm($('activity-summary') ? $('activity-summary').textContent : '');
    if (summary && summary !== 'free to explore') return false;
    nextHouseCheck = Date.now() + 20 * 60000;
    try { PAGE.GAME.lifePanel('Money'); houseStep = 'money'; note('checking house bills', true); return true; } catch (e) { return false; }
  }
  function handleHouseBills() {
    const d = $('life');
    if (!d || !d.open) return false;
    if (!houseStep) { // the game's info panel (Money, House bills, Stats...) left open: nothing for the bot there
      if (!lifeOpenSince) lifeOpenSince = Date.now();
      if (Date.now() - lifeOpenSince < 8000) return true;
      lifeOpenSince = 0; try { d.close(); } catch (e) {} note('closed info panel: ' + ((($('l-name') || {}).textContent) || 'life'), true); return true;
    }
    lifeOpenSince = 0;
    const name = norm(($('l-name') || {}).textContent);
    const btns = [...d.querySelectorAll('button')].filter((b) => !b.disabled);
    const closeIt = () => { houseStep = ''; try { d.close(); } catch (e) {} if (d.open) { const x = btns.find((b) => /^(close|x|×)$/i.test(b.textContent.trim())); if (x) x.click(); } };
    if (name === 'house bills') {
      const auto = btns.find((b) => /^auto-pay off/i.test(b.textContent.trim()));
      if (auto && houseStep !== 'auto-tried') { houseStep = 'auto-tried'; note('house bills: turning auto-pay on', true); auto.click(); return true; }
      const all = btns.find((b) => /^pay all/i.test(b.textContent.trim()));
      if (all && pesoIn(all.textContent) <= worth()) { note('house bills: ' + all.textContent.trim(), true); all.click(); closeIt(); return true; }
      note('house bills: nothing due' + (btns.some((b) => /^auto-pay on/i.test(b.textContent.trim())) ? ' (auto-pay on)' : '')); nextHouseCheck = Date.now() + 60 * 60000; closeIt(); return true;
    }
    if (houseStep === 'money') {
      const hb = btns.find((b) => /house bills/i.test(b.textContent));
      if (hb) { houseStep = 'opened'; hb.click(); return true; }
      note('house bills: no house yet'); closeIt(); return true;
    }
    closeIt(); return true;
  }


  function handleRentals() {
    const d = $('rentals-panel');
    if (!d || !d.open) return false;
    const btns = [...d.querySelectorAll('button')].filter((b) => !b.disabled);
    if (/loading rentals/i.test(d.textContent)) return true; // still loading
    const pay = CFG.toggles.payEssentials && btns.find((b) => /^(pay rent|renew|extend)/i.test(b.textContent.trim()) && !isSnoozed('rent ' + b.textContent));
    if (pay) { snooze('rent ' + pay.textContent, 5); note('rent: ' + pay.textContent.trim(), true); pay.click(); return true; }
    if (scanMore(d, 'rentals')) return true;
    const close = btns.find((b) => /^close$/i.test(b.textContent.trim()));
    if (close) close.click(); else d.close();
    note('rentals: done');
    return true;
  }


  // ---- your businesses (Karinderya, Piso Net, Pautang): visit each, keep it running ----
  let bizWait = 0, nextBizCheck = 0, bizStep = '', bizIndex = 0, bizDone = new Set();
  function maybeBusinesses() {
    if (!CFG.toggles.businesses || Date.now() < nextBizCheck || !window.BusinessUI || !BusinessUI.mine) return false;
    const summary = norm($('activity-summary') ? $('activity-summary').textContent : '');
    if (summary && summary !== 'free to explore') return false;
    nextBizCheck = Date.now() + 12 * 60000; // about every 5 game hours
    bizStep = 'list'; bizIndex = 0; bizDone = new Set();
    try { BusinessUI.mine(); note('business: checking your businesses', true); return true; } catch (e) { bizStep = ''; return false; }
  }
  function handleBusinessPanel() {
    const d = $('business-panel');
    if (!d || !d.open) return false;
    if (/loading…|saving…/i.test(d.textContent.slice(0, 600))) { if (!bizWait) bizWait = Date.now(); if (Date.now() - bizWait < 20000) return true; } // wait up to 20 s for it to load
    bizWait = 0;
    const btns = [...d.querySelectorAll('button')].filter((b) => !b.disabled);
    const txt = (b) => b.textContent.trim();
    const close = () => { bizStep = ''; const c = btns.find((b) => /^close$/i.test(txt(b))); if (c) c.click(); else d.close(); };
    if (!bizStep) { close(); return true; }          // opened by someone else: leave it
    if (bizStep === 'list') {
      const manage = btns.filter((b) => /^manage$/i.test(txt(b)));
      if ((!manage.length || bizIndex >= manage.length) && scanMore(d, 'your businesses')) return true;
      if (!manage.length || bizIndex >= manage.length) { note('business: ' + (manage.length ? 'all ' + manage.length + ' checked' : 'you own none yet')); close(); return true; }
      bizStep = 'detail'; bizDone = new Set(); manage[bizIndex++].click(); return true;
    }
    // inside one business: one money action per tick, each at most once per visit
    const want = [
      [/^collect ₱/i, 'collected the till'],
      [/^pay bills ·/i, 'paid its bills'],
      [/^repair computers ·/i, 'repaired computers', () => !isSnoozed('repair ' + bizIndex)],
      [/^restock \d+ portions/i, 'restocked the kitchen'],
      [/^add computer ·/i, 'added a computer', () => CFG.toggles.buyLand || worth() > 200000],
    ];
    for (const [rx, what, ok] of want) {
      const b = btns.find((x) => rx.test(txt(x)));
      if (b && !bizDone.has(what) && (!ok || ok()) && pesoIn(txt(b)) <= Math.max(worth() - CFG.keepCash, 0) + (/collect/i.test(what) ? 1e12 : 0)) {
        bizDone.add(what); if (/repaired/.test(what)) snooze('repair ' + bizIndex, 180);
        note('business: ' + what + ' (' + txt(b).slice(0, 30) + ')', true); b.click(); return true;
      }
    }
    // Check any lower action rows before returning to the business list.
    if (scanMore(d, 'business details')) return true;
    // done with this one: back to the list for the next business
    bizStep = 'list'; try { BusinessUI.mine(); } catch (e) { close(); }
    return true;
  }


  // ---- board exams (Me > Career and licenses): review center, study, practice, take the exam ----
  let careerFlip = false, nextCareer = 0, careerStep = '', careerSince = 0, careerDone = new Set();
  function maybeCareer() {
    if (!CFG.toggles.study || Date.now() < nextCareer || !window.BayanUI || !BayanUI.open) return false;
    const summary = norm($('activity-summary') ? $('activity-summary').textContent : '');
    if (summary && summary !== 'free to explore') return false;
    nextCareer = Date.now() + 15 * 60000; // school and career pages take turns, each about every 30 min
    careerStep = (careerFlip = !careerFlip) ? 'school' : 'career'; careerSince = Date.now(); careerDone = new Set();
    try { BayanUI.open(careerStep); note(careerStep === 'school' ? 'school: checking study actions' : 'career: checking board exams', true); return true; } catch (e) { careerStep = ''; return false; }
  }
  function handleBayan() {
    const d = $('bayan-panel');
    if (!d || !d.open) return false;
    const btns = [...d.querySelectorAll('button')].filter((b) => !b.disabled);
    const txt = (b) => b.textContent.trim();
    const closeIt = () => { careerStep = ''; const c = btns.find((b) => /^close$/i.test(txt(b))); if (c) c.click(); else try { d.close(); } catch (e) {} };
    if (!careerStep) { if (!careerSince) careerSince = Date.now(); if (Date.now() - careerSince > 8000) { careerSince = 0; closeIt(); note('closed career panel'); } return true; }
    if (Date.now() - careerSince < 2500 || /loading|sign in and load/i.test(d.textContent.slice(0, 400))) { if (Date.now() - careerSince < 20000) return true; }
    if (careerStep === 'school') {
      const pay = btns.find((x) => /^pay and start the semester/i.test(txt(x)));
      if (pay && !careerDone.has('pay') && CFG.toggles.payEssentials) { careerDone.add('pay'); careerSince = Date.now(); note('school: paying tuition to start the semester', true); pay.click(); return true; }
      const st = btns.find((x) => /^(attend classes|do an assignment|take a quiz|take midterms|take finals|on-the-job training|work on thesis) \(\d+\/\d+\)/i.test(txt(x)) && !careerDone.has(txt(x)));
      if (st && energyNow() >= 20) { careerDone.add(txt(st)); careerSince = Date.now(); note('school: ' + txt(st).toLowerCase(), true); st.click(); return true; }
      if (scanMore(d, 'school actions')) return true;
      note('school: nothing to do now'); closeIt(); careerSince = 0; return true;
    }
    const want = [[/^take the examination/i, 'took the board exam'], [/^study$/i, 'studied for the board exam'], [/^practice test/i, 'took a practice test'],
      [/^join a review center/i, 'joined a review center', () => worth() - 18000 >= CFG.keepCash]];
    for (const [rx, what, ok] of want) {
      const b = btns.find((x) => rx.test(txt(x)));
      if (b && !careerDone.has(what) && (!ok || ok())) { careerDone.add(what); careerSince = Date.now(); note('career: ' + what, true); b.click(); return true; }
    }
    if (scanMore(d, 'career actions')) return true;
    note('career: nothing to do now'); closeIt(); careerSince = 0; return true;
  }


  // ---- uniformed service (Me > Uniformed service): daily duty and screening tests; player chooses unit ----
  let nextSvc = 0, svcStep = '', svcSince = 0, svcDone = new Set();
  function maybeService() {
    if (!CFG.toggles.service || Date.now() < nextSvc || !window.ServiceUI || !ServiceUI.open) return false;
    const summary = norm($('activity-summary') ? $('activity-summary').textContent : '');
    if (summary && summary !== 'free to explore') return false;
    nextSvc = Date.now() + 20 * 60000; // a duty a day = once per real hour
    svcStep = 'svc'; svcSince = Date.now(); svcDone = new Set();
    try { ServiceUI.open(); note('service: checking duty', true); return true; } catch (e) { svcStep = ''; return false; }
  }
  function handleService() {
    const d = $('service-panel');
    if (!d || !d.open) return false;
    const btns = [...d.querySelectorAll('button')].filter((b) => !b.disabled);
    const txt = (b) => b.textContent.trim();
    const closeIt = () => { svcStep = ''; const c = btns.find((b) => /^close$/i.test(txt(b))); if (c) c.click(); else try { d.close(); } catch (e) {} };
    if (!svcStep) { if (!svcSince) svcSince = Date.now(); if (Date.now() - svcSince > 8000) { svcSince = 0; closeIt(); note('closed service panel'); } return true; }
    if (Date.now() - svcSince < 2500 || /loading|sign in and load/i.test(d.textContent.slice(0, 400))) { if (Date.now() - svcSince < 20000) return true; }
    const want = [[/^do it$/i, 'did today\'s duty'], [/^take the test$/i, 'took a screening test']];
    for (const [rx, what] of want) {
      const b = btns.find((x) => rx.test(txt(x)));
      if (b && !svcDone.has(what) && energyNow() >= 20) { svcDone.add(what); svcSince = Date.now(); note('service: ' + what, true); b.click(); return true; }
    }
    if (scanMore(d, 'service actions')) return true;
    note('service: nothing to do now'); closeIt(); svcSince = 0; return true;
  }


  // ---- grow businesses: build piggery / poultry on empty land you own (pay in full, no loans, no rentals) ----
  let nextEstate = 0, estStep = '', estSince = 0;
  const bizCount = () => { const S = PAGE.GAME && PAGE.GAME.S; return S ? Object.keys(S.livestock || {}).length : 0; };
  function maybeEstate() {
    if (!CFG.toggles.growBiz || Date.now() < nextEstate || !window.EstateUI || !EstateUI.open) return false;
    const summary = norm($('activity-summary') ? $('activity-summary').textContent : '');
    if (summary && summary !== 'free to explore') return false;
    nextEstate = Date.now() + 30 * 60000;
    if (worth() < (bizCount() + 1) * CFG.bizEvery) return false; // one farm business per bizEvery of worth
    estStep = 'land'; estSince = Date.now();
    try { EstateUI.open('land'); note('estate: checking your land for a free lot', true); return true; } catch (e) { estStep = ''; return false; }
  }
  function handleEstate() {
    const d = $('estate-panel');
    if (!d || !d.open) return false;
    const closeIt = () => { estStep = ''; const c = [...d.querySelectorAll('button')].find((b) => /^close$/i.test(b.textContent.trim())); if (c) c.click(); else try { d.close(); } catch (e) {} };
    if (!estStep) { if (!estSince) estSince = Date.now(); if (Date.now() - estSince > 8000) { estSince = 0; closeIt(); } return true; }
    if (Date.now() - estSince < 2500 || (/loading/i.test(d.textContent.slice(0, 300)) && Date.now() - estSince < 20000)) return true;
    for (const sel of d.querySelectorAll('select[aria-label="Build"]')) {
      const opts = [...sel.options].filter((o) => /piggery|poultry/i.test(o.value + o.textContent));
      if (!opts.length) continue;
      const S = PAGE.GAME.S, types = Object.values(S.livestock || {}).map((x) => x.type || '').join(' ');
      const pick = opts.sort((a, b) => (types.split(a.value).length - types.split(b.value).length))[0];
      const cost = pesoIn(pick.textContent);
      if (cost > CFG.bizMax || worth() - cost < CFG.keepCash) continue;
      const card = sel.closest('div,li,section,article') || d;
      const pay = card.querySelector('select[aria-label="Pay with"]'); if (pay) { pay.value = ''; pay.dispatchEvent(new Event('change')); } // pay in full, never a loan
      sel.value = pick.value; sel.dispatchEvent(new Event('change'));
      const go = [...card.querySelectorAll('button')].find((b) => /^start construction/i.test(b.textContent.trim()) && !b.disabled);
      if (!go) continue;
      estStep = ''; note('estate: building ' + pick.textContent.split('·')[0].trim() + ' (P' + cost.toLocaleString() + ')', true); go.click(); return true;
    }
    if (scanMore(d, 'available land')) return true;
    note('estate: no free lot to build on'); closeIt(); estSince = 0; return true;
  }


  let unknownDialogKey = '', unknownDialogSince = 0;
  function handleOtherDialogs() {
    const duel = $('duel-invite');
    if (duel && duel.open) {
      const no = [...duel.querySelectorAll('button')].find((b) => /decline|no\b|ignore|later/i.test(b.textContent));
      if (no) no.click(); else duel.close();
      note('declined a fight invite', true);
      return true;
    }
    for (const d of document.querySelectorAll('dialog[open]')) {
      // A government panel that exposes voting, rallies, or candidacy is outside
      // the bot's permitted scope. Exit the whole panel instead of navigating tabs.
      const govText = norm(d.textContent);
      const riskyGov = /voting|run for office|candidacy|political rally|farmers.? rally|join the rally|vote for|ballot/.test(govText);
      if (riskyGov || /^(gov|government)-panel$/i.test(d.id)) {
        const exit = [...d.querySelectorAll('button')].find((b) => /^(close|back|cancel|×|x)$/i.test(b.textContent.trim()));
        try { if (exit) exit.click(); else d.close(); } catch (e) {}
        note('blocked government/election panel: ' + d.id);
        return true;
      }
      if (['exam', 'life-change', 'duel-invite', 'places', 'buhay-panel', 'rentals-panel', 'business-panel', 'bayan-panel', 'service-panel', 'estate-panel'].includes(d.id)) continue;
      const btns = [...d.querySelectorAll('button')].filter((b) => !b.disabled);
      const closer = btns.find((b) => /^(ok|close|continue|got it|dismiss|x|×)$/i.test(b.textContent.trim()));
      if (btns.length <= 2 && closer) { closer.click(); note('closed notice: ' + d.id, true); return true; }
      // life-stage cards: pick the path that fits the goal
      if (CFG.toggles.lifeChoices) {
        const want = CFG.goal === 'career' || CFG.goal === 'balanced'
          ? [/go to college/i, /find work/i, /continue as /i, /keep living as/i, /help in the family/i]
          : [/find work/i, /go to college/i, /continue as /i, /keep living as/i, /help in the family/i];
        for (const rx of want) {
          const b = btns.find((x) => rx.test(x.textContent));
          if (b) { note('life choice: ' + b.textContent.trim().slice(0, 40), true); b.click(); return true; }
        }
      }
      // unknown complex dialog: give the human 3 minutes, then back out of it
      if (unknownDialogKey !== d.id) { unknownDialogKey = d.id; unknownDialogSince = Date.now(); }
      else if (Date.now() - unknownDialogSince > 3 * 60000) {
        const out = btns.find((b) => /cancel|close|not now|later|^no\b/i.test(b.textContent));
        try { if (out) out.click(); else d.close(); } catch (e) {}
        note('backed out of stuck dialog: ' + d.id);
        unknownDialogKey = '';
      }
      return true;
    }
    unknownDialogKey = '';
    return false;
  }


  function handleSheet() {
    const sheet = $('sheet');
    if (!sheet || sheet.hidden) { visitKey = ''; visitClicked.clear(); return false; }
    const venueNow = norm(($('s-name') || {}).textContent);
    if (venueNow !== visitKey) { visitKey = venueNow; visitClicked.clear(); }
    // the game plays a short animation after each action: let it finish before the next press
    if (Date.now() < afterClickUntil) { busyProgress('after-click'); return true; }
    const scene = $('s-scene');
    if (scene && scene.classList.contains('busy')) { busyProgress('scene-busy'); return true; }
    const summary = norm($('activity-summary') ? $('activity-summary').textContent : '');
    if (summary && summary !== 'free to explore') { busyProgress(summary); return true; }
    const energy = energyNow();
    const low = lowEnergy();
    const allBtns = [...document.querySelectorAll('#s-acts button')];
    seeAll(allBtns, ($('s-name') || {}).textContent || '');
    const buttons = allBtns.filter(
      (b) => !WASTE.test(b.textContent.trim()) && userSays(b) !== 'off' && !b.disabled && !b.classList.contains('bad') && !AVOID.test(b.textContent) && !isSnoozed(b.textContent) && (!visitClicked.has(nameOf(b)) || (low && foodRx.test(b.textContent)))
    );
    if (low) {
      const food = buttons.filter((b) => foodRx.test(b.textContent) && !/^find something|food is/i.test(b.textContent.trim()) && !/fuel|\bcar\b|car[A-Z]|vehicle|tricycle|motor|drive|ride/i.test(b.textContent) && pesoIn(b.textContent) <= worth())
        .sort((x, y) => (/free/i.test(y.textContent) - /free/i.test(x.textContent)) || (pesoIn(x.textContent) - pesoIn(y.textContent)));
      const fk = nameOf(food[0] || document.body);
      if (food.length && foodTries.k === fk && energy <= foodTries.e) { if (++foodTries.n >= 2) { snooze(food[0].textContent, 20); foodTries = { k: '', e: 0, n: 0 }; note('food button "' + fk.slice(0, 25) + '" gives no energy, skipping it'); return true; } } else if (food.length) foodTries = { k: fk, e: energy, n: 0 };
      if (food.length) { afterClickUntil = Date.now() + 6000; note('scene: ' + food[0].textContent.trim().slice(0, 40) + ' (low energy)', true); food[0].click(); return true; }
    }
    // travel chooser (shown when the place is far): walk short trips, ride long ones
    const walk = buttons.find((b) => /^walk\b/i.test(b.textContent));
    const ride = buttons.find((b) => /^(tricycle|jeep|jeepney|bus|ride)/i.test(b.textContent));
    if (walk || ride) {
      const mins = (b) => { const m = (b.textContent.match(/(\d+)\s*min/) || [])[1]; return m ? +m : 99; };
      const pick = walk && (mins(walk) <= 10 || !ride) ? walk : ride;
      if (!lastTask && mins(pick) > 30) { const m = $('s-min'); if (m) m.click(); note('travel: skipped, ' + mins(pick) + ' min is too far for a gig'); return true; }
      note('travel: ' + pick.textContent.trim().slice(0, 30), true);
      pick.click();
      return true;
    }
    // anything owed on screen (rent, permits, fees, taxes...) comes before everything else
    if (CFG.toggles.payEssentials) {
      const owe = buttons.find((b) => /^(pay|renew|settle)\b/i.test(b.textContent.trim()) && oweRx.test(b.textContent) && pesoIn(b.textContent) <= worth());
      if (owe) { note('paying: ' + owe.textContent.trim().slice(0, 40), true); owe.click(); return true; }
    }
    // bills first: a 'Pay <bill name>' button, or the Pay bills tab that holds them
    if (CFG.toggles.payEssentials && billNames().length) {
      const bill = buttons.find((b) => isBillText(b.textContent));
      if (bill) { if (/house bills/i.test(bill.textContent)) houseStep = 'opened'; note('paying: ' + bill.textContent.trim().slice(0, 40), true); bill.click(); return true; }
      const billTab = [...document.querySelectorAll('#s-tabs button')].find((b) => /^pay bills/i.test(b.textContent.trim()) && b.getAttribute('aria-pressed') !== 'true');
      if (billTab) { billTab.click(); note('tab: Pay bills'); return true; }
    }
    // grow businesses: buy the paddy you are standing on (full price, never rent)
    if (CFG.toggles.growBiz && worth() >= (bizCount() + 1) * CFG.bizEvery) {
      const land = buttons.find((b) => /^buy this land/i.test(b.textContent.trim()) && pesoIn(b.textContent) <= CFG.bizMax && worth() - pesoIn(b.textContent) >= CFG.keepCash && !isSnoozed('buyland'));
      if (land) { snooze('buyland', 120); nextEstate = Date.now() + 5 * 60000; note('estate: buying land for a farm business', true); land.click(); return true; }
    }
    // your Always switches come first
    const mine = buttons.find((b) => userSays(b) === 'on' && !visitClicked.has(nameOf(b)) && pesoIn(b.textContent) <= Math.max(0, worth() - CFG.keepCash));
    if (mine) { visitClicked.add(nameOf(mine)); afterClickUntil = Date.now() + 6000; note('scene: ' + mine.textContent.trim().slice(0, 40) + ' (your Always)', true); mine.click(); return true; }
    // goal first, then the module-filtered priority list
    const boost = goalRx();
    const rank = (m) => { const i = (CFG.priority || []).indexOf(m); return i < 0 ? 999 : i; };
    const active = ACTIONS.filter((a) => !a.t || CFG.toggles[a.t])
      .map((a, i) => [a, i]).sort((x, y) => (rank(x[0].t) - rank(y[0].t)) || (x[1] - y[1])).map((x) => x[0]);
    const tb = CFG.toggles.schedule ? block().boost : null;
    const aw = (CFG.alwaysWords || '').split(',').map((x) => x.trim()).filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const order = [...(aw.length ? [{ rx: new RegExp(aw.join('|'), 'i') }] : []), active[0], ...(boost ? [{ rx: boost }] : []), ...(tb ? [{ rx: tb }] : []), ...active];
    for (const a of order) {
      if (!a) continue;
      let matches = buttons.filter((b) => a.rx.test(b.textContent));
      if (!matches.length) continue;
      // among several same-kind options (jobs, side work), take the best-paying one
      if (matches.length > 1) matches = matches.slice().sort((x, y) => pesoIn(y.textContent) - pesoIn(x.textContent));
      const hit = matches[0];
      if (/eat|order|meal|buy food/i.test(hit.textContent) && (energy > CFG.eatBelow || !CFG.toggles.eat)) continue;
      const eCost = /(-\d+)\s*energy/i.exec(hit.textContent);
      if (eCost && energy + (+eCost[1]) < 8) continue; // too tired for this one
      if (plantRx.test(hit.textContent) && plantBlocked()) { if (Date.now() - lastCapNote > 60000) { lastCapNote = Date.now(); note('farming: skipped planting, field cap ' + fieldsNow() + '/' + CFG.maxFields); } continue; }
      if (a.bet && !gambleLeft(pesoIn(hit.textContent) || 25)) continue; // monthly bet budget spent
      const label = hit.textContent.trim();
      if (looping(label)) { snoozeHard(label); note('looping on "' + label.slice(0, 30) + '", snoozing it'); return true; }
      if (label === lastClick && Date.now() - lastClickAt < 20000 && ++stuckCount > 2) {
        snoozeHard(label); stuckCount = 0; note('stuck on "' + label + '", snoozing it');
        return true;
      }
      if (/reprint/i.test(label)) snooze(label, 24 * 60);
      lastClick = label; lastClickAt = Date.now();
      visitClicked.add(nameOf(hit)); afterClickUntil = Date.now() + 6000;
      note('scene: ' + label.slice(0, 40), true);
      hit.click();
      return true;
    }
    // try everything else that is safe here: small cost, not a bad practice, enough energy, once per visit
    if (CFG.toggles.tryAll) {
      const extra = buttons.filter((b) => {
        const s = b.textContent.trim(), c = pesoIn(s), e = /(-\d+)\s*energy/i.exec(s);
        if (/^(walk|tricycle|jeep|bus|ride|back|close|cancel|leave)/i.test(s)) return false;
        if (/buy (a |the )?(house|lot|land|car|tricycle|motor)|sell |invest|stock market|crypto/i.test(s)) return false;
        if (c > Math.min(2000, Math.max(0, worth() - CFG.keepCash))) return false;
        if (e && energy + (+e[1]) < 20) return false;
        return !isSnoozed('try ' + nameOf(b));
      }).sort((x, y) => (/trust|reputation|respect|kindness|smarts|\+\d/i.test(y.textContent) - /trust|reputation|respect|kindness|smarts|\+\d/i.test(x.textContent)));
      if (extra.length) {
        const b = extra[0], s = b.textContent.trim();
        snooze('try ' + nameOf(b), 60); visitClicked.add(nameOf(b)); afterClickUntil = Date.now() + 6000;
        note('scene: ' + s.slice(0, 40) + ' (try all)', true); b.click(); return true;
      }
    }
    // came here for a task but no rule matched: press the game's own recommended button
    // (marked top1 by the game), once per visit - fixes courses, board exam, family time...
    if (lastTask && !visitClicked.has('__top1')) {
      const pickG = buttons.find((b) => b.classList.contains('top1'));
      if (pickG && pesoIn(pickG.textContent) <= CFG.maxSpend) {
        visitClicked.add('__top1'); visitClicked.add(nameOf(pickG)); afterClickUntil = Date.now() + 6000;
        note('scene: ' + pickG.textContent.trim().slice(0, 40) + ' (game pick for "' + lastTask.slice(0, 25) + '")', true);
        pickG.click(); return true;
      }
    }
    // Long action lists may render more entries only after their own panel scrolls.
    const actionList = $('s-acts');
    if (actionList && scanMore(actionList, 'place actions')) return true;
    // nothing matched in this tab: try the other action-category tabs first
    const groups = $('s-groups');
    if (groups && !groups.hidden) {
      const venue = ($('s-name') || {}).textContent || '';
      const tabs = [...document.querySelectorAll('#s-tabs button')].filter(
        (b) => !b.disabled && b.getAttribute('aria-pressed') !== 'true' && !tabSeen(venue + '|' + b.textContent) &&
          !/(^|\D)0$/.test(b.textContent.trim()) && !/^trouble/i.test(b.textContent.trim())
      );
      // the Side work tab first when gigs are on (its badge counts open gigs)
      // family tasks live in the Home tab
      const homeTab = /children|kids|family/i.test(lastTask) && tabs.find((b) => /^home/i.test(b.textContent.trim()));
      const gigTab = !homeTab && CFG.toggles.sideWork && tabs.find((b) => /^side work/i.test(b.textContent.trim()) && !/0$/.test(b.textContent.trim()));
      const tab = homeTab || gigTab || tabs[0];
      if (tab) { seenTabs.set(venue + '|' + tab.textContent, Date.now() + 10 * 60000); tab.click(); note('tab: ' + tab.textContent.trim()); return true; }
    }
    const min = $('s-min');
    if (min && (min.disabled || Date.now() - lastLeaveAt < 15000)) { busyProgress('leaving'); return true; } // game is busy: wait
    if (min) { min.click(); lastLeaveAt = Date.now(); note('left the place (nothing to do)'); }
    // the task that sent us here was a dead end: don't come straight back
    if (lastTask) { snoozeHard(lastTask); lastTask = ''; }
    return true;
  }


  // ---- FISHING PINS: drive the game's own map and tap the water ----
  let MAP = null, markers = [], nextFish = 0, fishBusy = false;
  function hookMap() {
    const ML = PAGE.maplibregl;
    if (!ML || !ML.Map || ML.Map.prototype.__nbHooked) return;
    const orig = ML.Map.prototype.fire;
    // the map fires events many times a second: the first one hands us the game's map
    ML.Map.prototype.fire = function () { if (!MAP) { MAP = this; drawPins(); } return orig.apply(this, arguments); };
    ML.Map.prototype.__nbHooked = true;
  }
  const waterAt = (pt) => { try { return MAP.queryRenderedFeatures([pt.x, pt.y], { layers: ['water', 'river'] }).length > 0; } catch (e) { return false; } };
  // nearest water pixel to a screen point, searching outward in rings
  function findWaterNear(cx, cy, maxR) {
    if (waterAt({ x: cx, y: cy })) return { x: cx, y: cy };
    for (let r = 12; r <= maxR; r += 12)
      for (let a = 0; a < 360; a += Math.max(10, 360 / (r / 4))) {
        const p = { x: cx + r * Math.cos(a * Math.PI / 180), y: cy + r * Math.sin(a * Math.PI / 180) };
        if (waterAt(p)) return p;
      }
    return null;
  }
  const centerPx = () => { const c = MAP.getCanvas(); return { x: c.clientWidth / 2, y: c.clientHeight / 2 }; };
  function addPin(lngLat, name) {
    CFG.fishPins = CFG.fishPins || [];
    if (CFG.fishPins.length >= 20) { note('fishing: max 20 pins'); return null; }
    const pin = { name: name || ('Water ' + (CFG.fishPins.length + 1)), lon: +lngLat.lng.toFixed(6), lat: +lngLat.lat.toFixed(6) };
    CFG.fishPins.push(pin); saveCfg(); drawPins(); note('fishing: pinned ' + pin.name);
    return pin;
  }
  function pinHere() {
    if (!MAP) return 'Map not ready - move the map a little, then try again.';
    const c = centerPx(), p = findWaterNear(c.x, c.y, 160);
    if (!p) return 'No water near the middle of the map. Move the map so water is in the center and zoom in.';
    addPin(MAP.unproject([p.x, p.y]));
    return 'Pinned ✓';
  }
  function autoFindWater() {
    if (!MAP) return 'Map not ready - move the map a little, then try again.';
    const c = centerPx(), cv = MAP.getCanvas(), R = Math.max(cv.clientWidth, cv.clientHeight);
    const p = findWaterNear(c.x, c.y, R);
    if (!p) return 'No water visible on screen. Zoom out a little or move the map.';
    addPin(MAP.unproject([p.x, p.y]), 'Auto water ' + ((CFG.fishPins || []).length + 1));
    return 'Found and pinned the nearest water ✓';
  }
  function drawPins() {
    if (!MAP || !PAGE.maplibregl) return;
    markers.forEach((m) => m.remove()); markers = [];
    for (const sp of CFG.spots || []) {
      const el = document.createElement('div');
      el.textContent = (SPOT_KINDS[sp.kind] || '📍').split(' ')[0]; el.title = sp.name + ' - tap to go';
      el.style.cssText = 'font-size:20px;cursor:pointer;filter:drop-shadow(0 2px 3px #000a)';
      el.onclick = (e) => { e.stopPropagation(); goSpot(sp); };
      try { markers.push(new maplibregl.Marker({ element: el }).setLngLat([sp.lon, sp.lat]).addTo(MAP)); } catch (e) {}
    }
    for (const pin of CFG.fishPins || []) {
      const el = document.createElement('div');
      el.textContent = '🎣'; el.title = pin.name + ' - tap to fish here';
      el.style.cssText = 'font-size:22px;cursor:pointer;filter:drop-shadow(0 2px 3px #000a)';
      el.onclick = (e) => { e.stopPropagation(); fishAt(pin); };
      try { markers.push(new maplibregl.Marker({ element: el }).setLngLat([pin.lon, pin.lat]).addTo(MAP)); } catch (e) {}
    }
  }
  // fly to the pin, find the water pixel, and send the game a real map tap there
  function fishAt(pin) {
    if (!MAP || fishBusy) return false;
    fishBusy = true; nextFish = Date.now() + 3 * 60000;
    note('fishing: going to ' + pin.name, true);
    try { MAP.jumpTo({ center: [pin.lon, pin.lat], zoom: Math.max(MAP.getZoom(), 16) }); } catch (e) { fishBusy = false; return false; }
    const tap = (tries) => {
      const c = centerPx(), p = findWaterNear(c.x, c.y, 120);
      if (!p) { if (tries > 0) return setTimeout(() => tap(tries - 1), 800); fishBusy = false; note('fishing: no water drawn at ' + pin.name + ' (zoom in / re-pin)'); return; }
      const lngLat = MAP.unproject([p.x, p.y]);
      const point = PAGE.maplibregl && maplibregl.Point ? new maplibregl.Point(p.x, p.y) : p;
      try { MAP.fire('click', { type: 'click', target: MAP, point, lngLat, originalEvent: new MouseEvent('click') }); note('fishing: tapped the water at ' + pin.name, true); }
      catch (e) { note('fishing: tap failed (' + e.message + ')'); }
      fishBusy = false;
    };
    setTimeout(() => tap(4), 1200); // let the map draw the water first
    return true;
  }
  const SPOT_KINDS = { market: '🛒 Market', terminal: '🚌 Terminal', port: '⚓ Port', forest: '🌳 Forest', police: '🚓 Police', hall: '🏛 Hall / bank', farm: '🌾 Farmland' };
  function addSpot(kind) {
    if (!MAP) return 'Map not ready - drag the game map a little, then try again.';
    CFG.spots = CFG.spots || [];
    if (CFG.spots.length >= 30) return 'Max 30 spots.';
    const c = MAP.getCenter(), n = CFG.spots.filter((s) => s.kind === kind).length + 1;
    CFG.spots.push({ kind, name: (SPOT_KINDS[kind] || kind).replace(/^\S+\s/, '') + ' ' + n, lon: +c.lng.toFixed(6), lat: +c.lat.toFixed(6) });
    saveCfg(); drawPins(); note('setup: pinned ' + kind);
    return 'Pinned ✓ (the exact middle of the map)';
  }
  // fly to a pinned spot and tap that exact point, like a finger on the map
  function goSpot(spot) {
    if (!MAP || fishBusy) return false;
    fishBusy = true;
    note('spot trip: ' + spot.name, true);
    try { MAP.jumpTo({ center: [spot.lon, spot.lat], zoom: Math.max(MAP.getZoom(), 16) }); } catch (e) { fishBusy = false; return false; }
    setTimeout(() => {
      try {
        const p = MAP.project([spot.lon, spot.lat]), point = PAGE.maplibregl && maplibregl.Point ? new maplibregl.Point(p.x, p.y) : p;
        MAP.fire('click', { type: 'click', target: MAP, point, lngLat: MAP.unproject([p.x, p.y]), originalEvent: new MouseEvent('click') });
        note('spot trip: tapped ' + spot.name, true);
      } catch (e) { note('spot trip: tap failed (' + e.message + ')'); }
      fishBusy = false;
    }, 1200);
    return true;
  }
  function spotFor(kind) {
    const list = (CFG.spots || []).filter((s) => s.kind === kind && !isSnoozed('spot ' + s.name));
    if (!list.length || !MAP) return null;
    let c; try { c = MAP.getCenter(); } catch (e) { return list[0]; }
    return list.sort((a, b) => Math.hypot(a.lon - c.lng, a.lat - c.lat) - Math.hypot(b.lon - c.lng, b.lat - c.lat))[0];
  }
  function fishTrip() {
    if (!CFG.toggles.fishing || !(CFG.fishPins || []).length || Date.now() < nextFish || !MAP) return false;
    const S = PAGE.GAME && PAGE.GAME.S;
    if (!S || (S.energy || 0) < 30) return false;
    // nearest pin to where the map is looking now (the map follows you)
    let best = null, bd = Infinity;
    try { const c = MAP.getCenter(); for (const p of CFG.fishPins) { if (isSnoozed('fishpin ' + p.name)) continue; const d = Math.hypot(p.lon - c.lng, (p.lat - c.lat) * 1.1); if (d < bd) { bd = d; best = p; } } } catch (e) {}
    if (!best) return false;
    snooze('fishpin ' + best.name, 60); // fishing pays once per game day (= 1 real hour)
    return fishAt(best);
  }


  // gig trips: when the task list has nothing for us, walk to a place that has
  // side work. Each kind of place is tried at most once an hour.
  const GIG_SPOTS = ['market', 'river', 'terminal', 'port', 'forest', 'police'];
  let nextGigTrip = 0;
  function gigTrip() {
    if (!CFG.toggles.sideWork || Date.now() < nextGigTrip) return false;
    const S = PAGE.GAME && PAGE.GAME.S;
    if (!S || (S.energy || 0) < 35 || !PAGE.GAME.placesPanel) return false;
    let spots = CFG.toggles.schedule ? block().spots.concat(GIG_SPOTS) : GIG_SPOTS;
    const spot = spots.find((s) => !isSnoozed('gigspot ' + s));
    if (!spot) return false;
    snooze('gigspot ' + spot, 60);
    nextGigTrip = Date.now() + 2 * 60000;
    const pinned = spotFor(spot);
    if (pinned) { snooze('spot ' + pinned.name, 60); return goSpot(pinned); }
    gigSearchUntil = Date.now() + 20000;
    try { PAGE.GAME.placesPanel(null, undefined, false, spot); note('gig trip: looking for a ' + spot + ' (' + block().name + ')', true); return true; }
    catch (e) { return false; }
  }


  let nextFoodTrip = 0;
  function foodTrip() {
    if (Date.now() < nextFoodTrip || !PAGE.GAME || !PAGE.GAME.placesPanel) return false;
    nextFoodTrip = Date.now() + 90000;
    try { PAGE.GAME.placesPanel(null, undefined, false, 'food'); note('low energy: looking for food nearby', true); return true; } catch (e) { return false; }
  }
  function handleTasks() {
    const summary = norm($('activity-summary') ? $('activity-summary').textContent : '');
    if (summary && summary !== 'free to explore') { busyProgress(summary); return true; }
    const items = [...document.querySelectorAll('#explore-actions .next-item')];
    // two passes: first only tasks that serve the goal, then everything allowed.
    // survival and paid-for schooling always count as goal tasks.
    const boost = goalRx();
    const vital = CFG.toggles.payEssentials
      ? /eat|energy|bill|permit|^pay |renew|lease|rent\b|tax|tuition|lease|loan|harvest|treat|hospital|medicine/i
      : /eat|energy|harvest|treat|hospital|medicine/i;
    const schoolNow = enrolled() ? /class|exam|school|training|on-the-job|placement/i : null;
    const passes = boost ? [(t) => boost.test(t) || vital.test(t) || (schoolNow && schoolNow.test(t)), () => true] : [() => true];
    const lowE = lowEnergy();
    for (const pass of passes) for (const item of items) {
      const title = (item.querySelector('b') || {}).textContent || '';
      if (!pass(title) || WASTE_TASK.test(title.trim())) continue;
      if (lowE && !/eat|energy|food|sleep|rest|hospital|medicine|treat/i.test(title)) continue; // eat first
      if (AVOID.test(title) || (isSnoozed(title) && !(lowE && /eat|food|energy/i.test(title)))) continue;
      if (plantRx.test(title) && plantBlocked()) continue;
      const go = item.querySelector('button.next-action');
      if (!go) continue;
      if (looping(title)) { snoozeHard(title); note('looping on task "' + title + '", snoozing'); continue; }
      if (title === lastClick && Date.now() - lastClickAt < 30000 && ++stuckCount > 3) {
        snoozeHard(title); stuckCount = 0; note('task "' + title + '" not progressing, snoozing');
        continue;
      }
      lastClick = title; lastClickAt = Date.now(); lastTask = title;
      note('task: ' + title, true);
      go.click();
      return true;
    }
    // Explore tasks can also be a scrollable / incrementally-rendered list.
    const exploreList = $('explore-actions');
    if (exploreList && scanMore(exploreList, 'Explore tasks')) return true;
    // nothing useful on the list: fish at a pinned water spot, else go find gigs
    if (lowE) { foodTrip(); return true; }
    if (!fishTrip()) gigTrip();
    return true;
  }


  // one-time account profile at startup
  let profiled = false;
  function profile() {
    if (profiled) return;
    const S = PAGE.GAME && PAGE.GAME.S;
    if (!S) return;
    profiled = true;
    try {
      const jobs = (window.LIFE && LIFE.jobs ? LIFE.jobs(S) : []).map((j) => j.name);
      const edu = hasDegree() ? 'graduate' : enrolled() ? 'in school' : 'not studying';
      note('account: ' + ['age ' + (window.LIFE && LIFE.age ? LIFE.age(S) : '?'),
        'worth P' + worth().toLocaleString(),
        jobs.length ? jobs.length + ' job(s): ' + jobs.join(', ') : 'no job',
        edu, fieldsNow() + ' field(s)',
        Object.keys(S.livestock || {}).length + ' farm(s)',
        (S.stall || 0) + ' stall(s)'].join(' · '));
    } catch (e) { note('account: profile unavailable (' + e.message + ')'); }
  }


  // watchdog: nothing for 10 min -> reload (at most every 15 min, never offline)
  function watchdog() {
    if (!CFG.toggles.autoReload || !navigator.onLine) return;
    if (Date.now() - lastProgress < 10 * 60000) return;
    const last = +(sessionStorage.getItem('noypi-bot-reload') || 0);
    if (Date.now() - last < 15 * 60000) return;
    sessionStorage.setItem('noypi-bot-reload', String(Date.now()));
    note('watchdog: no progress for 10 min, reloading page');
    saveReport();
    location.reload();
  }


  let errStreak = 0, lastErr = '', ticks = 0;
  function flash(el) {
    try {
      const old = el.style.outline;
      el.style.outline = '3px solid ' + (CFG.debug.watchOnly ? '#ffb02e' : '#ff4d6d');
      el.scrollIntoView({ block: 'nearest' });
      setTimeout(() => { el.style.outline = old; }, 1500);
    } catch (e) {}
  }
  function tick(manual) {
    if (CFG.debug.step && !manual) { idle('step mode is ON (Options > Debug) - turn it off'); return; }           // step mode: only the Step button runs a tick
    const D = CFG.debug, proto = HTMLElement.prototype, orig = proto.click;
    if (D.highlight || D.watchOnly) proto.click = function () {
      if (this.closest && this.closest('#noypi-bot-panel,#noypi-bot-dev,#noypi-bot-report')) return orig.call(this);
      flash(this);
      if (D.watchOnly) { note('WATCH (not clicked): ' + (this.textContent || '').trim().slice(0, 40)); return; }
      return orig.call(this);
    };
    try { tickInner(); } finally { proto.click = orig; }
  }
  let idleWhy = '';
  function idle(why) {
    const st = $('noypi-bot-stats'); if (st) st.textContent = '⏸ ' + why;
    if (why !== idleWhy) { idleWhy = why; note('waiting: ' + why); }
  }
  function tickInner() {
    try {
      if (Date.now() < userUntil) { // you are playing: wait, and say so
        lastProgress = Date.now();
        const st = $('noypi-bot-stats'); if (st) st.textContent = '⏸ you are playing - resuming in ' + Math.ceil((userUntil - Date.now()) / 1000) + 's';
        return;
      }
      if (!navigator.onLine) { idle('offline - waiting for internet'); return; } // offline: wait, never reload into nothing
      // A game update may require refresh, but automatic reload can interrupt an
      // unsaved action. Detect it and wait for the player to refresh manually.
      const release = $('release-refresh');
      if (release && release.offsetParent) { idle('game update available - save/check progress, then refresh manually'); return; }
      if (!PAGE.GAME || !PAGE.GAME.S) { idle('waiting for your character to load'); return; } // not in a life yet
      if (++ticks % 1 === 0) {
        const stats = $('noypi-bot-stats');
        const S0 = PAGE.GAME.S;
        if (stats && S0) stats.textContent = 'P' + worth().toLocaleString() + ' · ' + Math.round(S0.energy || 0) + ' energy · ' + CFG.goal + ' · ' + block().name;
      }
      if (R) {
        if (R.worthStart == null) R.worthStart = worth();
        R.worthNow = worth();
        const wl = R.worthHist[R.worthHist.length - 1];
        if (!wl || Date.now() - wl[0] > 15 * 60000) push(R.worthHist, [Date.now(), worth()], 48);
        if (++R.ticks % 10 === 0) saveReport();
        healthCheck();
      }
      idleWhy = '';
      const S = PAGE.GAME.S;
      if (S && (S.jail || S.chase)) { lastProgress = Date.now(); idle('in jail / chase - you decide'); return; } // human decides
      profile();
      milestone();
      // anti-stuck: many clicks, zero change in the game's numbers
      const finger = fingerprint();
      if (finger && finger !== lastFinger) { lastFinger = finger; clicksSinceChange = 0; }
      else if (clicksSinceChange >= 8) { softRecover('8 clicks with no game progress'); return; }
      if (handleExam()) return watchdog();
      if (handleLifeChange()) return watchdog();
      if (handlePlaces()) return watchdog();
      if (handleBuhayPanel()) return watchdog();
      if (handleHouseBills()) return watchdog();
      if (handleRentals()) return watchdog();
      if (handleBusinessPanel()) return watchdog();
      if (handleBayan()) return watchdog();
      if (handleService()) return watchdog();
      if (handleEstate()) return watchdog();
      if (handleOtherDialogs()) return watchdog();
      if (handleSheet()) return watchdog();
      if (maybeOpenWorkers()) return watchdog();
      if (maybeHouseBills()) return watchdog();
      if (maybeBusinesses()) return watchdog();
      if (maybeCareer()) return watchdog();
      if (maybeService()) return watchdog();
      if (maybeEstate()) return watchdog();
      if (maybePlant()) return watchdog();
      if (CFG.toggles.schedule && block().name === 'evening' && fishTrip()) return watchdog();
      handleTasks();
      watchdog();
      errStreak = 0;
    } catch (e) {
      errStreak = e.message === lastErr ? errStreak + 1 : 1;
      lastErr = e.message;
      note('error: ' + e.message + (errStreak > 1 ? ' (x' + errStreak + ')' : ''));
      if (errStreak === 5) softRecover('repeated error');
      else if (errStreak >= 10) { errStreak = 0; lastProgress = 0; watchdog(); }
    }
  }


  // ---- settings persistence: panel choices survive reloads ----
  function saveCfg() {
    try { localStorage.setItem('noypi-bot-cfg', JSON.stringify(exportCfg())); } catch (e) {}
  }
  const TUNE = ['bizEvery', 'bizMax', 'farmStep', 'farmPerStep', 'farmMax', 'userPauseSec', 'tickMs', 'maxSpend', 'keepCash', 'eatBelow', 'gigMaxKm', 'maxFields', 'gambleBudget'];
  function exportCfg() {
    const o = { version: '9.8.4', priority: CFG.priority, toggles: CFG.toggles, goal: CFG.goal, professionFocusEnabled: CFG.professionFocusEnabled, professionFocus: CFG.professionFocus, gambleBudget: CFG.gambleBudget, alwaysWords: CFG.alwaysWords, neverWords: CFG.neverWords,
      debug: CFG.debug, ui: CFG.ui, fishPins: CFG.fishPins, spots: CFG.spots, setupDone: CFG.setupDone, schedule: SCHEDULE.map((b) => [b.from, b.to]) };
    for (const k of TUNE) o[k] = CFG[k];
    return o;
  }
  function applyTune(s) {
    for (const k of TUNE) if (typeof s[k] === 'number' && isFinite(s[k]) && s[k] >= 0) CFG[k] = s[k];
    CFG.tickMs = Math.max(1000, CFG.tickMs); // never faster than 1 action a second
    if (Array.isArray(s.priority)) CFG.priority = s.priority.filter((k) => k in CFG.toggles);
    if (typeof s.alwaysWords === 'string') CFG.alwaysWords = s.alwaysWords;
    if (typeof s.neverWords === 'string') CFG.neverWords = s.neverWords;
    if (Array.isArray(s.fishPins)) CFG.fishPins = s.fishPins.filter((p) => p && isFinite(p.lon) && isFinite(p.lat)).slice(0, 20);
    if (Array.isArray(s.spots)) CFG.spots = s.spots.filter((p) => p && p.kind in SPOT_KINDS && isFinite(p.lon) && isFinite(p.lat)).slice(0, 30);
    if (typeof s.setupDone === 'boolean') CFG.setupDone = s.setupDone;
    if (s.ui && typeof s.ui === 'object') CFG.ui = Object.assign({ theme: 'midnight', size: 'normal', pos: 'br', opacity: 96 }, s.ui);
    if (s.debug) CFG.debug = { highlight: !!s.debug.highlight, watchOnly: false, step: false }; // dry-run modes reset on reload
    if (Array.isArray(s.schedule)) s.schedule.forEach((r, i) => { if (SCHEDULE[i] && Array.isArray(r)) { SCHEDULE[i].from = +r[0]; SCHEDULE[i].to = +r[1]; } });
  }
  function loadCfg() {
    try {
      const s = JSON.parse(localStorage.getItem('noypi-bot-cfg') || 'null');
      if (!s) return;
      if (s.toggles) for (const k of Object.keys(CFG.toggles)) if (k in s.toggles) CFG.toggles[k] = !!s.toggles[k];
      if (s.goal in GOALS) CFG.goal = s.goal;
      if (typeof s.professionFocusEnabled === 'boolean') CFG.professionFocusEnabled = s.professionFocusEnabled;
      if (['all','uniformed_officer','politics','beachfront_owner','beachfront_coowner','other_profession'].includes(s.professionFocus)) CFG.professionFocus = s.professionFocus;
      if (s.gambleBudget > 0) CFG.gambleBudget = s.gambleBudget;
      applyTune(s);
      // v9.8.2 migration: older builds could reload during an unsaved game state.
      // Start with reload OFF once after upgrade; the player may opt in manually.
      if (s.version !== '9.8.4') CFG.toggles.autoReload = false;
      enforceHardRules();
      AVOID = buildAvoid();
      saveCfg();
    } catch (e) {}
  }


  // ---- DEV TOOLS: State / Control / Rules / Debug ----
  let devTab = 'Modules', devTimer = null;
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const P$ = (n) => 'P' + Math.round(n || 0).toLocaleString();
  function stateHTML() {
    const S = PAGE.GAME && PAGE.GAME.S;
    if (!S) return '<p>No character loaded yet.</p>';
    const row = (k, v) => '<tr><td style="color:#9fd6b8;padding-right:10px;vertical-align:top">' + esc(k) + '</td><td>' + v + '</td></tr>';
    const jobs = (() => { try { return (LIFE.jobs(S) || []).map((j) => esc(j.name)).join(', '); } catch (e) { return ''; } })();
    const bills = (S.bills || []).map((b) => esc(b.name) + ' ' + P$(b.amt) + (b.late ? ' <b style="color:#ff9b8a">LATE</b>' : ' due in ' + Math.max(0, b.due - S.day) + ' mo')).join('<br>') || 'none';
    const loans = (S.loans || []).map((l) => esc(l.name) + ' ' + P$(l.pay) + '/mo, ' + l.left + ' left').join('<br>') || 'none';
    const fields = (S.fields || []).map((x) => 'field ' + esc(x.id) + (((S.workers || {})['field:' + x.id] || []).length ? ' (staffed)' : ' (no worker)')).join('<br>') || 'none';
    const stock = Object.keys(S.livestock || {}).map((k) => esc(k) + (((S.workers || {})['farm:' + k] || []).length ? ' (staffed)' : '')).join(', ') || 'none';
    let h = '<table style="border-collapse:collapse">';
    h += row('game time', gameHour().toFixed(1) + 'h · ' + esc(block().name));
    h += row('age', (() => { try { return LIFE.age(S); } catch (e) { return '?'; } })());
    h += row('worth', P$(worth()) + ' (cash ' + P$(S.cash) + ', bank ' + P$((S.bank || {}).bal) + ')');
    h += row('energy', Math.round(S.energy || 0) + (S.sick ? ' · <b style="color:#ff9b8a">SICK</b>' : ''));
    h += row('jobs', jobs || 'none');
    h += row('school', S.in ? 'enrolled' : hasDegree() ? 'graduate' : 'not studying');
    h += row('bills', bills);
    h += row('loans', loans);
    h += row('fields', fields + ' · cap ' + CFG.maxFields);
    h += row('livestock', stock);
    h += row('stalls', (S.stall || 0) + ' · side earnings ' + P$(S.side));
    h += row('licenses', esc(Object.keys(S.lic || {}).filter((k) => S.lic[k]).join(', ') || 'none'));
    h += row('vehicles', esc(Object.keys(S.veh || {}).join(', ') || 'none'));
    h += row('snoozed', [...snoozed.entries()].filter(([, v]) => v > Date.now()).map(([k, v]) => esc(k.slice(0, 30)) + ' (' + Math.ceil((v - Date.now()) / 60000) + 'm)').join('<br>') || 'none');
    h += '</table><details style="margin-top:8px"><summary>Raw save data (read-only)</summary><input id="nbd-q" placeholder="filter keys…" style="width:100%;margin:4px 0"><pre id="nbd-raw" style="white-space:pre-wrap;max-height:40vh;overflow:auto"></pre></details>';
    return h;
  }
  function rawState(q) {
    const S = PAGE.GAME && PAGE.GAME.S;
    if (!S) return '';
    let s; try { s = JSON.stringify(S, null, 1); } catch (e) { return 'cannot read: ' + e.message; }
    if (!q) return s.slice(0, 60000);
    return s.split('\n').filter((l) => l.toLowerCase().includes(q.toLowerCase())).join('\n').slice(0, 60000);
  }
  const CONTROLS = [
    ['Run one step now', () => tick(true)],
    ['Do gigs now', () => { nextGigTrip = 0; gigTrip(); }],
    ['Fish at nearest pin', () => { nextFish = 0; if (!fishTrip()) note('dev: no fishing pin ready (add one in Options > Fishing)'); }],
    ['Go fishing (river search)', () => { nextGigTrip = 0; snoozed.delete('gigspot river'); gigSearchUntil = Date.now() + 20000; PAGE.GAME.placesPanel(null, undefined, false, 'river'); note('dev: fishing trip'); }],
    ['Find payment desk', () => { PAGE.GAME.placesPanel(null, undefined, false, 'hall'); note('dev: to the hall'); }],
    ['Check house bills', () => { nextHouseCheck = 0; maybeHouseBills(); }],
    ['Check businesses', () => { nextBizCheck = 0; maybeBusinesses(); }],
    ['School / board exam', () => { nextCareer = 0; maybeCareer(); }],
    ['Service duty', () => { nextSvc = 0; maybeService(); }],
    ['Hire workers', () => { nextWorkerCheck = 0; maybeOpenWorkers(); }],
    ['Leave this place', () => { const m = $('s-min'); if (m) m.click(); }],
    ['Skip current task', () => { if (lastTask) { snoozeHard(lastTask); note('dev: skipped ' + lastTask); } }],
    ['Clear all snoozes', () => { snoozed.clear(); strikes.clear(); seenTabs.clear(); note('dev: snoozes cleared'); }],
    ['Run auto-check', () => { healthCheck(true); }],
    ['Open report', () => showReport()],
  ];
  function controlHTML() {
    return '<div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">' +
      CONTROLS.map((c, i) => '<button data-c="' + i + '" style="padding:10px 6px">' + esc(c[0]) + '</button>').join('') + '</div>' +
      '<p style="color:#9fd6b8">Each button does one thing right away, then the bot carries on by itself.</p>';
  }
  function rulesHTML() {
    const num = (k, label) => '<label style="display:flex;justify-content:space-between;gap:8px;margin:3px 0">' + label + '<input type="number" data-n="' + k + '" value="' + CFG[k] + '" style="width:110px"></label>';
    let h = num('maxSpend', 'Max purchase (P)') + num('keepCash', 'Cash reserve (P)') + num('eatBelow', 'Eat below energy') +
      num('gigMaxKm', 'Gig trip max km') + num('maxFields', 'Rice field cap') + num('bizEvery', 'Farm business: one per (P worth)') + num('bizMax', '…max cost each (P)') + num('farmStep', 'Farm growth: every (P)') + num('farmPerStep', '…add this many fields') + num('farmMax', '…up to (fields)') + num('gambleBudget', 'Gamble budget (P/mo)') + num('tickMs', 'Think every (ms, min 1000)') + num('userPauseSec', 'Pause after you touch (s, 0=off)');
    h += '<p style="margin:8px 0 2px">Day plan (game hours, night may go past 24):</p>';
    h += SCHEDULE.map((b, i) => '<label style="display:flex;justify-content:space-between;margin:2px 0">' + esc(b.name) +
      '<span><input type="number" data-s="' + i + ':from" value="' + b.from + '" style="width:50px"> to <input type="number" data-s="' + i + ':to" value="' + b.to + '" style="width:50px"></span></label>').join('');
    h += '<p style="margin:8px 0 2px">Always click first (comma list):</p><input data-w="alwaysWords" value="' + esc(CFG.alwaysWords) + '" style="width:100%" placeholder="e.g. go fishing, carry sacks">';
    h += '<p style="margin:8px 0 2px">Never click (comma list, adds to the hard lines):</p><input data-w="neverWords" value="' + esc(CFG.neverWords) + '" style="width:100%" placeholder="e.g. donate blood, jeepney">';
    h += '<div style="margin-top:8px"><button id="nbd-save" style="padding:8px 14px">Save rules</button> <span id="nbd-msg" style="color:#9fd6b8"></span></div>';
    return h;
  }
  const MOD_INFO = { fishing: 'Fish at your pinned water spots',
    work: 'Jobs: apply, shifts, Time In/Out, overtime', sideWork: 'All gigs + gig trips', rideApps: 'Grab-style driving',
    paperwork: 'Resume, IDs, NBI, license exam', study: 'School, exams, training, library', farming: 'Plant and harvest rice',
    livestock: 'Feed animals, eggs, sell stock', hireWorkers: 'TEMPORARILY DISABLED — farm staffing confirmation bug is under investigation', banking: 'Open a savings account',
    eat: 'Eat when energy is low', goodCitizen: 'Voter reg, volunteering, clean-ups, mass', restock: 'Restock market stalls',
    collectRent: 'Collect rent you are owed', business: 'Sell snacks, set up stalls', health: 'Checkups, medicine, hospital',
    lifeChoices: 'DISABLED — life decisions are human-only', schedule: 'Follow the day plan by game hour', businesses: 'Run Karinderya / Piso Net',
    buyLand: 'ALLOW buying property', buyVehicle: 'ALLOW buying vehicles', office: 'DISABLED — no elections or campaigning',
    payEssentials: 'Pay bills, permits, rent, tuition', gamble: 'DISABLED — no gambling', milestones: 'Wealth ladder changes goal/caps',
    autoReload: 'Reload page if stuck 10 min', growBiz: 'Build piggery/poultry per P200k worth (no rentals, no loans)', growFarm: '+5 crop fields per P50k worth (Rules to change)', tryAll: 'DISABLED — unknown actions are never auto-clicked', service: 'Uniformed service: duty, tests' };
  function modOrder() {
    const all = Object.keys(CFG.toggles), p = (CFG.priority || []).filter((k) => all.includes(k));
    return p.concat(all.filter((k) => !p.includes(k)));
  }
  const MODULE_GROUPS = [
    { title: 'Work & income', keys: ['work','sideWork','rideApps','fishing','banking'] },
    { title: 'Career, education & public service', keys: ['paperwork','study','service','goodCitizen','office'] },
    { title: 'Business, property & assets', keys: ['business','businesses','restock','collectRent','hireWorkers','buyLand','buyVehicle','growBiz'] },
    { title: 'Farming & livestock', keys: ['farming','growFarm','livestock'] },
    { title: 'Daily needs & wellbeing', keys: ['eat','health','payEssentials','schedule'] },
    { title: 'Progression & system', keys: ['milestones','autoReload','lifeChoices','gamble','tryAll'] },
  ];
  function modulesHTML() {
    const opts = (list, sel) => list.map((g) => '<option' + (g === sel ? ' selected' : '') + '>' + g + '</option>').join('');
    const all = Object.keys(CFG.toggles), order = modOrder();
    let h = '<div style="display:grid;grid-template-columns:1fr 1fr;gap:7px;margin-bottom:10px">' +
      '<label style="display:grid;gap:3px">Goal<select id="nbo-goal" style="width:100%;padding:7px">' + opts(Object.keys(GOALS), CFG.goal) + '</select></label>' +
      '<label style="display:grid;gap:3px">Preset<select id="nbo-preset" style="width:100%;padding:7px"><option value="">Choose…</option>' + opts(Object.keys(PRESETS), '') + '</select></label></div>' +
      '<section style="border:1px solid #527b68;background:#14251f;padding:10px;border-radius:10px;margin:8px 0">' +
      '<b style="display:block;margin-bottom:5px">Profession & ownership target</b>' +
      '<label style="display:flex;align-items:center;gap:7px;margin:7px 0"><input type="checkbox" id="nbo-focus-on"' + (CFG.professionFocusEnabled ? ' checked' : '') + '> Enable focus tracking</label>' +
      '<select id="nbo-focus" style="width:100%;padding:9px">' +
      '<option value="all"' + (CFG.professionFocus === 'all' ? ' selected' : '') + '>All available professions / paths</option>' +
      '<option value="uniformed_officer"' + (CFG.professionFocus === 'uniformed_officer' ? ' selected' : '') + '>Uniformed service — officer path</option>' +
      '<option value="politics"' + (CFG.professionFocus === 'politics' ? ' selected' : '') + '>Politics / elected office</option>' +
      '<option value="beachfront_owner"' + (CFG.professionFocus === 'beachfront_owner' ? ' selected' : '') + '>Own a beachfront property</option>' +
      '<option value="beachfront_coowner"' + (CFG.professionFocus === 'beachfront_coowner' ? ' selected' : '') + '>Co-own a beachfront property</option>' +
      '<option value="other_profession"' + (CFG.professionFocus === 'other_profession' ? ' selected' : '') + '>Other profession / career</option></select>' +
      '<small style="display:block;color:#a9cbb9;margin-top:6px">Saved automatically. This is a target preference; unsupported game actions are not auto-clicked.</small></section>' +
      '<div style="display:flex;gap:6px;align-items:center;margin:10px 0"><input id="nbo-filter" placeholder="Find a toggle…" style="flex:1;min-width:0;padding:9px"><button id="nbo-resetp" style="padding:8px">Reset order</button></div>' +
      '<p style="font-size:11px;color:#a9cbb9;margin:4px 0 8px">Open a category to see its switches. Changes save automatically.</p>';
    for (const group of MODULE_GROUPS) {
      const keys = group.keys.filter((k) => k in CFG.toggles).sort((a,b) => order.indexOf(a)-order.indexOf(b));
      const enabled = keys.filter((k) => CFG.toggles[k]).length;
      h += '<details class="nbo-module-group" open style="border:1px solid #344d42;border-radius:9px;margin:7px 0;padding:0 9px 7px">' +
        '<summary style="cursor:pointer;padding:10px 2px;font-weight:bold;display:flex;justify-content:space-between;gap:8px">' + esc(group.title) + '<span style="color:#a9cbb9;font-weight:normal">' + enabled + '/' + keys.length + ' on</span></summary>';
      for (const k of keys) h += '<label data-module-row="' + k + '" style="display:flex;align-items:center;gap:9px;padding:8px 2px;border-top:1px solid #263a31;cursor:pointer">' +
        '<input type="checkbox" data-m="' + k + '"' + (CFG.toggles[k] ? ' checked' : '') + ' style="width:18px;height:18px;flex:0 0 auto">' +
        '<span style="flex:1;min-width:0"><b>' + esc(k.replace(/([A-Z])/g,' $1').replace(/^./, c => c.toUpperCase())) + '</b><small style="display:block;color:#a9cbb9;font-size:11px;line-height:1.35">' + esc(MOD_INFO[k] || '') + '</small></span></label>';
      h += '</details>';
    }
    const ungrouped = all.filter((k) => !MODULE_GROUPS.some((g) => g.keys.includes(k)));
    if (ungrouped.length) h += '<details style="border:1px solid #344d42;border-radius:9px;margin:7px 0;padding:0 9px 7px"><summary style="cursor:pointer;padding:10px 2px">Other</summary>' + ungrouped.map((k) => '<label data-module-row="' + k + '" style="display:flex;gap:9px;padding:8px 2px"><input type="checkbox" data-m="' + k + '"' + (CFG.toggles[k] ? ' checked' : '') + '>' + esc(k) + '</label>').join('') + '</details>';
    h += '<p style="font-size:11px;color:#a9cbb9">Some actions are intentionally disabled for safety. Reset order restores the built-in priority sequence.</p>';
    return h;
  }
  function wireModules(body) {
    body.querySelectorAll('[data-m]').forEach((c) => { c.onchange = () => api.set(c.dataset.m, c.checked); });
    $('nbo-goal').onchange = (e) => api.goal(e.target.value);
    $('nbo-focus-on').onchange = (e) => { CFG.professionFocusEnabled = e.target.checked; saveCfg(); note('profession focus: ' + (e.target.checked ? 'enabled' : 'disabled')); };
    $('nbo-focus').onchange = (e) => { CFG.professionFocus = e.target.value; saveCfg(); note('profession focus set: ' + e.target.options[e.target.selectedIndex].text); };
    $('nbo-preset').onchange = (e) => { if (e.target.value) { api.preset(e.target.value); devOpenTab('Modules'); } };
    $('nbo-resetp').onclick = () => { CFG.priority = []; saveCfg(); devOpenTab('Modules'); };
    $('nbo-filter').oninput = (e) => {
      const q = e.target.value.trim().toLowerCase();
      body.querySelectorAll('[data-module-row]').forEach((row) => { row.style.display = !q || row.textContent.toLowerCase().includes(q) ? 'flex' : 'none'; });
      body.querySelectorAll('.nbo-module-group').forEach((group) => {
        const rows = [...group.querySelectorAll('[data-module-row]')];
        const matches = rows.some((row) => row.style.display !== 'none');
        group.style.display = matches || !q ? '' : 'none';
        if (q && matches) group.open = true;
      });
    };
  }
  function debugHTML() {
    const chk = (k, label, help) => '<label style="display:block;margin:6px 0"><input type="checkbox" data-d="' + k + '"' + (CFG.debug[k] ? ' checked' : '') + '> <b>' + label + '</b><br><span style="color:#9fd6b8">' + help + '</span></label>';
    return chk('highlight', 'Highlight clicks', 'Outlines each button red right before the bot presses it.') +
      chk('watchOnly', 'Watch only (dry run)', 'Outlines in orange what it WOULD press, but presses nothing. Safe testing.') +
      chk('step', 'Step mode', 'Bot stops thinking on its own; each tap of "Step" does exactly one action.') +
      '<div style="display:flex;gap:6px;flex-wrap:wrap;margin:8px 0"><button id="nbd-step" style="padding:8px 14px">Step ▶</button>' +
      '<button id="nbd-export">Export settings + report</button><button id="nbd-import">Import settings</button></div>' +
      '<textarea id="nbd-io" style="width:100%;height:70px;display:none" placeholder="paste exported JSON here, then press Import again"></textarea>' +
      '<p style="margin:8px 0 2px">Full log <input id="nbd-lf" placeholder="filter…" style="width:60%"></p><pre id="nbd-log" style="white-space:pre-wrap;max-height:35vh;overflow:auto"></pre>';
  }
  function devPaint() {
    const body = $('nbd-body');
    if (!body) return;
    if (devTab === 'State') {
      const open = body.querySelector('details') && body.querySelector('details').open, q = ($('nbd-q') || {}).value || '';
      body.innerHTML = stateHTML();
      const det = body.querySelector('details');
      if (det) { det.open = open; $('nbd-q').value = q; $('nbd-raw').textContent = open ? rawState(q) : ''; det.ontoggle = () => { $('nbd-raw').textContent = det.open ? rawState($('nbd-q').value) : ''; }; $('nbd-q').oninput = () => { $('nbd-raw').textContent = rawState($('nbd-q').value); }; }
    }
  }
  function devOpenTab(name) {
    devTab = name;
    for (const b of document.querySelectorAll('#noypi-bot-dev [data-tab]')) b.dataset.on = b.dataset.tab === name ? '1' : '0';
    const body = $('nbd-body');
    if (name === 'State') return devPaint();
    if (name === 'Actions') { body.innerHTML = actionsHTML(); wireActions(body); return; }
    if (name === 'Setup') { body.innerHTML = setupHTML(); wireSetup(body); return; }
    if (name === 'Fishing') { body.innerHTML = fishHTML(); wireFish(body); return; }
    if (name === 'Look') { body.innerHTML = lookHTML(); wireLook(body); return; }
    if (name === 'Modules') { body.innerHTML = modulesHTML(); wireModules(body); return; }
    if (name === 'Control') { body.innerHTML = controlHTML(); body.querySelectorAll('[data-c]').forEach((b) => { b.onclick = () => { try { CONTROLS[+b.dataset.c][1](); } catch (e) { note('dev: ' + e.message); } }; }); return; }
    if (name === 'Rules') {
      body.innerHTML = rulesHTML();
      $('nbd-save').onclick = () => {
        for (const i of body.querySelectorAll('[data-n]')) { const v = +i.value; if (isFinite(v) && v >= 0) CFG[i.dataset.n] = v; }
        CFG.tickMs = Math.max(1000, CFG.tickMs);
        for (const i of body.querySelectorAll('[data-s]')) { const [n, k] = i.dataset.s.split(':'); const v = +i.value; if (isFinite(v)) SCHEDULE[+n][k] = v; }
        for (const i of body.querySelectorAll('[data-w]')) CFG[i.dataset.w] = i.value;
        AVOID = buildAvoid(); saveCfg();
        if (timer) { api.stop(); api.start(); } // apply a new think speed
        $('nbd-msg').textContent = 'saved ✓'; note('dev: rules saved');
      };
      return;
    }
    if (name === 'Debug') {
      body.innerHTML = debugHTML();
      body.querySelectorAll('[data-d]').forEach((c) => { c.onchange = () => { CFG.debug[c.dataset.d] = c.checked; saveCfg(); note('dev: ' + c.dataset.d + ' ' + (c.checked ? 'on' : 'off')); }; });
      $('nbd-step').onclick = () => tick(true);
      const io = $('nbd-io');
      $('nbd-export').onclick = () => { io.style.display = ''; io.value = JSON.stringify({ settings: exportCfg(), report: R }, null, 1); io.select(); try { navigator.clipboard.writeText(io.value); } catch (e) {} note('dev: exported (copied)'); };
      $('nbd-import').onclick = () => {
        if (io.style.display === 'none' || !io.value.trim()) { io.style.display = ''; io.value = ''; io.focus(); return; }
        try { const j = JSON.parse(io.value); const s = j.settings || j; if (s.toggles) for (const k of Object.keys(CFG.toggles)) if (k in s.toggles) CFG.toggles[k] = !!s.toggles[k]; if (s.goal in GOALS) CFG.goal = s.goal; applyTune(s); AVOID = buildAvoid(); saveCfg(); syncPanel(); note('dev: settings imported'); io.value = 'imported ✓'; }
        catch (e) { io.value = 'not valid JSON: ' + e.message; }
      };
      const lf = $('nbd-lf'), paintLog = () => { const q = lf.value.toLowerCase(); $('nbd-log').textContent = (R ? R.recent : log).filter((l) => !q || l.toLowerCase().includes(q)).slice(-200).reverse().join('\n'); };
      lf.oninput = paintLog; paintLog();
    }
  }
  function showDev() {
    let box = $('noypi-bot-dev');
    if (box) { box.remove(); clearInterval(devTimer); return; }
    box = document.createElement('div');
    box.id = 'noypi-bot-dev';
    box.style.cssText = 'position:fixed;inset:8px;z-index:100001;background:#0d1512f7;color:#e8f3ec;font:12px/1.5 monospace;border-radius:10px;display:flex;flex-direction:column;box-shadow:0 4px 24px #000a';
    box.innerHTML = '<div style="display:flex;gap:4px;padding:6px;border-bottom:1px solid #3a544a;flex-wrap:wrap;align-items:center">' +
      '<b style="margin-right:6px">⚙ Options</b>' + ['Setup', 'Modules', 'Actions', 'Rules', 'Fishing', 'Look', 'Control', 'State', 'Debug'].map((n) => '<button data-tab="' + n + '" style="padding:6px 10px">' + n + '</button>').join('') +
      '<span style="flex:1"></span><button id="nbd-close" style="padding:6px 10px">✕</button></div><div id="nbd-body" style="padding:8px;overflow:auto;flex:1"></div>';
    document.body.append(box);
    box.querySelectorAll('[data-tab]').forEach((b) => { b.onclick = () => devOpenTab(b.dataset.tab); });
    $('nbd-close').onclick = () => { box.remove(); clearInterval(devTimer); };
    devOpenTab(devTab);
    devTimer = setInterval(() => { if (devTab === 'State') devPaint(); }, 3000); // live refresh
  }


  // ---- LOOK: premium themes, sizes, positions ----
  const THEMES = {
    midnight: { name: 'Midnight Glass', bg: '15,18,30', fg: '#eef1ff', mut: '#9aa3c7', acc: '#7c8cff', acc2: '#b38cff', line: 'rgba(140,150,255,.22)', btn: 'rgba(255,255,255,.07)', ok: '#5ee0a8', bad: '#ff7a8a', glow: '0 10px 40px rgba(60,70,200,.45)' },
    emerald:  { name: 'Emerald',        bg: '12,26,21', fg: '#e8f6ee', mut: '#9fd6b8', acc: '#2fd38b', acc2: '#ffd37a', line: 'rgba(80,200,140,.25)', btn: 'rgba(255,255,255,.07)', ok: '#7ef0b4', bad: '#ff9b8a', glow: '0 10px 36px rgba(0,120,70,.45)' },
    light:    { name: 'Light Pro',      bg: '250,251,255', fg: '#141824', mut: '#5b6378', acc: '#3b5bfd', acc2: '#8a3bfd', line: 'rgba(20,30,80,.14)', btn: 'rgba(20,30,80,.06)', ok: '#0f9d63', bad: '#d93a4a', glow: '0 10px 36px rgba(20,30,80,.25)' },
    contrast: { name: 'High Contrast',  bg: '0,0,0', fg: '#ffffff', mut: '#ffe14d', acc: '#ffe14d', acc2: '#00e5ff', line: '#ffe14d', btn: '#1a1a1a', ok: '#00ff88', bad: '#ff4d4d', glow: '0 0 0 2px #ffe14d' },
    sunset:   { name: 'Sunset Neon',    bg: '28,12,30', fg: '#fff0f6', mut: '#ffadd2', acc: '#ff5ca8', acc2: '#ffb347', line: 'rgba(255,92,168,.3)', btn: 'rgba(255,255,255,.08)', ok: '#7dffb0', bad: '#ff6b6b', glow: '0 10px 40px rgba(255,60,150,.4)' },
  };
  const SIZES = { compact: 11, normal: 13, large: 15, xl: 17 };
  const POS = { br: 'right:10px;bottom:10px', bl: 'left:10px;bottom:10px', tr: 'right:10px;top:10px', tl: 'left:10px;top:10px' };
  function applyLook() {
    const u = CFG.ui || {}, T = THEMES[u.theme] || THEMES.midnight, fs = SIZES[u.size] || 13, op = Math.min(100, Math.max(60, u.opacity || 96)) / 100;
    let st = $('noypi-bot-style');
    if (!st) { st = document.createElement('style'); st.id = 'noypi-bot-style'; document.head.append(st); }
    const ids = '#noypi-bot-panel,#noypi-bot-dev,#noypi-bot-report';
    st.textContent = `
      ${ids}{--bg:rgba(${T.bg},${op});--fg:${T.fg};--mut:${T.mut};--acc:${T.acc};--acc2:${T.acc2};--line:${T.line};--btn:${T.btn};--ok:${T.ok};--bad:${T.bad};
        background:var(--bg)!important;color:var(--fg)!important;font:500 ${fs}px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif!important;
        border:1px solid var(--line)!important;border-radius:16px!important;box-shadow:${T.glow}!important;backdrop-filter:blur(14px) saturate(1.3);-webkit-backdrop-filter:blur(14px) saturate(1.3)}
      #noypi-bot-panel{top:auto!important;left:auto!important;right:auto!important;bottom:auto!important;padding:10px 12px!important;max-width:min(340px,92vw)!important}
      #noypi-bot-panel{${(POS[u.pos] || POS.br).split(';').map((d) => d + '!important').join(';')}}
      ${ids.split(',').map((i) => i + ' button').join(',')}{background:var(--btn);color:var(--fg);border:1px solid var(--line);border-radius:10px;padding:5px 10px;font:inherit;cursor:pointer;transition:transform .08s,background .15s}
      ${ids.split(',').map((i) => i + ' button:hover').join(',')}{background:color-mix(in srgb,var(--acc) 22%,transparent)}
      ${ids.split(',').map((i) => i + ' button:active').join(',')}{transform:scale(.96)}
      ${ids.split(',').map((i) => i + ' :is(input,select,textarea)').join(',')}{background:var(--btn);color:var(--fg);border:1px solid var(--line);border-radius:8px;padding:5px 7px;font:inherit}
      ${ids.split(',').map((i) => i + ' input[type=checkbox]').join(',')}{accent-color:var(--acc);width:18px;height:18px;padding:0}
      ${ids.split(',').map((i) => i + ' pre').join(',')}{font:${fs - 1}px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace!important;background:var(--btn);border-radius:10px;padding:8px!important;color:var(--fg)}
      #noypi-bot-title{background:linear-gradient(90deg,var(--acc),var(--acc2));-webkit-background-clip:text;background-clip:text;color:transparent!important;font-weight:800;letter-spacing:.3px}
      #noypi-bot-ms{color:var(--acc2)!important;font-weight:700}
      #noypi-bot-stats{color:var(--mut)!important}
      #noypi-bot-dev [data-tab]{border-radius:999px;padding:6px 14px!important}
      #noypi-bot-dev [data-tab][data-on="1"]{background:linear-gradient(90deg,var(--acc),var(--acc2))!important;color:#fff!important;border-color:transparent}
      #noypi-bot-dev td:first-child,#noypi-bot-dev [style*="#9fd6b8"]{color:var(--mut)!important}
      #noypi-bot-dev [style*="border-bottom"],#noypi-bot-report [style*="border-bottom"]{border-color:var(--line)!important}
      .nbl-card{border:1px solid var(--line);border-radius:14px;padding:10px;cursor:pointer;background:var(--btn)}
      .nbl-card[data-on="1"]{outline:2px solid var(--acc)}
    `;
  }
  // every action in the game (from its own code + common ones), shown even before the bot sees them
  const CATALOG = {"Food to go":["Buy a bigger bag"],"Beach":["Look at beachfront lots"],"Christmas":["Attend Simbang Gabi","Buy Noche Buena groceries","Go caroling"],"Life & town":["Receive hospital care","Buy and take medicine","Pay tuition","Attend class","Go to your on-the-job training","Attend training","On-the-job training","Volunteer","Campaign here","Take in the view","Plant trees","Run a budol scam","Rest and checkup","Turn yourself in","Join the clean-up drive"],"Courses":["Stop schooling"],"Study":["Review in the library"],"Business":["Set this as a stall location","Restock your stalls","Sell snacks","Collect rent","Open another stall"],"Money":["Borrow from a 5-6 lender","Open a savings account","Deposit all but ₱500","Time deposit, 12 months","Borrow a custom amount"],"Work":["Time in","Time out","Work an extra shift","Look for a night job"],"Side work":["Carry sacks","Carry bags","Odd jobs","Help a farmer","Guide visitors","Night watch","Gather wild fruit","Sell vegetables for a supplier","Sell souvenirs","Go fishing","Drive a tricycle for fares"],"Food & rest":["Buy a hot meal","Eat at home","Sleep"],"Family":["Spend time with your children","Teach them to farm","Pay for a tutor","Have a baby"],"Good citizen":["Join the clean-up drive","Donate blood","Do community service","Register as a voter","Attend Sunday mass","Volunteer","Plant trees"],"Papers":["Print your resume","Reprint your resume","Take the driver's license exam","Renew your NBI clearance"],"Farm":["Plant rice","Harvest your rice","Feed the pigs","Feed the chickens","Collect eggs","Sell the pigs","Sell eggs"],"Office":["Campaign here","File your candidacy"]};
  let actQ = '', actF = 'all', actShown = [];
  // Action categories start collapsed. Expanded state survives action-list redraws.
  const actExpanded = new Set();
  function actRows() {
    const rows = new Map();
    for (const [g, list] of Object.entries(CATALOG)) for (const l of list) { const k = norm(l).slice(0, 40); if (!rows.has(k)) rows.set(k, { k, label: l, g }); }
    for (const [k, s] of Object.entries(SEEN)) if (!rows.has(k)) rows.set(k, { k, label: (s.full || k).slice(0, k.length + 0) || k, g: 'Seen at ' + (s.p || 'places') });
    return [...rows.values()];
  }
  const stOf = (k) => (SEEN[k] ? SEEN[k].st : DEFAULT_OFF.test(k) ? 'off' : 'auto');
  function setSt(k, v) { const s = SEEN[k] || (SEEN[k] = { p: '', n: 0, st: 'auto', full: k }); s.st = v; }
  function actionsHTML() {
    const q = actQ.toLowerCase();
    const rows = actRows().filter((r) => (!q || (r.label + ' ' + r.g).toLowerCase().includes(q)) &&
      (actF === 'all' || (actF === 'on' && stOf(r.k) !== 'off' && !AVOID.test(r.label)) || (actF === 'off' && (stOf(r.k) === 'off' || AVOID.test(r.label))) || (actF === 'star' && stOf(r.k) === 'on')));
    actShown = rows.filter((r) => !AVOID.test(r.label)).map((r) => r.k);
    const on = rows.filter((r) => stOf(r.k) !== 'off' && !AVOID.test(r.label)).length;
    let h = '<style>.nbsw{position:relative;width:46px;height:26px;border-radius:13px;border:0!important;padding:0!important;flex:none;transition:background .15s}.nbsw::after{content:"";position:absolute;top:3px;left:3px;width:20px;height:20px;border-radius:50%;background:#fff;transition:left .15s;box-shadow:0 1px 3px #0006}.nbsw[data-on="1"]{background:var(--ok)!important}.nbsw[data-on="1"]::after{left:23px}.nbsw[data-on="0"]{background:#5557!important}.nbsw:disabled{opacity:.45}.nbst{border:0!important;background:none!important;font-size:18px;padding:0 4px!important;opacity:.35}.nbst[data-on="1"]{opacity:1}.nba-group{display:flex;align-items:center;gap:8px;width:100%;padding:10px 9px!important;margin-top:8px;text-align:left;border:1px solid var(--line)!important;border-radius:10px!important;background:var(--btn)!important;font-weight:800}.nba-group .nba-count{margin-left:auto;color:var(--mut);font-size:11px;font-weight:600}.nba-group .nba-chevron{display:inline-block;transition:transform .15s}.nba-group[aria-expanded="true"] .nba-chevron{transform:rotate(90deg)}.nba-group-items{padding-left:7px}</style>';
    h += '<p style="margin:0 0 6px;color:var(--mut)">Switch <b style="color:var(--ok)">ON</b> = the bot may do it · <b>OFF</b> = never. ⭐ = do it first whenever seen. 🔒 = blocked for good (babies, crime, bad practices).</p>';
    h += '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px"><input id="nba-q" placeholder="search…" value="' + esc(actQ) + '" style="flex:1;min-width:120px">' +
      [['all', 'All'], ['on', 'On'], ['off', 'Off'], ['star', '⭐']].map(([f, l]) => '<button data-af="' + f + '"' + (actF === f ? ' style="outline:2px solid var(--acc)"' : '') + '>' + l + '</button>').join('') + '</div>';
    h += '<div style="display:flex;gap:8px;align-items:center;margin:0 0 8px;padding:8px;border:1px solid var(--line);border-radius:12px"><b style="flex:1">All shown · ' + on + '/' + actShown.length + ' on</b><button data-all="auto">All ON</button><button data-all="off">All OFF</button></div>';
    const groups = new Map();
    rows.sort((a, b) => a.g.localeCompare(b.g) || a.label.localeCompare(b.label));
    for (const r of rows.slice(0, 400)) { if (!groups.has(r.g)) groups.set(r.g, []); groups.get(r.g).push(r); }
    for (const [g, items] of groups) {
      const expanded = !!q || actExpanded.has(g);
      h += '<button type="button" class="nba-group" data-group="' + esc(g) + '" aria-expanded="' + (expanded ? 'true' : 'false') + '"><span>' + esc(g) + '</span><span class="nba-count">' + items.length + ' action' + (items.length === 1 ? '' : 's') + '</span><span class="nba-chevron">›</span></button>';
      h += '<div class="nba-group-items" data-group-items="' + esc(g) + '"' + (expanded ? '' : ' hidden') + '>';
      for (const r of items) {
        const lock = AVOID.test(r.label), st = stOf(r.k);
        h += '<div style="display:flex;gap:8px;align-items:center;padding:7px 2px;border-bottom:1px solid var(--line)">' +
          '<span style="flex:1">' + (lock ? '🔒 ' : '') + esc(r.label) + (SEEN[r.k] && SEEN[r.k].n ? ' <small style="color:var(--mut)">· seen ' + SEEN[r.k].n + 'x</small>' : '') + '</span>' +
          (lock ? '' : '<button class="nbst" data-star="' + esc(r.k) + '" data-on="' + (st === 'on' ? 1 : 0) + '" title="do first">⭐</button>') +
          '<button class="nbsw" data-sw="' + esc(r.k) + '" data-on="' + (!lock && st !== 'off' ? 1 : 0) + '"' + (lock ? ' disabled' : '') + '></button></div>';
      }
      h += '</div>';
    }
    if (!rows.length) h += '<p>No match.</p>';
    return h;
  }
  function wireActions(body) {
    const redraw = () => { const y = body.scrollTop; devOpenTab('Actions'); body.scrollTop = y; };
    const q = $('nba-q'); q.oninput = () => { actQ = q.value; devOpenTab('Actions'); const n = $('nba-q'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); };
    body.querySelectorAll('[data-af]').forEach((b) => { b.onclick = () => { actF = b.dataset.af; devOpenTab('Actions'); }; });
    body.querySelectorAll('[data-group]').forEach((b) => { b.onclick = () => { const g = b.dataset.group; if (actExpanded.has(g)) actExpanded.delete(g); else actExpanded.add(g); redraw(); }; });
    body.querySelectorAll('[data-sw]').forEach((b) => { b.onclick = () => { const k = b.dataset.sw; setSt(k, stOf(k) === 'off' ? 'auto' : 'off'); saveSeen(); redraw(); }; });
    body.querySelectorAll('[data-star]').forEach((b) => { b.onclick = () => { const k = b.dataset.star; setSt(k, stOf(k) === 'on' ? 'auto' : 'on'); saveSeen(); redraw(); }; });
    body.querySelectorAll('[data-all]').forEach((b) => { b.onclick = () => { const v = b.dataset.all; if (!confirm('Turn ' + (v === 'off' ? 'OFF' : 'ON') + ' all ' + actShown.length + ' shown actions?')) return; for (const k of actShown) setSt(k, v); saveSeen(); note('dev: ' + actShown.length + ' actions ' + (v === 'off' ? 'off' : 'on')); redraw(); }; });
  }
  function checks() {
    const S = (PAGE.GAME && PAGE.GAME.S) || {}, docs = S.docs || {};
    const C = [
      ['Map connected', !!MAP, 'Drag the game map a little', null],
      ['At least 1 fishing pin', (CFG.fishPins || []).length > 0, 'Options > Fishing', () => devOpenTab('Fishing')],
      ['Market pinned', (CFG.spots || []).some((s) => s.kind === 'market'), 'Pin below', null],
      ['Bank account (bills auto-pay from it)', !!S.bank, 'Bot opens one if banking is ON', () => { api.set('banking', true); }],
      ['Resume printed (jobs need it)', !!docs.resume, 'Bot prints one if paperwork is ON', () => { api.set('paperwork', true); }],
      ['Valid ID', !!(docs.ids && Object.keys(docs.ids).length), 'Bot gets one if paperwork is ON', () => { api.set('paperwork', true); }],
      ['Driver\'s license (rides, tricycle gigs)', !!(S.lic && S.lic.drive), 'Bot takes the exam if paperwork is ON', () => { api.set('paperwork', true); }],
      ['No late bills', !(S.bills || []).some((b) => b.late), 'Control > Find payment desk', () => { try { PAGE.GAME.placesPanel(null, undefined, false, 'hall'); } catch (e) {} }],
      ['Energy above 30', (S.energy || 0) > 30, 'Bot eats first when it starts', null],
      ['Not sick', !S.sick, 'Health module handles it', () => { api.set('health', true); }],
      ['Cash above reserve (P' + CFG.keepCash.toLocaleString() + ')', worth() > CFG.keepCash, 'Lower the reserve in Rules', () => devOpenTab('Rules')],
    ];
    return C;
  }
  function setupHTML() {
    const C = checks(), ok = C.filter((c) => c[1]).length;
    let h = '<p style="margin:0 0 4px;font-weight:700">Step 1 · Readiness ' + ok + '/' + C.length + '</p>';
    h += C.map((c, i) => '<div style="display:flex;gap:8px;align-items:center;padding:4px 0;border-bottom:1px solid var(--line)">' +
      '<b style="color:' + (c[1] ? 'var(--ok)' : 'var(--bad)') + ';width:18px">' + (c[1] ? '✓' : '✗') + '</b><span style="flex:1">' + esc(c[0]) +
      (c[1] ? '' : '<br><small style="color:var(--mut)">' + esc(c[2]) + '</small>') + '</span>' +
      (!c[1] && c[3] ? '<button data-fix="' + i + '">Fix</button>' : '') + '</div>').join('');
    h += '<p style="margin:12px 0 4px;font-weight:700">Step 2 · Pin your places</p><p style="color:var(--mut);margin:0 0 6px">Close this window, move the map so the place is exactly in the middle, open Setup again and tap its button. Gig trips go to your pins first, so no more far trips or missing places.</p>';
    h += '<div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">' + Object.entries(SPOT_KINDS).map(([k, l]) =>
      '<button data-sp="' + k + '" style="padding:9px">' + l + ' <small>(' + (CFG.spots || []).filter((s) => s.kind === k).length + ')</small></button>').join('') +
      '<button data-sp="__fish" style="padding:9px">🎣 Water (fishing) <small>(' + (CFG.fishPins || []).length + ')</small></button></div>';
    h += '<p id="nbs-msg" style="color:var(--mut);min-height:1.4em"></p>';
    if ((CFG.spots || []).length) h += (CFG.spots || []).map((s, i) => '<div style="display:flex;gap:6px;align-items:center;padding:3px 0"><span style="flex:1">' + esc((SPOT_KINDS[s.kind] || '').split(' ')[0] + ' ' + s.name) + '</span><button data-sg="' + i + '">Go</button><button data-sd="' + i + '">✕</button></div>').join('');
    h += '<p style="margin:12px 0 4px;font-weight:700">Step 3 · Choose how it plays</p><p style="color:var(--mut);margin:0">Modules tab: goal, preset, priority order. Rules tab: money limits and day plan.</p>';
    h += '<div style="display:flex;gap:8px;margin-top:12px"><button id="nbs-start" style="padding:12px 20px;font-weight:800;background:linear-gradient(90deg,var(--acc),var(--acc2));color:#fff;border:0">▶ Start automating</button>' +
      (CFG.setupDone ? '' : '<button id="nbs-skip">Skip setup</button>') + '</div>';
    return h;
  }
  function wireSetup(body) {
    const C = checks();
    body.querySelectorAll('[data-fix]').forEach((b) => { b.onclick = () => { const fn = C[+b.dataset.fix][3]; if (fn) fn(); if (devTab === 'Setup') devOpenTab('Setup'); }; });
    body.querySelectorAll('[data-sp]').forEach((b) => { b.onclick = () => { const r = b.dataset.sp === '__fish' ? pinHere() : addSpot(b.dataset.sp); devOpenTab('Setup'); $('nbs-msg').textContent = r; }; });
    body.querySelectorAll('[data-sg]').forEach((b) => { b.onclick = () => { const s = CFG.spots[+b.dataset.sg]; showDev(); goSpot(s); }; });
    body.querySelectorAll('[data-sd]').forEach((b) => { b.onclick = () => { CFG.spots.splice(+b.dataset.sd, 1); saveCfg(); drawPins(); devOpenTab('Setup'); }; });
    const done = () => { CFG.setupDone = true; saveCfg(); showDev(); api.start(); note('setup: done, automating'); };
    $('nbs-start').onclick = done;
    if ($('nbs-skip')) $('nbs-skip').onclick = done;
  }
  function fishHTML() {
    const pins = CFG.fishPins || [];
    let h = '<p style="margin:0 0 8px">Map ' + (MAP ? '<b style="color:var(--ok)">connected ✓</b>' : '<b style="color:var(--bad)">not connected yet</b> - drag the game map a little') + ' · ' + pins.length + '/20 pins · fishing ' + (CFG.toggles.fishing ? 'ON' : 'OFF') + '</p>';
    h += '<div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">' +
      '<button id="nbf-here" style="padding:10px">📍 Pin water at map center</button>' +
      '<button id="nbf-auto" style="padding:10px">🔎 Find water near me</button></div>' +
      '<p id="nbf-msg" style="color:var(--mut);min-height:1.4em"></p>' +
      '<p style="color:var(--mut);margin:0 0 8px">How: close this window, move the game map so a river, lake or sea is in the middle, open Options > Fishing again, tap 📍. Pins show as 🎣 on the map - tap one to fish there now.</p>';
    h += pins.length ? pins.map((p, i) => '<div style="display:flex;gap:6px;align-items:center;padding:6px 0;border-bottom:1px solid var(--line)">' +
      '<span style="flex:1"><input data-fn="' + i + '" value="' + esc(p.name) + '" style="width:100%"><small style="color:var(--mut)">' + p.lat.toFixed(4) + ', ' + p.lon.toFixed(4) + (isSnoozed('fishpin ' + p.name) ? ' · fished, next in ' + Math.ceil(((snoozed.get(norm('fishpin ' + p.name)) || 0) - Date.now()) / 60000) + 'm' : '') + '</small></span>' +
      '<button data-fg="' + i + '">🎣 Fish</button><button data-fd="' + i + '">✕</button></div>').join('') : '<p>No pins yet.</p>';
    return h;
  }
  function wireFish(body) {
    const msg = (s) => { const m = $('nbf-msg'); if (m) m.textContent = s; };
    $('nbf-here').onclick = () => { const r = pinHere(); devOpenTab('Fishing'); msg(r); };
    $('nbf-auto').onclick = () => { const r = autoFindWater(); devOpenTab('Fishing'); msg(r); };
    body.querySelectorAll('[data-fg]').forEach((b) => { b.onclick = () => { const p = CFG.fishPins[+b.dataset.fg]; showDev(); fishAt(p); }; });
    body.querySelectorAll('[data-fd]').forEach((b) => { b.onclick = () => { CFG.fishPins.splice(+b.dataset.fd, 1); saveCfg(); drawPins(); devOpenTab('Fishing'); }; });
    body.querySelectorAll('[data-fn]').forEach((i) => { i.onchange = () => { CFG.fishPins[+i.dataset.fn].name = i.value.slice(0, 30) || 'Water'; saveCfg(); drawPins(); }; });
  }
  function lookHTML() {
    const u = CFG.ui;
    let h = '<p style="margin:0 0 6px;font-weight:700">Theme</p><div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:8px">';
    for (const [k, T] of Object.entries(THEMES)) h += '<div class="nbl-card" data-th="' + k + '" data-on="' + (u.theme === k ? 1 : 0) + '" style="background:rgb(' + T.bg + ');color:' + T.fg + '">' +
      '<b>' + esc(T.name) + '</b><div style="display:flex;gap:4px;margin-top:6px"><i style="width:18px;height:18px;border-radius:50%;background:' + T.acc + '"></i><i style="width:18px;height:18px;border-radius:50%;background:' + T.acc2 + '"></i><i style="width:18px;height:18px;border-radius:50%;background:' + T.ok + '"></i></div></div>';
    h += '</div>';
    const pick = (key, list) => '<div style="display:flex;gap:6px;flex-wrap:wrap;margin:4px 0 10px">' + list.map(([v, l]) => '<button data-' + key + '="' + v + '"' + (u[key] === v ? ' data-on="1" style="outline:2px solid var(--acc)"' : '') + '>' + l + '</button>').join('') + '</div>';
    h += '<p style="margin:12px 0 0;font-weight:700">Text size</p>' + pick('size', [['compact', 'Compact'], ['normal', 'Normal'], ['large', 'Large'], ['xl', 'Extra large']]);
    h += '<p style="margin:0;font-weight:700">Panel position</p>' + pick('pos', [['br', '↘ Bottom right'], ['bl', '↙ Bottom left'], ['tr', '↗ Top right'], ['tl', '↖ Top left']]);
    h += '<p style="margin:0;font-weight:700">Opacity <span id="nbl-opv">' + u.opacity + '%</span></p><input type="range" id="nbl-op" min="60" max="100" value="' + u.opacity + '" style="width:100%">';
    return h;
  }
  function wireLook(body) {
    const set = (k, v) => { CFG.ui[k] = v; applyLook(); saveCfg(); devOpenTab('Look'); };
    body.querySelectorAll('[data-th]').forEach((c) => { c.onclick = () => set('theme', c.dataset.th); });
    body.querySelectorAll('[data-size]').forEach((c) => { c.onclick = () => set('size', c.dataset.size); });
    body.querySelectorAll('[data-pos]').forEach((c) => { c.onclick = () => set('pos', c.dataset.pos); });
    const op = $('nbl-op'); op.oninput = () => { CFG.ui.opacity = +op.value; $('nbl-opv').textContent = op.value + '%'; applyLook(); }; op.onchange = () => saveCfg();
  }


  // ---- control panel with on-overlay toggles ----
  function syncPanel() {
    const box = $('noypi-bot-set');
    if (!box) return;
    for (const input of box.querySelectorAll('input[data-t]')) input.checked = !!CFG.toggles[input.dataset.t];
    const goalSel = $('noypi-bot-goal');
    if (goalSel) goalSel.value = CFG.goal;
  }
  function panel() {
    if ($('noypi-bot-panel')) return;
    const p = document.createElement('div');
    p.id = 'noypi-bot-panel';
    p.style.cssText = 'position:fixed;right:8px;bottom:8px;z-index:99999;background:#1c2a24ee;color:#e8f3ec;font:11px/1.5 monospace;padding:8px 10px;border-radius:10px;max-width:300px;box-shadow:0 2px 12px #0008';
    const checks = Object.keys(CFG.toggles).map((k) =>
      '<label style="display:flex;gap:4px;align-items:center;cursor:pointer"><input type="checkbox" data-t="' + k + '">' + k + '</label>').join('');
    const opts = (list, sel) => list.map((g) => '<option' + (g === sel ? ' selected' : '') + '>' + g + '</option>').join('');
    p.innerHTML =
      '<b style="cursor:pointer" id="noypi-bot-title">Noypi AutoPilot</b>' +
      '<span style="float:right;display:flex;gap:6px">' +
      '<button id="noypi-bot-gear" title="Setup">🧭</button>' +
      '<button id="noypi-bot-dev-b" title="Options">🛠</button>' +
      '<button id="noypi-bot-rep" title="Report">📋</button>' +
      '<button id="noypi-bot-toggle">Pause</button>' +
      '<button id="noypi-bot-min" title="Minimize">–</button></span>' +
      '<div id="noypi-bot-body">' +
      '<div id="noypi-bot-ms" style="color:#ffd37a"></div>' +
      '<div id="noypi-bot-stats" style="color:#9fd6b8"></div>' +
      '<div id="noypi-bot-alert" style="color:#9fd6b8;cursor:pointer">checking…</div>' +
      '<div id="noypi-bot-set" hidden style="margin:6px 0;border-top:1px solid #3a544a;padding-top:6px">' +
      '<div style="display:flex;gap:6px;margin-bottom:6px">' +
      '<select id="noypi-bot-preset" style="flex:1"><option value="">preset…</option>' + opts(Object.keys(PRESETS), '') + '</select>' +
      '<select id="noypi-bot-goal" style="flex:1">' + opts(Object.keys(GOALS), CFG.goal) + '</select></div>' +
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:2px 8px;font-size:10px">' + checks + '</div></div>' +
      '<pre id="noypi-bot-log" style="margin:6px 0 0;white-space:pre-wrap;max-height:110px;overflow:auto"></pre>' +
      '</div>';
    document.body.append(p);
    applyLook();
    // Drag from the title area; preserve the last position independently of QA.
    const posKey = 'noypi-bot-panel-position';
    const title = $('noypi-bot-title');
    title.style.touchAction = 'none';
    title.style.userSelect = 'none';
    title.style.webkitUserSelect = 'none';
    let panelDrag = null, suppressTitleClick = false;
    const applyPanelPosition = (left, top) => {
      const x=Math.max(0,Math.min(innerWidth-p.offsetWidth,left));
      const y=Math.max(0,Math.min(innerHeight-p.offsetHeight,top));
      p.style.setProperty('left',x+'px','important');
      p.style.setProperty('top',y+'px','important');
      p.style.setProperty('right','auto','important');
      p.style.setProperty('bottom','auto','important');
      return {left:x,top:y};
    };
    try {
      const saved=JSON.parse(localStorage.getItem(posKey)||'null');
      if(saved && Number.isFinite(saved.left) && Number.isFinite(saved.top))
        applyPanelPosition(saved.left,saved.top);
    } catch (_) {}
    title.addEventListener('pointerdown',e=>{
      if(e.pointerType==='mouse' && e.button!==0) return;
      const r=p.getBoundingClientRect();
      panelDrag={id:e.pointerId,x:e.clientX,y:e.clientY,left:r.left,top:r.top,moved:false};
      try { title.setPointerCapture(e.pointerId); } catch (_) {}
    });
    title.addEventListener('pointermove',e=>{
      if(!panelDrag || panelDrag.id!==e.pointerId) return;
      const dx=e.clientX-panelDrag.x,dy=e.clientY-panelDrag.y;
      if(!panelDrag.moved && Math.hypot(dx,dy)<6) return;
      panelDrag.moved=true; suppressTitleClick=true;
      applyPanelPosition(panelDrag.left+dx,panelDrag.top+dy);
    });
    const finishPanelDrag=e=>{
      if(!panelDrag || panelDrag.id!==e.pointerId) return;
      if(panelDrag.moved) {
        const r=p.getBoundingClientRect();
        try { localStorage.setItem(posKey,JSON.stringify({left:r.left,top:r.top})); } catch (_) {}
        setTimeout(()=>{suppressTitleClick=false;},0);
      }
      panelDrag=null;
    };
    title.addEventListener('pointerup',finishPanelDrag);
    title.addEventListener('pointercancel',finishPanelDrag);
    const setMin = (min) => {
      $('noypi-bot-body').hidden = min;
      $('noypi-bot-gear').style.display = min ? 'none' : '';
      $('noypi-bot-rep').style.display = min ? 'none' : '';
      $('noypi-bot-dev-b').style.display = min ? 'none' : '';
      $('noypi-bot-toggle').style.display = min ? 'none' : '';
      $('noypi-bot-min').textContent = min ? '+' : '–';
      try { localStorage.setItem('noypi-bot-min', min ? '1' : ''); } catch (e) {}
    };
    $('noypi-bot-min').onclick = () => setMin(!$('noypi-bot-body').hidden);
    $('noypi-bot-title').onclick = () => { if (suppressTitleClick) return; if ($('noypi-bot-body').hidden) setMin(false); };
    try { if (localStorage.getItem('noypi-bot-min')) setMin(true); } catch (e) {}
    $('noypi-bot-rep').onclick = () => showReport();
    $('noypi-bot-dev-b').onclick = () => showDev();
    $('noypi-bot-alert').onclick = () => showReport();
    $('noypi-bot-toggle').onclick = () => (timer ? api.stop() : api.start());
    $('noypi-bot-gear').onclick = () => { devTab = 'Setup'; if ($('noypi-bot-dev')) devOpenTab('Setup'); else showDev(); };
    $('noypi-bot-goal').onchange = (e) => api.goal(e.target.value);
    $('noypi-bot-preset').onchange = (e) => { if (e.target.value) { api.preset(e.target.value); e.target.value = ''; } };
    for (const input of p.querySelectorAll('input[data-t]'))
      input.onchange = (e) => api.set(e.target.dataset.t, e.target.checked);
    syncPanel();
  }


  const api = {
    start() { if (!timer) { lastProgress = Date.now(); timer = setInterval(tick, CFG.tickMs); note('started'); } const b = $('noypi-bot-toggle'); if (b) b.textContent = 'Pause'; },
    stop() { clearInterval(timer); timer = null; note('paused'); const b = $('noypi-bot-toggle'); if (b) b.textContent = 'Start'; },
    status() {
      const on = Object.entries(CFG.toggles).filter(([, v]) => v).map(([k]) => k);
      return { running: !!timer, milestone: msName, goal: CFG.goal, worth: worth(),
        fields: fieldsNow() + '/' + CFG.maxFields, modulesOn: on, snoozed: [...snoozed.keys()], log: log.slice(-12) };
    },
    goal(name) { if (name in GOALS) { CFG.goal = name; saveCfg(); syncPanel(); note('goal: ' + name); } else note('goals: ' + Object.keys(GOALS).join(', ')); return CFG.goal; },
    set(toggle, value) {
      if (!(toggle in CFG.toggles)) { note('modules: ' + Object.keys(CFG.toggles).join(', ')); return null; }
      CFG.toggles[toggle] = !!value;
      enforceHardRules();
      AVOID = buildAvoid();
      saveCfg(); syncPanel();
      note('module ' + toggle + ': ' + (CFG.toggles[toggle] ? 'on' : 'off') + (value && !CFG.toggles[toggle] ? ' (locked by safety rules)' : ''));
      return CFG.toggles;
    },
    preset(name) {
      const p = PRESETS[name];
      if (!p) { note('presets: ' + Object.keys(PRESETS).join(', ')); return null; }
      // a preset is the exact combination: everything not in its list goes off,
      // except essentials-paying, which only an explicit off entry disables
      for (const k of Object.keys(CFG.toggles)) CFG.toggles[k] = p.on.includes(k);
      if (!(p.off || []).includes('payEssentials')) CFG.toggles.payEssentials = true;
      if (!(p.off || []).includes('health')) CFG.toggles.health = true; // never leave the character sick
      CFG.goal = p.goal;
      enforceHardRules();
      msName = ''; // let milestones re-apply if they are on
      AVOID = buildAvoid();
      saveCfg(); syncPanel();
      note('preset: ' + name + ' (goal ' + p.goal + ')');
      return api.status();
    },
    report() { const s = reportText(); console.log(s); return s; },
    check() { return healthCheck(true); },
    dev: showDev,
    step() { tick(true); },
    showReport,
    resetReport() { R = freshReport(); R.worthStart = worth(); saveReport(); note('report reset'); },
    cfg: CFG,
  };
  window.NOYPI_BOT = api;


  // Initialize the control panel as soon as the page body exists.
  // Do not wait for optional game selectors: these can be delayed or renamed by SPA updates.
  // The tick loop independently waits for PAGE.GAME and a loaded character before taking action.
  let bootDone = false;
  const bootStartedAt = Date.now();
  const boot = setInterval(() => {
    if (bootDone) { clearInterval(boot); return; }
    if (document.body) {
      bootDone = true;
      clearInterval(boot);
      try {
        // first run ever: start as the all-in-one bot; after that, your panel choices
        let first = false;
        try { first = !localStorage.getItem('noypi-bot-cfg'); } catch (e) {}
        if (first) api.preset('allinone'); else loadCfg();
        loadReport();
        hookMap();
        // MapLibre may load after the userscript boot; keep trying until the game map is captured.
        let mapHookAttempts = 0;
        const mapHookRetry = setInterval(() => {
          hookMap();
          mapHookAttempts++;
          if (MAP || mapHookAttempts >= 120) clearInterval(mapHookRetry);
        }, 1000);
        panel();
        if (CFG.setupDone) api.start();
        else {
          devTab = 'Setup';
          showDev();
          note('setup: finish Setup, then tap Start');
          const b = $('noypi-bot-toggle');
          if (b) b.textContent = 'Start';
        }
        if (!PAGE.GAME) note('panel ready; waiting for game state');
      } catch (err) {
        console.error('[Noypi AutoPilot] startup failed:', err);
        try {
          const diagnostic = document.createElement('div');
          diagnostic.id = 'noypi-bot-startup-error';
          diagnostic.textContent = 'Noypi AutoPilot startup error: ' + (err && err.message ? err.message : String(err));
          diagnostic.style.cssText = 'position:fixed;right:8px;bottom:8px;z-index:100000;background:#7b2020;color:#fff;padding:10px;border-radius:8px;max-width:90vw;font:12px monospace';
          document.body.appendChild(diagnostic);
        } catch (displayErr) {}
      }
    } else if (Date.now() - bootStartedAt > 30000) {
      clearInterval(boot);
      console.error('[Noypi AutoPilot] startup timeout: document.body was not available');
    }
  }, 500);
})();