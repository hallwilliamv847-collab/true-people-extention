import { createMockSearch } from './mock-search.js';
import { createJob, runResearch } from './research.js';
import { loadBytes, loadJob, replaceWorkbook, saveJob } from './storage.js';
import { exportWorkbook, readInputWorkbook } from './workbook.js';

const get = id => document.getElementById(id);
const fileInput = get('workbook');
const start = get('start');
const pause = get('pause');
const exportButton = get('export');
const search = createMockSearch(get('search'), get('search-view'));
let job;
let busy = 'loading';
let pauseRequested = false;

function render() {
  const total = job?.inputRows.length ?? 0;
  const done = job?.cursor.row ?? 0;
  const current = job?.inputRows[done];
  get('source').textContent = job ? `${job.filename} · ${job.sheetName}` : 'No workbook loaded.';
  get('progress').max = total || 1;
  get('progress').value = done;
  get('position').textContent = `${done} of ${total} input rows processed` +
    (current ? ` · Excel row ${current.rowNumber}, page ${job.cursor.page + 1}` : '');
  fileInput.disabled = Boolean(busy);
  start.disabled = Boolean(busy) || done >= total;
  start.textContent = hasProgress() ? 'Resume' : 'Start';
  pause.disabled = busy !== 'running' || pauseRequested;
  exportButton.disabled = Boolean(busy) || !job;

  const counts = get('counts');
  counts.replaceChildren();
  for (const [label, count] of [
    ['Total input rows', total],
    ['Reviewed records', job?.counts.reviewed],
    ['Eligible records', job?.counts.eligible],
    ['Skipped records', job?.counts.skipped],
    ['Eligible duplicates omitted', job?.counts.duplicates],
    ['Errors (including retries)', job?.counts.errors]
  ]) {
    const term = document.createElement('dt');
    term.textContent = label;
    const value = document.createElement('dd');
    value.textContent = count ?? 0;
    counts.append(term, value);
  }

  const errors = job?.errors ?? [];
  get('errors').hidden = !errors.length;
  get('error-summary').textContent = `Error log (${errors.length > 100 ? 'latest 100 of ' : ''}${errors.length})`;
  get('error-list').replaceChildren(...errors.slice(-100).map(entry => {
    const li = document.createElement('li');
    li.textContent = `Row ${entry.row}, page ${entry.page} · ${entry.stage}: ${entry.message}`;
    return li;
  }));
}

function status(text) {
  get('message').textContent = text;
}

function readyMessage() {
  if (!job) return 'Select a workbook to begin.';
  if (!job.inputRows.length) return 'No input rows found. Export is available.';
  if (job.cursor.row === job.inputRows.length) return 'Run complete. Export the workbook to save the results.';
  if (hasProgress()) return 'Saved progress loaded.';
  return 'Workbook loaded. Start when ready.';
}

function hasProgress() {
  return job && (job.cursor.row || job.cursor.reviewed || job.errors.length);
}

function confirmReplacement() {
  const dialog = get('replace-confirm');
  dialog.returnValue = '';
  return new Promise(resolve => {
    function close() {
      resolve(dialog.returnValue === 'replace');
    }
    dialog.showModal();
    dialog.addEventListener('close', close, { once: true });
  });
}

async function withWorkbookLock(mode, handler) {
  if (busy) return;
  busy = mode;
  render();
  try {
    await navigator.locks.request('contact-research-workbook', { ifAvailable: true }, async lock => {
      if (!lock) throw new Error('Another Contact Research panel is working on this workbook.');
      job = await loadJob();
      render();
      await handler();
    });
  } catch (error) {
    // Use the last committed checkpoint after a failed write.
    try {
      job = await loadJob();
    } catch (storageError) {
      console.error(storageError);
    }
    status(error.message);
  } finally {
    busy = '';
    render();
  }
}

fileInput.addEventListener('change', () => {
  const file = fileInput.files[0];
  fileInput.value = '';
  if (!file) return;
  void withWorkbookLock('importing', async () => {
    if (!/\.xlsx$/i.test(file.name)) throw new Error('Select an .xlsx workbook.');
    const bytes = await file.arrayBuffer();
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    const fingerprint = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
    if (job?.fingerprint === fingerprint) {
      status(readyMessage());
      return;
    }
    const next = createJob(readInputWorkbook(bytes), file.name, fingerprint);
    if (hasProgress() && !await confirmReplacement()) {
      status('Kept the current workbook and progress.');
      return;
    }
    await replaceWorkbook(next, bytes);
    job = next;
    search.clear();
    status(readyMessage());
  });
});

start.addEventListener('click', () => {
  pauseRequested = false;
  void withWorkbookLock('running', async () => {
    if (!job || job.cursor.row >= job.inputRows.length) {
      status(readyMessage());
      return;
    }
    status('Reviewing search results…');
    await runResearch(job, search, {
      shouldPause: () => pauseRequested,
      checkpoint: async () => {
        await saveJob(job);
        render();
      }
    });
    status(job.cursor.row === job.inputRows.length ? readyMessage() : 'Paused. Progress saved.');
  });
});

pause.addEventListener('click', () => {
  pauseRequested = true;
  status('Pausing after the current action…');
  render();
});

exportButton.addEventListener('click', () => {
  void withWorkbookLock('exporting', async () => {
    if (!job) return;
    const bytes = exportWorkbook(await loadBytes(), job.output);
    const url = URL.createObjectURL(new Blob([bytes], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${job.filename.replace(/\.xlsx$/i, '')}_research.xlsx`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
    status(job.cursor.row < job.inputRows.length ? 'Partial workbook export started.' : 'Workbook export started.');
  });
});

window.addEventListener('focus', () => {
  if (busy) return;
  void withWorkbookLock('loading', () => status(readyMessage()));
});

try {
  job = await loadJob();
  status(readyMessage());
} catch (error) {
  status(error.message);
} finally {
  busy = '';
  render();
}
