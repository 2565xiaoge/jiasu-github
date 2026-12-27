import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../_worker.js', import.meta.url), 'utf8');

async function fixture({ prefix = '/', jsdelivr = false } = {}) {
  const calls = [];
  const context = vm.createContext({
    URL, Request, Response, Headers, Uint8Array, atob,
    fetch: async (url, init) => {
      calls.push({ url, init });
      return new Response('mock resource', { headers: { 'content-type': 'text/plain' } });
    },
  });
  const configured = source.replace("const PREFIX = '/'", 'const PREFIX = ' + JSON.stringify(prefix))
    .replace('jsdelivr: 0', 'jsdelivr: ' + Number(jsdelivr))
    .replace('export default {', 'const worker = {');
  vm.runInContext(configured + '\nglobalThis.worker = worker; globalThis.page = githubInterface;', context);
  const html = await context.page();
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match => match[1]);
  for (const script of scripts) new vm.Script(script);
  const client = vm.createContext({
    URL, document: { getElementById: () => ({}) },
    location: { origin: 'https://proxy.example' },
  });
  vm.runInContext(scripts.at(-1).split("\n\t\t$('source-form').addEventListener")[0] +
    '\nglobalThis.validateInput = validate; globalThis.patterns = FILE_PATTERNS; globalThis.examples = EXAMPLES;', client);
  return { context, html, client, calls, script: scripts.at(-1) };
}

async function runtimeFixture(hash = '', { reducedMotion = false } = {}) {
  const { html, script } = await fixture();
  let document;
  class Element {
    value = '';
    hidden = false;
    open = false;
    dataset = {};
    children = [];
    attributes = {};
    listeners = {};
    descendants = new Map();
    style = { setProperty() {} };
    addEventListener(name, listener) { this.listeners[name] = listener; }
    setAttribute(name, value) { this.attributes[name] = value; }
    removeAttribute(name) { delete this.attributes[name]; }
    toggleAttribute(name, value) { if (value) this.attributes[name] = ''; else delete this.attributes[name]; }
    replaceChildren(...children) { this.children = children; }
    append(...children) { this.children.push(...children); }
    contains(element) { return this.children.includes(element); }
    focus() { document.activeElement = this; }
    querySelector(selector) {
      if (!this.descendants.has(selector)) this.descendants.set(selector, new Element());
      return this.descendants.get(selector);
    }
  }
  const elements = new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(match => [match[1], new Element()]));
  const tabs = ['file', 'clone'].map(mode => {
    const tab = elements.get('tab-' + mode);
    tab.dataset.mode = mode;
    return tab;
  });
  const root = new Element();
  root.dataset.theme = 'dark';
  const location = { origin: 'https://proxy.example', hash };
  document = {
    documentElement: root, visibilityState: 'visible', activeElement: null,
    getElementById: id => elements.get(id) ?? null,
    querySelectorAll: () => tabs, querySelector: () => new Element(),
    createElement: () => new Element(), addEventListener() {},
  };
  const copied = [];
  const context = vm.createContext({
    URL, document, location, Intl, Element,
    window: { addEventListener() {} },
    history: { replaceState: (_state, _title, route) => { location.hash = route; } },
    matchMedia: () => ({ matches: reducedMotion, addEventListener() {} }),
    localStorage: { setItem() {} }, setTimeout: () => 1, clearTimeout() {},
    navigator: { clipboard: { writeText: async text => copied.push(text) } },
  });
  vm.runInContext(script + '\nglobalThis.actions = { selectMode, changed, generate };', context);
  return { elements, context, location, copied, actions: context.actions };
}

test('embedded scripts compile and the homepage is standalone', async () => {
  const { context, html } = await fixture();
  assert.match(html, /<html lang="zh-CN"/);
  assert.match(html, /Z-GitHub/);
  assert.match(html, /Lucide icons 0\.468\.0, ISC License/);
  assert.match(html, /merchantability AND FITNESS/i);
  assert.doesNotMatch(html, /<script[^>]+src=/);
  assert.doesNotMatch(html, /Direction contract|OWN-WORLD|FIRST VIEWPORT/);
  const response = await context.worker.fetch(new Request('https://proxy.example/'), {}, {});
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/html/);
});

test('homepage includes accessible navigation and bounded long-content surfaces', async () => {
  const { html } = await fixture();
  assert.match(html, /class="skip-link" href="#main"/);
  assert.match(html, /inputmode="url"/);
  assert.match(html, /#output[^}]*max-height: 240px/);
  assert.match(html, /#detail-path[^}]*max-height: 105px/);
  assert.match(html, /history\.replaceState/);
});

test('focused first view uses progressive disclosure without duplicate actions', async () => {
  const { html } = await fixture();
  assert.equal([...html.matchAll(/<button[^>]*\brole="tab"/g)].length, 2);
  assert.match(html, /id="output-section"[^>]* hidden/);
  assert.match(html, /<details class="disclosure" id="resource-disclosure">/);
  assert.doesNotMatch(html, /history-disclosure|renderHistory|const records|最近记录|恢复记录|<footer|footer-inner|footer-links/);
  assert.doesNotMatch(html, /id="(?:copy-command|output-empty|instance-host|tab-history)"/);
  assert.doesNotMatch(html, /项目仓库|source-link|top-actions/);
  assert.match(html, /class="examples" role="group" aria-label="示例链接"/);
  assert.match(html, /summary:focus-visible/);
});

test('compact examples use public links supported by their active mode', async t => {
  const { client } = await fixture();
  assert.equal(client.examples.file.length, 3);
  assert.equal(client.examples.clone.length, 2);
  for (const kind of ['file', 'clone']) {
    for (const example of client.examples[kind]) {
      await t.test(kind + ': ' + example.label, () => {
        assert.equal(client.validateInput(example.url, kind).error, undefined);
        assert.match(example.url, /^(?:https:\/\/|git@github\.com:)/);
        assert.doesNotMatch(example.url, /5121xiaoge|Z-GitHub/i);
      });
    }
  }
});

test('controls have layered surfaces and gated, accessible press feedback', async () => {
  const { html } = await fixture();
  assert.match(html, /\.example-button\s*\{[^}]*border: 1px solid var\(--line\)[^}]*background: var\(--surface\)/);
  assert.match(html, /\.button\.primary\s*\{[^}]*background-image: linear-gradient[^}]*box-shadow: inset/);
  assert.match(html, /:active:not\(:disabled\):not\(:focus-visible\)[^{]*\{[^}]*translateY\(1px\) scale\(\.98\)/);
  assert.match(html, /@media \(hover: hover\) and \(pointer: fine\)[\s\S]*\.icon-button:hover:not\(:disabled\)/);
  assert.match(html, /@media \(prefers-reduced-motion: reduce\)[\s\S]*transform: none !important/);
  assert.match(html, /a:not\(\.button\):hover/);
  assert.doesNotMatch(html, /transition:\s*all|transition:[^;{}]*(?:box-shadow|background|filter)/);
});

test('example buttons fill editable input without generating or retaining old results', async () => {
  const { elements, actions } = await runtimeFixture();
  const source = elements.get('source');
  const examples = elements.get('examples');
  assert.equal(examples.children.length, 3);
  const fileExample = examples.children[0];
  assert.equal(fileExample.type, 'button');
  assert.equal(fileExample.attributes['aria-label'], '填入项目文件示例');
  fileExample.listeners.click();
  assert.equal(source.value, 'https://github.com/microsoft/vscode/blob/main/README.md');
  assert.equal(elements.get('output-section').hidden, true);
  actions.generate();
  elements.get('resource-disclosure').open = true;
  examples.children[1].listeners.click();
  assert.equal(source.value, 'https://github.com/microsoft/vscode');
  assert.equal(elements.get('output-section').hidden, true);
  assert.equal(elements.get('output').textContent, '');
  assert.equal(elements.get('resource-disclosure').open, false);
  assert.equal(elements.get('clear').disabled, false);
  actions.selectMode('clone');
  assert.equal(examples.children.length, 2);
  assert.equal(examples.children[1].attributes['aria-label'], '填入SSH示例');
  examples.children[1].listeners.click();
  assert.equal(source.value, 'git@github.com:microsoft/vscode.git');
  assert.equal(elements.get('output-section').hidden, true);
  actions.generate();
  assert.equal(elements.get('output').textContent, 'git clone https://proxy.example/https://github.com/microsoft/vscode.git');
  actions.selectMode('file');
  assert.equal(examples.children.length, 3);
  assert.equal(source.value, 'https://github.com/microsoft/vscode');
});

test('removed history deep link falls back to the usable file form', async () => {
  const { elements, location, actions } = await runtimeFixture('#history');
  assert.equal(elements.has('history-disclosure'), false);
  assert.equal(elements.get('source-label').textContent, '源文件链接');
  assert.equal(elements.get('panel-work').hidden, false);
  assert.equal(location.hash, '#file');
  elements.get('source').value = 'https://github.com/o/r/archive/main.zip';
  actions.changed();
  actions.generate();
  assert.equal(elements.get('output-section').hidden, false);
  assert.equal(elements.get('output').textContent, 'https://proxy.example/https://github.com/o/r/archive/main.zip');
});

test('unknown modes preserve results; edits hide stale output and details', async () => {
  const { elements, actions } = await runtimeFixture();
  elements.get('source').value = 'https://github.com/o/r/blob/main/f.txt';
  actions.changed();
  actions.generate();
  const output = elements.get('output').textContent;
  actions.selectMode('history');
  assert.equal(elements.get('output').textContent, output);
  assert.equal(elements.get('output-section').hidden, false);
  elements.get('resource-disclosure').open = true;
  elements.get('source').value = 'https://example.com/unsupported';
  actions.changed();
  assert.equal(elements.get('output-section').hidden, true);
  assert.equal(elements.get('resource-disclosure').open, false);
  assert.equal(elements.get('output').textContent, '');
  assert.equal(elements.get('download').attributes.href, undefined);
});

test('clone shares one copy action and retains separate mode drafts', async () => {
  const { elements, actions, location } = await runtimeFixture();
  const source = elements.get('source');
  source.value = 'https://github.com/o/r/blob/main/f.txt';
  actions.changed();
  actions.selectMode('clone');
  source.value = 'github.com/owner/repo';
  actions.changed();
  actions.generate();
  assert.equal(elements.get('output').textContent, 'git clone https://proxy.example/https://github.com/owner/repo.git');
  assert.equal(elements.get('output-actions').hidden, true);
  assert.equal(elements.get('copy').attributes['aria-label'], '复制克隆命令');
  actions.selectMode('history');
  actions.selectMode('file');
  assert.equal(source.value, 'https://github.com/o/r/blob/main/f.txt');
  assert.equal(location.hash, '#file');
  actions.selectMode('clone');
  assert.equal(source.value, 'github.com/owner/repo');
});

test('repository links generate default-branch source archives without adding records', async () => {
  const { elements, actions } = await runtimeFixture();
  elements.get('source').value = 'https://github.com/o/r';
  actions.changed();
  actions.generate();
  assert.equal(elements.get('output').textContent, 'https://proxy.example/https://github.com/o/r/archive/HEAD.zip');
  assert.equal(elements.get('resource-name').textContent, 'r-HEAD.zip');
  assert.equal(elements.get('detail-type').textContent, '默认分支源码');
  assert.equal(elements.has('history-list'), false);
});

test('IME composition and Shift+Enter do not submit; Enter still generates', async () => {
  const { elements } = await runtimeFixture();
  const source = elements.get('source');
  source.value = 'https://github.com/o/r';
  for (const flags of [{ isComposing: true }, { keyCode: 229 }, { shiftKey: true }]) {
    let prevented = false;
    source.listeners.keydown({ key: 'Enter', ...flags, preventDefault: () => { prevented = true; } });
    assert.equal(prevented, false);
    assert.equal(elements.get('output-section').hidden, true);
  }
  let prevented = false;
  source.listeners.keydown({ key: 'Enter', preventDefault: () => { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(elements.get('output-section').hidden, false);
});

test('repository convenience paths remain public, supported and normalized', async t => {
  const { client } = await fixture();
  for (const value of [
    'github.com/owner/repo', 'https://github.com/owner/repo.git',
    'https://github.com/owner/repo/', 'https://GitHub.com/owner/repo.git/',
  ]) {
    await t.test(value, () => {
      const result = client.validateInput(value, 'file');
      assert.equal(result.error, undefined);
      assert.equal(result.url.href, 'https://github.com/owner/repo/archive/HEAD.zip');
      assert.equal(result.type, '默认分支源码');
      assert.ok(client.patterns.some(pattern => pattern.test(result.url.href)));
    });
  }
  for (const value of [
    'https://github.com/owner/.git', 'https://github.com/owner/repo?tab=readme-ov-file',
    'https://github.com/owner/repo?token=synthetic', 'https://github.com.evil.example/owner/repo',
  ]) {
    await t.test(value, () => assert.ok(client.validateInput(value, 'file').error));
  }
});

test('supported file resource matrix', async t => {
  const { client } = await fixture();
  for (const value of [
    'https://github.com/owner/repo/releases/download/v1/file.zip',
    'github.com/owner/repo/archive/refs/heads/main.zip',
    'https://github.com/owner/repo/blob/main/file.txt',
    'http://github.com/owner/repo/raw/main/file.txt',
    'https://raw.githubusercontent.com/owner/repo/main/file.txt',
    'https://raw.github.com/owner/repo/main/file.txt',
    'https://gist.githubusercontent.com/owner/id/raw/file.txt',
    'https://gist.github.com/owner/id/raw/file.txt',
    'https://github.com/owner/repo/tags',
    'https://github.com/owner/repo/archive/main.zip?download=1',
    'https://GitHub.com/owner/repo/blob/main/file.txt#L10',
  ]) {
    await t.test(value, () => {
      const result = client.validateInput(value, 'file');
      assert.equal(result.error, undefined);
      assert.equal(result.url.hash, '');
      assert.ok(client.patterns.some(pattern => pattern.test(result.url.href)));
    });
  }
});

test('reject unsupported, malformed and credential-bearing inputs', async t => {
  const { client } = await fixture();
  for (const value of [
    '', 'not a url', 'javascript:alert(1)', 'ftp://github.com/o/r/blob/main/f',
    'https://github.com.evil.example/o/r/blob/main/f',
    'https://example.com/o/r/blob/main/f', 'https://github.com:8443/o/r/blob/main/f',
    'https://github.com/o/r/tree/main', 'https://github.com/o/r/suites/123',
    'https://github.com/o', 'https://github.com/o/r/blob/main/file\nother',
    'https://user:fake@github.com/o/r/blob/main/file',
    'https://github.com/o/r/blob/main/file?token=synthetic',
    'https://github.com/o/r/blob/main/file?access_token=synthetic',
    'https://github.com/o/r/blob/main/file?X-Amz-Signature=synthetic',
    'https://github.com/o/r/blob/main/file?sig=synthetic',
    'https://github.com/o/r/blob/main/file?api_key=synthetic',
    'https://github.com/o/r/blob/main/file#access_token=synthetic',
    'https://github.com/o/r/blob/main/' + 'x'.repeat(8200),
  ]) {
    await t.test(value.slice(0, 100), () => assert.ok(client.validateInput(value, 'file').error));
  }
});

test('clone URL normalization and shell-safe repository names', async t => {
  const { client } = await fixture();
  for (const value of [
    'github.com/owner/repo', 'https://github.com/owner/repo.git',
    'https://github.com/owner/repo/', 'https://github.com/owner/repo.git/',
    'git@github.com:owner/repo.git', 'ssh://git@github.com/owner/repo.git',
    'git@GitHub.com:owner/repo', 'ssh://git@github.com/owner/repo/',
  ]) {
    await t.test(value, () => {
      assert.equal(client.validateInput(value, 'clone').url.href, 'https://github.com/owner/repo.git');
    });
  }
  for (const value of [
    'git@github.com.evil.example:owner/repo.git', 'ssh://git:fake@github.com/owner/repo.git',
    'ssh://git@github.com:2222/owner/repo.git', 'git@github.com:owner/repo.git?token=synthetic',
    'git@github.com:owner/repo.git#access_token=synthetic',
    'git@github.com:owner/repo%24%28id%29', 'https://raw.githubusercontent.com/owner/repo/main/file',
    'https://github.com/owner/repo/blob/main/file', 'https://github.com/owner/repo?download=1',
    'https://github.com/owner/repo%24%28id%29', 'https://github.com/owner/.git',
  ]) {
    await t.test(value, () => assert.ok(client.validateInput(value, 'clone').error));
  }
});

test('prefix and jsDelivr settings reach the frontend', async () => {
  const { context, html, client } = await fixture({ prefix: '/gh/', jsdelivr: true });
  assert.match(html, /const PREFIX = "\/gh\/"/);
  assert.match(html, /src="\/gh\/favicon\.ico"/);
  assert.equal(client.validateInput('https://github.com/o/r/raw/main/f', 'file').url.pathname, '/o/r/blob/main/f');
  const response = await context.worker.fetch(new Request('https://proxy.example/gh/favicon.ico'), {}, {});
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/png');
});

test('existing release, blob, raw and clone proxy routes still work', async t => {
  for (const [path, expected] of [
    ['https://github.com/o/r/releases/download/v1/f.zip', 'https://github.com/o/r/releases/download/v1/f.zip'],
    ['https://github.com/o/r/blob/main/f.txt', 'https://github.com/o/r/raw/main/f.txt'],
    ['https://raw.githubusercontent.com/o/r/main/f.txt', 'https://raw.githubusercontent.com/o/r/main/f.txt'],
    ['https://github.com/o/r.git/info/refs?service=git-upload-pack', 'https://github.com/o/r.git/info/refs?service=git-upload-pack'],
  ]) {
    await t.test(path, async () => {
      const { context, calls } = await fixture();
      const response = await context.worker.fetch(new Request('https://proxy.example/' + path), {}, {});
      assert.equal(response.status, 200);
      assert.equal(calls[0].url, expected);
      assert.equal(response.headers.get('access-control-allow-origin'), '*');
    });
  }
});

test('theme motion includes interruption, reduced motion and fallback', async () => {
  const { html } = await fixture();
  assert.match(html, /520ms ease-out/);
  assert.match(html, /prefers-reduced-motion: reduce/);
  assert.match(html, /activeTransition\?\.skipTransition/);
  assert.match(html, /activeWipe\?\.finish/);
  assert.match(html, /document\.visibilityState === 'hidden'/);
  assert.match(html, /typeof Element\.prototype\.animate === 'function'/);
  assert.ok(html.indexOf("html.dataset.themeTo = theme") < html.indexOf("document.startViewTransition(()"));
});

test('file routing uses the resource segment only and preserves the whole query', async () => {
  const { context, calls } = await fixture({ prefix: '/gh/' });
  const base = 'https://proxy.example/gh/';
  const path = 'https://github.com/o/blob/blob/main/docs/archive/guide.md?q=a%2Bb&n=1&n=2';
  await context.worker.fetch(new Request(base + path));
  assert.equal(calls[0].url, 'https://github.com/o/blob/raw/main/docs/archive/guide.md?q=a%2Bb&n=1&n=2');
  const form = await context.worker.fetch(new Request(base + '?q=' + encodeURIComponent(path)));
  assert.equal(form.status, 302);
  assert.equal(form.headers.get('Location'), base + path);
  const missing = await context.worker.fetch(new Request('https://proxy.example/xx/' + path));
  assert.equal(missing.status, 404);
  const incomplete = await context.worker.fetch(new Request(base + 'github.com/o/r/blob/main/'));
  assert.equal(incomplete.status, 404);
  assert.equal(calls.length, 1);
});

test('relative redirects, non-redirect locations, transport errors and upstream status', async () => {
  const { context } = await fixture();
  const request = new Request('https://proxy.example/github.com/o/r/archive/HEAD.zip');
  const targets = [];
  context.fetch = async url => {
    targets.push(url);
    if (targets.length === 1) return new Response(null, { status: 302, headers: { Location: 'main.zip' } });
    return new Response('missing', { status: 404, headers: { Location: 'unused' } });
  };
  const answer = await context.worker.fetch(request);
  assert.equal(answer.status, 404);
  assert.equal(await answer.text(), 'missing');
  assert.deepEqual(targets, ['https://github.com/o/r/archive/HEAD.zip', 'https://github.com/o/r/archive/main.zip']);
  context.fetch = async () => { throw new TypeError('offline'); };
  const offline = await context.worker.fetch(request);
  assert.equal(offline.status, 502);
  assert.equal(offline.headers.get('Access-Control-Allow-Origin'), '*');
  context.fetch = async () => { throw Object.assign(new Error(), { name: 'TimeoutError' }); };
  assert.equal((await context.worker.fetch(request)).status, 504);
});

test('POST redirects switch to GET on 303 and never replay a consumed stream on 307', async () => {
  for (const status of [303, 307]) {
    const { context } = await fixture();
    const attempts = [];
    context.fetch = async (url, init) => {
      attempts.push(init);
      if (attempts.length > 1) return new Response('ok');
      await new Response(init.body).text();
      return new Response(null, { status, headers: { Location: '/o/r.git/info/refs' } });
    };
    const reply = await context.worker.fetch(new Request('https://proxy.example/github.com/o/r.git/git-upload-pack', {
      method: 'POST', body: 'request',
    }));
    assert.equal(reply.status, status === 303 ? 200 : 502);
    assert.equal(attempts.length, status === 303 ? 2 : 1);
    if (status === 303) {
      assert.equal(attempts[1].method, 'GET');
      assert.equal(attempts[1].body, null);
    }
  }
});

test('UA settings stay local and a blank list has no effect', async () => {
  const { context } = await fixture();
  const req = new Request('https://proxy.example/', { headers: { 'User-Agent': 'ExampleReader' } });
  for (const UA of ['examplereader', ' EXAMPLEREADER, ']) {
    assert.equal((await context.worker.fetch(req, { UA })).status, 403);
    assert.equal((await context.worker.fetch(req, { UA: ' , | ' })).status, 200);
    assert.equal((await context.worker.fetch(req, {})).status, 200);
  }
  const fallback = await context.worker.fetch(req, { URL: 'nginx' });
  assert.match(await fallback.text(), /资源加速主页未启用/);
  const redirect = await context.worker.fetch(req, { URL: 'nginx', URL302: 'https://home.example/' });
  assert.equal(redirect.headers.get('Location'), 'https://home.example/');
});

test('preflight handles both method-only requests and explicit headers locally', async () => {
  const { context, calls } = await fixture();
  for (const [names, status] of [['', 204], ['Content-Type, Git-Protocol', 204], ['X-Unknown', 403]]) {
    const headers = { Origin: 'https://app.example', 'Access-Control-Request-Method': 'POST' };
    if (names) headers['Access-Control-Request-Headers'] = names;
    const response = await context.worker.fetch(new Request('https://proxy.example/github.com/o/r.git/git-upload-pack', {
      method: 'OPTIONS', headers,
    }));
    assert.equal(response.status, status);
    assert.match(response.headers.get('Access-Control-Allow-Headers'), /git-protocol/i);
  }
  assert.equal(calls.length, 0);
});

test('CDN location agrees for page and direct Raw inputs, ambiguous paths stay on the proxy', async () => {
  const { context, calls, client } = await fixture({ jsdelivr: true });
  const input = 'https://github.com/o/r/raw/main/f?q=one';
  const fromPage = client.validateInput(input, 'file');
  assert.equal(fromPage.cdn, true);
  for (const path of [input, fromPage.url.href]) {
    const answer = await context.worker.fetch(new Request('https://proxy.example/' + path));
    assert.equal(answer.headers.get('Location'), 'https://cdn.jsdelivr.net/gh/o/r@main/f?q=one');
  }
  for (const path of ['github.com/o/r/blob/feature/topic/f', 'raw.githubusercontent.com/o/r/archive/f']) {
    assert.equal(client.validateInput(path, 'file').cdn, false);
    await context.worker.fetch(new Request('https://proxy.example/' + path));
  }
  assert.deepEqual(calls.map(call => call.url), [
    'https://github.com/o/r/raw/feature/topic/f', 'https://raw.githubusercontent.com/o/r/archive/f',
  ]);
});

test('classify file, page and malformed inputs and normalize HTTP Clone', async () => {
  const { client } = await fixture();
  for (const path of ['blob/main/', 'archive/', 'releases/download/v1/', 'raw/main']) {
    assert.ok(client.validateInput('github.com/o/r/' + path, 'file').error);
  }
  assert.equal(client.validateInput('raw.githubusercontent.com/o/r/archive/f', 'file').type, 'Raw 文件');
  assert.equal(client.validateInput('http://github.com/o/r', 'clone').url.href, 'https://github.com/o/r.git');
  const { actions, elements } = await runtimeFixture();
  for (const [path, label] of [['tags', '打开资源'], ['releases/tag/v1', '打开资源'], ['releases/download/v1/file.zip', '下载文件']]) {
    elements.get('source').value = 'github.com/o/r/' + path;
    actions.changed();
    actions.generate();
    assert.equal(elements.get('download-label').textContent, label);
  }
});

test('reselect keeps drafts and results, incomplete input requires an explicit discard', async () => {
  const { elements, location, actions } = await runtimeFixture();
  const source = elements.get('source');
  source.value = 'github.com/o/';
  actions.changed();
  elements.get('tab-file').listeners.click();
  assert.equal(source.value, 'github.com/o/');
  actions.selectMode('clone');
  assert.equal(elements.get('switch-confirm').hidden, false);
  elements.get('keep-editing').listeners.click();
  assert.equal(source.value, 'github.com/o/');
  actions.selectMode('clone');
  elements.get('discard').listeners.click();
  assert.equal(location.hash, '#clone');
  source.value = 'github.com/o/r';
  actions.changed();
  actions.generate();
  elements.get('resource-disclosure').open = true;
  elements.get('tab-clone').listeners.keydown({ key: 'End', preventDefault() {} });
  assert.equal(elements.get('output-section').hidden, false);
  assert.equal(elements.get('resource-disclosure').open, true);
  let prevented = false;
  elements.get('skip-main').listeners.click({ preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(location.hash, '#clone');
});

test('pending paste cannot replace a newer result, empty paste retains content and errors stay inline', async () => {
  const { context, elements, actions } = await runtimeFixture();
  const source = elements.get('source');
  const paste = elements.get('paste');
  source.value = 'github.com/o/r';
  actions.changed();
  let resolveRead;
  context.navigator.clipboard.readText = () => new Promise(resolve => { resolveRead = resolve; });
  const reading = paste.listeners.click();
  assert.equal(paste.disabled, true);
  actions.generate();
  assert.equal(paste.disabled, false);
  assert.equal(paste.attributes['aria-busy'], 'false');
  resolveRead('github.com/o/other');
  await reading;
  assert.equal(paste.disabled, false);
  assert.equal(source.value, 'github.com/o/r');
  assert.equal(elements.get('output-section').hidden, false);
  context.navigator.clipboard.readText = async () => '  ';
  await paste.listeners.click();
  assert.equal(source.value, 'github.com/o/r');
  assert.match(elements.get('paste-status').textContent, /保留/);
  context.navigator.clipboard.readText = async () => { throw new Error('denied'); };
  await paste.listeners.click();
  assert.match(elements.get('paste-status').textContent, /直接粘贴/);
});

test('pending copy cannot announce success for a different result', async () => {
  const { context, elements, actions } = await runtimeFixture();
  const copy = elements.get('copy');
  elements.get('source').value = 'github.com/o/r';
  actions.changed();
  actions.generate();
  let resolveWrite;
  context.navigator.clipboard.writeText = () => new Promise(resolve => { resolveWrite = resolve; });
  const copying = copy.listeners.click();
  assert.equal(copy.disabled, true);
  elements.get('source').value = 'github.com/o/other';
  actions.changed();
  actions.generate();
  assert.equal(copy.disabled, false);
  assert.equal(copy.attributes['aria-busy'], 'false');
  resolveWrite();
  await copying;
  assert.equal(copy.disabled, false);
  assert.equal(elements.get('notice').textContent, '加速链接已生成');
  context.navigator.clipboard.writeText = async () => { throw new Error('denied'); };
  await copy.listeners.click();
  assert.match(elements.get('notice').textContent, /手动复制/);
  elements.get('clear').listeners.click();
  assert.equal(elements.get('notice').textContent, '');
});

test('static fallback, keyboard scroll area and coarse-pointer controls remain present', async () => {
  const { html } = await fixture();
  assert.match(html, /id="workspace" hidden/);
  assert.match(html, /id="startup"/);
  assert.match(html, /id="detail-path" tabindex="0" aria-labelledby="path-label"/);
  assert.match(html, /any-pointer: coarse/);
  assert.match(html, /--hit: 44px/);
  assert.doesNotMatch(html, /aria-pressed=/);
});

test('a stale copy failure cannot release the button or replace a newer copy status', async () => {
  const { context, elements, actions } = await runtimeFixture();
  const copy = elements.get('copy');
  const notice = elements.get('notice');
  const writes = [];
  context.navigator.clipboard.writeText = text => new Promise((resolve, reject) => {
    writes.push({ text, resolve, reject });
  });
  elements.get('source').value = 'github.com/o/first';
  actions.generate();
  const first = copy.listeners.click();
  elements.get('source').value = 'github.com/o/second';
  actions.changed();
  assert.equal(copy.disabled, false);
  actions.generate();
  const second = copy.listeners.click();
  assert.equal(writes.length, 2);
  assert.equal(writes[1].text, elements.get('output').textContent);
  writes[0].reject(new Error('denied'));
  await first;
  assert.equal(copy.disabled, true);
  assert.equal(copy.attributes['aria-busy'], 'true');
  assert.equal(notice.textContent, '正在复制…');
  const duplicate = copy.listeners.click();
  assert.equal(writes.length, 2);
  await duplicate;
  writes[1].resolve();
  await second;
  assert.equal(copy.disabled, false);
  assert.equal(copy.attributes['aria-busy'], 'false');
  assert.equal(notice.textContent, '已复制');
});

test('switching modes releases paste immediately and the earlier read cannot finish the next one', async () => {
  const { context, elements, actions } = await runtimeFixture();
  const paste = elements.get('paste');
  const reads = [];
  context.navigator.clipboard.readText = () => new Promise(resolve => reads.push(resolve));
  const first = paste.listeners.click();
  actions.selectMode('clone');
  assert.equal(paste.disabled, false);
  assert.equal(paste.attributes['aria-busy'], 'false');
  assert.equal(elements.get('paste-status').textContent, '');
  const second = paste.listeners.click();
  assert.equal(reads.length, 2);
  reads[0]('github.com/o/first');
  await first;
  assert.equal(elements.get('source').value, '');
  assert.equal(elements.get('paste-status').textContent, '正在读取剪贴板…');
  assert.equal(paste.disabled, true);
  assert.equal(paste.attributes['aria-busy'], 'true');
  reads[1]('github.com/o/second');
  await second;
  assert.equal(elements.get('source').value, 'github.com/o/second');
  assert.equal(paste.disabled, false);
  assert.equal(paste.attributes['aria-busy'], 'false');
  assert.equal(elements.get('paste-status').textContent, '');
});

test('release pages reject empty tag segments in the form, direct route and home query', async () => {
  const { context, client, calls } = await fixture({ prefix: '/gh/' });
  const base = 'https://proxy.example/gh/';
  for (const kind of ['tag', 'expanded_assets']) {
    for (const suffix of ['', '/', '//', '///?q=1', '/v1//beta', '/%2F', '/%20%2f']) {
      const input = 'https://github.com/o/r/releases/' + kind + suffix;
      assert.match(client.validateInput(input, 'file').error, /请补全 Release 版本标签/, input);
      for (const target of [base + input, base + '?q=' + encodeURIComponent(input)]) {
        const response = await context.worker.fetch(new Request(target));
        assert.equal(response.status, 404, target);
      }
    }
  }
  assert.equal(calls.length, 0);
  const { elements, actions } = await runtimeFixture();
  const source = elements.get('source');
  source.value = 'github.com/o/r/releases/tag/v1';
  actions.generate();
  assert.equal(elements.get('output-section').hidden, false);
  source.value = 'github.com/o/r/releases/tag//';
  actions.changed();
  actions.generate();
  assert.equal(source.attributes['aria-invalid'], 'true');
  assert.equal(elements.get('output-section').hidden, true);
  assert.equal(elements.get('output').textContent, '');
});

test('release lists and multi-segment tags still open while attachments still download', async () => {
  const { context, client, calls } = await fixture();
  for (const [suffix, browse] of [
    ['', true], ['/', true], ['/latest', true], ['/tag/v1', true], ['/tag/stable/v1/', true],
    ['/expanded_assets/stable/v1?q=1', true], ['/tag/stable%2Fv1', true],
    ['/download/v1/file.zip', false], ['/latest/download/file.zip', false],
  ]) {
    const input = 'https://github.com/o/r/releases' + suffix;
    assert.equal(client.validateInput(input, 'file').browse, browse, input);
    const response = await context.worker.fetch(new Request('https://proxy.example/' + input));
    assert.equal(response.status, 200, input);
    assert.equal(calls.at(-1).url, input);
  }
});

test('result positioning keeps the copy button and first line visible without taking focus', async t => {
  for (const scenario of [
    { name: 'only the heading fits above the keyboard', copyTop: 270, direction: 1, mode: '#clone' },
    { name: 'first line clipped, no visual viewport API', copyTop: 140, direction: 1, fallback: true },
    { name: 'long output extends past the screen but the first line fits', copyTop: 100, direction: 0 },
    { name: 'copy button clipped above the visible area', copyTop: 12, direction: -1, reducedMotion: true },
    { name: 'very short viewport prioritizes the first line', copyTop: 180, direction: 1, height: 64 },
  ]) {
    await t.test(scenario.name, async () => {
      const { context, elements, actions } = await runtimeFixture(scenario.mode, scenario);
      const { window, document } = context;
      const source = elements.get('source');
      const output = elements.get('output');
      const top = scenario.fallback ? 0 : 40;
      const height = scenario.fallback ? 200 : scenario.height || 160;
      const copyTop = scenario.copyTop;
      const outputTop = copyTop + 44;
      const firstLineEnd = outputTop + 12 + 24.5;
      window.innerHeight = scenario.fallback ? height : 800;
      if (!scenario.fallback) window.visualViewport = { offsetTop: top, height };
      window.getComputedStyle = () => ({ paddingTop: '12px', lineHeight: '24.5px' });
      elements.get('output-heading').getBoundingClientRect = () => ({ top: copyTop - 110, bottom: copyTop - 86 });
      elements.get('copy').getBoundingClientRect = () => ({ top: copyTop, bottom: outputTop });
      output.getBoundingClientRect = () => ({ top: outputTop, bottom: outputTop + 240 });
      const scrolls = [];
      window.scrollBy = options => scrolls.push(options);
      let frame;
      window.requestAnimationFrame = callback => { frame = callback; };
      source.value = 'github.com/owner/repo';
      source.focus();
      output.scrollTop = 90;
      actions.generate();
      frame();
      assert.equal(document.activeElement, source);
      assert.equal(output.scrollTop, 0);
      assert.equal(scrolls.length, scenario.direction === 0 ? 0 : 1);
      if (!scenario.direction) return;
      const { top: delta, behavior } = scrolls[0];
      assert.equal(Math.sign(delta), scenario.direction);
      assert.equal(behavior, scenario.reducedMotion ? 'instant' : 'smooth');
      assert.ok(firstLineEnd - delta <= top + height);
      assert.ok(outputTop + 12 - delta >= top);
      if (height >= firstLineEnd - copyTop) assert.ok(copyTop - delta >= top);
    });
  }
});

test('an edit before the next frame cancels positioning of the old result', async () => {
  const { context, elements, actions } = await runtimeFixture();
  let frame;
  context.window.requestAnimationFrame = callback => { frame = callback; };
  context.window.scrollBy = () => assert.fail('unexpected scroll');
  elements.get('source').value = 'github.com/o/r';
  actions.generate();
  elements.get('source').value = '';
  actions.changed();
  frame();
  assert.equal(elements.get('output-section').hidden, true);
});
