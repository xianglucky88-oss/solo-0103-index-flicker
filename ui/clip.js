import {parse} from '../domain/gif-parse.js';
import {playback} from '../domain/gif-play.js';
import {clip,Cutoff,cropFlatten} from '../domain/gif-clip.js';
import {encodeClip} from '../domain/gif-clip-encode.js';
import {verifyClip} from '../domain/gif-clip-verify.js';
import {byId} from './document.js';
import {drawPixels} from './preview.js';
import {showDownloads} from './actions.js';
const MAX_BYTES = 8 * 1024 * 1024;
let incoming = null;
const matte = () => {
  const hex = byId('clip-matte').value;
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
};
const numbers = () => ({
  begin: Number(byId('clip-begin').value),
  end: Number(byId('clip-end').value),
  rect: {
    x: Number(byId('clip-x').value),
    y: Number(byId('clip-y').value),
    w: Number(byId('clip-w').value),
    h: Number(byId('clip-h').value),
  },
});
function preview() {
  if (!incoming) return;
  const {begin, rect} = numbers();
  const {parsed, segments} = incoming;
  const canvas = byId('clip-preview');
  const segment = segments.find((s) => begin >= s.begin && begin < s.end);
  const {x, y, w, h} = rect;
  if (!segment || x < 0 || y < 0 || w < 1 || h < 1 || x + w > parsed.size.width || y + h > parsed.size.height) {
    canvas.width = 0;
    canvas.height = 0;
    return;
  }
  const rgb = cropFlatten(segment.rgba, parsed.size.width, rect, matte());
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let p = 0; p < w * h; p += 1) {
    rgba.set(rgb.subarray(p * 3, p * 3 + 3), p * 4);
    rgba[p * 4 + 3] = 255;
  }
  drawPixels(canvas, {width: w, height: h, rgba});
}
async function loadClip(file) {
  const status = byId('clip-status');
  if (!file) return;
  if (file.size > MAX_BYTES) {
    status.textContent = '请选择不超过 8 MiB 的 GIF';
    return;
  }
  const parsed = parse(new Uint8Array(await file.arrayBuffer()));
  if (!parsed.size) {
    incoming = null;
    byId('clip-info').textContent = parsed.corrupt
      ? `坏块：${parsed.corrupt.block}（偏移 ${parsed.corrupt.offset}）：${parsed.corrupt.message}；无可裁画面`
      : '无法识别的 GIF';
    return;
  }
  const {segments, total} = playback(parsed);
  incoming = {parsed, segments, total};
  byId('clip-begin').value = 0;
  byId('clip-end').value = total;
  byId('clip-x').value = 0;
  byId('clip-y').value = 0;
  byId('clip-w').value = parsed.size.width;
  byId('clip-h').value = parsed.size.height;
  const {size, background, loop, images, corrupt} = parsed;
  const lines = [
    `画布 ${size.width}×${size.height} · 图像块 ${images.length} · 可裁 ${total} 刻`,
    `背景 ${background ? `RGB ${background.join(',')}` : '透明'} · ${loop === null ? '不循环' : loop === 0 ? '无限循环' : `循环 ${loop} 次`}`,
  ];
  if (corrupt) lines.push(`坏块：${corrupt.block}（偏移 ${corrupt.offset}）：${corrupt.message}；截止刻 ${total}，之前内容完整可裁`);
  byId('clip-info').textContent = lines.join('；');
  status.textContent = corrupt ? '来件含坏块，已按截止刻截断' : '已载入';
  preview();
}
function runClip() {
  const status = byId('clip-status');
  if (!incoming) {
    status.textContent = '请先选择来件 GIF';
    return;
  }
  const {begin, end, rect} = numbers();
  try {
    const product = clip(incoming.parsed, {begin, end, rect, matte: matte()});
    const bytes = encodeClip(product);
    const report = verifyClip(bytes, product);
    status.textContent = `已截取 ${report.frames} 帧 · ${report.ticks} 刻，重开核对通过`;
    const image = byId('clip-animation'), old = image.src;
    image.src = URL.createObjectURL(new Blob([bytes], {type: 'image/gif'}));
    if (old.startsWith('blob:')) URL.revokeObjectURL(old);
    showDownloads(byId('clip-downloads'), [{label: '下载截段 GIF', file: () => ({name: 'clip.gif', mime: 'image/gif', bytes})}]);
  } catch (error) {
    if (error instanceof Cutoff) {
      if (begin < error.cutoff) byId('clip-end').value = error.cutoff;
      status.textContent = `${error.message}；已保留至截止刻供重新选取`;
    } else {
      status.textContent = error.message;
    }
  }
}
export function mountClip() {
  byId('clip-upload').addEventListener('change', async (event) => {
    const input = event.currentTarget;
    try {
      await loadClip(input.files[0]);
    } catch (error) {
      byId('clip-status').textContent = error.message;
    } finally {
      input.value = '';
    }
  });
  byId('clip-run').addEventListener('click', runClip);
  for (const id of ['clip-begin', 'clip-x', 'clip-y', 'clip-w', 'clip-h', 'clip-matte']) byId(id).addEventListener('input', preview);
}
