// A minimal XML reader for the game's entity files (data/entities/**.xml):
// elements, attributes, comments, self-closing tags. No text nodes, no
// entities beyond the five XML escapes — the entity files carry none else.
// parseXml(text) -> { tag, attrs: {name: string}, children: [node] } (root element)

const unesc = (v) =>
  v.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

export function parseXml(text) {
  const src = text.replace(/^\uFEFF/, "").replace(/<!--[\s\S]*?-->/g, "").replace(/<\?[\s\S]*?\?>/g, "");
  const re = /<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[\w.:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
  const attrRe = /([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  const root = { tag: "#root", attrs: {}, children: [] };
  const stack = [root];
  let m;
  while ((m = re.exec(src))) {
    const [, close, tag, attrText, selfClose] = m;
    if (close) {
      if (stack.length > 1) stack.pop();
      continue;
    }
    const attrs = {};
    let a;
    attrRe.lastIndex = 0;
    while ((a = attrRe.exec(attrText))) attrs[a[1]] = unesc(a[2] ?? a[3] ?? "");
    const node = { tag, attrs, children: [] };
    stack[stack.length - 1].children.push(node);
    if (!selfClose) stack.push(node);
  }
  return root.children[0] ?? null;
}
