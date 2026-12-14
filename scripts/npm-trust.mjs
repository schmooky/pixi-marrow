#!/usr/bin/env node
/**
 * Asks npm if it trusts this run of GitHub Actions to publish a package, and publishes nothing.
 * The job `publish` of .github/workflows/release.yml runs it before `npm publish`, in a
 * rehearsal too.
 *
 * Why it exists. With trusted publishing, `npm publish` first trades the identity token of the
 * run for a token of npm. When npm refuses the trade, the command says so at the log level
 * `verbose` only and goes on without a token. The registry then answers
 * `E404 Not Found - PUT https://registry.npmjs.org/<package>`, which names no cause. The runs of
 * 2026-11-21 and 2026-12-08 failed so. A rehearsal with `npm publish --dry-run` sends nothing,
 * so it passed on the same days.
 *
 * This script does the same trade and prints the answer of npm. It also prints the claims of the
 * identity token that npm compares with the Trusted Publisher of the package. The settings of
 * the package on npmjs.com must hold these values, letter for letter:
 *
 *   Organization or user   the part of `repository` before the slash
 *   Repository             the part of `repository` after the slash
 *   Workflow filename      the file name in `workflow_ref`, without its folders
 *   Environment name       `environment`
 *
 * It prints no token. The token of npm that a trade gives is short-lived, and the script drops it.
 *
 * usage: node scripts/npm-trust.mjs <package> [--registry=https://registry.npmjs.org]
 */
const [name, ...flags] = process.argv.slice(2);
const registry = (
    flags.find((flag) => flag.startsWith('--registry='))?.slice(11) ?? 'https://registry.npmjs.org'
).replace(/\/$/, '');
/** The claims of the identity token that say which run it is. */
const CLAIMS = ['repository', 'workflow_ref', 'environment', 'ref', 'runner_environment', 'repository_visibility'];

/** Stops with a message that GitHub shows as an error of the run. */
function fail(message) {
    console.error(`${process.env.GITHUB_ACTIONS ? '::error::' : 'npm-trust: '}${message}`);
    process.exit(1);
}

/** The body of a response as an object, or its text under `message` when it is no JSON. */
async function bodyOf(response) {
    const text = await response.text();

    try {
        return JSON.parse(text);
    } catch {
        return { message: text.slice(0, 300) };
    }
}

if (!name) fail('usage: node scripts/npm-trust.mjs <package> [--registry=<address>]');
const requestUrl = process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
const requestToken = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;

if (!requestUrl || !requestToken) {
    fail(
        'This process cannot ask GitHub for an identity token. It must run in a job of GitHub Actions ' +
            'that has `permissions: id-token: write`.',
    );
}
// the audience that npm asks for: `npm:` and the host of the registry
const address = new URL(requestUrl);

address.searchParams.append('audience', `npm:${new URL(registry).hostname}`);
const identity = await fetch(address, {
    headers: { accept: 'application/json', authorization: `Bearer ${requestToken}` },
});
const idToken = (await bodyOf(identity)).value;

if (!identity.ok || typeof idToken !== 'string') {
    fail(
        `GitHub gave no identity token: status ${identity.status}. Check \`permissions: id-token: write\` of the job.`,
    );
}
const claims = JSON.parse(Buffer.from(idToken.split('.')[1], 'base64url').toString('utf8'));

console.log('npm-trust: this run says of itself:');
for (const claim of CLAIMS) console.log(`  ${claim.padEnd(22)} ${claims[claim] ?? '(none)'}`);

const [owner, repository] = String(claims.repository ?? '/').split('/');
const workflow = String(claims.workflow_ref ?? '')
    .split('@')[0]
    .split('/')
    .pop();
const trade = await fetch(`${registry}/-/npm/v1/oidc/token/exchange/package/${name.replace('/', '%2f')}`, {
    method: 'POST',
    headers: { accept: 'application/json', authorization: `Bearer ${idToken}` },
});
const answer = await bodyOf(trade);

if (!trade.ok || typeof answer.token !== 'string') {
    console.error(`npm-trust: npm answered ${trade.status}: ${answer.message ?? answer.error ?? 'no message'}`);
    fail(
        `npm does not trust this run to publish ${name}. On npmjs.com open the package, Settings, Trusted ` +
            `Publisher, and set GitHub Actions with: Organization or user "${owner}", Repository "${repository}", ` +
            `Workflow filename "${workflow}", Environment name "${claims.environment ?? ''}". ` +
            'Every field is compared letter for letter. See docs/OWNER-CHECKLIST.md.',
    );
}
console.log(`npm-trust: npm trusts this run to publish ${name}. Nothing was published.`);
