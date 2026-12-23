/* Leveled reader player. One shared file for every level site. */
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var B = null, REC = { books: {} };
  var steps = [], step = 0, pi = 0;
  var audio = null, audGen = 0, raf = 0;
  var TIMINGS = null, timingsPromise = null;
  var TIMINGS_BASE = 'https://mrjkorea.github.io/mrj-readers/timings/';
  var readGateUpdate = null;
  var qi = 0, answers = [], quizActive = false, quizHint = '';
  var reviewAttempt = null, reviewIdx = 0;
  var quizAudioGen = 0, quizAudioTimer = null;
  var sayLines = [], si = 0, sayScores = {}, rec = null, chunks = [];
  var BOOK_ID = String(window.BOOK_ID || '');
  var KEY = 'rdr:' + BOOK_ID + ':';
  var EARLY_READ_LEVELS = ['aa', 'A', 'B', 'C', 'D', 'E'];
  var LEVEL_ORDER = ['aa', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z', 'Z1', 'Z2'];
  var PRONOUNCE_SRC = 'https://mrjkorea.github.io/mrj-decodable-try/pronounce/grade-browser.js?v=dec20-20261016-cm510-hubert';
  var pronouncePromise = null;
  var cloudReady = false, cloudQueued = false, cloudStarted = false, cloudLoading = false;
  var cloudDirty = false, cloudWorking = false, cloudTimer = null, cloudRetry = null;
  var loadToken = 0, authEpoch = 0, cloudWaiters = [], viewScope = '';
  var coverSub = '';
  var lastCloudPack = null, lastPackAt = 0;
  var quizSubmitting = false;
  var PACK_FRESH_MS = 6 * 60 * 60 * 1000;

  /* ---------- storage and the one MRJ sign-in score book ---------- */
  function signedStudent() {
    try { return window.MRJ_AUTH && MRJ_AUTH.student ? String(MRJ_AUTH.student() || '').trim() : ''; } catch (e) { return ''; }
  }
  function studentScope() {
    return signedStudent().toLowerCase().replace(/\s+/g, ' ');
  }
  function localKey() {
    var sc = studentScope();
    return sc ? 'rdr:' + sc + ':' + BOOK_ID + ':p' : KEY + 'p';
  }
  function posKey() {
    var sc = studentScope();
    return sc ? 'rdr:' + sc + ':' + BOOK_ID + ':pos' : KEY + 'pos';
  }
  function local() { try { return JSON.parse(localStorage.getItem(localKey()) || '{}') || {}; } catch (e) { return {}; } }
  function saveLocal(o) { try { localStorage.setItem(localKey(), JSON.stringify(o)); } catch (e) {} }
  function boolMap(a) {
    var out = {};
    Object.keys(a || {}).forEach(function (k) { if (a[k]) out[k] = 1; });
    return out;
  }
  function mergeMapOr(a, b) {
    var out = boolMap(a);
    Object.keys(b || {}).forEach(function (k) { if (b[k]) out[k] = b[k]; });
    return out;
  }
  function mergeQuiz(a, b) {
    if (!a) return b;
    if (!b) return a;
    var aa = Array.isArray(a.attempts) ? a.attempts : (a.last ? [a.last] : []);
    var bb = Array.isArray(b.attempts) ? b.attempts : (b.last ? [b.last] : []);
    var seen = {}, all = [];
    aa.concat(bb).forEach(function (x) {
      if (!x) return;
      var key = [x.at || 0, x.n || 0, x.right || 0, x.total || 0,
        JSON.stringify(x.wrong || []), JSON.stringify(x.answers || [])].join('|');
      if (!seen[key]) { seen[key] = 1; all.push(x); }
    });
    all.sort(function (x, y) { return (x.at || 0) - (y.at || 0) || (x.n || 0) - (y.n || 0); });
    all = all.slice(0, 3);
    var out = Object.assign({}, b, a);
    if (all.length) {
      out.attempts = all;
      out.attemptsCount = all.length;
      out.last = all[all.length - 1];
      out.best = all.reduce(function (m, x) { return Math.max(m, Number(x.right) || 0); }, 0);
      out.perfect = all.some(function (x) { return !!x.perfect; });
    }
    return out;
  }
  function mergeBook(a, b) {
    a = a || {}; b = b || {};
    var as = Number(a.seen) || 0, bs = Number(b.seen) || 0;
    var newer = as >= bs ? a : b, older = as >= bs ? b : a;
    var out = Object.assign({}, older, newer);
    if (!newer.readWords && older.readWords) out.readWords = older.readWords;
    out.done = !!(a.done || b.done);
    out.done_listen = !!(a.done_listen || b.done_listen || a.heardAll || b.heardAll);
    out.heardAll = !!(a.heardAll || b.heardAll || out.done_listen);
    out.done_read = !!(a.done_read || b.done_read);
    out.done_song = !!(a.done_song || b.done_song);
    out.sayDone = !!(a.sayDone || b.sayDone);
    out.doneQuiz = !!(a.doneQuiz || b.doneQuiz);
    var heard = mergeMapOr(a.heard, b.heard);
    if (Object.keys(heard).length) out.heard = heard;
    var tapped = mergeMapOr(mergeMapOr(a.readTapped, b.readTapped), mergeMapOr(a.readWords, b.readWords));
    if (Object.keys(tapped).length) out.readTapped = tapped;
    var sa = {}, keysSa = {};
    Object.keys(a.sayAttempts || {}).forEach(function (k) { keysSa[k] = 1; });
    Object.keys(b.sayAttempts || {}).forEach(function (k) { keysSa[k] = 1; });
    Object.keys(keysSa).forEach(function (k) { sa[k] = Math.max(Number((a.sayAttempts || {})[k]) || 0, Number((b.sayAttempts || {})[k]) || 0); });
    if (Object.keys(sa).length) out.sayAttempts = sa;
    var ss = {}, keysSs = {};
    Object.keys(a.sayScores || {}).forEach(function (k) { keysSs[k] = 1; });
    Object.keys(b.sayScores || {}).forEach(function (k) { keysSs[k] = 1; });
    Object.keys(keysSs).forEach(function (k) { ss[k] = Math.max(Number((a.sayScores || {})[k]) || 0, Number((b.sayScores || {})[k]) || 0); });
    if (Object.keys(ss).length) out.sayScores = ss;
    var words = mergeMapOr(a.readWords, b.readWords);
    if (Object.keys(words).length) out.readWords = words;
    if (a.quiz || b.quiz) out.quiz = mergeQuiz(a.quiz, b.quiz);
    var pa = a.pos, pb = b.pos;
    if (pa && pb) out.pos = (Number(pa.at) || 0) >= (Number(pb.at) || 0) ? pa : pb;
    else if (pa || pb) out.pos = pa || pb;
    out.seen = Math.max(as, bs);
    out.doneQuiz = !!(out.doneQuiz || quizCompleteState(out));
    if (out.doneQuiz) out.done = true;
    else if (out.quiz && ((out.quiz.attempts && out.quiz.attempts.length) || out.quiz.last)) out.done = false;
    return out;
  }
  function quizCompleteState(x) {
    if (!x) return false;
    if (x.doneQuiz) return true;
    var qz = x.quiz || {};
    if (qz.perfect) return true;
    var n = Array.isArray(qz.attempts) ? qz.attempts.length : (Number(qz.attemptsCount) || 0);
    return n >= 3;
  }
  function bookComplete(x) {
    if (!x) return false;
    if (quizCompleteState(x)) return true;
    if (x.quiz && ((x.quiz.attempts && x.quiz.attempts.length) || x.quiz.last)) return false;
    return !!x.done;
  }
  function packFresh() {
    return !!(lastCloudPack && lastPackAt && (Date.now() - lastPackAt) < PACK_FRESH_MS);
  }
  function rememberPack(pack) {
    lastCloudPack = pack || lastCloudPack;
    lastPackAt = Date.now();
  }
  function mergeBooks(a, b) {
    a = a || {}; b = b || {};
    var out = {}, keys = {};
    Object.keys(a).forEach(function (k) { keys[k] = 1; });
    Object.keys(b).forEach(function (k) { keys[k] = 1; });
    Object.keys(keys).sort().forEach(function (k) { out[k] = mergeBook(a[k], b[k]); });
    return out;
  }
  function updateOpenButton() {
    var btn = document.getElementById('open');
    if (!btn) return;
    btn.disabled = false;
    btn.textContent = 'Open the book ▶';
    if (!B) return;
    var p = document.querySelector('.bcover p');
    if (p) {
      var b = bookState();
      if (bookComplete(b)) p.textContent = 'Finished · quiz ' + (b.quiz && b.quiz.last ? b.quiz.last.right + '/' + b.quiz.last.total : '—');
      else if (coverSub) p.textContent = coverSub;
    }
  }
  function flushCloudWaiters() {
    var w = cloudWaiters; cloudWaiters = [];
    w.forEach(function (fn) { try { fn(); } catch (e) {} });
  }
  function refreshOpenView() {
    updateOpenButton();
    if (!B || !steps.length) return;
    var main = document.getElementById('main');
    var cover = document.getElementById('cover');
    if (!main || main.classList.contains('hidden')) {
      if (cover) cover.classList.remove('hidden');
      updateOpenButton();
      maybeAutoHowTo();
      return;
    }
    if (viewScope !== studentScope()) {
      main.classList.add('hidden');
      if (cover) cover.classList.remove('hidden');
      step = 0; pi = 0; si = 0; viewScope = studentScope();
      updateOpenButton();
      maybeAutoHowTo();
      return;
    }
    paintTabs();
  }
  function finishCloudLoad(tok) {
    if (tok !== loadToken) return;
    cloudLoading = false; cloudReady = true; cloudStarted = true;
    updateOpenButton();
    if (cloudDirty || cloudQueued) { cloudQueued = false; scheduleCloud(0); }
    flushCloudWaiters();
    refreshOpenView();
  }
  function loadCloudProgress(done) {
    if (done) cloudWaiters.push(done);
    if (cloudLoading) return;
    if (cloudReady && cloudStarted) { flushCloudWaiters(); return; }
    cloudStarted = true; cloudLoading = true; cloudReady = false;
    updateOpenButton();
    var tok = ++loadToken;
    if (!window.MRJ_AUTH || typeof MRJ_AUTH.loadPack !== 'function' || !signedStudent()) {
      finishCloudLoad(tok);
      return;
    }
    MRJ_AUTH.loadPack('readers').then(function (r) {
      if (tok !== loadToken) return;
      if (r && r.ok) {
        var cloud = {};
        if (r.progress_json) { try { cloud = JSON.parse(r.progress_json) || {}; } catch (e) { cloud = {}; } }
        var localBooks = REC.books || {};
        var mergedBooks = mergeBooks(localBooks, cloud.books || {});
        REC = Object.assign({}, cloud, REC, { books: mergedBooks });
        if (cloud.howtoSeen || REC.howtoSeen) REC.howtoSeen = 1;
        saveLocal(REC);
        rememberPack(REC);
        var differs = JSON.stringify(mergedBooks) !== JSON.stringify(cloud.books || {});
        if (differs) { cloudDirty = true; }
        finishCloudLoad(tok);
      } else {
        if (signedStudent()) { cloudDirty = true; cloudQueued = true; }
        finishCloudLoad(tok);
      }
    }).catch(function () {
      if (tok !== loadToken) return;
      if (signedStudent()) { cloudDirty = true; cloudQueued = true; }
      finishCloudLoad(tok);
    });
  }
  function scheduleCloud(ms) {
    if (cloudTimer) clearTimeout(cloudTimer);
    cloudTimer = setTimeout(function () { cloudTimer = null; flushCloud(); }, ms == null ? 500 : ms);
  }
  function cloudPush(immediate) {
    cloudDirty = true;
    if (!cloudReady || cloudLoading) { cloudQueued = true; return; }
    if (!window.MRJ_AUTH || typeof MRJ_AUTH.savePack !== 'function' || !signedStudent()) return;
    if (immediate) {
      if (cloudTimer) { clearTimeout(cloudTimer); cloudTimer = null; }
      scheduleCloud(0);
    } else if (!cloudTimer) {
      scheduleCloud(700);
    }
  }
  function flushCloud() {
    if (cloudWorking || !cloudDirty) return;
    if (!cloudReady || !window.MRJ_AUTH || typeof MRJ_AUTH.loadPack !== 'function' || typeof MRJ_AUTH.savePack !== 'function' || !signedStudent()) return;
    cloudWorking = true; cloudDirty = false;
    var epoch = authEpoch;
    function again(retry) {
      cloudWorking = false;
      if (epoch !== authEpoch) return;
      if (cloudDirty) scheduleCloud(retry ? 4000 : 250);
    }
    function saveMerged(cloud) {
      cloud = cloud || {};
      var mergedBooks = mergeBooks(REC.books || {}, cloud.books || {});
      REC = Object.assign({}, cloud, REC, { books: mergedBooks });
      if (cloud.howtoSeen || REC.howtoSeen) REC.howtoSeen = 1;
      saveLocal(REC);
      rememberPack(REC);
      return MRJ_AUTH.savePack('readers', JSON.stringify(REC)).then(function (s) {
        if (epoch !== authEpoch) return;
        if (s && s.ok) { again(false); }
        else { cloudDirty = true; again(true); }
      });
    }
    function loadThenSave() {
      return MRJ_AUTH.loadPack('readers').then(function (r) {
        if (epoch !== authEpoch) return;
        if (!r || !r.ok) {
          if (!r || (r.error !== 'bad_token' && r.error !== 'stale_session')) cloudDirty = true;
          again(!!cloudDirty); return;
        }
        var cloud = {};
        if (r.progress_json) { try { cloud = JSON.parse(r.progress_json) || {}; } catch (e) { cloud = {}; } }
        rememberPack(cloud);
        return saveMerged(cloud);
      });
    }
    var job = packFresh() ? saveMerged(lastCloudPack) : loadThenSave();
    Promise.resolve(job).catch(function () {
      if (epoch !== authEpoch) return;
      cloudDirty = true; again(true);
    });
  }
  var lastAuthStudent = '';
  function authTick() {
    var s = studentScope();
    if (s === lastAuthStudent) return;
    lastAuthStudent = s;
    authEpoch++;
    loadToken++;
    if (cloudTimer) { clearTimeout(cloudTimer); cloudTimer = null; }
    if (cloudRetry) { clearTimeout(cloudRetry); cloudRetry = null; }
    cloudWorking = false; cloudStarted = false; cloudLoading = false; cloudReady = false;
    cloudDirty = false; cloudQueued = false; cloudWaiters = [];
    lastCloudPack = null; lastPackAt = 0;
    var l = local();
    REC = { books: (l && l.books) || {}, howtoSeen: l && l.howtoSeen };
    updateOpenButton();
    loadCloudProgress();
    maybeAutoHowTo();
  }
  function bookState() { return (REC.books && REC.books[B.id]) || {}; }
  function rawBookState() { return (REC.books && REC.books[B.id]) || {}; }
  function setState(patch) {
    REC.books = REC.books || {};
    REC.books[B.id] = Object.assign({}, REC.books[B.id] || {}, patch, { seen: Date.now() });
    saveLocal(REC);
    var critical = !!(patch.done || patch.done_listen || patch.done_read || patch.done_song || patch.sayDone || patch.heardAll || patch.doneQuiz);
    cloudPush(critical);
    return REC.books[B.id];
  }
  function onOnline() {
    if (!cloudReady && signedStudent()) loadCloudProgress();
    else if (cloudDirty) { cloudQueued = false; flushCloud(); }
  }
  window.addEventListener('online', onOnline);
  document.addEventListener('mrj-auth-ready', function () {
    var s = studentScope();
    if (s !== lastAuthStudent) authTick();
    else maybeAutoHowTo();
  });
  function flushHidden() {
    if (cloudDirty && cloudReady && signedStudent()) {
      if (cloudTimer) { clearTimeout(cloudTimer); cloudTimer = null; }
      flushCloud();
    }
  }
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') flushHidden(); });
  window.addEventListener('pagehide', flushHidden);
  function scorePost(item, right, total, extra) {
    if (!B) return;
    if (!window.MRJ_SCORES || typeof MRJ_SCORES.post !== 'function') return;
    extra = extra || {};
    var meta = Object.assign({
      book_id: B.id, book_key: B.id, level: B.level, title: B.title || ''
    }, extra.metadata || {});
    var opts = {
      student: signedStudent(),
      program: 'readers',
      appName: 'MRJ Leveled Readers',
      source: 'readers',
      bookTitle: B.title || B.id,
      itemId: B.id + ':' + item,
      itemType: extra.itemType || 'section',
      completed: extra.completed !== false,
      scoreValue: Number(right),
      scoreMax: Number(total),
      metadata: meta
    };
    if (extra.attemptIndex) opts.attemptIndex = Number(extra.attemptIndex);
    if (extra.durationSeconds != null) opts.durationSeconds = Number(extra.durationSeconds);
    try { MRJ_SCORES.post(opts); } catch (e) {}
  }

  /* ---------- helpers ---------- */
  function el(tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function asset(p) { return 'assets/' + p; }
  function clearHighlight() {
    var ws = document.querySelectorAll('.text .w');
    for (var k = 0; k < ws.length; k++) ws[k].classList.remove('now');
  }
  function stopAudio() {
    quizAudioGen++;
    if (quizAudioTimer) { clearTimeout(quizAudioTimer); quizAudioTimer = null; }
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    if (audio) { try { audio.pause(); } catch (e) {} audio.onended = null; audio.ontimeupdate = null; audio.onloadedmetadata = null; audio.onerror = null; audio = null; }
    var pl = document.querySelectorAll('.qreview .rq.playing, .rvnav button.playing');
    for (var z = 0; z < pl.length; z++) pl[z].classList.remove('playing');
    clearHighlight();
  }
  function speak(txt) {
    try {
      if (!window.speechSynthesis) return;
      speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(txt);
      u.lang = 'en-US'; u.rate = 0.85;
      speechSynthesis.speak(u);
    } catch (e) {}
  }
  /* baked word audio, one shared bank for every book; device voice if it is missing */
  var WORD_BASE = 'https://mrjkorea.github.io/mrj-readers/words/';
  function slug(w) {
    return (w || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  }
  function sayWord(txt) {
    var s = slug(txt);
    if (!s) return speak(txt);
    stopAudio();
    var a = new Audio(WORD_BASE + s + '.mp3');
    audio = a;
    a.onerror = function () { audio = null; speak(txt); };
    a.play().catch(function () { audio = null; speak(txt); });
  }

  /* ---------- headings and plain picture captions ---------- */
  function headingLines(pg) {
    if (!pg) return [];
    if (Array.isArray(pg.hs) && pg.hs.length) return pg.hs.filter(function (x) { return (x || '').trim(); });
    return pg.h ? [pg.h] : [];
  }
  function captionLines(pg) {
    if (!pg || !pg.c) return [];
    var a = Array.isArray(pg.c) ? pg.c : [pg.c];
    return a.filter(function (x) { return (x || '').trim(); });
  }
  function fillHead(host, pg) {
    if (!host) return;
    host.innerHTML = '';
    var lines = headingLines(pg);
    if (!lines.length) { host.classList.add('hidden'); return; }
    host.classList.remove('hidden');
    lines.forEach(function (t) {
      var d = el('div', 'hline', t);
      host.appendChild(d);
    });
  }
  function fillCap(host, pg) {
    if (!host) return;
    host.innerHTML = '';
    var lines = captionLines(pg);
    if (!lines.length) { host.classList.add('hidden'); return; }
    host.classList.remove('hidden');
    lines.forEach(function (t) { host.appendChild(el('div', 'cap-line', t)); });
  }
  /* ---------- word rendering and dynamic text size ---------- */
  function tokens(t) { return (t || '').match(/[A-Za-z0-9'’\-]+|[^A-Za-z0-9'’\-\s]+|\s+/g) || []; }
  function renderText(host, text, page, mode) {
    host.innerHTML = '';
    var tin = el('div', 'tin');
    host.appendChild(tin);
    var toks = tokens(text), wi = 0;
    var rd = bookState().readWords || {};
    var tp = bookState().readTapped || {};
    toks.forEach(function (t) {
      if (/^[A-Za-z0-9]/.test(t)) {
        var s = el('span', 'w', t);
        s.dataset.i = wi;
        s.dataset.w = t.replace(/[^A-Za-z0-9'’\-]/g, '');
        if (rd[page + ':' + wi] || tp[page + ':' + wi]) s.classList.add('hl');
        if (mode === 'read') {
          var holdTimer = 0, didHold = false, downX = 0, downY = 0, speakTimer = 0;
          function cancelHold() {
            if (holdTimer) { clearTimeout(holdTimer); holdTimer = 0; }
          }
          s.addEventListener('pointerdown', function (e) {
            if (e.button != null && e.button !== 0) return;
            cancelHold();
            didHold = false;
            downX = e.clientX; downY = e.clientY;
            try { if (s.setPointerCapture) s.setPointerCapture(e.pointerId); } catch (err) {}
            holdTimer = setTimeout(function () {
              holdTimer = 0;
              didHold = true;
              s.classList.add('speaking');
              if (speakTimer) clearTimeout(speakTimer);
              speakTimer = setTimeout(function () { s.classList.remove('speaking'); }, 600);
              sayWord(s.dataset.w);
            }, 420);
          });
          s.addEventListener('pointermove', function (e) {
            if (holdTimer && (Math.abs(e.clientX - downX) > 10 || Math.abs(e.clientY - downY) > 10)) cancelHold();
          });
          s.addEventListener('pointerup', function () {
            cancelHold();
            if (didHold) setTimeout(function () { didHold = false; }, 120);
          });
          s.addEventListener('pointercancel', function () { cancelHold(); didHold = false; });
          s.addEventListener('pointerleave', function () { cancelHold(); });
          s.addEventListener('contextmenu', function (e) { e.preventDefault(); });
          s.addEventListener('click', function (e) {
            e.stopPropagation();
            if (didHold) return;
            toggleReadWord(page, +s.dataset.i);
            if (readGateUpdate) readGateUpdate();
          });
        }
        wi++;
        tin.appendChild(s);
      } else tin.appendChild(document.createTextNode(t));
    });
    return wi;
  }
  /* Largest text size that still fits the text box on this page. */
  function fitText(host) {
    if (!host) return;
    var tin = host.querySelector('.tin');
    if (!tin) return;
    var avail = Math.max(60, host.clientHeight - 20);
    var max = window.innerWidth < 600 ? 42 : Math.max(58, Math.min(96, Math.round(window.innerWidth / 22)));
    var min = 15;
    var lo = min, hi = max, best = min;
    function fits(sz) {
      host.style.fontSize = sz + 'px';
      return tin.getBoundingClientRect().height <= avail;
    }
    host.style.overflowY = 'hidden';
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      if (fits(mid)) { best = mid; lo = mid + 1; } else hi = mid - 1;
    }
    host.style.fontSize = best + 'px';
    if (!fits(best)) host.style.overflowY = 'auto';
  }
  function toggleReadWord(page, i) {
    var st = bookState();
    var rd = Object.assign({}, st.readWords || {});
    var tapped = Object.assign({}, st.readTapped || {});
    var k = page + ':' + i;
    var on = !rd[k];
    if (on) rd[k] = 1; else delete rd[k];
    tapped[k] = 1;
    setState({ readWords: rd, readTapped: tapped });
    var s = $('.text .w[data-i="' + i + '"]');
    if (s) s.classList.toggle('hl', on);
  }
  function allTapped(page) {
    var ws = document.querySelectorAll('.text .w');
    if (!ws.length) return true;
    var bs = bookState();
    var rd = bs.readWords || {}, tp = bs.readTapped || {};
    for (var i = 0; i < ws.length; i++) {
      var k = page + ':' + i;
      if (!rd[k] && !tp[k]) return false;
    }
    return true;
  }
  function highlight(i) {
    var ws = document.querySelectorAll('.text .w');
    for (var k = 0; k < ws.length; k++) ws[k].classList.toggle('now', +ws[k].dataset.i === i);
  }

  /* ---------- page clip (animated picture) ---------- */
  function addClip(media, n) {
    if (!media) return;
    var pad = (n < 10 ? '0' : '') + n;
    var remote = 'https://mrj-videos.b-cdn.net/reader-clips/' + encodeURIComponent(B.level || '') + '/' + encodeURIComponent(B.id) + '_p' + pad + '.mp4';
    var names = [asset('p' + pad + '.mp4'), remote, asset('p' + n + '.mp4')];
    var img = media.querySelector('img');
    var poster = (img && img.getAttribute('src')) || asset('p' + n + '.jpg');
    var v = document.createElement('video');
    v.className = 'clipvideo';
    v.muted = true; v.loop = true; v.playsInline = true; v.preload = 'none';
    v.setAttribute('muted', '');
    v.setAttribute('loop', '');
    v.setAttribute('playsinline', '');
    v.setAttribute('preload', 'none');
    v.poster = poster;
    var b = el('button', 'clipbtn', '\u25B6 Watch it move');
    var nameIdx = 0, started = false, failed = false;
    function hideClip() {
      failed = true;
      try { v.pause(); } catch (e) {}
      v.removeAttribute('src');
      try { v.load(); } catch (e2) {}
      if (v.parentNode) v.parentNode.removeChild(v);
      if (b.parentNode) b.parentNode.removeChild(b);
    }
    function tryPlay() {
      var pr = v.play();
      if (pr && pr.catch) pr.catch(function () {});
    }
    function startClip() {
      if (failed || started) return;
      started = true;
      v.src = names[nameIdx];
      v.classList.add('on');
      b.classList.add('gone');
      tryPlay();
    }
    v.onerror = function () {
      if (failed) return;
      nameIdx++;
      if (nameIdx < names.length) {
        v.src = names[nameIdx];
        tryPlay();
        return;
      }
      hideClip();
    };
    v.onloadeddata = function () {
      if (failed) return;
      v.classList.add('on');
      b.classList.add('gone');
      tryPlay();
    };
    b.onclick = startClip;
    media.appendChild(v);
    media.appendChild(b);
  }

  function loadTimings() {
    if (timingsPromise) return timingsPromise;
    timingsPromise = fetch(TIMINGS_BASE + encodeURIComponent(window.BOOK_ID || '') + '.json?v=20261216')
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { TIMINGS = j; return j; })
      .catch(function () { return null; });
    return timingsPromise;
  }

  /* ---------- steps ---------- */
  function buildSteps() {
    steps = ['listen', 'read'];
    if (B.skills && B.skills.song) steps.push('song');
    if (B.skills && B.skills.say) steps.push('say');
    steps.push('quiz');
  }
  var STEP_NAMES = { listen: 'Listen', read: 'Read', song: 'Song', say: 'Say it', quiz: 'Quiz' };
  function tabLabel(s) {
    return (steps.indexOf(s) + 1) + ' ' + STEP_NAMES[s];
  }
  function isStepDone(s) {
    var x = st();
    if (bookComplete(x)) return true;
    if (s === 'listen') return !!(x.done_listen || x.heardAll);
    if (s === 'read') return !!x.done_read;
    if (s === 'song') return !!x.done_song;
    if (s === 'say') return !!x.sayDone;
    if (s === 'quiz') return quizCompleteState(x);
    return false;
  }
  function paintTabs() {
    var host = $('#tabs'); host.innerHTML = '';
    steps.forEach(function (s) {
      var done = isStepDone(s);
      var b = el('button', 'tab-' + s + (s === steps[step] ? ' on' : '') + (done ? ' done' : ''), (done ? '✓ ' : '') + tabLabel(s));
      b.dataset.step = s;
      var i = steps.indexOf(s);
      if (i > step && !unlockedTo(i)) b.disabled = true;
      b.onclick = function () { go(i); };
      host.appendChild(b);
    });
  }
  function savePos() {
    var pos = { s: steps[step], p: pi, si: si, at: Date.now() };
    REC.books = REC.books || {};
    REC.books[B.id] = Object.assign({}, REC.books[B.id] || {}, { pos: pos, seen: Date.now() });
    saveLocal(REC);
    try { localStorage.setItem(posKey(), JSON.stringify(pos)); } catch (e) {}
    cloudPush(false);
  }
  function readPos() {
    var b = bookState();
    if (b && b.pos && b.pos.s) return b.pos;
    try {
      var p = JSON.parse(localStorage.getItem(posKey()) || '{}');
      if (p && p.s) return p;
    } catch (e) {}
    if (!studentScope()) {
      try {
        var leg = JSON.parse(localStorage.getItem(KEY + 'pos') || '{}');
        if (leg && leg.s) return leg;
      } catch (e) {}
    }
    return {};
  }
  function levelIndex(lv) { return LEVEL_ORDER.indexOf(String(lv == null ? '' : lv)); }
  function flexStart() { return !!(B && levelIndex(B.level) >= levelIndex('K')); }
  function startSpot() {
    var pos = readPos();
    if (bookComplete(st())) {
      var q0 = steps.indexOf('quiz');
      return { step: q0 > -1 ? q0 : 0, page: 0, si: 0 };
    }
    var lastDone = -1;
    for (var j = 0; j < steps.length; j++) { if (isStepDone(steps[j])) lastDone = j; }
    if (flexStart() && pos && pos.s) {
      var idx = steps.indexOf(pos.s);
      if (idx > lastDone && idx > -1 && unlockedTo(idx)) {
        if (pos.s === 'say') return { step: idx, page: 0, si: Math.max(0, Number(pos.si) || 0) };
        var pp = 0;
        if (pos.s === 'listen' || pos.s === 'read' || pos.s === 'song') pp = Number(pos.p) || 0;
        pp = Math.max(0, Math.min(B.pages.length - 1, pp));
        return { step: idx, page: pp, si: 0 };
      }
    }
    var target = lastDone + 1;
    if (target >= steps.length) {
      var q1 = steps.indexOf('quiz');
      return { step: q1 > -1 ? q1 : 0, page: 0, si: 0 };
    }
    var s = steps[target];
    if (s === 'say') return { step: target, page: 0, si: pos.s === s ? Math.max(0, Number(pos.si) || 0) : 0 };
    var p = 0;
    if ((s === 'listen' || s === 'read' || s === 'song') && pos.s === s) p = Number(pos.p) || 0;
    p = Math.max(0, Math.min(B.pages.length - 1, p));
    return { step: target, page: p, si: 0 };
  }
  function unlockedTo(i) {
    if (i < 0 || i >= steps.length) return false;
    if (i <= step) return true;
    if (i === 0) return true;
    var s = steps[i];
    if ((s === 'listen' || s === 'read') && flexStart()) return true;
    if (s === 'read') return isStepDone('listen');
    return isStepDone(steps[i - 1]);
  }
  function st() { return bookState(); }

  function go(i, page) {
    stopAudio();
    step = i; pi = Math.max(0, Number(page) || 0); paintTabs();
    if (steps[step] === 'quiz') return enterQuizStep();
    renderStep();
  }

  /* ---------- listen ---------- */
  function renderListen() {
    var pg = B.pages[pi];
    var c = el('div', 'card step-listen');
    c.innerHTML = '<div class="media"><img alt=""></div>' +
      '<div class="h"></div><div class="cap hidden"></div><div class="text"></div>' +
      '<div class="bar"><button class="b" id="prev">◀</button><div class="sp"></div>' +
      '<span class="hint" id="cnt"></span><div class="sp"></div>' +
      '<button class="b listen-again" id="again">🔊 Listen again</button>' +
      '<button class="b primary" id="next" disabled>Next ▶</button></div>';
    $('#stage').innerHTML = ''; $('#stage').appendChild(c);
    $('img', c).src = asset('p' + (pi + 1) + '.jpg');
    fillHead($('.h', c), pg);
    fillCap($('.cap', c), pg);
    renderText($('.text', c), pg.t, pi, 'listen');
    fitText($('.text', c));
    savePos();
    $('#cnt', c).textContent = (pi + 1) + ' / ' + B.pages.length;
    $('#prev', c).onclick = function () { if (pi > 0) { pi--; renderListen(); } };
    var nb = $('#next', c);
    var known = isStepDone('listen');
    var heardPage = !!(st().heard && st().heard[pi]);
    if (pi === B.pages.length - 1) nb.textContent = 'Finish ▶';
    nb.disabled = !(known || heardPage);
    nb.onclick = function () { if (pi < B.pages.length - 1) { pi++; renderListen(); } else endPages('listen'); };
    var played = false;
    function heard() {
      played = true;
      nb.disabled = false;
      if (pi === B.pages.length - 1) nb.textContent = 'Finish ▶';
      var heardMap = Object.assign({}, st().heard || {});
      heardMap[pi] = 1; setState({ heard: heardMap });
    }
    function playNow() {
      stopAudio();
      nb.disabled = !(played || known || heardPage);
      var hint = $('#cnt', c);
      if (hint) hint.textContent = (pi + 1) + ' / ' + B.pages.length;
      playPageAudio(pi, heard, function () {
        nb.disabled = !(played || known || heardPage);
        if (hint) hint.textContent = 'Tap Listen to try again';
      });
    }
    $('#again', c).onclick = playNow;
    playNow();
  }
  function playPageAudio(p, onend, onfail) {
    stopAudio();
    var gen = ++audGen;
    var a = new Audio(asset('p' + (p + 1) + '.mp3'));
    audio = a;
    var pg = B.pages[p];
    var ws = document.querySelectorAll('.text .w');
    var n = ws.length;
    var finished = false;
    loadTimings();
    function startsForPage() {
      if (pg.w && pg.w.length) {
        return (typeof pg.w[0] === 'number') ? pg.w : pg.w.map(function (x) { return x && x.length ? x[0] : 0; });
      }
      if (TIMINGS && TIMINGS.p && TIMINGS.p[p]) return TIMINGS.p[p];
      return null;
    }
    function pageCut() {
      if (TIMINGS && TIMINGS.c && TIMINGS.c[p] != null) return Number(TIMINGS.c[p]);
      if (pg.cut != null) return Number(pg.cut);
      return null;
    }
    function finishPage() {
      if (finished) return;
      finished = true;
      clearHighlight();
      onend && onend();
    }
    function apply() {
      if (gen !== audGen || audio !== a) return;
      var t = a.currentTime || 0;
      var cut = pageCut();
      if (cut != null && t >= cut) {
        try { a.pause(); } catch (e) {}
        finishPage();
        return;
      }
      var idx = 0;
      var starts = startsForPage();
      if (starts && starts.length) {
        var i = 0;
        for (var k = 0; k < starts.length; k++) { if (t + 0.06 >= starts[k]) i = k; else break; }
        idx = Math.min(n ? n - 1 : starts.length - 1, i);
      } else if (n) {
        var d = a.duration;
        if (d && isFinite(d) && d > 0) {
          idx = Math.min(n - 1, Math.max(0, Math.floor((t / d) * n)));
        }
      }
      highlight(idx);
    }
    function tick() {
      if (gen !== audGen || audio !== a) return;
      apply();
      if (!finished && !a.paused && !a.ended) raf = requestAnimationFrame(tick);
    }
    a.ontimeupdate = apply;
    a.onloadedmetadata = apply;
    a.onended = function () {
      if (gen !== audGen) return;
      finishPage();
    };
    function failPlay() {
      if (gen !== audGen || finished) return;
      finished = true;
      clearHighlight();
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      onfail && onfail();
    }
    a.onerror = failPlay;
    apply();
    raf = requestAnimationFrame(tick);
    var pr = a.play();
    if (pr && pr.catch) pr.catch(function () {
      failPlay();
    });
  }

  /* ---------- read ---------- */
  function earlyReadGate() { return EARLY_READ_LEVELS.indexOf(B.level) > -1; }
  function renderRead() {
    var pg = B.pages[pi];
    var gateOn = earlyReadGate();
    var c = el('div', 'card step-read');
    c.innerHTML = '<div class="media"><img alt=""></div>' +
      '<div class="h"></div><div class="cap hidden"></div><div class="text"></div>' +
      '<div class="bar"><button class="b" id="prev">◀</button><div class="sp"></div>' +
      '<span class="hint" id="cnt"></span><div class="sp"></div>' +
      '<button class="b primary" id="next">Next ▶</button></div>' +
      (gateOn ? '<div class="gate" id="gate">Tap every word.</div>' : '');
    $('#stage').innerHTML = ''; $('#stage').appendChild(c);
    $('img', c).src = asset('p' + (pi + 1) + '.jpg');
    addClip($('.media', c), pi + 1);
    fillHead($('.h', c), pg);
    fillCap($('.cap', c), pg);
    renderText($('.text', c), pg.t, pi, 'read');
    fitText($('.text', c));
    savePos();
    $('#cnt', c).textContent = (pi + 1) + ' / ' + B.pages.length;
    $('#prev', c).onclick = function () { if (pi > 0) { pi--; renderRead(); } };
    var nb = $('#next', c), gate = $('#gate', c);
    if (pi === B.pages.length - 1) nb.textContent = 'Finish ▶';
    nb.onclick = function () { if (pi < B.pages.length - 1) { pi++; renderRead(); } else endPages('read'); };
    if (gateOn) {
      readGateUpdate = function () {
        var done = allTapped(pi);
        nb.disabled = !done;
        if (gate) gate.textContent = done ? 'All words tapped!' : 'Tap every word.';
      };
      readGateUpdate();
    } else {
      readGateUpdate = null;
      nb.disabled = false;
    }
  }

  /* ---------- song ---------- */
  function renderSong() {
    var pg = B.pages[pi];
    var c = el('div', 'card step-song');
    c.innerHTML = '<div class="media"><img alt=""></div>' +
      '<div class="h hidden"></div><div class="cap hidden"></div><div class="text"></div>' +
      '<div class="bar"><button class="b" id="play">🔊 Sing it again</button><div class="sp"></div>' +
      '<button class="b primary" id="next">Next ▶</button></div>';
    $('#stage').innerHTML = ''; $('#stage').appendChild(c);
    $('img', c).src = asset('p' + (pi + 1) + '.jpg');
    fillHead($('.h', c), pg);
    fillCap($('.cap', c), pg);
    renderText($('.text', c), pg.t, pi, 'song');
    fitText($('.text', c));
    savePos();
    var play = function () {
      stopAudio();
      var a = new Audio(asset('p' + (pi + 1) + '-song.mp3')); audio = a;
      a.play().catch(function () {});
    };
    $('#play', c).onclick = play;
    $('#next', c).onclick = function () { if (pi < B.pages.length - 1) { pi++; renderSong(); play(); } else endPages('song'); };
    play();
  }

  /* ---------- say it (levels aa to E) ---------- */
  function renderSay() {
    if (!sayLines.length) sayLines = B.pages.map(function (p) { return p.t; }).filter(function (t) { return (t || '').trim(); });
    if (si >= sayLines.length) return finishSay();
    savePos();
    var line = sayLines[si];
    var c = el('div', 'card step-say');
    c.innerHTML = '<div class="hint">Say it · ' + (si + 1) + ' of ' + sayLines.length + '</div>' +
      '<div class="sayline"></div>' +
      '<button class="mic" id="mic">🎙️</button>' +
      '<div class="score" id="sc"></div>' +
      '<div class="chiprow" id="chips"></div>' +
      '<div class="center"><button class="b" id="again">🔊 Hear it</button> ' +
      '<button class="b" id="skip">Skip</button></div>' +
      '<div class="bar" style="padding:14px 0 0"><div class="sp"></div>' +
      '<button class="b primary" id="next" disabled>Next ▶</button></div>';
    $('#stage').innerHTML = ''; $('#stage').appendChild(c);
    $('.sayline', c).textContent = line;
    $('#again', c).onclick = function () { stopAudio(); var a = new Audio(asset('p' + (si + 1) + '.mp3')); audio = a; a.play().catch(function () {}); };
    $('#skip', c).onclick = function () { $('#next', c).disabled = false; $('#next', c).textContent = 'Next ▶'; };
    $('#next', c).onclick = function () { si++; renderSay(); };
    $('#mic', c).onclick = function () { record(line, c); };
    if (sayScores[si] != null) { $('#sc', c).textContent = sayScores[si] + '%'; $('#next', c).disabled = false; }
    preloadPronounce();
  }
  function record(line, c) {
    var mic = $('#mic', c), sc = $('#sc', c);
    stopAudio();
    mic.disabled = true; sc.textContent = 'Listening… speak now';
    $('#chips', c).innerHTML = '';
    navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
      .then(function (stream) {
        chunks = [];
        var stopped = false, watch = null, actx = null;
        rec = new MediaRecorder(stream);
        function cleanup() {
          if (watch) { clearInterval(watch); watch = null; }
          try { if (actx && actx.close) actx.close(); } catch (e) {}
          actx = null;
          try { stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
        }
        function finish() {
          if (stopped) return; stopped = true;
          try { if (rec && rec.state !== 'inactive') rec.stop(); else cleanup(); } catch (e) { cleanup(); }
        }
        rec.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
        rec.onstop = function () {
          cleanup();
          var blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
          grade(blob, line, c);
        };
        rec.start();
        sc.textContent = 'Speak now…';
        try {
          var AC = window.AudioContext || window.webkitAudioContext;
          if (AC) {
            actx = new AC();
            if (actx.state === 'suspended' && actx.resume) actx.resume();
            var src = actx.createMediaStreamSource(stream);
            var an = actx.createAnalyser(); an.fftSize = 512;
            var silent = actx.createGain(); silent.gain.value = 0;
            src.connect(an); an.connect(silent); silent.connect(actx.destination);
            var data = new Uint8Array(an.fftSize);
            var quiet = 0, heard = false;
            watch = setInterval(function () {
              an.getByteTimeDomainData(data);
              var sum = 0;
              for (var i = 0; i < data.length; i++) { var v = (data[i] - 128) / 128; sum += v * v; }
              var rms = Math.sqrt(sum / data.length);
              if (rms > 0.04) { heard = true; quiet = 0; sc.textContent = 'Hearing you…'; }
              else if (heard) { quiet++; if (quiet > 8) finish(); }
            }, 120);
          }
        } catch (e) {}
        setTimeout(function () { finish(); }, 7000);
      })
      .catch(function () { sc.textContent = 'Mic blocked. Allow the microphone, then tap again.'; mic.disabled = false; });
  }
  function loadPronounceEngine() {
    if (window.MRJPronounce) return Promise.resolve(window.MRJPronounce);
    if (!pronouncePromise) {
      pronouncePromise = new Promise(function (resolve, reject) {
        var s = document.createElement('script');
        s.src = PRONOUNCE_SRC;
        s.onload = function () {
          if (window.MRJPronounce) resolve(window.MRJPronounce);
          else { pronouncePromise = null; reject(new Error('engine missing')); }
        };
        s.onerror = function () { pronouncePromise = null; reject(new Error('engine failed')); };
        document.head.appendChild(s);
      });
    }
    return pronouncePromise;
  }
  function preloadPronounce() {
    if (window.MRJPronounce && window.MRJPronounce.load) {
      try { var p = window.MRJPronounce.load(); if (p && p.catch) p.catch(function () {}); } catch (e) {}
      return;
    }
    loadPronounceEngine().then(function (P) { return P.load(); }).catch(function () {});
  }
  function grade(blob, line, c) {
    var sc = $('#sc', c), mic = $('#mic', c), nb = $('#next', c);
    sc.textContent = 'Checking your speaking…';
    loadPronounceEngine().then(function (P) {
      P.setBase('https://mrjkorea.github.io/pronounce/');
      return P.load().then(function () { return P.grade(blob, line); });
    }).then(function (j) {
      mic.disabled = false;
      if (!j || !j.overall) { sc.textContent = 'Try again.'; return; }
      if (j.meta && String(j.meta.scoring_mode || '').startsWith('stub')) {
        sc.textContent = 'Scoring engine did not load. Tap the mic and try again.'; return;
      }
      if (j.doorFail) {
        sc.textContent = j.reason || 'Say the sentence again, a little louder.'; return;
      }
      var s = Math.round(100 * (j.overall.score || 0));
      var band = j.overall.band || (s >= 75 ? 'green' : (s >= 50 ? 'yellow' : 'red'));
      sayScores[si] = s;
      sc.innerHTML = '<span class="band ' + band + '">' + s + '%</span> <span class="bandlabel">' + band + '</span>';
      var chips = $('#chips', c);
      if (chips && j.words && j.words.length) {
        chips.innerHTML = '';
        j.words.forEach(function (w) {
          var pct = Math.round(100 * (Number(w.score) || 0));
          var wb = w.band || (pct >= 75 ? 'green' : (pct >= 50 ? 'yellow' : 'red'));
          var ch = el('span', 'wchip ' + wb, w.word);
          chips.appendChild(ch);
        });
      }
      var cur = st();
      var sa = Object.assign({}, cur.sayAttempts || {});
      var key = String(si);
      var attemptNo = (sa[key] || 0) + 1;
      sa[key] = attemptNo;
      var ss = Object.assign({}, cur.sayScores || {}); ss[si] = s;
      setState({ sayScores: ss, sayAttempts: sa });
      scorePost('say:p' + (si + 1), s, 100, {
        itemType: 'section', attemptIndex: attemptNo,
        metadata: { page: si + 1, band: band, text: line }
      });
      if (nb) { nb.disabled = false; }
      if (si === sayLines.length - 1 && nb) nb.textContent = 'Finish ▶';
    }).catch(function (e) {
      mic.disabled = false;
      sc.textContent = 'Could not check. Tap the mic and try again.';
    });
  }
  function finishSay() {
    setState({ sayDone: true });
    paintTabs();
    var c = el('div', 'card finish step-say');
    c.innerHTML = '<h2>Great speaking</h2><p class="hint">You finished the speaking part.</p>';
    var h = el('button', 'b primary', 'Start Quiz ▶');
    h.style.cssText = 'margin-top:16px;width:100%';
    h.onclick = function () {
      var i = steps.indexOf('quiz');
      if (i > -1) { go(i); }
      else { setState({ done: true }); location.href = '../../index.html'; }
    };
    c.appendChild(h);
    $('#stage').innerHTML = ''; $('#stage').appendChild(c);
  }

  /* ---------- quiz (always the last step, up to 3 tries) ---------- */
  function quizInfo() {
    var qz = bookState().quiz || {};
    var ats = Array.isArray(qz.attempts) ? qz.attempts : [];
    return { qz: qz, attempts: ats };
  }
  function enterQuizStep() {
    document.body.dataset.step = 'quiz';
    var info = quizInfo();
    if (quizActive) return renderQuiz();
    if (info.attempts.length) return renderQuizResult(info.qz, info.attempts);
    qi = 0; answers = []; quizActive = true; quizHint = '';
    renderQuiz();
  }
  function playQuizAudio(q) {
    stopAudio();
    var a = new Audio(asset('q' + (qi + 1) + '.mp3')); audio = a;
    var fell = false;
    function fallback() { if (fell) return; fell = true; audio = null; speak(q.q); }
    a.onerror = fallback;
    a.play().catch(fallback);
  }
  function fitQuiz() {
    var stage = $('#qstage'), fit = $('#qfit');
    if (!stage || !fit) return;
    var avail = stage.clientHeight;
    if (!avail) return;
    var vw = window.innerWidth;
    var max = vw < 600 ? 36 : Math.max(40, Math.min(60, Math.round(vw / 22)));
    var min = 12;
    var lo = min, hi = max, best = min;
    fit.style.overflowY = 'hidden';
    function fits(sz) {
      fit.style.fontSize = sz + 'px';
      return fit.scrollHeight <= avail + 1;
    }
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      if (fits(mid)) { best = mid; lo = mid + 1; } else hi = mid - 1;
    }
    fit.style.fontSize = best + 'px';
    if (!fits(best)) fit.style.overflowY = 'auto';
  }
  function paintQuizNav(c) {
    var nav = $('#qnav', c);
    if (!nav) return;
    var answered = 0;
    for (var k = 0; k < B.quiz.length; k++) {
      if (answers[k] != null) answered++;
      var b = nav.children[k];
      if (!b) continue;
      b.classList.toggle('on', k === qi);
      b.classList.toggle('answered', answers[k] != null);
      if (k === qi) b.setAttribute('aria-current', 'true');
      else b.removeAttribute('aria-current');
    }
    var prog = $('#qprog', c);
    if (prog) prog.textContent = 'Question ' + (qi + 1) + ' of ' + B.quiz.length + ' · ' + answered + ' of ' + B.quiz.length + ' answered';
    var done = $('#done', c);
    if (done) done.classList.toggle('ready', answered === B.quiz.length);
    var hint = $('#qhint', c);
    if (hint) hint.textContent = quizHint || '';
  }
  function renderQuiz(idx) {
    if (idx != null) qi = idx;
    if (!B.quiz || !B.quiz.length) return finishQuiz();
    if (qi < 0 || qi >= B.quiz.length) qi = 0;
    quizSubmitting = false;
    finishQuiz.busy = false;
    var q = B.quiz[qi];
    var info = quizInfo();
    var tryNo = info.attempts.length + 1;
    var c = el('div', 'card quiz step-quiz');
    var nav = '';
    for (var n = 1; n <= B.quiz.length; n++) {
      nav += '<button type="button" aria-label="Question ' + n + '">' + n + '</button>';
    }
    c.innerHTML = '<div class="qtop"><h2>Quiz · try ' + tryNo + ' of 3</h2><div class="qprog" id="qprog"></div></div>' +
      '<div class="qnav" id="qnav" role="tablist" aria-label="Quiz questions">' + nav + '</div>' +
      '<div class="qstage" id="qstage"><div class="qfit" id="qfit">' +
      '<p class="q"></p><div id="opts"></div></div></div>' +
      '<div class="bar quizbar"><button class="b" id="hear">🔊 Hear it</button><div class="sp"></div>' +
      '<button class="b primary" id="done">Finished ✓</button></div>' +
      '<div class="qhint" id="qhint"></div>';
    $('#stage').innerHTML = ''; $('#stage').appendChild(c);
    $('.q', c).textContent = q.q;
    var opts = $('#opts', c);
    q.o.forEach(function (t, i) {
      var b = el('button', 'opt' + (answers[qi] === i ? ' sel' : ''), t);
      b.type = 'button';
      b.setAttribute('aria-pressed', answers[qi] === i ? 'true' : 'false');
      b.onclick = function () {
        answers[qi] = i;
        quizHint = '';
        Array.prototype.forEach.call(opts.children, function (x, k) {
          x.classList.toggle('sel', k === i);
          x.setAttribute('aria-pressed', k === i ? 'true' : 'false');
        });
        paintQuizNav(c);
      };
      opts.appendChild(b);
    });
    var navEl = $('#qnav', c);
    Array.prototype.forEach.call(navEl.children, function (b, i) {
      b.onclick = function () { quizHint = ''; stopAudio(); renderQuiz(i); };
    });
    paintQuizNav(c);
    fitQuiz();
    if (window.requestAnimationFrame) requestAnimationFrame(fitQuiz);
    $('#done', c).onclick = function () {
      if (quizSubmitting) return;
      var miss = [];
      for (var k = 0; k < B.quiz.length; k++) {
        if (answers[k] == null) miss.push(k + 1);
      }
      if (miss.length) {
        quizHint = 'Please answer question ' + miss.join(', ') + ' first.';
        renderQuiz(miss[0] - 1);
        return;
      }
      quizSubmitting = true;
      this.disabled = true;
      finishQuiz();
    };
    $('#hear', c).onclick = function () { playQuizAudio(q); };
    playQuizAudio(q);
  }
  function finishQuiz() {
    if (finishQuiz.busy) return;
    finishQuiz.busy = true;
    if (quizInfo().attempts.length >= 3 && !quizActive) {
      finishQuiz.busy = false;
      quizSubmitting = false;
      return renderQuizResult(quizInfo().qz, quizInfo().attempts);
    }
    stopAudio();
    quizActive = false;
    quizHint = '';
    var info = quizInfo();
    var attempts = info.attempts.slice();
    if (attempts.length >= 3) {
      quizSubmitting = false;
      finishQuiz.busy = false;
      return renderQuizResult(info.qz, attempts);
    }
    var right = 0, wrong = [];
    B.quiz.forEach(function (q, i) {
      var correct = (q.answer != null ? q.answer : q.a);
      if (answers[i] === correct) right++;
      else wrong.push(i);
    });
    var total = B.quiz.length;
    var n = attempts.length + 1;
    var attempt = {
      n: n, right: right, total: total, wrong: wrong,
      answers: answers.slice(), perfect: right === total, at: Date.now()
    };
    attempts.push(attempt);
    var perfect = right === total;
    var complete = perfect || attempts.length >= 3;
    var qz = {
      attempts: attempts, last: attempt, attemptsCount: attempts.length,
      best: attempts.reduce(function (m, a) { return Math.max(m, a.right); }, 0),
      perfect: attempts.some(function (a) { return a.perfect; })
    };
    setState({ quiz: qz, done: complete, doneQuiz: complete });
    quizSubmitting = false;
    finishQuiz.busy = false;
    paintTabs();
    scorePost('quiz', right, total, {
      itemType: 'quiz', attemptIndex: n,
      metadata: {
        attempt: n, attempts_count: attempts.length, wrong: wrong.length,
        wrong_questions: wrong.map(function (i) { return i + 1; }), perfect: perfect
      }
    });
    renderQuizResult(qz, attempts, true);
  }
  function attemptsHistory(attempts) {
    if (!attempts.length) return '';
    var rows = attempts.map(function (a) {
      return '<li>Try ' + a.n + ': <b>' + a.right + ' out of ' + a.total + '</b>' +
        (a.perfect ? ' · Perfect' : ' · ' + a.wrong.length + ' wrong') + '</li>';
    }).join('');
    return '<div class="qhistory"><div class="qht">Tries used: ' + attempts.length + ' of 3</div><ul>' + rows + '</ul></div>';
  }
  function reviewQuestionHtml(attempt, i) {
    var q = B.quiz[i];
    var chosen = attempt.answers[i];
    var qWrong = attempt.wrong.indexOf(i) > -1;
    var html = '<div class="rvq" data-q="' + i + '"><div class="rvqhead"><span class="rvqnum">Question ' + (i + 1) + '</span>' +
      '<span class="qtag ' + (qWrong ? 'bad' : 'good') + '">' + (qWrong ? 'Wrong' : 'Correct') + '</span></div>' +
      '<p class="q">' + esc(q.q) + '</p><div class="ropts">';
    q.o.forEach(function (opt, k) {
      var isChosen = chosen === k;
      html += '<div class="ropt' + (isChosen ? (qWrong ? ' chosen wrongone' : ' chosen rightone') : '') + '">' +
        '<span class="olet">' + String.fromCharCode(65 + k) + '</span>' +
        '<span class="otxt">' + esc(opt) + '</span>' +
        (isChosen ? '<span class="yourtag">Your choice · ' + (qWrong ? 'Wrong' : 'Correct') + '</span>' : '') + '</div>';
    });
    return html + '</div></div>';
  }
  function showReviewQuestion(i) {
    if (!reviewAttempt || !B || !B.quiz || !B.quiz.length) return;
    i = Number(i); if (isNaN(i)) i = 0;
    reviewIdx = Math.max(0, Math.min(B.quiz.length - 1, i));
    var fit = $('#qfit');
    if (!fit) return;
    fit.innerHTML = reviewQuestionHtml(reviewAttempt, reviewIdx);
    var nav = $('#rvnav');
    if (nav) {
      Array.prototype.forEach.call(nav.children, function (b, k) {
        b.classList.toggle('on', k === reviewIdx);
        b.setAttribute('aria-selected', k === reviewIdx ? 'true' : 'false');
        if (k === reviewIdx) b.setAttribute('aria-current', 'true');
        else b.removeAttribute('aria-current');
      });
    }
    fitQuiz();
    if (window.requestAnimationFrame) requestAnimationFrame(fitQuiz);
  }
  function celebrate() {
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        var actx = new AC();
        var now = actx.currentTime;
        var notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
        notes.forEach(function (f, i) {
          var o = actx.createOscillator(), g = actx.createGain();
          o.type = i === notes.length - 1 ? 'sine' : 'triangle';
          o.frequency.value = f;
          g.gain.setValueAtTime(0.0001, now + i * 0.11);
          g.gain.exponentialRampToValueAtTime(0.18, now + i * 0.11 + 0.03);
          g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.11 + 0.55);
          o.connect(g); g.connect(actx.destination);
          o.start(now + i * 0.11); o.stop(now + i * 0.11 + 0.6);
        });
        setTimeout(function () { try { actx.close(); } catch (e) {} }, 2200);
      }
    } catch (e) {}
    try {
      var cv = document.getElementById('confetti');
      if (!cv) {
        cv = document.createElement('canvas'); cv.id = 'confetti';
        document.body.appendChild(cv);
      }
      cv.width = window.innerWidth; cv.height = window.innerHeight;
      var ctx = cv.getContext('2d');
      var cols = ['#ff595e', '#ffca3a', '#8ac926', '#1982c4', '#6a4c93', '#ff9f1c', '#2ec4b6'];
      var bits = [];
      for (var i = 0; i < 140; i++) {
        bits.push({
          x: Math.random() * cv.width, y: -Math.random() * cv.height * 0.5,
          w: 6 + Math.random() * 8, h: 8 + Math.random() * 10,
          vy: 2 + Math.random() * 3.5, vx: -1.5 + Math.random() * 3,
          rot: Math.random() * 6.28, vr: -0.18 + Math.random() * 0.36,
          col: cols[i % cols.length], shape: i % 3
        });
      }
      var start = performance.now();
      function frame(t) {
        var elapsed = t - start;
        ctx.clearRect(0, 0, cv.width, cv.height);
        bits.forEach(function (b) {
          b.x += b.vx + Math.sin((elapsed + b.y) / 420) * 0.7; b.y += b.vy; b.rot += b.vr;
          if (b.y > cv.height + 20) { b.y = -20; b.x = Math.random() * cv.width; }
          ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(b.rot); ctx.fillStyle = b.col;
          if (b.shape === 0) ctx.fillRect(-b.w / 2, -b.h / 2, b.w, b.h);
          else if (b.shape === 1) { ctx.beginPath(); ctx.arc(0, 0, b.w / 2, 0, 6.28); ctx.fill(); }
          else { ctx.beginPath(); ctx.moveTo(0, -b.h / 2); ctx.lineTo(b.w / 2, b.h / 2); ctx.lineTo(-b.w / 2, b.h / 2); ctx.closePath(); ctx.fill(); }
          ctx.restore();
        });
        if (elapsed < 5200) requestAnimationFrame(frame);
        else ctx.clearRect(0, 0, cv.width, cv.height);
      }
      requestAnimationFrame(frame);
    } catch (e) {}
  }
  function markReviewPlaying(idx) {
    var btns = document.querySelectorAll('#rvnav button');
    for (var k = 0; k < btns.length; k++) btns[k].classList.toggle('playing', k === idx);
    if (idx >= 0 && reviewAttempt) showReviewQuestion(idx);
  }
  function playReviewAudio(startIdx) {
    stopAudio();
    if (!B || !B.quiz || !B.quiz.length) return;
    var idx = Math.max(0, Number(startIdx) || 0);
    if (idx >= B.quiz.length) idx = 0;
    var gen = quizAudioGen;
    function step() {
      if (gen !== quizAudioGen) return;
      markReviewPlaying(idx);
      var a = new Audio(asset('q' + (idx + 1) + '.mp3'));
      audio = a;
      function next(err) {
        if (gen !== quizAudioGen) return;
        if (idx < B.quiz.length - 1) {
          idx++;
          quizAudioTimer = setTimeout(step, err ? 120 : 350);
        } else {
          markReviewPlaying(-1);
        }
      }
      a.onended = function () { next(false); };
      a.onerror = function () { next(true); };
      var pr = a.play();
      if (pr && pr.catch) pr.catch(function () {
        if (gen === quizAudioGen) markReviewPlaying(-1);
      });
    }
    step();
  }
  function renderQuizResult(qz, attempts, autoPlay) {
    quizActive = false;
    var at = qz.last || attempts[attempts.length - 1];
    if (!at) { qi = 0; answers = []; quizActive = true; return renderQuiz(); }
    reviewAttempt = at; reviewIdx = 0;
    var wrongN = at.total - at.right;
    var c = el('div', 'card finish quizresult review step-quiz');
    var html = '';
    if (at.perfect) {
      html += '<div class="rvhead"><div class="rvscore"><div class="cup">🎉</div><h2>Perfect! ' + at.right + ' out of ' + at.total + '</h2>' +
        '<p class="hint">You got every question right. Tap a number to see that question and your answer.</p></div>' +
        '<div class="rvtries">Tries used: ' + attempts.length + ' of 3</div></div>';
      setTimeout(celebrate, 120);
    } else {
      html += '<div class="rvhead"><div class="rvscore"><h2>You got ' + wrongN + ' wrong.</h2>' +
        '<p class="qwronglist">Wrong question numbers: <b>' + at.wrong.map(function (i) { return i + 1; }).join(', ') + '</b></p>' +
        '<p class="hint">Tap a number to see that question and your answer. Correct answers are never shown.</p></div>' +
        '<div class="rvtries">Tries used: ' + attempts.length + ' of 3</div></div>';
    }
    html += '<div class="rvnav" id="rvnav" role="tablist" aria-label="All quiz questions">';
    for (var i = 0; i < B.quiz.length; i++) {
      var iw = at.wrong.indexOf(i) > -1;
      html += '<button type="button" role="tab" class="' + (iw ? 'bad' : 'good') + '" aria-label="Question ' + (i + 1) + ', ' + (iw ? 'wrong' : 'correct') + '">' + (i + 1) + '</button>';
    }
    html += '</div>';
    html += '<div class="qstage rvstage" id="qstage"><div class="qfit rvfit" id="qfit"></div></div>';
    html += '<div class="rvbar"><button class="b" id="hearreplay">🔊 Hear all questions and answers again</button>';
    if (at.perfect) {
      html += '<button class="b primary" id="backshelf">Back to the shelf</button>';
    } else if (attempts.length < 3) {
      html += '<button class="b primary" id="retry">Try again · try ' + (attempts.length + 1) + ' of 3 ▶</button>' +
        '<button class="b" id="backshelf">Back to the shelf</button>';
    } else {
      html += '<span class="rvused">You have used all 3 tries.</span>' +
        '<button class="b primary" id="backshelf">Back to the shelf</button>';
    }
    html += '</div>';
    c.innerHTML = html;
    $('#stage').innerHTML = ''; $('#stage').appendChild(c);
    var rvnav = $('#rvnav', c);
    Array.prototype.forEach.call(rvnav.children, function (b, k) {
      b.onclick = function () { stopAudio(); showReviewQuestion(k); };
    });
    showReviewQuestion(0);
    $('#backshelf', c).onclick = function () { reviewAttempt = null; location.href = '../../index.html'; };
    var rb = $('#retry', c);
    if (rb) rb.onclick = function () {
      stopAudio(); reviewAttempt = null; qi = 0; answers = []; quizActive = true; quizHint = ''; quizSubmitting = false;
      setState({ done: false, doneQuiz: false });
      paintTabs();
      renderQuiz();
    };
    var hr = $('#hearreplay', c);
    if (hr) hr.onclick = function () { stopAudio(); playReviewAudio(0); };
    if (autoPlay) playReviewAudio(0);
  }

  function endPages(which) {
    var i = steps.indexOf(which);
    var patch = {}; patch['done_' + which] = true;
    if (which === 'listen') patch.heardAll = true;
    setState(patch);
    if (which === 'listen') scorePost('listen', 1, 1, { itemType: 'completion', metadata: { pages: B.pages.length } });
    if (which === 'read') scorePost('read', 1, 1, { itemType: 'completion', metadata: { pages: B.pages.length } });
    if (steps[i + 1]) { step = i + 1; pi = 0; paintTabs(); renderStep(); }
  }

  function renderStep() {
    var s = steps[step];
    document.body.dataset.step = s;
    if (s === 'listen') return renderListen();
    if (s === 'read') return renderRead();
    if (s === 'song') return renderSong();
    if (s === 'say') return renderSay();
    if (s === 'quiz') return enterQuizStep();
  }

  /* ---------- how to ---------- */
  function howToSeenKey() {
    var sc = studentScope();
    return sc ? 'rdr:' + sc + ':howto' : 'rdr:howto';
  }
  function howToSeen() {
    if (REC && REC.howtoSeen) return true;
    try { if (localStorage.getItem(howToSeenKey())) return true; } catch (e) {}
    return false;
  }
  function markHowToSeen() {
    REC = REC || { books: {} };
    REC.howtoSeen = 1;
    saveLocal(REC);
    try { localStorage.setItem(howToSeenKey(), '1'); } catch (e) {}
    if (signedStudent()) cloudPush(false);
  }
  function howTo() {
    if (document.querySelector('.sheet')) return;
    var desc = {
      listen: '<span class="howto-ico" aria-hidden="true">🎧</span><b>Listen.</b> Hear each page. Tap <b>Listen again</b> as often as you like. Next stays locked until the page has played. If sound does not start, tap Listen again.',
      read: earlyReadGate()
        ? '<span class="howto-ico" aria-hidden="true">👆</span><b>Read.</b> Tap a word to colour it. Tap it again to clear the colour. Hold a word to hear it. Colour every word, then tap Next.'
        : '<span class="howto-ico" aria-hidden="true">👆</span><b>Read.</b> Tap a word to colour it. Tap it again to clear the colour. Hold a word to hear it. Then tap Next.',
      song: '<span class="howto-ico" aria-hidden="true">🎵</span><b>Song.</b> Sing along if you want. This part is optional.',
      say: '<span class="howto-ico" aria-hidden="true">🎙️</span><b>Say it.</b> Tap the mic, say the sentence, and wait for your score. You can try again or skip.',
      quiz: '<span class="howto-ico" aria-hidden="true">❓</span><b>Quiz.</b> Tap a number to jump to a question. Choose an answer for every question, then tap Finished. You get up to 3 tries. After that, green numbers are right and red numbers are wrong. Correct answers are never shown.'
    };
    var items = steps.map(function (s) { return '<li>' + desc[s] + '</li>'; }).join('');
    var d = el('div', 'sheet');
    d.innerHTML = '<div class="in"><div class="howto-hero"><span class="howto-q" aria-hidden="true">?</span><div><h2>How this book works</h2><p class="howto-lead">Follow the steps at the top. Tap the round ? any time to see this again.</p></div></div><ol>' + items +
      '</ol><button class="x">Got it</button></div>';
    document.body.appendChild(d);
    function closeSheet() { d.remove(); markHowToSeen(); }
    $('.x', d).onclick = closeSheet;
    d.onclick = function (e) { if (e.target === d) closeSheet(); };
  }
  function maybeAutoHowTo() {
    if (!signedStudent() || howToSeen() || !B) return;
    markHowToSeen();
    howTo();
  }

  /* ---------- keyboard arrow navigation ---------- */
  function arrowNav(e) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    var t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    if (document.querySelector('.sheet')) return;
    var main = document.getElementById('main');
    if (!main || main.classList.contains('hidden')) return;
    var dir = e.key === 'ArrowRight' ? 1 : -1;
    var cur = document.body.dataset.step;
    if (cur === 'quiz') {
      if (!B || !B.quiz || !B.quiz.length) return;
      if (quizActive) {
        var nq = qi + dir;
        if (nq < 0 || nq >= B.quiz.length) return;
        e.preventDefault();
        quizHint = '';
        stopAudio();
        renderQuiz(nq);
        return;
      }
      if (reviewAttempt) {
        var nr = reviewIdx + dir;
        if (nr < 0 || nr >= B.quiz.length) return;
        e.preventDefault();
        stopAudio();
        showReviewQuestion(nr);
      }
      return;
    }
    if (cur === 'read' || cur === 'listen') {
      var btn = document.getElementById(dir > 0 ? 'next' : 'prev');
      if (!btn || btn.disabled) return;
      e.preventDefault();
      btn.click();
    }
  }

  /* ---------- boot ---------- */
  function boot() {
    fetch('book.json').then(function (r) { return r.json(); }).then(function (j) {
      B = j;
      B.id = B.id || window.BOOK_ID;
      loadTimings();
      buildSteps();
      $('#cover').innerHTML = '<div class="bcover"><img alt=""><div class="sh"></div>' +
        '<button class="back">◀ Shelf</button>' +
        '<div class="pl"><span class="chip"></span><h1></h1><div class="rule"></div><p></p>' +
        '<button id="open">Open the book ▶</button></div></div>';
      $('.bcover img').src = asset('cover.jpg');
      $('.bcover .chip').textContent = 'Level ' + B.level;
      $('.bcover h1').textContent = B.title;
      coverSub = B.pages.length + ' pages · ' + steps.map(function (s) { return { listen: 'listen', read: 'read', song: 'sing', say: 'speak', quiz: 'quiz' }[s]; }).join(', ');
      $('.bcover p').textContent = coverSub;
      $('.back').onclick = function () { location.href = '../../index.html'; };
      $('#open').onclick = function () {
        viewScope = studentScope();
        $('#cover').classList.add('hidden');
        $('#main').classList.remove('hidden');
        var sp = startSpot();
        si = sp.si || 0;
        go(sp.step, sp.page);
        setTimeout(preloadPronounce, 400);
      };
      $('#help').onclick = howTo;
      var l0 = local();
      REC.books = mergeBooks((l0 && l0.books) || {}, REC.books || {});
      if (l0 && l0.howtoSeen) REC.howtoSeen = 1;
      lastAuthStudent = studentScope();
      updateOpenButton();
      loadCloudProgress();
      maybeAutoHowTo();
      setInterval(authTick, 1000);
      document.addEventListener('keydown', arrowNav);
      window.addEventListener('resize', function () {
        var h = document.querySelector('.text');
        if (h) fitText(h);
        var qf = document.querySelector('.qfit');
        if (qf) fitQuiz();
      });
    }).catch(function (e) {
      document.body.innerHTML = '<p style="padding:24px;font-family:sans-serif">This book did not load. Check the connection and reload.</p>';
    });
  }
  document.addEventListener('DOMContentLoaded', boot);
})();
