/**
 * Minimal, dependency-free HTML → plain-text conversion.
 *
 * Forums hand us HTML in many flavours (Discourse "cooked", V2EX
 * content_rendered, NodeBB content, HN comment text). The model requires
 * plain text for `content_text` and `excerpt`, so every adapter funnels HTML
 * through here: strip tags, decode entities, collapse whitespace.
 */

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  laquo: "«",
  raquo: "»",
  copy: "©",
  reg: "®",
  trade: "™",
  deg: "°",
  middot: "·",
  bull: "•",
  euro: "€",
  pound: "£",
  yen: "¥",
  times: "×",
};

/** Decode HTML named and numeric entities. */
export function decodeEntities(input: string): string {
  return input.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]+);/g, (match, body: string) => {
    if (body.startsWith("#x") || body.startsWith("#X")) {
      const code = Number.parseInt(body.slice(2), 16);
      return Number.isFinite(code) ? safeFromCodePoint(code) : match;
    }
    if (body.startsWith("#")) {
      const code = Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? safeFromCodePoint(code) : match;
    }
    const named = NAMED_ENTITIES[body.toLowerCase()];
    return named ?? match;
  });
}

function safeFromCodePoint(code: number): string {
  if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return "";
  try {
    return String.fromCodePoint(code);
  } catch {
    return "";
  }
}

// Quote-aware tag body: a ">" inside a quoted attribute value must not end the tag.
const TAG_ATTRS = String.raw`(?:[^>"']|"[^"]*"|'[^']*')*`;

function attrValue(attrs: string, name: string): string {
  const re = new RegExp(String.raw`(?:^|\s)${name}\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))`, "i");
  const match = re.exec(attrs);
  const raw = match?.[1] ?? match?.[2] ?? match?.[3] ?? "";
  return decodeEntities(raw).replace(/\s+/g, " ").trim();
}

/** Plain text of an HTML fragment (tags out, entities decoded, space collapsed). */
function innerText(fragment: string): string {
  const stripped = fragment
    .replace(/<br\s*\/?>/gi, " ")
    .replace(new RegExp(String.raw`<${TAG_ATTRS}>`, "g"), " ");
  return decodeEntities(stripped).replace(/\s+/g, " ").trim();
}

/** Destinations worth preserving inline; fragments and script/data URLs are not destinations. */
function isPreservableDestination(url: string): boolean {
  return url !== "" && !url.startsWith("#") && !/^(?:javascript|vbscript|data)\s*:/i.test(url);
}

function imageSource(attrs: string): string {
  // Per the srcset grammar the URL runs to the next whitespace; commas are
  // entry separators after descriptors (or trailing separator commas when
  // there are no descriptors), and URLs themselves may contain commas.
  const srcsetFirst = attrValue(attrs, "srcset").split(/\s+/)[0]?.replace(/,+$/, "") ?? "";
  return attrValue(attrs, "src") || attrValue(attrs, "data-src") || srcsetFirst;
}

/**
 * Render an image inline as `[image: <alt>] (<src>)`, `[image] (<src>)`, or
 * `[image: <alt>]` when there is no usable src. A data: src is never inlined:
 * its base64 would blow the token budget for zero extra information.
 */
function renderImage(alt: string, src: string): string {
  const label = alt.replace(/[\[\]]/g, " ").replace(/\s+/g, " ").trim();
  const usableSrc = /^data\s*:/i.test(src) ? "" : src;
  const head = label && label !== usableSrc ? `[image: ${label}]` : "[image]";
  return usableSrc ? `${head} (${usableSrc})` : head;
}

function renderStandaloneImage(attrs: string): string {
  const alt = attrValue(attrs, "alt") || attrValue(attrs, "title");
  // Emoji <img>s are inline glyphs, not content images: keep the glyph, drop the machinery.
  if (attrValue(attrs, "class").toLowerCase().split(/\s+/).includes("emoji")) return alt;
  return renderImage(alt, imageSource(attrs));
}

/**
 * True when the anchor label already is the destination: identical modulo a
 * trailing slash (`https://example.com/` vs `https://example.com`) or a
 * mailto:/tel: scheme (`team@example.com` vs `mailto:team@example.com`).
 */
function isBareDestinationLabel(label: string, href: string): boolean {
  const bare = (value: string): string => value.replace(/^(?:mailto|tel):/i, "").replace(/\/+$/, "");
  return bare(label) === bare(href);
}

/**
 * Convert an HTML fragment to readable plain text.
 *
 * Link destinations and images are preserved inline (`text (href)`,
 * `[image: alt] (src)`, a linked image collapsing to one placeholder at its
 * full-size href) because `content_text`/`excerpt` are often the only
 * rendering an agent sees — excerpts, digests and field projections drop
 * `content_html`. Rendered destinations are stashed behind tokens so entity
 * decoding and whitespace collapsing of the surrounding text cannot corrupt
 * (or double-decode) attribute values extracted earlier.
 */
export function htmlToText(html: string | null | undefined): string {
  if (!html) return "";
  let text = String(html);

  text = text.replace(/<!--[\s\S]*?-->/g, "");
  text = text.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ");

  // Pick a stash marker that does not already occur as <mark><digits><mark>
  // in the source, so literal lookalikes in the input survive the restore.
  let tokenMark = "\u0000";
  while (new RegExp(`${tokenMark}\\d+${tokenMark}`).test(text)) tokenMark += "\u0000";
  const stash: string[] = [];
  const keep = (rendered: string): string => `${tokenMark}${stash.push(rendered) - 1}${tokenMark}`;

  // Anchors first: a linked image must collapse to a single placeholder.
  const anchorRe = new RegExp(String.raw`<a\b(${TAG_ATTRS})>([\s\S]*?)</a\s*>`, "gi");
  text = text.replace(anchorRe, (_match, attrs: string, inner: string) => {
    const href = attrValue(attrs, "href");
    const img = new RegExp(String.raw`<img\b(${TAG_ATTRS})>`, "i").exec(inner);
    if (img) {
      const extra = innerText(inner.replace(img[0], " "));
      const imgAttrs = img[1] ?? "";
      const alt = attrValue(imgAttrs, "alt") || attrValue(imgAttrs, "title");
      const src = isPreservableDestination(href) ? href : imageSource(imgAttrs);
      const rendered = renderImage(alt, src);
      return keep(extra ? `${rendered} ${extra}` : rendered);
    }
    if (!isPreservableDestination(href)) return inner;
    const label = innerText(inner);
    if (!label) return keep(href);
    if (isBareDestinationLabel(label, href)) return inner; // bare URL already survives as text
    return keep(`${label} (${href})`);
  });

  const imgRe = new RegExp(String.raw`<img\b(${TAG_ATTRS})>`, "gi");
  text = text.replace(imgRe, (_match, attrs: string) => keep(renderStandaloneImage(attrs)));

  text = text.replace(/<br\s*\/?>/gi, "\n");
  text = text.replace(/<\/(p|div|li|ul|ol|h[1-6]|blockquote|pre|tr|table|section|article)>/gi, "\n");
  text = text.replace(/<li\b[^>]*>/gi, "• ");
  text = text.replace(/<(hr)\b[^>]*>/gi, "\n");
  text = text.replace(new RegExp(String.raw`<${TAG_ATTRS}>`, "g"), "");

  text = decodeEntities(text);
  text = text.replace(/\r\n?/g, "\n");
  text = text.replace(/[\t\f\v\u00a0 ]+/g, " ");
  text = text.replace(/ *\n */g, "\n");
  text = text.replace(/\n{3,}/g, "\n\n");

  text = text.replace(new RegExp(`${tokenMark}(\\d+)${tokenMark}`, "g"), (_match, index: string) =>
    stash[Number(index)] ?? "",
  );

  return text.trim();
}

/** A single-line preview of an HTML/text body, capped at `max` characters. */
export function excerptOf(html: string | null | undefined, max = 200): string {
  const text = htmlToText(html).replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max).trimEnd()}…`;
}

/** Truncate a plain string to `max` characters, adding an ellipsis. */
export function truncate(text: string, max: number): string {
  if (max <= 0) return "";
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}
