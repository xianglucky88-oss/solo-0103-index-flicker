import {clickDemo} from '../domain/click-demo.js';
import {compileClick} from '../domain/click-compiler.js';
import {encodeClickGif, buildSlotDocument} from '../domain/click-gif.js';
import {ClickPlayer} from '../domain/click-player.js';
import {byId, node} from './document.js';
import {saveFile} from './download.js';

function drawPlayerCanvas(canvas, player) {
  const snap = player.snapshot();
  canvas.width = snap.width;
  canvas.height = snap.height;
  const context = canvas.getContext('2d');
  const image = context.createImageData(snap.width, snap.height);
  for (let i = 0; i < snap.indices.length; i += 1) {
    image.data[i * 4] = snap.rgb[i * 3];
    image.data[i * 4 + 1] = snap.rgb[i * 3 + 1];
    image.data[i * 4 + 2] = snap.rgb[i * 3 + 2];
    image.data[i * 4 + 3] = snap.alpha[i];
  }
  context.putImageData(image, 0, 0);
}

// 单个只读播放器实例。多份实例彼此独立，可各自任意跳时、回绕试点。
function mountPlayer(container, gif, document, index) {
  const player = new ClickPlayer(gif, document);
  const card = node('article', '');
  card.className = 'player-card';

  const title = node('h3', `播放器 ${index + 1}`);
  const canvas = node('canvas');
  canvas.className = 'click-canvas';
  const readout = node('p', '');
  readout.className = 'readout';

  const time = node('input');
  time.type = 'range';
  time.min = '0';
  time.max = String(player.totalDelay - 1);
  time.value = '0';

  const clock = node('span', '');
  const sync = () => {
    player.setTime(Number(time.value));
    drawPlayerCanvas(canvas, player);
    clock.textContent = `时间 ${player.time} / ${player.totalDelay}（百分之一秒）`;
  };
  time.addEventListener('input', sync);

  const seek = (delta) => {
    player.advance(delta);
    time.value = String(player.time);
    drawPlayerCanvas(canvas, player);
    clock.textContent = `时间 ${player.time} / ${player.totalDelay}（百分之一秒）`;
  };
  const back = node('button', '回退 1');
  back.type = 'button';
  back.addEventListener('click', () => seek(-1));
  const forward = node('button', '前进 1');
  forward.type = 'button';
  forward.addEventListener('click', () => seek(1));
  const wrap = node('button', '回绕试点');
  wrap.type = 'button';
  wrap.addEventListener('click', () => seek(player.totalDelay));

  canvas.addEventListener('click', (event) => {
    const rect = canvas.getBoundingClientRect();
    const x = Math.floor((event.clientX - rect.left) / rect.width * player.width);
    const y = Math.floor((event.clientY - rect.top) / rect.height * player.height);
    const hit = player.click(x, y);
    if (!hit) readout.textContent = `(${x}, ${y}) 透明跳过槽 / 画布外，无部件`;
    else if (hit.action === 0) readout.textContent = `(${x}, ${y}) 槽 ${hit.slot}：无动作`;
    else readout.textContent = `(${x}, ${y}) 槽 ${hit.slot} → ${hit.part}（动作 ${hit.action}）`;
  });

  card.append(title, canvas, readout, clock, time, node('span', ' '), back, forward, wrap);
  container.append(card);
  sync();
}

export function mountClick(output) {
  const gif = encodeClickGif(output);
  const document = buildSlotDocument(output);
  const players = byId('click-players');
  players.replaceChildren();
  mountPlayer(players, gif, document, 0);
  mountPlayer(players, gif, document, 1);

  const status = byId('click-status');
  status.textContent = `显示槽 ${output.palette.length - 1} · 每轮图像块 ${output.blocks.length} · `
    + `峰值像素误差 ${Math.max(...output.errors.map((e) => e.peak)).toFixed(2)} / 上限 ${output.constraint.maxError}`;

  const downloads = byId('click-downloads');
  downloads.replaceChildren();
  const gifButton = node('button', '下载点击 GIF');
  gifButton.type = 'button';
  gifButton.addEventListener('click', () => saveFile({name: 'clickable.gif', mime: 'image/gif', bytes: gif}));
  const slotButton = node('button', '下载静态槽表 JSON');
  slotButton.type = 'button';
  const slotBytes = new TextEncoder().encode(JSON.stringify(document, null, 2));
  slotButton.addEventListener('click', () => saveFile({name: 'slots.json', mime: 'application/json', bytes: slotBytes}));
  downloads.append(gifButton, slotButton);

  // 槽表与逐帧证据。
  const slotRows = output.slots.map((slot) => [slot.slot, slot.action, slot.part ?? '无动作', slot.rgb.join(',')]);
  const table = byId('click-records');
  table.replaceChildren();
  const tableEl = node('table');
  const head = tableEl.createTHead().insertRow();
  for (const label of ['槽', '动作', '部件', '槽 RGB']) {
    const th = node('th', label);
    th.scope = 'col';
    head.append(th);
  }
  const body = tableEl.createTBody();
  for (const row of slotRows) {
    const tr = body.insertRow();
    for (const value of row) tr.insertCell().textContent = value;
  }
  table.append(tableEl);
}

export {clickDemo};
export const runClick = compileClick;
