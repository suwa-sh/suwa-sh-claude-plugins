'use strict';

const { relative } = require('./io');
const layout = require('./protected-layout.json');

const plainFile = ({ mode }) => /^100[67]/.test(mode);

function protectedDirectories(config, purpose) {
  const tiers = config?.tiers || [];
  const dataTiers = new Set([config?.datastore_owner,
    ...(config?.contracts || []).filter(({ type }) => type === 'rdb-schema').map(({ provider }) => provider)].filter(Boolean));
  return layout.filter((entry) => !purpose || entry.purpose === purpose).flatMap(({ scope, dir }) => {
    if (scope === 'repo') return [dir];
    return tiers.filter((tier) => scope === 'tier' || dataTiers.has(tier.id))
      .map((tier) => tier.dir === '.' ? dir : `${relative(tier.dir)}/${dir}`);
  });
}

function migrationFiles(source) {
  const dirs = protectedDirectories(source.config, '移行ファイル');
  return [...new Set(dirs.flatMap((dir) => source.original.list(dir)))].sort();
}

module.exports = { plainFile, protectedDirectories, migrationFiles };
