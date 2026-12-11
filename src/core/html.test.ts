import { describe, expect, it } from "bun:test";
import { decodeEntities, excerptOf, htmlToText, truncate } from "./html.ts";

describe("htmlToText", () => {
  it("strips tags and decodes entities", () => {
    expect(htmlToText("<p>Hello &amp; <b>world</b></p>")).toBe("Hello & world");
  });

  it("turns block boundaries into newlines", () => {
    expect(htmlToText("<p>one</p><p>two</p>")).toBe("one\ntwo");
    expect(htmlToText("a<br>b")).toBe("a\nb");
  });

  it("decodes numeric and hex entities", () => {
    expect(decodeEntities("&#39;&#x2F;&nbsp;")).toBe("'/ ");
  });

  it("drops script and style content", () => {
    expect(htmlToText("<style>x{}</style><script>alert(1)</script>ok")).toBe("ok");
  });

  it("returns empty for empty input", () => {
    expect(htmlToText(undefined)).toBe("");
  });

  it("preserves image alt and src inline", () => {
    expect(htmlToText(`<p>hi</p><img src="https://i.example.com/a.png" alt="screenshot 1">`)).toBe(
      "hi\n[image: screenshot 1] (https://i.example.com/a.png)",
    );
  });

  it("falls back to src when alt is empty", () => {
    expect(htmlToText(`<img alt="" class="embedded_image" src="https://i.postimg.cc/x.gif"/>`)).toBe(
      "[image] (https://i.postimg.cc/x.gif)",
    );
  });

  it("keeps src even when alt is just a filename", () => {
    const text = htmlToText(
      `<img alt="SCR-20261125-jnua.jpeg · 369" src="https://img.cdn1.vip/i/abc.webp"/>`,
    );
    expect(text).toContain("(https://img.cdn1.vip/i/abc.webp)");
  });

  it("collapses a linked image to one placeholder at the full-size href", () => {
    const text = htmlToText(
      `<p><a href="https://cdn.example.com/full/image.png"><img class="FoFUpload--Upl-Image-Preview" src="https://cdn.example.com/thumb/image-thumb.webp" title="image.png" alt="image.png"></a></p>`,
    );
    expect(text).toBe("[image: image.png] (https://cdn.example.com/full/image.png)");
    expect(text).not.toContain("thumb");
  });

  it("keeps linked-image captions while using the full-size href", () => {
    const text = htmlToText(
      `<div class="lightbox-wrapper"><a class="lightbox" href="https://cdn.example.com/original.jpg"><img src="https://cdn.example.com/optimized.jpg" alt="photo"><span class="informations">photo.jpg · 120 KB</span></a></div>`,
    );
    expect(text).toContain("[image: photo] (https://cdn.example.com/original.jpg)");
    expect(text).toContain("photo.jpg · 120 KB");
    expect(text).not.toContain("optimized");
  });

  it("renders emoji images as their alt glyph only", () => {
    expect(
      htmlToText(
        `<p>wow <img src="https://forum.example.com/emoji/1f914.png" class="not-responsive emoji emoji-one" title="🤔" alt="🤔" /></p>`,
      ),
    ).toBe("wow 🤔");
  });

  it("never inlines a data URI image source", () => {
    const text = htmlToText(`<img src="data:image/png;base64,AAAA" alt="diagram">`);
    expect(text).toBe("[image: diagram]");
    expect(text).not.toContain("AAAA");
  });

  it("preserves relative and protocol-relative image sources verbatim", () => {
    expect(htmlToText(`<img src="/assets/uploads/files/123-image.jpeg" alt="123-image.jpeg">`)).toBe(
      "[image: 123-image.jpeg] (/assets/uploads/files/123-image.jpeg)",
    );
    expect(htmlToText(`<img src="//cdn.example.com/x.png" alt="">`)).toBe("[image] (//cdn.example.com/x.png)");
  });

  it("preserves link destinations after the anchor text", () => {
    expect(htmlToText(`<a href="https://example.com/docs">read the docs</a>`)).toBe(
      "read the docs (https://example.com/docs)",
    );
  });

  it("decodes entities in hrefs exactly once", () => {
    expect(htmlToText(`<a href="https://example.com/?a=1&amp;b=2">query &amp; link</a>`)).toBe(
      "query & link (https://example.com/?a=1&b=2)",
    );
    expect(htmlToText(`<img alt="&amp;lt;tag&amp;gt;" src="https://x.example.com/y.png">`)).toBe(
      "[image: &lt;tag&gt;] (https://x.example.com/y.png)",
    );
  });

  it("does not duplicate bare-URL anchor text", () => {
    expect(
      htmlToText(`<p>官网：<a href="https://ebbapp.top" rel="nofollow">https://ebbapp.top</a> （macOS）</p>`),
    ).toBe("官网：https://ebbapp.top （macOS）");
  });

  it("keeps relative link destinations, but drops fragment and script hrefs", () => {
    expect(htmlToText(`<a href="/t/topic/123">internal</a>`)).toBe("internal (/t/topic/123)");
    expect(htmlToText(`<a href="#section">jump</a> <a href="javascript:alert(1)">click</a>`)).toBe("jump click");
  });

  it("uses the href alone when anchor text is empty", () => {
    expect(htmlToText(`<a href="https://example.com"></a>`)).toBe("https://example.com");
  });

  it("survives a > inside a quoted attribute value", () => {
    expect(htmlToText(`<img alt="a &gt; b" src="https://x.example.com/y.png">`)).toBe(
      "[image: a > b] (https://x.example.com/y.png)",
    );
    expect(htmlToText(`<p title="a > b">x</p>`)).toBe("x");
  });

  it("deduplicates bare destinations that differ only by a trailing slash or mailto scheme", () => {
    expect(htmlToText(`<a href="https://example.com">https://example.com/</a>`)).toBe("https://example.com/");
    expect(htmlToText(`<a href="mailto:team@example.com">team@example.com</a>`)).toBe("team@example.com");
    expect(htmlToText(`<a href="mailto:team@example.com">email the team</a>`)).toBe(
      "email the team (mailto:team@example.com)",
    );
  });

  it("deduplicates an entity-encoded bare URL anchor", () => {
    expect(
      htmlToText(`<a href="https://example.com/?a=1&amp;b=2">https://example.com/?a=1&amp;b=2</a>`),
    ).toBe("https://example.com/?a=1&b=2");
  });

  it("accepts single-quoted, unquoted, and uppercase markup", () => {
    expect(htmlToText(`<A HREF='https://example.com/spaced'>single</A>`)).toBe(
      "single (https://example.com/spaced)",
    );
    expect(htmlToText(`<a href=https://example.com/unquoted>unquoted</a>`)).toBe(
      "unquoted (https://example.com/unquoted)",
    );
    expect(htmlToText(`<IMG SRC="https://x.example.com/a.jpg" ALT="upper">`)).toBe(
      "[image: upper] (https://x.example.com/a.jpg)",
    );
  });

  it("falls back to title, data-src, and srcset when alt or src is missing", () => {
    expect(htmlToText(`<img src="https://x.example.com/a.jpg" title="cover photo">`)).toBe(
      "[image: cover photo] (https://x.example.com/a.jpg)",
    );
    expect(htmlToText(`<img data-src="https://x.example.com/lazy.jpg" alt="lazy">`)).toBe(
      "[image: lazy] (https://x.example.com/lazy.jpg)",
    );
    expect(
      htmlToText(`<img srcset="https://x.example.com/a.jpg 1x, https://x.example.com/b.jpg 2x" alt="responsive">`),
    ).toBe("[image: responsive] (https://x.example.com/a.jpg)");
  });

  it("does not repeat the src as its own alt label", () => {
    expect(htmlToText(`<img src="https://x.example.com/a.jpg" alt="https://x.example.com/a.jpg">`)).toBe(
      "[image] (https://x.example.com/a.jpg)",
    );
    expect(htmlToText(`<img>`)).toBe("[image]");
    expect(htmlToText(`<img alt="just a diagram">`)).toBe("[image: just a diagram]");
  });

  it("strips nested formatting inside anchors and handles multiple anchors independently", () => {
    expect(htmlToText(`<a href="https://example.com"><b>bold</b> <code>link</code></a>`)).toBe(
      "bold link (https://example.com)",
    );
    expect(
      htmlToText(`<a href="https://a.example.com">one</a> mid <a href="https://b.example.com">two</a>`),
    ).toBe("one (https://a.example.com) mid two (https://b.example.com)");
    expect(htmlToText(`<a href="https://example.com">  spaced\n   text </a>`)).toBe(
      "spaced text (https://example.com)",
    );
  });

  it("treats the emoji class case-insensitively", () => {
    expect(htmlToText(`<p>hi <img class="Emoji" src="https://x.example.com/e.png" alt="👋"></p>`)).toBe("hi 👋");
  });

  it("sanitizes square brackets out of image alt labels", () => {
    expect(htmlToText(`<img src="https://x.example.com/a.jpg" alt="[chart]">`)).toBe(
      "[image: chart] (https://x.example.com/a.jpg)",
    );
  });

  it("falls back to the thumbnail when a linked image href is not preservable", () => {
    expect(
      htmlToText(`<a href="javascript:alert(1)"><img src="https://x.example.com/thumb.jpg" alt="pic"></a>`),
    ).toBe("[image: pic] (https://x.example.com/thumb.jpg)");
  });

  it("keeps commas inside a srcset URL", () => {
    expect(
      htmlToText(
        `<img srcset="https://res.example.com/w_100,h_100/a.jpg 100w, https://res.example.com/w_200,h_200/b.jpg 200w" alt="cloudinary">`,
      ),
    ).toBe("[image: cloudinary] (https://res.example.com/w_100,h_100/a.jpg)");
    // Without descriptors the first candidate ends with the separator comma.
    expect(htmlToText(`<img srcset="https://x.example.com/a.jpg, https://x.example.com/b.jpg" alt="plain">`)).toBe(
      "[image: plain] (https://x.example.com/a.jpg)",
    );
  });

  it("preserves literal NUL-delimited digits in the source text", () => {
    expect(htmlToText(`<p>a \u00000\u0000 b</p>`)).toBe("a \u00000\u0000 b");
    expect(htmlToText(`<p>x \u000012\u0000 y</p>`)).toBe("x \u000012\u0000 y");
  });
});

describe("excerptOf", () => {
  it("collapses whitespace and caps length with an ellipsis", () => {
    const text = excerptOf("<p>a   b</p><p>c</p>", 3);
    expect(text).toBe("a b…");
  });

  it("keeps image placeholders visible in excerpts", () => {
    const text = excerptOf(`<p>release notes</p><img src="https://i.example.com/a.png" alt="screenshot">`);
    expect(text).toContain("[image: screenshot] (https://i.example.com/a.png)");
  });
});

describe("truncate", () => {
  it("adds an ellipsis when too long", () => {
    expect(truncate("abcdef", 4)).toBe("abc…");
    expect(truncate("ab", 4)).toBe("ab");
    expect(truncate("abc", 0)).toBe("");
  });
});
