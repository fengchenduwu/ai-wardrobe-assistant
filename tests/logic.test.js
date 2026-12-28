'use strict';
const assert = require('assert');
const L = require('../app/src/main/assets/logic.js');

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log('PASS', name); }

// 分类计数
check('categoryCounts', () => {
  const c = L.categoryCounts([
    { category: 'top' }, { category: 'top' }, { category: 'bottom' },
    { category: 'shoes' }, { category: 'accessory' }
  ]);
  assert.deepStrictEqual(c, { all: 5, top: 2, bottom: 1, outer: 0, shoes: 1, accessory: 1, intimate: 0 });
  assert.strictEqual(L.categoryCounts([]).all, 0);
});

// 空衣柜不虚构
check('pickOutfit empty wardrobe', () => {
  const r = L.pickOutfit([], { temp: 5 });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.items.length, 0);
  assert.ok(r.missing.includes('上装') && r.missing.includes('下装') && r.missing.includes('外套'));
});

// 按温度挑搭配：低温要外套，高温不要
check('pickOutfit by temperature', () => {
  const g = [
    { id: 't1', category: 'top', tempMin: -10, tempMax: 15 },
    { id: 't2', category: 'top', tempMin: 20, tempMax: 35 },
    { id: 'b1', category: 'bottom', tempMin: -10, tempMax: 35 },
    { id: 'o1', category: 'outer', tempMin: -20, tempMax: 10 },
    { id: 's1', category: 'shoes', tempMin: '', tempMax: '' }
  ];
  const cold = L.pickOutfit(g, { temp: 0, seed: 1 });
  assert.strictEqual(cold.ok, true);
  assert.strictEqual(cold.picked.top.id, 't1');
  assert.strictEqual(cold.picked.outer.id, 'o1');
  const hot = L.pickOutfit(g, { temp: 30, seed: 1 });
  assert.strictEqual(hot.ok, true);
  assert.strictEqual(hot.picked.top.id, 't2');
  assert.strictEqual(hot.picked.outer, null);
});

// 换一套避开上一套
check('pickOutfit avoid previous', () => {
  const g = [
    { id: 't1', category: 'top' }, { id: 't2', category: 'top' },
    { id: 'b1', category: 'bottom' }, { id: 's1', category: 'shoes' }
  ];
  const r = L.pickOutfit(g, { temp: 25, seed: 0, avoidIds: ['t1'] });
  assert.strictEqual(r.picked.top.id, 't2');
});

// AI JSON 解析容错：代码块 + 多余文字
check('parseAiJson fenced with prose', () => {
  const text = '好的，这是识别结果：\n```json\n{"name":"黑色羽绒服","category":"外套","color":"黑色","tempMin":-10,"tempMax":5,"season":"冬","styleTags":["保暖","百搭"]}\n```\n希望有帮助';
  const r = L.parseAiJson(text);
  assert.strictEqual(r.name, '黑色羽绒服');
  assert.strictEqual(r.category, 'outer');
  assert.strictEqual(r.tempMin, -10);
  assert.deepStrictEqual(r.styleTags, ['保暖', '百搭']);
});

// AI JSON：中文键名 + 字符串温度 + 标签字符串
check('parseAiJson chinese keys', () => {
  const r = L.parseAiJson('{"名称":"白色T恤","分类":"上衣","颜色":"白色","适合温度下限":"20℃","适合温度上限":"35","季节":"夏","风格标签":"简约,清新"}');
  assert.strictEqual(r.category, 'top');
  assert.strictEqual(r.tempMin, 20);
  assert.deepStrictEqual(r.styleTags, ['简约', '清新']);
});

// 非法分类降级为 null（待手动归类）
check('parseAiJson invalid category', () => {
  const r = L.parseAiJson('{"name":"围巾手套套装","category":"其他","color":"灰色"}');
  assert.strictEqual(r.category, null);
  assert.strictEqual(r.name, '围巾手套套装');
});

// 垃圾输入返回 null
check('parseAiJson garbage', () => {
  assert.strictEqual(L.parseAiJson(''), null);
  assert.strictEqual(L.parseAiJson('看不清这张图'), null);
  assert.strictEqual(L.parseAiJson(null), null);
  assert.strictEqual(L.parseAiJson('{broken json'), null);
});

// 分类白名单
check('normalizeCategory whitelist', () => {
  assert.strictEqual(L.normalizeCategory('鞋'), 'shoes');
  assert.strictEqual(L.normalizeCategory('配件'), 'accessory');
  assert.strictEqual(L.normalizeCategory('帽子'), null);
  assert.strictEqual(L.normalizeCategory(''), null);
});

// 备份结构
check('backup make/validate', () => {
  const b = L.makeBackup({ garments: [{ id: '1' }], rules: [] });
  assert.strictEqual(b.app, 'ai-wardrobe');
  assert.strictEqual(L.validateBackup(b).ok, true);
  assert.strictEqual(L.validateBackup({ app: 'other' }).ok, false);
  assert.strictEqual(L.validateBackup(null).ok, false);
  assert.strictEqual(L.validateBackup({ app: 'ai-wardrobe', garments: [] }).ok, false);
});

// 预置规则 5 条
check('seed rules', () => {
  assert.strictEqual(L.SEED_RULES.length, 5);
});

console.log('\nAll ' + passed + ' tests passed.');
