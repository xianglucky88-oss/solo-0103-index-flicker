import assert from 'node:assert/strict';
import { access, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { bitStream } from '../domain/bit-stream.js';
import { gifHeader } from '../domain/gif-header.js';
import {
  TICKET,
  buildInterlacedTicketArtifact,
  buildSubblockSection,
  buildTicketArtifact,
  concatBytes,
  graphicControlExtension,
  imageDescriptor,
} from '../domain/progressive-fixture.js';
import { LzwCodeDecoder, ProgressiveWorkbench, parseGif } from '../domain/progressive-gif.js';

const scriptPath = fileURLToPath(import.meta.url);
const root = resolve(dirname(scriptPath), '..');

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

/** 发布前要求工作台完整确认；写盘后再完整回读并重新解析。 */
export async function publishVerified(workbench, targetPath) {
  if (!workbench.canPublish()) {
    return { ok: false, reason: 'workbench-not-publishable', targetPath };
  }
  const bytes = workbench.assembleBytes();
  await mkdir(dirname(targetPath), { recursive: true });
  await writeFile(targetPath, bytes);
  const readback = await readFile(targetPath);
  const writtenHash = sha256(bytes);
  const readbackHash = sha256(readback);
  assert.equal(readback.length, bytes.length, '回读长度与实际发布字节不一致');
  assert.equal(readbackHash, writtenHash, '回读 SHA-256 与实际发布字节不一致');

  const decoded = parseGif(readback);
  assert.equal(decoded.screen.width, TICKET.width);
  assert.equal(decoded.screen.height, TICKET.height);
  assert.equal(decoded.frames.length, 2);
  assert.equal(decoded.trailerOffset, readback.length - 1);
  return {
    ok: true,
    path: targetPath,
    bytes: bytes.length,
    readbackBytes: readback.length,
    sha256: writtenHash,
    frames: decoded.frames.length,
    loopDeclared: decoded.loopDeclared,
  };
}

function assertPatternRow(row, pattern, y) {
  const expected = pattern.subarray(y * TICKET.width, (y + 1) * TICKET.width);
  assert.equal(row.length, TICKET.width);
  for (let x = 0; x < TICKET.width; x += 1) {
    assert.equal(row[x], expected[x], `第 ${y} 行第 ${x} 列颜色索引不符`);
  }
}

function cutoffReference(artifact) {
  const wb = new ProgressiveWorkbench();
  const result = wb.receive(0, artifact.bytes.subarray(0, TICKET.byteCutoff));
  assert.equal(result.ok, true);
  return wb;
}

export async function runProgressiveCheck({ emitArtifact = true } = {}) {
  const checks = [];
  const test = async (name, callback) => {
    try {
      await callback();
      checks.push({ name, ok: true });
      console.log(`OK progressive/${name}`);
    } catch (error) {
      checks.push({ name, ok: false, error: error.message });
      console.error(`FAIL progressive/${name}: ${error.stack ?? error.message}`);
      throw error;
    }
  };

  const artifact = buildTicketArtifact();
  const gif = artifact.bytes;
  const cut = artifact.layout.cutoff;
  const tempRoot = await mkdtemp(join(tmpdir(), 'progressive-gif-'));
  const artifactPath = join(root, 'artifacts', 'progressive-delivery.gif');
  const reportPath = join(root, 'artifacts', 'progressive-delivery-report.json');
  const publishEvidence = {};
  const ticketEvidence = {};

  await test('工单向量：64×128、两可见色、无循环扩展、64 个首图子块、77 字节截止', async () => {
    assert.equal(TICKET.width, 64);
    assert.equal(TICKET.height, 128);
    assert.equal(TICKET.visibleColors, 2);
    assert.equal(TICKET.byteCutoff, 77);
    assert.equal(TICKET.maxFirstImageDataSubblocks, 64);

    const decoded = parseGif(gif);
    assert.equal(decoded.version, 'GIF89a');
    assert.equal(decoded.screen.width, 64);
    assert.equal(decoded.screen.height, 128);
    assert.equal(decoded.palette.length, 6, '两色全局表应为 6 字节');
    assert.equal(decoded.loopDeclared, false);
    assert.equal(decoded.loopCount, null);
    assert.equal(Buffer.from(gif).toString('latin1').includes('NETSCAPE2.0'), false);

    const first = decoded.frames[0];
    assert.deepEqual([first.x, first.y, first.width, first.height], [0, 0, 64, 128]);
    assert.equal(first.interlaced, false);
    assert.equal(first.dataSubblocks, 64);
    assert.ok(first.dataSubblocks <= TICKET.maxFirstImageDataSubblocks);
    assert.equal(artifact.layout.firstChunkSizes.length, 64);
    assert.equal(artifact.layout.firstChunkSizes.reduce((a, b) => a + b, 0), artifact.firstLzw.length);

    assert.equal(cut.absoluteBytes, 77);
    assert.equal(cut.firstLengthOffset, 38);
    assert.equal(gif[cut.firstLengthOffset], 6);
    assert.equal(cut.firstPayloadOffset, 39);
    assert.equal(cut.secondLengthOffset, 45);
    assert.equal(gif[cut.secondLengthOffset], 32);
    assert.equal(cut.secondPayloadOffset, 46);
    assert.equal(cut.secondLastDataOffset, 77);
    assert.equal(cut.cutoffExcludesSecondLastPayload, true);
    assert.equal(gif[first.terminatorOffset], 0);
    assert.ok(first.terminatorOffset > TICKET.byteCutoff, '截止时首图终止字节尚未收到');

    // 图案证据：y=0/8/.../64 为纯色索引 0；其余行左半 0、右半 1。
    assertPatternRow(artifact.layout.pattern.subarray(0, 64), artifact.layout.pattern, 0);
    for (const y of [8, 16, 24, 32, 40, 48, 56, 64]) {
      const row = artifact.layout.pattern.subarray(y * 64, (y + 1) * 64);
      assert.ok([...row].every((value) => value === 0), `条纹行 ${y} 应为纯色`);
    }
    const splitRow = artifact.layout.pattern.subarray(1 * 64, 2 * 64);
    assert.deepEqual([...splitRow.subarray(0, 32)], new Array(32).fill(0));
    assert.deepEqual([...splitRow.subarray(32, 64)], new Array(32).fill(1));
  });

  await test('77 字节实交流水线：收全一个子块并真正解出第 0/64 行，其余行未收到', async () => {
    const wb = cutoffReference(artifact);
    const snapshot = wb.getSnapshot();
    const current = snapshot.currentFrame;

    assert.equal(wb.prefixLength, 77);
    assert.equal(current.completeDataSubblocks, 1);
    assert.equal(current.dataSubblocks, 1);
    assert.equal(current.terminatorOffset, null);
    assert.deepEqual(current.receivedRows, [0]);
    assert.equal(current.rows[0].status, 'received');
    assertPatternRow(current.rows[0].indices, artifact.layout.pattern, 0);
    for (let y = 1; y < 128; y += 1) assert.equal(current.rows[y].status, 'missing', `第 ${y} 行不得提前显示`);

    const rgba = wb.getPreviewRgba();
    assert.deepEqual([...rgba.subarray(0, 4)], [214, 39, 40, 255]);
    assert.deepEqual([...rgba.subarray(64 * 4, 64 * 4 + 4)], [0, 0, 0, 0]);
    assert.deepEqual(wb.getRowStatus().slice(0, 3), ['received', 'missing', 'missing']);
    assert.equal(wb.trailerSeen, false);
    assert.equal(wb.endConfirmed, false);
    assert.equal(wb.playing, false);
    assert.equal(wb.status, 'receiving');

    // 绕过工作台状态，直接从实交的第一个完整子块净荷验证 LZW 承接结果。
    const actualFirstPayload = gif.subarray(39, 45);
    const decoder = new LzwCodeDecoder(2);
    const decodedPixels = [];
    decoder.onPixels = (entry) => decodedPixels.push(...entry);
    decoder.push(actualFirstPayload);
    assert.equal(decoder.codeSize, 5, '首个子块末尾应已进入跨码宽的 5 位码');
    assert.equal(decoder.bitCount, 4, '应保留跨子块的 4 个半码位');
    assert.deepEqual(decodedPixels.slice(0, 64), new Array(64).fill(0));

    ticketEvidence.byteCutoff0_64 = {
      notation: '0/64',
      absoluteCutoffBytes: 77,
      actualPrefixBytes: wb.prefixLength,
      completeFirstImageSubblocks: current.completeDataSubblocks,
      firstCommittedRow: current.receivedRows[0],
      rowWidthPixels: TICKET.width,
      committedRowCount: current.receivedRows.length,
      row0MatchesTicket: true,
      firstImageTerminatorReceived: false,
    };
    ticketEvidence.subblockCap0_1 = {
      notation: '0/1',
      maxFirstImageDataSubblocks: TICKET.maxFirstImageDataSubblocks,
      totalFirstImageDataSubblocks: artifact.layout.firstChunkSizes.length,
      cutoffCompleteSubblocks: current.completeDataSubblocks,
      firstCommittedRow: current.receivedRows[0],
      committedRowCountAtCutoff: current.receivedRows.length,
    };
  });

  await test('跨码宽子块后半先到且重复：补齐连续前缀后与顺序到达预览一致', async () => {
    const sequential = cutoffReference(artifact);
    const sequentialSnapshot = sequential.getSnapshot();
    const sequentialRgba = sequential.getPreviewRgba();

    const outOfOrder = new ProgressiveWorkbench();
    const lateHalfStart = 42; // 第一个 6 字节净荷的最后 3 字节，即该子块后半
    const lateHalfEnd = 45;
    const lateHalf = gif.subarray(lateHalfStart, lateHalfEnd);

    let receive = outOfOrder.receive(lateHalfStart, lateHalf);
    assert.equal(receive.ok, true);
    assert.equal(outOfOrder.prefixLength, 0);
    receive = outOfOrder.receive(lateHalfStart, lateHalf);
    assert.equal(receive.duplicate, true);
    assert.equal(outOfOrder.duplicateSegmentCount, 1);

    receive = outOfOrder.receive(0, gif.subarray(0, lateHalfStart));
    assert.equal(receive.ok, true);
    assert.equal(outOfOrder.prefixLength, 45);
    assert.deepEqual(outOfOrder.getSnapshot().currentFrame.receivedRows, [0]);

    receive = outOfOrder.receive(45, gif.subarray(45, 77));
    assert.equal(receive.ok, true);
    assert.equal(outOfOrder.prefixLength, 77);
    const oooSnapshot = outOfOrder.getSnapshot();
    assert.deepEqual(
      oooSnapshot.currentFrame.rows[0].indices,
      sequentialSnapshot.currentFrame.rows[0].indices,
    );
    assert.deepEqual(outOfOrder.getPreviewRgba(), sequentialRgba);
    assert.deepEqual(oooSnapshot.currentFrame.receivedRows, sequentialSnapshot.currentFrame.receivedRows);

    // 继续补齐全部字节并经结束确认；乱序/重复路径的完整回读必须等于原始实交字节。
    const rest = outOfOrder.receive(77, gif.subarray(77));
    assert.equal(rest.ok, true);
    assert.equal(outOfOrder.prefixLength, gif.length);
    const ended = outOfOrder.confirmEnd();
    assert.equal(ended.ok, true);
    assert.equal(outOfOrder.playing, true);
    assert.deepEqual(outOfOrder.assembleBytes(), gif);
    const tempOooPath = join(tempRoot, 'ooo-published.gif');
    publishEvidence.ooo = await publishVerified(outOfOrder, tempOooPath);
  });

  await test('交错首图：四 pass 输出按实际行序放回 64×128 画布', async () => {
    const interlaced = buildInterlacedTicketArtifact();
    const wb = new ProgressiveWorkbench();
    const result = wb.receive(0, interlaced.bytes);
    assert.equal(result.ok, true);
    const ended = wb.confirmEnd();
    assert.equal(ended.ok, true, wb.diagnostic && JSON.stringify(wb.diagnostic));
    const parsed = parseGif(interlaced.bytes);
    assert.equal(parsed.frames[0].interlaced, true);
    assert.equal(parsed.frames[0].receivedRows.length, 128);
    for (let y = 0; y < 128; y += 1) {
      assertPatternRow(parsed.frames[0].rows[y].indices, artifact.layout.pattern, y);
    }
  });

  await test('局部变更帧保留停留和矩形位置，完整动画可发布并完整回读', async () => {
    const wb = new ProgressiveWorkbench();
    const segmented = [];
    for (let offset = 0; offset < gif.length; offset += 37) {
      segmented.push({ offset, data: gif.subarray(offset, Math.min(gif.length, offset + 37)) });
    }
    for (const segment of segmented) wb.receive(segment.offset, segment.data);
    const ended = wb.confirmEnd();
    assert.equal(ended.ok, true, JSON.stringify(wb.diagnostic));

    const snapshot = wb.getSnapshot();
    assert.equal(snapshot.frames.length, 2);
    assert.equal(snapshot.loopDeclared, false);
    assert.equal(snapshot.loopCount, null);
    const [firstFrame, secondFrame] = snapshot.frames;
    assert.equal(firstFrame.control.delayCentiseconds, 35);
    assert.equal(firstFrame.control.delayMilliseconds, 350);
    assert.deepEqual([secondFrame.x, secondFrame.y, secondFrame.width, secondFrame.height], [32, 64, 32, 8]);
    assert.equal(secondFrame.control.delayCentiseconds, 20);
    assert.equal(secondFrame.control.delayMilliseconds, 200);
    assert.equal(secondFrame.receivedRows.length, 8);

    const rgba = wb.getPreviewRgba();
    const pixel = (x, y) => [...rgba.subarray((y * 64 + x) * 4, (y * 64 + x) * 4 + 4)];
    assert.deepEqual(pixel(31, 64), [214, 39, 40, 255]); // 补丁左侧外的首图行不被移动
    assert.deepEqual(pixel(32, 64), [30, 64, 175, 255]);  // 局部变更覆盖
    assert.deepEqual(pixel(63, 71), [30, 64, 175, 255]);
    assert.deepEqual(pixel(31, 71), [214, 39, 40, 255]);

    const tempPath = join(tempRoot, 'complete-published.gif');
    publishEvidence.temp = await publishVerified(wb, tempPath);

    if (emitArtifact) {
      publishEvidence.artifact = await publishVerified(wb, artifactPath);
    }
  });

  await test('缺尾标：结束确认冻结校样、定位 433，并停止交付文件', async () => {
    const complete = new ProgressiveWorkbench();
    complete.receive(0, gif);
    assert.equal(complete.confirmEnd().ok, true);
    const completeRgba = complete.getPreviewRgba();

    const wb = new ProgressiveWorkbench();
    wb.receive(0, gif.subarray(0, gif.length - 1));
    const ended = wb.confirmEnd();
    assert.equal(ended.ok, false);
    assert.equal(wb.status, 'frozen');
    assert.equal(wb.freezeReason, 'missing-trailer');
    assert.equal(wb.diagnostic.code, 'missing-trailer');
    assert.equal(wb.diagnostic.offset, gif.length - 1);
    assert.equal(wb.playing, false);
    assert.equal(wb.canPublish(), false);
    assert.equal(wb.getReceivedRowCount(0), 128);
    assert.deepEqual(wb.getPreviewRgba(), completeRgba);

    const missingPath = join(tempRoot, 'missing-trailer.gif');
    const published = await publishVerified(wb, missingPath);
    assert.equal(published.ok, false);
    await assert.rejects(access(missingPath), /ENOENT/);
  });

  await test('字节冲突：停在首个冲突绝对偏移并保留上次预览，后续段不再消费', async () => {
    const wb = cutoffReference(artifact);
    const before = wb.getPreviewRgba().slice();
    const beforeRows = wb.getSnapshot().currentFrame.receivedRows;

    const conflicting = gif.slice(0, 10);
    conflicting[5] ^= 0xff;
    const result = wb.receive(0, conflicting);
    assert.equal(result.ok, false);
    assert.equal(result.conflict.code, 'byte-conflict');
    assert.equal(wb.status, 'conflict');
    assert.equal(wb.conflict.offset, 5);
    assert.equal(wb.conflict.expected, gif[5]);
    assert.equal(wb.conflict.received, conflicting[5]);
    assert.notEqual(wb.conflict.expected, wb.conflict.received);

    assert.deepEqual(wb.getPreviewRgba(), before);
    assert.deepEqual(wb.getSnapshot().currentFrame.receivedRows, beforeRows);
    assert.equal(wb.prefixLength, 77);

    const later = wb.receive(77, gif.subarray(77));
    assert.equal(later.ok, false);
    assert.equal(wb.prefixLength, 77);
    assert.equal(wb.confirmEnd().ok, false);

    const conflictPath = join(tempRoot, 'conflict.gif');
    const published = await publishVerified(wb, conflictPath);
    assert.equal(published.ok, false);
    await assert.rejects(access(conflictPath), /ENOENT/);
  });

  await test('尾标先到但后帧有缺口：补齐后见到尾标仍等待结束确认', async () => {
    const wb = new ProgressiveWorkbench();
    const trailerOffset = gif.length - 1;
    const trailerByte = gif.subarray(trailerOffset, gif.length);

    // 尾标分段最先到，并发送一次相同重复。
    assert.equal(wb.receive(trailerOffset, trailerByte).prefixLength, 0);
    assert.equal(wb.receive(trailerOffset, trailerByte).duplicate, true);

    // 先送前半连续前缀 [0,420)。
    for (let offset = 0; offset < 420; offset += 16) {
      wb.receive(offset, gif.subarray(offset, Math.min(420, offset + 16)));
    }
    // 后帧 LZW 净荷中的 [420,428) 暂时缺失；高段 [428,433) 已到。
    wb.receive(428, gif.subarray(428, 433));
    assert.equal(wb.prefixLength, 420);
    assert.deepEqual(wb.findGaps(gif.length), [{ start: 420, end: 428 }]);
    assert.equal(wb.trailerSeen, false);
    assert.equal(wb.parser.frames.length, 1);

    // 补齐缺口后，连续前缀一次性贯通到提前到达的尾标。
    const fill = wb.receive(420, gif.subarray(420, 428));
    assert.equal(fill.ok, true);
    assert.equal(wb.prefixLength, gif.length);
    assert.equal(wb.trailerSeen, true);
    assert.equal(wb.endConfirmed, false);
    assert.equal(wb.playing, false);
    assert.equal(wb.status, 'receiving');
    assert.equal(wb.parser.frames.length, 2);

    // 结束确认是独立闸门；确认后才播放/可发布。
    const ended = wb.confirmEnd();
    assert.equal(ended.ok, true);
    assert.equal(wb.playing, true);
    const path = join(tempRoot, 'trailer-gap-filled.gif');
    publishEvidence.trailerGap = await publishVerified(wb, path);
  });

  await test('LZW 解码错误：冻结校样并给出帧和净荷绝对位置', async () => {
    const stream = bitStream();
    // clear(4,w3), 0(w3), 6(w3), 7(w3) 后码宽升至 4；随后给非法码 15。
    for (const [code, width] of [[4, 3], [0, 3], [6, 3], [7, 3], [15, 4]]) {
      stream.append(code, width);
    }
    const badLzw = stream.finish();
    assert.throws(() => new LzwCodeDecoder(2).push(badLzw), /非法 LZW 码 15/);

    const { header, table } = gifHeader({ width: 64, height: 128 }, TICKET_PALETTE());
    const malformed = concatBytes([
      header,
      table,
      graphicControlExtension(35),
      imageDescriptor({ width: 64, height: 128 }),
      Uint8Array.of(2),
      buildSubblockSection(badLzw),
    ]);

    const wb = new ProgressiveWorkbench();
    const result = wb.receive(0, malformed);
    assert.equal(result.ok, false);
    assert.equal(wb.status, 'frozen');
    assert.equal(wb.freezeReason, 'decode-error');
    assert.equal(wb.diagnostic.code, 'lzw-decode-error');
    assert.equal(wb.diagnostic.frameIndex, 0);
    assert.equal(wb.diagnostic.payloadOffset, 39);
    assert.equal(wb.diagnostic.causeCode, 15);
    assert.match(wb.diagnostic.message, /非法 LZW 码 15/);
    assert.equal(wb.playing, false);
    assert.equal(wb.getReceivedRowCount(0), 0);
    assert.equal(wb.confirmEnd().ok, false);

    const errorPath = join(tempRoot, 'decode-error.gif');
    const published = await publishVerified(wb, errorPath);
    assert.equal(published.ok, false);
    await assert.rejects(access(errorPath), /ENOENT/);
  });

  if (emitArtifact) {
    await mkdir(dirname(reportPath), { recursive: true });
    await writeFile(reportPath, JSON.stringify({
      generatedAt: new Date().toISOString(),
      ticket: TICKET,
      ticketEvidence,
      checks,
      cutoff: cut,
      publish: publishEvidence.artifact,
      scenarios: {
        outOfOrder: publishEvidence.ooo,
        completeReadback: publishEvidence.temp,
        trailerGap: publishEvidence.trailerGap,
      },
    }, null, 2));
  }

  await rm(tempRoot, { recursive: true, force: true });

  return {
    ok: true,
    checks,
    ticketEvidence,
    artifact: emitArtifact ? { path: artifactPath, ...publishEvidence.artifact } : null,
    report: emitArtifact ? reportPath : null,
    publishEvidence,
    cutoff: cut,
  };
}

function TICKET_PALETTE() {
  return [
    [214, 39, 40],
    [30, 64, 175],
  ];
}

const isDirectRun = process.argv[1] && resolve(process.argv[1]) === scriptPath;
if (isDirectRun) {
  runProgressiveCheck({ emitArtifact: true })
    .then((report) => {
      console.log(`\n渐进交付检查全部通过：${report.checks.length} 项`);
      if (report.artifact) console.log(`已发布并回读：${report.artifact.path} (${report.artifact.bytes} 字节, ${report.artifact.sha256.slice(0, 16)}…)`);
    })
    .catch((error) => {
      console.error(error);
      process.exitCode = 1;
    });
}
