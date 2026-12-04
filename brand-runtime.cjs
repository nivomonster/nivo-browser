'use strict';

const path = require('node:path');
const { pathToFileURL } = require('node:url');

(async () => {
  const target = process.argv[2];
  if (!target) throw new Error('Nivo runtime executable is required');
  const root = path.join(__dirname, 'deps', 'build-tools');
  const resolved = require.resolve('@electron/fuses', { paths: [root] });
  const namespace = await import(pathToFileURL(resolved).href);
  const { flipFuses, getCurrentFuseWire, FuseState, FuseVersion, FuseV1Options } = namespace.flipFuses ? namespace : namespace.default;
  const setting = {
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.GrantFileProtocolExtraPrivileges]: false,
    [FuseV1Options.EnableCookieEncryption]: true
  };
  await flipFuses(target, { version: FuseVersion.V1, ...setting });
  const active = await getCurrentFuseWire(target);
  for (const [fuse, enabled] of Object.entries(setting)) {
    if (active[fuse] !== (enabled ? FuseState.ENABLE : FuseState.DISABLE)) throw new Error('Could not verify ' + FuseV1Options[fuse]);
  }
})().catch((error) => { console.error(error.message); process.exitCode = 1; });
