'use strict'

// 子路径部署时同时配置平台路由，例如 /gh/* 与 /gh/。
const PREFIX = '/'
const Config = { jsdelivr: 0 }
const whiteList = [] // 可选的路径片段，例如 ['/owner/']

// 按主机和固定位置的路径段判定。页面使用同一组规则，查询串不参与分流。
const fileRules = [
	['project', '项目文件', /^https?:\/\/github\.com\/[^/?#]+\/[^/?#]+\/(?:blob|raw)\/[^/?#]+\/(?:[^/?#]+\/)*[^/?#]+(?:\?.*)?$/i],
	['archive', '源码归档', /^https?:\/\/github\.com\/[^/?#]+\/[^/?#]+\/archive\/(?:[^/?#]+\/)*[^/?#]+(?:\?.*)?$/i],
	['asset', 'Release 文件', /^https?:\/\/github\.com\/[^/?#]+\/[^/?#]+\/releases\/(?:download\/[^/?#]+|latest\/download)\/(?:[^/?#]+\/)*[^/?#]+(?:\?.*)?$/i],
	// 版本允许多段，但每段都要有名称，不能仅含编码后的斜杠或空格。
	['releasePage', 'Release 页面', /^https?:\/\/github\.com\/[^/?#]+\/[^/?#]+\/releases(?:\/(?:latest|(?:tag|expanded_assets)(?:\/(?!(?:%2f|%20)+(?:[/?#]|$))[^/?#]+)+))?\/?(?:\?.*)?$/i],
	['tags', '仓库标签', /^https?:\/\/github\.com\/[^/?#]+\/[^/?#]+\/tags\/?(?:\?.*)?$/i],
	['raw', 'Raw 文件', /^https?:\/\/raw\.(?:githubusercontent|github)\.com\/[^/?#]+\/[^/?#]+\/[^/?#]+\/(?:[^/?#]+\/)*[^/?#]+(?:\?.*)?$/i],
	['gist', 'Gist 文件', /^https?:\/\/gist\.(?:githubusercontent|github)\.com\/[^/?#]+\/[^/?#]+\/raw(?:\/[^/?#]+)*\/?(?:\?.*)?$/i],
	['gistPage', 'Gist 页面', /^https?:\/\/gist\.github\.com\/[^/?#]+\/[^/?#]+(?:\/(?!raw(?:\/|$))[^?#]*)?(?:\?.*)?$/i],
]
const gitRoute = /^\/[^/]+\/[^/]+\/(?:info\/refs|git-(?:upload|receive)-pack)$/
// 只有单层文件名或明确的提交哈希才能确定版本与文件的分界。
const cdnPath = /^\/([^/]+)\/([^/]+)\/(?:blob|raw)\/(?:([\da-f]{40})\/(.+)|([\w.-]+)\/([^/]+))$/i
const upstreamHosts = new Set([
	'github.com', 'raw.githubusercontent.com', 'raw.github.com', 'gist.github.com',
	'gist.githubusercontent.com', 'codeload.github.com', 'objects.githubusercontent.com',
	'release-assets.githubusercontent.com', 'github-releases.githubusercontent.com',
])
const cors = {
	'Access-Control-Allow-Origin': '*',
	'Access-Control-Expose-Headers': 'Content-Disposition, Content-Length, Content-Range, Accept-Ranges, ETag',
}
const methods = ['GET', 'HEAD', 'POST']
const allowedHeaders = ['accept', 'content-type', 'range', 'if-range', 'if-none-match', 'if-modified-since', 'git-protocol']

function preflight(request) {
	const method = request.headers.get('Access-Control-Request-Method')
	const names = (request.headers.get('Access-Control-Request-Headers') || '')
		.split(',').map(name => name.trim().toLowerCase()).filter(Boolean)
	const accepted = methods.includes(method) && names.every(name => allowedHeaders.includes(name))
	return new Response(null, { status: accepted ? 204 : 403, headers: {
		...cors,
		'Access-Control-Allow-Methods': methods.join(', ') + ', OPTIONS',
		'Access-Control-Allow-Headers': allowedHeaders.join(', '),
		'Access-Control-Max-Age': '600',
		'Vary': 'Access-Control-Request-Method, Access-Control-Request-Headers',
	} })
}

function messagePage(request, status, title, description) {
	const browser = status === 200 || (request.headers.get('Accept') || '').includes('text/html')
	const response = browser ? `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} · Z-GitHub</title>
<style>
	:root { color-scheme: light dark; --page: #f5f6f8; --surface: #fff; --ink: #1a1b21; --muted: #525865; --link: #b02e37; }
	@media (prefers-color-scheme: dark) { :root { --page: #0b0c0f; --surface: #17191e; --ink: #f4f4f6; --muted: #bdc4d0; --link: #ff888e; } }
	* { box-sizing: border-box; }
	body { margin: 0; padding: 24px 16px; min-height: 100svh; display: grid; place-items: center; background: var(--page); color: var(--ink); font: 1rem/1.65 system-ui, sans-serif; }
	main { width: min(100%, 30rem); min-width: 0; overflow-wrap: anywhere; padding: 24px; border-radius: 12px; background: var(--surface); box-shadow: 0 6px 20px -12px #0004; }
	h1 { font-size: 1.375rem; margin: 0; } p { color: var(--muted); margin: 12px 0; }
	a { display: inline-flex; align-items: center; min-height: 44px; color: var(--link); text-underline-offset: 4px; }
	a:focus-visible { outline: 2px solid; outline-offset: 2px; } a:active { opacity: .8; }
</style></head><body><main><h1>${title}</h1><p>${description}</p>
${status === 200 ? '' : '<a href="' + PREFIX + '">返回 Z-GitHub 首页</a>'}</main></body></html>` : status + ' ' + title + '\n' + description
	return new Response(request.method === 'HEAD' ? null : response, {
		status, headers: { ...cors, 'Content-Type': (browser ? 'text/html' : 'text/plain') + '; charset=utf-8', 'Cache-Control': 'no-store' },
	})
}

function unavailable(request, error) {
	return error?.name === 'TimeoutError'
		? messagePage(request, 504, '连接超时', '上游服务响应超时，请稍后重试。')
		: messagePage(request, 502, '暂时无法获取资源', '请检查原始资源地址，或稍后重试。')
}

function safeOrigin(url) {
	return url.protocol === 'https:' && !url.username && !url.password && !url.port && upstreamHosts.has(url.hostname)
}

async function proxy(request, url) {
	const headers = new Headers(request.headers)
	for (const name of ['cookie', 'host', 'origin', 'referer', 'proxy-authorization']) headers.delete(name)
	if (url.hostname !== 'github.com') headers.delete('authorization')
	let method = request.method
	let body = request.body
	for (let redirects = 0; redirects <= 5; redirects++) {
		const response = await fetch(url.href, { method, body, headers, redirect: 'manual' })
		const location = response.headers.get('Location')
		if (!location || ![301, 302, 303, 307, 308].includes(response.status)) {
			const outgoing = new Headers(response.headers)
			for (const [name, value] of Object.entries(cors)) outgoing.set(name, value)
			outgoing.delete('set-cookie')
			outgoing.delete('clear-site-data')
			return new Response(method === 'HEAD' ? null : response.body, { status: response.status, headers: outgoing })
		}
		await response.body?.cancel()
		const next = new URL(location, url)
		if (!safeOrigin(next)) return unavailable(request)
		if (next.origin !== url.origin) headers.delete('authorization')
		if ((response.status === 303 && method !== 'HEAD') || ([301, 302].includes(response.status) && method === 'POST')) {
			method = 'GET'
			body = null
			for (const name of ['content-length', 'content-type', 'content-encoding', 'content-language', 'content-location']) headers.delete(name)
		} else if (body) {
			// 上传流已消费，无法将同一份请求体重新发送。
			return messagePage(request, 502, '无法继续转发', '上传地址发生跳转，请核对仓库的当前地址后重试。')
		}
		url = next
	}
	return unavailable(request)
}

function resourceAddress(text) {
	const source = text.replace(/^https?:\/+/i, 'https://')
	try {
		const url = new URL(/^https:\/\//i.test(source) ? source : 'https://' + source)
		url.hash = ''
		return safeOrigin(url) ? url : null
	} catch { return null }
}

function resourceKind(url) {
	if (url.hostname === 'github.com' && gitRoute.test(url.pathname)) return 'git'
	return fileRules.find(([, , pattern]) => pattern.test(url.origin + url.pathname))?.[0]
}

let iconBytes
function favicon(request) {
	if (!iconBytes) {
		// Original embedded PNG resized to 96px for the 32px brand mark.
		const iconData = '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'
		iconBytes = Uint8Array.from(atob(iconData), byte => byte.charCodeAt(0))
	}
	return new Response(request.method === 'HEAD' ? null : iconBytes, {
		headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' },
	})
}

function temporaryRedirect(url) {
	return new Response(null, { status: 302, headers: { ...cors, Location: url.href } })
}

function homepage(request, env) {
	if (env.URL302) return temporaryRedirect(new URL(env.URL302))
	if (env.URL?.toLowerCase() === 'nginx') {
		return messagePage(request, 200, '资源加速主页未启用', '此实例仅提供直接资源访问。需要生成链接时，请联系实例管理员。')
	}
	if (env.URL) return fetch(new Request(env.URL, { method: request.method === 'HEAD' ? 'HEAD' : 'GET' }))
	return new Response(request.method === 'HEAD' ? null : homeHTML, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
}

async function handle(request, env) {
	const url = new URL(request.url)
	const agent = (request.headers.get('User-Agent') || '').toLowerCase()
	const blocked = (env.UA || '').toLowerCase().split(/[\s,|"']+/).filter(Boolean)
	if (blocked.some(value => agent.includes(value))) {
		return messagePage(request, 403, '访问受限', '当前客户端不在此实例的服务范围内，请联系管理员。')
	}
	if (url.pathname === '/favicon.ico' || url.pathname === PREFIX + 'favicon.ico') return favicon(request)
	if (PREFIX !== '/' && url.pathname === PREFIX.slice(0, -1)) {
		url.pathname = PREFIX
		return temporaryRedirect(url)
	}
	if (!url.pathname.startsWith(PREFIX)) return messagePage(request, 404, '没有找到此页面', '请检查实例路径。')
	const home = url.pathname === PREFIX
	const input = home ? url.searchParams.get('q') : url.pathname.slice(PREFIX.length) + url.search
	if (home && !input) return homepage(request, env)
	const target = resourceAddress(input)
	if (!target) return messagePage(request, 400, '无法识别资源链接', '请使用 GitHub 或 Gist 的完整资源地址。')
	const kind = resourceKind(target)
	if (!kind) return messagePage(request, 404, '资源路径不完整', '请检查仓库、版本和文件名，或返回首页重新生成。')
	if (whiteList.length && !whiteList.some(item => target.pathname.includes(item))) {
		return messagePage(request, 403, '资源不在服务范围内', '请核对仓库路径，或联系实例管理员。')
	}
	if (request.method === 'OPTIONS' && request.headers.has('Origin') && request.headers.has('Access-Control-Request-Method')) {
		return preflight(request)
	}
	if (!methods.includes(request.method)) return messagePage(request, 405, '不支持此请求方法', '请使用文件下载或 Git 客户端。')
	if (home) return temporaryRedirect(new URL(PREFIX + target.href, url.origin))
	if (kind === 'project') {
		const match = Config.jsdelivr && target.pathname.match(cdnPath)
		if (match) {
			const [, owner, repo, sha, path, ref, file] = match
			return temporaryRedirect(new URL('https://cdn.jsdelivr.net/gh/' + owner + '/' + repo + '@' + (sha || ref) + '/' + (path || file) + target.search))
		}
		const segments = target.pathname.split('/')
		segments[3] = 'raw'
		target.pathname = segments.join('/')
	}
	return proxy(request, target)
}

export default {
	async fetch(request, env = {}) {
		try { return await handle(request, env) }
		catch (error) { return unavailable(request, error) }
	},
}

function githubInterface() {
	const icons = {
		link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
		copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
		download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/>',
		external: '<path d="M7 7h10v10"/><path d="M7 17 17 7"/>',
		arrow: '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
		check: '<path d="M20 6 9 17l-5-5"/>',
		sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
		moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
		terminal: '<polyline points="4 17 10 11 4 5"/><line x1="12" x2="20" y1="19" y2="19"/>',
		alert: '<circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/>',
		x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
		file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/>',
		package: '<path d="M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z"/><path d="M12 22V12"/><path d="m3.3 7 7.703 4.734a2 2 0 0 0 1.994 0L20.7 7"/><path d="m7.5 4.27 9 5.15"/>',
		info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7h.01"/>',
		paste: '<path d="M15 2H9a1 1 0 0 0-1 1v2c0 .6.4 1 1 1h6c.6 0 1-.4 1-1V3c0-.6-.4-1-1-1Z"/><path d="M8 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2M16 4h2a2 2 0 0 1 2 2v2M11 14h10"/><path d="m17 10 4 4-4 4"/>',
		chevron: '<path d="m9 18 6-6-6-6"/>',
	}
	const svgStart = '<svg class="icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
	const icon = name => svgStart + icons[name] + '</svg>'
	const dynamicIcons = Object.fromEntries(['sun', 'moon', 'check', 'alert', 'file', 'link', 'package', 'terminal', 'external', 'download'].map(name => [name, icons[name]]))
	const json = value => JSON.stringify(value).replace(/</g, '\\u003c')
	return String.raw`<!DOCTYPE html>
<html lang="zh-CN" data-theme="dark">
<head>
	<meta charset="UTF-8">
	<meta name="viewport" content="width=device-width, initial-scale=1">
	<link rel="icon" type="image/png" href="${PREFIX}favicon.ico">
	<meta name="theme-color" content="#0b0c0f">
	<meta name="referrer" content="no-referrer">
	<title>Z-GitHub | GitHub 资源加速</title>
	<script>
		try {
			const theme = localStorage.getItem('zgithub.theme');
			document.documentElement.dataset.theme = theme === 'dark' || theme === 'light' ? theme : 'dark';
		} catch {}
	</script>
	<style>
		:root {
			color-scheme: light;
			--page: #f5f6f8; --surface: #fff; --subtle: #eceef2; --ink: #191b20;
			--body: #4e545f; --muted: #606878; --line: #dfe2e8; --line-strong: #b4bac5;
			--accent: #be353b; --success: #147d46; --success-soft: #e8f6ee;
			--error: #b4232c; --code: #111317; --code-ink: #edf0f5;
			--primary: #be353b; --on-primary: #fff; --press: #a32931;
			--mono: ui-monospace, "SFMono-Regular", Consolas, "Liberation Mono", monospace;
			--field: #fafbfc; --shadow: 0 2px 4px -2px #1318260c, 0 12px 28px -14px #1318261a;
			--gutter: 24px; --corner: 12px; --control: 8px; --hit: 40px;
		}
		:root[data-theme="dark"] {
			color-scheme: dark;
			--page: #0b0c0f; --surface: #14161a; --subtle: #202329; --ink: #f4f4f6;
			--body: #c5c8d0; --muted: #969ca8; --line: #292d35; --line-strong: #505763;
			--accent: #ff747a; --success: #59d499; --success-soft: #132c23;
			--error: #ff9c9f; --code: #090b0e; --code-ink: #edf0f5;
			--primary: #ff747a; --on-primary: #250b10; --press: #ff8c91;
			--field: #0f1115; --shadow: 0 6px 20px -12px #0009, inset 0 1px 0 #ffffff06;
		}
		* { box-sizing: border-box; letter-spacing: 0; }
		[hidden] { display: none !important; }
		body { margin: 0; min-height: 100svh; display: flex; flex-direction: column; background: var(--page); color: var(--ink); font: 14px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif; }
		button, textarea { font: inherit; }
		button, a, summary { -webkit-tap-highlight-color: transparent; touch-action: manipulation; }
		button { cursor: pointer; }
		button:disabled { cursor: not-allowed; opacity: .45; }
		.button, .icon-button, .tab, .example-button { position: relative; isolation: isolate; transition: transform 120ms ease-out; }
		.button::before, .icon-button::before, .tab::before, .example-button::before { content: ""; position: absolute; inset: 0; z-index: -1; border-radius: inherit; background: var(--ink); opacity: 0; pointer-events: none; transition: opacity 120ms ease-out; }
		.button.primary::before { background: #000; }
		.button:active:not(:disabled), .icon-button:active:not(:disabled), .tab:active, .example-button:active { background-color: var(--subtle); }
		.button.primary:active:not(:disabled) { background-color: var(--press); border-color: var(--press); }
		.button:active:not(:disabled)::before, .icon-button:active:not(:disabled)::before, .tab:active::before, .example-button:active::before { opacity: .08; transition-duration: 160ms; }
		.button:active:not(:disabled):not(:focus-visible), .icon-button:active:not(:disabled):not(:focus-visible), .tab:active:not(:focus-visible), .example-button:active:not(:focus-visible) { transform: translateY(1px) scale(.98); transition-duration: 160ms; }
		.button:focus-visible, .icon-button:focus-visible, .tab:focus-visible, .example-button:focus-visible,
		.button:focus-visible::before, .icon-button:focus-visible::before, .tab:focus-visible::before, .example-button:focus-visible::before { transition: none; }
		a { color: inherit; text-decoration: none; text-underline-offset: 4px; }
		button:focus-visible, a:focus-visible, summary:focus-visible, [tabindex]:focus-visible { outline: 2px solid var(--accent); outline-offset: 4px; }
		::selection { background: var(--accent); color: var(--surface); }
		textarea { caret-color: var(--accent); scrollbar-color: var(--line-strong) var(--surface); }
		h1, h2, p { margin: 0; overflow-wrap: anywhere; }
		h1 { font-size: 1.625rem; line-height: 1.35; font-weight: 650; }
		h2 { font-size: 1.0625rem; line-height: 1.45; font-weight: 600; }
		.icon { flex: none; vertical-align: middle; width: 18px; height: 18px; }
		.wrap { width: 100%; max-width: 896px; padding-inline: max(32px, env(safe-area-inset-left)) max(32px, env(safe-area-inset-right)); margin-inline: auto; }
		.skip-link { position: fixed; top: 12px; left: 16px; z-index: 20; padding: 8px 16px; border-radius: 6px; background: var(--primary); color: var(--on-primary); transform: translateY(-200%); }
		.skip-link:focus { transform: translateY(0); }
		.topbar { border-bottom: 1px solid var(--line); }
		.topbar-inner, .intro, .section-head, .form-bottom, .output-actions, .code-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
		.topbar-inner { min-height: 72px; padding-block: 10px; }
		.brand { display: inline-flex; align-items: center; gap: 10px; min-height: 44px; font-size: 1.1875rem; font-weight: 650; overflow-wrap: anywhere; }
		.brand img { width: 32px; height: 32px; flex: none; }
		.icon-button, .button, .example-button, .tab, .text-link { display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: var(--hit); min-width: 0; max-width: 100%; border-radius: var(--control); color: var(--body); font-weight: 500; overflow-wrap: anywhere; }
		.icon-button, .button { background: var(--surface); border: 1px solid var(--line); }
		.icon-button { width: var(--hit); flex-shrink: 0; padding: 0; }
		.icon-button.flat { border-color: transparent; background: transparent; }
		.intro { margin-block: 48px 24px; gap: 20px; }
		.intro nav { max-width: 100%; }
		.tabs { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px; padding: 4px; border-radius: 11px; background: var(--subtle); }
		.tab { padding: 4px 16px; background: none; border: 1px solid transparent; color: var(--muted); }
		.tab[aria-selected="true"] { background: var(--surface); border-color: var(--line); color: var(--ink); font-weight: 600; box-shadow: 0 2px 4px -2px #0002; }
		.tab[aria-selected="true"] .icon { color: var(--accent); }
		main { padding-bottom: max(48px, env(safe-area-inset-bottom)); }
		.card { min-width: 0; padding: var(--gutter); border-radius: var(--corner); box-shadow: var(--shadow); background: var(--surface); }
		#startup { margin-top: 32px; color: var(--body); }
		#startup h1 { color: var(--ink); margin-bottom: 12px; }
		#startup p + p { margin-top: 8px; }
		.section-head { gap: 6px 16px; margin-bottom: 14px; }
		.field-label { font-size: 1rem; font-weight: 600; }
		.hint { color: var(--muted); font-size: .8125rem; }
		.input-shell { display: flex; align-items: flex-start; gap: 12px; padding: 14px 12px 14px 16px; border-radius: var(--control); border: 1px solid var(--line-strong); background: var(--field); }
		.input-shell:focus-within { outline: 2px solid var(--accent); outline-offset: 2px; }
		.input-shell[data-invalid] { border-color: var(--error); }
		.input-shell > .icon { color: var(--muted); margin-top: 4px; }
		#source { display: block; resize: vertical; width: 100%; min-width: 0; min-height: 88px; max-height: 240px; padding: 0; border: 0; outline: none; background: transparent; color: var(--ink); font: .9375rem/1.7 var(--mono); overflow-wrap: anywhere; }
		#source::placeholder { color: var(--muted); opacity: 1; }
		.input-tools { display: flex; gap: 8px; flex-direction: column; }
		.input-tools .icon-button { color: var(--muted); }
		.examples, .example-options { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
		.examples { margin-top: 16px; gap: 8px 14px; }
		.examples-label { color: var(--muted); font-size: .8125rem; }
		.example-button { border: 1px solid var(--line); background: var(--surface); padding: 4px 12px; font-size: .8125rem; }
		.example-button .icon { width: 16px; height: 16px; color: var(--muted); }
		.form-bottom { border-top: 1px solid var(--line); margin-top: 20px; padding-top: 20px; }
		.feedback { flex: 1 1 200px; min-width: 0; }
		.validation { display: flex; align-items: flex-start; gap: 6px; font-size: .8125rem; color: var(--muted); min-width: 0; }
		.validation .icon { width: 16px; height: 16px; margin-top: 2px; }
		[data-state="valid"] { color: var(--success); }
		[data-state="error"] { color: var(--error); }
		#paste-status, #notice { font-size: .8125rem; overflow-wrap: anywhere; pointer-events: none; }
		#paste-status:not(:empty) { margin-top: 10px; }
		#notice { flex: 1 1 0; min-width: 0; color: #a1e7c5; font-family: system-ui, sans-serif; text-align: end; }
		#notice:empty { display: none; }
		#notice[data-state="error"] { order: 1; flex-basis: 100%; color: #ffb5b5; text-align: start; }
		#switch-confirm { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 14px 0; color: var(--body); }
		#switch-confirm p { flex: 1 1 220px; }
		.button { min-height: 44px; padding: 8px 16px; color: var(--ink); border-color: var(--line-strong); }
		.button.primary { color: var(--on-primary); border-color: var(--primary); background: var(--primary); }
		.button, .example-button, .icon-button:not(.flat) { background-image: linear-gradient(180deg, #ffffff09, #ffffff00); box-shadow: inset 0 1px 0 #ffffff12; }
		.button.primary { background-image: linear-gradient(180deg, #ffffff18, #ffffff00); box-shadow: inset 0 1px 0 #ffffff30, inset 0 -1px 0 #00000012; }
		#generate { min-width: min(100%, 156px); }
		.text-link { min-height: 44px; border: none; background: transparent; padding: 0; text-decoration: underline; }
		.text-link .icon { width: 16px; height: 16px; }
		.output-section { margin-top: 24px; padding-bottom: 0; scroll-margin-block: 16px; }
		.resource { display: flex; gap: 12px; align-items: flex-start; margin-bottom: 18px; }
		#resource-icon { margin-top: 2px; color: var(--muted); }
		.resource-text { flex: 1; min-width: 0; overflow-wrap: anywhere; }
		.resource-name { font: 600 .9375rem/1.5 var(--mono); overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
		.resource-meta { margin-top: 2px; font-size: .8125rem; color: var(--muted); }
		.status-tag { display: inline-flex; gap: 4px; align-items: center; border-radius: 6px; padding: 3px 9px; color: var(--success); background: var(--success-soft); font-size: .75rem; font-weight: 500; }
		.status-tag .icon { width: 14px; height: 14px; }
		.code-box { border-radius: var(--control); background: var(--code); color: var(--code-ink); }
		.code-bar { padding: 8px 8px 0 16px; color: #b6bfcd; font: .75rem/1.5 var(--mono); }
		.code-bar .icon-button { color: #edf0f5; background: #1c2028; border-color: #353b47; width: auto; min-width: var(--hit); padding: 0 10px; font: 500 .8125rem/1.5 system-ui, sans-serif; }
		.code-bar .icon-button:focus-visible { outline-color: #ff9296; }
		.code-bar .icon-button:active:not(:disabled) { color: white; background: #404757; }
		.icon-button[aria-busy="true"] { opacity: .8; cursor: progress; }
		#output { display: block; margin: 0; padding: 12px 16px 18px; max-height: 240px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; font: .875rem/1.75 var(--mono); user-select: all; scrollbar-color: #7c8492 var(--code); }
		#output:focus-visible { outline-color: #ff9296; outline-offset: -3px; }
		.code-box ::selection { background: #8bb9ff; color: #101113; }
		.output-actions { margin-top: 16px; }
		.disclosure { margin-top: 20px; border-top: 1px solid var(--line); }
		.disclosure-summary { list-style: none; min-height: 56px; display: flex; align-items: center; gap: 10px; cursor: pointer; color: var(--body); font-size: 13px; }
		.disclosure-summary::-webkit-details-marker { display: none; }
		.disclosure-summary > .icon { width: 17px; height: 17px; color: var(--muted); }
		.disclosure-summary > .icon:last-child { margin-left: auto; transition: transform 160ms ease-out; }
		.disclosure[open] > .disclosure-summary > .icon:last-child { transform: rotate(90deg); }
		.disclosure-body { padding-bottom: 16px; }
		.detail-list { margin: 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px 24px; }
		.detail-wide { grid-column: 1 / -1; }
		.detail-list dt { font-size: .75rem; color: var(--muted); margin-bottom: 4px; }
		.detail-list dd { margin: 0; color: var(--body); font: .8125rem/1.6 var(--mono); overflow-wrap: anywhere; }
		#detail-path { max-height: 105px; overflow: auto; scrollbar-color: var(--line-strong) var(--surface); }
		.route-detail { display: flex; gap: 10px; color: var(--body); margin-top: 18px; font-size: .8125rem; }
		.route-detail .icon { color: var(--accent); margin-top: 2px; }
		.route-detail small { display: block; color: var(--muted); font-size: .75rem; }
		.theme-wipe { position: fixed; z-index: 2; pointer-events: none; border-radius: 50%; opacity: .2; }
		html[data-theme-switching] *, html[data-theme-switching] *::before, html[data-theme-switching] *::after { transition: none !important; }
		::view-transition-old(root), ::view-transition-new(root) { animation: none; mix-blend-mode: normal; }
		::view-transition { pointer-events: none; }
		html[data-theme-to="dark"]::view-transition-new(root) { z-index: 2; animation: vt-reveal 520ms ease-out both; }
		html[data-theme-to="dark"]::view-transition-old(root) { z-index: 1; }
		html[data-theme-to="light"]::view-transition-old(root) { z-index: 2; animation: vt-shrink 520ms ease-out both; }
		html[data-theme-to="light"]::view-transition-new(root) { z-index: 1; }
		@keyframes vt-reveal { from { clip-path: circle(0 at var(--vt-x) var(--vt-y)); } to { clip-path: circle(var(--vt-r) at var(--vt-x) var(--vt-y)); } }
		@keyframes vt-shrink { from { clip-path: circle(var(--vt-r) at var(--vt-x) var(--vt-y)); } to { clip-path: circle(0 at var(--vt-x) var(--vt-y)); } }
		@media (hover: hover) and (pointer: fine) {
			.icon-button:hover:not(:disabled) { background-color: var(--subtle); border-color: var(--line-strong); color: var(--ink); }
			.code-bar .icon-button:hover:not(:disabled):not(:active) { background: #2c3038; color: var(--code-ink); }
			.button:hover:not(:disabled) { background-color: var(--subtle); }
			.button.primary:hover:not(:disabled) { background-color: var(--press); border-color: var(--press); }
			.button:hover:not(:disabled)::before, .icon-button:hover:not(:disabled)::before, .tab:hover::before, .example-button:hover::before { opacity: .04; }
			.button:active:not(:disabled)::before, .icon-button:active:not(:disabled)::before, .tab:active::before, .example-button:active::before { opacity: .08; }
			a:not(.button):hover { color: var(--accent); text-decoration: underline; }
			.tab:hover, .disclosure-summary:hover { color: var(--ink); }
			.example-button:hover { border-color: var(--line-strong); color: var(--ink); }
			.text-link:hover { color: var(--accent); }
		}
		@media (max-width: 760px), (any-pointer: coarse) {
			:root { --hit: 44px; }
			#source { font-size: 1rem; }
		}
		@media (max-width: 760px) {
			.wrap { padding-inline: max(20px, env(safe-area-inset-left)) max(20px, env(safe-area-inset-right)); }
			.topbar-inner { min-height: 64px; }
			.intro { margin-block: 28px 18px; gap: 16px; }
			.intro nav { width: 100%; }
			.tab { padding-inline: 8px; }
			.examples { align-items: flex-start; flex-wrap: nowrap; }
			.examples-label { min-height: 44px; display: flex; align-items: center; flex-shrink: 0; }
		}
		@media (max-width: 540px) {
			:root { --gutter: 16px; }
			.wrap { padding-inline: max(16px, env(safe-area-inset-left)) max(16px, env(safe-area-inset-right)); }
			h1 { font-size: 1.375rem; }
			.input-shell { padding: 12px; flex-direction: column; gap: 4px; }
			.input-shell > .icon { display: none; }
			.input-tools { align-self: flex-end; flex-direction: row; }
			.examples { flex-wrap: wrap; }
			.examples-label { min-height: 0; }
			.example-options { flex: 1 1 100%; }
			.example-button { padding-inline: 9px; gap: 6px; }
			.form-bottom, .output-actions { flex-direction: column; align-items: stretch; }
			.form-bottom { margin-top: 16px; padding-top: 16px; }
			.feedback { flex: none; }
			.feedback:has([data-state="empty"]) { display: none; }
			#generate { width: 100%; }
			.detail-list { grid-template-columns: minmax(0, 1fr); }
			.output-section { margin-top: 16px; }
		}
		@media (max-width: 420px) {
			.example-button .icon, .tab .icon { display: none; }
			.example-button { flex: auto; }
			#notice { order: 1; flex-basis: 100%; text-align: start; }
			#notice:empty { display: block; min-height: 1.5em; }
		}
		@media (max-height: 500px) and (orientation: landscape) {
			.intro { margin-block: 16px; }
			#source, #output { max-height: 40svh; }
		}
		@media (prefers-reduced-motion: reduce) {
			*, *::before, *::after, ::view-transition-old(root), ::view-transition-new(root) { animation: none !important; transition: none !important; }
			.button:active, .icon-button:active, .tab:active, .example-button:active { transform: none !important; }
		}
	</style>
</head>
<body>
	<a class="skip-link" href="#main" id="skip-main">跳到主要内容</a>
	<header class="topbar">
		<div class="wrap topbar-inner">
			<a class="brand" href="${PREFIX}" aria-label="Z-GitHub 首页">
				<img id="brand-image" width="32" height="32" alt="" src="${PREFIX}favicon.ico">
				<span>Z-GitHub</span>
			</a>
			<button class="icon-button" id="theme" type="button" title="切换到浅色" aria-label="切换到浅色" hidden>${icon('sun')}</button>
		</div>
	</header>
	<main class="wrap" id="main" tabindex="-1">
		<section id="startup" class="card">
			<h1>GitHub 资源加速</h1>
			<p>生成工具需要 JavaScript。若工具未显示，请启用脚本后刷新页面。</p>
			<p>也可以在当前实例首页地址后追加完整的公开文件链接，直接打开资源。</p>
		</section>
		<div id="workspace" hidden>
			<div class="intro">
				<h1>GitHub 资源加速</h1>
				<nav aria-label="加速工具">
					<div class="tabs" role="tablist" aria-label="资源类型">
						<button class="tab" id="tab-file" role="tab" aria-selected="true" aria-controls="panel-work" data-mode="file" type="button">${icon('link')}文件加速</button>
						<button class="tab" id="tab-clone" role="tab" aria-selected="false" aria-controls="panel-work" tabindex="-1" data-mode="clone" type="button">${icon('terminal')}Git Clone</button>
					</div>
				</nav>
			</div>
			<div class="workarea">
				<section id="panel-work" role="tabpanel" aria-labelledby="tab-file">
					<div id="switch-confirm" role="group" aria-labelledby="switch-warning" hidden>
						<p id="switch-warning">当前链接尚未通过校验。切换模式会清空这段输入。</p>
						<button class="button" id="keep-editing" type="button">继续编辑</button>
						<button class="button" id="discard" type="button">清空并切换</button>
					</div>
					<form class="card" id="source-form" novalidate>
						<div class="section-head">
							<label class="field-label" for="source" id="source-label">源文件链接</label>
							<p class="hint" id="source-hint">输入仓库首页可生成默认分支 ZIP</p>
						</div>
						<div class="input-shell" id="input-shell">
							${icon('link')}
							<textarea id="source" name="q" inputmode="url" rows="3" autocomplete="off" autocapitalize="off" spellcheck="false" required aria-describedby="source-hint validation paste-status" placeholder="https://github.com/owner/repo/releases/download/…"></textarea>
							<div class="input-tools">
								<button class="icon-button flat" id="paste" type="button" aria-label="粘贴链接" title="粘贴链接">${icon('paste')}</button>
								<button class="icon-button flat" id="clear" type="button" aria-label="清空输入" title="清空输入" disabled>${icon('x')}</button>
							</div>
						</div>
						<p role="status" id="paste-status" aria-live="polite"></p>
						<div class="examples" role="group" aria-label="示例链接">
							<span class="examples-label">填入示例</span>
							<div class="example-options" id="examples"></div>
						</div>
						<div class="form-bottom">
							<div class="feedback"><p class="validation" id="validation" role="status" aria-live="polite" data-state="empty"></p></div>
							<button class="button primary" id="generate" type="submit"><span id="generate-label">生成加速链接</span>${icon('arrow')}</button>
							<button type="button" class="text-link" id="jump-result" hidden>跳到结果</button>
						</div>
					</form>
					<section class="card output-section" id="output-section" aria-labelledby="output-heading" hidden>
						<div class="section-head">
							<h2 id="output-heading">加速结果</h2>
							<span class="status-tag">${icon('check')}已生成</span>
						</div>
						<div id="result">
							<div class="resource">
								<span id="resource-icon"></span>
								<div class="resource-text"><p class="resource-name" id="resource-name"></p><p class="resource-meta" id="resource-meta"></p></div>
							</div>
							<div class="code-box">
								<div class="code-bar">
									<span id="code-label" translate="no">PROXY URL</span>
									<p id="notice" role="status" aria-live="polite"></p>
									<button class="icon-button" id="copy" type="button" title="复制加速链接" aria-label="复制加速链接">${icon('copy')}复制</button>
								</div>
								<code id="output" tabindex="0" translate="no" aria-labelledby="output-heading"></code>
							</div>
							<div class="output-actions" id="output-actions">
								<span class="hint">将在新标签页打开</span>
								<a id="download" class="button" target="_blank" rel="noopener noreferrer"><span id="download-icon"></span><span id="download-label">下载文件</span></a>
							</div>
						</div>
						<details class="disclosure" id="resource-disclosure">
							<summary class="disclosure-summary">${icon('info')}资源详情${icon('chevron')}</summary>
							<div class="disclosure-body">
								<dl class="detail-list">
									<div><dt>来源</dt><dd id="detail-host"></dd></div>
									<div><dt>仓库 / Gist</dt><dd id="detail-repo"></dd></div>
									<div><dt>资源类型</dt><dd id="detail-type"></dd></div>
									<div><dt>实例地址</dt><dd id="detail-instance"></dd></div>
									<div class="detail-wide" id="full-name-row" hidden><dt>完整资源名</dt><dd id="full-name"></dd></div>
									<div class="detail-wide"><dt id="path-label">资源路径</dt><dd id="detail-path" tabindex="0" aria-labelledby="path-label"></dd></div>
								</dl>
								<div class="route-detail">${icon('info')}<div><p id="route-policy"></p><small id="route-note"></small></div></div>
								<a id="original" class="text-link" target="_blank" rel="noopener noreferrer" aria-label="原始资源，在新标签页打开">原始资源${icon('external')}</a>
							</div>
						</details>
					</section>
				</section>
			</div>
		</div>
	</main>
	<!-- Lucide icons 0.468.0, ISC License.
	Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2022 as part of Feather (MIT). All other copyright (c) for Lucide are held by Lucide Contributors 2022.
	Permission to use, copy, modify, and/or distribute this software for any
	purpose with or without fee is hereby granted, provided that the above
	copyright notice and this permission notice appear in all copies.
	THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
	WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
	merchantability AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
	ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
	WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
	ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
	OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
	-->
	<script>
		'use strict';
		const PREFIX = ${json(PREFIX)};
		const USE_JSDELIVR = ${json(Boolean(Config.jsdelivr))};
		const RULES = ${json(fileRules.map(([id, label, pattern]) => [id, label, pattern.source]))};
		const FILE_PATTERNS = RULES.map(([, , source]) => new RegExp(source, 'i'));
		const CDN_PATH = new RegExp(${json(cdnPath.source)}, 'i');
		const ICONS = ${json(dynamicIcons)};
		const EXAMPLES = {
			file: [
				{ label: '项目文件', url: 'https://github.com/microsoft/vscode/blob/main/README.md', icon: 'file' },
				{ label: '源码 ZIP', url: 'https://github.com/microsoft/vscode', icon: 'package' },
				{ label: 'Raw 文件', url: 'https://raw.githubusercontent.com/microsoft/vscode/main/README.md', icon: 'link' },
			],
			clone: [
				{ label: 'HTTPS', url: 'https://github.com/microsoft/vscode.git', icon: 'link' },
				{ label: 'SSH', url: 'git@github.com:microsoft/vscode.git', icon: 'terminal' },
			],
		};
		const $ = id => document.getElementById(id);
		const icon = name => ${json(svgStart)} + ICONS[name] + '</svg>';
		const base = location.origin + PREFIX;
		const source = $('source');
		const drafts = { file: '', clone: '' };
		let mode;
		let requestedMode;
		let revision = 0;
		let result = '';
		let noticeTimer;
		const reducedMotion = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: true };

		function validate(value, kind = mode) {
			let raw = value.trim();
			if (!raw) return { error: '请填写源链接', empty: true };
			if (raw.length > 8192) return { error: '链接过长，最多 8192 个字符' };
			if (/\s/.test(raw)) return { error: '链接包含空格或换行，请检查完整地址' };
			if (kind === 'clone') {
				const ssh = raw.match(/^git@github\.com:([^?#]+)$/i) || raw.match(/^ssh:\/\/git@github\.com\/([^?#]+)$/i);
				if (ssh) raw = 'https://github.com/' + ssh[1];
			}
			let url;
			try { url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : 'https://' + raw); }
			catch { return { error: '无法识别链接，请检查地址' }; }
			if (!['https:', 'http:'].includes(url.protocol)) return { error: '仅支持 HTTP 或 HTTPS 链接' };
			if (url.username || url.password || [...url.searchParams.keys()].some(key => /token|auth|password|secret|signature|credential|(?:^|[-_])sig(?:$|[-_])|(?:^|[-_])key(?:$|[-_])|^x-amz-|^x-goog-/i.test(key)) ||
				/token|auth|password|secret|credential/i.test(url.hash)) return { error: '链接含账号、Token 或签名，请改用公开资源链接' };
			if (url.port || !['github.com', 'raw.githubusercontent.com', 'raw.github.com', 'gist.githubusercontent.com', 'gist.github.com'].includes(url.hostname)) return { error: '来源不受支持，请使用 GitHub 或 Gist 链接' };
			url.hash = '';
			const parts = url.pathname.split('/').filter(Boolean);
			const repository = url.hostname === 'github.com' && !url.search && /^\/[a-z0-9][a-z0-9-]*\/[a-z0-9_.-]+\/?$/i.test(url.pathname);
			if (kind === 'clone' || repository) {
				if (!repository) return { error: '请使用仓库根地址，例如 github.com/owner/repo' };
				const repo = parts[1].replace(/\.git$/i, '');
				if (!repo || ['.', '..'].includes(repo)) return { error: '仓库名称无效，请检查地址' };
				if (kind === 'clone') {
					url.protocol = 'https:';
					url.pathname = '/' + parts[0] + '/' + repo + '.git';
					return { url, name: repo, repo: parts[0] + '/' + repo, type: 'Git Clone', path: repo + '.git', icon: 'terminal' };
				}
				url.pathname = '/' + parts[0] + '/' + repo + '/archive/HEAD.zip';
				return { url, name: repo + '-HEAD.zip', repo: parts[0] + '/' + repo, type: '默认分支源码', path: 'archive/HEAD.zip', icon: 'package' };
			}
			const index = FILE_PATTERNS.findIndex(pattern => pattern.test(url.origin + url.pathname));
			if (index < 0) {
				if (['raw', 'blob'].includes(parts[2]) || url.hostname.startsWith('raw.')) {
					return { error: '请补全版本和文件路径，例如 blob/main/README.md' };
				}
				if (parts[2] === 'archive') return { error: '请补全源码归档名，例如 archive/HEAD.zip' };
				if (parts[2]?.toLowerCase() === 'releases') {
					if (['tag', 'expanded_assets'].includes(parts[3]?.toLowerCase())) {
						return { error: '请补全 Release 版本标签，例如 releases/tag/v1.0.0' };
					}
					return { error: '请补全 Release 版本和文件名，或使用发布页面链接' };
				}
				return { error: '不支持此资源路径，请选择项目文件、Release、源码归档或 Gist 链接' };
			}
			const [id, type] = RULES[index];
			const browse = ['tags', 'releasePage', 'gistPage'].includes(id);
			const cdn = USE_JSDELIVR && id === 'project' && CDN_PATH.test(url.pathname);
			const original = url.href;
			if (cdn && parts[2] === 'raw') {
				parts[2] = 'blob';
				url.pathname = '/' + parts.join('/');
			}
			let name = parts.at(-1);
			try { name = decodeURIComponent(name); } catch {}
			const icon = browse ? 'external' : ['archive', 'asset'].includes(id) ? 'package' : 'file';
			return { url, original, name, repo: parts.slice(0, 2).join('/'), type, path: parts.slice(2).join('/') || '/', icon, cdn, browse };
		}

		function setValidation(info, submitted = false) {
			const invalid = Boolean(info.error && (!info.empty || submitted));
			const state = invalid ? 'error' : info.empty ? 'empty' : 'valid';
			const message = invalid ? info.error : info.empty ? '按 Enter 生成，Shift + Enter 换行' : info.type + ' · 格式有效';
			const validation = $('validation');
			if (validation.dataset.state === state && validation.textContent === message) return;
			$('input-shell').toggleAttribute('data-invalid', invalid);
			source.setAttribute('aria-invalid', String(invalid));
			validation.dataset.state = state;
			const text = document.createElement('span');
			text.textContent = message;
			if (state === 'empty') { validation.replaceChildren(text); return; }
			const mark = document.createElement('span');
			mark.innerHTML = icon(invalid ? 'alert' : 'check');
			validation.replaceChildren(mark, text);
		}

		function setDetails(info) {
			$('full-name').textContent = info.name;
			$('detail-host').textContent = info.url.hostname;
			$('detail-repo').textContent = info.repo;
			$('detail-type').textContent = info.type;
			$('detail-path').textContent = info.path;
			$('route-policy').textContent = info.cdn ? 'jsDelivr 文件镜像' : 'Cloudflare 代理路由';
			$('route-note').textContent = info.cdn ? '打开链接时将跳转至 jsDelivr' : '当前资源由本实例转发';
		}

		function feedback(id, message = '', state = '') {
			const node = $(id);
			node.dataset.state = state;
			node.textContent = message;
		}

		function notify(message) {
			clearTimeout(noticeTimer);
			feedback('notice', message, 'valid');
			noticeTimer = setTimeout(() => feedback('notice'), 3000);
		}

		function invalidate() {
			revision++;
			// 立即释放旧操作的按钮，迟到的回调只处理自己的版本。
			busy($('copy'), false);
			busy($('paste'), false);
			clearTimeout(noticeTimer);
			feedback('notice');
			feedback('paste-status');
			requestedMode = null;
			$('switch-confirm').hidden = true;
		}

		function resetResult() {
			$('output-section').hidden = true;
			$('jump-result').hidden = true;
			if (!result) return;
			result = '';
			$('resource-disclosure').open = false;
			$('output').textContent = '';
			$('download').removeAttribute('href');
			$('original').removeAttribute('href');
		}

		function changed() {
			invalidate();
			resetResult();
			$('clear').disabled = !source.value;
			setValidation(validate(source.value));
		}

		function renderExamples() {
			$('examples').replaceChildren();
			for (const example of EXAMPLES[mode]) {
				const button = document.createElement('button');
				button.type = 'button'; button.className = 'example-button';
				button.innerHTML = icon(example.icon) + '<span>' + example.label + '</span>';
				const label = '填入' + example.label + '示例';
				button.setAttribute('aria-label', label); button.title = label;
				button.addEventListener('click', () => { source.value = example.url; changed(); source.focus(); });
				$('examples').append(button);
			}
		}

		function writeMode(next) {
			try { history.replaceState(null, '', '#' + next); } catch {}
		}

		function selectMode(next, updateRoute = true, discard = false) {
			if (!['file', 'clone'].includes(next)) return;
			if (next === mode) {
				requestedMode = null;
				$('switch-confirm').hidden = true;
				return;
			}
			if (mode) {
				const current = validate(source.value);
				if (current.error && !current.empty && !discard) {
					invalidate();
					requestedMode = next;
					if (!updateRoute) writeMode(mode);
					$('switch-confirm').hidden = false;
					$('keep-editing').focus();
					return;
				}
				drafts[mode] = current.error ? '' : source.value;
			}
			mode = next;
			if (updateRoute) writeMode(mode);
			document.title = (mode === 'clone' ? 'Git Clone' : 'GitHub 资源加速') + ' · Z-GitHub';
			$('source-hint').textContent = mode === 'clone' ? '支持 HTTPS 和 SSH 地址，统一生成 HTTPS 命令' : '输入仓库首页可生成默认分支 ZIP';
			for (const tab of tabs) {
				const selected = tab.dataset.mode === mode;
				tab.setAttribute('aria-selected', String(selected));
				tab.tabIndex = selected ? 0 : -1;
			}
			$('panel-work').setAttribute('aria-labelledby', 'tab-' + mode);
			source.value = drafts[mode];
			$('source-label').textContent = mode === 'clone' ? '仓库链接' : '源文件链接';
			source.placeholder = mode === 'clone' ? 'https://github.com/owner/repo' : 'https://github.com/owner/repo/releases/download/…';
			$('generate-label').textContent = mode === 'clone' ? '生成克隆命令' : '生成加速链接';
			$('output-heading').textContent = mode === 'clone' ? '克隆命令' : '加速结果';
			$('copy').setAttribute('aria-label', mode === 'clone' ? '复制克隆命令' : '复制加速链接');
			$('copy').title = mode === 'clone' ? '复制克隆命令' : '复制加速链接';
			renderExamples();
			changed();
		}

		function revealResult() {
			const pending = revision;
			window.requestAnimationFrame?.(() => {
				if (pending !== revision || !result) return;
				// 只需容纳复制按钮和首行，长结果在代码区内滚动。
				const output = $('output');
				const rect = output.getBoundingClientRect();
				const style = window.getComputedStyle(output);
				const start = $('copy').getBoundingClientRect().top;
				const end = Math.min(rect.bottom, rect.top + parseFloat(style.paddingTop) + parseFloat(style.lineHeight));
				const view = window.visualViewport;
				const top = view?.offsetTop || 0;
				const height = view?.height || window.innerHeight;
				const bottom = top + height;
				if (start >= top && end <= bottom) return;
				// 极短视口优先露出首行，其余情况只补足被遮挡的距离和少量留白。
				const space = height - (end - start);
				const gap = Math.min(12, Math.max(0, space / 2));
				const delta = space < 0 || end > bottom ? end - bottom + gap : start - top - gap;
				if (delta) window.scrollBy({ top: delta, behavior: reducedMotion.matches ? 'instant' : 'smooth' });
			});
		}

		function generate() {
			invalidate();
			const info = validate(source.value);
			setValidation(info, true);
			if (info.error) { resetResult(); source.focus(); return; }
			const proxyUrl = base + info.url.href;
			const clone = mode === 'clone';
			result = clone ? 'git clone ' + proxyUrl : proxyUrl;
			$('output').textContent = result;
			$('resource-name').textContent = info.name;
			$('resource-name').title = info.name;
			$('resource-meta').textContent = info.repo + ' · ' + info.type;
			$('resource-icon').innerHTML = icon(info.icon);
			$('code-label').textContent = clone ? 'GIT CLONE' : 'PROXY URL';
			$('original').href = clone ? 'https://github.com/' + info.repo : info.original || info.url.href;
			$('output-actions').hidden = clone;
			if (!clone) {
				$('download').href = proxyUrl;
				$('download-label').textContent = info.browse ? '打开资源' : '下载文件';
				$('download-icon').innerHTML = icon(info.browse ? 'external' : 'download');
			}
			setDetails(info);
			$('output-section').hidden = false;
			$('output').scrollTop = 0;
			$('jump-result').hidden = false;
			notify(clone ? '克隆命令已生成' : '加速链接已生成');
			revealResult();
		}

		function busy(button, pending) {
			if (button.disabled === pending) return;
			button.disabled = pending;
			button.setAttribute('aria-busy', String(pending));
		}

		async function copyResult() {
			const button = $('copy');
			if (!result || button.disabled) return;
			const pending = revision;
			clearTimeout(noticeTimer);
			busy(button, true);
			feedback('notice', '正在复制…');
			try {
				await navigator.clipboard.writeText(result);
				if (pending === revision) notify('已复制');
			} catch {
				if (pending === revision) feedback('notice', '无法自动复制，请选中下方结果后手动复制。', 'error');
			} finally {
				if (pending === revision) busy(button, false);
			}
		}

		async function pasteSource() {
			const button = $('paste');
			if (button.disabled) return;
			invalidate();
			const pending = revision;
			busy(button, true);
			feedback('paste-status', '正在读取剪贴板…');
			try {
				const text = await navigator.clipboard.readText();
				if (pending !== revision) return;
				if (!text.trim()) {
					feedback('paste-status', '剪贴板没有文字，已保留原输入。', 'error');
				} else {
					source.value = text;
					changed();
				}
				source.focus();
			} catch {
				if (pending !== revision) return;
				feedback('paste-status', '无法读取剪贴板，请直接粘贴到输入框。', 'error');
				source.focus();
			} finally {
				if (pending === revision) busy(button, false);
			}
		}

		$('source-form').addEventListener('submit', event => { event.preventDefault(); generate(); });
		source.addEventListener('input', changed);
		source.addEventListener('keydown', event => {
			if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) { event.preventDefault(); generate(); }
		});
		$('clear').addEventListener('click', () => { source.value = ''; changed(); source.focus(); });
		$('paste').addEventListener('click', pasteSource);
		$('copy').addEventListener('click', copyResult);
		$('skip-main').addEventListener('click', event => { event.preventDefault(); $('main').focus(); });
		$('jump-result').addEventListener('click', () => $('output').focus());
		function updateDetailLayout() {
			if (!$('resource-disclosure').open) return;
			const path = $('detail-path');
			const name = $('resource-name');
			$('full-name-row').hidden = name.scrollHeight <= name.clientHeight;
			path.tabIndex = path.scrollHeight > path.clientHeight ? 0 : -1;
		}
		$('resource-disclosure').addEventListener('toggle', updateDetailLayout);
		window.addEventListener('resize', updateDetailLayout);
		$('keep-editing').addEventListener('click', () => { selectMode(mode); source.focus(); });
		$('discard').addEventListener('click', () => {
			selectMode(requestedMode, true, true);
			$('tab-' + mode).focus();
		});
		const tabs = [...document.querySelectorAll('[role="tab"]')];
		for (const tab of tabs) {
			tab.addEventListener('click', () => selectMode(tab.dataset.mode));
			tab.addEventListener('keydown', event => {
				const index = tabs.indexOf(tab);
				const next = event.key === 'ArrowRight' ? (index + 1) % tabs.length : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1;
				if (next === -1) return;
				event.preventDefault();
				tabs[next].focus();
				selectMode(tabs[next].dataset.mode);
			});
		}
		window.addEventListener('hashchange', () => {
			const next = location.hash.slice(1);
			if (['file', 'clone'].includes(next)) selectMode(next, false);
		});

		$('detail-instance').textContent = base;
		const initialView = location.hash.slice(1);
		selectMode(initialView === 'clone' ? 'clone' : 'file');
		$('workspace').hidden = false;
		$('startup').hidden = true;

		const html = document.documentElement;
		let themeIntent = html.dataset.theme;
		let themeVersion = 0;
		let themeQueue = Promise.resolve();
		let activeTransition = null;
		let activeWipe = null;

		function setTheme(theme, persist = true) {
			html.dataset.theme = theme;
			const dark = theme === 'dark';
			$('theme').innerHTML = icon(dark ? 'sun' : 'moon');
			const label = dark ? '切换到浅色' : '切换到深色';
			$('theme').setAttribute('aria-label', label); $('theme').title = label;
			document.querySelector('meta[name="theme-color"]').content = dark ? '#0b0c0f' : '#f5f6f8';
			if (persist) { try { localStorage.setItem('zgithub.theme', theme); } catch {} }
		}

		async function transitionTheme(theme, point) {
			if (html.dataset.theme === theme) return;
			if (reducedMotion.matches || document.visibilityState === 'hidden') { setTheme(theme); return; }
			const radius = Math.hypot(Math.max(point.x, innerWidth - point.x), Math.max(point.y, innerHeight - point.y)) + 10;
			html.style.setProperty('--vt-x', point.x + 'px');
			html.style.setProperty('--vt-y', point.y + 'px');
			html.style.setProperty('--vt-r', radius + 'px');
			html.dataset.themeTo = theme;
			html.dataset.themeSwitching = '';
			let wipe;
			try {
				if (typeof document.startViewTransition === 'function') {
					activeTransition = document.startViewTransition(() => setTheme(theme));
					await activeTransition.finished;
				} else if (typeof Element.prototype.animate === 'function') {
					wipe = document.createElement('div'); wipe.className = 'theme-wipe';
					Object.assign(wipe.style, { width: radius * 2 + 'px', height: radius * 2 + 'px', left: point.x - radius + 'px', top: point.y - radius + 'px', background: '#0b0c0f' });
					document.body.append(wipe);
					if (theme === 'light') setTheme(theme);
					activeWipe = wipe.animate([{ transform: theme === 'dark' ? 'scale(0)' : 'scale(1)' }, { transform: theme === 'dark' ? 'scale(1)' : 'scale(0)' }], { duration: 520, easing: 'ease-out', fill: 'both' });
					await activeWipe.finished;
					setTheme(theme);
				} else setTheme(theme);
			} catch { setTheme(theme); }
			finally {
				wipe?.remove(); activeTransition = null; activeWipe = null;
				await new Promise(resolve => setTimeout(resolve, 50));
				delete html.dataset.themeSwitching; delete html.dataset.themeTo;
			}
		}

		$('theme').addEventListener('click', event => {
			themeIntent = themeIntent === 'dark' ? 'light' : 'dark';
			const version = ++themeVersion;
			const rect = $('theme').getBoundingClientRect();
			const point = event.detail === 0 ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : { x: event.clientX, y: event.clientY };
			activeTransition?.skipTransition(); activeWipe?.finish();
			themeQueue = themeQueue.then(() => version === themeVersion ? transitionTheme(themeIntent, point) : undefined);
		});
		function interruptMotion() {
			if (reducedMotion.matches || document.visibilityState === 'hidden') {
				activeTransition?.skipTransition(); activeWipe?.finish();
			}
		}
		reducedMotion.addEventListener?.('change', interruptMotion);
		document.addEventListener('visibilitychange', interruptMotion);
		setTheme(html.dataset.theme, false);
		$('theme').hidden = false;
	</script>
</body>
</html>`;
}

// 页面不含请求数据，实例地址、主题与草稿均由客户端处理。
const homeHTML = githubInterface()
