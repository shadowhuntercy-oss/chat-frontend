/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string
  readonly VITE_PUSHER_KEY?: string
  readonly VITE_PUSHER_CLUSTER?: string
  readonly VITE_VAPID_PUBLIC_KEY?: string
  readonly VITE_ENVIRONMENT?: string
  readonly VITE_AWS_REGION?: string
  readonly VITE_S3_BUCKET?: string
  readonly VITE_CLOUDFRONT_DISTRIBUTION_ID?: string
  readonly VITE_SITE_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
