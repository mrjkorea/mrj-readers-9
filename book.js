/* Leveled reader player. One shared file for every level site. */
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var B = null, REC = { books: {} };
  var steps = [], step = 0, pi = 0;
  var audio = null, audGen = 0, raf = 0;
  var readGateUpdate = null;
  var qi = 0, answers = [], qLocked = true;
  var sayLines = [], si = 0, sayScores = {}, rec = null, chunks = [];
  var KEY = 'rdr:' + (window.BOOK_ID || '') + ':';
  var EARLY_READ_LEVELS = ['aa', 'A', 'B', 'C', 'D', 'E'];
  var PRONOUNCE_SRC = 'https://mrjkorea.github.io/mrj-decodable-try/pronounce/grade-browser.js?v=dec20-20261016-cm510-hubert';
  var pronouncePromise = null;

  /* ---------- storage ---------- */
  function local() { try { return JSON.parse(localStorage.getItem(KEY + 'p') || '{}'); } catch (e) { return {}; } }
  function saveLocal(o) { try { localStorage.setItem(KEY + 'p', JSON.stringify(o)); } catch (e) {} }
  function cloudLoad() {
    if (!window.MRJ_AUTH || !MRJ_AUTH.loadPack) return Promise.resolve(null);
    return MRJ_AUTH.loadPack('readers').then(function (r) {
      if (!r || !r.ok || !r.progress_json) return null;
      try { var j = JSON.parse(r.progress_json); if (j && j.books) { REC = j; } return j; } catch (e) { return null; }
    }).catch(function () { return null; });
  }
  function cloudPush() {
    if (!window.MRJ_AUTH || !MRJ_AUTH.savePack) return;
    try { MRJ_AUTH.savePack('readers', JSON.stringify(REC)).catch(function () {}); } catch (e) {}
  }
  function bookState() { return (REC.books && REC.books[B.id]) || {}; }
  function setState(patch) {
    REC.books = REC.books || {};
    var b = REC.books[B.id] = Object.assign({}, REC.books[B.id] || {}, patch, { seen: Date.now() });
    saveLocal(REC); cloudPush();
    return b;
  }
  function scorePost(item, right, total) {
    try {
      if (window.MRJ_SCORES && MRJ_SCORES.post) {
        MRJ_SCORES.post({ program: 'readers', book: B.id, level: B.level, item: item, right: right, total: total });
      }
    } catch (e) {}
  }

  /* ---------- helpers ---------- */
  function el(tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
  function asset(p) { return 'assets/' + p; }
  function clearHighlight() {
    var ws = document.querySelectorAll('.text .w');
    for (var k = 0; k < ws.length; k++) ws[k].classList.remove('now');
  }
  function stopAudio() {
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    if (audio) { try { audio.pause(); } catch (e) {} audio.onended = null; audio.ontimeupdate = null; audio.onloadedmetadata = null; audio.onerror = null; audio = null; }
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

  /* ---------- word rendering ---------- */
  function tokens(t) { return (t || '').match(/[A-Za-z0-9'’\-]+|[^A-Za-z0-9'’\-\s]+|\s+/g) || []; }
  function renderText(host, text, page, mode) {
    host.innerHTML = '';
    var toks = tokens(text), wi = 0;
    var rd = bookState().readWords || {};
    toks.forEach(function (t) {
      if (/^[A-Za-z0-9]/.test(t)) {
        var s = el('span', 'w', t);
        s.dataset.i = wi;
        s.dataset.w = t.replace(/[^A-Za-z0-9'’\-]/g, '');
        if (rd[page + ':' + wi]) s.classList.add('hl');
        if (mode === 'read') {
          s.addEventListener('click', function (e) {
            e.stopPropagation();
            sayWord(s.dataset.w);
            markReadWord(page, +s.dataset.i);
            if (readGateUpdate) readGateUpdate();
          });
        }
        wi++;
        host.appendChild(s);
      } else host.appendChild(document.createTextNode(t));
    });
    return wi;
  }
  function markReadWord(page, i) {
    var st = Object.assign({}, bookState());
    var rd = st.readWords || {};
    var k = page + ':' + i;
    if (!rd[k]) { rd[k] = 1; setState({ readWords: rd }); }
    var s = $('.text .w[data-i="' + i + '"]');
    if (s) s.classList.add('hl');
  }
  function allTapped(page) {
    var ws = document.querySelectorAll('.text .w');
    if (!ws.length) return true;
    var rd = bookState().readWords || {};
    for (var i = 0; i < ws.length; i++) {
      if (!rd[page + ':' + i]) return false;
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
    var names = [asset('p' + pad + '.mp4'), asset('p' + n + '.mp4')];
    (function tryAt(i) {
      if (i >= names.length) return;
      var src = names[i];
      fetch(src, { method: 'HEAD' }).then(function (r) {
        if (!r.ok) { tryAt(i + 1); return; }
        var v = document.createElement('video');
        v.playsInline = true; v.loop = true; v.muted = true; v.preload = 'none';
        v.setAttribute('class', 'clipvideo');
        v.src = src;
        var b = el('button', 'clipbtn', '\u25B6 Watch it move');
        b.onclick = function () {
          v.classList.add('on'); b.classList.add('gone');
          var pr = v.play(); if (pr && pr.catch) pr.catch(function () {});
        };
        media.appendChild(v); media.appendChild(b);
      }).catch(function () { tryAt(i + 1); });
    })(0);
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
  function paintTabs() {
    var host = $('#tabs'); host.innerHTML = '';
    steps.forEach(function (s) {
      var b = el('button', 'tab-' + s + (s === steps[step] ? ' on' : ''), tabLabel(s));
      b.dataset.step = s;
      var i = steps.indexOf(s);
      if (i > step && !unlockedTo(i)) b.disabled = true;
      b.onclick = function () { go(i); };
      host.appendChild(b);
    });
  }
  function unlockedTo(i) {
    var st = bookState();
    if (i <= step) return true;
    if (!st.done) return i === step + 1 && stepDone();
    return true;
  }
  function stepDone() {
    if (steps[step] === 'listen') return pi >= B.pages.length - 1 && st().heardAll;
    if (steps[step] === 'read') return pi >= B.pages.length - 1;
    return true;
  }
  function st() { return bookState(); }

  function go(i) {
    stopAudio();
    step = i; pi = 0; paintTabs(); renderStep();
  }

  /* ---------- listen ---------- */
  function renderListen() {
    var pg = B.pages[pi];
    var c = el('div', 'card step-listen');
    c.innerHTML = '<div class="media"><img alt=""></div>' +
      '<div class="h"></div><div class="text"></div>' +
      '<div class="bar"><button class="b" id="prev">◀</button><div class="sp"></div>' +
      '<span class="hint" id="cnt"></span><div class="sp"></div>' +
      '<button class="b listen-again" id="again">🔊 Listen again</button>' +
      '<button class="b primary" id="next" disabled>Next ▶</button></div>';
    $('#stage').innerHTML = ''; $('#stage').appendChild(c);
    $('img', c).src = asset('p' + (pi + 1) + '.jpg');
    $('.h', c).textContent = pg.h || '';
    if (!pg.h) $('.h', c).classList.add('hidden');
    renderText($('.text', c), pg.t, pi, 'listen');
    $('#cnt', c).textContent = (pi + 1) + ' / ' + B.pages.length;
    $('#prev', c).onclick = function () { if (pi > 0) { pi--; renderListen(); } };
    var nb = $('#next', c);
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
      nb.disabled = !played;
      playPageAudio(pi, heard);
    }
    $('#again', c).onclick = playNow;
    playNow();
  }
  function playPageAudio(p, onend) {
    stopAudio();
    var gen = ++audGen;
    var a = new Audio(asset('p' + (p + 1) + '.mp3'));
    audio = a;
    var pg = B.pages[p];
    var ws = document.querySelectorAll('.text .w');
    var n = ws.length;
    function apply() {
      if (gen !== audGen || audio !== a) return;
      var idx = 0;
      if (pg.w && pg.w.length) {
        var t = a.currentTime || 0, i = 0;
        for (var k = 0; k < pg.w.length; k++) { if (t >= pg.w[k][0]) i = k; else break; }
        idx = i;
      } else if (n) {
        var d = a.duration;
        if (d && isFinite(d) && d > 0) {
          idx = Math.min(n - 1, Math.max(0, Math.floor(((a.currentTime || 0) / d) * n)));
        }
      }
      highlight(idx);
    }
    function tick() {
      if (gen !== audGen || audio !== a) return;
      apply();
      if (!a.paused && !a.ended) raf = requestAnimationFrame(tick);
    }
    a.ontimeupdate = apply;
    a.onloadedmetadata = apply;
    a.onended = function () {
      if (gen !== audGen) return;
      clearHighlight();
      onend && onend();
    };
    apply();
    raf = requestAnimationFrame(tick);
    var pr = a.play();
    if (pr && pr.catch) pr.catch(function () {
      if (gen !== audGen) return;
      clearHighlight();
      onend && onend();
    });
  }

  /* ---------- read ---------- */
  function earlyReadGate() { return EARLY_READ_LEVELS.indexOf(B.level) > -1; }
  function renderRead() {
    var pg = B.pages[pi];
    var gateOn = earlyReadGate();
    var c = el('div', 'card step-read');
    c.innerHTML = '<div class="media"><img alt=""></div>' +
      '<div class="h"></div><div class="text"></div>' +
      '<div class="bar"><button class="b" id="prev">◀</button><div class="sp"></div>' +
      '<span class="hint" id="cnt"></span><div class="sp"></div>' +
      '<button class="b primary" id="next">Next ▶</button></div>' +
      (gateOn ? '<div class="gate" id="gate">Tap every word.</div>' : '');
    $('#stage').innerHTML = ''; $('#stage').appendChild(c);
    $('img', c).src = asset('p' + (pi + 1) + '.jpg');
    addClip($('.media', c), pi + 1);
    $('.h', c).textContent = pg.h || '';
    if (!pg.h) $('.h', c).classList.add('hidden');
    renderText($('.text', c), pg.t, pi, 'read');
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
    c.innerHTML = '<div class="media"><img alt=""></div><div class="text"></div>' +
      '<div class="bar"><button class="b" id="play">🔊 Sing it again</button><div class="sp"></div>' +
      '<button class="b primary" id="next">Next ▶</button></div>';
    $('#stage').innerHTML = ''; $('#stage').appendChild(c);
    $('img', c).src = asset('p' + (pi + 1) + '.jpg');
    renderText($('.text', c), pg.t, pi, 'song');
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
  }
  function record(line, c) {
    var mic = $('#mic', c), sc = $('#sc', c);
    stopAudio();
    mic.disabled = true; sc.textContent = 'Listening…';
    $('#chips', c).innerHTML = '';
    navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
      .then(function (stream) {
        chunks = [];
        rec = new MediaRecorder(stream);
        rec.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
        rec.onstop = function () {
          stream.getTracks().forEach(function (t) { t.stop(); });
          var blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
          grade(blob, line, c);
        };
        rec.start();
        sc.textContent = 'Speak now…';
        setTimeout(function () { if (rec && rec.state === 'recording') rec.stop(); }, 7000);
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
  function grade(blob, line, c) {
    var sc = $('#sc', c), mic = $('#mic', c), nb = $('#next', c);
    sc.textContent = 'Checking…';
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
          var b = w.band || (pct >= 75 ? 'green' : (pct >= 50 ? 'yellow' : 'red'));
          var ch = el('span', 'wchip ' + b, w.word);
          chips.appendChild(ch);
        });
      }
      var ss = Object.assign({}, st().sayScores || {}); ss[si] = s; setState({ sayScores: ss });
      scorePost('say-' + (si + 1), s, 100);
      if (nb) { nb.disabled = false; }
      if (si === sayLines.length - 1 && nb) nb.textContent = 'Finish ▶';
    }).catch(function (e) {
      mic.disabled = false;
      sc.textContent = 'Could not check. Tap the mic and try again.';
    });
  }
  function finishSay() {
    setState({ sayDone: true });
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

  /* ---------- quiz (always the last step) ---------- */
  function playQuizAudio(q) {
    stopAudio();
    var a = new Audio(asset('q' + (qi + 1) + '.mp3')); audio = a;
    var fell = false;
    function fallback() { if (fell) return; fell = true; audio = null; speak(q.q); }
    a.onerror = fallback;
    a.play().catch(fallback);
  }
  function renderQuiz() {
    if (qi >= B.quiz.length) return finishQuiz();
    var q = B.quiz[qi];
    var c = el('div', 'card quiz step-quiz');
    c.innerHTML = '<h2>Quiz · ' + (qi + 1) + ' of ' + B.quiz.length + '</h2><p class="q"></p><div id="opts"></div>' +
      '<div class="bar" style="padding:12px 0 0"><button class="b" id="hear">🔊 Hear it</button><div class="sp"></div>' +
      '<button class="b primary" id="next" disabled>Next ▶</button></div>';
    $('#stage').innerHTML = ''; $('#stage').appendChild(c);
    $('.q', c).textContent = q.q;
    var opts = $('#opts', c);
    q.o.forEach(function (t, i) {
      var b = el('button', 'opt' + (answers[qi] === i ? ' sel' : ''), t);
      b.onclick = function () {
        answers[qi] = i;
        Array.prototype.forEach.call(opts.children, function (x) { x.classList.remove('sel'); });
        b.classList.add('sel');
        $('#next', c).disabled = false;
      };
      opts.appendChild(b);
    });
    $('#next', c).disabled = answers[qi] == null;
    $('#next', c).onclick = function () { stopAudio(); qi++; renderQuiz(); };
    $('#hear', c).onclick = function () { playQuizAudio(q); };
    if (qLocked) { qLocked = false; }
    playQuizAudio(q);
  }
  function finishQuiz() {
    stopAudio();
    var right = 0;
    B.quiz.forEach(function (q, i) { if (answers[i] === q.answer) right++; });
    setState({ quiz: { right: right, total: B.quiz.length }, doneQuiz: true, done: true });
    scorePost('quiz', right, B.quiz.length);
    var c = el('div', 'card finish step-quiz');
    var pct = Math.round(100 * right / B.quiz.length);
    c.innerHTML = '<h2>' + right + ' out of ' + B.quiz.length + '</h2><p class="hint">' + pct + '% correct</p>';
    var h = el('button', 'b primary', 'Back to the shelf');
    h.style.cssText = 'margin-top:16px;width:100%';
    h.onclick = function () { location.href = '../../index.html'; };
    c.appendChild(h);
    $('#stage').innerHTML = ''; $('#stage').appendChild(c);
  }

  function endPages(which) {
    var i = steps.indexOf(which);
    var patch = {}; patch['done_' + which] = true;
    if (which === 'listen') patch.heardAll = true;
    setState(patch);
    if (which === 'listen') scorePost('listen', 1, 1);
    if (steps[i + 1]) { step = i + 1; pi = 0; paintTabs(); renderStep(); }
  }

  function renderStep() {
    var s = steps[step];
    document.body.dataset.step = s;
    if (s === 'listen') return renderListen();
    if (s === 'read') return renderRead();
    if (s === 'song') return renderSong();
    if (s === 'say') return renderSay();
    if (s === 'quiz') return renderQuiz();
  }

  /* ---------- how to ---------- */
  function howTo() {
    var desc = {
      listen: '<b>Listen.</b> Listen to each page. Tap Listen again as often as you like.',
      read: earlyReadGate() ? '<b>Read.</b> Tap every word to hear it and mark it as read.' : '<b>Read.</b> Tap a word to hear it and mark it as read.',
      song: '<b>Song.</b> Sing along if you want. It is optional.',
      say: '<b>Say it.</b> Record the page and get a score. Try again or skip.',
      quiz: '<b>Quiz.</b> Answer every question. You see your score at the end.'
    };
    var items = steps.map(function (s) { return '<li>' + desc[s] + '</li>'; }).join('');
    var d = el('div', 'sheet');
    d.innerHTML = '<div class="in"><h2>How this book works</h2><ol>' + items +
      '</ol><button class="x">Got it</button></div>';
    document.body.appendChild(d);
    $('.x', d).onclick = function () { d.remove(); };
    d.onclick = function (e) { if (e.target === d) d.remove(); };
  }

  /* ---------- boot ---------- */
  function boot() {
    fetch('book.json').then(function (r) { return r.json(); }).then(function (j) {
      B = j;
      B.id = B.id || window.BOOK_ID;
      buildSteps();
      $('#cover').innerHTML = '<div class="bcover"><img alt=""><div class="sh"></div>' +
        '<button class="back">◀ Shelf</button>' +
        '<div class="pl"><span class="chip"></span><h1></h1><div class="rule"></div><p></p>' +
        '<button id="open">Open the book ▶</button></div></div>';
      $('.bcover img').src = asset('cover.jpg');
      $('.bcover .chip').textContent = 'Level ' + B.level;
      $('.bcover h1').textContent = B.title;
      $('.bcover p').textContent = B.pages.length + ' pages · ' + steps.map(function (s) { return { listen: 'listen', read: 'read', song: 'sing', say: 'speak', quiz: 'quiz' }[s]; }).join(', ');
      $('.back').onclick = function () { location.href = '../../index.html'; };
      $('#open').onclick = function () { $('#cover').classList.add('hidden'); $('#main').classList.remove('hidden'); go(0); };
      $('#help').onclick = howTo;
      local();
      cloudLoad().then(function () {
        var l = local();
        REC.books = Object.assign({}, (REC.books || {}), (l.books || {}));
        var b = bookState();
        if (b.done) {
          $('.bcover p').textContent = 'Finished · quiz ' + (b.quiz ? b.quiz.right + '/' + b.quiz.total : '—');
        }
      });
    }).catch(function (e) {
      document.body.innerHTML = '<p style="padding:24px;font-family:sans-serif">This book did not load. Check the connection and reload.</p>';
    });
  }
  document.addEventListener('DOMContentLoaded', boot);
})();
