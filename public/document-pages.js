'use strict';

(async function paginate() {
  const sheets = document.querySelector('#pages');
  const content = document.querySelector('#document-content');
  const frame = document.querySelector('#sheet-template');
  const template = content.content;
  const pages = [];
  let body;
  let table;

  function addPage() {
    const sheet = frame.content.firstElementChild.cloneNode(true);
    sheets.append(sheet);
    pages.push(sheet);
    body = sheet.querySelector('.sheet-body');
    if (pages.length > 1) body.append(template.querySelector('.running-head').cloneNode(true));
    table = null;
  }

  function fits() {
    return body.scrollHeight <= body.clientHeight + 1;
  }

  function appendBlock(block) {
    body.append(block);
    if (!fits() && body.children.length > (pages.length > 1 ? 2 : 1)) {
      block.remove();
      addPage();
      body.append(block);
    }
  }

  function appendRow(row) {
    if (!table) {
      table = template.querySelector('.table-box').cloneNode(true);
      table.querySelector('tbody').replaceChildren();
      body.append(table);
    }
    const rows = table.querySelector('tbody');
    rows.append(row);
    if (fits()) return;
    row.remove();
    if (!rows.children.length) table.remove();
    addPage();
    table = template.querySelector('.table-box').cloneNode(true);
    table.querySelector('tbody').replaceChildren(row);
    body.append(table);
  }

  // Insert the complete content once so the browser requests every font subset and image.
  const measurement = document.createElement('div');
  measurement.style.cssText = 'position:fixed;visibility:hidden;width:184mm;pointer-events:none';
  measurement.append(template.cloneNode(true));
  document.body.append(measurement);
  await Promise.all([...measurement.querySelectorAll('img')].map(img => img.decode().catch(() => {})));
  await document.fonts.ready;
  measurement.remove();

  function fill() {
    pages.length = 0;
    sheets.replaceChildren();
    addPage();
    for (const part of template.children) {
      if (part.matches('.running-head')) continue;
      if (part.matches('.table-box')) {
        for (const row of part.querySelectorAll('tbody tr')) appendRow(row.cloneNode(true));
      } else {
        appendBlock(part.cloneNode(true));
      }
    }
  }

  // Tighter spacing is used only when it saves a page.
  function layout() {
    document.body.classList.remove('dense');
    fill();
    const normal = pages.length;
    if (normal > 1) {
      document.body.classList.add('dense');
      fill();
      if (pages.length === normal) {
        document.body.classList.remove('dense');
        fill();
      }
    }
    for (const [index, sheet] of pages.entries()) {
      sheet.querySelector('[data-page-number]').textContent = 'Page ' + (index + 1) + '/' + pages.length;
    }
  }

  layout();
  window.matchMedia('(max-width: 580px)').addEventListener('change', layout);
  window.addEventListener('beforeprint', layout);
  window.addEventListener('afterprint', layout);
  document.documentElement.dataset.ready = 'true';

  // Match the embedded preview height to its paginated content.
  if (window.parent === window) return;
  function notifySize() {
    window.parent.postMessage({ type: 'capfacture:document-size', height: document.body.scrollHeight }, location.origin);
  }
  new ResizeObserver(notifySize).observe(document.body);
  notifySize();
})();
