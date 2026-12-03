import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const hash = (value) => createHash('sha256').update(value).digest('hex');
const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw new Error(
      'Cannot read runtime JSON; check that the file exists and contains valid JSON.'
    );
  }
};
const fail = (message) => {
  throw new Error(message);
};

export function hasReadyReplicas(summary, replicas) {
  const lines = summary.trim().split('\n');
  return (
    lines.length === Object.keys(replicas).length &&
    lines.every((line) => {
      const [name, count] = line.split(' ');
      return replicas[name] === count;
    })
  );
}

export function validateImagePlatform(manifest, architecture) {
  const entries = Array.isArray(manifest) ? manifest : [manifest];
  if (
    !entries.some(
      (entry) =>
        entry.Descriptor?.platform?.os === 'linux' &&
        entry.Descriptor.platform.architecture === architecture
    )
  ) {
    fail(`Theme digest does not contain linux/${architecture}.`);
  }
}

// Deliberately do not source a shell file: deploy inputs must never execute code.
export function parseEnv(source) {
  const values = {};
  const required = [
    'THEME_IMAGE',
    'IMAGE_ARCHITECTURE',
    'STOREFRONT_API_SERVICE',
    'CLOUDFLARED_IMAGE',
    'BACKEND_NETWORK',
    'TUNNEL_SECRET',
    'SERVER_ENV_SECRET',
    'LAUNCHER_CONFIG',
    // The coordinator of the static site (theme-static): its secrets (static-env.json).
    'STATIC_ENV_SECRET',
  ];
  // The static site bucket of the environment (Terraform output static_site of zone/): the
  // coordinator renders the pages into it, the theme serves them; without it every page is
  // rendered live.
  const optional = [
    'STATIC_STORE',
    'STATIC_ENDPOINT',
    'STATIC_REGION',
    'STATIC_COORDINATOR_URL',
    'THEME_REPLICAS',
    'THEME_INGRESS',
    // Pages the coordinator renders at once on its node.
    'STATIC_RENDER_CONCURRENCY',
    // Step B: the zone whose CDN tags the coordinator purges.
    'CLOUDFLARE_ZONE_ID',
    // Step B: `on` when the CDN worker answers the pages (deploy/worker, Terraform static_cdn).
    'STATIC_CDN',
  ];
  const allowed = new Set([...required, ...optional]);
  for (const line of source.split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    const match = /^([A-Z_]+)=([A-Za-z0-9_./:@-]+)$/.exec(line);
    if (!match || !allowed.has(match[1]) || match[1] in values) {
      fail(
        'Invalid or duplicate deploy.env assignment; use plain KEY=value entries.'
      );
    }
    values[match[1]] = match[2];
  }
  for (const key of required) {
    if (!values[key]) fail(`Missing ${key} in deploy.env`);
  }
  if (!['amd64', 'arm64'].includes(values.IMAGE_ARCHITECTURE))
    fail('IMAGE_ARCHITECTURE must be amd64 or arm64.');
  if (
    !['gateway-storefront', 'router-storefront'].includes(
      values.STOREFRONT_API_SERVICE
    )
  )
    fail(
      'STOREFRONT_API_SERVICE must be gateway-storefront or router-storefront.'
    );
  // Set either way: `docker stack deploy` must not take them from the operator's shell.
  for (const key of optional) values[key] ??= '';
  values.THEME_INGRESS ||= 'direct';
  if (!['direct', 'traefik'].includes(values.THEME_INGRESS))
    fail('THEME_INGRESS must be direct or traefik.');
  values.THEME_REPLICAS ||= '2';
  if (!/^[12]$/.test(values.THEME_REPLICAS))
    fail('THEME_REPLICAS must be 1 or 2.');
  if (values.STATIC_ENDPOINT && !values.STATIC_STORE)
    fail('STATIC_ENDPOINT without STATIC_STORE: set both or neither.');
  if (values.STATIC_STORE) {
    if (
      !/^s3:\/\/[a-z0-9][a-z0-9-]{1,61}[a-z0-9](\/[A-Za-z0-9._-]+)*$/.test(
        values.STATIC_STORE
      )
    )
      fail('STATIC_STORE must be s3://<bucket>/<prefix>.');
    if (!/^https:\/\/[a-z0-9.-]+$/.test(values.STATIC_ENDPOINT ?? ''))
      fail(
        'STATIC_STORE needs STATIC_ENDPOINT, the https origin of the S3 API.'
      );
  }
  if (values.STATIC_CDN && values.STATIC_CDN !== 'on')
    fail('STATIC_CDN is on or empty.');
  if (!/@sha256:[a-f0-9]{64}$/.test(values.THEME_IMAGE)) {
    fail('THEME_IMAGE must be an immutable sha256 digest.');
  }
  return values;
}

/** Keys the coordinator's secret may hold (deploy/runtime/start-static.cjs). */
const STATIC_ENV_KEYS = new Set([
  'STATIC_OPERATOR_TOKEN',
  'STOREFRONT_STATIC_COORDINATOR_TOKEN',
  'STOREFRONT_PRIVATE_TOKEN',
  'STOREFRONT_STATIC_S3_ACCESS_KEY_ID',
  'STOREFRONT_STATIC_S3_SECRET_ACCESS_KEY',
  'CLOUDFLARE_PURGE_TOKEN',
]);

/**
 * The coordinator's secret (static-env.json): known keys, long tokens, and the internal token
 * the theme reports hits with (server-env.json) the same.
 */
export function validateStaticEnv(staticValues, values) {
  if (
    !staticValues ||
    Array.isArray(staticValues) ||
    typeof staticValues !== 'object'
  )
    fail('Coordinator settings must be an object.');
  for (const [key, value] of Object.entries(staticValues)) {
    if (!STATIC_ENV_KEYS.has(key))
      fail(`Unsupported coordinator setting ${key}`);
    if (typeof value !== 'string' || /REPLACE_WITH/.test(value))
      fail(`Fill coordinator setting ${key}`);
  }
  for (const key of [
    'STATIC_OPERATOR_TOKEN',
    'STOREFRONT_STATIC_COORDINATOR_TOKEN',
  ]) {
    if ((staticValues[key]?.length ?? 0) < 32)
      fail(`${key} must have at least 32 characters.`);
  }
  if (
    values.STOREFRONT_STATIC_COORDINATOR_TOKEN !==
    staticValues.STOREFRONT_STATIC_COORDINATOR_TOKEN
  )
    fail(
      'STOREFRONT_STATIC_COORDINATOR_TOKEN of server-env.json and static-env.json must be the same.'
    );
}

/**
 * A full build of the static site through the coordinator's API, after a new image: its pages
 * are rendered with the assets of that image.
 */
export async function requestFullBuild(
  appUrl,
  operatorToken,
  image,
  fetcher = fetch
) {
  const response = await fetcher(new URL('/__builder/api/builds', appUrl), {
    method: 'POST',
    headers: {
      authorization: `Bearer ${operatorToken}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ mode: 'full', image, reason: 'deploy' }),
    signal: AbortSignal.timeout(30_000),
  });
  if (response.status !== 202)
    fail(`The coordinator refused the full build (HTTP ${response.status}).`);
  return (await response.json()).requestId;
}

export function validateRuntime(
  values,
  outputs,
  { cdn = false, ingress = 'direct' } = {}
) {
  if (!values || Array.isArray(values) || typeof values !== 'object')
    fail('Runtime settings must be an object.');
  for (const [key, value] of Object.entries(values)) {
    if (typeof value !== 'string' || /REPLACE_WITH|example\.com/.test(value)) {
      fail(`Fill runtime setting ${key}`);
    }
  }
  if (
    !/^shpna_sfpub_v1_[A-Za-z0-9_-]{22}_[A-Za-z0-9_-]{43}$/.test(
      values.NEXT_PUBLIC_API_KEY ?? ''
    )
  ) {
    fail('NEXT_PUBLIC_API_KEY must be a PUBLIC Headless token.');
  }
  if ((values.STOREFRONT_SESSION_SECRET?.length ?? 0) < 32)
    fail('Session secret must have at least 32 characters.');
  for (const [key, output] of Object.entries({
    NEXT_PUBLIC_APP_URL: 'app_url',
    NEXT_PUBLIC_GRAPHQL_URL: 'graphql_url',
    NEXT_PUBLIC_IAM_URL: 'iam_url',
    NEXT_PUBLIC_PET_ASSISTANT_URL: 'pet_assistant_url',
  })) {
    if (values[key] !== outputs[output])
      fail(`${key} must match Terraform output ${output}`);
  }
  if (
    values.STOREFRONT_SERVER_GRAPHQL_URL &&
    !/^https?:\/\/[^/\s]+\/\S*$/.test(values.STOREFRONT_SERVER_GRAPHQL_URL)
  )
    fail('STOREFRONT_SERVER_GRAPHQL_URL must be an absolute HTTP URL.');
  // Behind the CDN worker (step B) a request may reach the node through one hop more.
  if (
    values.STOREFRONT_TRUSTED_PROXY_HOPS !== '1' &&
    !(
      (cdn || ingress === 'traefik') &&
      values.STOREFRONT_TRUSTED_PROXY_HOPS === '2'
    )
  )
    fail(
      cdn || ingress === 'traefik'
        ? 'Behind the CDN worker the theme trusts one or two proxy hops (measured on stage).'
        : 'The theme requires one trusted proxy hop for its direct Tunnel ingress.'
    );
  if (values.NEXT_PUBLIC_IAM_URL) {
    for (const key of [
      'NEXT_PUBLIC_IAM_APPLICATION_ID',
      'IAM_OAUTH_CLIENT_ID',
      'IAM_OAUTH_CLIENT_SECRET',
      'IAM_OAUTH_RESOURCE',
    ]) {
      if (!values[key]) fail(`${key} is required when IAM is enabled.`);
    }
    let callback;
    try {
      callback = new URL(values.IAM_OAUTH_REDIRECT_URI);
    } catch {
      fail('IAM_OAUTH_REDIRECT_URI must be an absolute HTTPS callback.');
    }
    if (
      callback.protocol !== 'https:' ||
      callback.username ||
      callback.password ||
      callback.search ||
      callback.hash ||
      callback.pathname !== '/auth/callback'
    )
      fail('IAM_OAUTH_REDIRECT_URI must be an absolute HTTPS callback.');
  }
}

export async function verifyHeadlessOAuth(values, fetcher = fetch) {
  if (!values.NEXT_PUBLIC_IAM_URL) return;
  const base = `${values.NEXT_PUBLIC_IAM_URL}/auth/applications/${encodeURIComponent(values.NEXT_PUBLIC_IAM_APPLICATION_ID)}/headless/v1`;
  const credentials = Buffer.from(
    `${encodeURIComponent(values.IAM_OAUTH_CLIENT_ID)}:${encodeURIComponent(values.IAM_OAUTH_CLIENT_SECRET)}`
  ).toString('base64');
  const response = await fetcher(`${base}/configuration`, {
    headers: {
      Authorization: `Basic ${credentials}`,
      'shopana-end-user-ip': '127.0.0.1',
      'User-Agent': 'Mozilla/5.0 ShopanaThemeDeploy',
    },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok)
    fail(`Headless IAM client preflight failed: HTTP ${response.status}.`);
  const configuration = await response.json();
  if (!configuration.methods) fail('Headless IAM configuration is invalid.');
  if (
    new URL(values.IAM_OAUTH_REDIRECT_URI).origin !==
      values.NEXT_PUBLIC_APP_URL &&
    configuration.methods.social?.length
  )
    fail('Social sign-in requires a callback on the theme origin.');
}

export function validateBackend(gateway, runtime, traefik, networkId, values) {
  for (const [name, service] of [
    ['storefront ingress', gateway],
    ['runtime-core-api', runtime],
    ['traefik', traefik],
  ]) {
    if (
      !service.Spec.TaskTemplate.Networks?.some(
        (network) => network.Target === networkId
      )
    ) {
      fail(`${name} must be connected to the existing backend edge overlay.`);
    }
  }
  const env = (service, key) =>
    service.Spec.TaskTemplate.ContainerSpec.Env?.find((value) =>
      value.startsWith(`${key}=`)
    )?.slice(key.length + 1);
  if (env(gateway, 'STOREFRONT_TRUSTED_PROXY_HOPS') !== '2') {
    fail(
      'Backend gateway must trust two proxy hops for the Cloudflare → Traefik route.'
    );
  }
  if (
    values.NEXT_PUBLIC_IAM_URL &&
    env(runtime, 'IAM_PUBLIC_BASE_URL') !== values.NEXT_PUBLIC_IAM_URL
  ) {
    fail(
      'Backend IAM_PUBLIC_BASE_URL differs from NEXT_PUBLIC_IAM_URL; use the existing canonical IAM origin.'
    );
  }
}

async function main() {
  const [action, profile = 'stage', flag, context, imageSource] =
    process.argv.slice(2);
  if (
    !['init', 'check', 'deploy', 'status', 'smoke'].includes(action) ||
    !['stage', 'production'].includes(profile) ||
    (flag && (flag !== '--context' || !context)) ||
    (imageSource &&
      (imageSource !== '--preloaded' ||
        !['check', 'deploy'].includes(action))) ||
    process.argv.length > 7
  ) {
    fail(
      'Usage: node scripts/deploy-theme.mjs init|check|deploy|status|smoke stage|production [--context NAME] [--preloaded]'
    );
  }
  const directory = resolve(root, 'deploy/environments', profile);
  const envPath = resolve(directory, 'deploy.env');
  const runtimePath = resolve(directory, 'server-env.json');
  const staticPath = resolve(directory, 'static-env.json');
  const launcher = readFileSync(resolve(root, 'deploy/runtime/start.cjs'));
  const staticLauncher = readFileSync(
    resolve(root, 'deploy/runtime/start-static.cjs')
  );
  const stack = `shopana-theme-${profile}`;
  if (action === 'init') {
    if (!existsSync(envPath)) {
      writeFileSync(
        envPath,
        readFileSync(`${envPath}.example`, 'utf8').replace(
          'REPLACE_WITH_CONTENT_HASH',
          hash(launcher).slice(0, 12)
        ),
        { mode: 0o600, flag: 'wx' }
      );
    }
    // The internal token of hits is in both secrets: the theme sends it, the coordinator takes it.
    const internalToken = existsSync(runtimePath)
      ? readJson(runtimePath).STOREFRONT_STATIC_COORDINATOR_TOKEN
      : randomBytes(48).toString('base64url');
    if (!existsSync(runtimePath)) {
      const values = readJson(`${runtimePath}.example`);
      values.STOREFRONT_SESSION_SECRET = randomBytes(48).toString('base64url');
      values.STOREFRONT_STATIC_COORDINATOR_TOKEN = internalToken;
      writeFileSync(runtimePath, `${JSON.stringify(values, null, 2)}\n`, {
        mode: 0o600,
        flag: 'wx',
      });
    }
    if (!existsSync(staticPath)) {
      const values = readJson(`${staticPath}.example`);
      values.STATIC_OPERATOR_TOKEN = randomBytes(48).toString('base64url');
      values.STOREFRONT_STATIC_COORDINATOR_TOKEN =
        internalToken ?? 'REPLACE_WITH_THE_TOKEN_OF_SERVER_ENV';
      writeFileSync(staticPath, `${JSON.stringify(values, null, 2)}\n`, {
        mode: 0o600,
        flag: 'wx',
      });
    }
    console.log(
      `Prepared deploy/environments/${profile}/{deploy.env,server-env.json,static-env.json}; fill the remaining runtime credentials. Existing files were preserved.`
    );
    return;
  }
  if (action === 'status') {
    if (!context) fail('Pass --context NAME explicitly.');
    for (const args of [
      ['stack', 'services', stack],
      ['stack', 'ps', stack, '--no-trunc'],
    ]) {
      execFileSync('docker', ['--context', context, ...args], {
        cwd: root,
        stdio: 'inherit',
        timeout: 30_000,
      });
    }
    return;
  }
  const settings = parseEnv(readFileSync(envPath, 'utf8'));
  settings.LAUNCHER_CONFIG = `${stack}-launcher-${hash(launcher).slice(0, 12)}`;
  settings.STATIC_LAUNCHER_CONFIG = `${stack}-static-launcher-${hash(staticLauncher).slice(0, 12)}`;
  settings.R2_FETCH_CONFIG = `${stack}-r2-fetch-${hash(readFileSync(resolve(root, 'deploy/runtime/r2-fetch.cjs'))).slice(0, 12)}`;
  const values = readJson(runtimePath);
  const staticValues = readJson(staticPath);
  validateStaticEnv(staticValues, values);
  const run = (binary, args, options = {}) => {
    try {
      return execFileSync(binary, args, {
        cwd: root,
        encoding: 'utf8',
        timeout: 120_000,
        maxBuffer: 16 * 1024 * 1024,
        env: { ...process.env, ...settings },
        stdio: ['pipe', 'pipe', 'pipe'],
        ...options,
      });
    } catch {
      // CLI stderr can include secret JSON or Terraform output. Never echo it.
      fail(
        `${binary} ${args.slice(0, 2).join(' ')} failed. Check connectivity, registry credentials and local Terraform state; secret output was suppressed.`
      );
    }
  };
  const terraform = (...args) =>
    run('terraform', [
      `-chdir=deploy/terraform/environments/${profile}`,
      ...args,
    ]);
  const outputs = Object.fromEntries(
    ['app_url', 'graphql_url', 'iam_url', 'pet_assistant_url'].map((name) => [
      name,
      terraform('output', '-raw', name).trim(),
    ])
  );
  validateRuntime(values, outputs, {
    cdn: settings.STATIC_CDN === 'on',
    ingress: settings.THEME_INGRESS,
  });
  if (
    settings.STATIC_STORE &&
    !(
      values.STOREFRONT_STATIC_S3_ACCESS_KEY_ID &&
      values.STOREFRONT_STATIC_S3_SECRET_ACCESS_KEY
    )
  )
    fail(
      'STATIC_STORE needs the read key of its bucket in server-env.json (Terraform output static_site_read_keys of zone/).'
    );
  if (action === 'smoke') {
    await smoke(values, fetch, { cdn: settings.STATIC_CDN === 'on' });
    return;
  }
  if (
    settings.STATIC_STORE &&
    !(
      staticValues.STOREFRONT_STATIC_S3_ACCESS_KEY_ID &&
      staticValues.STOREFRONT_STATIC_S3_SECRET_ACCESS_KEY
    )
  )
    fail(
      'STATIC_STORE needs the write key of its bucket in static-env.json: the coordinator renders the pages into it.'
    );
  if (!context)
    fail(
      'Pass --context NAME explicitly; the current/default Docker context is never used.'
    );
  const docker = (...args) => run('docker', ['--context', context, ...args]);
  const info = JSON.parse(docker('info', '--format', '{{json .Swarm}}'));
  if (info.LocalNodeState !== 'active' || !info.ControlAvailable)
    fail('The selected context must point to a manager of the existing Swarm.');
  const nodes = JSON.parse(
    docker('node', 'inspect', ...docker('node', 'ls', '-q').trim().split(/\s+/))
  );
  const eligible = nodes.filter(
    (node) =>
      node.Status.State === 'ready' &&
      node.Spec.Availability === 'active' &&
      node.Description.Platform.OS === 'linux' &&
      (settings.IMAGE_ARCHITECTURE === 'arm64'
        ? ['arm64', 'aarch64']
        : ['amd64', 'x86_64']
      ).includes(node.Description.Platform.Architecture)
  );
  if (eligible.length < 3)
    fail(
      `At least three ready, active linux/${settings.IMAGE_ARCHITECTURE} nodes are required for start-first connector updates.`
    );
  if (
    !eligible.some((node) => node.Spec.Labels?.['shopana.runtime'] === 'theme')
  )
    fail('A ready theme node matching IMAGE_ARCHITECTURE is required.');
  const staticNodes = eligible.filter(
    (node) => node.Spec.Labels?.['shopana.static'] === 'true'
  );
  if (
    staticNodes.length !== 1 ||
    staticNodes[0].Spec.Labels?.['shopana.runtime'] !== 'theme'
  )
    fail(
      'Label exactly one theme node shopana.static=true for the coordinator volume.'
    );
  const network = JSON.parse(
    docker('network', 'inspect', settings.BACKEND_NETWORK)
  )[0];
  if (network.Driver !== 'overlay' || network.Scope !== 'swarm')
    fail('BACKEND_NETWORK must be an existing Swarm overlay.');
  const [gateway, runtime, traefik] = JSON.parse(
    docker(
      'service',
      'inspect',
      `shopana-${profile}-app_${settings.STOREFRONT_API_SERVICE}`,
      `shopana-${profile}-app_runtime-core-api`,
      `shopana-${profile}-platform_traefik`
    )
  );
  validateBackend(gateway, runtime, traefik, network.Id, values);
  await verifyHeadlessOAuth(values);
  const routeConfig = traefik.Spec.TaskTemplate.ContainerSpec.Configs?.find(
    (config) => config.File?.Name === '/etc/traefik/routes.yml'
  );
  if (!routeConfig)
    fail('Existing Traefik must mount /etc/traefik/routes.yml.');
  const routes = Buffer.from(
    JSON.parse(docker('config', 'inspect', routeConfig.ConfigID))[0].Spec.Data,
    'base64'
  ).toString('utf8');
  for (const key of [
    'storefront_api_host_header',
    'pet_assistant_host_header',
  ]) {
    const hostname = terraform('output', '-raw', key).trim();
    if (hostname && !routes.includes(`Host(\`${hostname}\`)`)) {
      fail(`Existing Traefik has no Host router for Terraform output ${key}.`);
    }
  }
  const trusted = traefik.Spec.TaskTemplate.ContainerSpec.Args?.find((arg) =>
    arg.startsWith('--entrypoints.web.forwardedHeaders.trustedIPs=')
  )
    ?.split('=')[1]
    ?.split(',');
  if (
    !network.IPAM?.Config?.some((config) => trusted?.includes(config.Subnet))
  ) {
    fail(
      'Existing Traefik must trust forwarded headers from the backend edge subnet.'
    );
  }
  docker('stack', 'config', '-c', 'deploy/swarm/theme.yml');
  if (imageSource === '--preloaded') {
    const cached = JSON.parse(
      docker('image', 'inspect', settings.THEME_IMAGE)
    )[0];
    if (
      cached.Os !== 'linux' ||
      cached.Architecture !== settings.IMAGE_ARCHITECTURE ||
      !cached.RepoDigests?.includes(settings.THEME_IMAGE)
    )
      fail(
        `The exact linux/${settings.IMAGE_ARCHITECTURE} digest must be preloaded on the manager and every eligible node.`
      );
  } else {
    validateImagePlatform(
      JSON.parse(
        docker('manifest', 'inspect', '--verbose', settings.THEME_IMAGE)
      ),
      settings.IMAGE_ARCHITECTURE
    );
  }
  console.log(
    `Preflight passed: ${context}, existing Swarm, ${eligible.length} nodes, ${settings.BACKEND_NETWORK}, separate stack ${stack}.`
  );
  if (action === 'check') return;

  const ensureSecret = (name, data) => {
    const digest = hash(data);
    const names = docker('secret', 'ls', '--format', '{{.Name}}')
      .trim()
      .split('\n');
    if (names.includes(name)) {
      const existing = JSON.parse(docker('secret', 'inspect', name))[0];
      if (existing.Spec.Labels?.['shopana.theme.sha256'] !== digest) {
        fail(
          `Secret ${name} exists with different or unverified content. Set a new versioned name in deploy.env; secrets are never overwritten.`
        );
      }
      return;
    }
    run(
      'docker',
      [
        '--context',
        context,
        'secret',
        'create',
        '--label',
        `shopana.theme.sha256=${digest}`,
        name,
        '-',
      ],
      { input: data }
    );
  };
  const token = terraform('output', '-raw', 'tunnel_token').trim();
  if (!token) fail('The local Terraform state has no tunnel token.');
  ensureSecret(settings.SERVER_ENV_SECRET, readFileSync(runtimePath));
  ensureSecret(settings.STATIC_ENV_SECRET, readFileSync(staticPath));
  ensureSecret(settings.TUNNEL_SECRET, token);
  // The image the theme ran before: a new one is rendered whole by the coordinator.
  let previousImage = null;
  try {
    previousImage = JSON.parse(
      execFileSync(
        'docker',
        [
          '--context',
          context,
          'service',
          'inspect',
          `${stack}_theme`,
          '--format',
          '{{json .Spec.TaskTemplate.ContainerSpec.Image}}',
        ],
        { encoding: 'utf8', timeout: 30_000, stdio: ['pipe', 'pipe', 'pipe'] }
      )
    );
  } catch {
    // The first deploy of the stack.
  }
  docker(
    'stack',
    'deploy',
    '--with-registry-auth',
    '--resolve-image',
    imageSource === '--preloaded' ? 'never' : 'always',
    '--detach=true',
    '-c',
    'deploy/swarm/theme.yml',
    stack
  );
  console.log(`Deployed ${stack}; waiting up to 10 minutes for its services.`);
  const replicas = {
    [`${stack}_theme`]: `${settings.THEME_REPLICAS}/${settings.THEME_REPLICAS}`,
    [`${stack}_cloudflared`]: '2/2',
    [`${stack}_theme-static`]: '1/1',
  };
  const deadline = Date.now() + 600_000;
  while (Date.now() < deadline) {
    const services = JSON.parse(
      docker('service', 'inspect', ...Object.keys(replicas))
    );
    for (const name of [`${stack}_theme`, `${stack}_theme-static`]) {
      if (
        services.find((service) => service.Spec.Name === name).Spec.TaskTemplate
          .ContainerSpec.Image !== settings.THEME_IMAGE
      )
        fail(`${name} did not adopt the requested digest.`);
    }
    for (const service of services) {
      if (
        [
          'paused',
          'rollback_started',
          'rollback_paused',
          'rollback_completed',
        ].includes(service.UpdateStatus?.State)
      ) {
        fail(
          `${service.Spec.Name}: ${service.UpdateStatus.State}. Inspect service ps/logs; the requested deployment did not succeed.`
        );
      }
    }
    const summary = docker(
      'stack',
      'services',
      stack,
      '--format',
      '{{.Name}} {{.Replicas}}'
    ).trim();
    const stable = services.every(
      (service) =>
        !service.UpdateStatus || service.UpdateStatus.State === 'completed'
    );
    if (stable && hasReadyReplicas(summary, replicas)) {
      const tasks = JSON.parse(
        docker(
          'inspect',
          ...docker(
            'stack',
            'ps',
            stack,
            '--filter',
            'desired-state=running',
            '-q'
          )
            .trim()
            .split(/\s+/)
        )
      );
      if (
        tasks.length === Number(settings.THEME_REPLICAS) + 3 &&
        tasks.every(
          (task) =>
            task.Status.State === 'running' &&
            Date.now() - Date.parse(task.Status.Timestamp) > 90_000
        )
      ) {
        console.log(summary);
        await smoke(values, fetch, { cdn: settings.STATIC_CDN === 'on' });
        if (previousImage !== settings.THEME_IMAGE) {
          const requestId = await requestFullBuild(
            values.NEXT_PUBLIC_APP_URL,
            staticValues.STATIC_OPERATOR_TOKEN,
            settings.THEME_IMAGE
          );
          console.log(
            `New image: full build ${requestId} queued by the coordinator.`
          );
        }
        return;
      }
    }
    await delay(5000);
  }
  fail(
    'Deployment did not converge within 10 minutes; inspect stack ps and service logs.'
  );
}

/**
 * The theme on its public address (step A of the static site): a generated page from the
 * static site when it has one (`x-shopana-static: hit`, its ETag, 304 for it: the first deploy
 * renders it only after the smoke), an unknown one rendered live (`miss`, no-store), the public
 * settings inline, no private value in either, same-origin GraphQL and IAM discovery.
 */
export async function smoke(values, fetcher = fetch, { cdn = false } = {}) {
  const get = (path, options = {}) =>
    fetcher(new URL(path, values.NEXT_PUBLIC_APP_URL), {
      ...options,
      redirect: 'manual',
      signal: AbortSignal.timeout(30_000),
    });
  const secrets = [
    'STOREFRONT_SESSION_SECRET',
    'IAM_OAUTH_CLIENT_SECRET',
    'STOREFRONT_STATIC_S3_SECRET_ACCESS_KEY',
  ]
    .map((key) => values[key])
    .filter(Boolean);
  const assertPrivate = (body, what) => {
    if (secrets.some((secret) => body.includes(secret)))
      fail(`Private runtime configuration leaked into ${what}.`);
  };

  const page = await get('/');
  if (
    !page.ok ||
    !(page.headers.get('content-type') ?? '').includes('text/html')
  )
    fail(`Theme smoke failed: HTTP ${page.status}`);
  const hit = page.headers.get('x-shopana-static') === 'hit';
  const html = await page.text();
  if (!html.includes(values.NEXT_PUBLIC_API_KEY))
    fail('The home page lacks the public runtime configuration.');
  assertPrivate(html, hit ? 'static HTML' : 'SSR HTML');
  if (
    values.STOREFRONT_SERVER_GRAPHQL_URL &&
    html.includes(values.STOREFRONT_SERVER_GRAPHQL_URL)
  )
    fail('The server GraphQL address leaked into the home page.');
  if (hit) {
    const directives = (page.headers.get('cache-control') ?? '')
      .split(',')
      .map((value) => value.trim());
    if (
      !['public', 'max-age=0', 'must-revalidate'].every((value) =>
        directives.includes(value)
      ) ||
      directives.some(
        (value) =>
          !['public', 'max-age=0', 'must-revalidate', 'no-transform'].includes(
            value
          )
      )
    )
      fail('A static page must be revalidated on every load.');
    const etag = page.headers.get('etag');
    if (!etag) fail('A static page must have an ETag.');
    const again = await get('/', { headers: { 'if-none-match': etag } });
    if (again.status !== 304)
      fail(`If-None-Match must answer 304 (HTTP ${again.status}).`);
  }
  if (cdn && hit) {
    // Step B: the second load of a page comes from the cache of the CDN, auth never does.
    const cached = await get('/');
    await cached.body?.cancel();
    if (cached.headers.get('cf-cache-status') !== 'HIT')
      fail(
        `The CDN must answer a page it has seen (cf-cache-status: ${cached.headers.get('cf-cache-status')}).`
      );
    const login = await get('/auth/login');
    await login.body?.cancel();
    if (login.headers.get('cf-cache-status') === 'HIT')
      fail('/auth/login must never come from the cache of the CDN.');
  }

  const missing = await get(`/products/smoke-${Date.now().toString(36)}`);
  if (missing.headers.get('x-shopana-static') !== 'miss')
    fail(
      'A page without a file must be rendered live (x-shopana-static: miss).'
    );
  if (!/no-store/.test(missing.headers.get('cache-control') ?? ''))
    fail('SSR HTML must use Cache-Control: no-store.');
  const rendered = await missing.text();
  if (!rendered.includes(values.NEXT_PUBLIC_API_KEY))
    fail('SSR documents lack the public runtime configuration.');
  assertPrivate(rendered, 'SSR HTML');

  const coordinator = await get('/__builder/api/health');
  if (!coordinator.ok || (await coordinator.json()).ok !== true)
    fail(
      `The coordinator must answer /__builder/api/health (HTTP ${coordinator.status}).`
    );

  const api = await get('/graphql', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: values.NEXT_PUBLIC_APP_URL,
      'x-shopana-storefront-access-token': values.NEXT_PUBLIC_API_KEY,
    },
    body: JSON.stringify({ query: '{ __typename }' }),
  });
  if (!api.ok || (await api.json()).data?.__typename !== 'Query')
    fail('Same-origin GraphQL smoke failed.');
  if (values.NEXT_PUBLIC_IAM_URL) {
    const path = `/auth/applications/${encodeURIComponent(values.NEXT_PUBLIC_IAM_APPLICATION_ID)}`;
    const response = await get(
      `${values.NEXT_PUBLIC_IAM_URL}/.well-known/oauth-authorization-server${path}`
    );
    if (
      !response.ok ||
      (await response.json()).issuer !== `${values.NEXT_PUBLIC_IAM_URL}${path}`
    ) {
      fail('Canonical IAM discovery/issuer smoke failed.');
    }
  }
  console.log(
    'Smoke passed: the home page (a static hit with ETag and 304 once the coordinator rendered it), live render of a missing page, public and private settings, the coordinator, same-origin GraphQL and canonical IAM discovery. Interactive login and agent streaming still require a browser check.'
  );
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
