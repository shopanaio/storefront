import path from 'node:path';
import { reactRouter } from '@react-router/dev/vite';
import { PUBLIC_ENV_GLOBAL } from './public-env';
import {
  defaultClientConditions,
  defaultServerConditions,
  loadEnv,
  type Alias,
  type AliasOptions,
  type Plugin,
  type UserConfig,
  type UserConfigFnObject,
} from 'vite';

/** The export condition that resolves `@shopana/storefront/*` facades to React Router. */
export const RUNTIME_CONDITION = 'react-router';

export interface CreateRuntimeViteConfigOptions {
  /**
   * The generated runtime directory: the Vite root, a child of the theme package. `.runtime`
   * of the working directory (the theme package the CLI runs in) by default.
   */
  runtimeDir?: string;
  /**
   * The theme's Vite options: plugins, conditions, aliases, `ssr.noExternal` and defines are
   * added to the runtime's, other options override them.
   */
  config?: UserConfig;
}

/** `./App?client-files`, or `?client-files=with-dynamic-imports`. */
const CLIENT_FILES_QUERY = /\?client-files(=with-dynamic-imports)?$/;
const CLIENT_FILES_ID = '\0shopana-client-files:';

/**
 * `import files from './App?client-files'`: the addresses of the files the browser fetches to
 * run a module, its chunk and the chunks that one imports, for the server to name in the
 * document (`RuntimeAppDefinition.hydrationFiles`). With `=with-dynamic-imports`, also those of
 * the modules it imports dynamically itself (a page definition and its template).
 *
 * Known in the server's build only, from the browser's build before it; empty in the browser's
 * own bundle and in the dev server, which has no chunks.
 */
function clientFiles(): Plugin {
  let isBuild = false;
  let base = '/';
  /** Of the browser's build: the chunk of each module, and the chunks each chunk imports. */
  const chunkOfModule = new Map<string, string>();
  const importsOfChunk = new Map<string, readonly string[]>();
  const dynamicImportsOfModule = new Map<string, readonly string[]>();

  return {
    name: 'shopana-client-files',
    // Ahead of Vite's own resolution, which would take the query for the module's.
    enforce: 'pre',
    // One instance for the browser's build and the server's, which reads what the first kept.
    sharedDuringBuild: true,
    configResolved(config) {
      isBuild = config.command === 'build';
      base = config.base;
    },
    async resolveId(source, importer) {
      const query = CLIENT_FILES_QUERY.exec(source);
      if (!query) return undefined;
      const resolved = await this.resolve(
        source.slice(0, query.index),
        importer,
        { skipSelf: true }
      );
      if (!resolved) {
        this.error(`Cannot resolve "${source}" from "${importer}"`);
      }
      // `.js` at the end: the id of a JSON module must not read as JSON to Vite.
      return `${CLIENT_FILES_ID}${query[1] ? 'deep' : 'own'}:${resolved.id}.js`;
    },
    load(id) {
      if (!id.startsWith(CLIENT_FILES_ID)) return undefined;
      if (!isBuild || this.environment.name === 'client') {
        return 'export default [];';
      }
      if (chunkOfModule.size === 0) {
        this.warn(
          'No browser build before this one: "?client-files" imports are empty'
        );
        return 'export default [];';
      }
      const [scope, moduleId] = id
        .slice(CLIENT_FILES_ID.length, -'.js'.length)
        .split(/:(.*)/s);
      const files = new Set<string>();
      const add = (file: string) => {
        if (files.has(file)) return;
        files.add(file);
        importsOfChunk.get(file)?.forEach(add);
      };
      const own = chunkOfModule.get(moduleId);
      if (!own) {
        this.error(
          `"${moduleId}" is not in the browser's build: "?client-files" is for a module the browser loads`
        );
      }
      add(own);
      if (scope === 'deep') {
        for (const imported of dynamicImportsOfModule.get(moduleId) ?? []) {
          const file = chunkOfModule.get(imported);
          if (file) add(file);
        }
      }
      return `export default ${JSON.stringify(
        Array.from(files, (file) => `${base}${file}`)
      )};`;
    },
    generateBundle(_options, bundle) {
      if (this.environment.name !== 'client') return;
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue;
        importsOfChunk.set(chunk.fileName, chunk.imports);
        for (const moduleId of Object.keys(chunk.modules)) {
          chunkOfModule.set(moduleId, chunk.fileName);
          dynamicImportsOfModule.set(
            moduleId,
            this.getModuleInfo(moduleId)?.dynamicallyImportedIds ?? []
          );
        }
      }
    },
  };
}

/** Vite aliases in their list form; the object form is a list of prefixes. */
function toAliasList(alias: AliasOptions | undefined): Alias[] {
  if (!alias) return [];
  if (Array.isArray(alias)) return [...alias];
  return Object.entries(alias).map(([find, replacement]) => ({
    find,
    replacement: replacement as string,
  }));
}

function toList<T>(value: T | T[] | undefined): T[] {
  return value === undefined ? [] : Array.isArray(value) ? value : [value];
}

/**
 * The Vite config of a storefront under React Router. The theme package is the source root:
 * `@src` and `@codegen` resolve in it, its `public` directory is served, and its `.env` files
 * fill `process.env` for the dev server. Public settings come from the server environment at
 * runtime and are sent in the document before browser modules execute. No deployment keys or
 * URLs are embedded at build time. The `react-router` export condition selects
 * the React Router implementation of the storefront facades, and the `@shopana` packages are
 * bundled into the server build, so the runtime and the SDK share one module instance.
 */
export function createRuntimeViteConfig({
  runtimeDir = path.resolve('.runtime'),
  config = {},
}: CreateRuntimeViteConfigOptions = {}): UserConfigFnObject {
  const rootDir = path.dirname(path.resolve(runtimeDir));

  return ({ mode, command }) => {
    for (const [name, value] of Object.entries(loadEnv(mode, rootDir, ''))) {
      process.env[name] ??= value;
    }
    const {
      plugins = [],
      resolve,
      ssr,
      environments,
      define,
      ...rest
    } = config;

    // The theme's options extend these: its own conditions, aliases and defines are added, and
    // never take away the runtime condition or the theme aliases.
    return {
      ...rest,
      root: runtimeDir,
      envDir: rootDir,
      publicDir: rest.publicDir ?? path.join(rootDir, 'public'),
      plugins: [
        reactRouter(),
        ...(command === 'serve'
          ? [
              {
                name: 'shopana-dev-client-address',
                configureServer(server) {
                  server.middlewares.use((request, _response, next) => {
                    // The dev server is the direct peer: never trust forwarded client headers.
                    delete request.headers['x-forwarded-for'];
                    delete request.headers['x-real-ip'];
                    const address = request.socket.remoteAddress;
                    if (address) request.headers['x-forwarded-for'] = address;
                    next();
                  });
                },
              } satisfies import('vite').Plugin,
            ]
          : []),
        clientFiles(),
        ...plugins,
      ],
      resolve: {
        ...resolve,
        conditions: [
          RUNTIME_CONDITION,
          ...(resolve?.conditions ?? defaultClientConditions),
        ],
        alias: [
          { find: '@src', replacement: path.join(rootDir, 'src') },
          { find: '@codegen', replacement: path.join(rootDir, 'codegen') },
          ...toAliasList(resolve?.alias),
        ],
      },
      ssr: {
        ...ssr,
        noExternal:
          ssr?.noExternal === true
            ? true
            : [/^@shopana\//, ...toList(ssr?.noExternal)],
        resolve: {
          ...ssr?.resolve,
          conditions: [
            RUNTIME_CONDITION,
            ...(ssr?.resolve?.conditions ?? defaultServerConditions),
          ],
          externalConditions: [
            RUNTIME_CONDITION,
            ...(ssr?.resolve?.externalConditions ?? []),
          ],
        },
      },
      define,
      environments: {
        ...environments,
        client: {
          ...environments?.client,
          define: {
            ...define,
            ...environments?.client?.define,
            'process.env': `globalThis.${PUBLIC_ENV_GLOBAL}`,
          },
        },
      },
    };
  };
}
