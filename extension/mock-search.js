function fixtures(query) {
  const prefix = JSON.stringify([query.name, query.location].map(value => value.trim().toLowerCase()));
  const record = (id, age, options = {}) => ({
    id: `${prefix}:${id}`,
    name: `Demo Person ${id}`,
    age,
    eligible: true,
    authorized: ['name', 'age'],
    ...options
  });
  if (query.name.toLowerCase() === 'jones') return [[]];

  const first = record('A', 23);
  return [
    [first, record('B', 22), record('C', 60), record('D', 35, { eligible: false })],
    [
      first, record('E', 61), record('F', null),
      record('G', 38, { authorized: ['name'] }),
      record('H', 39, { name: '' })
    ]
  ];
}

function element(tag, text, parent) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  parent.append(node);
  return node;
}

export class SearchFailure extends Error {
  constructor(message, canceled = false) {
    super(message);
    this.canceled = canceled;
  }
}

export function createMockSearch(form, view) {
  let query;
  let pages;
  let page = 0;
  let pending;
  let detailsCanceled = false;

  function action(stage, render) {
    pending = new Promise(resolve => setTimeout(resolve, 20)).then(() => {
      const surname = query.name.toLowerCase();
      if (stage === 'details' && surname === 'williams' && !detailsCanceled) {
        detailsCanceled = true;
        throw new SearchFailure('Mock request canceled.', true);
      }
      if (stage === 'next' && surname === 'brown') {
        throw new SearchFailure('Mock results page failed to load.');
      }
      return render();
    });
  }

  function button(parent, label, handler) {
    const control = element('button', label, parent);
    control.type = 'button';
    control.addEventListener('click', handler);
    return control;
  }

  function renderResults() {
    const records = pages[page];
    view.replaceChildren();
    element('p', `Results · page ${page + 1} of ${pages.length}`, view);
    if (!records.length) element('p', 'No records found.', view);
    records.forEach((record, index) => {
      const card = element('article', '', view);
      card.className = 'card';
      card.dataset.record = String(index);
      card.dataset.id = record.id;
      card.dataset.eligible = String(record.eligible && record.authorized.length > 0);
      const age = element('p', record.age == null ? 'Age unavailable' : `Age: ${record.age}`, card);
      age.className = 'age';
      button(card, 'View Details', () => action('details', () => renderDetails(record)));
    });
    if (page + 1 < pages.length) {
      button(view, 'Next', () => action('next', () => {
        page++;
        renderResults();
      })).id = 'next-page';
    }
  }

  function renderDetails(record) {
    view.replaceChildren();
    element('p', 'Synthetic record details', view);
    for (const field of record.authorized) {
      const value = record[field];
      const row = element('p', `${field === 'name' ? 'Name' : 'Age'}: `, view);
      // Only authorized fields are rendered on the mock detail screen.
      const text = element('span', value == null ? '' : String(value), row);
      text.dataset.field = field;
    }
    button(view, 'Back to Results', () => action('back', renderResults)).id = 'back-to-results';
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    query = {
      name: form.elements.namedItem('name').value,
      location: form.elements.namedItem('location').value
    };
    action('search', () => {
      pages = fixtures(query);
      page = 0;
      renderResults();
    });
  });

  async function click(control) {
    pending = undefined;
    control.click();
    if (!pending) throw new Error('The mock search control did not respond.');
    await pending;
  }

  return {
    search(row, resume) {
      detailsCanceled = resume.detailsCanceled;
      form.elements.namedItem('name').value = row.lastName;
      form.elements.namedItem('location').value = `${row.city}, ${row.state}`;
      return click(form.querySelector('button'));
    },
    cards() {
      return [...view.querySelectorAll('[data-record]')];
    },
    hasNext() {
      return Boolean(view.querySelector('#next-page'));
    },
    next() {
      return click(view.querySelector('#next-page'));
    },
    highlight(card) {
      view.querySelector('[data-current]')?.removeAttribute('data-current');
      card.setAttribute('data-current', '');
    },
    async details(card) {
      await click(card.querySelector('button'));
      const name = view.querySelector('[data-field="name"]')?.textContent.trim() ?? '';
      const ageText = view.querySelector('[data-field="age"]')?.textContent.trim();
      const age = /^\d+$/.test(ageText ?? '') ? Number(ageText) : '';
      return { name, age };
    },
    back() {
      return click(view.querySelector('#back-to-results'));
    },
    clear() {
      view.replaceChildren();
      form.reset();
    }
  };
}
