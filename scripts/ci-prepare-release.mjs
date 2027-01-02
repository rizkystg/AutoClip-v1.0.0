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

const semverRe = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?$/;

async function getNextPatchVersion(fallbackVer) {
  let baseVer = fallbackVer || '1.0.7';
  if (!repoOwner || !repoName) return baseVer;
  try {
    const headers = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'AutoClip-CI',
    };
    if (ghToken) headers.Authorization = `Bearer ${ghToken}`;
    const res = await fetch(
      `https://api.github.com/repos/${repoOwner}/${repoName}/releases?per_page=30`,
      { headers }
    );
    if (!res.ok) return baseVer;
    const releases = await res.json();
    if (!Array.isArray(releases)) return baseVer;

    let maxTuple = null;
    for (const rel of releases) {
      const m = String(rel?.tag_name || '').match(/^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
      if (!m) continue;
      const tup = [Number(m[1]), Number(m[2]), Number(m[3])];
      if (
        !maxTuple ||
        tup[0] > maxTuple[0] ||
        (tup[0] === maxTuple[0] && tup[1] > maxTuple[1]) ||
        (tup[0] === maxTuple[0] && tup[1] === maxTuple[1] && tup[2] > maxTuple[2])
      ) {
        maxTuple = tup;
      }
    }

    const fallbackM = String(baseVer).match(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
    if (fallbackM) {
      const fallbackTup = [Number(fallbackM[1]), Number(fallbackM[2]), Number(fallbackM[3])];
      if (
        !maxTuple ||
        fallbackTup[0] > maxTuple[0] ||
        (fallbackTup[0] === maxTuple[0] && fallbackTup[1] > maxTuple[1]) ||
        (fallbackTup[0] === maxTuple[0] && fallbackTup[1] === maxTuple[1] && fallbackTup[2] > maxTuple[2])
      ) {
        maxTuple = fallbackTup;
      }
    }

    if (!maxTuple) return '1.0.7';
    // Increment patch until we find a version that doesn't exist as a release
    let nextTup = [maxTuple[0], maxTuple[1], maxTuple[2] + 1];
    while (true) {
      const candidate = `${nextTup[0]}.${nextTup[1]}.${nextTup[2]}`;
      const checkRes = await fetch(
        `https://api.github.com/repos/${repoOwner}/${repoName}/releases/tags/v${candidate}`,
        { headers }
      );
      if (!checkRes.ok) {
        // Release tag does not exist yet, safe to use!
        return candidate;
      }
      nextTup[2] += 1;
    }
  } catch {
    return baseVer;
  }
}

let ver = String(pkg.version || '').trim();
if (eventName === 'workflow_dispatch') {
  if (inputVer) {
    ver = inputVer;
  } else {
    ver = await getNextPatchVersion(ver);
  }
} else if (ref.startsWith('refs/tags/v') || ref.startsWith('refs/tags/V')) {
  ver = refName.replace(/^v/i, '');
} else {
  ver = await getNextPatchVersion(ver);
}

if (!semverRe.test(ver)) {
  console.error(`Format versi tidak valid: "${ver}". Gunakan format X.Y.Z, contoh 1.0.5.`);
  process.exit(1);
}

pkg.version = ver;
pkg.description = `AutoClip v${ver} - Auto Clipper Video & Gameplay Desktop (Lokal GPU + AI + Color Grading)`;
if (pkg.build && Array.isArray(pkg.build.publish) && pkg.build.publish[0]) {
  if (repoOwner) pkg.build.publish[0].owner = repoOwner;
  if (repoName) pkg.build.publish[0].repo = repoName;
  pkg.build.publish[0].releaseType = 'release';
}
fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');

// Also update root package.json if present
const rootPkgPath = 'package.json';
try {
  if (fs.existsSync(rootPkgPath)) {
    const rootPkg = JSON.parse(fs.readFileSync(rootPkgPath, 'utf8'));
    rootPkg.version = ver;
    fs.writeFileSync(rootPkgPath, JSON.stringify(rootPkg, null, 2) + '\n', 'utf8');
  }
} catch {}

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
  } catch {}
}

console.log(`Target release: v${ver} (${repoOwner}/${repoName}) | should_run=${shouldRun}`);

if (githubOutput) {
  fs.appendFileSync(githubOutput, `version=${ver}\nshould_run=${shouldRun}\n`, 'utf8');
}
