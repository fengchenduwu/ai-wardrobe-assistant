/* AI穿搭助理 - 纯逻辑层（浏览器与 Node 测试共用） */
(function (global) {
  'use strict';
  var CATEGORIES = ['top', 'bottom', 'outer', 'shoes', 'accessory', 'intimate'];
  var CATEGORY_LABELS = { top: '上装', bottom: '下装', outer: '外套', shoes: '鞋子', accessory: '配饰', intimate: '贴身' };
  var CATEGORY_ALIASES = {
    '上装': 'top', '上衣': 'top', 'top': 'top',
    '下装': 'bottom', '下衣': 'bottom', '裤子': 'bottom', 'bottom': 'bottom',
    '外套': 'outer', 'outer': 'outer',
    '鞋子': 'shoes', '鞋': 'shoes', 'shoes': 'shoes',
    '配饰': 'accessory', '配件': 'accessory', 'accessory': 'accessory',
    '丝袜': 'accessory', '连裤袜': 'accessory', '打底裤': 'accessory',
    '贴身': 'intimate', '内衣': 'intimate', '内裤': 'intimate', '文胸': 'intimate',
    '胸罩': 'intimate', '袜子': 'intimate', '打底': 'intimate', '睡衣': 'intimate',
    '家居服': 'intimate', 'intimate': 'intimate'
  };
  var SEED_RULES = [
    '问「今天穿什么」时直接挑好一套，不让用户自己选',
    '搭配留一点亮色，避免整套太灰',
    '帽子、围巾、包包等配件可直接配进搭配',
    '衣柜清单里没有的衣服记进「缺口清单」，绝不把没有的衣服说成有',
    '每次纠正都提炼成一条规则记住'
  ];

  function normalizeCategory(v) {
    if (!v || typeof v !== 'string') return null;
    var key = v.trim();
    return CATEGORY_ALIASES[key] || CATEGORY_ALIASES[key.toLowerCase()] || null;
  }

  function categoryCounts(garments) {
    var counts = { all: 0 };
    CATEGORIES.forEach(function (c) { counts[c] = 0; });
    (garments || []).forEach(function (g) {
      counts.all += 1;
      if (counts.hasOwnProperty(g.category)) counts[g.category] += 1;
    });
    return counts;
  }

  function tempFits(g, temp) {
    if (temp === null || temp === undefined || isNaN(temp)) return true;
    var lo = (g.tempMin === null || g.tempMin === undefined || g.tempMin === '') ? -99 : Number(g.tempMin);
    var hi = (g.tempMax === null || g.tempMax === undefined || g.tempMax === '') ? 99 : Number(g.tempMax);
    if (isNaN(lo)) lo = -99;
    if (isNaN(hi)) hi = 99;
    return temp >= lo && temp <= hi;
  }

  /* 按温度从真实衣柜挑一套。空衣柜/缺关键单品时返回 missing，绝不虚构。
     opts: {temp, avoidIds:[], preferBright:bool, seed:number} */
  function pickOutfit(garments, opts) {
    opts = opts || {};
    var temp = (opts.temp === undefined) ? null : opts.temp;
    var avoid = {};
    (opts.avoidIds || []).forEach(function (id) { avoid[id] = true; });
    var pool = (garments || []).filter(function (g) { return tempFits(g, temp); });
    function byCat(cat) { return pool.filter(function (g) { return g.category === cat; }); }
    function choose(list) {
      if (!list.length) return null;
      var fresh = list.filter(function (g) { return !avoid[g.id]; });
      var src = fresh.length ? fresh : list;
      var seed = Math.abs(Math.floor(opts.seed || 0));
      return src[seed % src.length];
    }
    var needOuter = (temp !== null && temp !== undefined && !isNaN(temp) && temp <= 12);
    var picked = {
      top: choose(byCat('top')),
      bottom: choose(byCat('bottom')),
      outer: needOuter ? choose(byCat('outer')) : null,
      shoes: choose(byCat('shoes')),
      accessory: choose(byCat('accessory'))
    };
    var missing = [];
    if (!picked.top) missing.push('上装');
    if (!picked.bottom) missing.push('下装');
    if (needOuter && !picked.outer) missing.push('外套');
    if (!picked.shoes) missing.push('鞋子');
    var items = [picked.outer, picked.top, picked.bottom, picked.shoes, picked.accessory]
      .filter(function (x) { return !!x; });
    return { ok: missing.length === 0, items: items, picked: picked, missing: missing, needOuter: needOuter };
  }

  /* 解析 AI 返回：容忍 markdown 代码块与前后多余文字 */
  function parseAiJson(text) {
    if (!text || typeof text !== 'string') return null;
    var s = text.trim();
    s = s.replace(/```(?:json)?/gi, '').trim();
    var start = s.indexOf('{');
    var end = s.lastIndexOf('}');
    if (start < 0 || end <= start) return null;
    var obj;
    try { obj = JSON.parse(s.slice(start, end + 1)); } catch (e) { return null; }
    if (!obj || typeof obj !== 'object') return null;
    var category = normalizeCategory(obj.category || obj['分类']);
    var tags = obj.styleTags || obj.tags || obj['风格标签'] || [];
    if (typeof tags === 'string') tags = tags.split(/[,，、\s]+/).filter(Boolean);
    if (!Array.isArray(tags)) tags = [];
    function num(v) {
      if (v === null || v === undefined || v === '') return '';
      var n = Number(String(v).replace(/[^0-9.\-]/g, ''));
      return isNaN(n) ? '' : n;
    }
    return {
      name: String(obj.name || obj['名称'] || '').trim(),
      category: category, /* null = 非法分类，降级待手动归类 */
      color: String(obj.color || obj['颜色'] || '').trim(),
      tempMin: num(obj.tempMin !== undefined ? obj.tempMin : obj['适合温度下限']),
      tempMax: num(obj.tempMax !== undefined ? obj.tempMax : obj['适合温度上限']),
      season: String(obj.season || obj['季节'] || '').trim(),
      styleTags: tags.map(function (t) { return String(t).trim(); }).filter(Boolean).slice(0, 6)
    };
  }

  function makeBackup(data) {
    return {
      app: 'ai-wardrobe',
      version: 1,
      exportedAt: new Date().toISOString(),
      garments: data.garments || [],
      inspirations: data.inspirations || [],
      outfits: data.outfits || [],
      rules: data.rules || [],
      gaps: data.gaps || [],
      settings: data.settings || {}
    };
  }

  function validateBackup(obj) {
    if (!obj || typeof obj !== 'object') return { ok: false, error: '备份文件不是有效的 JSON 对象' };
    if (obj.app !== 'ai-wardrobe') return { ok: false, error: '这不是 AI穿搭助理 的备份文件' };
    var keys = ['garments', 'inspirations', 'outfits', 'rules', 'gaps'];
    for (var i = 0; i < keys.length; i++) {
      if (!Array.isArray(obj[keys[i]])) return { ok: false, error: '备份缺少 ' + keys[i] + ' 数据' };
    }
    return { ok: true };
  }


  /* 白底处理：从四边 flood-fill 背景（与边框底色接近且相邻色差小的像素），
     其余视为衣服。返回 {mask:Uint8Array(1=衣服), bbox, fgRatio}；衣服占比异常时 ok=false。
     适合衣服平铺/挂在纯色或近纯色背景上拍；背景杂乱或衣服与背景同色时效果有限。 */
  function whiteBgMask(rgba, w, h) {
    var n = w * h;
    // 边框底色：取四边像素中位数
    var rs = [], gs = [], bs = [];
    function sample(x, y) { var i = (y * w + x) * 4; rs.push(rgba[i]); gs.push(rgba[i + 1]); bs.push(rgba[i + 2]); }
    for (var x = 0; x < w; x += 4) { sample(x, 0); sample(x, h - 1); }
    for (var y = 0; y < h; y += 4) { sample(0, y); sample(w - 1, y); }
    function med(a) { a.sort(function (p, q) { return p - q; }); return a[Math.floor(a.length / 2)]; }
    var br = med(rs), bgc = med(gs), bb = med(bs);
    function distBg(i) {
      var dr = rgba[i] - br, dg = rgba[i + 1] - bgc, db = rgba[i + 2] - bb;
      return Math.sqrt(dr * dr + dg * dg + db * db);
    }
    var isBg = new Uint8Array(n);
    var stack = [];
    function pushBg(idx) { if (!isBg[idx]) { isBg[idx] = 1; stack.push(idx); } }
    for (var x2 = 0; x2 < w; x2++) { pushBg(x2); pushBg((h - 1) * w + x2); }
    for (var y2 = 0; y2 < h; y2++) { pushBg(y2 * w); pushBg(y2 * w + w - 1); }
    while (stack.length) {
      var cur = stack.pop();
      var cx = cur % w, cy = (cur - cx) / w, ci = cur * 4;
      var nb = [];
      if (cx > 0) nb.push(cur - 1);
      if (cx < w - 1) nb.push(cur + 1);
      if (cy > 0) nb.push(cur - w);
      if (cy < h - 1) nb.push(cur + w);
      for (var k = 0; k < nb.length; k++) {
        var ni = nb[k];
        if (isBg[ni]) continue;
        var ii = ni * 4;
        var dr = rgba[ii] - rgba[ci], dg = rgba[ii + 1] - rgba[ci + 1], db = rgba[ii + 2] - rgba[ci + 2];
        var local = Math.sqrt(dr * dr + dg * dg + db * db);
        if (local < 22 && distBg(ii) < 85) pushBg(ni);
      }
    }
    var mask = new Uint8Array(n);
    var fg = 0, minX = w, minY = h, maxX = -1, maxY = -1;
    for (var j = 0; j < n; j++) {
      if (!isBg[j]) {
        mask[j] = 1; fg++;
        var px = j % w, py = (j - px) / w;
        if (px < minX) minX = px; if (px > maxX) maxX = px;
        if (py < minY) minY = py; if (py > maxY) maxY = py;
      }
    }
    var fgRatio = fg / n;
    return {
      ok: fgRatio > 0.03 && fgRatio < 0.92 && maxX >= minX,
      mask: mask, fgRatio: fgRatio,
      bbox: { minX: minX, minY: minY, maxX: maxX, maxY: maxY }
    };
  }


  /* 单次穿着成本 CPW：价格/穿着次数，没价格或没穿过返回 null */
  function costPerWear(g) {
    var price = Number(g && g.price);
    var wear = Number(g && g.wearCount);
    if (!price || price <= 0 || !wear || wear <= 0) return null;
    return price / wear;
  }

  /* 清洗追踪：穿满 washEvery 次（默认3）提醒洗 */
  function needsWash(g) {
    var every = Number(g && g.washEvery) > 0 ? Number(g.washEvery)
      : (g && g.category === 'intimate' ? 1 : 3);
    return (Number(g && g.wearsSinceWash) || 0) >= every;
  }

  var SCENES = {
    commute: { label: '通勤', keys: ['通勤', '职场', '正式', '简约', '商务', '衬衫', '西装'] },
    casual: { label: '轻松', keys: ['休闲', '日常', '轻松', '舒适', '宽松', '卫衣', '牛仔'] },
    refined: { label: '精致', keys: ['精致', '优雅', '气质', '约会', '连衣裙', '裙', '法式'] },
    sport: { label: '运动', keys: ['运动', '健身', '跑步', '瑜伽', '速干', '球鞋', '机能'] }
  };
  function sceneMatch(g, scene) {
    if (!scene || scene === 'all' || !SCENES[scene]) return true;
    var text = ((g.styleTags || []).join(' ') + ' ' + (g.name || '') + ' ' + (g.note || ''));
    return SCENES[scene].keys.some(function (k) { return text.indexOf(k) >= 0; });
  }

  /* 旅行打包：按天数和温度从真实衣柜挑，缺的明说，不虚构 */
  function travelPacking(garments, days, temp) {
    days = Math.max(1, Math.min(30, Math.floor(Number(days) || 1)));
    var pool = (garments || []).filter(function (g) { return tempFits(g, temp); });
    function take(cat, n) {
      return pool.filter(function (g) { return g.category === cat; })
        .sort(function (a, b) { return (b.wearCount || 0) - (a.wearCount || 0); })
        .slice(0, n);
    }
    var plan = [
      ['top', Math.min(days, Math.ceil(days * 0.8) + 1)],
      ['bottom', Math.max(1, Math.ceil(days / 3))],
      ['outer', temp === null || temp === undefined || temp < 18 ? Math.max(1, Math.ceil(days / 4)) : 0],
      ['shoes', days > 3 ? 2 : 1],
      ['accessory', Math.min(3, Math.ceil(days / 2))],
      ['intimate', days]
    ];
    var items = [], missing = [];
    plan.forEach(function (row) {
      var got = take(row[0], row[1]);
      got.forEach(function (g) { items.push(g); });
      if (got.length < row[1]) missing.push(CATEGORY_LABELS[row[0]] + '还差 ' + (row[1] - got.length) + ' 件');
    });
    return { days: days, items: items, missing: missing };
  }

  /* 衣橱诊断：品类占比、闲置率、CPW 之星、待洗 */
  function wardrobeDiagnosis(garments) {
    var gs = garments || [];
    var counts = categoryCounts(gs);
    var idle = gs.filter(function (g) { return !(g.wearCount > 0); });
    var withCpw = gs.map(function (g) { return { g: g, cpw: costPerWear(g) }; })
      .filter(function (x) { return x.cpw !== null; })
      .sort(function (a, b) { return a.cpw - b.cpw; });
    return {
      total: gs.length,
      counts: counts,
      idleCount: idle.length,
      idleRatio: gs.length ? idle.length / gs.length : 0,
      bestValue: withCpw.length ? withCpw[0] : null,
      worstValue: withCpw.length > 1 ? withCpw[withCpw.length - 1] : null,
      washList: gs.filter(needsWash),
      totalPrice: gs.reduce(function (sum, g) { return sum + (Number(g.price) || 0); }, 0)
    };
  }


  /* 随机穿搭灵感：从真实衣柜随机组合 count 套，尽量不重复 */
  function randomOutfits(garments, count, seed) {
    var gs = garments || [];
    var byCat = {};
    CATEGORIES.forEach(function (c) { byCat[c] = gs.filter(function (g) { return g.category === c; }); });
    var rnd = (Math.abs(Math.floor(seed || Date.now())) || 1) >>> 0;
    function next() {
      rnd = (rnd + 0x6D2B79F5) >>> 0;
      var t = rnd;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    function pick(list) { return list.length ? list[Math.floor(next() * list.length)] : null; }
    var out = [], seen = {};
    for (var t = 0; t < (count || 3) * 12 && out.length < (count || 3); t++) {
      var items = [];
      var top = pick(byCat.top), bottom = pick(byCat.bottom);
      if (!top && !byCat.outer.length) continue;
      if (top) items.push(top);
      if (!top || next() < 0.45) { var outer = pick(byCat.outer); if (outer) items.push(outer); }
      if (bottom) items.push(bottom);
      var shoes = pick(byCat.shoes); if (shoes) items.push(shoes);
      if (next() < 0.5) { var acc = pick(byCat.accessory); if (acc) items.push(acc); }
      if (items.length < 2) continue;
      var key = items.map(function (g) { return g.id; }).sort().join(',');
      if (seen[key]) continue;
      seen[key] = true;
      out.push(items);
    }
    return out;
  }

  var api = {
    CATEGORIES: CATEGORIES,
    CATEGORY_LABELS: CATEGORY_LABELS,
    SEED_RULES: SEED_RULES,
    normalizeCategory: normalizeCategory,
    categoryCounts: categoryCounts,
    tempFits: tempFits,
    pickOutfit: pickOutfit,
    parseAiJson: parseAiJson,
    makeBackup: makeBackup,
    validateBackup: validateBackup,
    whiteBgMask: whiteBgMask,
    costPerWear: costPerWear,
    needsWash: needsWash,
    SCENES: SCENES,
    sceneMatch: sceneMatch,
    travelPacking: travelPacking,
    wardrobeDiagnosis: wardrobeDiagnosis,
    randomOutfits: randomOutfits
  };
  global.WardrobeLogic = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
