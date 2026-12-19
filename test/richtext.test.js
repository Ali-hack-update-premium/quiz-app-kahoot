const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sanitizeRich, toPlainText, isEmptyRich, decodeEntities } = require('../server/quiz/richtext');

test('keeps the formatting the editor can produce', () => {
  const html = '<p><strong>Bold</strong> <em>italic</em> <u>under</u> <s>strike</s></p><ol><li>one</li></ol><ul><li>two</li></ul><h2>Title</h2><blockquote>quote</blockquote>';
  assert.equal(sanitizeRich(html), html);
});

test('keeps alignment, direction and indent classes and colors', () => {
  const html = '<p class="ql-align-center ql-direction-rtl">x</p><li class="ql-indent-1">y</li><span style="color:#ff0000">r</span><span style="background-color:rgb(0, 128, 0)">g</span>';
  const out = sanitizeRich(`<ul>${html}</ul>`);
  assert.match(out, /class="ql-align-center ql-direction-rtl"/);
  assert.match(out, /class="ql-indent-1"/);
  assert.match(out, /color:#ff0000/);
  assert.match(out, /background-color:rgb\(0, 128, 0\)/);
});

test('removes scripts, event handlers and dangerous tags', () => {
  const evil = [
    '<script>alert(1)</script>hello',
    '<p onclick="alert(1)">x</p>',
    '<img src=x onerror="alert(1)">',
    '<iframe src="https://evil.example"></iframe>',
    '<svg onload="alert(1)"><circle/></svg>',
    '<style>body{display:none}</style>text',
    '<object data="x"></object>',
    '<form action="/x"><input></form>',
  ];
  for (const html of evil) {
    const out = sanitizeRich(html);
    assert.ok(!/<script|onclick|onerror|onload|<iframe|<svg|<style|<object|<form|<img|<input|alert\(1\)|display:none/i.test(out), `${html} -> ${out}`);
  }
  assert.equal(sanitizeRich('<script>alert(1)</script>hello'), 'hello');
});

test('only allows safe link types', () => {
  assert.doesNotMatch(sanitizeRich('<a href="javascript:alert(1)">x</a>'), /javascript/i);
  assert.doesNotMatch(sanitizeRich('<a href="data:text/html;base64,AAAA">x</a>'), /data:/i);
  assert.doesNotMatch(sanitizeRich('<a href="//evil.example/x">x</a>'), /evil/);
  const ok = sanitizeRich('<a href="https://example.com/a">x</a>');
  assert.match(ok, /href="https:\/\/example\.com\/a"/);
  assert.match(ok, /rel="noopener noreferrer"/);
  assert.match(ok, /target="_blank"/);
  // A pasted link cannot choose its own target or rel.
  assert.match(sanitizeRich('<a href="https://example.com" target="_self" rel="opener">x</a>'), /^<a [^>]*target="_blank"/);
  assert.doesNotMatch(sanitizeRich('<a href="https://example.com" rel="opener">x</a>'), /rel="opener"/);
  assert.match(sanitizeRich('<a href="mailto:a@b.co">m</a>'), /mailto:a@b\.co/);
});

test('drops other classes and unsafe inline styles', () => {
  assert.doesNotMatch(sanitizeRich('<p class="evil admin-only">x</p>'), /class/);
  const styled = sanitizeRich('<span style="color:red; position:fixed; top:0">x</span>');
  assert.doesNotMatch(styled, /position|fixed/);
  assert.doesNotMatch(sanitizeRich('<span style="background-color:url(http://evil.example/x)">x</span>'), /url|evil/);
  assert.doesNotMatch(sanitizeRich('<span style="color:expression(alert(1))">x</span>'), /expression/);
});

test('non-string input becomes an empty string', () => {
  for (const v of [undefined, null, 5, {}, []]) {
    assert.equal(sanitizeRich(v), '');
    assert.equal(toPlainText(v), '');
  }
});

test('plain text: formatting is removed, text is kept', () => {
  assert.equal(toPlainText('<p><strong>Hello</strong> <em>world</em></p>'), 'Hello world');
});

test('plain text: paragraphs, line breaks and list items start new lines', () => {
  assert.equal(toPlainText('<p>One</p><p>Two</p>'), 'One\nTwo');
  assert.equal(toPlainText('<p>One<br>Two</p>'), 'One\nTwo');
  assert.equal(toPlainText('<ol><li>a</li><li>b</li></ol>'), 'a\nb');
  assert.equal(toPlainText('<p>a</p><p><br></p><p><br></p><p><br></p><p>b</p>'), 'a\n\nb');
});

test('plain text: decodes entities once and keeps real characters', () => {
  assert.equal(toPlainText('<p>Tom &amp; Jerry &lt;3 &quot;quotes&quot; &#39;x&#39; &#x41;</p>'), 'Tom & Jerry <3 "quotes" \'x\' A');
  assert.equal(toPlainText('<p>&amp;lt;</p>'), '&lt;');
  assert.equal(toPlainText('<p>a&nbsp;b</p>'), 'a b');
  assert.equal(decodeEntities('&unknown; &#0; &#99999999;'), '&unknown; &#0; &#99999999;');
});

test('plain text: Arabic and German text survive', () => {
  assert.equal(toPlainText('<p class="ql-direction-rtl">ما هي عاصمة مصر؟</p>'), 'ما هي عاصمة مصر؟');
  assert.equal(toPlainText('<p>Größe &amp; Übung</p>'), 'Größe & Übung');
});

test('plain text: scripts and styles contribute no text', () => {
  assert.equal(toPlainText('<p>safe</p><script>alert(1)</script><style>p{}</style>'), 'safe');
});

test('isEmptyRich spots editors with no real content', () => {
  for (const html of ['', '<p><br></p>', '<p> </p>', '<p>&nbsp;</p>', '<p><br></p><p><br></p>', null, undefined]) assert.equal(isEmptyRich(html), true, String(html));
  for (const html of ['<p>x</p>', '<p>0</p>', '<ul><li>a</li></ul>']) assert.equal(isEmptyRich(html), false, html);
});
