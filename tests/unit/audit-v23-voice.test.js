// v23 audit, fault 7: a spoken word must never swap the real car for the demo one.
import test from 'node:test';
import assert from 'node:assert/strict';
const { commandOf } = await import('../../car-tech/js/ui/voice.js');
test('7. what is said is matched to what is meant', () => {
  for (const [said, want] of [['اعرض التقرير', 'report'], ['اعرض السجل', 'report'], ['سجل الفحوصات', 'report'], ['وصل التقرير', 'report'], ['اعرض الأعطال', 'codes'], ['اقرأ الأكواد', 'codes'], ['افحص السيارة', 'scan'], ['فحص شامل', 'scan'],
    ['اتصل بالسيارة', 'connect'], ['الوضع التجريبي', 'demo'], ['امسح الأعطال', 'clear'], ['البيانات الحية', 'live'], ['الجاهزية', 'ready'], ['كم الفولت', 'volt'], ['اعرض الخريطة', 'map'], ['وش السبب', 'diag'], ['اسأل الفني', 'ai'], ['اعرض', null], ['صباح الخير', null]]) assert.equal(commandOf([said]), want, said);
});
