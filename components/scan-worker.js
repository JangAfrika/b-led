// v1.10.2 Camera scanning worker. Reads barcodes and QR codes from camera frames off the main thread, so the page can
// send every new frame without the screen freezing. Each frame arrives as RGBA pixels with a "mode" that says how to
// read it; the page rotates the modes so a code is tried full-size, zoomed-in, blur-tolerant and light-on-dark.
/* global ZXing */
importScripts('../vendor/zxing.min.js');

const hints = new Map();
hints.set(ZXing.DecodeHintType.TRY_HARDER, true);
const reader = new ZXing.MultiFormatReader();
reader.setHints(hints);

/** RGBA → grey, with the contrast stretched (1st–99th percentile) so dim or washed-out laptop pictures still read. */
function grey(rgba, n) {
  const g = new Uint8ClampedArray(n);
  const hist = new Uint32Array(256);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const v = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
    g[i] = v; hist[v]++;
  }
  const cut = n * 0.01;
  let lo = 0, hi = 255, acc = 0;
  while (lo < 255 && (acc += hist[lo]) < cut) lo++;
  acc = 0;
  while (hi > 0 && (acc += hist[hi]) < cut) hi--;
  if (hi - lo > 16 && hi - lo < 230) {
    const k = 255 / (hi - lo);
    for (let i = 0; i < n; i++) g[i] = (g[i] - lo) * k;
  }
  return g;
}

function decode(lum, w, h, mode) {
  let src = new ZXing.PlanarYUVLuminanceSource(lum, w, h, 0, 0, w, h, false);
  if (mode === 'invert') src = src.invert();
  const bin = mode === 'global' ? new ZXing.GlobalHistogramBinarizer(src) : new ZXing.HybridBinarizer(src);
  try { return reader.decodeWithState(new ZXing.BinaryBitmap(bin)).getText(); }
  catch { return ''; }
  finally { try { reader.reset(); } catch { /* fine */ } }
}

self.onmessage = (e) => {
  const { id, w, h, buf, mode } = e.data;
  let text = '';
  try { text = decode(grey(new Uint8ClampedArray(buf), w * h), w, h, mode); } catch { text = ''; }
  self.postMessage({ id, text });
};
