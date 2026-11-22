(() => {
  if (globalThis.__cf?.text) return;
  const cf = (globalThis.__cf ??= {});
  const CONTENT = "main, [role=main], article";

  function holderOf(elements) {
    let node = elements[0].parentElement;
    while (node && !elements.every((el) => node.contains(el))) node = node.parentElement;
    return node;
  }

  function contentElement() {
    const longest = [...document.querySelectorAll(CONTENT)].reduce((best, el) => (!best || el.innerText.length > best.innerText.length ? el : best), null);
    if (longest?.tagName.toUpperCase() !== "ARTICLE") return longest;
    const articles = [...document.querySelectorAll("article")].filter((el) => !el.parentElement?.closest("article"));
    return articles.length > 1 ? holderOf(articles) : longest;
  }

  function pageText({ ref = null } = {}) {
    const source = (ref ? cf.tree.resolve(ref) : contentElement()) ?? document.body;
    const text = source.innerText.replace(/[^\S\n]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    return { title: document.title, url: location.href, tag: source.tagName.toLowerCase(), text };
  }

  cf.text = { pageText };
})();
