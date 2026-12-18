import { SearchFailure } from './mock-search.js';

export function createJob(source, filename, fingerprint) {
  return {
    ...source,
    filename,
    fingerprint,
    cursor: { row: 0, page: 0, card: 0, reviewed: 0, written: 0 },
    counts: { reviewed: 0, eligible: 0, skipped: 0, duplicates: 0, errors: 0 },
    seen: [],
    output: [],
    errors: []
  };
}

function result(row, status, notes, name = '', age = '') {
  return [row.rowNumber, row.lastName, row.city, row.state, name, age, status, notes];
}

export async function runResearch(job, search, { checkpoint, shouldPause }) {
  const seen = new Set(job.seen);
  const cursor = job.cursor;

  while (cursor.row < job.inputRows.length && !shouldPause()) {
    const row = job.inputRows[cursor.row];

    function log(stage, error, page) {
      job.counts.errors++;
      job.errors.push({ row: row.rowNumber, page, stage, message: error.message, canceled: error.canceled });
    }

    async function request(stage, operation, page = cursor.page + 1) {
      for (let retry = 0; ; retry++) {
        try {
          return await operation();
        } catch (error) {
          if (!(error instanceof SearchFailure)) throw error;
          if (!error.canceled || retry >= 2) {
            error.stage = stage;
            error.page = page;
            throw error;
          }
          log(`${stage} · retry ${retry + 1}`, error, page);
          await checkpoint();
          await new Promise(resolve => setTimeout(resolve, 250 * (retry + 1)));
        }
      }
    }

    function finish(status, notes) {
      if (status) job.output.push(result(row, status, notes));
      Object.assign(cursor, { row: cursor.row + 1, page: 0, card: 0, reviewed: 0, written: 0 });
      return checkpoint();
    }

    if (!row.lastName || !row.city || !row.state) {
      await finish('Missing input', 'Last Name, City, and State are required.');
      continue;
    }

    try {
      const resume = { detailsCanceled: job.errors.some(entry => entry.row === row.rowNumber && entry.canceled) };
      await request('Search', () => search.search(row, resume));
      for (let page = 0; page < cursor.page && !shouldPause(); page++) {
        await request('Restore results page', () => search.next(), page + 2);
      }
      while (!shouldPause()) {
        const cards = search.cards();
        const card = cards[cursor.card];
        if (!card) {
          if (!search.hasNext()) {
            if (cursor.written) await finish();
            else if (!cursor.reviewed) await finish('No results', 'The search returned no records.');
            else await finish('No new eligible records', 'No additional authorized records were saved.');
            break;
          }
          await request('Load results page', () => search.next(), cursor.page + 2);
          cursor.page++;
          cursor.card = 0;
          await checkpoint();
          continue;
        }

        search.highlight(card);
        const displayedAge = card.querySelector('.age').textContent.match(/^Age: (\d+)$/)?.[1];
        const eligible = displayedAge !== undefined && Number(displayedAge) >= 23 &&
          Number(displayedAge) <= 60 && card.dataset.eligible === 'true';
        const duplicate = eligible && seen.has(card.dataset.id);

        if (eligible && !duplicate) {
          const id = card.dataset.id;
          const { name, age } = await request('View Details', () => search.details(card));
          await request('Back to Results', () => search.back());
          const complete = name !== '' && age !== '';
          job.output.push(result(row, complete ? 'Verified' : 'Partial',
            complete ? '' : 'An authorized value was unavailable or a field was withheld.', name, age));
          seen.add(id);
          job.seen.push(id);
          cursor.written++;
        }

        job.counts.reviewed++;
        if (eligible) job.counts.eligible++;
        else job.counts.skipped++;
        if (duplicate) job.counts.duplicates++;
        cursor.card++;
        cursor.reviewed++;
        await checkpoint();
      }
    } catch (error) {
      if (!(error instanceof SearchFailure)) throw error;
      log(error.stage, error, error.page);
      await finish('Search incomplete', `Page ${error.page} · ${error.stage}: ${error.message}`);
    }
  }
}
