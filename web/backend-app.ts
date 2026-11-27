import path from 'path'
import { AppCache } from '../server/src/utils/cache.utils.js'
import { DatabaseWrapper } from '../server/src/db.js'
import logger from '../server/src/logger.js'
import { CONFIG } from '../server/src/config.js'
import { runFullSyncSequence, syncUp, type MediaKind } from '../server/src/sync.js'
import {
  initializeDatabase,
  initializeMangaDatabase,
  initializeTvDatabase,
  initializeAsmrDatabase,
} from '../server/src/db/ddl.js'
import type { JasmrApi } from '../server/src/providers/asmr/asmr.types.js'
import type { MangaProvider } from '../server/src/providers/manga/manga.types.js'
import type { TvProvider } from '../server/src/providers/tv.types.js'
import { loadRemoteProviders } from '../server/src/providers/remote-loader.js'
import { resolveRegistrySources } from '../server/src/providers/registry-sources.js'
import { loadStoredRegistries } from '../server/src/providers/registry-store.js'
import type { ProviderCatalogItem, RemoteProxyRule } from '../server/src/providers/remote-types.js'
import type { Provider } from '../server/src/providers/provider.interface.js'
import { createHonoApp } from '../server/src/app-hono.js'
import { startWatchlistDiscovery, stopWatchlistDiscovery } from '../server/src/lib/watchlist-discovery.js'
import { checkAnilistStatus } from '../server/src/lib/anilist/index.js'
import { offlineDb } from '../server/src/lib/offline-db/index.js'
import { requestMalImportCancel } from '../server/src/lib/mal-import.js'
import { ProfileStore } from '../server/src/profiles.js'
import { profileScope, profileService } from '../server/src/profile-scope.js'
import { initFrozen } from '../server/src/frozen.js'
import { closeTrackerActivityStreams } from '../server/src/hono/tracker-activity.js'
import { cookieHeader } from './shims/cookie-jar.js'

let db: DatabaseWrapper
let mangaDb: DatabaseWrapper
let tvDb: DatabaseWrapper
let asmrDb: DatabaseWrapper
let bootSyncing = true
let profiles: ProfileStore | undefined

const apiCache = new AppCache({ ttlSeconds: 3600, maxKeys: 5000 })
const providers: Record<string, Provider> = {}
const mangaProviders: Record<string, MangaProvider> = {}
const tvProviders: Record<string, TvProvider> = {}
const asmrProviders: Record<string, JasmrApi> = {}
let proxyRules: RemoteProxyRule[] = []
let remoteCatalog: ProviderCatalogItem[] = []

const remoteFolder = CONFIG.IS_DEV ? CONFIG.REMOTE_FOLDER_DEV : CONFIG.REMOTE_FOLDER_PROD

function replace<T>(target: Record<string, T>, next: Record<string, T>) {
  for (const key of Object.keys(target)) if (!(key in next)) delete target[key]
  Object.assign(target, next)
}

async function refreshRemoteProviders(): Promise<ProviderCatalogItem[]> {
  const stored = await loadStoredRegistries(db && !db.isClosedCheck() ? db : null)
  const { enabled } = resolveRegistrySources(stored)
  const registryUrls = enabled.map((source) => source.url)
  if (registryUrls.length === 0) return remoteCatalog
  try {
    const enabledProviders = CONFIG.PROVIDER_ENABLED.split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
    const result = await loadRemoteProviders({ cache: apiCache, registryUrls, enabledProviders })
    if (!result.registryLoaded) {
      logger.warn('remote providers registry unavailable, keeping current set')
      return remoteCatalog
    }
    replace(providers, result.providers)
    replace(mangaProviders, result.mangaProviders)
    replace(tvProviders, result.tvProviders)
    replace(asmrProviders, result.asmrProviders)
    proxyRules = result.proxyRules
    remoteCatalog = result.catalog
    logger.info({ count: result.catalog.filter((c) => c.loaded).length }, 'remote providers refreshed')
  } catch (err) {
    logger.error({ err }, 'remote providers refresh failed')
  }
  return remoteCatalog
}

async function runSyncSequence(
  database: DatabaseWrapper,
  mangaDatabase: DatabaseWrapper,
  preferredProvider?: 'github' | 'google' | 'rclone' | 'none'
) {
  await runFullSyncSequence(
    {
      db: database,
      mangaDb: mangaDatabase,
      tvDb: profileScope.getStore()?.dbs?.tvDb ?? tvDb,
      asmrDb: profileScope.getStore()?.dbs?.asmrDb ?? asmrDb,
    },
    { remoteFolder, preferredProvider }
  )
}

const app = createHonoApp(
  () => ({ shuttingDown: false, dbReady: !!db }),
  () => ({ shuttingDown: false, dbsReady: !!db && !!mangaDb && !!tvDb && !!asmrDb, bootSyncing }),
  () => ({ db, mangaDb, tvDb, asmrDb }),
  {
    initializeDatabase,
    setDb: (newDb) => {
      const scoped = profileScope.getStore()?.dbs
      if (scoped) scoped.db = newDb
      if (!scoped || profileScope.getStore()?.id === 'default') db = newDb
    },
  },
  { getCatalog: () => remoteCatalog, refresh: refreshRemoteProviders },
  runSyncSequence,
  {
    getApiCache: profileService(() => new AppCache({ ttlSeconds: 3600, maxKeys: 5000 })),
    getProviders: () => providers,
    getMangaProvider: (name) => mangaProviders[name],
    getTvProvider: (name) => tvProviders[name],
    getProxyRules: () => proxyRules,
    getAsmrProvider: (name) => asmrProviders[name],
  },
  () => profiles
)

let providersReady: Promise<unknown> = Promise.resolve()

export async function boot() {
  const name = (prod: string) => path.join(CONFIG.ROOT, prod)
  db = await initializeDatabase(name(CONFIG.DB_NAME_PROD))
  mangaDb = await initializeMangaDatabase(name(CONFIG.MANGA_DB_NAME_PROD))
  tvDb = await initializeTvDatabase(name(CONFIG.TV_DB_NAME_PROD))
  asmrDb = await initializeAsmrDatabase(name(CONFIG.ASMR_DB_NAME_PROD))

  profiles = new ProfileStore()
  profiles.attachDefault({ db, mangaDb, tvDb, asmrDb })
  profiles.onOpen = async (dbs) => {
    await initFrozen(dbs.db)
    await runFullSyncSequence(dbs, { remoteFolder }).catch((err) =>
      logger.error({ err }, 'Profile boot sync failed')
    )
    if (!profileScope.getStore()?.deleted) startWatchlistDiscovery(() => dbs.db)
  }
  profiles.onDelete = (dbs) => {
    stopWatchlistDiscovery()
    requestMalImportCancel()
    closeTrackerActivityStreams(dbs.db)
  }
  profileScope.run(profiles.scope('default'), () => startWatchlistDiscovery(() => db))

  await offlineDb.init(db)
  if (await offlineDb.checkWeeklyUpdateDue(db)) {
    offlineDb.executeScheduledUpdate(db).catch((err) => {
      logger.warn({ err: err?.message }, 'Startup scheduled offline database update failed')
    })
  }
  await initFrozen(db)
  checkAnilistStatus().catch(() => {})

  setInterval(() => {
    refreshRemoteProviders().catch((err) => logger.error({ err }, 'periodic providers refresh failed'))
  }, CONFIG.PROVIDER_REPO_REFRESH_MS)

  profiles
    .each(async (dbs, profile) => {
      if (profile.id === 'default') await runFullSyncSequence(dbs, { remoteFolder })
    })
    .catch((err) => logger.error({ err }, 'background boot sync failed'))
    .finally(() => {
      bootSyncing = false
    })
  providersReady = refreshRemoteProviders().catch((err) =>
    logger.error({ err }, 'background providers refresh failed')
  )

  let syncing = false
  setInterval(async () => {
    if (syncing) return
    syncing = true
    try {
      await profiles!.each(async (dbs) => {
        const kinds = { anime: dbs.db, manga: dbs.mangaDb, tv: dbs.tvDb, asmr: dbs.asmrDb }
        for (const kind of Object.keys(kinds) as MediaKind[]) await syncUp(kinds[kind], kind, remoteFolder)
      })
    } catch (err) {
      logger.error({ err }, 'Profile sync failed')
    } finally {
      syncing = false
    }
  }, 300000)

  // Each page load is a fresh server start; answering before the first provider
  // load would hand the UI an empty provider list that it then caches.
  const firstLoad = Promise.race([providersReady, new Promise((r) => setTimeout(r, 15000))])
  return {
    fetch: async (req: Request) => {
      await firstLoad
      // a standalone Headers object may carry Cookie; a Request's own headers may not
      const headers = new Headers(req.headers)
      const jar = cookieHeader()
      if (jar) headers.set('cookie', jar)
      Object.defineProperty(req, 'headers', { value: headers })
      return app.fetch(req)
    },
    providersReady: () => providersReady,
  }
}
