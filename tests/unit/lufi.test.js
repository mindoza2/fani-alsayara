// Lufi gauge INI files: header bytes copied from the GM pack the user gave (44 bytes, then the explanation text).
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLufiIni, lufiValue } from '../../car-tech/js/protocol/lufi.js';
await import('../../car-tech/js/makes/index.js'); // the app's load order (the GM reader and the gateway import each other)

const ini = (hex, text) => new Uint8Array([...hex.split(' ').map(h => parseInt(h, 16)), ...new TextEncoder().encode(`Explanation:\r\n${text}\r\n`)]);
const H = {
  ATOILT2: 'b4 06 01 00 e2 07 04 08 f1 18 da 14 03 22 19 40 55 55 55 55 64 00 00 00 64 00 00 28 0a 1d 28 18 12 15 28 1d 26 06 01 00 04 01 00 00',
  ATOILT4: '90 06 01 00 e2 07 04 08 f1 18 da 14 03 22 21 0a 55 55 55 55 64 00 00 00 64 00 00 32 0a 1d 28 18 12 15 28 1d 26 06 01 00 04 01 00 00',
  OILP2: 'e2 06 02 00 e0 07 04 08 f1 11 da 14 03 22 23 45 55 55 55 55 90 01 00 00 64 00 00 00 18 12 15 28 19 26 28 28 28 01 01 02 04 01 00 00',
  ETH: 'bc 07 03 00 e0 07 04 08 f1 11 da 14 03 22 00 52 55 55 55 55 a0 86 01 00 9c 63 00 00 0e 1d 11 0a 17 18 15 28 28 04 01 01 04 01 00 00',
  GEAR8: '8b 06 01 00 e0 07 04 08 f1 18 da 14 03 22 1b 30 55 55 55 55 64 00 00 00 64 00 00 03 10 0e 0a 1b 28 28 28 28 28 00 01 00 04 01 00 00',
  TORQUE2: '60 07 03 80 e0 07 04 08 f1 11 da 14 03 22 1a 2d 55 55 55 55 64 00 00 00 90 01 00 28 1d 18 1b 1a 1e 0e 28 28 28 08 01 00 04 02 00 00',
  TORQUE6: '06 07 02 80 e0 07 04 08 f1 18 da 14 03 22 21 09 55 55 55 55 20 03 00 03 64 00 00 50 1d 18 1b 1a 1e 0e 28 28 28 08 01 00 04 02 00 00',
  DOOR_STD: 'c1 04 05 00 41 02 00 08 f1 40 da 14 03 22 80 85 00 00 00 00 01 00 00 00 01 00 00 00 0d 18 18 1b 28 28 28 28 28 00 01 00 04 01 00 00',
  DOOR_EXT: 'c8 04 05 00 40 06 04 08 f1 40 da 14 03 22 80 85 00 00 00 00 01 00 00 00 01 00 00 00 0d 18 18 1b 28 28 28 28 28 00 01 00 04 01 00 00',
};

test('transmission temperature: TCM 7E2 → 7EA, DID 1940, minus 40, °C', () => {
  const r = parseLufiIni(ini(H.ATOILT2, 'Transmission oil temperature'), 'ATOILT2.INI');
  assert.equal(r.ok, true);
  assert.deepEqual([r.pid.req, r.pid.res, r.pid.did, r.pid.u, r.pid.len], [0x7e2, 0x7ea, 0x1940, '°C', 1]);
  assert.equal(r.pid.n, 'Transmission oil temperature (ATOILT2)');
  assert.equal(lufiValue(r.pid, [130]), 90);
  assert.equal(lufiValue(parseLufiIni(ini(H.ATOILT4, 'x'), 'a').pid, [140]), 90); // newer DID 210A is minus 50
});
test('scales: oil pressure ×4 kPa shown as bar, ethanol ×100/255 %, gear raw − 3', () => {
  assert.equal(lufiValue(parseLufiIni(ini(H.OILP2, 'Oil pressure'), 'o').pid, [75]), 3);
  assert.equal(Math.round(lufiValue(parseLufiIni(ini(H.ETH, 'Ethanol'), 'e').pid, [255])), 100);
  assert.equal(lufiValue(parseLufiIni(ini(H.GEAR8, 'Gear'), 'g').pid, [4]), 1);
});
test('two signed bytes: torque −8 raw → −42 Nm', () => {
  const p = parseLufiIni(ini(H.TORQUE2, 'Engine torque'), 't').pid;
  assert.equal(p.signed, true); assert.equal(p.u, 'Nm');
  assert.equal(lufiValue(p, [0xff, 0xf8]), -42);
});
test('body computer 241 answers on 641', () => {
  const p = parseLufiIni(ini(H.DOOR_STD, 'Door'), 'd').pid;
  assert.deepEqual([p.req, p.res, p.did], [0x241, 0x641, 0x8085]);
});
test('refused: unknown formula byte, an address that is a reply, a command other than read, short file', () => {
  assert.match(parseLufiIni(ini(H.TORQUE6, 'x'), 'a').why, /صيغة/);
  assert.match(parseLufiIni(ini(H.DOOR_EXT, 'x'), 'a').why, /عنوان/);
  const write = ini(H.OILP2, 'x'); write[13] = 0x2e;
  assert.match(parseLufiIni(write, 'a').why, /قراءة/);
  assert.equal(parseLufiIni(new Uint8Array(10), 'a').ok, false);
});

test('GM table: Lufi readings added, misfire cyl 1–4 confirmed by two sources, 8-speed gear shows letters', async () => {
  const { gmPidInfo } = await import('../../car-tech/js/makes/gm/enhanced.js');
  assert.equal(gmPidInfo('7EA:22210A').f([140]), 90);
  assert.equal(gmPidInfo('7E8:222476').f([65]), 25);
  assert.equal(gmPidInfo('7E8:221205').l, 'best');
  const g = gmPidInfo('7E8:221B30'); assert.equal(g.t(g.f([2])), 'P'); assert.equal(g.t(g.f([5])), '2');
  assert.equal(gmPidInfo('641:228085').n, 'باب أمامي يسار');
});
test('imported files: found by their address, read with their own formula, built-in wins on the same address', async () => {
  const mem = {}; globalThis.localStorage = { getItem: k => mem[k] ?? null, setItem: (k, v) => { mem[k] = v; } };
  const { saveSettings } = await import('../../car-tech/js/common/store.js');
  const { gmPidInfo, lufiCount } = await import('../../car-tech/js/makes/gm/enhanced.js');
  const eth = parseLufiIni(ini(H.ETH, 'Ethanol'), 'Ethanol2.INI').pid, oil = parseLufiIni(ini(H.ATOILT2, 'x'), 'A').pid;
  saveSettings({ lufiPids: [eth, oil] });
  assert.equal(lufiCount(), 2);
  const e = gmPidInfo('7E8:220052'); assert.equal(e.lufi, true); assert.equal(e.l, 'est'); assert.equal(Math.round(e.f([255])), 100);
  assert.equal(gmPidInfo('7EA:221940').lufi, undefined); // the built-in transmission temperature
  delete globalThis.localStorage;
});
