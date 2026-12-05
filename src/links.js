"use strict";
// Pair off-page reference shapes across pages (extract --links).
const { cmpId, cmpStr, squash } = require("./pyfmt");

// Return links between off-page nodes on different pages.
// A shape pairs by SubAddress when one of its Hyperlink rows names another page
// that has off-page shapes. If that page has several, only the shapes that name
// this page back count (when there are any). Otherwise it pairs by equal text.
function findLinks(pages, shapeLists) {
  const items = [];
  pages.forEach((page, i) => {
    const byId = new Map(shapeLists[i].map((s) => [s.id, s]));
    for (const n of page.nodes) {
      if (n.kind !== "offpage") continue;
      const subs = new Set(byId.get(n.id).hyperlinks.map((h) => h.subaddress.trim()));
      items.push({ page: page.name, index: page.index, id: n.id, text: n.text, subs });
    }
  });
  const byPage = new Map();
  for (const item of items) {
    if (!byPage.has(item.page)) byPage.set(item.page, []);
    byPage.get(item.page).push(item);
  }

  function byAddress(a) {
    const names = [...a.subs].filter((s) => byPage.has(s) && s !== a.page).sort(cmpStr);
    return names.flatMap((name) => {
      const narrow = byPage.get(name).filter((b) => b.subs.has(a.page));
      return narrow.length ? narrow : byPage.get(name);
    });
  }

  function byText(a) {
    if (!squash(a.text)) return [];
    return items.filter((b) => b.page !== a.page && squash(b.text) === squash(a.text));
  }

  const pairs = new Map(); // the first pair found for each unordered pair of shapes
  const keep = (a, b) => {
    const key = [`${a.page}\u0000${a.id}`, `${b.page}\u0000${b.id}`].sort().join("\u0001");
    if (!pairs.has(key)) pairs.set(key, [a, b]);
  };
  const leftover = [];
  for (const a of items) {
    const found = byAddress(a);
    if (found.length === 0) leftover.push(a);
    for (const b of found) keep(a, b);
  }
  for (const a of leftover) for (const b of byText(a)) keep(a, b);

  const sorted = [...pairs.values()].sort(
    (p, q) => p[0].index - q[0].index || cmpId(p[0].id, q[0].id) || p[1].index - q[1].index || cmpId(p[1].id, q[1].id),
  );
  return sorted.map(([a, b]) => ({ from_page: a.page, from_id: a.id, to_page: b.page, to_id: b.id, text: a.text }));
}

// Return a Map of "page name, shape id" -> number of partners.
function partnerCounts(links) {
  const count = new Map();
  const bump = (page, id) => count.set(partnerKey(page, id), (count.get(partnerKey(page, id)) || 0) + 1);
  for (const link of links) {
    bump(link.from_page, link.from_id);
    bump(link.to_page, link.to_id);
  }
  return count;
}

function partnerKey(page, id) {
  return `${page}\u0000${id}`;
}

module.exports = { findLinks, partnerCounts, partnerKey };
