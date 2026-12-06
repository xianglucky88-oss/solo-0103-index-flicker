// 渐进交付工作台的稳定入口别名。
// 核心实现位于 progressive-gif.js，工单向量位于 progressive-fixture.js。
export * from './progressive-gif.js';
export {
  TICKET,
  TICKET_PALETTE,
  buildTicketArtifact,
  buildInterlacedTicketArtifact,
  ticketPattern,
  localChangePixels,
  buildSubblockSection,
  splitByteRanges,
} from './progressive-fixture.js';
