/* 로뎀나무교회 휴대폰 관리 앱
   - 로그인: DecapBridge (PC 관리 화면 /admin 과 같은 계정)
   - 저장: DecapBridge git-gateway 를 통해 GitHub 에 커밋 → GitHub Pages 가 1~3분 뒤 반영
   - 사진과 목록(content/*.json)을 한 번의 커밋으로 함께 저장합니다. */
(function () {
  'use strict';

  var SITE = '1b82606c-0763-4285-a29c-a690dddef790';
  var AUTH = 'https://auth.decapbridge.com/sites/' + SITE;
  var API = 'https://gateway.decapbridge.com/github';
  var BRANCH = 'main';
  var KEY = 'rodem-app-user';
  var REDIRECT = location.origin + location.pathname;

  var $ = function (s) { return document.querySelector(s); };
  var view = $('#view');
  var fresh = {};          /* 방금 올린 사진: 경로 → 미리보기 주소 (홈페이지 반영 전에도 보이게) */
  var cache = {};          /* 마지막으로 읽은 목록 */
  var installEvent = null;

  /* ---------- 화면 도구 ---------- */
  function h(tag, attrs) {
    var e = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) return;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), v);
      else if (k === 'value') e.value = v;
      else if (k === 'checked') e.checked = !!v;
      else e.setAttribute(k, v === true ? '' : v);
    });
    Array.prototype.slice.call(arguments, 2).forEach(function add(c) {
      if (c == null || c === false) return;
      if (Array.isArray(c)) return c.forEach(add);
      e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    });
    return e;
  }
  function screen(title, nodes, back) {
    $('#title').textContent = title;
    $('#back').hidden = !back;
    view.textContent = '';
    nodes.forEach(function (n) { if (n) view.appendChild(n); });
    window.scrollTo(0, 0);
  }
  function busy(text) { $('#busy').hidden = !text; $('#busyText').textContent = text || ''; }
  var toastTimer;
  function toast(msg, kind, keep) {
    var t = $('#toast');
    t.textContent = msg; t.className = 'toast' + (kind ? ' is-' + kind : ''); t.hidden = false;
    clearTimeout(toastTimer);
    if (!keep) toastTimer = setTimeout(function () { t.hidden = true; }, 6000);
  }
  function fail(err) {
    busy('');
    if (err && err.message === 'LOGIN') { logout(); toast('로그인 시간이 지났습니다. 다시 로그인해 주세요.', 'error'); return; }
    console.error(err);
    toast('저장하지 못했습니다.\n' + (err && err.message ? err.message : err), 'error');
  }

  /* ---------- 날짜 ---------- */
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function iso(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function today() { return iso(new Date()); }
  function sunday() { var d = new Date(); d.setDate(d.getDate() + ((7 - d.getDay()) % 7)); return iso(d); }  /* 오늘이 주일이면 오늘, 아니면 다가오는 주일 */
  function korean(s) { var m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(s || ''); return m ? m[1] + '년 ' + +m[2] + '월 ' + +m[3] + '일' : (s || '날짜 없음'); }
  function dotted(s) { var m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(s || ''); return m ? m[1] + '. ' + +m[2] + '. ' + +m[3] + '.' : ''; }

  /* ---------- 로그인 (PKCE) ---------- */
  function load() { try { return JSON.parse(localStorage.getItem(KEY)); } catch (e) { return null; } }
  function save(u) { localStorage.setItem(KEY, JSON.stringify(u)); }
  function logout() { localStorage.removeItem(KEY); showLogin(); }
  function b64url(bytes) { return btoa(String.fromCharCode.apply(null, bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  function random(n) { return b64url(crypto.getRandomValues(new Uint8Array(n))); }

  function login() {
    var verifier = random(64), nonce = random(16);
    localStorage.setItem('rodem-app-pkce', JSON.stringify({ verifier: verifier, nonce: nonce, redirect: REDIRECT, at: Date.now() }));
    crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)).then(function (hash) {
      var q = new URLSearchParams({
        client_id: '', redirect_uri: REDIRECT, response_type: 'code', scope: 'openid email',
        state: JSON.stringify({ auth_type: 'pkce', nonce: nonce }),
        code_challenge_method: 'S256', code_challenge: b64url(new Uint8Array(hash))
      });
      location.assign(AUTH + '/pkce?' + q);
    });
  }
  function claims(token) {
    try {
      var p = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(p), function (c) { return c.charCodeAt(0); })));
    } catch (e) { return {}; }
  }
  function requestToken(body) {
    return fetch(AUTH + '/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8' },
      body: new URLSearchParams(body).toString()
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok || !d.access_token) throw new Error(d.error_description || d.error || ('로그인 실패 ' + r.status));
        var old = load() || {}, c = Object.assign({}, claims(d.access_token), claims(d.id_token || '..'));
        var meta = c.user_metadata || {};
        var email = c.email || old.email || '';
        var user = {
          token: d.access_token, refresh: d.refresh_token || old.refresh || '', email: email,
          name: c.name || c.full_name || meta.full_name || [c.first_name, c.last_name].filter(Boolean).join(' ') || old.name || email.split('@')[0]
        };
        save(user);
        return user;
      });
    });
  }
  function finishLogin() {
    var p = new URLSearchParams(location.search);
    if (!p.has('code') && !p.has('error')) return Promise.resolve();
    var saved = {}; try { saved = JSON.parse(localStorage.getItem('rodem-app-pkce')) || {}; } catch (e) { /* 무시 */ }
    history.replaceState(null, '', location.pathname);
    localStorage.removeItem('rodem-app-pkce');
    if (p.has('error')) return Promise.reject(new Error(p.get('error_description') || p.get('error')));
    var nonce = ''; try { nonce = JSON.parse(p.get('state').replace(/\\"/g, '"')).nonce; } catch (e) { /* 무시 */ }
    if (!saved.verifier || nonce !== saved.nonce) return Promise.reject(new Error('로그인 정보가 맞지 않습니다. 다시 눌러 주세요.'));
    return requestToken({ client_id: '', grant_type: 'authorization_code', code: p.get('code'), redirect_uri: saved.redirect || REDIRECT, code_verifier: saved.verifier });
  }
  var refreshing = null;
  function refresh() {
    var u = load();
    if (!u || !u.refresh) return Promise.reject(new Error('LOGIN'));
    if (!refreshing) {
      refreshing = requestToken({ client_id: '', grant_type: 'refresh_token', refresh_token: u.refresh, redirect_uri: REDIRECT })
        .then(function (x) { refreshing = null; return x; }, function () { refreshing = null; throw new Error('LOGIN'); });
    }
    return refreshing;
  }

  /* ---------- GitHub (git-gateway) ---------- */
  function api(method, path, body, retried) {
    var u = load();
    if (!u) return Promise.reject(new Error('LOGIN'));
    return fetch(API + path, {
      method: method, cache: 'no-store',
      headers: { Authorization: 'Bearer ' + u.token, 'Content-Type': 'application/json; charset=utf-8' },
      body: body ? JSON.stringify(body) : undefined
    }).then(function (r) {
      if (r.status === 401 && !retried) return refresh().then(function () { return api(method, path, body, true); });
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (r.status === 401) throw new Error('LOGIN');
        if (!r.ok) { var e = new Error((d.message || d.msg || '서버 오류') + ' (' + r.status + ')'); e.status = r.status; throw e; }
        return d;
      });
    });
  }
  function fromBase64(s) { return new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, '')), function (c) { return c.charCodeAt(0); })); }

  /* 지금 저장소의 맨 최신 상태를 읽습니다 */
  function snapshot(name) {
    var snap = {};
    return api('GET', '/branches/' + BRANCH).then(function (b) {
      snap.head = b.commit.sha; snap.tree = b.commit.commit.tree.sha;
      return api('GET', '/git/trees/' + snap.tree + '?recursive=1');
    }).then(function (t) {
      var file = t.tree.filter(function (x) { return x.path === 'content/' + name + '.json'; })[0];
      if (!file) throw new Error(name + '.json 파일을 찾을 수 없습니다.');
      return api('GET', '/git/blobs/' + file.sha);
    }).then(function (blob) {
      snap.data = JSON.parse(fromBase64(blob.content).replace(/^\uFEFF/, ''));
      cache[name] = snap.data;
      return snap;
    });
  }

  /* 사진 + 목록을 한 번에 저장. 그 사이 다른 사람이 저장했으면 최신 내용 위에 다시 적용합니다. */
  function commit(name, message, change, photos) {
    var user = load();
    var uploaded = (photos || []).reduce(function (chain, p) {
      return chain.then(function (list) {
        return api('POST', '/git/blobs', { content: p.base64, encoding: 'base64' }).then(function (b) {
          list.push({ path: p.path, mode: '100644', type: 'blob', sha: b.sha });
          return list;
        });
      });
    }, Promise.resolve([]));

    return uploaded.then(function (files) {
      var attempt = function (n) {
        return snapshot(name).then(function (snap) {
          change(snap.data);
          var tree = files.concat([{ path: 'content/' + name + '.json', mode: '100644', type: 'blob', content: JSON.stringify(snap.data, null, 2) + '\n' }]);
          return api('POST', '/git/trees', { base_tree: snap.tree, tree: tree }).then(function (t) {
            var c = { message: message + ' (휴대폰 앱)', tree: t.sha, parents: [snap.head] };
            if (user.email) c.author = { name: user.name || user.email, email: user.email, date: new Date().toISOString() };
            return api('POST', '/git/commits', c);
          }).then(function (c) {
            return api('PATCH', '/git/refs/heads/' + BRANCH, { sha: c.sha, force: false });
          }).then(function () { cache[name] = snap.data; return snap.data; });
        }).catch(function (e) {
          if (n < 3 && (e.status === 422 || e.status === 409)) return attempt(n + 1);
          throw e;
        });
      };
      return attempt(1);
    });
  }

  /* 홈페이지에 반영됐는지 확인해서 알려 줍니다 */
  var watching = 0;
  function watch(name, data) {
    var my = ++watching, want = JSON.stringify(data), tries = 0;
    toast('저장했습니다.\n홈페이지에는 1~3분 뒤에 반영됩니다.', 'ok', true);
    var look = function () {
      if (my !== watching) return;
      fetch('../../content/' + name + '.json?t=' + Date.now(), { cache: 'no-store' })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          if (my !== watching) return;
          if (JSON.stringify(j) === want) return toast('홈페이지에 반영됐습니다. ✓', 'ok');
          if (++tries < 30) setTimeout(look, 10000);
          else toast('저장은 됐습니다. 반영이 늦어지고 있으니 잠시 뒤 홈페이지를 확인해 주세요.', 'ok');
        })
        .catch(function () { if (++tries < 30) setTimeout(look, 10000); });
    };
    setTimeout(look, 20000);
  }
  function done(name, data) { busy(''); watch(name, data); }

  /* ---------- 사진 ---------- */
  function shrink(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file), img = new Image();
      img.onerror = function () { reject(new Error('이 사진 형식은 열 수 없습니다: ' + file.name)); };
      img.onload = function () {
        var scale = Math.min(1, 2000 / Math.max(img.naturalWidth, img.naturalHeight));
        var finish = function (blob) {
          var fr = new FileReader();
          fr.onload = function () { resolve({ base64: String(fr.result).split(',')[1], preview: URL.createObjectURL(blob) }); URL.revokeObjectURL(url); };
          fr.onerror = function () { reject(new Error('사진을 읽지 못했습니다.')); };
          fr.readAsDataURL(blob);
        };
        if (scale === 1 && file.type === 'image/jpeg' && file.size <= 1024 * 1024) return finish(file);
        var c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
        var x = c.getContext('2d');
        x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
        x.drawImage(img, 0, 0, c.width, c.height);
        c.toBlob(function (b) { b ? finish(b) : reject(new Error('사진을 줄이지 못했습니다.')); }, 'image/jpeg', 0.85);
      };
      img.src = url;
    });
  }
  function prepare(files, prefix) {
    var stamp = Date.now().toString(36);
    return files.reduce(function (chain, f, i) {
      return chain.then(function (list) {
        return shrink(f).then(function (p) {
          p.path = 'assets/img/uploads/' + prefix + '-' + stamp + '-' + (i + 1) + '.jpg';
          fresh[p.path] = p.preview;
          list.push(p);
          return list;
        });
      });
    }, Promise.resolve([]));
  }
  function src(path) {
    var p = String(path || '').replace(/^\/+/, '');
    return fresh[p] || (p ? '../../' + encodeURI(p) : '');
  }

  /* 목록 화면 공통: 읽어 와서 그리기 */
  function openList(title, name, draw) {
    screen(title, [h('p', { class: 'note', text: '불러오는 중…' })], true);
    snapshot(name).then(function (s) { draw(s.data); }).catch(function (e) {
      if (e.message === 'LOGIN') return fail(e);
      screen(title, [h('div', { class: 'card warn' }, h('p', { text: '목록을 불러오지 못했습니다. ' + e.message })),
        h('button', { class: 'btn', text: '다시 시도', onclick: function () { openList(title, name, draw); } })], true);
    });
  }
  /* 목록에서 한 항목을 같은 내용으로 찾아 지웁니다 (그 사이 순서가 바뀌어도 안전) */
  function removeSame(list, item) {
    var key = JSON.stringify(item);
    for (var i = 0; i < list.length; i++) if (JSON.stringify(list[i]) === key) return list.splice(i, 1);
  }

  /* ---------- 처음 화면 ---------- */
  function inApp() { return /KAKAOTALK|NAVER\(|Instagram|FBAN|FBAV|Line\//i.test(navigator.userAgent); }
  function inAppCard() {
    if (!inApp()) return null;
    return h('div', { class: 'card warn' },
      h('p', { text: '카카오톡·네이버 안에서 열면 로그인이 안 되거나 홈 화면에 추가할 수 없습니다. 크롬(아이폰은 사파리)으로 열어 주세요.' }),
      h('button', { class: 'btn', text: '기본 브라우저로 열기', style: 'margin-top:12px', onclick: function () {
        if (/KAKAOTALK/i.test(navigator.userAgent)) location.href = 'kakaotalk://web/openExternal?url=' + encodeURIComponent(REDIRECT);
        else toast('오른쪽 아래(또는 위) 메뉴에서 "다른 브라우저로 열기"를 눌러 주세요.');
      } }));
  }
  function installCard() {
    if (window.matchMedia('(display-mode: standalone)').matches || navigator.standalone) return null;
    var ios = /iPhone|iPad|iPod/i.test(navigator.userAgent);
    return h('div', { class: 'card', style: 'margin-top:14px' },
      h('b', { text: '앱처럼 쓰기' }),
      h('p', { class: 'note', text: ios ? '사파리 아래의 공유 버튼(□↑) → "홈 화면에 추가"를 누르면 아이콘이 생깁니다.' : '크롬 오른쪽 위 ⋮ → "홈 화면에 추가"(또는 "앱 설치")를 누르면 아이콘이 생깁니다.' }),
      installEvent ? h('button', { class: 'btn btn--soft', style: 'margin-top:12px', text: '지금 설치', onclick: function () { installEvent.prompt(); installEvent = null; home(); } }) : null);
  }
  function showLogin() {
    $('#logout').hidden = true;
    screen('로뎀 관리', [
      inAppCard(),
      h('div', { class: 'card' },
        h('h2', { text: '로뎀나무교회 홈페이지 관리' }),
        h('p', { class: 'note', style: 'margin-bottom:16px', text: '초대받은 이메일로 로그인하면 주보와 사진을 올릴 수 있습니다.' }),
        h('button', { class: 'btn', text: '로그인', onclick: login })),
      installCard()
    ]);
  }
  function tile(icon, name, desc, fn, main) {
    return h('button', { class: 'tile' + (main ? ' tile--main' : ''), onclick: fn }, h('i', { text: icon }), h('b', { text: name }), h('small', { text: desc }));
  }
  function home() {
    $('#logout').hidden = false;
    var u = load() || {};
    screen('로뎀 관리', [
      inAppCard(),
      h('p', { class: 'note', style: 'margin-bottom:12px', text: (u.name ? u.name + '님, ' : '') + '무엇을 올릴까요?' }),
      h('div', { class: 'menu' },
        tile('📰', '주보 올리기', '앞면·뒷면 사진만 고르면 날짜는 자동', bulletin, true),
        tile('🖼️', '갤러리 사진', '행사 사진 올리기·지우기', gallery),
        tile('📌', '공지·행사', '포스터와 안내', notices),
        tile('▶️', '설교 영상', '유튜브 주소 붙여넣기', sermons),
        tile('🏠', '홈페이지 보기', 'www.rodemin.kr', function () { location.href = '../../'; })),
      installCard(),
      h('p', { class: 'note', style: 'margin-top:20px' }, '예배 시간·섬기는 사람들은 ', h('a', { href: '../?pc=1', text: 'PC 관리 화면' }), '에서 고칩니다.')
    ]);
  }

  /* ---------- 주보 ---------- */
  function weeksOf(items) {
    var by = {}, out = [];
    (items || []).forEach(function (it) {
      var k = it.date || it.title || it.image;
      if (!by[k]) { by[k] = { key: k, date: it.date, pages: [] }; out.push(by[k]); }
      by[k].pages.push(it);
    });
    return out.sort(function (a, b) { return String(b.date || '').localeCompare(String(a.date || '')); });
  }
  function bulletin() {
    openList('주보 올리기', 'bulletin', function draw(data) {
      var pages = [null, null];
      var date = h('input', { type: 'date', value: sunday() });
      var slots = h('div', { class: 'slots' });
      var submit = h('button', { class: 'btn', text: '홈페이지에 게시하기', disabled: true });
      var both = h('input', { type: 'file', accept: 'image/*', multiple: true, id: 'both' });
      var paint = function () {
        slots.textContent = '';
        ['앞면', '뒷면'].forEach(function (side, i) {
          var input = h('input', { type: 'file', accept: 'image/*', onchange: function () { if (input.files[0]) { pages[i] = input.files[0]; paint(); } } });
          slots.appendChild(h('label', { class: 'slot' }, input,
            pages[i] ? [h('img', { src: URL.createObjectURL(pages[i]), alt: side }), h('em', { text: side })]
              : ['＋ ' + side, h('span', { text: i === 0 ? '표지·교회소식' : '예배순서·칼럼' })]));
        });
        submit.disabled = !(pages[0] || pages[1]);
      };
      both.addEventListener('change', function () {
        /* 확장자를 뺀 이름 순 (카카오톡: xxx.jpg 가 앞면, xxx_01.jpg 가 뒷면) */
        var stem = function (x) { return x.name.replace(/\.\w+$/, ''); };
        var f = Array.prototype.slice.call(both.files).sort(function (a, b) { var p = stem(a), q = stem(b); return p < q ? -1 : p > q ? 1 : 0; });
        if (f.length > 2) toast('사진은 2장까지입니다. 앞의 2장만 넣었습니다.');
        if (f.length === 1) pages[pages[0] ? 1 : 0] = f[0]; else if (f.length) pages = [f[0], f[1]];
        paint();
      });
      submit.addEventListener('click', function () {
        var day = date.value;
        if (!day) return toast('날짜를 넣어 주세요.', 'error');
        var old = data.items.filter(function (x) { return x.date === day; });
        var sides = [0, 1].filter(function (i) { return pages[i]; });
        if (!old.length && sides.length < 2 && !confirm((pages[0] ? '앞면' : '뒷면') + ' 1장만 게시할까요?')) return;
        if (old.length && !confirm(korean(day) + ' 주보가 이미 있습니다. 새 사진으로 바꿀까요?')) return;
        busy('사진을 올리는 중…');
        prepare(sides.map(function (i) { return pages[i]; }), 'bulletin-' + day).then(function (photos) {
          return commit('bulletin', '주보 올리기 ' + day, function (d) {
            var keep = d.items.filter(function (x) { return x.date === day; });
            var made = sides.map(function (i, n) {
              return { side: i, item: { title: korean(day) + ' 주보 - ' + (i ? '뒷면' : '앞면'), date: day, image: '/' + photos[n].path } };
            });
            var next = [0, 1].map(function (i) {
              var m = made.filter(function (x) { return x.side === i; })[0];
              return m ? m.item : keep.filter(function (x) { return String(x.title).indexOf(i ? '뒷면' : '앞면') >= 0; })[0];
            }).filter(Boolean);
            d.items = next.concat(d.items.filter(function (x) { return x.date !== day; }))
              .map(function (x, n) { return { x: x, n: n }; })
              .sort(function (a, b) { return String(b.x.date || '').localeCompare(String(a.x.date || '')) || a.n - b.n; })
              .map(function (w) { return w.x; });
          }, photos);
        }).then(function (d) { done('bulletin', d); draw(d); }).catch(fail);
      });

      var list = weeksOf(data.items).slice(0, 12).map(function (w) {
        return h('div', { class: 'week' },
          h('div', { class: 'row' }, h('b', { text: korean(w.date) }),
            h('button', { class: 'btn btn--del', text: '삭제', onclick: function () {
              if (!confirm(korean(w.date) + ' 주보를 홈페이지에서 지울까요?')) return;
              busy('지우는 중…');
              commit('bulletin', '주보 삭제 ' + (w.date || ''), function (d) { w.pages.forEach(function (p) { removeSame(d.items, p); }); })
                .then(function (d) { done('bulletin', d); draw(d); }).catch(fail);
            } })),
          h('div', { class: 'thumbs' }, w.pages.map(function (p) { return h('img', { src: src(p.image), alt: p.title || '주보', loading: 'lazy' }); })));
      });

      paint();
      screen('주보 올리기', [
        h('div', { class: 'card' },
          h('label', { text: '주일 날짜 (자동)' }), date,
          slots,
          h('label', { class: 'btn btn--soft', for: 'both' }, '📷 사진 2장 한꺼번에 고르기'), both,
          h('button', { class: 'btn btn--soft', text: '⇄ 앞면·뒷면 바꾸기', style: 'margin:10px 0', onclick: function () { pages.reverse(); paint(); } }),
          submit),
        h('h2', { text: '올라가 있는 주보' })
      ].concat(list), true);
    });
  }

  /* ---------- 갤러리 ---------- */
  function gallery() {
    openList('갤러리 사진', 'gallery', function draw(data) {
      var picked = [];
      var caption = h('input', { type: 'text', placeholder: '예: 2027 신년 예배 (비워 두어도 됩니다)' });
      var count = h('p', { class: 'note' });
      var submit = h('button', { class: 'btn', text: '홈페이지에 게시하기', disabled: true, style: 'margin-top:12px' });
      var input = h('input', { type: 'file', accept: 'image/*', multiple: true, id: 'many', onchange: function () {
        picked = Array.prototype.slice.call(input.files).slice(0, 20);
        count.textContent = picked.length ? picked.length + '장을 골랐습니다.' + (input.files.length > 20 ? ' (한 번에 20장까지)' : '') : '';
        submit.disabled = !picked.length;
      } });
      submit.addEventListener('click', function () {
        var text = caption.value.trim();
        busy('사진 ' + picked.length + '장을 올리는 중…');
        prepare(picked, 'gallery').then(function (photos) {
          return commit('gallery', '갤러리 사진 ' + photos.length + '장', function (d) {
            d.items = photos.map(function (p) { return { image: '/' + p.path, caption: text }; }).concat(d.items || []);
          }, photos);
        }).then(function (d) { done('gallery', d); draw(d); }).catch(fail);
      });
      var grid = h('div', { class: 'grid' }, (data.items || []).map(function (it) {
        return h('div', { class: 'pic' },
          h('img', { src: src(it.image), alt: it.caption || '사진', loading: 'lazy' }),
          h('button', { type: 'button', text: '✕', 'aria-label': '삭제', onclick: function () {
            if (!confirm('이 사진을 홈페이지에서 지울까요?' + (it.caption ? '\n' + it.caption : ''))) return;
            busy('지우는 중…');
            commit('gallery', '갤러리 사진 삭제', function (d) { removeSame(d.items, it); }).then(function (d) { done('gallery', d); draw(d); }).catch(fail);
          } }),
          it.caption ? h('p', { text: it.caption }) : null);
      }));
      screen('갤러리 사진', [
        h('div', { class: 'card' }, h('label', { class: 'btn btn--ghost', for: 'many' }, '📷 사진 고르기'), input, count, h('label', { text: '사진 설명' }), caption, submit),
        h('h2', { text: '올라가 있는 사진 (' + (data.items || []).length + '장)' }), grid
      ], true);
    });
  }

  /* ---------- 공지·행사 ---------- */
  function notices() {
    openList('공지·행사', 'notices', function draw(data, editing) {
      var it = editing || {};
      var tag = h('input', { type: 'text', value: it.tag || '', placeholder: '예: 초청 집회, 수련회' });
      var title = h('input', { type: 'text', value: it.title || '' });
      var summary = h('textarea', {}); summary.value = it.summary || '';
      var date = h('input', { type: 'date', value: editing ? (/^\d{4}-\d\d-\d\d$/.test(it.date) ? it.date : '') : today() });
      var link = h('input', { type: 'url', value: it.link || '', placeholder: 'https:// (없으면 비워 두세요)' });
      var file = null, name = h('p', { class: 'note', text: it.image ? '지금 사진이 있습니다. 새로 고르면 바뀝니다.' : '' });
      var input = h('input', { type: 'file', accept: 'image/*', id: 'poster', onchange: function () { file = input.files[0] || null; name.textContent = file ? '고른 사진: ' + file.name : ''; } });
      var submit = h('button', { class: 'btn', text: editing ? '수정한 내용 게시하기' : '홈페이지에 게시하기', style: 'margin-top:16px', onclick: function () {
        if (!title.value.trim()) return toast('제목을 넣어 주세요.', 'error');
        busy('저장하는 중…');
        (file ? prepare([file], 'notice') : Promise.resolve([])).then(function (photos) {
          var next = { tag: tag.value.trim(), title: title.value.trim(), summary: summary.value.trim(), image: photos[0] ? '/' + photos[0].path : (it.image || ''), link: link.value.trim(), date: date.value };
          return commit('notices', (editing ? '공지 수정: ' : '공지 올리기: ') + next.title, function (d) {
            d.items = d.items || [];
            var at = -1, key = editing ? JSON.stringify(editing) : null;
            d.items.forEach(function (x, i) { if (key && JSON.stringify(x) === key) at = i; });
            if (editing && at < 0) throw new Error('그 사이 다른 분이 이 공지를 바꿨습니다. 다시 열어 주세요.');
            if (at >= 0) d.items[at] = next; else d.items.unshift(next);
          }, photos);
        }).then(function (d) { done('notices', d); draw(d); }).catch(fail);
      } });
      var list = (data.items || []).map(function (x) {
        return h('div', { class: 'item' },
          x.image ? h('img', { src: src(x.image), alt: '', loading: 'lazy' }) : null,
          h('div', {}, h('b', { text: x.title || '(제목 없음)' }), h('small', { text: [x.tag, x.date].filter(Boolean).join(' · ') })),
          h('span', { class: 'acts' },
            h('button', { class: 'btn btn--soft btn--small', text: '수정', onclick: function () { draw(data, x); } }),
            h('button', { class: 'btn btn--del', text: '삭제', onclick: function () {
              if (!confirm('"' + x.title + '" 공지를 지울까요?')) return;
              busy('지우는 중…');
              commit('notices', '공지 삭제: ' + x.title, function (d) { removeSame(d.items, x); }).then(function (d) { done('notices', d); draw(d); }).catch(fail);
            } })));
      });
      screen(editing ? '공지 수정' : '공지·행사', [
        h('div', { class: 'card' },
          h('label', { text: '제목' }), title, h('label', { text: '분류' }), tag, h('label', { text: '한 줄 설명' }), summary,
          h('label', { text: editing ? '날짜' : '날짜 (자동, 행사 날짜로 바꿀 수 있음)' }), date,
          h('label', { class: 'btn btn--ghost', for: 'poster', style: 'margin-top:16px' }, '📷 포스터 사진 고르기'), input, name,
          h('label', { text: '자세히 보기 주소' }), link, submit,
          editing ? h('button', { class: 'btn btn--soft', text: '수정 그만두기', onclick: function () { draw(data); } }) : null),
        h('h2', { text: '올라가 있는 공지 (맨 위 1건이 첫 화면에도 나옵니다)' })
      ].concat(list), true);
    });
  }

  /* ---------- 설교 영상 ---------- */
  function ytId(v) {
    v = String(v || '').trim();
    var m = v.match(/(?:[?&]v=|youtu\.be\/|\/embed\/|\/shorts\/|\/live\/)([A-Za-z0-9_-]{6,})/);
    return m ? m[1] : (/^[A-Za-z0-9_-]{11}$/.test(v) ? v : '');
  }
  function sermons() {
    openList('설교 영상', 'sermons', function draw(data) {
      var url = h('input', { type: 'url', placeholder: '유튜브에서 복사한 주소 붙여넣기' });
      var title = h('input', { type: 'text', placeholder: '예: 주일 설교 「주님의 원대한 꿈」' });
      var tag = h('input', { type: 'text', value: '예배' });
      var date = h('input', { type: 'date', value: today() });
      var first = h('input', { type: 'checkbox', checked: true });
      var preview = h('img', { alt: '', style: 'width:100%;border-radius:12px;margin-top:10px', hidden: true });
      url.addEventListener('input', function () {
        var id = ytId(url.value);
        preview.hidden = !id; if (id) preview.src = 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg';
      });
      var submit = h('button', { class: 'btn', text: '홈페이지에 게시하기', style: 'margin-top:16px', onclick: function () {
        var id = ytId(url.value);
        if (!id) return toast('유튜브 주소를 확인해 주세요.', 'error');
        if (!title.value.trim()) return toast('제목을 넣어 주세요.', 'error');
        var item = { video: id, tag: tag.value.trim(), title: title.value.trim(), note: dotted(date.value) };
        var main = first.checked;
        busy('저장하는 중…');
        commit('sermons', '설교 영상: ' + item.title, function (d) {
          d.recent = [item].concat((d.recent || []).filter(function (r) { return ytId(r.video) !== id; }));
          if (main) d.featured = { video: id, title: item.title, date: item.note };
        }).then(function (d) { done('sermons', d); draw(d); }).catch(fail);
      } });
      var list = (data.recent || []).map(function (r) {
        return h('div', { class: 'item' },
          h('img', { src: 'https://i.ytimg.com/vi/' + ytId(r.video) + '/default.jpg', alt: '', loading: 'lazy' }),
          h('div', {}, h('b', { text: r.title || '' }), h('small', { text: [r.tag, r.note].filter(Boolean).join(' · ') })),
          h('button', { class: 'btn btn--del', text: '삭제', onclick: function () {
            if (!confirm('"' + r.title + '" 영상을 목록에서 지울까요?')) return;
            busy('지우는 중…');
            commit('sermons', '설교 영상 삭제: ' + r.title, function (d) { removeSame(d.recent, r); }).then(function (d) { done('sermons', d); draw(d); }).catch(fail);
          } }));
      });
      screen('설교 영상', [
        h('div', { class: 'card' },
          h('label', { text: '유튜브 주소' }), url, preview, h('label', { text: '제목' }), title, h('label', { text: '분류' }), tag,
          h('label', { text: '날짜 (자동)' }), date,
          h('label', { class: 'check' }, first, '첫 화면 대표 영상으로도 보이기'),
          submit),
        h('h2', { text: '지난 영상' })
      ].concat(list), true);
    });
  }

  /* ---------- 시작 ---------- */
  function start() {
    finishLogin()
      .catch(function (e) { toast('로그인하지 못했습니다.\n' + e.message, 'error'); })
      .then(function () { load() ? home() : showLogin(); });
  }
  $('#back').addEventListener('click', home);
  $('#logout').addEventListener('click', function () { if (confirm('로그아웃할까요?')) logout(); });
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); installEvent = e; });
  start();
})();
