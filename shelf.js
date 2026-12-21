/* Leveled reader shelf: one level at a time, and finished-book marks. */
(function () {
  'use strict';
  var wrap = document.querySelector('.wrap');
  if (!wrap) return;
  var shelves = Array.prototype.slice.call(document.querySelectorAll('.shelf[id^="lv-"]'));
  if (!shelves.length) return;
  var cloudBooks = {};
  var packLoaded = false;
  wrap.classList.add('one-level');

  function shelfLevel(sh) { return sh.id.slice(3); }
  function shelfName(sh) {
    var h = sh.querySelector('h2');
    var name = h && h.firstChild ? String(h.firstChild.textContent || '').trim() : shelfLevel(sh);
    var lv = shelfLevel(sh);
    var same = shelves.filter(function (x) {
      var hh = x.querySelector('h2');
      var nn = hh && hh.firstChild ? String(hh.firstChild.textContent || '').trim() : shelfLevel(x);
      return nn === name;
    }).length > 1;
    if (same || /^Z[12]$/.test(lv)) name = name + ' \u00b7 ' + lv;
    return name;
  }
  function shelfCount(sh) {
    var h = sh.querySelector('h2 small');
    return h ? String(h.textContent || '').trim() : '';
  }

  /* Level selector: only the chosen level's shelf is shown. */
  var bar = document.createElement('div');
  bar.className = 'levelbar';
  bar.setAttribute('role', 'tablist');
  bar.setAttribute('aria-label', 'Choose a reading level');
  shelves.forEach(function (sh) {
    var lv = shelfLevel(sh);
    var label = shelfName(sh);
    var h = sh.querySelector('h2');
    if (h && h.firstChild && label !== String(h.firstChild.textContent || '').trim()) {
      h.firstChild.textContent = label + ' ';
    }
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'leveltab';
    b.dataset.level = sh.id;
    b.setAttribute('role', 'tab');
    b.innerHTML = '<span class="lt-name"></span><span class="lt-count"></span>';
    b.querySelector('.lt-name').textContent = label;
    b.querySelector('.lt-count').textContent = shelfCount(sh);
    b.onclick = function () { activate(sh.id, true); };
    bar.appendChild(b);
  });
  wrap.insertBefore(bar, shelves[0]);

  var links = Array.prototype.slice.call(document.querySelectorAll('.booklink'));
  function currentShelf() {
    var on = document.querySelector('.shelf.on');
    return on ? on.id.slice(3) : '';
  }
  function activate(id, save) {
    var found = false;
    shelves.forEach(function (sh) { if (sh.id === id) found = true; });
    if (!found) return;
    shelves.forEach(function (sh) {
      var on = sh.id === id;
      sh.classList.toggle('on', on);
      sh.style.display = on ? '' : 'none';
    });
    Array.prototype.forEach.call(bar.children, function (b) {
      var on = b.dataset.level === id;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    if (save) {
      try { localStorage.setItem('rdr:shelf', id); } catch (e) {}
      try { history.replaceState(null, '', '#' + id); } catch (e) { location.hash = id; }
    }
    paintDone(doneBooks());
  }

  var initial = '';
  try { initial = localStorage.getItem('rdr:shelf') || ''; } catch (e) {}
  var hash = String(location.hash || '').replace(/^#/, '');
  if (hash && document.getElementById(hash)) initial = hash;
  if (!initial || !document.getElementById(initial)) initial = shelves[0].id;
  var para = wrap.querySelector('.lhead p');
  if (para) para.textContent = 'Pick one level at a time, then pick a book. ' + shelves.length + ' levels in this library.';
  activate(initial, false);

  /* Remember the shelf a student left from, so Back returns to the same level. */
  links.forEach(function (a) {
    a.addEventListener('click', function () {
      var lv = currentShelf();
      if (lv) { try { localStorage.setItem('rdr:shelf', 'lv-' + lv); } catch (e) {} }
    });
  });

  /* Finished books: same pack as the player (local cache + online readers pack). */
  function studentScope() {
    try { return window.MRJ_AUTH && MRJ_AUTH.student ? String(MRJ_AUTH.student() || '').trim().toLowerCase().replace(/\s+/g, ' ') : ''; } catch (e) { return ''; }
  }
  function quizComplete(b) {
    if (!b) return false;
    if (b.doneQuiz) return true;
    var qz = b.quiz || {};
    if (qz.perfect) return true;
    var n = Array.isArray(qz.attempts) ? qz.attempts.length : (Number(qz.attemptsCount) || 0);
    return n >= 3;
  }
  function bookComplete(b) {
    if (!b) return false;
    if (quizComplete(b)) return true;
    if (b.quiz && ((b.quiz.attempts && b.quiz.attempts.length) || b.quiz.last)) return false;
    return !!b.done;
  }
  function localDoneBooks() {
    var out = {}, sc = studentScope(), prefix = sc ? 'rdr:' + sc + ':' : '';
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (!k || k.indexOf('rdr:') !== 0 || !/:p$/.test(k)) continue;
        if (sc) {
          if (k.indexOf(prefix) !== 0 || !/^[^:]+:p$/.test(k.slice(prefix.length))) continue;
        } else if (!/^rdr:[^:]+:p$/.test(k)) {
          continue;
        }
        try {
          var o = JSON.parse(localStorage.getItem(k) || '{}');
          if (o && o.books) {
            Object.keys(o.books).forEach(function (id) {
              var b = o.books[id];
              if (bookComplete(b)) out[id] = b;
            });
          }
        } catch (e) {}
      }
    } catch (e) {}
    return out;
  }
  function doneBooks() {
    var out = localDoneBooks();
    Object.keys(cloudBooks || {}).forEach(function (id) {
      if (bookComplete(cloudBooks[id])) out[id] = cloudBooks[id];
    });
    return out;
  }
  function bookIdFromHref(href) {
    var m = String(href || '').match(/(?:^|\/)b\/([^\/]+)\/index\.html/);
    return m ? decodeURIComponent(m[1]) : '';
  }
  function paintDone(books) {
    books = books || {};
    links.forEach(function (a) {
      var id = bookIdFromHref(a.getAttribute('href'));
      if (!id) return;
      var done = !!(books[id] && bookComplete(books[id]));
      a.classList.toggle('done', done);
      if (done) {
        if (!a.querySelector('.donebadge')) {
          var cv = a.querySelector('.cover');
          if (cv) {
            var badge = document.createElement('span');
            badge.className = 'donebadge';
            badge.textContent = '\u2713 Complete';
            cv.appendChild(badge);
          }
        }
        var meta = a.querySelector('.meta');
        if (meta && !meta.querySelector('.pill.done')) {
          var pill = document.createElement('span');
          pill.className = 'pill done';
          pill.textContent = '\u2713 Complete';
          meta.appendChild(pill);
        }
      }
    });
  }
  paintDone(doneBooks());

  function authCanLoad() {
    return !!(window.MRJ_AUTH && typeof MRJ_AUTH.loadPack === 'function');
  }
  function loadCloud() {
    if (packLoaded || !authCanLoad()) return;
    packLoaded = true;
    try {
      MRJ_AUTH.loadPack('readers').then(function (r) {
        if (r && r.progress_json) {
          var j = JSON.parse(r.progress_json);
          if (j && j.books) {
            cloudBooks = j.books;
            paintDone(doneBooks());
          }
        }
      }).catch(function () { packLoaded = false; });
    } catch (e) { packLoaded = false; }
  }
  function maybeLoadPack() {
    paintDone(doneBooks());
    loadCloud();
  }
  document.addEventListener('mrj-auth-ready', maybeLoadPack);
  if (authCanLoad()) maybeLoadPack();
  window.addEventListener('pageshow', function () { paintDone(doneBooks()); });
  window.addEventListener('storage', function () { paintDone(doneBooks()); });
})();
