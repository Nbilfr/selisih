import { createTelemetry, type Telemetry } from './telemetry.ts';

/** Next.js membundel instrumentation.ts terpisah dari halamannya, jadi pencatatnya dibagikan lewat globalThis. */
const shared = globalThis as { selisihTelemetry?: Telemetry };
export const telemetry = (): Telemetry => (shared.selisihTelemetry ??= createTelemetry({
  service: 'selisih',
  home: { site: 'selisih-omega.vercel.app', telusur: 'https://telusur-ivory.vercel.app/api/v1/traces' },
}));
