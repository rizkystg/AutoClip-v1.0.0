import fs from 'fs';

const pkgPath = 'desktop/package.json';
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));

const eventName = process.env.GITHUB_EVENT_NAME || '';
const ref = process.env.GITHUB_REF || '';
const refName = process.env.GITHUB_REF_NAME || '';
const inputVer = (process.env.INPUT_VER || '').trim().replace(/^v/i, '');
const repoOwner = process.env.REPO_OWNER || '';
const repoName = process.env.REPO_NAME || '';
const ghToken = process.env.GH_TOKEN || '';
const githubOutput = process.env.GITHUB_OUTPUT || '';

let ver = String(pkg.version || '').trim();
if (eventName === 'workflow_dispatch' && inputVer) {
  ver = inputVer;
} else if (ref.startsWith('refs/tags/v') || ref.startsWith('refs/tags/V')) {
  ver = refName.replace(/^v/i, '');
}

const semverRe = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?$/;
if (!semverRe.test(ver)) {
  console.error(`Format versi tidak valid: "${ver}". Gunakan format X.Y.Z, contoh 1.0.2.`);
  process.exit(1);
}

pkg.version = ver;
if (pkg.build && Array.isArray(pkg.build.publish) && pkg.build.publish[0]) {
  if (repoOwner) pkg.build.publish[0].owner = repoOwner;
  if (repoName) pkg.build.publish[0].repo = repoName;
  pkg.build.publish[0].releaseType = 'release';
}
fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');

let shouldRun = true;
if (eventName === 'push' && !ref.startsWith('refs/tags/') && repoOwner && repoName && ghToken) {
  try {
    const res = await fetch(
      `https://api.github.com/repos/${repoOwner}/${repoName}/releases/tags/v${ver}`,
      {
        headers: {
          Authorization: `Bearer ${ghToken}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'AutoClip-CI',
        },
      }
    );
    if (res.ok) {
      console.log(`Rilis v${ver} sudah ada di GitHub Releases. Lewati build otomatis.`);
      shouldRun = false;
    }
  } catch {
    // Proceed with release build if tag lookup fails transiently
  }
}

console.log(`Target release: v${ver} (${repoOwner}/${repoName}) | should_run=${shouldRun}`);

if (githubOutput) {
  fs.appendFileSync(githubOutput, `version=${ver}\nshould_run=${shouldRun}\n`, 'utf8');
}
