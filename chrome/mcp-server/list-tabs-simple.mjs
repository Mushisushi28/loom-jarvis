(async () => {
  const res = await fetch('http://127.0.0.1:9222/json');
  const targets = await res.json();
  const pages = targets.filter(t => t.type === 'page');

  console.log(JSON.stringify(pages.map(p => ({
    id: p.id,
    url: p.url,
    title: p.title
  })), null, 2));
})();
