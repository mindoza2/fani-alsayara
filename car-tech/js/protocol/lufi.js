// Lufi gauge INI files (binary despite the name): one mode $22 reading per file, so a pack made for the
// gauge (any make) can be read live here. Layout worked out from the GM pack; confidence: best effort.
// 44-byte header: [3] bit 7 signed · [4,5] request id LE · [12,13] 03 22 · [14,15] DID · [20..22] multiplier LE
// · [23] 0 · [24..26] divisor LE · [27] subtracted offset · [37] unit · [39] decimals (result ÷ 10^n) · [41] data bytes. Then "Explanation:\r\n<name>".
const UNITS = { 1: 'bar', 4: '%', 6: '°C', 8: 'Nm', 0x18: '°' };
const u24 = (b, i) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);

// request id → reply id: 7E0–7E7 / 7xx answer +8, GM 2xx/3xx answer +0x400; anything else is refused.
const replyOf = req => (req & 0x700) === 0x700 ? req + 8 : req >= 0x100 && req < 0x400 ? req + 0x400 : null;

export function parseLufiIni(b, file = '') {
  b = new Uint8Array(b);
  if (b.length < 44) return { ok: false, why: 'الملف أقصر من ملف لوفي' };
  if (b[12] !== 3 || b[13] !== 0x22) return { ok: false, why: 'الأمر ليس قراءة ($22) — مرفوض' };
  if (b[23] !== 0) return { ok: false, why: 'صيغة الحساب غير مفهومة' };
  const req = b[4] | (b[5] << 8), res = replyOf(req);
  if (!res) return { ok: false, why: `عنوان غير مدعوم 0x${req.toString(16)}` };
  const a = u24(b, 20), d = u24(b, 24), len = b[41];
  if (!a || !d || (len !== 1 && len !== 2)) return { ok: false, why: 'صيغة الحساب غير مفهومة' };
  const text = new TextDecoder('latin1').decode(b.subarray(44)).split(/\r?\n/).map(s => s.trim());
  const at = text.findIndex(s => /^Explan(ation|)\s*:|^Explain\s*:/i.test(s));
  const name = (text.slice(at + 1).find(s => /^[\x20-\x7e]+$/.test(s)) || 'قراءة لوفي').slice(0, 40);
  const tag = String(file).replace(/\.ini$/i, '').replace(/^.*[\\/]/, '').slice(0, 20);
  return { ok: true, pid: { req, res, did: (b[14] << 8) | b[15], n: tag ? `${name} (${tag})` : name, u: UNITS[b[37]] || '', a, d, off: b[27], dec: b[39] & 3, len, signed: !!(b[3] & 0x80) } };
}

export function lufiValue(p, bytes) {
  if (bytes.length < p.len) return NaN;
  let x = p.len === 2 ? (bytes[0] << 8) | bytes[1] : bytes[0];
  if (p.signed) x = p.len === 2 ? (x << 16) >> 16 : (x << 24) >> 24;
  return (x * p.a / p.d - p.off) / 10 ** (p.dec || 0);
}
