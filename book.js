/* Leveled reader player. One shared file for every level site. */
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var B = null, S = null, REC = { books: {} };
  var steps = [], step = 0, pi = 0;
  var audio = null, audGen = 0, raf = 0;
  var readTimer = null, readLeft = 0;
  var qi = 0, answers = [], qLocked = true;
  var sayLines = [], si = 0, sayScores = {}, rec = null, chunks = [];
  var KEY = 'rdr:' + (window.BOOK_ID || '') + ':';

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
  function stopAudio() {
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    if (audio) { try { audio.pause(); } catch (e) {} audio.onended = null; audio.ontimeupdate = null; audio = null; }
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
  function renderText(host, text, page) {
    host.innerHTML = '';
    var toks = tokens(text), wi = 0;
    toks.forEach(function (t) {
      if (/^[A-Za-z0-9]/.test(t)) {
        var s = el('span', 'w', t);
        s.dataset.i = wi++;
        s.dataset.w = t.replace(/[^A-Za-z'’\-]/g, '');
        s.addEventListener('click', function (e) {
          e.stopPropagation();
          sayWord(s.dataset.w);
          if (S.read) markReadWord(page, s.dataset.i);
        });
        host.appendChild(s);
      } else host.appendChild(document.createTextNode(t));
    });
  }
  function markReadWord(page, i) {
    var st = Object.assign({}, bookState());
    var rd = st.readWords || {};
    var k = page + ':' + i;
    if (!rd[k]) { rd[k] = 1; setState({ readWords: rd }); }
    var s = $('.text .w[data-i="' + i + '"]');
    if (s) s.classList.add('hl');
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
    steps.push('quiz');
    if (B.skills && B.skills.say) steps.push('say');
  }
  function tabLabel(s) {
    return { listen: '1 Listen', read: '2 Read', song: '3 Song', quiz: (B.skills && B.skills.song ? '4' : '3') + ' Quiz', say: 'Say it' }[s];
  }
  function paintTabs() {
    var host = $('#tabs'); host.innerHTML = '';
    steps.forEach(function (s) {
      var b = el('button', s === steps[step] ? 'on' : '', tabLabel(s));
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

  function go(i) { step = i; pi = 0; paintTabs(); renderStep(); }

  /* ---------- listen ---------- */
  function pageIndex(p) { return p; }
  function renderListen() {
    var pg = B.pages[pi];
    var c = el('div', 'card');
    c.innerHTML = '<div class="media"><img alt=""></div>' +
      '<div class="h"></div><div class="text"></div>' +
      '<div class="bar"><button class="b" id="prev">◀</button><div class="sp"></div>' +
      '<span class="hint" id="cnt"></span><div class="sp"></div>' +
      '<button class="b primary" id="next" disabled>Next ▶</button></div>' +
      '<div class="gate" id="gate">Listen to the whole page, then Next opens.</div>';
    $('#stage').innerHTML = ''; $('#stage').appendChild(c);
    $('img', c).src = asset('p' + (pi + 1) + '.jpg');
    $('.h', c).textContent = pg.h || '';
    if (!pg.h) $('.h', c).classList.add('hidden');
    renderText($('.text', c), pg.t, pi);
    $('#cnt', c).textContent = (pi + 1) + ' / ' + B.pages.length;
    $('#prev', c).onclick = function () { if (pi > 0) { pi--; renderListen(); } };
    var nb = $('#next', c);
    nb.onclick = function () { if (pi < B.pages.length - 1) { pi++; renderListen(); } else endPages('listen'); };
    playPageAudio(pi, function () {
      nb.disabled = false;
      $('#gate', c).textContent = '';
      if (pi === B.pages.length - 1) nb.textContent = 'Finish ▶';
      var heard = Object.assign({}, st().heard || {});
      heard[pi] = 1; setState({ heard: heard });
    });
  }
  function playPageAudio(p, onend) {
    stopAudio();
    var gen = ++audGen;
    var a = new Audio(asset('p' + (p + 1) + '.mp3'));
    audio = a;
    var pg = B.pages[p];
    var timed = pg.w && pg.w.length;
    a.onended = function () { if (gen !== audGen) return; onend && onend(); };
    if (timed) {
      a.ontimeupdate = function () {
        if (gen !== audGen) return;
        var t = a.currentTime, i = 0;
        for (var k = 0; k < pg.w.length; k++) { if (t >= pg.w[k][0]) i = k; else break; }
        highlight(i);
      };
    } else {
      var n = document.querySelectorAll('.text .w').length;
      var tick = function () {
        if (gen !== audGen || !audio) return;
        var d = a.duration || 1;
        highlight(Math.min(n - 1, Math.floor((a.currentTime / d) * n)));
        if (!a.paused && !a.ended) raf = requestAnimationFrame(tick);
      };
      a.onloadedmetadata = function () { raf = requestAnimationFrame(tick); };
    }
    a.play().catch(function () { onend && onend(); });
  }

  /* ---------- read ---------- */
  function renderRead() {
    var pg = B.pages[pi];
    var c = el('div', 'card');
    c.innerHTML = '<div class="media"><img alt=""></div>' +
      '<div class="h"></div><div class="text"></div>' +
      '<div class="bar"><button class="b" id="prev">◀</button><div class="sp"></div>' +
      '<span class="hint" id="cnt"></span><div class="sp"></div>' +
      '<button class="b primary" id="next" disabled>Next ▶</button></div>' +
      '<div class="gate" id="gate"></div>';
    $('#stage').innerHTML = ''; $('#stage').appendChild(c);
    $('img', c).src = asset('p' + (pi + 1) + '.jpg');
    addClip($('.media', c), pi + 1);
    $('.h', c).textContent = pg.h || '';
    if (!pg.h) $('.h', c).classList.add('hidden');
    renderText($('.text', c), pg.t, pi);
    $('#cnt', c).textContent = (pi + 1) + ' / ' + B.pages.length;
    $('#prev', c).onclick = function () { if (pi > 0) { pi--; renderRead(); } };
    var nb = $('#next', c), gate = $('#gate', c);
    nb.onclick = function () { if (pi < B.pages.length - 1) { pi++; renderRead(); } else endPages('read'); };
    var need = Math.min(12, Math.max(5, Math.round((pg.t || '').split(/\s+/).length / 4)));
    readLeft = need;
    if (readTimer) clearInterval(readTimer);
    gate.textContent = 'Look at the page for ' + readLeft + ' more second' + (readLeft > 1 ? 's' : '') + '.';
    readTimer = setInterval(function () {
      readLeft--;
      if (readLeft <= 0) {
        clearInterval(readTimer); readTimer = null;
        gate.textContent = ''; nb.disabled = false;
        if (pi === B.pages.length - 1) nb.textContent = 'Finish ▶';
      } else gate.textContent = 'Look at the page for ' + readLeft + ' more second' + (readLeft > 1 ? 's' : '') + '.';
    }, 1000);
  }

  /* ---------- song ---------- */
  function renderSong() {
    var pg = B.pages[pi];
    var c = el('div', 'card');
    c.innerHTML = '<div class="media"><img alt=""></div><div class="text"></div>' +
      '<div class="bar"><button class="b" id="play">▶ Sing it again</button><div class="sp"></div>' +
      '<button class="b primary" id="next">Next ▶</button></div>' +
      '<div class="gate">Singing is optional. Tap Next when you like.</div>';
    $('#stage').innerHTML = ''; $('#stage').appendChild(c);
    $('img', c).src = asset('p' + (pi + 1) + '.jpg');
    renderText($('.text', c), pg.t, pi);
    var play = function () {
      stopAudio();
      var a = new Audio(asset('p' + (pi + 1) + '-song.mp3')); audio = a;
      a.play().catch(function () {});
    };
    $('#play', c).onclick = play;
    $('#next', c).onclick = function () { if (pi < B.pages.length - 1) { pi++; renderSong(); play(); } else endPages('song'); };
    play();
  }

  /* ---------- quiz ---------- */
  function renderQuiz() {
    if (qi >= B.quiz.length) return finishQuiz();
    var q = B.quiz[qi];
    var c = el('div', 'card quiz');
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
    $('#next', c).onclick = function () { qi++; renderQuiz(); };
    $('#hear', c).onclick = function () {
      stopAudio();
      var a = new Audio(asset('q' + (qi + 1) + '.mp3')); audio = a;
      a.play().catch(function () { speak(q.q); });
    };
    if (qLocked) { qLocked = false; }
  }
  function finishQuiz() {
    var right = 0;
    B.quiz.forEach(function (q, i) { if (answers[i] === q.answer) right++; });
    setState({ quiz: { right: right, total: B.quiz.length }, doneQuiz: true });
    scorePost('quiz', right, B.quiz.length);
    var c = el('div', 'card finish');
    var pct = Math.round(100 * right / B.quiz.length);
    c.innerHTML = '<h2>' + right + ' out of ' + B.quiz.length + '</h2><p class="hint">' + pct + '% correct</p>';
    if (steps.indexOf('say') > -1 && !st().sayDone) {
      var b = el('button', 'b primary', 'Practise speaking ▶');
      b.style.cssText = 'margin-top:16px;width:100%';
      b.onclick = function () { var i = steps.indexOf('say'); step = i; si = 0; paintTabs(); renderSay(); };
      c.appendChild(b);
    } else {
      var h = el('button', 'b', 'Back to the shelf');
      h.style.cssText = 'margin-top:16px;width:100%';
      h.onclick = function () { location.href = '../../index.html'; };
      c.appendChild(h);
      setState({ done: true });
    }
    $('#stage').innerHTML = ''; $('#stage').appendChild(c);
  }

  /* ---------- say it (levels aa to E) ---------- */
  function renderSay() {
    if (!sayLines.length) sayLines = B.pages.map(function (p) { return p.t; }).filter(function (t) { return (t || '').trim(); });
    if (si >= sayLines.length) return finishSay();
    var line = sayLines[si];
    var c = el('div', 'card say');
    c.innerHTML = '<div class="hint">Say it · ' + (si + 1) + ' of ' + sayLines.length + '</div>' +
      '<div class="sayline"></div>' +
      '<button class="mic" id="mic">🎙️</button>' +
      '<div class="score" id="sc"></div>' +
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
    mic.disabled = true; sc.textContent = 'Listening…';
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
  function grade(blob, line, c) {
    var sc = $('#sc', c), mic = $('#mic', c), nb = $('#next', c);
    sc.textContent = 'Checking…';
    if (!window.MRJPronounce) { sc.textContent = 'Scoring engine missing.'; mic.disabled = false; return; }
    MRJPronounce.setBase('https://mrjkorea.github.io/pronounce/');
    MRJPronounce.load().then(function () { return MRJPronounce.grade(blob, line); })
      .then(function (j) {
        mic.disabled = false;
        if (!j || !j.overall) { sc.textContent = 'Try again.'; return; }
        var s = Math.round(100 * (j.overall.score || 0));
        sayScores[si] = s; $('#sc', c).textContent = s + '% · ' + (j.overall.band || '');
        var ss = Object.assign({}, st().sayScores || {}); ss[si] = s; setState({ sayScores: ss });
        scorePost('say-' + (si + 1), s, 100);
        if (nb) { nb.disabled = false; }
      })
      .catch(function () { sc.textContent = 'Could not check. Tap again.'; mic.disabled = false; });
  }
  function finishSay() {
    setState({ sayDone: true, done: true });
    var c = el('div', 'card finish');
    c.innerHTML = '<h2>Great speaking</h2><p class="hint">You finished the whole book.</p>';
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
    if (s === 'listen') return renderListen();
    if (s === 'read') return renderRead();
    if (s === 'song') return renderSong();
    if (s === 'quiz') return renderQuiz();
    if (s === 'say') return renderSay();
  }

  /* ---------- how to ---------- */
  function howTo() {
    var d = el('div', 'sheet');
    d.innerHTML = '<div class="in"><h2>How this book works</h2><ol>' +
      '<li><b>Listen.</b> Listen to each page. Next opens when the page has been read to you.</li>' +
      '<li><b>Read.</b> Look at the page. Tap any word to hear it.</li>' +
      (B.skills && B.skills.song ? '<li><b>Song.</b> Sing along if you want. It is optional.</li>' : '') +
      '<li><b>Quiz.</b> Answer every question. You see your score at the end.</li>' +
      (B.skills && B.skills.say ? '<li><b>Say it.</b> Record the page and get a score. You can skip.</li>' : '') +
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
      $('.bcover p').textContent = B.pages.length + ' pages · ' + steps.map(function (s) { return { listen: 'listen', read: 'read', song: 'sing', quiz: 'quiz', say: 'speak' }[s]; }).join(', ');
      $('.back').onclick = function () { location.href = '../../index.html'; };
      $('#open').onclick = function () { $('#cover').classList.add('hidden'); $('#main').classList.remove('hidden'); go(0); };
      $('#help').onclick = howTo;
      local(); local();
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
