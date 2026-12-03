import assert from 'node:assert/strict';
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { prepareR2Static } from './prepare-r2-static.mjs';

test('переключение сохраняет префикс и токены приложения, заменяет ключи и версии secrets', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'r2-static-'));
  try {
    const input =
      'STATIC_STORE=s3://theme-static/site/current\nSTATIC_ENDPOINT=https://old.test\nSTATIC_REGION=eu-central-1\nSERVER_ENV_SECRET=old-read\nSTATIC_ENV_SECRET=old-write\n';
    writeFileSync(path.join(dir, 'deploy.env'), input);
    writeFileSync(
      path.join(dir, 'server-env.json'),
      JSON.stringify({
        STOREFRONT_STATIC_COORDINATOR_TOKEN: 'keep',
        STOREFRONT_STATIC_S3_ACCESS_KEY_ID: 'old',
      })
    );
    writeFileSync(
      path.join(dir, 'static-env.json'),
      JSON.stringify({ STATIC_OPERATOR_TOKEN: 'keep-operator' })
    );
    const env = {
      R2_S3_ENDPOINT: `https://${'a'.repeat(32)}.r2.cloudflarestorage.com`,
      R2_STATIC_READ_ACCESS_KEY_ID: 'read',
      R2_STATIC_READ_SECRET_ACCESS_KEY: 'read-secret',
      R2_STATIC_WRITE_ACCESS_KEY_ID: 'write',
      R2_STATIC_WRITE_SECRET_ACCESS_KEY: 'write-secret',
    };
    prepareR2Static(dir, env);
    const config = readFileSync(path.join(dir, 'deploy.env'), 'utf8');
    assert.match(config, /STATIC_STORE=s3:\/\/theme-static\/site\/current/);
    assert.match(config, /STATIC_REGION=auto/);
    assert.match(
      config,
      /SERVER_ENV_SECRET=shopana-theme-stage-server-env-r2-[0-9a-f]{12}/
    );
    assert.equal(
      JSON.parse(readFileSync(path.join(dir, 'server-env.json')))
        .STOREFRONT_STATIC_COORDINATOR_TOKEN,
      'keep'
    );
    assert.equal(
      JSON.parse(readFileSync(path.join(dir, 'static-env.json')))
        .STOREFRONT_STATIC_S3_ACCESS_KEY_ID,
      'write'
    );
    assert.equal(
      statSync(path.join(dir, 'static-env.json')).mode & 0o777,
      0o600
    );
    prepareR2Static(dir, env);
    assert.equal(readFileSync(path.join(dir, 'deploy.env'), 'utf8'), config);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test('неполные credentials не меняют файлы', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'r2-static-'));
  try {
    const file = path.join(dir, 'deploy.env');
    writeFileSync(file, 'original');
    assert.throws(() => prepareR2Static(dir, {}), /Missing R2_S3_ENDPOINT/);
    assert.equal(readFileSync(file, 'utf8'), 'original');
  } finally {
    rmSync(dir, { recursive: true });
  }
});
