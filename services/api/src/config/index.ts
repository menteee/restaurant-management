export interface AppConfig {
  branchId: string;
  currency: string;
  taxRateBps: number;
  timezone: string;
  port: number;
  host: string;
  webOrigin: string;
  dbAdapter: 'memory' | 'postgres' | 'firestore';
  databaseUrl: string;
  dbSsl: boolean;
  dbAutoMigrate: boolean;
  paymentProvider: 'mock' | 'upi_qr' | 'card_gateway';
  jwtSecret: string;
  qrTokenSecret: string;
  visionWebhookSecret: string;
  deviceKioskKey: string;
  deviceDisplayKey: string;
  escalationIntervalMs: number;
}

export function loadConfig(): AppConfig {
  const databaseUrl = process.env.DATABASE_URL ?? '';
  const explicitAdapter = process.env.DB_ADAPTER as AppConfig['dbAdapter'] | undefined;
  const dbAdapter: AppConfig['dbAdapter'] =
    explicitAdapter ?? (databaseUrl ? 'postgres' : 'memory');

  return {
    branchId: process.env.BRANCH_ID ?? 'branch_01',
    currency: process.env.DEFAULT_CURRENCY ?? 'INR',
    taxRateBps: Number(process.env.TAX_RATE_BPS ?? 500),
    timezone: process.env.TIMEZONE ?? 'Asia/Kolkata',
    port: Number(process.env.API_PORT ?? process.env.PORT ?? 4000),
    host: process.env.API_HOST ?? '0.0.0.0',
    webOrigin: process.env.WEB_ORIGIN ?? '*',
    dbAdapter,
    databaseUrl,
    dbSsl:
      process.env.DB_SSL === 'true' ||
      databaseUrl.includes('sslmode=require') ||
      databaseUrl.includes('neon.tech') ||
      databaseUrl.includes('supabase.co'),
    dbAutoMigrate: process.env.DB_AUTO_MIGRATE !== 'false',
    paymentProvider: (process.env.PAYMENT_PROVIDER as AppConfig['paymentProvider']) ?? 'mock',
    jwtSecret: process.env.JWT_SECRET ?? 'dev-only-jwt-secret-change-me',
    qrTokenSecret: process.env.QR_TOKEN_SECRET ?? 'dev-only-qr-secret-change-me',
    visionWebhookSecret: process.env.VISION_WEBHOOK_SECRET ?? 'dev-only-vision-secret-change-me',
    deviceKioskKey: process.env.DEVICE_KIOSK_KEY ?? 'dev-kiosk-key',
    deviceDisplayKey: process.env.DEVICE_DISPLAY_KEY ?? 'dev-display-key',
    escalationIntervalMs: Number(process.env.ESCALATION_INTERVAL_MS ?? 10000),
  };
}
