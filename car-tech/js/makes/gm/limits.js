// Where the engine computer itself sets a code, for values this app reads live. Source: GM document 12OBDG07
// (model year 2012, V8 engine computers), thresholds copied from it; confidence: sure for that year and an
// untouched calibration, so nothing is offered for other years. near: this app's own early warning.
// below: the code sets when the value falls to the limit, not when it climbs to it.
// Fuel trims: supporting tables, long-term lean 1.245 and non-purge rich 0.755 (= +24.5 / −24.5%).
export const LIMITS_2012 = {
  src: 'وثيقة جنرال موتورز 12OBDG07 لموديل 2012 (موثوق)',
  rows: [
    { pid: 0x07, code: 'P0171', near: 20, at: 24.5 }, { pid: 0x07, code: 'P0172', near: -20, at: -24.5, below: true },
    { pid: 0x09, code: 'P0174', near: 20, at: 24.5 }, { pid: 0x09, code: 'P0175', near: -20, at: -24.5, below: true },
    { pid: 0x05, code: 'P1258', near: 118, at: 132 },
    { pid: 0x10, code: 'P0102', near: 1.5, at: 1.02, below: true },
    { pid: 0x0b, code: 'P0108', near: 110, at: 115.1 }, { pid: 0x0b, code: 'P0107', near: 6, at: 3.5, below: true },
    { pid: 0x14, code: 'P0132', near: 1.02, at: 1.05 }, { pid: 0x15, code: 'P0138', near: 1.02, at: 1.05 },
    { pid: 0x18, code: 'P0152', near: 1.02, at: 1.05 }, { pid: 0x19, code: 'P0158', near: 1.02, at: 1.05 },
  ],
};
