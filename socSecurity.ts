import crypto from 'crypto';
import dns from 'dns/promises';
import fs from 'fs';
import net from 'net';
import path from 'path';
import type express from 'express';
import type {
  AuditIntegrityReport,
  ProductionSecurityCheck,
  SocActiveSession,
  SocAlertProvider,
  SocBlockedIp,
  SocCategory,
  SocEvent,
  SocEventStatus,
  SocOverviewResponse,
  SocPolicy,
  SocSeverity,
  SocWebhookDispatchResult,
  SocWebhookStatusResponse,
  SocWebhookTestResponse,
  UserRole,
} from './src/types';

interface SocStore {
  events: SocEvent[];
  blockedIps: SocBlockedIp[];
  policy: SocPolicy;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const SOC_FILE = path.join(DATA_DIR, 'soc.json');
const MAX_SOC_EVENTS = 500;

const DEFAULT_SOC_POLICY: SocPolicy = {
  wafEnabled: true,
  autoBlockEnabled: true,
  bruteForceThreshold: 5,
  autoBlockDurationMinutes: 30,
  strictApiHeaders: true,
  alertOnRbacViolation: true,
};

// In-memory rolling failure windows for brute-force & WAF strike tracking
const loginFailureBuckets = new Map<string, number[]>();
const wafStrikeBuckets = new Map<string, number[]>();

export function getClientIp(req: express.Request): string {
  // Rely on Express req.ip (governed by app.set('trust proxy', 1)) to prevent X-Forwarded-For spoofing
  const raw = req.ip || req.socket?.remoteAddress || 'unknown';
  return String(raw).replace(/^::ffff:/, '');
}

export function isLoopbackIp(ip: string): boolean {
  const clean = String(ip || '').trim().replace(/^::ffff:/, '').toLowerCase();
  return clean === '127.0.0.1' || clean === '::1' || clean === 'localhost';
}

function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = String(rawIp || '').trim().replace(/^::ffff:/i, '').toLowerCase();
  if (!ip) return true;
  const ipVersion = net.isIP(ip);
  if (ipVersion === 4) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // Link-local & cloud metadata 169.254.169.254
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
    if (a >= 224) return true; // Multicast & reserved
    return false;
  }
  if (ipVersion === 6) {
    if (ip === '::' || ip === '::1') return true;
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true; // Unique local fc00::/7
    if (/^fe[89ab]/.test(ip)) return true; // Link-local fe80::/10
    if (ip.startsWith('ff')) return true; // Multicast
    return false;
  }
  return true;
}

export async function resolveSafePublicWebhookUrl(rawUrl: string): Promise<string | null> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.username || parsed.password) return null;
  if (parsed.protocol !== 'https:') return null;
  const hostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.localhost')
  ) {
    return null;
  }
  if (net.isIP(hostname)) {
    return isPrivateOrReservedIp(hostname) ? null : parsed.toString();
  }
  try {
    const records = await dns.lookup(hostname, { all: true });
    if (!records || records.length === 0) return null;
    if (records.some((r) => isPrivateOrReservedIp(r.address))) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

export function loadSocStore(): SocStore {
  ensureDataDir();
  if (!fs.existsSync(SOC_FILE)) {
    const initial: SocStore = {
      events: [
        {
          id: `soc-${crypto.randomBytes(4).toString('hex')}`,
          timestamp: new Date().toISOString(),
          severity: 'LOW',
          category: 'POLICY_CHANGE',
          ip: 'system',
          method: 'SYSTEM',
          path: '/soc/init',
          summary: 'SOC Security Patch diaktifkan (WAF, Brute-Force Guard, IP Blocklist & RBAC Monitor).',
          status: 'RESOLVED',
        },
      ],
      blockedIps: [],
      policy: { ...DEFAULT_SOC_POLICY },
    };
    saveSocStore(initial);
    return initial;
  }

  try {
    const raw = fs.readFileSync(SOC_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<SocStore>;
    const now = Date.now();
    const activeBlocked = Array.isArray(parsed.blockedIps)
      ? parsed.blockedIps.filter((b) => !b.expiresAt || new Date(b.expiresAt).getTime() > now)
      : [];
    return {
      events: Array.isArray(parsed.events) ? parsed.events : [],
      blockedIps: activeBlocked,
      policy: {
        ...DEFAULT_SOC_POLICY,
        ...(parsed.policy || {}),
      },
    };
  } catch {
    return {
      events: [],
      blockedIps: [],
      policy: { ...DEFAULT_SOC_POLICY },
    };
  }
}

export function saveSocStore(store: SocStore) {
  ensureDataDir();
  const tmpFile = `${SOC_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(store, null, 2), { encoding: 'utf-8', mode: 0o600 });
  fs.renameSync(tmpFile, SOC_FILE);
  try {
    fs.chmodSync(SOC_FILE, 0o600);
  } catch {
    // ignore on filesystems without POSIX chmod
  }
}

function isUnconfiguredPlaceholder(raw: string): boolean {
  const val = raw.trim();
  const lower = val.toLowerCase();
  return (
    !val ||
    lower === 'secret value' ||
    lower === 'your_secret_here' ||
    lower === 'placeholder' ||
    val.startsWith('CHANGE_ME_') ||
    val.startsWith('MY_')
  );
}

function getSafeSourceUrl(): string | undefined {
  const rawAppUrl = (process.env.APP_URL || '').trim();
  if (isUnconfiguredPlaceholder(rawAppUrl)) return undefined;
  try {
    const parsed = new URL(rawAppUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return undefined;
    parsed.pathname = '/admin';
    parsed.search = '';
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return undefined;
  }
}

export function resolveConfiguredSocAlertTarget(): {
  configured: boolean;
  provider: SocAlertProvider;
  rawUrl: string;
  bearerToken: string;
  targetHost: string | null;
  hasTokenInUrl: boolean;
  hasBearerToken: boolean;
} {
  const incidentIoUrl = (process.env.INCIDENT_IO_ALERT_URL || '').trim();
  const genericUrl = (process.env.SOC_ALERT_WEBHOOK_URL || '').trim();
  const rawUrl = !isUnconfiguredPlaceholder(incidentIoUrl)
    ? incidentIoUrl
    : !isUnconfiguredPlaceholder(genericUrl)
      ? genericUrl
      : '';

  const rawBearer = (
    process.env.INCIDENT_IO_ALERT_TOKEN ||
    process.env.SOC_ALERT_WEBHOOK_TOKEN ||
    ''
  ).trim();
  const bearerToken = isUnconfiguredPlaceholder(rawBearer) ? '' : rawBearer;

  if (!rawUrl) {
    return {
      configured: false,
      provider: 'none',
      rawUrl: '',
      bearerToken,
      targetHost: null,
      hasTokenInUrl: false,
      hasBearerToken: Boolean(bearerToken),
    };
  }

  let parsed: URL | null = null;
  try {
    parsed = new URL(rawUrl);
  } catch {
    parsed = null;
  }

  const host = parsed?.hostname?.toLowerCase() || null;
  const isIncidentIo = Boolean(
    host && (host === 'api.incident.io' || host.endsWith('.incident.io') || host === 'incident.io')
  );
  const hasTokenInUrl = Boolean(parsed?.searchParams.get('token'));

  return {
    configured: Boolean(parsed),
    provider: isIncidentIo ? 'incident.io' : 'generic',
    rawUrl,
    bearerToken,
    targetHost: host,
    hasTokenInUrl,
    hasBearerToken: Boolean(bearerToken),
  };
}

export function getSocWebhookStatus(): SocWebhookStatusResponse {
  const target = resolveConfiguredSocAlertTarget();
  return {
    configured: target.configured,
    provider: target.provider,
    targetHost: target.targetHost,
    hasBearerToken: target.hasBearerToken,
    hasTokenInUrl: target.hasTokenInUrl,
    envVars: ['INCIDENT_IO_ALERT_URL', 'INCIDENT_IO_ALERT_TOKEN', 'SOC_ALERT_WEBHOOK_URL'],
  };
}

export function buildIncidentIoAlertPayload(
  event: SocEvent,
  options?: {
    statusOverride?: 'firing' | 'resolved';
    isTest?: boolean;
  }
): {
  deduplicationKey: string;
  alertStatus: 'firing' | 'resolved';
  payload: Record<string, unknown>;
} {
  const alertStatus: 'firing' | 'resolved' =
    options?.statusOverride || (event.status === 'RESOLVED' ? 'resolved' : 'firing');
  const deduplicationKey = `ordal-soc-${event.id}`;
  const title = `[ORDAL SOC ${event.severity}] ${event.category}: ${event.summary}`.slice(0, 200);
  const descriptionLines = [
    `Summary: ${event.summary}`,
    `Severity: ${event.severity} | Category: ${event.category} | SOC Status: ${event.status}`,
    `Source IP: ${event.ip} | Request: ${event.method} ${event.path}`,
    event.actorEmail ? `Actor: ${event.actorEmail} (${event.actorRole || 'UNKNOWN'})` : null,
    event.details ? `Details: ${event.details}` : null,
    `Timestamp: ${event.timestamp}`,
    options?.isTest ? 'Mode: Controlled incident.io integration test from ORDAL SOC' : null,
  ].filter(Boolean);

  const sourceUrl = getSafeSourceUrl();
  const payload: Record<string, unknown> = {
    // incident.io v2 HTTP Alert Events & Custom Alert Source fields
    title,
    status: alertStatus,
    deduplication_key: deduplicationKey,
    description: descriptionLines.join('\n'),
    ...(sourceUrl ? { source_url: sourceUrl } : {}),
    metadata: {
      source: 'ORDAL_SOC',
      severity: event.severity,
      category: event.category,
      soc_event_id: event.id,
      soc_status: event.status,
      ip: event.ip,
      http_method: event.method,
      path: event.path,
      actor_email: event.actorEmail || null,
      actor_role: event.actorRole || null,
      environment: process.env.NODE_ENV || 'development',
      is_test: Boolean(options?.isTest),
    },
    // Backwards-compatible summary fields for Slack / Discord / generic SIEM
    text: title,
    source: 'ORDAL_SOC',
    event,
  };

  return { deduplicationKey, alertStatus, payload };
}

export async function dispatchSocWebhookAlert(
  event: SocEvent,
  options?: {
    force?: boolean;
    statusOverride?: 'firing' | 'resolved';
    isTest?: boolean;
    urlOverrideForTest?: string;
    bearerTokenOverrideForTest?: string;
    urlValidator?: (rawUrl: string) => Promise<string | null>;
  }
): Promise<SocWebhookDispatchResult> {
  const { deduplicationKey, alertStatus, payload } = buildIncidentIoAlertPayload(event, {
    statusOverride: options?.statusOverride,
    isTest: options?.isTest,
  });

  if (!options?.force && event.severity !== 'HIGH' && event.severity !== 'CRITICAL') {
    return {
      configured: resolveConfiguredSocAlertTarget().configured,
      provider: resolveConfiguredSocAlertTarget().provider,
      delivered: false,
      statusCode: null,
      targetHost: resolveConfiguredSocAlertTarget().targetHost,
      latencyMs: 0,
      alertStatus,
      deduplicationKey,
      error: 'Severity event di bawah HIGH tidak dikirim otomatis ke alert eksternal.',
      payloadPreview: payload,
    };
  }

  const resolvedTarget = resolveConfiguredSocAlertTarget();
  const rawUrl = options?.urlOverrideForTest?.trim() || resolvedTarget.rawUrl;
  const bearerToken = options?.bearerTokenOverrideForTest?.trim() ?? resolvedTarget.bearerToken;

  let provider: SocAlertProvider = resolvedTarget.provider;
  let targetHost = resolvedTarget.targetHost;
  let hasTokenInUrl = resolvedTarget.hasTokenInUrl;

  if (options?.urlOverrideForTest) {
    try {
      const parsedOverride = new URL(rawUrl);
      targetHost = parsedOverride.hostname.toLowerCase();
      provider =
        targetHost === 'api.incident.io' || targetHost.endsWith('.incident.io') || targetHost === 'incident.io'
          ? 'incident.io'
          : 'generic';
      hasTokenInUrl = Boolean(parsedOverride.searchParams.get('token'));
    } catch {
      targetHost = null;
      provider = 'none';
    }
  }

  if (!rawUrl) {
    return {
      configured: false,
      provider: 'none',
      delivered: false,
      statusCode: null,
      targetHost: null,
      latencyMs: 0,
      alertStatus,
      deduplicationKey,
      error: 'INCIDENT_IO_ALERT_URL / SOC_ALERT_WEBHOOK_URL belum dikonfigurasi di environment server.',
      payloadPreview: payload,
    };
  }

  const validator = options?.urlValidator || resolveSafePublicWebhookUrl;
  const safeWebhookUrl = await validator(rawUrl);
  if (!safeWebhookUrl) {
    return {
      configured: true,
      provider,
      delivered: false,
      statusCode: null,
      targetHost,
      latencyMs: 0,
      alertStatus,
      deduplicationKey,
      error: 'URL webhook ditolak oleh proteksi keamanan (harus HTTPS publik dan bukan host/IP internal).',
      payloadPreview: payload,
    };
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'ORDAL-SOC-Alert/2.0',
  };
  if (bearerToken && !hasTokenInUrl) {
    headers.Authorization = `Bearer ${bearerToken}`;
  }

  const startedAt = Date.now();
  try {
    const res = await fetch(safeWebhookUrl, {
      method: 'POST',
      redirect: 'error',
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5000),
    });
    const latencyMs = Date.now() - startedAt;
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      return {
        configured: true,
        provider,
        delivered: false,
        statusCode: res.status,
        targetHost,
        latencyMs,
        alertStatus,
        deduplicationKey,
        error: `Endpoint merespons HTTP ${res.status}${errBody ? `: ${errBody.slice(0, 160)}` : ''}`,
        payloadPreview: payload,
      };
    }
    return {
      configured: true,
      provider,
      delivered: true,
      statusCode: res.status,
      targetHost,
      latencyMs,
      alertStatus,
      deduplicationKey,
      payloadPreview: payload,
    };
  } catch (err) {
    return {
      configured: true,
      provider,
      delivered: false,
      statusCode: null,
      targetHost,
      latencyMs: Date.now() - startedAt,
      alertStatus,
      deduplicationKey,
      error: err instanceof Error ? err.message : 'Gagal menghubungi endpoint alert eksternal.',
      payloadPreview: payload,
    };
  }
}

export async function triggerSocAlertTest(params: {
  actorEmail?: string;
  ip?: string;
  action?: 'firing' | 'resolved';
  eventId?: string;
}): Promise<SocWebhookTestResponse> {
  const action: 'firing' | 'resolved' = params.action === 'resolved' ? 'resolved' : 'firing';
  const store = loadSocStore();

  let targetEvent: SocEvent | undefined;
  if (action === 'resolved' && params.eventId) {
    const found = updateSocEventStatus(params.eventId, 'RESOLVED');
    if (found) {
      targetEvent = found;
    }
  }

  if (!targetEvent) {
    targetEvent = {
      id: params.eventId || `soc-test-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      timestamp: new Date().toISOString(),
      severity: 'HIGH',
      category: 'WAF_BLOCK',
      ip: params.ip || '203.0.113.42',
      method: 'POST',
      path: '/api/soc/test-webhook',
      actorEmail: params.actorEmail || 'super-admin@ordal.gg',
      actorRole: 'SUPER_ADMIN',
      summary:
        action === 'resolved'
          ? '[INCIDENT.IO TEST RESOLVED] Simulasi pemulihan alert keamanan ORDAL SOC.'
          : '[INCIDENT.IO TEST FIRING] Simulasi alert WAF SQL Injection Probe dari ORDAL SOC.',
      details:
        'Pengujian integrasi incident.io HTTP Alert Source dari Super Admin SOC Command Center.',
      status: action === 'resolved' ? 'RESOLVED' : 'OPEN',
    };
    store.events.unshift(targetEvent);
    if (store.events.length > MAX_SOC_EVENTS) {
      store.events = store.events.slice(0, MAX_SOC_EVENTS);
    }
    saveSocStore(store);
  }

  const dispatchResult = await dispatchSocWebhookAlert(targetEvent, {
    force: true,
    statusOverride: action,
    isTest: true,
  });

  let message: string;
  if (!dispatchResult.configured) {
    message =
      'Payload incident.io berhasil divalidasi dan dicatat di SOC, tetapi pengiriman eksternal dilewati karena INCIDENT_IO_ALERT_URL belum diset di server.';
  } else if (dispatchResult.delivered) {
    message = `Test alert (${action}) berhasil dikirim ke ${dispatchResult.provider} (${dispatchResult.targetHost}) dengan status HTTP ${dispatchResult.statusCode} dalam ${dispatchResult.latencyMs}ms.`;
  } else {
    message = `Pengiriman test alert (${action}) ke ${dispatchResult.targetHost || 'webhook'} gagal: ${dispatchResult.error || 'Unknown error'}.`;
  }

  return {
    ...dispatchResult,
    event: targetEvent,
    message,
  };
}

export function recordSocEvent(params: {
  severity: SocSeverity;
  category: SocCategory;
  ip: string;
  method: string;
  path: string;
  actorEmail?: string;
  actorRole?: UserRole;
  userAgent?: string;
  summary: string;
  details?: string;
  status?: SocEventStatus;
}): SocEvent {
  const store = loadSocStore();
  const event: SocEvent = {
    id: `soc-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    timestamp: new Date().toISOString(),
    severity: params.severity,
    category: params.category,
    ip: params.ip || 'unknown',
    method: params.method,
    path: params.path,
    actorEmail: params.actorEmail,
    actorRole: params.actorRole,
    userAgent: params.userAgent ? params.userAgent.slice(0, 180) : undefined,
    summary: params.summary,
    details: params.details ? params.details.slice(0, 320) : undefined,
    status: params.status || 'OPEN',
  };
  store.events.unshift(event);
  if (store.events.length > MAX_SOC_EVENTS) {
    store.events = store.events.slice(0, MAX_SOC_EVENTS);
  }
  saveSocStore(store);
  void dispatchSocWebhookAlert(event);
  return event;
}

export function blockIpAddress(params: {
  ip: string;
  reason: string;
  blockedBy: string;
  durationMinutes?: number | null;
  autoBlocked?: boolean;
}): SocBlockedIp {
  const store = loadSocStore();
  const cleanIp = params.ip.trim().replace(/^::ffff:/, '');
  if (!net.isIP(cleanIp)) {
    throw new Error('Format alamat IP tidak valid.');
  }
  const now = new Date();
  const expiresAt =
    params.durationMinutes && params.durationMinutes > 0
      ? new Date(now.getTime() + params.durationMinutes * 60 * 1000).toISOString()
      : null;

  const existingIdx = store.blockedIps.findIndex((b) => b.ip === cleanIp);
  const entry: SocBlockedIp = {
    ip: cleanIp,
    reason: params.reason.slice(0, 200),
    blockedAt: now.toISOString(),
    expiresAt,
    blockedBy: params.blockedBy,
    autoBlocked: Boolean(params.autoBlocked),
    hits: existingIdx !== -1 ? store.blockedIps[existingIdx].hits : 0,
  };

  if (existingIdx !== -1) {
    store.blockedIps[existingIdx] = entry;
  } else {
    store.blockedIps.unshift(entry);
  }
  saveSocStore(store);
  return entry;
}

export function unblockIpAddress(ip: string): boolean {
  const store = loadSocStore();
  const cleanIp = ip.trim().replace(/^::ffff:/, '');
  const before = store.blockedIps.length;
  store.blockedIps = store.blockedIps.filter((b) => b.ip !== cleanIp);
  if (store.blockedIps.length !== before) {
    saveSocStore(store);
    return true;
  }
  return false;
}

export function updateSocEventStatus(eventId: string, status: SocEventStatus): SocEvent | null {
  const store = loadSocStore();
  const idx = store.events.findIndex((e) => e.id === eventId);
  if (idx === -1) return null;
  const prevStatus = store.events[idx].status;
  const updated: SocEvent = { ...store.events[idx], status };
  store.events[idx] = updated;
  saveSocStore(store);
  if (
    status === 'RESOLVED' &&
    prevStatus !== 'RESOLVED' &&
    (updated.severity === 'HIGH' || updated.severity === 'CRITICAL')
  ) {
    void dispatchSocWebhookAlert(updated, { statusOverride: 'resolved' });
  }
  return updated;
}

export function updateSocPolicy(patch: Partial<SocPolicy>, actorEmail: string, ip: string): SocPolicy {
  const store = loadSocStore();
  const next: SocPolicy = {
    wafEnabled: patch.wafEnabled !== undefined ? Boolean(patch.wafEnabled) : store.policy.wafEnabled,
    autoBlockEnabled:
      patch.autoBlockEnabled !== undefined ? Boolean(patch.autoBlockEnabled) : store.policy.autoBlockEnabled,
    bruteForceThreshold:
      patch.bruteForceThreshold !== undefined
        ? Math.min(20, Math.max(3, Math.round(Number(patch.bruteForceThreshold) || 5)))
        : store.policy.bruteForceThreshold,
    autoBlockDurationMinutes:
      patch.autoBlockDurationMinutes !== undefined
        ? Math.min(1440, Math.max(5, Math.round(Number(patch.autoBlockDurationMinutes) || 30)))
        : store.policy.autoBlockDurationMinutes,
    strictApiHeaders:
      patch.strictApiHeaders !== undefined ? Boolean(patch.strictApiHeaders) : store.policy.strictApiHeaders,
    alertOnRbacViolation:
      patch.alertOnRbacViolation !== undefined
        ? Boolean(patch.alertOnRbacViolation)
        : store.policy.alertOnRbacViolation,
  };
  store.policy = next;
  saveSocStore(store);
  recordSocEvent({
    severity: 'LOW',
    category: 'POLICY_CHANGE',
    ip,
    method: 'PUT',
    path: '/api/soc/policy',
    actorEmail,
    actorRole: 'SUPER_ADMIN',
    summary: `Kebijakan SOC diperbarui (WAF: ${next.wafEnabled ? 'ON' : 'OFF'}, Auto-Block: ${next.autoBlockEnabled ? 'ON' : 'OFF'}, Threshold: ${next.bruteForceThreshold}x).`,
    status: 'RESOLVED',
  });
  return next;
}

// Track failed login attempts & auto-ban on brute-force threshold
export function handleSocLoginFailure(req: express.Request, email: string): { autoBlocked: boolean } {
  const ip = getClientIp(req);
  const store = loadSocStore();
  const now = Date.now();
  const windowMs = 10 * 60 * 1000;
  const bucketKey = `${ip}`;
  const recent = (loginFailureBuckets.get(bucketKey) || []).filter((ts) => now - ts < windowMs);
  recent.push(now);
  loginFailureBuckets.set(bucketKey, recent);

  const threshold = store.policy.bruteForceThreshold || 5;
  if (recent.length >= threshold) {
    const shouldBlock = store.policy.autoBlockEnabled && !isLoopbackIp(ip);
    recordSocEvent({
      severity: 'CRITICAL',
      category: 'BRUTE_FORCE',
      ip,
      method: req.method,
      path: req.path,
      actorEmail: email,
      userAgent: String(req.headers['user-agent'] || ''),
      summary: `Deteksi Brute-Force Login (${recent.length}x gagal dalam 10 menit) untuk akun ${email}.`,
      details: shouldBlock
        ? `IP ${ip} otomatis diblokir selama ${store.policy.autoBlockDurationMinutes} menit.`
        : 'Auto-block tidak diterapkan (mode nonaktif atau loopback lokal).',
    });
    if (shouldBlock) {
      blockIpAddress({
        ip,
        reason: `Auto-Ban: Brute-force login (${recent.length}x gagal pada ${email})`,
        blockedBy: 'SOC Auto-Defense',
        durationMinutes: store.policy.autoBlockDurationMinutes,
        autoBlocked: true,
      });
      return { autoBlocked: true };
    }
    return { autoBlocked: false };
  }

  recordSocEvent({
    severity: recent.length >= 3 ? 'MEDIUM' : 'LOW',
    category: 'AUTH_FAILURE',
    ip,
    method: req.method,
    path: req.path,
    actorEmail: email,
    userAgent: String(req.headers['user-agent'] || ''),
    summary: `Login gagal (${recent.length}/${threshold}) untuk email ${email}.`,
  });
  return { autoBlocked: false };
}

export function clearSocLoginFailures(req: express.Request) {
  const ip = getClientIp(req);
  loginFailureBuckets.delete(ip);
}

// --- WAF Signature Detection ---
interface WafRule {
  name: string;
  severity: SocSeverity;
  pattern: RegExp;
}

const WAF_RULES: WafRule[] = [
  {
    name: 'XSS Script Injection',
    severity: 'HIGH',
    pattern: /<\s*script\b|javascript\s*:|on(?:error|load|mouseover|focus)\s*=|<\s*iframe\b/i,
  },
  {
    name: 'SQL Injection Probe',
    severity: 'CRITICAL',
    pattern: /\b(?:union\s+all\s+select|union\s+select|drop\s+table|insert\s+into\s+\w+|delete\s+from\s+\w+)\b|(?:'|")\s*or\s+['"]?1['"]?\s*=\s*['"]?1/i,
  },
  {
    name: 'NoSQL Operator Injection',
    severity: 'HIGH',
    pattern: /"\$(?:where|ne|gt|lt|regex|exists|expr)"/i,
  },
  {
    name: 'Path Traversal / LFI',
    severity: 'CRITICAL',
    pattern: /(?:\.\.[/\\]){2,}|\/etc\/passwd|\/proc\/self\/environ|\.\.%2f/i,
  },
  {
    name: 'Prototype Pollution Attempt',
    severity: 'CRITICAL',
    pattern: /"__proto__"|"constructor"\s*:\s*\{\s*"prototype"/i,
  },
];

function inspectValueForWaf(value: unknown, depth = 0): { rule: WafRule; sample: string } | null {
  if (depth > 6 || value === null || value === undefined) return null;
  if (typeof value === 'string') {
    // Skip safe base64 image data URIs (news thumbnails / team logos)
    if (value.startsWith('data:image/')) return null;
    const sample = value.slice(0, 1000);
    for (const rule of WAF_RULES) {
      if (rule.pattern.test(sample)) {
        return { rule, sample: sample.slice(0, 120) };
      }
    }
    return null;
  }
  if (Array.isArray(value)) {
    for (const item of value.slice(0, 50)) {
      const hit = inspectValueForWaf(item, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    for (const [k, v] of entries.slice(0, 60)) {
      if (k === '__proto__' || k === 'prototype') {
        return { rule: WAF_RULES[4], sample: `key:${k}` };
      }
      const hit = inspectValueForWaf(v, depth + 1);
      if (hit) return hit;
    }
  }
  return null;
}

// Express middleware: IP Blocklist + WAF Inspection on /api/*
export const socProtectionMiddleware: express.RequestHandler = (req, res, next) => {
  if (!req.path.startsWith('/api/')) {
    return next();
  }

  const ip = getClientIp(req);
  const store = loadSocStore();

  // 0. Reject HTTP Method Override header smuggling
  if (req.headers['x-http-method-override']) {
    return res.status(400).json({ error: 'Header X-HTTP-Method-Override tidak diizinkan.' });
  }

  // 1. Strict API Security Headers
  if (store.policy.strictApiHeaders) {
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('X-XSS-Protection', '0');
  }

  // 2. Active IP Blocklist Check (allow Super Admin SOC routes from loopback to prevent self-lockout)
  const blockedIdx = store.blockedIps.findIndex((b) => b.ip === ip);
  if (blockedIdx !== -1) {
    const blocked = store.blockedIps[blockedIdx];
    const isExpired = blocked.expiresAt && new Date(blocked.expiresAt).getTime() <= Date.now();
    if (isExpired) {
      store.blockedIps.splice(blockedIdx, 1);
      saveSocStore(store);
    } else if (!isLoopbackIp(ip)) {
      store.blockedIps[blockedIdx].hits += 1;
      saveSocStore(store);
      return res.status(403).json({
        error: 'Akses ditolak oleh sistem keamanan SOC (IP Anda sedang diblokir).',
      });
    }
  }

  // 3. WAF Payload & Query Inspection
  if (store.policy.wafEnabled) {
    const rawUrl = decodeURIComponentSafe(req.originalUrl || req.url || '');
    const urlHit = inspectValueForWaf(rawUrl);
    const bodyHit = !urlHit && req.body ? inspectValueForWaf(req.body) : null;
    const hit = urlHit || bodyHit;

    if (hit) {
      const now = Date.now();
      const recentStrikes = (wafStrikeBuckets.get(ip) || []).filter(
        (ts) => now - ts < 15 * 60 * 1000
      );
      recentStrikes.push(now);
      wafStrikeBuckets.set(ip, recentStrikes);

      const shouldAutoBlock =
        store.policy.autoBlockEnabled && !isLoopbackIp(ip) && recentStrikes.length >= 3;

      recordSocEvent({
        severity: hit.rule.severity,
        category: 'WAF_BLOCK',
        ip,
        method: req.method,
        path: req.path,
        userAgent: String(req.headers['user-agent'] || ''),
        summary: `WAF memblokir indikasi ${hit.rule.name} pada ${req.method} ${req.path}.`,
        details: `Sample: ${hit.sample}${shouldAutoBlock ? ' · IP otomatis diblokir.' : ''}`,
      });

      if (shouldAutoBlock) {
        blockIpAddress({
          ip,
          reason: `Auto-Ban WAF: ${hit.rule.name} (${recentStrikes.length}x percobaan)`,
          blockedBy: 'SOC WAF Engine',
          durationMinutes: store.policy.autoBlockDurationMinutes,
          autoBlocked: true,
        });
      }

      return res.status(403).json({
        error: `Permintaan diblokir oleh SOC Web Application Firewall (${hit.rule.name}).`,
      });
    }
  }

  next();
};

function decodeURIComponentSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function buildSocOverview(
  activeSessions: SocActiveSession[],
  extra?: {
    productionChecklist?: ProductionSecurityCheck[];
    auditIntegrity?: AuditIntegrityReport;
  }
): SocOverviewResponse {
  const store = loadSocStore();
  const now = Date.now();
  const dayAgo = now - 24 * 60 * 60 * 1000;

  const openEvents = store.events.filter((e) => e.status === 'OPEN');
  const criticalOpenCount = openEvents.filter((e) => e.severity === 'CRITICAL').length;
  const highOpenCount = openEvents.filter((e) => e.severity === 'HIGH').length;
  const eventsLast24h = store.events.filter(
    (e) => new Date(e.timestamp).getTime() >= dayAgo
  ).length;
  const wafBlocksTotal = store.events.filter((e) => e.category === 'WAF_BLOCK').length;

  let threatLevel: 'NORMAL' | 'ELEVATED' | 'CRITICAL' = 'NORMAL';
  if (criticalOpenCount > 0 || highOpenCount >= 3) {
    threatLevel = 'CRITICAL';
  } else if (highOpenCount > 0 || openEvents.length >= 4) {
    threatLevel = 'ELEVATED';
  }

  // Compute Security Posture Score (0-100)
  let score = 100;
  if (!store.policy.wafEnabled) score -= 25;
  if (!store.policy.autoBlockEnabled) score -= 15;
  if (!store.policy.strictApiHeaders) score -= 10;
  if (!store.policy.alertOnRbacViolation) score -= 5;
  score -= Math.min(25, criticalOpenCount * 10 + highOpenCount * 4);
  score = Math.max(20, Math.min(100, score));

  const categoryCounts: Record<string, number> = {};
  for (const ev of store.events) {
    categoryCounts[ev.category] = (categoryCounts[ev.category] || 0) + 1;
  }

  return {
    threatLevel,
    securityScore: score,
    summary: {
      totalEvents: store.events.length,
      openAlerts: openEvents.length,
      criticalOpen: criticalOpenCount,
      highOpen: highOpenCount,
      eventsLast24h,
      blockedIpsCount: store.blockedIps.length,
      activeSessionsCount: activeSessions.length,
      wafBlocksTotal,
    },
    categoryBreakdown: Object.entries(categoryCounts).map(([category, count]) => ({
      category: category as SocCategory,
      count,
    })),
    policy: store.policy,
    blockedIps: store.blockedIps,
    events: store.events.slice(0, 150),
    activeSessions,
    ...(extra || {}),
  };
}
