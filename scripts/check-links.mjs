#!/usr/bin/env node
/**
 * Checks every address of the docs site: the links inside the built site, and each address of
 * the site that the repository ships or prints.
 *
 * It reads the built site in apps/site/dist. An address is dead when its page or file is not in
 * the build, or when its `#fragment` is no id of the page.
 *
 * It reads addresses from these places:
 *
 * - The built site: each page, each Markdown twin, llms.txt, llms-full.txt, the sitemap,
 *   robots.txt and the web manifest.
 * - The source of the package: errors, console warnings and the performance rules.
 * - The source of each released version, read from the git tags. A released version prints its
 *   addresses for as long as a game uses it. So a page or a heading that such an address names
 *   must stay, also after the source of today dropped the address. A checkout without tags
 *   skips this part and says so.
 * - KEPT: addresses that no file holds and that must resolve all the same.
 * - The Markdown of the repository: the READMEs, AGENTS.md, SECURITY.md, the design documents,
 *   the changelog and the guides for coding agents.
 *
 * In a Markdown file it also checks each relative link, each heading that a link names and each
 * link to a file of this repository on GitHub.
 *
 * An address of another site is external. The script lists the external addresses and does not
 * fetch them. `--external` fetches each one. Then an address is dead when its server answers
 * 404 or 410, or when no server answers.
 *
 * The script prints the file, the line and the address of each dead one, and exits with 1. For
 * an address in a built page it also names the source file of the site that holds the address.
 *
 * usage: pnpm site:build && node scripts/check-links.mjs [--external] [--quiet]
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, posix, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = join(root, 'apps/site/dist');
const pkgDir = join(root, 'packages/pixi-marrow');
const external = process.argv.includes('--external');
const quiet = process.argv.includes('--quiet');

/** Folders and files of the repository whose Markdown is checked. A folder is read with its subfolders. */
const MARKDOWN = [
    'README.md',
    'AGENTS.md',
    'CLAUDE.md',
    'SECURITY.md',
    'CONTRIBUTING.md',
    'docs',
    '.github',
    'apps/site/DEPLOY.md',
    'packages/pixi-marrow/README.md',
    'packages/pixi-marrow/CHANGELOG.md',
    'packages/pixi-marrow/agent',
    'packages/pixi-marrow/skills',
];

/** Folders and files of the package whose code holds addresses that a game can see. */
const CODE = ['packages/pixi-marrow/src', 'packages/pixi-marrow/bin', 'packages/pixi-marrow/perf-rules.json'];

/** Addresses that no file of today holds and that must resolve all the same, by their path on the site. */
const KEPT = [
    // the rule id that version 0.2.0 retired: the id stays reserved, and its heading stays on the page
    'performance/rules/#marrow026',
];

/** The git tags of the releases: `v0.4.0`, and `pixi-marrow@0.1.0-next.1` for the first two. */
const RELEASE_TAGS = ['v[0-9]*', 'pixi-marrow@*'];

/** Addresses of the site that are dead on purpose, with the file that needs them. */
const DEAD_ON_PURPOSE = new Map([['no-such-page/', 'apps/site/DEPLOY.md']]);

/** Hosts that stand for an example or name a format. No reader follows them. */
const NO_LINK =
    /(^|\.)(example\.(com|org|net)|example|test|invalid|localhost|127\.0\.0\.1|schema\.org|w3\.org|sitemaps\.org)$/;

/** The address of the docs site, as the package prints it: `https://pixi-marrow.schmooky.dev/`. */
const SITE = (() => {
    const source = readFileSync(join(pkgDir, 'src/base/errors.ts'), 'utf8');
    const found = /export const DOCS_SITE = '([^']+)'/.exec(source)?.[1];

    if (!found?.endsWith('/')) throw new Error('check-links: src/base/errors.ts has no DOCS_SITE that ends with "/"');

    return found;
})();
const ORIGIN = new URL(SITE).origin;

/** The address of the repository on GitHub, without `.git`: links to its files are checked on disk. */
const REPO = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'))
    .repository.url.replace(/^git\+/, '')
    .replace(/\.git$/, '');

/** Every file under a folder, by its path from the folder, with `/` between the names. */
function filesIn(folder) {
    return readdirSync(folder, { recursive: true, encoding: 'utf8' })
        .map((name) => name.replaceAll('\\', '/'))
        .filter((name) => statSync(join(folder, name)).isFile())
        .sort();
}

/** The line of a position in a text, counted from 1. */
function lineAt(text, index) {
    let line = 1;

    for (let i = text.indexOf('\n'); i !== -1 && i < index; i = text.indexOf('\n', i + 1)) line++;

    return line;
}

/** The text of an attribute value or of a heading without its HTML entities. */
function plain(text) {
    return text
        .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
        .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&');
}

/** A text with the same length where each match of a pattern is blank, so positions stay. */
function blank(text, pattern) {
    return text.replace(pattern, (match) => match.replace(/[^\n]/g, ' '));
}

/** The ids of a Markdown text as GitHub makes them from its headings, with the ids it states itself. */
function markdownIds(text) {
    const ids = new Set();
    const seen = new Map();
    const prose = blank(text, /^ {0,3}(```|~~~)[\s\S]*?^ {0,3}\1.*$/gm);

    for (const [, heading] of prose.matchAll(/^ {0,3}#{1,6}[ \t]+(.+?)[ \t]*#*[ \t]*$/gm)) {
        const words = plain(heading)
            .replace(/<!--.*?-->/g, '')
            .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
            .replace(/<[^>]+>/g, '');
        const slug = words
            .toLowerCase()
            .replace(/[^\p{L}\p{N}\p{M} _-]/gu, '')
            .replaceAll(' ', '-');
        const count = seen.get(slug) ?? 0;

        seen.set(slug, count + 1);
        ids.add(count === 0 ? slug : `${slug}-${count}`);
    }
    for (const [, , id] of prose.matchAll(/<a\s[^>]*\b(id|name)="([^"]+)"/g)) ids.add(id);

    return ids;
}

/** The ids of a built page. Scripts and styles are not read, because their text is no element. */
function htmlIds(text) {
    const ids = new Set();
    const tags = blank(text, /<(script|style)\b[\s\S]*?<\/\1>|<!--[\s\S]*?-->/g);

    for (const [, , value] of tags.matchAll(/<[a-zA-Z][^>]*?\s(id|name)="([^"]*)"/g)) ids.add(plain(value));
    for (const [, value] of tags.matchAll(/<[a-zA-Z][^>]*?\sid='([^']*)'/g)) ids.add(plain(value));

    return ids;
}

const built = existsSync(dist) ? new Set(filesIn(dist)) : new Set();
const idsOfFile = new Map();

/** The ids of a file of the build or of the repository, read once. Undefined for a file without ids. */
function idsOf(file) {
    if (!idsOfFile.has(file)) {
        const kind = /\.(html|md)$/.exec(file)?.[1];
        const read = kind === undefined ? undefined : readFileSync(file, 'utf8');

        idsOfFile.set(file, kind === 'html' ? htmlIds(read) : kind === 'md' ? markdownIds(read) : undefined);
    }

    return idsOfFile.get(file);
}

/** Why a fragment is no id of a file, or undefined when it is one or when the file has no ids. */
function fragmentFault(file, hash, shown) {
    if (hash === '' || hash === '#' || hash === '#top' || hash.startsWith('#:~:')) return undefined;
    const ids = idsOf(file);

    if (ids === undefined) return undefined;
    let id = hash.slice(1);

    try {
        id = decodeURIComponent(id);
    } catch {
        return `the fragment "${hash}" is not valid`;
    }
    // GitHub shows a line of a file as #L12
    if (file.endsWith('.md') && /^L\d+(-L\d+)?$/.test(id)) return undefined;

    return ids.has(id) ? undefined : `${shown} has no element with the id "${id}"`;
}

/** Why an address of the site is dead, or undefined when the build holds it. */
function siteFault(url) {
    const path = decodeURIComponent(url.pathname).slice(1);

    if (DEAD_ON_PURPOSE.has(path)) return undefined;
    const file = path === '' || path.endsWith('/') ? `${path}index.html` : path;

    if (!built.has(file)) {
        return built.has(`${path}/index.html`)
            ? `the page is at /${path}/, with a slash at its end`
            : `the build has no file ${file}`;
    }

    return fragmentFault(join(dist, file), url.hash, `/${path}`);
}

/** Why a path of the repository is dead, or undefined when the file is there. */
function repoFault(path, hash) {
    const file = join(root, path);

    if (!existsSync(file)) return `the repository has no ${path}`;

    return statSync(file).isFile() ? fragmentFault(file, hash, path) : undefined;
}

/** Why a link to this repository on GitHub is dead. Undefined when it is alive or when the disk cannot tell. */
function githubFault(url) {
    const rest = url.pathname.slice(new URL(REPO).pathname.length);
    const path = /^\/(?:blob|tree)\/main\/(.+)$/.exec(rest)?.[1];

    return path === undefined ? undefined : repoFault(decodeURIComponent(path), url.hash);
}

const dead = [];
/** Each external address with the places that hold it. */
const externals = new Map();
let checked = 0;

/**
 * Checks one address that a file holds. `base` is the address which a relative address starts
 * from, for a built page. `folder` is the folder which a relative address of a Markdown file
 * starts from, by its path from the root.
 */
function check(place, address, { base, folder } = {}) {
    if (/^(mailto|tel|data|blob|javascript|about):/i.test(address) || /\$\{|[{}<>]|\.\.\.$/.test(address)) return;
    let fault;

    if (folder !== undefined && !/^[a-z][a-z0-9+.-]*:/i.test(address) && !address.startsWith('//')) {
        const [path, fragment = ''] = address.split('#');
        const target = path.startsWith('/') ? path.slice(1) : posix.join(folder, path === '' ? place.name : path);

        checked++;
        fault = repoFault(decodeURIComponent(target.split('?')[0]), address.includes('#') ? `#${fragment}` : '');
    } else {
        const url = URL.parse(address, base);

        if (url === null) fault = 'it is no address';
        else if (!/^https?:$/.test(url.protocol)) return;
        else if (url.origin === ORIGIN) fault = siteFault(url);
        else if (NO_LINK.test(url.hostname)) return;
        else {
            if (`${url.origin}${url.pathname}`.startsWith(REPO)) fault = githubFault(url);
            externals.set(url.href, [...(externals.get(url.href) ?? []), place]);
        }
        checked++;
    }
    if (fault !== undefined) dead.push({ ...place, address, fault });
}

/** An address as a text holds it, without the punctuation of the sentence around it. */
function trimmed(address) {
    let out = address.replace(/[.,;:!?'"*]+$/, '');

    while (out.endsWith(')') && out.split('(').length < out.split(')').length) out = out.slice(0, -1);

    return out.replace(/[.,;:!?]+$/, '');
}

/** Checks each full address in a text: `https://...`. An address that ends with dots is cut short on purpose. */
function checkFullAddresses(file, text) {
    for (const match of text.matchAll(/https?:\/\/[^\s<>"'`\\^|\]]+/g)) {
        if (!/\.\.\.[)'"*]*$/.test(match[0])) check({ file, line: lineAt(text, match.index) }, trimmed(match[0]));
    }
}

/** The addresses in structured data. A value of `@id`, `@context` or `@type` names a thing and is no link. */
function linkedData(value, key = '') {
    if (typeof value === 'string') return /^https?:\/\//.test(value) && !key.startsWith('@') ? [value] : [];
    if (value === null || typeof value !== 'object') return [];

    return Object.entries(value).flatMap(([name, inner]) => linkedData(inner, Array.isArray(value) ? key : name));
}

/** Checks a built page: each `href`, `src`, `poster` and `srcset`, and each full address in its data. */
function checkPage(name) {
    const file = `apps/site/dist/${name}`;
    const text = readFileSync(join(dist, name), 'utf8');
    const base = new URL(name.replace(/index\.html$/, ''), SITE).href;
    const tags = blank(text, /<(script|style)\b[\s\S]*?<\/\1>|<!--[\s\S]*?-->/g);

    for (const match of tags.matchAll(/\s(href|src|poster|srcset)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
        const value = plain(match[2] ?? match[3]).trim();
        const place = { file, line: lineAt(text, match.index) };
        const each = match[1] === 'srcset' ? value.split(',').map((part) => part.trim().split(/\s+/)[0]) : [value];

        for (const address of each) if (address !== '') check(place, address, { base });
    }
    for (const match of tags.matchAll(/<meta\s[^>]*\bcontent="(https?:\/\/[^"]*)"/g)) {
        check({ file, line: lineAt(text, match.index) }, plain(match[1]), { base });
    }
    for (const match of text.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
        for (const address of linkedData(JSON.parse(match[1])))
            check({ file, line: lineAt(text, match.index) }, address);
    }
}

/** Checks a file of the build that is no page: a Markdown twin, a text, the sitemap or the manifest. */
function checkBuiltText(name) {
    const file = `apps/site/dist/${name}`;
    const text = readFileSync(join(dist, name), 'utf8');

    if (name.endsWith('.xml')) {
        for (const match of text.matchAll(/<loc>([^<]+)<\/loc>/g)) {
            check({ file, line: lineAt(text, match.index) }, plain(match[1]));
        }

        return;
    }
    checkFullAddresses(file, text);
    // an address that starts at the root of the site: a Markdown link, or a value of the manifest
    for (const match of text.matchAll(/\]\((\/[^)\s]*)\)|"(\/[^"\s]*)"/g)) {
        const address = match[1] ?? match[2];

        if (name.endsWith('.md') || name.endsWith('.txt') || name.endsWith('.webmanifest')) {
            check({ file, line: lineAt(text, match.index) }, address, { base: SITE });
        }
    }
}

/** Checks a Markdown file of the repository: its full addresses and its relative links. */
function checkMarkdown(file) {
    const text = readFileSync(join(root, file), 'utf8');
    const name = posix.basename(file);
    // a link in a code sample is a sample, so the relative links are read from the prose alone
    const prose = blank(blank(text, /^ {0,3}(```|~~~)[\s\S]*?^ {0,3}\1.*$/gm), /`[^`\n]*`/g);

    checkFullAddresses(file, text);
    for (const match of prose.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) {
        if (/^[a-z][a-z0-9+.-]*:/i.test(match[1])) continue;
        check({ file, line: lineAt(text, match.index), name }, match[1], { folder: posix.dirname(file) });
    }
}

/**
 * How the code of the package writes an address of the site without its start: a path after
 * `DOCS_SITE`, a rule id that `ruleDocs` gets, or a path with a fragment in a string.
 */
const CODE_PATTERNS = [
    [/\$\{DOCS_SITE\}([^\s`'"$]+)/g, (path) => SITE + path],
    [/DOCS_SITE \+ '([^']+)'/g, (path) => SITE + path],
    [/ruleDocs\('([A-Za-z0-9]+)'\)/g, (id) => `${SITE}performance/rules/#${id.toLowerCase()}`],
    [/['"`]([a-z0-9][a-z0-9-]*(?:\/[a-z0-9-]+)*\/#[a-z0-9-]+)['"`]/g, (path) => SITE + path],
];

/** Checks the code of the package in one text: its full addresses and what CODE_PATTERNS finds. */
function checkCode(file, text, firstLine = 1) {
    const place = (index) => ({ file, line: firstLine - 1 + lineAt(text, index) });

    for (const match of text.matchAll(/https?:\/\/[^\s<>"'`\\^|\]]+/g)) {
        if (!/\.\.\.[)'"*]*$/.test(match[0])) check(place(match.index), trimmed(match[0]));
    }
    for (const [pattern, address] of CODE_PATTERNS) {
        for (const match of text.matchAll(pattern)) check(place(match.index), trimmed(address(match[1])));
    }
}

/** The files of the site source that can hold a link, each with its text. Read once, and only for a dead address. */
let siteSource;

/**
 * Where the source of the site holds an address of a built page: ` (from file:line)`, or
 * nothing. The source file of the page comes first, then a layout or a component.
 */
function sourceOf(file, address) {
    const route = /^apps\/site\/dist\/(.*?)(?:index)?\.html$/.exec(file)?.[1];

    if (route === undefined) return '';
    siteSource ??= expand(['apps/site/src'], /\.(mdx?|astro|ts)$/).map((name) => [
        name,
        readFileSync(join(root, name), 'utf8'),
    ]);
    const own = `apps/site/src/pages/${route.replace(/\/$/, '')}`;
    const holds = siteSource.filter(([, text]) => text.includes(address));
    const [name, text] =
        holds.find(([name]) => name.startsWith(`${own}.`) || name.startsWith(`${own}/index.`)) ?? holds[0] ?? [];

    return name === undefined ? '' : ` (from ${name}:${lineAt(text, text.indexOf(address))})`;
}

/** The output of a git command, or undefined where git or the repository is not there. */
function git(...args) {
    try {
        return execFileSync('git', args, {
            cwd: root,
            encoding: 'utf8',
            maxBuffer: 1 << 26,
            stdio: ['ignore', 'pipe', 'ignore'],
        });
    } catch {
        return undefined;
    }
}

/**
 * Checks the addresses of the site in the code of each released version. Each address is
 * checked once, at the first release that holds it. Returns the number of releases.
 */
function checkReleases() {
    const tags = (git('tag', '--list', ...RELEASE_TAGS) ?? '').split('\n').filter(Boolean);
    const seen = new Set();

    for (const tag of tags) {
        // each line of the code of that release that can hold an address
        const lines =
            git('grep', '-n', '-E', "schmooky|DOCS_SITE|ruleDocs\\('|/#[a-z0-9-]+['\"`]", tag, '--', ...CODE) ?? '';

        for (const [, file, line, text] of lines.matchAll(/^[^:]+:([^:]+):(\d+):(.*)$/gm)) {
            const before = dead.length;

            checkCode(`${file} of ${tag}`, text, Number(line));
            // the same dead address of a later release is not said again
            for (const entry of dead.splice(before)) {
                if (!seen.has(entry.address)) dead.push(entry);
                seen.add(entry.address);
            }
        }
    }

    return tags.length;
}

/** The files of a list of paths from the root that exist, where a folder gives its files of one kind. */
function expand(paths, kind) {
    return paths.flatMap((path) => {
        const full = join(root, path);

        if (!existsSync(full)) return [];
        if (statSync(full).isFile()) return [path];

        return filesIn(full)
            .filter((name) => kind.test(name))
            .map((name) => `${path}/${name}`);
    });
}

/** What a server says about an external address: `dead`, `unknown` or `alive`, with the reason. */
async function fetchState(address) {
    try {
        const answer = await fetch(address, {
            redirect: 'follow',
            signal: AbortSignal.timeout(25_000),
            headers: { 'user-agent': 'Mozilla/5.0 (compatible; link-check)', accept: 'text/html,*/*;q=0.8' },
        });

        await answer.body?.cancel();
        if (answer.status === 404 || answer.status === 410) return ['dead', `the server answers ${answer.status}`];

        return answer.ok ? ['alive', ''] : ['unknown', `the server answers ${answer.status}`];
    } catch (error) {
        const cause = error instanceof Error ? (error.cause?.code ?? error.name) : String(error);

        return [cause === 'ENOTFOUND' ? 'dead' : 'unknown', `no answer (${cause})`];
    }
}

/** Fetches each external address, six at a time. A dead one goes to the list of the dead. */
async function checkExternals() {
    const queue = [...externals.keys()].sort();
    const unknown = [];
    const work = async () => {
        for (let address = queue.shift(); address !== undefined; address = queue.shift()) {
            const [state, reason] = await fetchState(address);

            if (state === 'dead')
                for (const place of externals.get(address)) dead.push({ ...place, address, fault: reason });
            if (state === 'unknown') unknown.push(`${address}  ${reason}`);
        }
    };

    await Promise.all(Array.from({ length: 6 }, work));
    for (const line of unknown.sort()) console.log(`check-links: not checked: ${line}`);
}

if (!built.has('index.html')) {
    console.error('check-links: apps/site/dist has no index.html. Run: pnpm site:build');
    process.exit(1);
}
for (const name of built) {
    if (name.startsWith('_astro/')) continue;
    if (name.endsWith('.html')) checkPage(name);
    else if (/\.(md|txt|xml|webmanifest)$/.test(name)) checkBuiltText(name);
}
for (const file of expand(MARKDOWN, /\.md$/)) checkMarkdown(file);
for (const file of expand(CODE, /\.(ts|js|mjs|json)$/)) checkCode(file, readFileSync(join(root, file), 'utf8'));
const releases = checkReleases();
check(
    { file: 'packages/pixi-marrow/package.json', line: 1 },
    JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')).homepage,
);
for (const path of KEPT) check({ file: relative(root, fileURLToPath(import.meta.url)), line: 1 }, SITE + path);
for (const [path, file] of DEAD_ON_PURPOSE) {
    if (!existsSync(join(root, dirname(file), posix.basename(file)))) {
        dead.push({ file, line: 1, address: SITE + path, fault: 'DEAD_ON_PURPOSE names a file that is gone' });
    }
}

if (external) await checkExternals();
else if (!quiet) {
    for (const [address, places] of [...externals].sort()) {
        console.log(`check-links: external, not fetched: ${address}  (${places.length})`);
    }
}
if (releases === 0)
    console.log('check-links: this checkout has no release tags. The addresses of released versions are not checked.');
for (const { file, line, address, fault } of dead) {
    console.error(`check-links: ${file}:${line}  ${address}  ${fault}${sourceOf(file, address)}`);
}
console.log(
    `check-links: ${checked} addresses, ${releases} releases, ${externals.size} external ${external ? 'and fetched' : 'and not fetched'}, ${dead.length} dead`,
);
if (dead.length) process.exit(1);
