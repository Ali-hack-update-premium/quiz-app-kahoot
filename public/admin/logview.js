// Shared by the error log and the feedback page: loads pages from the API (newest first), search, "Load more".
(function () {
  'use strict';
  const { api, renderHeader } = window.Admin;
  const $ = (id) => document.getElementById(id);

  // options: { nav, endpoint, key, emptyText, noMatchText, render(item) -> <li> }
  window.LogView = function LogView(options) {
    const PAGE = 50;
    let items = [];
    let total = 0;
    let query = '';
    let requestId = 0;

    function message(text) {
      $('message').textContent = text || '';
      $('message').hidden = !text;
    }

    function draw() {
      $('loading').hidden = true;
      $('list').replaceChildren(...items.map(options.render));
      $('empty').hidden = items.length > 0;
      $('empty').textContent = query ? options.noMatchText : options.emptyText;
      $('more').hidden = items.length >= total;
      $('total').textContent = total ? `· ${items.length} of ${total} shown` : '';
    }

    async function load({ append = false } = {}) {
      const mine = ++requestId;
      message('');
      try {
        const offset = append ? items.length : 0;
        const data = await api('GET', `${options.endpoint}?limit=${PAGE}&offset=${offset}&q=${encodeURIComponent(query)}`);
        if (mine !== requestId) return; // a newer search is already running
        items = append ? items.concat(data[options.key]) : data[options.key];
        total = data.total;
        draw();
      } catch (err) {
        $('loading').hidden = true;
        message(err.message);
      }
    }

    renderHeader(options.nav);
    let timer = null;
    $('search').addEventListener('input', (event) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        query = event.target.value.trim();
        load();
      }, 250);
    });
    $('refresh').addEventListener('click', () => load());
    $('more').addEventListener('click', () => load({ append: true }));
    load();
  };
})();
