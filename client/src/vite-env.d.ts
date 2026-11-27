interface ImportMetaEnv {
  readonly VITE_ANILIST_CLIENT_ID: string
  readonly BASE_URL: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

declare module '*.module.css' {
  const classes: { readonly [key: string]: string }
  export default classes
}

declare module '*.css' {
  const content: string
  export default content
}

declare const __DANGO_WEB__: boolean
declare const __DANGO_VERSION__: string
