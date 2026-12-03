import { createHash } from 'node:crypto';
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Подготавливает локальные deployment-файлы. Ничего не отправляет в Docker или Cloudflare. */
export function prepareR2Static(directory, env = process.env) {
  const required = [
    'R2_S3_ENDPOINT',
    'R2_STATIC_READ_ACCESS_KEY_ID',
    'R2_STATIC_READ_SECRET_ACCESS_KEY',
    'R2_STATIC_WRITE_ACCESS_KEY_ID',
    'R2_STATIC_WRITE_SECRET_ACCESS_KEY',
  ];
  for (const name of required)
    if (!env[name]?.trim()) throw new Error(`Missing ${name}`);
  const endpoint = new URL(env.R2_S3_ENDPOINT);
  if (
    endpoint.protocol !== 'https:' ||
    !/^[a-f0-9]{32}\.r2\.cloudflarestorage\.com$/.test(endpoint.hostname) ||
    endpoint.pathname !== '/' ||
    endpoint.search ||
    endpoint.hash ||
    endpoint.username ||
    endpoint.password
  ) {
    throw new Error('R2_S3_ENDPOINT must be the HTTPS R2 S3 API origin');
  }
  const deployFile = path.join(directory, 'deploy.env');
  let deploy = readFileSync(deployFile, 'utf8');
  const store = /^STATIC_STORE=(.+)$/m.exec(deploy)?.[1];
  if (!store?.startsWith('s3://theme-static/site/'))
    throw new Error(
      'Preserve the current theme-static site prefix before switching storage'
    );
  const read = JSON.parse(
    readFileSync(path.join(directory, 'server-env.json'), 'utf8')
  );
  const write = JSON.parse(
    readFileSync(path.join(directory, 'static-env.json'), 'utf8')
  );
  read.STOREFRONT_STATIC_S3_ACCESS_KEY_ID = env.R2_STATIC_READ_ACCESS_KEY_ID;
  read.STOREFRONT_STATIC_S3_SECRET_ACCESS_KEY =
    env.R2_STATIC_READ_SECRET_ACCESS_KEY;
  write.STOREFRONT_STATIC_S3_ACCESS_KEY_ID = env.R2_STATIC_WRITE_ACCESS_KEY_ID;
  write.STOREFRONT_STATIC_S3_SECRET_ACCESS_KEY =
    env.R2_STATIC_WRITE_SECRET_ACCESS_KEY;
  const readJson = JSON.stringify(read, null, 2) + '\n';
  const writeJson = JSON.stringify(write, null, 2) + '\n';
  const digest = (value) =>
    createHash('sha256').update(value).digest('hex').slice(0, 12);
  const settings = {
    STATIC_ENDPOINT: endpoint.origin,
    STATIC_REGION: 'auto',
    SERVER_ENV_SECRET: `shopana-theme-stage-server-env-r2-${digest(readJson)}`,
    STATIC_ENV_SECRET: `shopana-theme-stage-static-env-r2-${digest(writeJson)}`,
  };
  for (const [name, value] of Object.entries(settings)) {
    if (!new RegExp(`^${name}=`, 'm').test(deploy))
      throw new Error(`Missing ${name} in deploy.env`);
    deploy = deploy.replace(
      new RegExp(`^${name}=.*$`, 'm'),
      `${name}=${value}`
    );
  }
  for (const [name, data] of [
    ['server-env.json', readJson],
    ['static-env.json', writeJson],
    ['deploy.env', deploy],
  ]) {
    const file = path.join(directory, name);
    writeFileSync(file, data, { mode: 0o600 });
    chmodSync(file, 0o600);
  }
  return { store, endpoint: endpoint.origin, region: 'auto' };
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  console.log(
    JSON.stringify(
      prepareR2Static(path.join(root, 'deploy/environments/stage'))
    )
  );
}
