import {byId} from './document.js';
import {clickDemo, runClick, mountClick} from './click-product.js';

const editor = byId('click-source');
const status = byId('click-status');

function render() {
  try {
    const input = JSON.parse(editor.value);
    const output = runClick(input);
    mountClick(output);
    status.textContent = `已生成点击交件 · ${status.textContent}`;
  } catch (error) {
    // 无解不发布：保留旧产物，仅提示原因。
    status.textContent = `未发布：${error.message}`;
  }
}

byId('click-sample').addEventListener('click', () => {
  editor.value = JSON.stringify(clickDemo());
  render();
});
byId('click-apply').addEventListener('click', render);

editor.value = JSON.stringify(clickDemo());
render();
