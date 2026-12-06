import {
  ProgressiveWorkbench,
  buildTicketArtifact,
  splitByteRanges,
} from '/domain/progressive-delivery.js';

const artifact = buildTicketArtifact();
const gif = artifact.bytes;

const canvas = document.getElementById('proof');
const context = canvas.getContext('2d');
const statusBadges = document.getElementById('badges');
const meta = document.getElementById('meta');
const rowsElement = document.getElementById('rows');
const logElement = document.getElementById('log');
const animation = document.getElementById('animation');
const publishState = document.getElementById('publishState');

let workbench = new ProgressiveWorkbench();
let publishedUrl = null;

function log(message) {
  const time = new Date().toLocaleTimeString('zh-CN', { hour12: false });
  logElement.textContent += `[${time}] ${message}\n`;
  logElement.scrollTop = logElement.scrollHeight;
}

function badge(text, kind = '') {
  const span = document.createElement('span');
  span.className = `badge ${kind}`;
  span.textContent = text;
  statusBadges.appendChild(span);
}

function render() {
  const snapshot = workbench.getSnapshot();
  const width = workbench.screen?.width ?? 64;
  const height = workbench.screen?.height ?? 128;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;

  const rgba = workbench.getPreviewRgba();
  if (rgba) {
    context.putImageData(new ImageData(rgba, width, height), 0, 0);
  } else {
    context.clearRect(0, 0, width, height);
  }

  statusBadges.replaceChildren();
  badge(`状态：${snapshot.status}`, snapshot.frozen ? 'bad' : snapshot.complete ? 'good' : '');
  badge(`结束确认：${snapshot.endConfirmed ? '是' : '否'}`, snapshot.endConfirmed ? 'good' : '');
  badge(`尾标：${snapshot.trailerSeen ? `已见 @${snapshot.trailerOffset}` : '未见'}`, snapshot.trailerSeen ? 'good' : '');
  badge(`播放闸门：${snapshot.playing ? '已开' : '关闭'}`, snapshot.playing ? 'good' : 'bad');

  const firstFrame = snapshot.frames[0] ?? snapshot.currentFrame;
  const receivedRows = firstFrame?.receivedRows?.length ?? 0;
  meta.textContent =
    `连续前缀 ${snapshot.prefixLength} 字节；最远已收 ${snapshot.maxReceivedEnd} 字节；` +
    `首图完整行 ${receivedRows}/${height}；子块 ${firstFrame?.completeDataSubblocks ?? 0}；` +
    `循环声明 ${snapshot.loopDeclared ? `count=${snapshot.loopCount}` : '未声明'}`;

  const rowStatus = workbench.getRowStatus() ?? new Array(height).fill('missing');
  rowsElement.replaceChildren();
  rowStatus.forEach((status, y) => {
    const cell = document.createElement('span');
    cell.className = `row-cell ${status}`;
    cell.title = `第 ${y} 行：${status === 'received' ? '已由完整子块解出并归位' : '未收到'}`;
    rowsElement.appendChild(cell);
  });

  if (snapshot.diagnostic) {
    log(`冻结定位：${snapshot.diagnostic.code ?? snapshot.freezeReason} @ ${snapshot.diagnostic.offset ?? '?'} — ${snapshot.diagnostic.message ?? ''}`);
  }
}

function resetWorkbench(message = '已重置工作台') {
  workbench = new ProgressiveWorkbench();
  if (publishedUrl) URL.revokeObjectURL(publishedUrl);
  publishedUrl = null;
  animation.hidden = true;
  animation.removeAttribute('src');
  publishState.textContent = '尚未发布：必须收齐、见到 0x3B 尾标并收到结束确认。';
  log(message);
  render();
}

function publishAnimation() {
  if (!workbench.canPublish()) {
    publishState.textContent = '无可交文件：当前未通过收齐、尾标和结束确认闸门，已停止发布。';
    return false;
  }
  const bytes = workbench.assembleBytes();
  const blob = new Blob([bytes], { type: 'image/gif' });
  if (publishedUrl) URL.revokeObjectURL(publishedUrl);
  publishedUrl = URL.createObjectURL(blob);
  animation.src = publishedUrl;
  animation.hidden = false;
  publishState.textContent = `已发布并从工作台字节生成 Blob：${bytes.length} 字节；浏览器按 GIF 停留与循环元数据播放。`;
  log(`发布成功：${bytes.length} 字节，Blob 回读交给浏览器 GIF 解码器。`);
  return true;
}

function confirmEnd() {
  const result = workbench.confirmEnd();
  log(`结束确认：ok=${result.ok}，playing=${workbench.playing}${result.diagnostic ? `，诊断=${result.diagnostic.code}` : ''}`);
  render();
  if (result.ok) publishAnimation();
  return result.ok;
}

document.getElementById('cutoff').addEventListener('click', () => {
  resetWorkbench('载入工单：仅交前 77 个绝对字节');
  const result = workbench.receive(0, gif.subarray(0, 77));
  const frame = workbench.getSnapshot().currentFrame;
  log(`77 字节截止：prefix=${result.prefixLength}，完整子块=${frame.completeDataSubblocks}，先见行=${JSON.stringify(frame.receivedRows)}（0/64）`);
  render();
});

document.getElementById('ooo').addEventListener('click', () => {
  resetWorkbench('乱序场景：先交跨码宽子块后半并重复');
  const lateHalf = gif.subarray(42, 45);
  workbench.receive(42, lateHalf);
  const duplicate = workbench.receive(42, lateHalf);
  workbench.receive(0, gif.subarray(0, 42));
  const cutoff = workbench.receive(45, gif.subarray(45, 77));
  log(`重复段 accepted duplicate=${duplicate.duplicate}；补齐连续前缀后 prefix=${cutoff.prefixLength}，预览应与顺序 77 字节一致`);
  render();
});

document.getElementById('fill').addEventListener('click', () => {
  const start = workbench.prefixLength;
  if (start < gif.length) {
    const result = workbench.receive(start, gif.subarray(start));
    log(`从连续前缀 ${start} 补齐到 ${workbench.prefixLength}：ok=${result.ok}`);
  } else {
    log('连续前缀已经覆盖全部字节。');
  }
  render();
});

document.getElementById('confirm').addEventListener('click', confirmEnd);

document.getElementById('complete').addEventListener('click', () => {
  resetWorkbench('顺序接收完整两帧 GIF');
  for (const segment of splitByteRanges(gif, 37)) {
    workbench.receive(segment.offset, segment.data);
  }
  log(`全部段已接收：prefix=${workbench.prefixLength}/${gif.length}，尾标=${workbench.trailerSeen}`);
  confirmEnd();
});

document.getElementById('missing').addEventListener('click', () => {
  resetWorkbench('缺尾标场景：交全部字节但不交 0x3B');
  workbench.receive(0, gif.subarray(0, gif.length - 1));
  confirmEnd();
});

document.getElementById('conflict').addEventListener('click', () => {
  resetWorkbench('字节冲突场景：先保留 77 字节预览，再交偏移 5 异字节重叠段');
  workbench.receive(0, gif.subarray(0, 77));
  const bad = gif.slice(0, 10);
  bad[5] ^= 0xff;
  const result = workbench.receive(0, bad);
  log(`冲突结果：ok=${result.ok}，offset=${workbench.conflict?.offset}，expected=${workbench.conflict?.expected}，received=${workbench.conflict?.received}`);
  render();
});

document.getElementById('trailerGap').addEventListener('click', () => {
  resetWorkbench('尾标先到、后帧 [420,428) 缺口场景');
  const trailer = gif.subarray(gif.length - 1, gif.length);
  workbench.receive(gif.length - 1, trailer);
  workbench.receive(gif.length - 1, trailer);
  for (let offset = 0; offset < 420; offset += 16) {
    workbench.receive(offset, gif.subarray(offset, Math.min(420, offset + 16)));
  }
  workbench.receive(428, gif.subarray(428, 433));
  log(`缺口状态：prefix=${workbench.prefixLength}，gaps=${JSON.stringify(workbench.findGaps(gif.length))}，trailer=${workbench.trailerSeen}`);
  render();
  workbench.receive(420, gif.subarray(420, 428));
  log(`缺口已补齐：prefix=${workbench.prefixLength}，trailer=${workbench.trailerSeen}，endConfirmed=${workbench.endConfirmed}；仍等待结束确认`);
  render();
});

document.getElementById('file').addEventListener('change', async (event) => {
  const file = event.currentTarget.files?.[0];
  if (!file) return;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    resetWorkbench(`载入本地 GIF：${file.name}（${bytes.length} 字节）`);
    for (let offset = 0; offset < bytes.length; offset += 64) {
      workbench.receive(offset, bytes.subarray(offset, Math.min(bytes.length, offset + 64)));
    }
    log('本地文件分段已按绝对偏移送入连续前缀。');
    confirmEnd();
  } catch (error) {
    log(`载入失败：${error.message}`);
  } finally {
    event.currentTarget.value = '';
  }
});

log('工作台已就绪：内置工单向量由领域模块按实流生成。');
render();
