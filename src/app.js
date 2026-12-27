import { parseGIF, decompressFrames } from 'gifuct-js';
import { GIFEncoder, quantize, applyPalette } from 'gifenc';

const $ = id => document.getElementById(id);
const SIZE = 512, MAX_FRAMES = 60;
const store = { get(k){try{return localStorage.getItem(k)||''}catch{return ''}}, set(k,v){try{localStorage.setItem(k,v)}catch{}} };
let source = 'stickers', page = 0, query = '', searchId = 0, picked = null, fit = 'cover', file = null, jobId = 0;

async function search(more) {
  if (!more) { query = $('q').value.trim(); page = 0; $('grid').innerHTML = ''; }
  if (!query) return;
  const id = ++searchId;
  const key = store.get('giphyKey');
  if (source !== 'images' && !key) { $('setup').hidden = false; status('צריך מפתח Giphy כדי לחפש כאן. אפשר בינתיים לחפש ב"תמונות".'); return; }
  status('מחפש…'); $('more').hidden = true;
  try {
    let items, hasMore;
    if (source === 'images') {
      const r = await fetch(`https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrnamespace=6&gsrlimit=20&gsroffset=${page*20}&gsrsearch=${encodeURIComponent(query + ' filetype:bitmap')}&prop=imageinfo&iiprop=url&iiurlwidth=500`);
      if (!r.ok) throw new Error(r.status);
      const j = await r.json();
      if (j.error) throw new Error(j.error.code);
      items = Object.values(j.query?.pages || {}).sort((x, y) => x.index - y.index)
        .map(x => ({ thumb: x.imageinfo[0].thumburl, full: x.imageinfo[0].thumburl, gif: false, title: x.title }));
      hasMore = !!j.continue;
    } else {
      const lang = /[\u0590-\u05FF]/.test(query) ? 'he' : 'en';
      const r = await fetch(`https://api.giphy.com/v1/${source}/search?api_key=${encodeURIComponent(key)}&q=${encodeURIComponent(query)}&limit=24&offset=${page*24}&lang=${lang}&rating=pg-13`);
      if (!r.ok) throw new Error(r.status);
      const j = await r.json();
      items = j.data.map(x => ({ thumb: x.images.fixed_width.url, full: (x.images.downsized || x.images.original).url, gif: true, title: x.title }));
      hasMore = j.pagination.offset + j.pagination.count < j.pagination.total_count;
    }
    if (id !== searchId) return;
    for (const it of items) {
      const b = document.createElement('button'), img = new Image();
      img.loading = 'lazy'; img.src = it.thumb; img.alt = it.title || ''; b.append(img);
      b.onclick = () => open(it);
      $('grid').append(b);
    }
    status($('grid').children.length ? '' : 'לא נמצאו תוצאות. נסה מילה אחרת או באנגלית.');
    $('more').hidden = !hasMore;
  } catch (e) {
    if (id !== searchId) return;
    status(e.message === '401' || e.message === '403' ? 'המפתח לא התקבל. בדוק אותו בהגדרות.' : e.message === '429' ? 'יותר מדי חיפושים. נסה שוב מאוחר יותר.' : 'החיפוש נכשל. בדוק את החיבור ונסה שוב.');
  }
}
const status = t => $('status').textContent = t;

function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function drawSquare(ctx, src, w, h) {
  const s = (fit === 'cover' ? Math.max : Math.min)(SIZE/w, SIZE/h);
  ctx.clearRect(0, 0, SIZE, SIZE);
  ctx.drawImage(src, (SIZE-w*s)/2, (SIZE-h*s)/2, w*s, h*s);
}

async function makeStill(blob) {
  const bmp = await createImageBitmap(blob), out = canvas(SIZE, SIZE);
  drawSquare(out.getContext('2d'), bmp, bmp.width, bmp.height);
  const png = await new Promise(r => out.toBlob(r, 'image/png'));
  return new File([png], 'sticker.png', { type: 'image/png' });
}

async function makeGif(buf, job) {
  const gif = parseGIF(buf), frames = decompressFrames(gif, true);
  if (frames.length < 2) return makeStill(new Blob([buf], { type: 'image/gif' }));
  const { width, height } = gif.lsd;
  const full = canvas(width, height), fctx = full.getContext('2d');
  const out = canvas(SIZE, SIZE), octx = out.getContext('2d', { willReadFrequently: true });
  const step = Math.ceil(frames.length / MAX_FRAMES), enc = GIFEncoder();
  let delay = 0;
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i], d = f.dims;
    const before = f.disposalType === 3 ? fctx.getImageData(0, 0, width, height) : null;
    const patch = canvas(d.width, d.height);
    patch.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(f.patch), d.width, d.height), 0, 0);
    fctx.drawImage(patch, d.left, d.top);
    delay += f.delay || 100;
    if (i % step === step - 1 || i === frames.length - 1) {
      drawSquare(octx, full, width, height);
      const { data } = octx.getImageData(0, 0, SIZE, SIZE);
      const palette = quantize(data, 256, { format: 'rgba4444', oneBitAlpha: true });
      const clear = palette.findIndex(c => c[3] === 0);
      enc.writeFrame(applyPalette(data, palette, 'rgba4444'), SIZE, SIZE, { palette, delay, transparent: clear >= 0, transparentIndex: Math.max(clear, 0), dispose: 2 });
      delay = 0;
      $('progress').textContent = `מכין… ${Math.round((i+1)/frames.length*100)}%`;
      await new Promise(r => setTimeout(r));
      if (job !== jobId) return null;
    }
    if (f.disposalType === 2) fctx.clearRect(d.left, d.top, d.width, d.height);
    else if (before) fctx.putImageData(before, 0, 0);
  }
  enc.finish();
  return new File([enc.bytes()], 'sticker.gif', { type: 'image/gif' });
}

async function build() {
  const job = ++jobId; file = null;
  $('save').disabled = true; $('progress').textContent = 'מכין…'; $('preview').removeAttribute('src');
  try {
    if (!picked.data) {
      const r = await fetch(picked.full); if (!r.ok) throw new Error(r.status);
      picked.data = await r.blob();
    }
    const result = picked.gif ? await makeGif(await picked.data.arrayBuffer(), job) : await makeStill(picked.data);
    if (job !== jobId || !result) return;
    file = result;
    URL.revokeObjectURL($('preview').dataset.url || '');
    $('preview').src = $('preview').dataset.url = URL.createObjectURL(file);
    $('progress').textContent = ''; $('save').disabled = false;
  } catch { if (job === jobId) $('progress').textContent = 'לא הצלחתי להכין את הסטיקר הזה. נסה תוצאה אחרת.'; }
}
function open(it) { picked = it; $('sheet').hidden = false; build(); }

$('form').onsubmit = e => { e.preventDefault(); $('q').blur(); search(); };
$('more').onclick = () => { page++; search(true); };
document.querySelectorAll('[data-source]').forEach(b => b.onclick = () => {
  source = b.dataset.source;
  document.querySelectorAll('[data-source]').forEach(x => x.setAttribute('aria-pressed', x === b));
  search();
});
document.querySelectorAll('[data-fit]').forEach(b => b.onclick = () => {
  fit = b.dataset.fit;
  document.querySelectorAll('[data-fit]').forEach(x => x.setAttribute('aria-pressed', x === b));
  build();
});
$('close').onclick = () => { jobId++; $('sheet').hidden = true; };
$('save').onclick = async () => {
  if (!file) return;
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = $('preview').src; a.download = file.name; a.click();
};
$('gear').onclick = () => $('setup').hidden = !$('setup').hidden;
$('key').value = store.get('giphyKey');
$('saveKey').onclick = () => { store.set('giphyKey', $('key').value.trim()); $('setup').hidden = true; status(''); search(); };
