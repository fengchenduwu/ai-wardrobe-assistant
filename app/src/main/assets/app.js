/* AI穿搭助理 v1 - 单页应用，数据存 IndexedDB，AI识别走原生桥 */
'use strict';
var L = window.WardrobeLogic;
var $ = function (s, r) { return (r || document).querySelector(s); };
var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
function esc(s) {
  return String(s === null || s === undefined ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 9); }
window.__toastNative = function (msg) { toast(msg); };
function toast(msg) {
  var t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(t._h); t._h = setTimeout(function () { t.classList.remove('show'); }, 2600);
}

/* ---------- IndexedDB ---------- */
var DB = null;
function openDb() {
  return new Promise(function (resolve, reject) {
    var req = indexedDB.open('ai-wardrobe', 1);
    req.onupgradeneeded = function () {
      var db = req.result;
      ['garments', 'inspirations', 'outfits', 'rules', 'gaps', 'kv'].forEach(function (name) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' });
      });
    };
    req.onsuccess = function () { DB = req.result; resolve(); };
    req.onerror = function () { reject(req.error); };
  });
}
function store(name, mode) { return DB.transaction(name, mode || 'readonly').objectStore(name); }
function idbAll(name) {
  return new Promise(function (resolve, reject) {
    var r = store(name).getAll();
    r.onsuccess = function () { resolve(r.result || []); };
    r.onerror = function () { reject(r.error); };
  });
}
function idbPut(name, obj) {
  return new Promise(function (resolve, reject) {
    var r = store(name, 'readwrite').put(obj);
    r.onsuccess = function () { resolve(obj); };
    r.onerror = function () { reject(r.error); };
  });
}
function idbDel(name, id) {
  return new Promise(function (resolve, reject) {
    var r = store(name, 'readwrite').delete(id);
    r.onsuccess = function () { resolve(); };
    r.onerror = function () { reject(r.error); };
  });
}
function idbClear(name) {
  return new Promise(function (resolve, reject) {
    var r = store(name, 'readwrite').clear();
    r.onsuccess = function () { resolve(); };
    r.onerror = function () { reject(r.error); };
  });
}

/* ---------- 状态 ---------- */
var state = {
  tab: 'today', filter: 'all',
  garments: [], inspirations: [], outfits: [], rules: [], gaps: [],
  settings: { city: '', heightCm: '', weightKg: '', modelNote: '', modelImages: {}, notify: true, manualTemp: '', aiMode: 'ask' },
  scene: 'all', travel: null,
  weather: null, weatherError: '', todaySeed: 1, todayAvoid: [], todayPick: null
};
async function loadAll() {
  state.garments = await idbAll('garments');
  state.inspirations = await idbAll('inspirations');
  state.outfits = await idbAll('outfits');
  state.rules = await idbAll('rules');
  state.gaps = await idbAll('gaps');
  var kv = await idbAll('kv');
  kv.forEach(function (row) { if (row.id === 'settings') state.settings = Object.assign(state.settings, row.value || {}); });
  if (!state.rules.length) {
    for (var i = 0; i < L.SEED_RULES.length; i++) {
      var rule = { id: uid() + i, text: L.SEED_RULES[i], createdAt: Date.now() + i };
      await idbPut('rules', rule); state.rules.push(rule);
    }
  }
  state.rules.sort(function (a, b) { return (a.createdAt || 0) - (b.createdAt || 0); });
}
async function saveSettings() { await idbPut('kv', { id: 'settings', value: state.settings }); }

/* ---------- 原生桥 ---------- */
var bridgeSeq = 0, bridgeWaiters = {};
window.__aiCallback = function (id, payloadJson) {
  var w = bridgeWaiters[id];
  if (!w) return;
  delete bridgeWaiters[id];
  try { w(JSON.parse(payloadJson)); } catch (e) { w({ ok: false, error: '原生层返回解析失败' }); }
};
function bridgeCall(method, arg) {
  return new Promise(function (resolve) {
    if (!window.AndroidBridge || !window.AndroidBridge[method]) {
      resolve({ ok: false, error: '当前不在 App 内打开，原生功能不可用', code: 'no_bridge' });
      return;
    }
    var id = 'cb' + (++bridgeSeq);
    bridgeWaiters[id] = resolve;
    try { window.AndroidBridge[method](id, arg || ''); }
    catch (e) { delete bridgeWaiters[id]; resolve({ ok: false, error: String(e), code: 'bridge_error' }); }
    setTimeout(function () {
      if (bridgeWaiters[id]) { delete bridgeWaiters[id]; resolve({ ok: false, error: '请求超时，请检查网络后重试', code: 'timeout' }); }
    }, 70000);
  });
}
function nativeSettings() {
  try {
    if (window.AndroidBridge && window.AndroidBridge.getNativeSettings) {
      return JSON.parse(window.AndroidBridge.getNativeSettings());
    }
  } catch (e) { /* ignore */ }
  return { hasKey: false, maskedKey: '', model: 'glm-4.6v-flash', notifyEnabled: true, exactAlarm: false, notifyPermission: false, inApp: false };
}

/* ---------- 图片压缩 ---------- */
function fileToDataUrl(file, maxSide, quality) {
  return new Promise(function (resolve, reject) {
    var url = URL.createObjectURL(file);
    var img = new Image();
    img.onload = function () {
      URL.revokeObjectURL(url);
      var scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
      var w = Math.max(1, Math.round(img.naturalWidth * scale));
      var h = Math.max(1, Math.round(img.naturalHeight * scale));
      var canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
      canvas.getContext('2d').drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('图片读取失败')); };
    img.src = url;
  });
}
function shrinkDataUrl(dataUrl, maxSide, quality) {
  return new Promise(function (resolve) {
    var img = new Image();
    img.onload = function () {
      var scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
      if (scale >= 1) { resolve(dataUrl); return; }
      var canvas = document.createElement('canvas');
      canvas.width = Math.round(img.naturalWidth * scale);
      canvas.height = Math.round(img.naturalHeight * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.onerror = function () { resolve(dataUrl); };
    img.src = dataUrl;
  });
}

/* ---------- 弹窗 ---------- */
function openModal(html) {
  $('#modalRoot').innerHTML = '<div class="modal-mask"><div class="modal">' + html + '</div></div>';
  $('.modal-mask').addEventListener('click', function (e) { if (e.target === this) closeModal(); });
  var c = $('.modal .close'); if (c) c.addEventListener('click', closeModal);
}
function closeModal() { $('#modalRoot').innerHTML = ''; }
function confirmModal(title, body, okText) {
  return new Promise(function (resolve) {
    openModal('<button class="close">✕</button><h2>' + esc(title) + '</h2><p class="muted">' + esc(body) + '</p>' +
      '<div class="btnrow"><button class="btn secondary" id="cfNo">取消</button>' +
      '<button class="btn danger" id="cfYes">' + esc(okText || '确定') + '</button></div>');
    $('#cfNo').onclick = function () { closeModal(); resolve(false); };
    $('#cfYes').onclick = function () { closeModal(); resolve(true); };
  });
}

/* ---------- 页签 ---------- */
var TITLES = {
  today: ['今日穿搭', '按天气从你的衣柜里挑一套'],
  wardrobe: ['我的衣柜', '拍一张存一张，刷新关掉都不会丢'],
  inspiration: ['穿搭灵感', '喜欢的穿搭存这里，学它的风格'],
  outfits: ['搭配图鉴', '穿过的搭配，平铺图和上身图'],
  profile: ['模特卡与规则', '身材、规则、AI识别与备份设置']
};
function switchTab(tab) {
  state.tab = tab;
  $$('#tabbar button').forEach(function (b) { b.classList.toggle('active', b.dataset.tab === tab); });
  $('#pageTitle').textContent = TITLES[tab][0];
  $('#pageSub').textContent = TITLES[tab][1];
  render();
}
$$('#tabbar button').forEach(function (b) { b.addEventListener('click', function () { switchTab(b.dataset.tab); }); });

function render() {
  var v = $('#view');
  if (state.tab === 'today') v.innerHTML = viewToday(), bindToday();
  else if (state.tab === 'wardrobe') v.innerHTML = viewWardrobe(), bindWardrobe();
  else if (state.tab === 'inspiration') v.innerHTML = viewInspiration(), bindInspiration();
  else if (state.tab === 'outfits') v.innerHTML = viewOutfits(), bindOutfits();
  else v.innerHTML = viewProfile(), bindProfile();
  window.scrollTo(0, 0);
}

/* ---------- 今日穿搭 ---------- */
function currentTemp() {
  if (state.weather && typeof state.weather.temp === 'number') return state.weather.temp;
  var m = parseFloat(state.settings.manualTemp);
  return isNaN(m) ? null : m;
}
function computeToday() {
  var pool = state.garments;
  state.sceneFallback = false;
  if (state.scene && state.scene !== 'all') {
    var matched = pool.filter(function (g) { return L.sceneMatch(g, state.scene); });
    var cats = {};
    matched.forEach(function (g) { cats[g.category] = true; });
    if (matched.length >= 3 && (cats.top || cats.outer) && cats.bottom) pool = matched;
    else state.sceneFallback = true;
  }
  state.todayPick = L.pickOutfit(pool, {
    temp: currentTemp(), seed: state.todaySeed, avoidIds: state.todayAvoid
  });
  return state.todayPick;
}
function viewToday() {
  var pick = computeToday();
  var ns = nativeSettings();
  var html = '<section class="today-hero">';
  if (state.weather) {
    html += '<div class="temp">' + Math.round(state.weather.temp) + '℃</div>' +
      '<div class="city">' + esc(state.settings.city) + ' · ' + esc(state.weather.desc || '') +
      ' · 今日 ' + Math.round(state.weather.min) + ' ~ ' + Math.round(state.weather.max) + '℃</div>';
  } else {
    html += '<div class="temp">' + (currentTemp() === null ? '--℃' : Math.round(currentTemp()) + '℃') + '</div>' +
      '<div class="city">' + (state.settings.city ? esc(state.settings.city) + ' · 天气还没查到，可手动填温度' : '先到「模特卡」页填城市，就能按天气挑衣服') + '</div>';
  }
  html += '<div class="btnrow"><button class="btn secondary small" id="btnWeather">查天气</button></div>';
  html += '<div class="chips" style="margin-top:12px">' +
    [['all', '全部']].concat(Object.keys(L.SCENES).map(function (k) { return [k, L.SCENES[k].label]; }))
      .map(function (row) {
        return '<button class="chip' + (state.scene === row[0] ? ' active' : '') +
          '" data-scene="' + row[0] + '">' + row[1] + '</button>';
      }).join('') + '</div>';
  if (state.sceneFallback) {
    html += '<p class="muted">衣柜里带「' + L.SCENES[state.scene].label +
      '」风格标签的衣服还不够凑一套，先按全部衣服挑。给衣服加风格标签后场景会更准。</p>';
  }
  html += '<label class="f">手动温度（℃，天气查不到时用）</label>' +
    '<input type="number" id="manualTemp" value="' + esc(state.settings.manualTemp) + '" placeholder="比如 5">';
  html += '</section>';

  if (!state.garments.length) {
    html += '<section class="card"><div class="empty"><div class="big">👕</div>' +
      '衣柜还是空的，我不会虚构你没有的衣服。<br>先拍几件常穿的衣服存进来，明天就能给你挑一套。' +
      '<div class="btnrow"><button class="btn" id="btnGoWardrobe">去录衣服</button></div></div></section>';
  } else if (!pick.ok) {
    html += '<section class="card"><h2>还差几件</h2><p class="muted">按今天的温度，衣柜里缺：' +
      esc(pick.missing.join('、')) + '。缺的我只记进缺口清单，不会拿没的衣服凑数。</p>' +
      outfitStrip(pick.items) +
      '<div class="btnrow"><button class="btn secondary" id="btnGapMissing">记进缺口清单</button>' +
      '<button class="btn" id="btnGoWardrobe">去录衣服</button></div></section>';
  } else {
    html += '<section class="card"><h2>今天就穿这套</h2>' + outfitStrip(pick.items) +
      '<p class="muted">' + pick.items.map(function (g) {
        return esc(L.CATEGORY_LABELS[g.category]) + '：' + esc(g.name || '未命名');
      }).join('　') + '</p>' +
      '<div class="btnrow"><button class="btn" id="btnBuilderToday">整套展示 · 调整单件</button></div>' +
      '<div class="btnrow"><button class="btn secondary" id="btnAnother">换一套</button>' +
      '<button class="btn green" id="btnSaveOutfit">穿了，存图鉴</button></div>' +
      '<div class="btnrow"><button class="btn ghost small" data-feedback="搭配太灰了，要留一点亮色">太灰了</button>' +
      '<button class="btn ghost small" data-feedback="想要多巴胺一点，颜色更鲜活">想多巴胺一点</button></div>' +
      '<p class="muted">点反馈会记成一条搭配规则，以后自动遵守。</p></section>';
  }

  html += randomInspirationHtml();
  html += '<section class="card"><div class="switch-row"><div><h3>每天 07:00 提醒看穿搭</h3>' +
    '<p class="muted">' + (ns.inApp
      ? (ns.exactAlarm ? '已开启精确闹钟，到点提醒。' : '未获得精确闹钟权限，提醒可能略有延迟（系统限制）。')
      : '在 App 内打开时生效。') + '</p></div>' +
    '<label class="switch"><input type="checkbox" id="notifySwitch" ' + (state.settings.notify ? 'checked' : '') +
    '><span class="track"></span></label></div></section>';
  return html;
}
function outfitStrip(items) {
  if (!items.length) return '';
  return '<div class="outfit-strip">' + items.map(function (g) {
    return '<figure><img src="' + g.photo + '" alt=""><figcaption>' +
      esc(L.CATEGORY_LABELS[g.category]) + ' · ' + esc(g.name || '未命名') + '</figcaption></figure>';
  }).join('') + '</div>';
}

function randomInspirationHtml() {
  if (state.garments.length < 3) return '';
  var html = '<section class="card"><h2>随机穿搭灵感</h2>' +
    '<p class="muted">从你的衣柜里随机组合，说不定有你没想过的搭配。</p>' +
    '<div class="btnrow"><button class="btn" id="btnRandomOutfit">随机生成一套</button></div>';
  if (state.randomPick && state.randomPick.length) {
    html += outfitStrip(state.randomPick) +
      '<p class="muted">' + state.randomPick.map(function (g) {
        return esc(L.CATEGORY_LABELS[g.category]) + '：' + esc(g.name || '未命名');
      }).join('　') + '</p>' +
      '<div class="btnrow"><button class="btn" id="btnBuilderRandom">整套展示 · 调整单件</button></div>' +
      '<div class="btnrow"><button class="btn secondary" id="btnRandomAgain">再来一套</button>' +
      '<button class="btn green" id="btnRandomSave">喜欢，存图鉴</button></div>';
  }
  return html + '</section>';
}
function bindRandomInspiration() {
  function gen() {
    var sets = L.randomOutfits(state.garments, 1, Date.now() % 1000000007);
    state.randomPick = sets.length ? sets[0] : [];
    if (!state.randomPick.length) toast('衣服还太少，先多录几件再随机');
    render();
  }
  var b = $('#btnRandomOutfit'); if (b) b.onclick = gen;
  var b2 = $('#btnRandomAgain'); if (b2) b2.onclick = gen;
  var br = $('#btnBuilderRandom');
  if (br) br.onclick = function () { openOutfitBuilder(state.randomPick, '随机穿搭灵感'); };
  var bs = $('#btnRandomSave');
  if (bs) bs.onclick = async function () {
    var outfit = {
      id: uid(), title: '随机灵感 ' + new Date().toLocaleDateString('zh-CN'),
      flatPhoto: state.randomPick[0] ? state.randomPick[0].photo : '', tryOnPhoto: '',
      temp: '', garmentIds: state.randomPick.map(function (g) { return g.id; }),
      date: new Date().toISOString().slice(0, 10), rating: '', createdAt: Date.now()
    };
    await idbPut('outfits', outfit); state.outfits.push(outfit);
    toast('已存进搭配图鉴');
  };
}


/* ---------- 整套展示 + 单件调整 ---------- */
function openOutfitBuilder(items, title) {
  state.builder = { ids: items.map(function (g) { return g.id; }), title: title || '整套穿搭', tryOn: '', generating: false };
  renderBuilder();
}
function builderItems() {
  return state.builder.ids.map(function (id) {
    return state.garments.find(function (g) { return g.id === id; });
  }).filter(Boolean);
}
function flatlayHtml(items) {
  function img(g, cls) { return g ? '<img class="' + cls + '" src="' + g.photo + '" alt="">' : ''; }
  var byCat = {};
  items.forEach(function (g) { (byCat[g.category] = byCat[g.category] || []).push(g); });
  var row1 = (byCat.outer || []).concat(byCat.top || []);
  var html = '<div class="flatlay">';
  if (row1.length) html += '<div class="fl-row">' + row1.map(function (g) { return img(g, 'fl-main'); }).join('') + '</div>';
  if (byCat.bottom) html += '<div class="fl-row">' + byCat.bottom.map(function (g) { return img(g, 'fl-bottom'); }).join('') + '</div>';
  var row3 = (byCat.shoes || []).map(function (g) { return img(g, 'fl-small'); }).join('') +
    (byCat.accessory || []).map(function (g) { return img(g, 'fl-acc'); }).join('');
  if (row3) html += '<div class="fl-row">' + row3 + '</div>';
  return html + '</div>';
}
function renderBuilder() {
  var items = builderItems();
  var present = {};
  items.forEach(function (g) { present[g.category] = true; });
  var addable = ['outer', 'accessory', 'shoes'].filter(function (c) {
    return !present[c] && state.garments.some(function (g) { return g.category === c; });
  });
  var html = '<button class="close">✕</button><h2>' + esc(state.builder.title) + '</h2>' +
    (state.builder.tryOn
      ? '<img src="' + state.builder.tryOn + '" alt="" style="width:100%;border-radius:18px;display:block">' +
        '<p class="muted">AI 模特上身示意（按衣服名称和颜色生成，不是照片原样还原）。换了单件后点「重新生成」更新。</p>'
      : flatlayHtml(items)) +
    '<div class="btnrow"><button class="btn" id="builderTryOn"' + (state.builder.generating ? ' disabled' : '') + '>' +
    (state.builder.generating ? '正在生成模特上身图…' : (state.builder.tryOn ? '重新生成模特上身图' : '生成模特上身效果')) +
    '</button></div>' +
    '<p class="muted">生成只把衣服的名称、颜色等文字描述发给外部 AI（智谱免费生图），不发你的照片。下面每件可以单独换、拿掉，或加一件。</p>' +
    items.map(function (g, idx) {
      var alts = state.garments.filter(function (x) {
        return x.category === g.category && state.builder.ids.indexOf(x.id) < 0;
      }).length;
      var detail = [g.color, g.season,
        (g.tempMin !== '' && g.tempMin !== undefined && g.tempMax !== '' && g.tempMax !== undefined)
          ? g.tempMin + '~' + g.tempMax + '℃' : '',
        (g.styleTags || []).join(' '), '穿过' + (g.wearCount || 0) + '次'].filter(Boolean).join(' · ');
      return '<div class="builder-row"><img src="' + g.photo + '" alt="">' +
        '<div class="grow"><b>' + esc(L.CATEGORY_LABELS[g.category]) + '：' + esc(g.name || '未命名') + '</b>' +
        '<div class="muted">' + esc(detail) + '</div></div>' +
        '<button class="btn secondary small" data-swap="' + idx + '"' + (alts ? '' : ' disabled') + '>换一件</button>' +
        '<button class="btn ghost small" data-remove="' + idx + '">拿掉</button></div>';
    }).join('') +
    (addable.length ? '<div class="btnrow">' + addable.map(function (c) {
      return '<button class="btn secondary small" data-add="' + c + '">+ 加' + L.CATEGORY_LABELS[c] + '</button>';
    }).join('') + '</div>' : '') +
    '<div class="btnrow"><button class="btn secondary" id="builderSave">存图鉴</button>' +
    '<button class="btn green" id="builderWear">今天就穿这套</button></div>';
  openModal(html);
  $$('[data-swap]').forEach(function (b) {
    b.onclick = function () {
      var idx = Number(b.dataset.swap);
      var cur = builderItems()[idx];
      var alts = state.garments.filter(function (x) {
        return x.category === cur.category && state.builder.ids.indexOf(x.id) < 0;
      });
      if (!alts.length) { toast('衣柜里没有其他' + L.CATEGORY_LABELS[cur.category] + '可换'); return; }
      var temp = currentTemp();
      var fits = alts.filter(function (x) { return L.tempFits(x, temp); });
      var pool = fits.length ? fits : alts;
      var next = pool[Math.floor(Math.random() * pool.length)];
      state.builder.ids[idx] = next.id;
      renderBuilder();
    };
  });
  $$('[data-remove]').forEach(function (b) {
    b.onclick = function () {
      if (state.builder.ids.length <= 2) { toast('至少留两件才是一套'); return; }
      state.builder.ids.splice(Number(b.dataset.remove), 1);
      renderBuilder();
    };
  });
  $$('[data-add]').forEach(function (b) {
    b.onclick = function () {
      var pool = state.garments.filter(function (x) {
        return x.category === b.dataset.add && state.builder.ids.indexOf(x.id) < 0;
      });
      if (!pool.length) return;
      state.builder.ids.push(pool[Math.floor(Math.random() * pool.length)].id);
      renderBuilder();
    };
  });
  $('#builderTryOn').onclick = async function () {
    if (!nativeSettings().hasKey) { toast('先到模特卡页的 AI 识别设置填智谱 Key'); return; }
    state.builder.generating = true; renderBuilder();
    var desc = builderItems().map(function (g) {
      return (g.color || '') + (g.name || L.CATEGORY_LABELS[g.category]);
    }).join('、');
    var modelDesc = state.settings.modelNote ? state.settings.modelNote + '，' : '年轻女生，';
    var heightDesc = state.settings.heightCm ? '身高约' + state.settings.heightCm + '厘米，' : '';
    var prompt = '时尚穿搭全身照，' + modelDesc + heightDesc +
      '站在明亮简洁的室内背景前，自然站姿微笑看镜头，全身完整入镜，' +
      '身上穿着：' + desc + '。真实摄影质感，衣服细节清晰，比例自然。';
    var res = await bridgeCall('generateTryOn', prompt);
    state.builder.generating = false;
    if (res.ok && res.image) { state.builder.tryOn = res.image; }
    else toast(res.error || '生成失败，请稍后重试');
    renderBuilder();
  };
  $('#builderSave').onclick = async function () { await saveBuilderOutfit(false); };
  $('#builderWear').onclick = async function () { await saveBuilderOutfit(true); };
}
async function saveBuilderOutfit(wear) {
  var items = builderItems();
  var outfit = {
    id: uid(), title: state.builder.title + ' ' + new Date().toLocaleDateString('zh-CN'),
    flatPhoto: items[0] ? items[0].photo : '', tryOnPhoto: state.builder.tryOn || '',
    temp: currentTemp() === null ? '' : Math.round(currentTemp()) + '℃',
    garmentIds: items.map(function (g) { return g.id; }),
    date: new Date().toISOString().slice(0, 10), rating: '', createdAt: Date.now()
  };
  await idbPut('outfits', outfit); state.outfits.push(outfit);
  if (wear) {
    for (var i = 0; i < items.length; i++) {
      var g = items[i];
      g.wearCount = (g.wearCount || 0) + 1;
      g.wearsSinceWash = (g.wearsSinceWash || 0) + 1;
      g.lastWornAt = Date.now();
      await idbPut('garments', g);
    }
  }
  closeModal(); render();
  toast(wear ? '就穿这套，已存图鉴，穿着次数记上了' : '已存进搭配图鉴');
}

function bindToday() {
  bindRandomInspiration();
  $$('[data-scene]').forEach(function (b) {
    b.onclick = function () { state.scene = b.dataset.scene; state.todaySeed += 1; render(); };
  });
  var bw = $('#btnWeather'); if (bw) bw.onclick = fetchWeather;
  var mt = $('#manualTemp');
  if (mt) mt.onchange = async function () {
    state.settings.manualTemp = mt.value; await saveSettings(); render();
  };
  var go = $('#btnGoWardrobe'); if (go) go.onclick = function () { switchTab('wardrobe'); };
  var another = $('#btnAnother');
  if (another) another.onclick = function () {
    state.todayAvoid = (state.todayPick ? state.todayPick.items.map(function (g) { return g.id; }) : []);
    state.todaySeed += 1; render();
  };
  var gap = $('#btnGapMissing');
  if (gap) gap.onclick = async function () {
    var missing = state.todayPick.missing;
    for (var i = 0; i < missing.length; i++) {
      var item = { id: uid() + i, text: missing[i] + '（今日搭配缺）', done: false, createdAt: Date.now() };
      await idbPut('gaps', item); state.gaps.push(item);
    }
    toast('已记进缺口清单');
  };
  var bt = $('#btnBuilderToday');
  if (bt) bt.onclick = function () { openOutfitBuilder(state.todayPick.items, '今天就穿这套'); };
  var save = $('#btnSaveOutfit');
  if (save) save.onclick = async function () {
    var pick = state.todayPick;
    var outfit = {
      id: uid(), title: new Date().toLocaleDateString('zh-CN') + ' 穿搭',
      flatPhoto: pick.items[0] ? pick.items[0].photo : '', tryOnPhoto: '',
      temp: currentTemp() === null ? '' : Math.round(currentTemp()) + '℃',
      garmentIds: pick.items.map(function (g) { return g.id; }),
      date: new Date().toISOString().slice(0, 10), rating: '', createdAt: Date.now()
    };
    await idbPut('outfits', outfit); state.outfits.push(outfit);
    for (var wi = 0; wi < pick.items.length; wi++) {
      var wg = pick.items[wi];
      wg.wearCount = (wg.wearCount || 0) + 1; wg.wearsSinceWash = (wg.wearsSinceWash || 0) + 1; wg.lastWornAt = Date.now();
      await idbPut('garments', wg);
    }
    toast('已存进搭配图鉴，穿着次数也记上了');
  };
  $$('[data-feedback]').forEach(function (b) {
    b.onclick = async function () {
      var rule = { id: uid(), text: b.dataset.feedback, createdAt: Date.now() };
      await idbPut('rules', rule); state.rules.push(rule);
      toast('记住了，以后按这条来');
      state.todaySeed += 1; render();
    };
  });
  var sw = $('#notifySwitch');
  if (sw) sw.onchange = async function () {
    state.settings.notify = sw.checked; await saveSettings();
    if (window.AndroidBridge && window.AndroidBridge.setDailyNotify) {
      window.AndroidBridge.setDailyNotify(sw.checked);
    }
    toast(sw.checked ? '已开启每天 07:00 提醒' : '已关闭每日提醒');
    setTimeout(render, 400);
  };
}
var WEATHER_DESC = { 0: '晴', 1: '晴间多云', 2: '多云', 3: '阴', 45: '雾', 48: '雾', 51: '毛毛雨', 53: '毛毛雨', 55: '毛毛雨', 61: '小雨', 63: '中雨', 65: '大雨', 71: '小雪', 73: '中雪', 75: '大雪', 80: '阵雨', 81: '阵雨', 82: '暴雨', 95: '雷阵雨' };
async function fetchWeather() {
  var city = (state.settings.city || '').trim();
  if (!city) { toast('先到模特卡页填城市'); switchTab('profile'); return; }
  toast('正在查 ' + city + ' 的天气…');
  try {
    var geoRes = await fetch('https://geocoding-api.open-meteo.com/v1/search?count=1&language=zh&name=' + encodeURIComponent(city));
    var geo = await geoRes.json();
    if (!geo.results || !geo.results.length) throw new Error('没找到这个城市，换个写法试试');
    var p = geo.results[0];
    var res = await fetch('https://api.open-meteo.com/v1/forecast?latitude=' + p.latitude +
      '&longitude=' + p.longitude + '&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=1');
    var data = await res.json();
    state.weather = {
      temp: data.current.temperature_2m,
      desc: WEATHER_DESC[data.current.weather_code] || '',
      min: data.daily.temperature_2m_min[0], max: data.daily.temperature_2m_max[0]
    };
    state.weatherError = '';
    toast('天气查到了');
  } catch (e) {
    state.weather = null;
    state.weatherError = String(e && e.message || e);
    toast('天气没查到，可手动填温度');
  }
  render();
}

/* ---------- 我的衣柜 ---------- */
function viewWardrobe() {
  var counts = L.categoryCounts(state.garments);
  var ns = nativeSettings();
  var html = '';
  if (!ns.hasKey) {
    html += '<div class="banner">AI 自动识别未开通：到「模特卡」页下滑的「AI 识别设置」填智谱 Key 就能自动归类；不填也可手动归类。</div>';
  }
  html += '<section class="card stat-hero"><div class="big-num">' + counts.all + '</div>' +
    '<div class="big-label">你一共有 ' + counts.all + ' 件衣服</div>' +
    '<div class="stat-cats">' + L.CATEGORIES.map(function (c) {
      return '<div><b>' + counts[c] + '</b><span>' + L.CATEGORY_LABELS[c] + '</span></div>';
    }).join('') + '</div>' +
    '<div class="btnrow"><button class="btn" id="btnCamera">拍照存衣服</button>' +
    '<button class="btn secondary" id="btnImport">从相册导入</button></div>' +
    '<p class="muted">拍照或从相册多选导入，AI 识别后你确认再入库。</p></section>';
  html += statsCardHtml();
  html += travelCardHtml();
  var tabs = [['all', '全部']].concat(L.CATEGORIES.map(function (c) { return [c, L.CATEGORY_LABELS[c]]; }));
  html += '<div class="chips">' + tabs.map(function (t) {
    return '<button class="chip' + (state.filter === t[0] ? ' active' : '') + '" data-filter="' + t[0] + '">' +
      t[1] + ' ' + counts[t[0]] + '</button>';
  }).join('') + '</div>';
  var list = state.garments.filter(function (g) { return state.filter === 'all' || g.category === state.filter; });
  if (!list.length) {
    html += '<div class="empty"><div class="big">🧺</div>' +
      (state.garments.length ? '这个分类还没有衣服。' : '衣柜是空的，点上面按钮拍第一件吧。') + '</div>';
  } else {
    html += '<div class="grid">' + list.map(function (g) {
      return '<div class="gitem" data-garment="' + g.id + '"><img src="' + g.photo + '" alt="">' +
        '<div class="meta"><div class="name">' + esc(g.name || '未命名') + '</div>' +
        '<div class="sub">' + esc(L.CATEGORY_LABELS[g.category] || '') +
        (g.color ? ' · ' + esc(g.color) : '') +
        (L.needsWash(g) ? ' · 该洗了' : '') + '</div></div></div>';
    }).join('') + '</div>';
  }
  return html;
}

function travelCardHtml() {
  if (!state.garments.length) return '';
  var html = '<section class="card"><h2>旅行打包</h2>' +
    '<p class="muted">按天数和目的地温度，从你的衣柜里挑打包清单，缺的会明说。</p>' +
    '<div class="row2"><div><label class="f">出门几天</label>' +
    '<input type="number" id="travelDays" value="' + esc(state.travelDays || 3) + '"></div>' +
    '<div><label class="f">目的地温度 ℃</label>' +
    '<input type="number" id="travelTemp" value="' + esc(state.travelTemp === undefined ? '' : state.travelTemp) + '" placeholder="比如 20"></div></div>' +
    '<div class="btnrow"><button class="btn secondary" id="btnTravel">生成打包清单</button></div>';
  if (state.travel) {
    html += '<h3 style="margin-top:14px">' + state.travel.days + ' 天打包清单（' + state.travel.items.length + ' 件）</h3>' +
      state.travel.items.map(function (g, i) {
        return '<div class="list-item"><label class="grow" style="display:flex;gap:8px;align-items:center">' +
          '<input type="checkbox" data-pack="' + i + '" style="width:auto">' +
          esc(L.CATEGORY_LABELS[g.category]) + ' · ' + esc(g.name || '未命名') + '</label></div>';
      }).join('') +
      (state.travel.missing.length
        ? '<p class="muted">衣柜里还差：' + esc(state.travel.missing.join('、')) + '，出发前考虑补或借。</p>' : '');
  }
  return html + '</section>';
}

function bindWardrobe() {
  $('#btnImport').onclick = function () { $('#fileGarments').click(); };
  var bc = $('#btnCamera'); if (bc) bc.onclick = function () { $('#fileCamera').click(); };
  $$('[data-filter]').forEach(function (b) {
    b.onclick = function () { state.filter = b.dataset.filter; render(); };
  });
  $$('[data-washed]').forEach(function (b) {
    b.onclick = async function (e) {
      e.stopPropagation();
      var g = state.garments.find(function (x) { return x.id === b.dataset.washed; });
      if (g) { g.wearsSinceWash = 0; await idbPut('garments', g); toast('记上了，已清洗'); render(); }
    };
  });
  var bt = $('#btnTravel');
  if (bt) bt.onclick = function () {
    state.travelDays = Number($('#travelDays').value) || 3;
    var tv = $('#travelTemp').value;
    state.travelTemp = tv === '' ? '' : Number(tv);
    state.travel = L.travelPacking(state.garments, state.travelDays,
      state.travelTemp === '' ? null : state.travelTemp);
    render();
  };
  $$('[data-garment]').forEach(function (el) {
    el.onclick = function () {
      var g = state.garments.find(function (x) { return x.id === el.dataset.garment; });
      if (g) garmentEditModal(g, false);
    };
  });
}
function garmentFormHtml(g, prefix) {
  var catOpts = L.CATEGORIES.map(function (c) {
    return '<option value="' + c + '"' + (g.category === c ? ' selected' : '') + '>' + L.CATEGORY_LABELS[c] + '</option>';
  }).join('');
  return '<label class="f">名称</label><input type="text" id="' + prefix + 'Name" value="' + esc(g.name || '') + '" placeholder="比如 黑色羽绒服">' +
    '<div class="row2"><div><label class="f">分类</label><select id="' + prefix + 'Category">' + catOpts + '</select></div>' +
    '<div><label class="f">颜色</label><input type="text" id="' + prefix + 'Color" value="' + esc(g.color || '') + '"></div></div>' +
    '<div class="row2"><div><label class="f">适合温度下限 ℃</label><input type="number" id="' + prefix + 'TempMin" value="' + esc(g.tempMin) + '"></div>' +
    '<div><label class="f">适合温度上限 ℃</label><input type="number" id="' + prefix + 'TempMax" value="' + esc(g.tempMax) + '"></div></div>' +
    '<div class="row2"><div><label class="f">季节</label><input type="text" id="' + prefix + 'Season" value="' + esc(g.season || '') + '" placeholder="冬 / 春秋"></div>' +
    '<div><label class="f">风格标签（逗号分隔）</label><input type="text" id="' + prefix + 'Tags" value="' + esc((g.styleTags || []).join(',')) + '"></div></div>' +
    '<div class="row2"><div><label class="f">购入价格 ¥（可选）</label><input type="number" id="' + prefix + 'Price" value="' + esc(g.price) + '"></div>' +
    '<div><label class="f">穿着次数</label><input type="number" id="' + prefix + 'Wear" value="' + esc(g.wearCount || 0) + '"></div></div>' +
    '<div class="row2"><div><label class="f">穿几次洗一次</label><input type="number" id="' + prefix + 'WashEvery" value="' + esc(g.washEvery || (g.category === 'intimate' ? 1 : 3)) + '"></div>' +
    '<div><label class="f">距上次洗穿了几次</label><input type="number" id="' + prefix + 'SinceWash" value="' + esc(g.wearsSinceWash || 0) + '"></div></div>' +

    '<label class="f">备注</label><textarea id="' + prefix + 'Note">' + esc(g.note || '') + '</textarea>';
}
function readGarmentForm(prefix, base) {
  function v(id) { var el = document.getElementById(prefix + id); return el ? el.value.trim() : ''; }
  return Object.assign({}, base, {
    name: v('Name') || '未命名',
    category: L.normalizeCategory(v('Category')) || 'top',
    color: v('Color'),
    tempMin: v('TempMin') === '' ? '' : Number(v('TempMin')),
    tempMax: v('TempMax') === '' ? '' : Number(v('TempMax')),
    season: v('Season'),
    styleTags: v('Tags').split(/[,，、]/).map(function (s) { return s.trim(); }).filter(Boolean),
    price: v('Price') === '' ? '' : Number(v('Price')),
    wearCount: v('Wear') === '' ? 0 : Math.max(0, Math.floor(Number(v('Wear')) || 0)),
    washEvery: Math.max(1, Math.floor(Number(v('WashEvery')) || 3)),
    wearsSinceWash: Math.max(0, Math.floor(Number(v('SinceWash')) || 0)),
    note: v('Note')
  });
}
function garmentEditModal(g, isNew) {
  openModal('<button class="close">✕</button><h2>' + (isNew ? '确认这件衣服' : '编辑衣物') + '</h2>' +
    '<img class="thumb" id="gePhoto" src="' + g.photo + '" alt="">' +
    '<div class="btnrow"><button class="btn secondary" id="geWhiteBg">白底处理</button>' +
    (g.originalPhoto ? '<button class="btn ghost" id="geRestorePhoto">恢复原图</button>' : '') + '</div>' +
    garmentFormHtml(g, 'ge') +
    '<div class="btnrow">' + (isNew ? '' : '<button class="btn danger" id="geDelete">删除</button><button class="btn secondary" id="geWear">今天穿了</button>' +
      (L.needsWash(g) ? '<button class="btn secondary" id="geWashed">洗好了</button>' : '')) +
    '<button class="btn" id="geSave">保存</button></div>');
  $('#geWhiteBg').onclick = async function () {
    toast('正在处理白底图…');
    var src = g.originalPhoto || g.photo;
    var out = await whiteBgDataUrl(src);
    if (!out) { toast('这张没抠出来：背景太杂或衣服与背景同色，保留原图'); return; }
    g.originalPhoto = src; g.photo = out;
    $('#gePhoto').src = out;
    toast('已换成白底图，点保存生效');
  };
  var restoreBtn = $('#geRestorePhoto');
  if (restoreBtn) restoreBtn.onclick = function () {
    g.photo = g.originalPhoto; g.originalPhoto = '';
    $('#gePhoto').src = g.photo;
    toast('已恢复原图，点保存生效');
  };
  $('#geSave').onclick = async function () {
    var saved = readGarmentForm('ge', g);
    await idbPut('garments', saved);
    var idx = state.garments.findIndex(function (x) { return x.id === saved.id; });
    if (idx >= 0) state.garments[idx] = saved; else state.garments.push(saved);
    closeModal(); toast('已保存到衣柜'); render();
  };
  var wearBtn = $('#geWear');
  if (wearBtn) wearBtn.onclick = async function () {
    g.wearCount = (g.wearCount || 0) + 1; g.wearsSinceWash = (g.wearsSinceWash || 0) + 1; g.lastWornAt = Date.now();
    await idbPut('garments', g);
    var idx2 = state.garments.findIndex(function (x) { return x.id === g.id; });
    if (idx2 >= 0) state.garments[idx2] = g;
    closeModal(); toast('记上了，这件穿过 ' + g.wearCount + ' 次'); render();
  };
  var washedBtn = $('#geWashed');
  if (washedBtn) washedBtn.onclick = async function () {
    g.wearsSinceWash = 0;
    await idbPut('garments', g);
    closeModal(); toast('记上了，已清洗'); render();
  };
  var del = $('#geDelete');
  if (del) del.onclick = async function () {
    if (!(await confirmModal('删除这件衣服？', '照片和信息都会从衣柜删掉，不能恢复。', '删除'))) return;
    await idbDel('garments', g.id);
    state.garments = state.garments.filter(function (x) { return x.id !== g.id; });
    closeModal(); toast('已删除'); render();
  };
}


/* 白底处理：抠出衣服、居中放在纯白方形底图上。失败返回 null（保留原图）。 */
var __mattingSeq = 0;
window.__mattingCallbacks = {};
window.__mattingCallback = function (id, out) {
  var cb = window.__mattingCallbacks[id];
  if (cb) { delete window.__mattingCallbacks[id]; cb(out || null); }
};
function nativeWhiteBg(dataUrl) {
  return new Promise(function (resolve) {
    if (!window.AndroidBridge || !AndroidBridge.whiteBackground) { resolve(null); return; }
    var id = 'm' + (++__mattingSeq);
    var timer = setTimeout(function () { delete window.__mattingCallbacks[id]; resolve(null); }, 30000);
    window.__mattingCallbacks[id] = function (out) { clearTimeout(timer); resolve(out); };
    try { AndroidBridge.whiteBackground(id, dataUrl); }
    catch (e) { clearTimeout(timer); delete window.__mattingCallbacks[id]; resolve(null); }
  });
}
async function whiteBgDataUrl(dataUrl) {
  var native = await nativeWhiteBg(dataUrl);
  if (native) return native;
  return floodFillWhiteBg(dataUrl);
}
function floodFillWhiteBg(dataUrl) {
  return new Promise(function (resolve) {
    var img = new Image();
    img.onload = function () {
      try {
        var scale = Math.min(1, 900 / Math.max(img.naturalWidth, img.naturalHeight));
        var w = Math.max(1, Math.round(img.naturalWidth * scale));
        var h = Math.max(1, Math.round(img.naturalHeight * scale));
        var c = document.createElement('canvas'); c.width = w; c.height = h;
        var ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0, w, h);
        var imageData = ctx.getImageData(0, 0, w, h);
        var res = L.whiteBgMask(imageData.data, w, h);
        if (!res.ok) { resolve(null); return; }
        var d = imageData.data;
        for (var j = 0; j < w * h; j++) {
          if (!res.mask[j]) { var i = j * 4; d[i] = 255; d[i + 1] = 255; d[i + 2] = 255; d[i + 3] = 255; }
        }
        ctx.putImageData(imageData, 0, 0);
        var b = res.bbox;
        var pad = Math.round(Math.max(b.maxX - b.minX, b.maxY - b.minY) * 0.06) + 8;
        var sx = Math.max(0, b.minX - pad), sy = Math.max(0, b.minY - pad);
        var sw = Math.min(w - sx, (b.maxX - b.minX + 1) + pad * 2);
        var sh = Math.min(h - sy, (b.maxY - b.minY + 1) + pad * 2);
        var out = document.createElement('canvas'); out.width = 1000; out.height = 1000;
        var octx = out.getContext('2d');
        octx.fillStyle = '#ffffff'; octx.fillRect(0, 0, 1000, 1000);
        var os = Math.min(1000 / sw, 1000 / sh);
        var dw = Math.round(sw * os), dh = Math.round(sh * os);
        octx.drawImage(c, sx, sy, sw, sh, Math.round((1000 - dw) / 2), Math.round((1000 - dh) / 2), dw, dh);
        resolve(out.toDataURL('image/jpeg', 0.88));
      } catch (e) { resolve(null); }
    };
    img.onerror = function () { resolve(null); };
    img.src = dataUrl;
  });
}

/* ---------- 导入 + AI 识别队列 ---------- */
var importQueue = [];
async function handleGarmentFiles(e) {
  var files = Array.prototype.slice.call(e.target.files || []);
  e.target.value = '';
  if (!files.length) return;
  importQueue = [];
  for (var i = 0; i < files.length; i++) {
    try {
      var origPhoto = await fileToDataUrl(files[i], 1280, 0.82);
      var whitePhoto = await whiteBgDataUrl(origPhoto);
      var photo = whitePhoto || origPhoto;
      importQueue.push({
        id: uid(), photo: photo, status: 'wait', statusText: '等待识别',
        draft: { id: uid(), photo: photo, originalPhoto: whitePhoto ? origPhoto : '', name: '', category: 'top', color: '', tempMin: '', tempMax: '', season: '', styleTags: [], note: '', price: '', wearCount: 0, lastWornAt: 0, createdAt: Date.now() }
      });
    } catch (err) { toast('有一张照片读取失败，已跳过'); }
  }
  if (!importQueue.length) return;
  var mode = state.settings.aiMode || 'ask';
  if (mode === 'ai' && nativeSettings().hasKey) { showImportQueue(); runImportQueue(); }
  else if (mode === 'manual') { markQueueManual(); showImportQueue(); }
  else { showImportChoice(); }
}
$('#fileGarments').addEventListener('change', handleGarmentFiles);
$('#fileCamera').addEventListener('change', handleGarmentFiles);

function markQueueManual() {
  importQueue.forEach(function (q) {
    if (q.status === 'wait') { q.status = 'fail'; q.statusText = '手动填写'; }
  });
}
function showImportChoice() {
  var ns = nativeSettings();
  var html = '<button class="close">✕</button><h2>导入衣服（' + importQueue.length + ' 件）</h2>' +
    '<p class="muted">照片已经在手机本地抠好白底图。接下来怎么填衣服信息，你选：</p>' +
    '<section class="card"><h3>AI 自动分析</h3>' +
    '<p class="muted">自动识别名称、分类、颜色、适合温度，你确认一下就行，省事。' +
    '<b>提示：AI 分析会把衣服照片发送到外部 AI 服务（智谱）处理，照片会离开你的手机。</b>' +
    '介意的话选下面的手动填写，照片一步都不出手机。</p>' +
    '<div class="btnrow"><button class="btn" id="qChooseAi">' +
    (ns.hasKey ? '用 AI 自动分析' : '先填智谱 Key，再用 AI 分析') + '</button></div>' +
    (ns.hasKey ? '' : '<p class="muted">还没填智谱 Key，点上面按钮去「AI 识别设置」填，填好自动回到这里，照片不用重新拍。</p>') +
    '</section>' +
    '<section class="card"><h3>手动填写</h3>' +
    '<p class="muted">自己填名称和分类，照片只存在这台手机里，不发送给任何外部服务。</p>' +
    '<div class="btnrow"><button class="btn secondary" id="qChooseManual">手动填写</button></div></section>' +
    '<label class="f"><input type="checkbox" id="qRemember" style="width:auto"> 记住我的选择，以后不再问</label>';
  openModal(html);
  $('#qChooseAi').onclick = function () {
    try {
      if ($('#qRemember').checked) { state.settings.aiMode = 'ai'; saveSettings().catch(function () {}); }
      if (!nativeSettings().hasKey) {
        toast('先填智谱 Key，填好自动回到导入');
        closeModal(); switchTab('profile');
        setTimeout(function () {
          var el = $('#pfApiKey'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 350);
        return;
      }
      showImportQueue(); runImportQueue();
    } catch (e) { toast('出错了：' + (e && e.message ? e.message : e)); }
  };
  $('#qChooseManual').onclick = function () {
    try {
      if ($('#qRemember').checked) { state.settings.aiMode = 'manual'; saveSettings().catch(function () {}); }
      markQueueManual(); showImportQueue();
    } catch (e) { toast('出错了：' + (e && e.message ? e.message : e)); }
  };
}

function showImportQueue() {
  var ns = nativeSettings();
  var done = importQueue.filter(function (q) { return q.status === 'ok' || q.status === 'fail' || q.status === 'saved'; }).length;
  var html = '<button class="close">✕</button><h2>导入衣服（' + importQueue.length + ' 件）</h2>' +
    (importQueue.some(function (q) { return q.status === 'wait' || q.status === 'doing'; })
      ? '<p class="muted">AI 正在逐张识别（照片已发送到外部 AI 服务处理），结果预填在下面，你确认或改完再保存。失败的会标「待手动归类」，不影响其他张。</p>'
      : '<p class="muted">手动填写：填好名称和分类就能保存，照片只存在这台手机里。</p>') +
    '<div class="progress"><i style="width:' + Math.round(done / Math.max(1, importQueue.length) * 100) + '%"></i></div>' +
    '<p class="muted">进度 ' + done + ' / ' + importQueue.length + '</p><div id="queueList">' +
    importQueue.map(queueItemHtml).join('') + '</div>' +
    '<div class="btnrow"><button class="btn secondary" id="qClose">先关掉</button>' +
    '<button class="btn green" id="qSaveAll">全部保存入库</button></div>';
  openModal(html);
  $('#qClose').onclick = closeModal;
  $('#qSaveAll').onclick = saveImportQueue;
  bindQueueInputs();
}
function queueItemHtml(q, idx) {
  var statusCls = q.status === 'ok' ? 'ok' : q.status === 'fail' ? 'fail' : q.status === 'doing' ? 'doing' : 'wait';
  var catOpts = L.CATEGORIES.map(function (c) {
    return '<option value="' + c + '"' + (q.draft.category === c ? ' selected' : '') + '>' + L.CATEGORY_LABELS[c] + '</option>';
  }).join('');
  return '<div class="queue-item" data-q="' + q.id + '"><img src="' + q.photo + '" alt="">' +
    '<div class="grow"><span class="status ' + statusCls + '">' + esc(q.statusText) + '</span>' +
    '<label class="f">名称</label><input type="text" data-qf="name" value="' + esc(q.draft.name) + '" placeholder="待填写">' +
    '<div class="row2"><div><label class="f">分类</label><select data-qf="category">' + catOpts + '</select></div>' +
    '<div><label class="f">颜色</label><input type="text" data-qf="color" value="' + esc(q.draft.color) + '"></div></div>' +
    '<div class="row2"><div><label class="f">温度下限 ℃</label><input type="number" data-qf="tempMin" value="' + esc(q.draft.tempMin) + '"></div>' +
    '<div><label class="f">温度上限 ℃</label><input type="number" data-qf="tempMax" value="' + esc(q.draft.tempMax) + '"></div></div>' +
    '<label class="f">季节 / 风格标签</label><input type="text" data-qf="seasonTags" value="' +
    esc([q.draft.season].concat(q.draft.styleTags || []).filter(Boolean).join(',')) + '">' +
    '</div></div>';
}
function bindQueueInputs() {
  $$('#queueList [data-qf]').forEach(function (input) {
    input.addEventListener('change', function () {
      var wrap = input.closest('[data-q]');
      var q = importQueue.find(function (x) { return x.id === wrap.dataset.q; });
      if (!q) return;
      var field = input.dataset.qf;
      if (field === 'seasonTags') {
        var parts = input.value.split(/[,，、]/).map(function (s) { return s.trim(); }).filter(Boolean);
        q.draft.season = parts[0] || ''; q.draft.styleTags = parts.slice(1);
      } else if (field === 'tempMin' || field === 'tempMax') {
        q.draft[field] = input.value === '' ? '' : Number(input.value);
      } else {
        q.draft[field] = input.value;
      }
    });
  });
}
function refreshQueueUi() {
  if (!$('#queueList')) return;
  var done = importQueue.filter(function (q) { return q.status === 'ok' || q.status === 'fail'; }).length;
  var bar = $('.progress i'); if (bar) bar.style.width = Math.round(done / Math.max(1, importQueue.length) * 100) + '%';
  importQueue.forEach(function (q) {
    var el = document.querySelector('[data-q="' + q.id + '"] .status');
    if (el) {
      el.textContent = q.statusText;
      el.className = 'status ' + (q.status === 'ok' ? 'ok' : q.status === 'fail' ? 'fail' : q.status === 'doing' ? 'doing' : 'wait');
    }
    /* 只回填用户还没动过的空字段，避免覆盖手动修改 */
    var wrap = document.querySelector('[data-q="' + q.id + '"]');
    if (wrap && q.status === 'ok') {
      var nameEl = wrap.querySelector('[data-qf="name"]');
      if (nameEl && !nameEl.value) nameEl.value = q.draft.name || '';
      var catEl = wrap.querySelector('[data-qf="category"]');
      if (catEl) catEl.value = q.draft.category;
      var colorEl = wrap.querySelector('[data-qf="color"]');
      if (colorEl && !colorEl.value) colorEl.value = q.draft.color || '';
      var loEl = wrap.querySelector('[data-qf="tempMin"]');
      if (loEl && loEl.value === '') loEl.value = q.draft.tempMin;
      var hiEl = wrap.querySelector('[data-qf="tempMax"]');
      if (hiEl && hiEl.value === '') hiEl.value = q.draft.tempMax;
      var stEl = wrap.querySelector('[data-qf="seasonTags"]');
      if (stEl && !stEl.value) stEl.value = [q.draft.season].concat(q.draft.styleTags || []).filter(Boolean).join(',');
    }
  });
}
async function runImportQueue() {
  var ns = nativeSettings();
  for (var i = 0; i < importQueue.length; i++) {
    var q = importQueue[i];
    if (!ns.hasKey) {
      q.status = 'fail'; q.statusText = '待手动归类'; refreshQueueUi(); continue;
    }
    q.status = 'doing'; q.statusText = 'AI 识别中…'; refreshQueueUi();
    try {
      var small = await shrinkDataUrl(q.photo, 1024, 0.8);
      var res = await bridgeCall('recognizeGarment', small);
      if (res.ok && res.result) {
        var parsed = L.parseAiJson(typeof res.result === 'string' ? res.result : JSON.stringify(res.result));
        if (parsed && parsed.category) {
          Object.assign(q.draft, parsed);
          q.status = 'ok'; q.statusText = '识别完成，请确认';
        } else if (parsed) {
          Object.assign(q.draft, parsed, { category: q.draft.category });
          q.status = 'fail'; q.statusText = '待手动归类（分类没认准）';
        } else {
          q.status = 'fail'; q.statusText = '待手动归类（识别结果解析失败）';
        }
      } else {
        q.status = 'fail';
        q.statusText = '待手动归类：' + (res.error || '识别失败');
      }
    } catch (e) {
      q.status = 'fail'; q.statusText = '待手动归类：' + String(e && e.message || e);
    }
    refreshQueueUi();
  }
}
async function saveImportQueue() {
  /* 保存前把界面上的最新输入同步进 draft */
  $$('#queueList [data-qf]').forEach(function (input) {
    input.dispatchEvent(new Event('change'));
  });
  var n = 0;
  for (var i = 0; i < importQueue.length; i++) {
    var g = Object.assign({}, importQueue[i].draft);
    if (!g.name) g.name = '未命名衣物';
    g.category = L.normalizeCategory(g.category) || 'top';
    await idbPut('garments', g);
    state.garments.push(g); n += 1;
  }
  importQueue = [];
  closeModal(); toast('已收进衣柜，你现在有 ' + state.garments.length + ' 件衣服'); switchTab('wardrobe');
}


/* ---------- 衣柜统计 ---------- */
function distribution(items, keyFn) {
  var map = {};
  items.forEach(function (g) {
    var keys = keyFn(g);
    (Array.isArray(keys) ? keys : [keys]).forEach(function (k) {
      k = (k || '').toString().trim();
      if (!k) return;
      map[k] = (map[k] || 0) + 1;
    });
  });
  return Object.keys(map).map(function (k) { return { label: k, count: map[k] }; })
    .sort(function (a, b) { return b.count - a.count; }).slice(0, 8);
}
function barsHtml(title, rows, total) {
  if (!rows.length) return '';
  var max = rows[0].count;
  return '<h3 style="margin-top:16px">' + title + '</h3>' + rows.map(function (r) {
    var pct = total ? Math.round(r.count / total * 100) : 0;
    return '<div class="bar-row"><div class="bl">' + esc(r.label) + '</div>' +
      '<div class="bt"><i style="width:' + Math.round(r.count / max * 100) + '%"></i></div>' +
      '<div class="bn">' + r.count + '件 ' + pct + '%</div></div>';
  }).join('');
}
function statsCardHtml() {
  var gs = state.garments;
  if (!gs.length) return '';
  var totalPrice = gs.reduce(function (sum, g) { return sum + (Number(g.price) || 0); }, 0);
  var idle = gs.filter(function (g) { return !(g.wearCount > 0); });
  var stale = gs.filter(function (g) {
    return g.wearCount > 0 && g.lastWornAt && (Date.now() - g.lastWornAt > 90 * 86400000);
  });
  var mostWorn = gs.filter(function (g) { return g.wearCount > 0; })
    .sort(function (a, b) { return b.wearCount - a.wearCount; }).slice(0, 3);
  var diag = L.wardrobeDiagnosis(gs);
  var html = '<section class="card"><h2>衣服统计</h2>' +
    '<p class="muted">共 ' + diag.total + ' 件，闲置 ' + diag.idleCount + ' 件（' +
    Math.round(diag.idleRatio * 100) + '% 没穿过），平均每件穿过 ' +
    (diag.total ? (gs.reduce(function (a, g) { return a + (g.wearCount || 0); }, 0) / diag.total).toFixed(1) : 0) +
    ' 次，已存 ' + state.outfits.length + ' 套穿搭。</p>' +
    (diag.washList.length
      ? '<h3 style="margin-top:16px">该洗了（' + diag.washList.length + ' 件）</h3>' +
        diag.washList.slice(0, 8).map(function (g) {
          return '<div class="list-item"><div class="grow">' + esc(g.name || '未命名') +
            ' · 已穿 ' + (g.wearsSinceWash || 0) + ' 次</div>' +
            '<button class="btn ghost small" data-washed="' + g.id + '">洗好了</button></div>';
        }).join('')
      : '') +
    barsHtml('颜色分布', distribution(gs, function (g) { return g.color; }), gs.length) +
    barsHtml('季节分布', distribution(gs, function (g) { return g.season; }), gs.length) +
    barsHtml('风格分布', distribution(gs, function (g) { return g.styleTags || []; }), gs.length);
  if (mostWorn.length) {
    html += '<h3 style="margin-top:16px">最常穿</h3>' + mostWorn.map(function (g) {
      return '<div class="list-item"><div class="grow">' + esc(g.name || '未命名') + '</div>' +
        '<span class="tag">穿过 ' + g.wearCount + ' 次</span></div>';
    }).join('');
  }
  html += '<h3 style="margin-top:16px">闲置提醒</h3>';
  if (idle.length || stale.length) {
    html += '<p class="muted">' +
      (idle.length ? '有 ' + idle.length + ' 件录入后还没穿过' : '') +
      (idle.length && stale.length ? '，' : '') +
      (stale.length ? '有 ' + stale.length + ' 件超过 3 个月没穿' : '') +
      '。下次搭配优先考虑它们，或者考虑断舍离。</p>' +
      idle.concat(stale).slice(0, 6).map(function (g) {
        return '<div class="list-item"><div class="grow">' + esc(L.CATEGORY_LABELS[g.category]) + ' · ' +
          esc(g.name || '未命名') + '</div><span class="tag">' +
          (g.wearCount > 0 ? '很久没穿' : '还没穿过') + '</span></div>';
      }).join('');
  } else {
    html += '<p class="muted">每件都穿过，衣柜利用率不错。</p>';
  }
  html += '</section>';
  return html;
}

/* ---------- 穿搭灵感 ---------- */
function viewInspiration() {
  var html = '<section class="card"><h2>穿搭灵感</h2><p class="muted">刷到喜欢的穿搭，截图存这里，写下喜欢的点，以后搭配时学这个风格。</p>' +
    '<div class="btnrow"><button class="btn" id="btnAddInsp">添加灵感截图</button></div></section>' +
    randomInspirationHtml();
  if (!state.inspirations.length) {
    html += '<div class="empty"><div class="big">✦</div>还没有灵感截图。</div>';
  } else {
    html += state.inspirations.map(function (it) {
      return '<section class="card" data-insp="' + it.id + '">' +
        (it.photo ? '<img class="thumb" src="' + it.photo + '" alt="">' : '') +
        '<h3 style="margin-top:10px">' + esc(it.source || '灵感') + '</h3>' +
        '<p class="muted">' + esc(it.note || '') + '</p>' +
        '<div>' + (it.styleTags || []).map(function (t) { return '<span class="tag">' + esc(t) + '</span>'; }).join('') + '</div>' +
        '<div class="btnrow"><button class="btn secondary small" data-insp-edit="' + it.id + '">编辑</button>' +
        '<button class="btn ghost small" data-insp-del="' + it.id + '">删除</button></div></section>';
    }).join('');
  }
  return html;
}
var singleFileTarget = null;
function pickSingleImage(cb) {
  singleFileTarget = cb;
  $('#fileSingle').click();
}
$('#fileSingle').addEventListener('change', async function (e) {
  var file = (e.target.files || [])[0];
  e.target.value = '';
  if (!file || !singleFileTarget) return;
  try {
    var photo = await fileToDataUrl(file, 1280, 0.82);
    singleFileTarget(photo);
  } catch (err) { toast('图片读取失败'); }
  singleFileTarget = null;
});
function bindInspiration() {
  bindRandomInspiration();
  $('#btnAddInsp').onclick = function () {
    pickSingleImage(function (photo) {
      inspirationModal({ id: uid(), photo: photo, source: '', note: '', styleTags: [], createdAt: Date.now() }, true);
    });
  };
  $$('[data-insp-edit]').forEach(function (b) {
    b.onclick = function () {
      var it = state.inspirations.find(function (x) { return x.id === b.dataset.inspEdit; });
      if (it) inspirationModal(it, false);
    };
  });
  $$('[data-insp-del]').forEach(function (b) {
    b.onclick = async function () {
      if (!(await confirmModal('删除这条灵感？', '截图和记录都会删掉。', '删除'))) return;
      await idbDel('inspirations', b.dataset.inspDel);
      state.inspirations = state.inspirations.filter(function (x) { return x.id !== b.dataset.inspDel; });
      render();
    };
  });
}
function inspirationModal(it, isNew) {
  openModal('<button class="close">✕</button><h2>' + (isNew ? '添加灵感' : '编辑灵感') + '</h2>' +
    (it.photo ? '<img class="thumb" src="' + it.photo + '" alt="">' : '') +
    '<label class="f">来源</label><input type="text" id="inSource" value="' + esc(it.source) + '" placeholder="比如 抖音某博主">' +
    '<label class="f">喜欢的点</label><textarea id="inNote" placeholder="比如 颜色搭配、版型">' + esc(it.note) + '</textarea>' +
    '<label class="f">风格标签（逗号分隔）</label><input type="text" id="inTags" value="' + esc((it.styleTags || []).join(',')) + '">' +
    '<div class="btnrow"><button class="btn" id="inSave">保存</button></div>');
  $('#inSave').onclick = async function () {
    it.source = $('#inSource').value.trim();
    it.note = $('#inNote').value.trim();
    it.styleTags = $('#inTags').value.split(/[,，、]/).map(function (s) { return s.trim(); }).filter(Boolean);
    await idbPut('inspirations', it);
    var idx = state.inspirations.findIndex(function (x) { return x.id === it.id; });
    if (idx >= 0) state.inspirations[idx] = it; else state.inspirations.push(it);
    closeModal(); toast('灵感已保存'); render();
  };
}

/* ---------- 搭配图鉴 ---------- */
function viewOutfits() {
  var html = '<section class="card"><h2>搭配图鉴</h2><p class="muted">穿过的搭配存这里：第一张平铺图，左右滑第二张是上身图。</p>' +
    '<div class="btnrow"><button class="btn" id="btnAddOutfit">新建搭配记录</button></div></section>';
  if (!state.outfits.length) {
    html += '<div class="empty"><div class="big">▤</div>还没有搭配记录。在今日穿搭点「穿了，存图鉴」也能存进来。</div>';
  } else {
    html += state.outfits.slice().sort(function (a, b) { return (b.createdAt || 0) - (a.createdAt || 0); }).map(function (o) {
      var imgs = [o.flatPhoto, o.tryOnPhoto].filter(Boolean);
      var names = (o.garmentIds || []).map(function (id) {
        var g = state.garments.find(function (x) { return x.id === id; });
        return g ? g.name : null;
      }).filter(Boolean);
      return '<section class="card"><h3>' + esc(o.title || '搭配') + '</h3>' +
        (imgs.length
          ? '<div class="swipe">' + imgs.map(function (src) { return '<img src="' + src + '" alt="">'; }).join('') + '</div>' +
            (imgs.length > 1 ? '<div class="dots">← 左右滑动看上身图 →</div>' : '')
          : '') +
        '<p class="muted">' + esc(o.date || '') + (o.temp ? ' · ' + esc(o.temp) : '') +
        (names.length ? '<br>单品：' + esc(names.join('、')) : '') +
        (o.rating ? '<br>评价：' + esc(o.rating) : '') + '</p>' +
        '<div class="btnrow"><button class="btn secondary small" data-outfit-edit="' + o.id + '">编辑</button>' +
        '<button class="btn ghost small" data-outfit-del="' + o.id + '">删除</button></div></section>';
    }).join('');
  }
  return html;
}
function bindOutfits() {
  $('#btnAddOutfit').onclick = function () {
    outfitModal({ id: uid(), title: '', flatPhoto: '', tryOnPhoto: '', temp: '', garmentIds: [], date: new Date().toISOString().slice(0, 10), rating: '', createdAt: Date.now() }, true);
  };
  $$('[data-outfit-edit]').forEach(function (b) {
    b.onclick = function () {
      var o = state.outfits.find(function (x) { return x.id === b.dataset.outfitEdit; });
      if (o) outfitModal(o, false);
    };
  });
  $$('[data-outfit-del]').forEach(function (b) {
    b.onclick = async function () {
      if (!(await confirmModal('删除这条搭配？', '记录和图片都会删掉。', '删除'))) return;
      await idbDel('outfits', b.dataset.outfitDel);
      state.outfits = state.outfits.filter(function (x) { return x.id !== b.dataset.outfitDel; });
      render();
    };
  });
}
function outfitModal(o, isNew) {
  function slotHtml(id, label, photo) {
    return '<label class="f">' + label + '</label><div class="slot" id="' + id + '" style="aspect-ratio:3/2">' +
      (photo ? '<img src="' + photo + '" alt="">' : '<span>点这里选图</span>') + '</div>';
  }
  openModal('<button class="close">✕</button><h2>' + (isNew ? '新建搭配' : '编辑搭配') + '</h2>' +
    '<label class="f">标题</label><input type="text" id="ofTitle" value="' + esc(o.title) + '" placeholder="比如 周末出门这套">' +
    slotHtml('ofFlat', '平铺图', o.flatPhoto) + slotHtml('ofTryOn', '上身图', o.tryOnPhoto) +
    '<div class="row2"><div><label class="f">适合温度</label><input type="text" id="ofTemp" value="' + esc(o.temp) + '" placeholder="比如 5℃"></div>' +
    '<div><label class="f">日期</label><input type="text" id="ofDate" value="' + esc(o.date) + '"></div></div>' +
    '<label class="f">用到的单品（勾选）</label><div id="ofGarments">' +
    (state.garments.length
      ? state.garments.map(function (g) {
          return '<label style="display:block;padding:6px 0"><input type="checkbox" value="' + g.id + '"' +
            ((o.garmentIds || []).indexOf(g.id) >= 0 ? ' checked' : '') + '> ' +
            esc(L.CATEGORY_LABELS[g.category]) + ' · ' + esc(g.name) + '</label>';
        }).join('')
      : '<p class="muted">衣柜还没有单品。</p>') + '</div>' +
    '<label class="f">评价</label><textarea id="ofRating">' + esc(o.rating) + '</textarea>' +
    '<div class="btnrow"><button class="btn" id="ofSave">保存</button></div>');
  $('#ofFlat').onclick = function () { pickSingleImage(function (p) { o.flatPhoto = p; outfitModal(o, isNew); }); };
  $('#ofTryOn').onclick = function () { pickSingleImage(function (p) { o.tryOnPhoto = p; outfitModal(o, isNew); }); };
  $('#ofSave').onclick = async function () {
    o.title = $('#ofTitle').value.trim() || '搭配';
    o.temp = $('#ofTemp').value.trim();
    o.date = $('#ofDate').value.trim();
    o.rating = $('#ofRating').value.trim();
    o.garmentIds = $$('#ofGarments input:checked').map(function (c) { return c.value; });
    await idbPut('outfits', o);
    var idx = state.outfits.findIndex(function (x) { return x.id === o.id; });
    if (idx >= 0) state.outfits[idx] = o; else state.outfits.push(o);
    closeModal(); toast('搭配已保存'); render();
  };
}

/* ---------- 模特卡与规则 / 设置 ---------- */
var MODEL_SLOTS = [['front', '正面全身'], ['side', '侧面全身'], ['back', '背面全身'], ['face', '脸部特写'], ['background', '常用背景']];
function viewProfile() {
  var s = state.settings;
  var ns = nativeSettings();
  var html = '<section class="card"><h2>我的模特卡</h2>' +
    '<p class="muted">填上身高体重、放几张全身照，以后生成上身效果图就按你的身材来。</p>' +
    '<div class="row2"><div><label class="f">身高 cm</label><input type="number" id="pfHeight" value="' + esc(s.heightCm) + '" placeholder="比如 162"></div>' +
    '<div><label class="f">体重 kg</label><input type="number" id="pfWeight" value="' + esc(s.weightKg) + '" placeholder="比如 52"></div></div>' +
    '<label class="f">所在城市（查天气用）</label><input type="text" id="pfCity" value="' + esc(s.city) + '" placeholder="比如 太原">' +
    '<label class="f">身材/风格备注</label><textarea id="pfNote" placeholder="比如 梨形身材，喜欢温柔一点的风格">' + esc(s.modelNote) + '</textarea>' +
    '<div class="btnrow"><button class="btn" id="pfSave">保存模特卡</button></div>' +
    '<label class="f">模特照片</label><div class="slots">' +
    MODEL_SLOTS.map(function (slot) {
      var img = (s.modelImages || {})[slot[0]];
      return '<div class="slot" data-slot="' + slot[0] + '">' +
        (img ? '<img src="' + img + '" alt="">' : '<span>＋<br>' + slot[1] + '</span>') + '</div>';
    }).join('') + '</div></section>';

  html += '<section class="card"><h2>搭配规则</h2><p class="muted">我会按这些规则给你挑衣服，你每次的反馈也会变成新规则。</p>' +
    state.rules.map(function (r) {
      return '<div class="list-item"><div class="grow">' + esc(r.text) + '</div>' +
        '<button class="iconbtn" data-rule-edit="' + r.id + '">改</button>' +
        '<button class="iconbtn" data-rule-del="' + r.id + '">删</button></div>';
    }).join('') +
    '<div class="btnrow"><button class="btn secondary" id="btnAddRule">＋ 加一条规则</button></div></section>';

  html += '<section class="card"><h2>缺口清单</h2><p class="muted">衣柜里缺的单品记这里，逛街时照着补，不乱买。</p>' +
    (state.gaps.length ? state.gaps.map(function (g) {
      return '<div class="list-item"><div class="grow" style="' + (g.done ? 'text-decoration:line-through;color:var(--muted)' : '') + '">' +
        esc(g.text) + '</div>' +
        '<button class="iconbtn" data-gap-toggle="' + g.id + '">' + (g.done ? '重开' : '已买到') + '</button>' +
        '<button class="iconbtn" data-gap-del="' + g.id + '">删</button></div>';
    }).join('') : '<p class="muted">清单是空的，说明暂时不缺什么。</p>') +
    '<div class="btnrow"><button class="btn secondary" id="btnAddGap">＋ 记一件缺的</button></div></section>';

  html += '<section class="card"><h2>数据备份</h2>' +
    '<p class="muted">你的衣柜数据只存在这台手机里。卸载 App 会删掉本地数据，建议定期导出备份，换手机时导入就能恢复。</p>' +
    '<div class="btnrow"><button class="btn secondary" id="btnExport">导出备份</button>' +
    '<button class="btn secondary" id="btnImportBackup">导入备份</button></div></section>';

  html += '<section class="card"><div class="switch-row"><div><h3>每天 07:00 穿搭提醒</h3>' +
    '<p class="muted">' + (ns.inApp
      ? (!ns.notifyPermission ? '通知权限还没授予，提醒发不出来，请在系统设置里允许本 App 发送通知。'
        : ns.exactAlarm ? '到点准时提醒你看今日穿搭。' : '未获得精确闹钟权限，提醒可能略有延迟。')
      : '在 App 内打开时生效。') + '</p>' +
    (ns.inApp && !ns.exactAlarm ? '<button class="btn ghost small" id="btnExactAlarm">去开启精确提醒</button>' : '') +
    '</div>' +
    '<label class="switch"><input type="checkbox" id="pfNotify" ' + (s.notify ? 'checked' : '') +
    '><span class="track"></span></label></div></section>';

  html += '<section class="card"><h2>AI 识别设置</h2>' +
    '<p class="muted" style="margin-top:10px">AI 识别服务配置。填入智谱 API Key 后，拍照导入可自动识别衣服的名称、分类和颜色。Key 只保存在本机，不会上传到我们的服务器（我们也没有服务器）。</p>' +
    '<label class="f">智谱 API Key' + (ns.hasKey ? '（已保存：' + esc(ns.maskedKey) + '）' : '') + '</label>' +
    '<input type="password" id="pfApiKey" placeholder="' + (ns.hasKey ? '留空保持不变，填新值则替换' : '粘贴你的 API Key') + '" autocomplete="off">' +
    '<label class="f">视觉模型名</label><input type="text" id="pfModel" value="' + esc(ns.model || 'glm-4.6v-flash') + '">' +
    '<label class="f">录入衣服时</label><select id="pfAiMode">' +
    '<option value="ask"' + ((state.settings.aiMode || 'ask') === 'ask' ? ' selected' : '') + '>每次让我选（AI 分析 / 手动填写）</option>' +
    '<option value="ai"' + (state.settings.aiMode === 'ai' ? ' selected' : '') + '>总是 AI 自动分析（照片发外部 AI）</option>' +
    '<option value="manual"' + (state.settings.aiMode === 'manual' ? ' selected' : '') + '>总是手动填写（照片不出手机）</option></select>' +
    '<div class="btnrow"><button class="btn secondary" id="btnSaveKey">保存</button>' +
    '<button class="btn ghost" id="btnTestKey">测试连接</button></div>' +
    '<p class="muted" id="keyTestResult"></p></section>';

  html += '<section class="card"><h2>关于衣橱助理</h2>' +
    '<p class="muted">版本 1.9 · 帮你看清自己到底有多少衣服，每天按天气挑好一套。</p>' +
    '<div class="btnrow"><button class="btn secondary" id="btnPrivacy">隐私说明</button></div></section>';
  return html;
}
function bindProfile() {
  $('#pfSave').onclick = async function () {
    state.settings.heightCm = $('#pfHeight').value.trim();
    state.settings.weightKg = $('#pfWeight').value.trim();
    state.settings.city = $('#pfCity').value.trim();
    state.settings.modelNote = $('#pfNote').value.trim();
    await saveSettings(); toast('模特卡已保存');
  };
  $$('[data-slot]').forEach(function (el) {
    el.onclick = function () {
      pickSingleImage(async function (photo) {
        state.settings.modelImages = state.settings.modelImages || {};
        state.settings.modelImages[el.dataset.slot] = photo;
        await saveSettings(); toast('照片已保存'); render();
      });
    };
  });
  $('#btnAddRule').onclick = function () { ruleModal(null); };
  $$('[data-rule-edit]').forEach(function (b) {
    b.onclick = function () { ruleModal(state.rules.find(function (r) { return r.id === b.dataset.ruleEdit; })); };
  });
  $$('[data-rule-del]').forEach(function (b) {
    b.onclick = async function () {
      if (!(await confirmModal('删除这条规则？', '以后挑衣服就不再按这条来了。', '删除'))) return;
      await idbDel('rules', b.dataset.ruleDel);
      state.rules = state.rules.filter(function (r) { return r.id !== b.dataset.ruleDel; });
      render();
    };
  });
  $('#btnAddGap').onclick = function () {
    openModal('<button class="close">✕</button><h2>记一件缺的</h2>' +
      '<label class="f">缺什么</label><input type="text" id="gapText" placeholder="比如 一双白色平底鞋">' +
      '<div class="btnrow"><button class="btn" id="gapSave">记下来</button></div>');
    $('#gapSave').onclick = async function () {
      var text = $('#gapText').value.trim();
      if (!text) { toast('先写缺什么'); return; }
      var item = { id: uid(), text: text, done: false, createdAt: Date.now() };
      await idbPut('gaps', item); state.gaps.push(item);
      closeModal(); render();
    };
  };
  $$('[data-gap-toggle]').forEach(function (b) {
    b.onclick = async function () {
      var g = state.gaps.find(function (x) { return x.id === b.dataset.gapToggle; });
      if (!g) return;
      g.done = !g.done; await idbPut('gaps', g); render();
    };
  });
  $$('[data-gap-del]').forEach(function (b) {
    b.onclick = async function () {
      await idbDel('gaps', b.dataset.gapDel);
      state.gaps = state.gaps.filter(function (g) { return g.id !== b.dataset.gapDel; });
      render();
    };
  });
  var exactBtn = $('#btnExactAlarm');
  if (exactBtn) exactBtn.onclick = function () {
    if (window.AndroidBridge && window.AndroidBridge.openExactAlarmSettings) {
      window.AndroidBridge.openExactAlarmSettings();
    }
  };
  var sw = $('#pfNotify');
  if (sw) sw.onchange = async function () {
    state.settings.notify = sw.checked; await saveSettings();
    if (window.AndroidBridge && window.AndroidBridge.setDailyNotify) window.AndroidBridge.setDailyNotify(sw.checked);
    toast(sw.checked ? '已开启每天 07:00 提醒' : '已关闭每日提醒');
    setTimeout(render, 400);
  };
  $('#btnSaveKey').onclick = function () {
    var key = $('#pfApiKey').value.trim();
    var model = $('#pfModel').value.trim() || 'glm-4.6v-flash';
    if (window.AndroidBridge && window.AndroidBridge.saveApiSettings) {
      window.AndroidBridge.saveApiSettings(key, model);
      state.settings.aiMode = ($('#pfAiMode') || {}).value || state.settings.aiMode; saveSettings();
      if (key && importQueue.some(function (q) { return q.status === 'wait'; })) {
        toast('Key 已保存，回到导入选择'); setTimeout(showImportChoice, 400);
      } else { toast('已保存'); setTimeout(render, 300); }
    } else toast('请在 App 内打开再设置');
  };
  $('#btnTestKey').onclick = async function () {
    var out = $('#keyTestResult');
    out.textContent = '正在测试连接…';
    var key = $('#pfApiKey').value.trim();
    var model = $('#pfModel').value.trim() || 'glm-4.6v-flash';
    if (key && window.AndroidBridge && window.AndroidBridge.saveApiSettings) {
      window.AndroidBridge.saveApiSettings(key, model);
    }
    var res = await bridgeCall('testConnection', '');
    out.textContent = res.ok ? '连接成功，AI 识别可以用了 ✓' : ('连接失败：' + (res.error || '未知错误'));
  };
  $('#btnExport').onclick = exportBackup;
  $('#btnImportBackup').onclick = function () {
    if (window.AndroidBridge && window.AndroidBridge.importBackup) window.AndroidBridge.importBackup();
    else $('#fileBackup').click();
  };
  $('#btnPrivacy').onclick = function () {
    openModal('<button class="close">✕</button><h2>隐私说明</h2>' +
      '<p class="muted" style="font-size:14px;color:var(--ink)">' +
      '1. 你的衣柜照片、搭配记录、模特卡等数据只保存在这台手机本地，我们没有服务器，不会上传、不会收集。<br><br>' +
      '2. 使用 AI 识别时，你导入的衣服照片会发送到智谱 AI 的接口（open.bigmodel.cn）进行识别处理，识别结果返回后保存在本地。介意的话可以不开启 AI 识别，手动归类一样能用。<br><br>' +
      '3. 查天气时只发送你填写的城市名到天气服务（Open-Meteo），不发送定位。<br><br>' +
      '4. 卸载 App 会删除本地数据，请提前导出备份。<br><br>' +
      '5. 每日提醒在手机本地触发，不需要账号、不需要登录。</p>' +
      '<div class="btnrow"><button class="btn" onclick="document.querySelector(\'#modalRoot\').innerHTML=\'\'">知道了</button></div>');
  };
}
function ruleModal(rule) {
  openModal('<button class="close">✕</button><h2>' + (rule ? '修改规则' : '加一条规则') + '</h2>' +
    '<label class="f">规则内容</label><textarea id="ruleText" placeholder="比如 黑色外套里面不要叠两层">' +
    esc(rule ? rule.text : '') + '</textarea>' +
    '<div class="btnrow"><button class="btn" id="ruleSave">保存</button></div>');
  $('#ruleSave').onclick = async function () {
    var text = $('#ruleText').value.trim();
    if (!text) { toast('先写规则内容'); return; }
    if (rule) { rule.text = text; await idbPut('rules', rule); }
    else {
      var item = { id: uid(), text: text, createdAt: Date.now() };
      await idbPut('rules', item); state.rules.push(item);
    }
    closeModal(); render();
  };
}

/* ---------- 备份 ---------- */
async function exportBackup() {
  var backup = L.makeBackup({
    garments: state.garments, inspirations: state.inspirations, outfits: state.outfits,
    rules: state.rules, gaps: state.gaps,
    settings: Object.assign({}, state.settings)
  });
  var json = JSON.stringify(backup);
  if (window.AndroidBridge && window.AndroidBridge.exportBackup) {
    window.AndroidBridge.exportBackup(json);
    toast('请选择备份保存位置');
  } else {
    var blob = new Blob([json], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'ai-wardrobe-backup.json';
    a.click();
    URL.revokeObjectURL(a.href);
  }
}
window.__importBackupJson = async function (json) {
  var obj;
  try { obj = JSON.parse(json); } catch (e) { toast('备份文件解析失败'); return; }
  var check = L.validateBackup(obj);
  if (!check.ok) { toast(check.error); return; }
  if (!(await confirmModal('导入备份？', '将用备份里的衣柜、灵感、图鉴、规则替换当前数据。', '导入'))) return;
  var names = ['garments', 'inspirations', 'outfits', 'rules', 'gaps'];
  for (var i = 0; i < names.length; i++) {
    await idbClear(names[i]);
    for (var j = 0; j < obj[names[i]].length; j++) await idbPut(names[i], obj[names[i]][j]);
  }
  if (obj.settings) { state.settings = Object.assign(state.settings, obj.settings); await saveSettings(); }
  await loadAll();
  toast('备份已导入，你现在有 ' + state.garments.length + ' 件衣服');
  render();
};
$('#fileBackup').addEventListener('change', function (e) {
  var file = (e.target.files || [])[0];
  e.target.value = '';
  if (!file) return;
  file.text().then(function (text) { window.__importBackupJson(text); });
});

/* ---------- 首次引导 ---------- */
function showOnboarding() {
  var pages = [
    ['👗', '拍下你的衣服', '把衣柜里的衣服一件件拍进来，建一个属于你的电子衣橱。先看看自己到底有多少件衣服。'],
    ['✦', 'AI 自动归类', '拍照后 AI 自动认出名称、分类和颜色，你确认一下就好，不用手动整理。'],
    ['☀', '每天挑好一套', '每天早上按天气从你的衣柜里挑好一套，不用站在衣柜前纠结。']
  ];
  var idx = 0;
  function draw() {
    var p = pages[idx];
    $('#modalRoot').innerHTML = '<div class="modal-mask"><div class="modal" style="text-align:center;padding-top:36px">' +
      '<div style="font-size:56px">' + p[0] + '</div><h2 style="margin-top:14px">' + p[1] + '</h2>' +
      '<p class="muted" style="font-size:15px;max-width:320px;margin:10px auto">' + p[2] + '</p>' +
      '<div class="dots">' + pages.map(function (_, i) { return i === idx ? '●' : '○'; }).join(' ') + '</div>' +
      '<div class="btnrow"><button class="btn" id="obNext">' + (idx === pages.length - 1 ? '开始建衣柜' : '下一步') + '</button></div>' +
      (idx < pages.length - 1 ? '<button class="btn ghost small" id="obSkip">跳过</button>' : '') +
      '</div></div>';
    $('#obNext').onclick = async function () {
      if (idx < pages.length - 1) { idx += 1; draw(); }
      else {
        state.settings.onboarded = true; await saveSettings(); closeModal(); switchTab('wardrobe');
      }
    };
    var skip = $('#obSkip');
    if (skip) skip.onclick = async function () {
      state.settings.onboarded = true; await saveSettings(); closeModal();
    };
  }
  draw();
}

/* ---------- 启动 ---------- */
(async function init() {
  try {
    await openDb();
    await loadAll();
  } catch (e) {
    $('#view').innerHTML = '<section class="card"><h2>数据打开失败</h2><p class="muted">' + esc(String(e)) + '</p></section>';
    return;
  }
  render();
  if (!state.settings.onboarded) showOnboarding();
  else if (state.settings.city) fetchWeather();
})();
