import express, { type Request, type Response, type NextFunction } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import dotenv from 'dotenv';
import { GoogleGenAI } from '@google/genai';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { z } from 'zod';

dotenv.config();

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const TRANSCRIBE_MODEL = (process.env.GEMINI_TRANSCRIBE_MODEL || 'gemini-3.5-transcribe').trim();
const TEXT_MODEL = (process.env.GEMINI_TEXT_MODEL || 'gemini-helium').trim();

// Shared server-side Gemini client for text summarization, language detection, translation, recap, and Q&A
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// Dedicated v1beta client for pre-recorded audio transcription (gemini-3.5-transcribe)
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const SUPPORTED_AUDIO_EXTENSIONS = new Set(['.mp3', '.wav', '.m4a', '.mp4', '.webm']);
const AUDIO_MIME_MAP: Record<string, string> = {
  '.mp3': 'audio/mp3',
  '.wav': 'audio/wav',
  '.m4a': 'audio/m4a',
  '.mp4': 'audio/mp4',
  '.webm': 'audio/webm',
};
const BASE_MIME_TO_CANONICAL: Record<string, string> = {
  'audio/mpeg': 'audio/mp3',
  'audio/mp3': 'audio/mp3',
  'audio/wav': 'audio/wav',
  'audio/x-wav': 'audio/wav',
  'audio/wave': 'audio/wav',
  'audio/m4a': 'audio/m4a',
  'audio/x-m4a': 'audio/m4a',
  'audio/mp4': 'audio/mp4',
  'video/mp4': 'audio/mp4',
  'audio/webm': 'audio/webm',
  'video/webm': 'audio/webm',
};
const ALLOWED_AUDIO_MIMES = new Set([
  ...Object.keys(BASE_MIME_TO_CANONICAL),
  'application/octet-stream',
]);

function normalizeMimeType(rawMime: string | undefined): string {
  return (rawMime || '').split(';')[0].trim().toLowerCase();
}

export function detectAudioMimeFromBytes(buf: Buffer): string {
  if (!buf || buf.length < 4) return '';
  if (
    buf.length >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WAVE'
  ) {
    return 'audio/wav';
  }
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    return 'audio/webm';
  }
  if (buf.toString('ascii', 0, 3) === 'ID3') {
    return 'audio/mp3';
  }
  if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) {
    const versionBits = (buf[1] >> 3) & 0x03;
    const layerBits = (buf[1] >> 1) & 0x03;
    if (versionBits !== 0x01 && layerBits !== 0x00) {
      return 'audio/mp3';
    }
  }
  if (buf.length >= 12 && buf.toString('ascii', 4, 8) === 'ftyp') {
    const brand = buf.toString('ascii', 8, 12);
    if (brand.startsWith('M4A') || brand.startsWith('M4B') || brand === 'm4a ') {
      return 'audio/m4a';
    }
    return 'audio/mp4';
  }
  return '';
}

export function hasDisguisedNonAudioHeader(buf: Buffer): boolean {
  if (!buf || buf.length < 4) return true;
  const asciiStart = buf.toString('ascii', 0, Math.min(buf.length, 16)).trimStart().toLowerCase();
  if (
    asciiStart.startsWith('%pdf') ||
    asciiStart.startsWith('<!doc') ||
    asciiStart.startsWith('<html') ||
    asciiStart.startsWith('<xml') ||
    asciiStart.startsWith('{') ||
    asciiStart.startsWith('[') ||
    asciiStart.startsWith('gif8')
  ) {
    return true;
  }
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return true;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
  if (buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) return true;
  return false;
}

const MAX_AUDIO_BYTES = 20 * 1024 * 1024; // 20 MB

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_AUDIO_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const baseMime = normalizeMimeType(file.mimetype);
    const hasSupportedExt = SUPPORTED_AUDIO_EXTENSIONS.has(ext);
    const hasKnownAudioMime = Boolean(baseMime && baseMime in BASE_MIME_TO_CANONICAL);

    if (ext && !hasSupportedExt) {
      cb(new Error('Unsupported file format. Please upload MP3, WAV, M4A, MP4, or WEBM.'));
      return;
    }
    if (!ext && !hasKnownAudioMime) {
      cb(new Error('Unsupported file format. Please upload MP3, WAV, M4A, MP4, or WEBM.'));
      return;
    }
    if (baseMime && !ALLOWED_AUDIO_MIMES.has(baseMime)) {
      cb(
        new Error(
          'Invalid audio MIME type. Please upload a valid MP3, WAV, M4A, MP4, or WEBM recording.',
        ),
      );
      return;
    }
    cb(null, true);
  },
});

// Initialize Firebase Admin SDK with projectId ONLY (no service-account key or IAM required
// for verifyIdToken(token)). Firestore Security Rules enforce per-user document ownership.
function initFirebaseAdminAuth(): Auth | null {
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    let projectId = process.env.FIREBASE_PROJECT_ID || '';
    if (!projectId && fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as { projectId?: unknown };
      if (typeof parsed.projectId === 'string') {
        projectId = parsed.projectId.trim();
      }
    }
    if (!projectId || projectId === 'remixed-project-id') {
      console.warn('Firebase Admin Auth disabled: valid projectId not found.');
      return null;
    }
    const adminApp = getApps().length > 0 ? getApp() : initializeApp({ projectId });
    return getAuth(adminApp);
  } catch (err) {
    console.error('Failed to initialize Firebase Admin Auth:', err);
    return null;
  }
}

const adminAuth = initFirebaseAdminAuth();

interface AuthenticatedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
}

interface AuthenticatedRequest extends Request {
  authUser?: AuthenticatedUser;
}

async function requireFirebaseAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  if (!adminAuth) {
    res.status(503).json({
      success: false,
      error: 'Authentication service is temporarily unavailable. Please try again later.',
    });
    return;
  }

  const authHeader = req.headers.authorization;
  if (!authHeader || !/^Bearer\s+/i.test(authHeader)) {
    res.status(401).json({
      success: false,
      error: 'Authentication required. Please sign in with Google.',
    });
    return;
  }

  const idToken = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!idToken) {
    res.status(401).json({
      success: false,
      error: 'Authentication token is missing. Please sign in again.',
    });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    if (!decoded.uid || typeof decoded.uid !== 'string') {
      res.status(401).json({
        success: false,
        error: 'Invalid authentication token. Please sign in again.',
      });
      return;
    }
    if (decoded.email_verified !== true) {
      res.status(403).json({
        success: false,
        error: 'A verified email account is required to access this feature.',
      });
      return;
    }

    const body = req.body as Record<string, unknown> | undefined;
    if (body && typeof body === 'object') {
      if (typeof body.ownerId === 'string' && body.ownerId !== decoded.uid) {
        res.status(403).json({ success: false, error: 'Forbidden: account ownership mismatch.' });
        return;
      }
      if (typeof body.uid === 'string' && body.uid !== decoded.uid) {
        res.status(403).json({ success: false, error: 'Forbidden: account ownership mismatch.' });
        return;
      }
    }

    req.authUser = {
      uid: decoded.uid,
      email: typeof decoded.email === 'string' ? decoded.email : '',
      emailVerified: true,
    };
    next();
  } catch (err) {
    const code =
      err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : '';
    if (code === 'auth/id-token-expired') {
      res.status(401).json({
        success: false,
        error: 'Your session has expired. Please sign in again.',
      });
      return;
    }
    res.status(401).json({
      success: false,
      error: 'Invalid or expired authentication token. Please sign in again.',
    });
  }
}

const SUPPORTED_OUTPUT_LANGUAGES = [
  'English',
  'Telugu',
  'Hindi',
  'Tamil',
  'Kannada',
  'Malayalam',
  'Bengali',
  'Marathi',
  'Spanish',
  'French',
  'German',
  'Japanese',
  'Chinese',
] as const;

const SUPPORTED_INPUT_LANGUAGES = [
  'Auto Detect Language',
  'Auto-detected',
  ...SUPPORTED_OUTPUT_LANGUAGES,
] as const;

const SUPPORTED_INPUT_LANGUAGE_SET = new Set<string>(SUPPORTED_INPUT_LANGUAGES);

function normalizeDetectedLanguage(raw: unknown): string {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value) return 'Auto-detected';
  const lower = value.toLowerCase();
  for (const lang of SUPPORTED_OUTPUT_LANGUAGES) {
    if (
      lower === lang.toLowerCase() ||
      lower.startsWith(`${lang.toLowerCase()} `) ||
      lower.startsWith(`${lang.toLowerCase()} (`)
    ) {
      return lang;
    }
  }
  return 'Auto-detected';
}

const SummarizeRequestSchema = z.object({
  transcript: z.string().trim().min(10, 'Transcript must be at least 10 characters.').max(120000),
  inputLanguage: z.enum(SUPPORTED_INPUT_LANGUAGES).optional(),
  language: z.enum(SUPPORTED_INPUT_LANGUAGES).optional(),
  outputLanguage: z.enum(SUPPORTED_OUTPUT_LANGUAGES).optional(),
  meetingTitle: z.string().trim().max(200).optional(),
  meetingId: z.string().trim().max(128).regex(/^[a-zA-Z0-9_-]*$/).optional(),
  duration: z.string().trim().max(60).optional(),
  summaryLength: z.enum(['standard', 'detailed']).optional(),
});

const TranslateRequestSchema = z.object({
  targetLanguage: z.enum(SUPPORTED_OUTPUT_LANGUAGES),
  title: z.string().max(200),
  mainTopic: z.string().max(500),
  shortSummary: z.string().max(10000),
  discussionPoints: z.array(z.string().max(1000)).max(30),
  keyDecisions: z.array(z.string().max(1000)).max(30),
  unresolvedQuestions: z.array(z.string().max(1000)).max(30),
  importantDates: z.array(z.string().max(500)).max(30),
  actionItems: z
    .array(
      z.object({
        id: z.string().max(128).optional(),
        description: z.string().max(1000),
        assignedTo: z.string().max(120),
        deadline: z.string().max(80),
        priority: z.enum(['High', 'Medium', 'Low']),
      }),
    )
    .max(30),
});

const RecapRequestSchema = z.object({
  outputLanguage: z.enum(SUPPORTED_OUTPUT_LANGUAGES).default('English'),
  tone: z.enum(['professional', 'concise', 'friendly']).default('professional'),
  title: z.string().max(200),
  meetingDate: z.string().max(60).optional(),
  duration: z.string().max(60).optional(),
  participants: z.string().max(1000).optional(),
  mainTopic: z.string().max(500).optional(),
  shortSummary: z.string().max(10000),
  keyDecisions: z.array(z.string().max(1000)).max(30),
  unresolvedQuestions: z.array(z.string().max(1000)).max(30),
  importantDates: z.array(z.string().max(500)).max(30),
  actionItems: z
    .array(
      z.object({
        description: z.string().max(1000),
        assignedTo: z.string().max(120),
        deadline: z.string().max(80),
        priority: z.enum(['High', 'Medium', 'Low']),
        status: z.enum(['Pending', 'In Progress', 'Completed']).optional(),
      }),
    )
    .max(30),
});

const AskMeetingRequestSchema = z.object({
  question: z.string().trim().min(3, 'Please enter a question (at least 3 characters).').max(600),
  outputLanguage: z.enum(SUPPORTED_OUTPUT_LANGUAGES).default('English'),
  title: z.string().max(200),
  meetingDate: z.string().max(60).optional(),
  participants: z.string().max(1000).optional(),
  shortSummary: z.string().max(10000),
  keyDecisions: z.array(z.string().max(1000)).max(30).optional(),
  unresolvedQuestions: z.array(z.string().max(1000)).max(30).optional(),
  importantDates: z.array(z.string().max(500)).max(30).optional(),
  actionItems: z
    .array(
      z.object({
        description: z.string().max(1000),
        assignedTo: z.string().max(120),
        deadline: z.string().max(80),
        priority: z.enum(['High', 'Medium', 'Low']),
        status: z.enum(['Pending', 'In Progress', 'Completed']).optional(),
      }),
    )
    .max(30)
    .optional(),
  transcript: z.string().max(120000),
});

type GeminiOperation = 'transcription' | 'summarization' | 'translation' | 'recap' | 'qa';
type GeminiQuotaType =
  | 'rpm'
  | 'rpd'
  | 'tpm'
  | 'tpd'
  | 'billing'
  | 'overload'
  | 'quota_unknown'
  | 'none';

interface GeminiErrorResult {
  status: number;
  message: string;
  errorCode: string;
  quotaType: GeminiQuotaType;
  retryAfterSeconds: number | null;
  retryDelaySource: 'retry_info' | 'retry_after_header' | 'error_message' | 'none';
  quotaMetric: string | null;
  quotaId: string | null;
  model: string;
  operation: GeminiOperation;
}

const MAX_VALID_RETRY_SECONDS = 7 * 24 * 60 * 60;
const UNIX_TIMESTAMP_SECONDS_THRESHOLD = 1_000_000_000;

function redactSecrets(text: string): string {
  return text
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, '[REDACTED_KEY]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[REDACTED_JWT]')
    .replace(/([?&]key=)[^&\s"']+/gi, '$1[REDACTED]')
    .replace(
      /((?:api[_-]?key|x-goog-api-key|authorization|token|secret)["']?\s*[:=]\s*["']?)[^\s"',}&]+/gi,
      '$1[REDACTED]',
    )
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[REDACTED_EMAIL]')
    .replace(/[A-Za-z0-9+/=_-]{120,}/g, '[REDACTED_LONG_DATA]');
}

function formatHumanDuration(totalSeconds: number): string {
  const secs = Math.max(1, Math.ceil(totalSeconds));
  if (secs < 60) {
    return `${secs} ${secs === 1 ? 'second' : 'seconds'}`;
  }
  if (secs < 3600) {
    const mins = Math.ceil(secs / 60);
    return `${mins} ${mins === 1 ? 'minute' : 'minutes'}`;
  }
  const hours = Math.floor(secs / 3600);
  const remMins = Math.round((secs % 3600) / 60);
  if (hours < 48) {
    if (remMins === 0) return `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
    if (remMins === 60) {
      const nextHours = hours + 1;
      return `${nextHours} ${nextHours === 1 ? 'hour' : 'hours'}`;
    }
    return `${hours} ${hours === 1 ? 'hour' : 'hours'} ${remMins} ${remMins === 1 ? 'minute' : 'minutes'}`;
  }
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  if (remHours === 0) return `${days} ${days === 1 ? 'day' : 'days'}`;
  return `${days} ${days === 1 ? 'day' : 'days'} ${remHours} ${remHours === 1 ? 'hour' : 'hours'}`;
}

function parseRetryDelaySeconds(rawValue: unknown, nowMs = Date.now()): number | null {
  if (rawValue === null || rawValue === undefined) return null;
  if (typeof rawValue === 'object' && !Array.isArray(rawValue)) {
    const dur = rawValue as { seconds?: unknown; nanos?: unknown };
    if (dur.seconds !== undefined) {
      const secNum = Number(dur.seconds);
      const nanoNum = dur.nanos !== undefined ? Number(dur.nanos) : 0;
      if (!Number.isFinite(secNum) || !Number.isFinite(nanoNum)) return null;
      const total = secNum + nanoNum / 1e9;
      if (total <= 0 || total >= UNIX_TIMESTAMP_SECONDS_THRESHOLD || total > MAX_VALID_RETRY_SECONDS) {
        return null;
      }
      return Math.ceil(total);
    }
    return null;
  }

  let candidate: number | null = null;
  if (typeof rawValue === 'number') {
    if (!Number.isFinite(rawValue)) return null;
    candidate = rawValue;
  } else if (typeof rawValue === 'string') {
    const trimmed = rawValue.trim();
    if (!trimmed) return null;
    const protoDurMatch = trimmed.match(/^(\d+(?:\.\d+)?)\s*s$/i);
    if (protoDurMatch) {
      candidate = Number(protoDurMatch[1]);
    } else if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      candidate = Number(trimmed);
    } else if (
      /[a-zA-Z]/.test(trimmed) &&
      (trimmed.includes('GMT') || trimmed.includes('UTC') || trimmed.includes(','))
    ) {
      const parsedMs = Date.parse(trimmed);
      if (Number.isFinite(parsedMs)) {
        const diffSeconds = (parsedMs - nowMs) / 1000;
        if (diffSeconds > 0 && diffSeconds <= MAX_VALID_RETRY_SECONDS) {
          return Math.ceil(diffSeconds);
        }
      }
      return null;
    } else {
      return null;
    }
  } else {
    return null;
  }

  if (candidate === null || !Number.isFinite(candidate) || candidate <= 0) return null;
  if (candidate >= UNIX_TIMESTAMP_SECONDS_THRESHOLD || candidate > MAX_VALID_RETRY_SECONDS) {
    return null;
  }
  return Math.ceil(candidate);
}

function tryParseEmbeddedJson(raw: string): Record<string, unknown> | null {
  const firstBrace = raw.indexOf('{');
  const lastBrace = raw.lastIndexOf('}');
  if (firstBrace < 0 || lastBrace <= firstBrace) return null;
  try {
    const parsed: unknown = JSON.parse(raw.slice(firstBrace, lastBrace + 1));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    return null;
  }
  return null;
}

function extractGeminiRetryAfterHeader(err: unknown): string | null {
  if (!err || typeof err !== 'object') return null;
  const e = err as { headers?: unknown; response?: { headers?: unknown } };
  const headers = e.headers ?? e.response?.headers;
  if (!headers || typeof headers !== 'object') return null;
  if (typeof (headers as { get?: unknown }).get === 'function') {
    const val = (headers as { get: (name: string) => string | null }).get('retry-after');
    return val && val.trim() ? val.trim() : null;
  }
  const record = headers as Record<string, unknown>;
  const raw = record['retry-after'] ?? record['Retry-After'];
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
}

function readSafeSdkErrorBody(errObj: Record<string, unknown> | null): {
  bodyType: string;
  bodyText: string;
  parsedBody: Record<string, unknown> | null;
} {
  if (!errObj) return { bodyType: 'none', bodyText: '', parsedBody: null };
  const cause =
    errObj.cause && typeof errObj.cause === 'object'
      ? (errObj.cause as Record<string, unknown>)
      : null;
  const contentType = typeof errObj.contentType === 'string' ? errObj.contentType : '';
  const rawBody = errObj.body ?? cause?.body;
  const bodyType =
    rawBody === null
      ? 'null'
      : Buffer.isBuffer(rawBody)
        ? 'Buffer'
        : rawBody instanceof Uint8Array
          ? 'Uint8Array'
          : typeof rawBody;

  if (typeof rawBody === 'string') {
    let parsed: Record<string, unknown> | null = null;
    try {
      const candidate: unknown = JSON.parse(rawBody);
      if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
        parsed = candidate as Record<string, unknown>;
      }
    } catch {
      // Plain text body
    }
    return { bodyType, bodyText: rawBody, parsedBody: parsed };
  }
  if (Buffer.isBuffer(rawBody) || rawBody instanceof Uint8Array) {
    if (/json|text/i.test(contentType)) {
      const decoded = Buffer.from(rawBody).toString('utf8');
      return { bodyType, bodyText: decoded, parsedBody: tryParseEmbeddedJson(decoded) };
    }
    return {
      bodyType,
      bodyText: `[OMITTED_BINARY_${rawBody.byteLength}_BYTES]`,
      parsedBody: null,
    };
  }
  if (rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody)) {
    let safeJson = '';
    try {
      safeJson = JSON.stringify(rawBody, (key, val) =>
        /^(httpMeta|request|response|headers|authorization|apiKey|api_key|token|data|base64|buffer|bytes)$/i.test(
          key,
        )
          ? '[OMITTED]'
          : val,
      );
    } catch {
      safeJson = '[UNSERIALIZABLE_BODY]';
    }
    return { bodyType, bodyText: safeJson, parsedBody: rawBody as Record<string, unknown> };
  }
  return {
    bodyType,
    bodyText: rawBody !== undefined && rawBody !== null ? String(rawBody) : '',
    parsedBody: null,
  };
}

function extractStructuredGoogleError(err: unknown): {
  errorName: string | null;
  httpStatus: number;
  code: string;
  contentType: string | null;
  bodyType: string;
  bodyPreview: string | null;
  providerMessage: string;
  quotaMetric: string | null;
  quotaId: string | null;
  quotaDescription: string | null;
  quotaDimensions: Record<string, string> | null;
  retryDelaySeconds: number | null;
  retryDelaySource: GeminiErrorResult['retryDelaySource'];
} {
  const errObj = err && typeof err === 'object' ? (err as Record<string, unknown>) : null;
  const causeObj =
    errObj?.cause && typeof errObj.cause === 'object'
      ? (errObj.cause as Record<string, unknown>)
      : null;
  const responseObj =
    errObj?.response && typeof errObj.response === 'object'
      ? (errObj.response as { status?: unknown; data?: unknown })
      : null;

  const rawMsg =
    err instanceof Error
      ? err.message
      : typeof errObj?.message === 'string' && errObj.message.trim()
        ? errObj.message
        : String(err || 'Unexpected server error.');

  const { bodyType, bodyText, parsedBody } = readSafeSdkErrorBody(errObj);
  const embedded = parsedBody || tryParseEmbeddedJson(rawMsg);
  const rawErrProp =
    errObj?.error && typeof errObj.error === 'object' && !Array.isArray(errObj.error)
      ? (errObj.error as Record<string, unknown>)
      : null;

  const nestedError =
    (parsedBody?.error && typeof parsedBody.error === 'object'
      ? (parsedBody.error as Record<string, unknown>)
      : parsedBody) ||
    (rawErrProp?.error && typeof rawErrProp.error === 'object'
      ? (rawErrProp.error as Record<string, unknown>)
      : rawErrProp && !('httpMeta' in rawErrProp)
        ? rawErrProp
        : null) ||
    (embedded?.error && typeof embedded.error === 'object'
      ? (embedded.error as Record<string, unknown>)
      : embedded && !('httpMeta' in embedded)
        ? embedded
        : null) ||
    (responseObj?.data && typeof responseObj.data === 'object'
      ? ((responseObj.data as { error?: Record<string, unknown> }).error ??
          (responseObj.data as Record<string, unknown>))
      : null);

  const statusCandidate =
    typeof errObj?.status === 'number'
      ? errObj.status
      : typeof errObj?.statusCode === 'number'
        ? errObj.statusCode
        : typeof causeObj?.statusCode === 'number'
          ? causeObj.statusCode
          : typeof responseObj?.status === 'number'
            ? responseObj.status
            : typeof nestedError?.code === 'number'
              ? nestedError.code
              : 0;

  const codeCandidate =
    typeof nestedError?.status === 'string'
      ? nestedError.status
      : typeof nestedError?.code === 'string'
        ? nestedError.code
        : typeof errObj?.code === 'string'
          ? errObj.code
          : typeof causeObj?.code === 'string'
            ? causeObj.code
            : '';

  const providerMessage = redactSecrets(
    typeof nestedError?.message === 'string' && nestedError.message.trim()
      ? nestedError.message.trim()
      : bodyText && !bodyText.includes('httpMeta')
        ? bodyText.trim()
        : rawMsg,
  );

  const contentType =
    typeof errObj?.contentType === 'string' && errObj.contentType.trim()
      ? errObj.contentType.trim()
      : null;

  const errorName =
    typeof errObj?.name === 'string' && errObj.name.trim() ? errObj.name.trim() : null;

  const bodyPreview = bodyText ? redactSecrets(bodyText).slice(0, 500) : null;

  const detailsArr = Array.isArray(nestedError?.details)
    ? nestedError.details
    : Array.isArray(errObj?.details)
      ? errObj.details
      : [];

  let quotaMetric: string | null = null;
  let quotaId: string | null = null;
  let quotaDescription: string | null = null;
  let quotaDimensions: Record<string, string> | null = null;
  let retryDelaySeconds: number | null = null;
  let retryDelaySource: GeminiErrorResult['retryDelaySource'] = 'none';

  for (const detail of detailsArr) {
    if (!detail || typeof detail !== 'object') continue;
    const d = detail as Record<string, unknown>;
    const type = typeof d['@type'] === 'string' ? d['@type'] : '';

    if (type.includes('RetryInfo') || 'retryDelay' in d) {
      const parsed = parseRetryDelaySeconds(d.retryDelay);
      if (parsed !== null) {
        retryDelaySeconds = parsed;
        retryDelaySource = 'retry_info';
      }
    }

    if (type.includes('QuotaFailure') && Array.isArray(d.violations)) {
      const first = d.violations[0];
      if (first && typeof first === 'object') {
        const v = first as Record<string, unknown>;
        if (typeof v.quotaMetric === 'string' && v.quotaMetric.trim()) {
          quotaMetric = v.quotaMetric.trim();
        }
        if (typeof v.quotaId === 'string' && v.quotaId.trim()) {
          quotaId = v.quotaId.trim();
        }
        if (typeof v.description === 'string' && v.description.trim()) {
          quotaDescription = redactSecrets(v.description.trim());
        }
        if (
          v.quotaDimensions &&
          typeof v.quotaDimensions === 'object' &&
          !Array.isArray(v.quotaDimensions)
        ) {
          const dims: Record<string, string> = {};
          for (const [k, val] of Object.entries(v.quotaDimensions as Record<string, unknown>)) {
            if (typeof val === 'string') dims[k] = val;
          }
          if (Object.keys(dims).length > 0) quotaDimensions = dims;
        }
      }
    }
  }

  if (retryDelaySeconds === null) {
    const headerVal = extractGeminiRetryAfterHeader(err);
    const parsedHeader = parseRetryDelaySeconds(headerVal);
    if (parsedHeader !== null) {
      retryDelaySeconds = parsedHeader;
      retryDelaySource = 'retry_after_header';
    }
  }

  if (retryDelaySeconds === null) {
    const msgMatch = providerMessage.match(
      /retry\s+in\s+(\d+(?:\.\d+)?)\s*(ms|s|sec|seconds|m|min|minutes|h|hr|hours)\b/i,
    );
    if (msgMatch) {
      const val = Number(msgMatch[1]);
      const unit = msgMatch[2].toLowerCase();
      let seconds = val;
      if (unit === 'ms') seconds = val / 1000;
      else if (unit === 'm' || unit.startsWith('min')) seconds = val * 60;
      else if (unit === 'h' || unit.startsWith('hr') || unit.startsWith('hour')) seconds = val * 3600;
      const parsed = parseRetryDelaySeconds(seconds);
      if (parsed !== null) {
        retryDelaySeconds = parsed;
        retryDelaySource = 'error_message';
      }
    }
  }

  return {
    errorName,
    httpStatus: statusCandidate,
    code: codeCandidate,
    contentType,
    bodyType,
    bodyPreview,
    providerMessage,
    quotaMetric,
    quotaId,
    quotaDescription,
    quotaDimensions,
    retryDelaySeconds,
    retryDelaySource,
  };
}

function classifyGeminiQuotaType(info: {
  httpStatus: number;
  code: string;
  providerMessage: string;
  quotaMetric: string | null;
  quotaId: string | null;
  quotaDescription: string | null;
  retryDelaySeconds: number | null;
}): GeminiQuotaType {
  const combined = [
    info.code,
    info.quotaMetric || '',
    info.quotaId || '',
    info.quotaDescription || '',
    info.providerMessage,
  ]
    .join(' ')
    .toLowerCase();

  if (
    combined.includes('billing') ||
    combined.includes('spend limit') ||
    combined.includes('spend_limit') ||
    combined.includes('spending cap') ||
    combined.includes('insufficient_credit') ||
    combined.includes('insufficient credit') ||
    combined.includes('payment required') ||
    combined.includes('prepayment') ||
    combined.includes('exceeded your current quota, please check your plan') ||
    combined.includes('paid tier')
  ) {
    return 'billing';
  }

  if (
    info.httpStatus === 503 ||
    combined.includes('unavailable') ||
    combined.includes('overloaded') ||
    combined.includes('high demand') ||
    combined.includes('temporarily busy')
  ) {
    return 'overload';
  }

  const isDaily =
    combined.includes('perday') ||
    combined.includes('per_day') ||
    combined.includes('per day') ||
    combined.includes('daily') ||
    combined.includes('rpd') ||
    combined.includes('tpd');

  const isMinute =
    combined.includes('perminute') ||
    combined.includes('per_minute') ||
    combined.includes('per minute') ||
    combined.includes('rpm') ||
    combined.includes('tpm');

  const isToken =
    combined.includes('token') || combined.includes('tpm') || combined.includes('tpd');

  if (isDaily && isToken) return 'tpd';
  if (isDaily) return 'rpd';
  if (isMinute && isToken) return 'tpm';
  if (isMinute) return 'rpm';

  if (info.retryDelaySeconds !== null && info.retryDelaySeconds >= 3600) {
    return isToken ? 'tpd' : 'rpd';
  }

  return 'quota_unknown';
}

function getOperationLabel(operation: GeminiOperation): string {
  switch (operation) {
    case 'transcription':
      return 'transcription';
    case 'summarization':
      return 'summarization';
    case 'translation':
      return 'translation';
    case 'recap':
      return 'follow-up recap';
    case 'qa':
      return 'meeting Q&A';
  }
}

function extractGeminiError(
  err: unknown,
  context: { operation: GeminiOperation; model: string },
): GeminiErrorResult {
  const details = extractStructuredGoogleError(err);
  const { httpStatus, providerMessage, code } = details;
  const upper = `${code} ${providerMessage}`.toUpperCase();
  const opLabel = getOperationLabel(context.operation);
  const opCap = opLabel.charAt(0).toUpperCase() + opLabel.slice(1);

  if (upper.includes('API_KEY_INVALID') || upper.includes('API KEY NOT VALID')) {
    return {
      status: 400,
      errorCode: 'INVALID_API_KEY',
      quotaType: 'none',
      retryAfterSeconds: null,
      retryDelaySource: 'none',
      quotaMetric: details.quotaMetric,
      quotaId: details.quotaId,
      model: context.model,
      operation: context.operation,
      message: 'Gemini API key is invalid. Please check your key in Settings > Secrets.',
    };
  }

  if (httpStatus === 403 || upper.includes('PERMISSION_DENIED')) {
    return {
      status: 403,
      errorCode: 'AUTH_ERROR',
      quotaType: 'none',
      retryAfterSeconds: null,
      retryDelaySource: 'none',
      quotaMetric: details.quotaMetric,
      quotaId: details.quotaId,
      model: context.model,
      operation: context.operation,
      message: 'Access denied by the AI service. Please verify your API key in Settings > Secrets.',
    };
  }

  if (
    httpStatus === 429 ||
    upper.includes('RESOURCE_EXHAUSTED') ||
    upper.includes('RATE LIMIT') ||
    upper.includes('QUOTA')
  ) {
    const quotaType = classifyGeminiQuotaType(details);
    const delay = details.retryDelaySeconds;
    const formattedDelay = delay !== null ? formatHumanDuration(delay) : null;
    const resetSuffix = formattedDelay ? ` (in approximately ${formattedDelay})` : '';

    if (quotaType === 'billing') {
      return {
        status: 429,
        errorCode: 'BILLING_LIMIT',
        quotaType,
        retryAfterSeconds: null,
        retryDelaySource: details.retryDelaySource,
        quotaMetric: details.quotaMetric,
        quotaId: details.quotaId,
        model: context.model,
        operation: context.operation,
        message:
          'The Gemini API billing or project usage limit has been reached. Check your Google AI Studio billing and usage settings.',
      };
    }

    if (quotaType === 'rpd' || quotaType === 'tpd' || quotaType === 'tpm' || quotaType === 'rpm') {
      const codeMap = {
        rpd: 'QUOTA_RPD',
        tpd: 'QUOTA_TPD',
        tpm: 'QUOTA_TPM',
        rpm: 'RATE_LIMIT_RPM',
      } as const;
      return {
        status: 429,
        errorCode: codeMap[quotaType],
        quotaType,
        retryAfterSeconds: delay,
        retryDelaySource: details.retryDelaySource,
        quotaMetric: details.quotaMetric,
        quotaId: details.quotaId,
        model: context.model,
        operation: context.operation,
        message:
          quotaType === 'rpm'
            ? formattedDelay
              ? `Too many ${opLabel} requests. Please try again in approximately ${formattedDelay}.`
              : `Too many ${opLabel} requests. Please wait a moment and try again.`
            : `${opCap} usage limit reached. Please try again after the quota resets${resetSuffix}.`,
      };
    }

    return {
      status: 429,
      errorCode: 'QUOTA_EXHAUSTED',
      quotaType: 'quota_unknown',
      retryAfterSeconds: delay,
      retryDelaySource: details.retryDelaySource,
      quotaMetric: details.quotaMetric,
      quotaId: details.quotaId,
      model: context.model,
      operation: context.operation,
      message: formattedDelay
        ? `${opCap} quota limit reached. Please try again in approximately ${formattedDelay}.`
        : `${opCap} quota limit reached. Please try again after your quota resets.`,
    };
  }

  if (httpStatus === 404 || upper.includes('NOT_FOUND')) {
    return {
      status: 404,
      errorCode: 'MODEL_NOT_FOUND',
      quotaType: 'none',
      retryAfterSeconds: null,
      retryDelaySource: 'none',
      quotaMetric: details.quotaMetric,
      quotaId: details.quotaId,
      model: context.model,
      operation: context.operation,
      message: `Requested AI model (${context.model}) could not be reached. Please try again later.`,
    };
  }

  if (upper.includes('SAFETY') || upper.includes('BLOCKED') || upper.includes('PROHIBITED')) {
    return {
      status: 422,
      errorCode: 'SAFETY_BLOCKED',
      quotaType: 'none',
      retryAfterSeconds: null,
      retryDelaySource: 'none',
      quotaMetric: details.quotaMetric,
      quotaId: details.quotaId,
      model: context.model,
      operation: context.operation,
      message:
        context.operation === 'transcription'
          ? 'The AI service could not process this audio due to content restrictions.'
          : 'The AI service could not process this request due to content restrictions.',
    };
  }

  if (
    httpStatus === 400 ||
    upper.includes('INVALID_ARGUMENT') ||
    upper.includes('UNSUPPORTED') ||
    upper.includes('DECODE') ||
    upper.includes('CORRUPT')
  ) {
    const isMimeOrFormatError =
      upper.includes('MIME') ||
      upper.includes('UNSUPPORTED AUDIO') ||
      upper.includes('UNSUPPORTED FORMAT') ||
      upper.includes('UNSUPPORTED FILE') ||
      upper.includes('CODEC');
    const isAudioDecodeError =
      upper.includes('INVALID_AUDIO') ||
      upper.includes('INVALID AUDIO') ||
      upper.includes('DECODE') ||
      upper.includes('CORRUPT') ||
      upper.includes('EMPTY AUDIO') ||
      upper.includes('NO AUDIO') ||
      upper.includes('MALFORMED AUDIO');
    const isModelOrParamError =
      upper.includes('UNKNOWN NAME') ||
      upper.includes('INVALID VALUE AT') ||
      upper.includes('MODEL') ||
      upper.includes('SCHEMA') ||
      upper.includes('MODALITY') ||
      upper.includes('FIELD') ||
      upper.includes('STORE');

    if (context.operation === 'transcription' && isMimeOrFormatError && !isModelOrParamError) {
      return {
        status: 400,
        errorCode: 'UNSUPPORTED_AUDIO_FORMAT',
        quotaType: 'none',
        retryAfterSeconds: null,
        retryDelaySource: 'none',
        quotaMetric: details.quotaMetric,
        quotaId: details.quotaId,
        model: context.model,
        operation: context.operation,
        message:
          'The AI service does not support this audio format. Please try a standard MP3, WAV, or WEBM recording.',
      };
    }

    if (context.operation === 'transcription' && isAudioDecodeError && !isModelOrParamError) {
      return {
        status: 400,
        errorCode: 'INVALID_AUDIO',
        quotaType: 'none',
        retryAfterSeconds: null,
        retryDelaySource: 'none',
        quotaMetric: details.quotaMetric,
        quotaId: details.quotaId,
        model: context.model,
        operation: context.operation,
        message:
          'This audio file could not be processed. Please upload a valid, uncorrupted MP3, WAV, M4A, MP4, or WEBM recording.',
      };
    }

    return {
      status: 400,
      errorCode: 'INVALID_REQUEST',
      quotaType: 'none',
      retryAfterSeconds: null,
      retryDelaySource: 'none',
      quotaMetric: details.quotaMetric,
      quotaId: details.quotaId,
      model: context.model,
      operation: context.operation,
      message:
        'The AI request was rejected due to an invalid model or request parameter. Please check server logs for details.',
    };
  }

  if (
    upper.includes('TIMEOUT') ||
    upper.includes('ETIMEDOUT') ||
    upper.includes('ABORTED') ||
    httpStatus === 504
  ) {
    return {
      status: 504,
      errorCode: 'TIMEOUT',
      quotaType: 'none',
      retryAfterSeconds: null,
      retryDelaySource: 'none',
      quotaMetric: details.quotaMetric,
      quotaId: details.quotaId,
      model: context.model,
      operation: context.operation,
      message:
        context.operation === 'transcription'
          ? 'The transcription request timed out. Please try a shorter recording or retry.'
          : `The ${opLabel} request timed out. Please try again.`,
    };
  }

  if (httpStatus === 503 || upper.includes('UNAVAILABLE') || upper.includes('OVERLOADED')) {
    return {
      status: 503,
      errorCode: 'SERVICE_OVERLOAD',
      quotaType: 'overload',
      retryAfterSeconds: details.retryDelaySeconds,
      retryDelaySource: details.retryDelaySource,
      quotaMetric: details.quotaMetric,
      quotaId: details.quotaId,
      model: context.model,
      operation: context.operation,
      message: `The ${opLabel} service is temporarily busy. Please try again shortly.`,
    };
  }

  if (providerMessage.includes('GEMINI_API_KEY')) {
    return {
      status: 500,
      errorCode: 'CONFIG_ERROR',
      quotaType: 'none',
      retryAfterSeconds: null,
      retryDelaySource: 'none',
      quotaMetric: null,
      quotaId: null,
      model: context.model,
      operation: context.operation,
      message: 'Server AI configuration is missing. Please check Settings > Secrets.',
    };
  }

  return {
    status: httpStatus >= 400 && httpStatus < 600 ? httpStatus : 500,
    errorCode: 'AI_ERROR',
    quotaType: 'none',
    retryAfterSeconds: null,
    retryDelaySource: 'none',
    quotaMetric: details.quotaMetric,
    quotaId: details.quotaId,
    model: context.model,
    operation: context.operation,
    message: `Failed to process the ${opLabel} request. Please try again.`,
  };
}

function sendGeminiError(
  res: Response,
  err: unknown,
  context: { operation: GeminiOperation; model: string },
): void {
  const details = extractStructuredGoogleError(err);
  const info = extractGeminiError(err, context);

  console.error('[GEMINI_ERROR]', {
    operation: info.operation,
    model: info.model,
    errorName: details.errorName,
    httpStatus: details.httpStatus || info.status,
    code: details.code || info.errorCode,
    contentType: details.contentType,
    bodyType: details.bodyType,
    quotaType: info.quotaType,
    quotaMetric: details.quotaMetric,
    quotaId: details.quotaId,
    retryDelaySeconds: info.retryAfterSeconds,
    retryDelaySource: info.retryDelaySource,
    bodyPreview: details.bodyPreview,
    messagePreview: details.providerMessage.slice(0, 240),
  });

  if (info.retryAfterSeconds !== null && info.retryAfterSeconds > 0) {
    res.setHeader('Retry-After', String(info.retryAfterSeconds));
  }

  res.status(info.status).json({
    success: false,
    error: info.message,
    errorCode: info.errorCode,
    quotaType: info.quotaType,
    retryAfterSeconds: info.retryAfterSeconds,
    model: info.model,
    operation: info.operation,
  });
}

function extractInteractionText(interaction: unknown): string {
  if (!interaction || typeof interaction !== 'object') return '';
  const data = interaction as {
    output_text?: unknown;
    steps?: unknown;
  };
  if (typeof data.output_text === 'string' && data.output_text.trim()) {
    return data.output_text.trim();
  }
  if (Array.isArray(data.steps)) {
    const parts: string[] = [];
    for (const step of data.steps) {
      if (!step || typeof step !== 'object') continue;
      const s = step as { type?: unknown; content?: unknown };
      if (s.type !== 'model_output' || !Array.isArray(s.content)) continue;
      for (const block of s.content) {
        if (!block || typeof block !== 'object') continue;
        const b = block as { type?: unknown; text?: unknown };
        if (b.type === 'text' && typeof b.text === 'string' && b.text.trim()) {
          parts.push(b.text.trim());
        }
      }
    }
    return parts.join('\n').trim();
  }
  return '';
}

function stripJsonCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced && fenced[1]) {
    return fenced[1].trim();
  }
  return trimmed;
}

function cleanAndValidateTranscript(
  rawText: string,
): { ok: true; transcript: string } | { ok: false; error: string } {
  let cleaned = (rawText || '').trim();
  if (!cleaned) {
    return {
      ok: false,
      error: 'No clear speech was detected in this recording. Please try a clearer audio file.',
    };
  }

  if (/^\s*\{[\s\S]*\}\s*$/.test(cleaned)) {
    try {
      const parsed = JSON.parse(cleaned) as Record<string, unknown>;
      if (
        parsed &&
        typeof parsed === 'object' &&
        typeof parsed.transcript === 'string' &&
        parsed.transcript.trim()
      ) {
        cleaned = parsed.transcript.trim();
      } else {
        return {
          ok: false,
          error:
            'The transcription service returned structured data instead of spoken text. Please retry.',
        };
      }
    } catch {
      // Proceed to content checks
    }
  }

  if (
    /^\s*<!doctype\s+html/i.test(cleaned) ||
    /<\/?(html|head|body|script|style)\b/i.test(cleaned)
  ) {
    return {
      ok: false,
      error: 'The transcription service returned invalid markup instead of speech. Please retry.',
    };
  }

  if (/^\s*```[a-zA-Z0-9_-]*\n[\s\S]*```\s*$/.test(cleaned)) {
    const langMatch = cleaned.match(/^\s*```([a-zA-Z0-9_-]*)/);
    const fenceLang = (langMatch?.[1] || '').toLowerCase();
    if (!fenceLang || fenceLang === 'text' || fenceLang === 'txt') {
      cleaned = cleaned
        .replace(/^\s*```[a-zA-Z0-9_-]*\n/, '')
        .replace(/\n```\s*$/, '')
        .trim();
    } else {
      return {
        ok: false,
        error:
          'The transcription service returned code instead of spoken words. Please upload a clear speech recording.',
      };
    }
  }

  if (!cleaned) {
    return {
      ok: false,
      error: 'No clear speech was detected in this recording. Please try a clearer audio file.',
    };
  }

  return { ok: true, transcript: cleaned };
}

function parseAiJsonObject(rawText: string): Record<string, unknown> | null {
  const candidate = stripJsonCodeFences(rawText);
  if (!candidate) return null;
  try {
    const parsed: unknown = JSON.parse(candidate);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    const firstBrace = candidate.indexOf('{');
    const lastBrace = candidate.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        const sliced: unknown = JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
        if (sliced && typeof sliced === 'object' && !Array.isArray(sliced)) {
          return sliced as Record<string, unknown>;
        }
      } catch {
        return null;
      }
    }
  }
  return null;
}

function handleSingleAudioUpload(req: Request, res: Response, next: NextFunction): void {
  upload.single('audio')(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({
          success: false,
          error: 'Audio file exceeds the 20 MB limit. Please upload a smaller recording.',
        });
        return;
      }
      if (err.code === 'LIMIT_UNEXPECTED_FILE') {
        res.status(400).json({
          success: false,
          error: 'Invalid upload field. Please send the recording under the "audio" field.',
        });
        return;
      }
      res.status(400).json({
        success: false,
        error: err.message || 'Could not read the uploaded audio file.',
      });
      return;
    }
    const message =
      err instanceof Error && err.message
        ? err.message
        : 'Unsupported or invalid audio file. Please upload MP3, WAV, M4A, MP4, or WEBM.';
    res.status(400).json({ success: false, error: message });
  });
}

async function withRetry<T>(fn: () => Promise<T>, maxAttempts = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const errObj =
        err && typeof err === 'object'
          ? (err as { status?: unknown; statusCode?: unknown; message?: unknown })
          : null;
      const status =
        typeof errObj?.status === 'number'
          ? errObj.status
          : typeof errObj?.statusCode === 'number'
            ? errObj.statusCode
            : 0;
      const msg = err instanceof Error ? err.message : String(err);
      if (status === 503 || msg.includes('503') || msg.toUpperCase().includes('UNAVAILABLE')) {
        await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));

app.use('/api', (_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
});

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ ok: true, service: 'minutewise-ai-api' });
});

app.post(
  '/api/audio/transcribe',
  requireFirebaseAuth,
  handleSingleAudioUpload,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      if (!req.authUser?.uid) {
        res.status(401).json({
          success: false,
          error: 'Authentication required. Please sign in with Google.',
        });
        return;
      }

      const body = req.body as Record<string, unknown> | undefined;
      if (body && typeof body === 'object') {
        if (typeof body.ownerId === 'string' && body.ownerId !== req.authUser.uid) {
          res.status(403).json({ success: false, error: 'Forbidden: account ownership mismatch.' });
          return;
        }
        if (typeof body.uid === 'string' && body.uid !== req.authUser.uid) {
          res.status(403).json({ success: false, error: 'Forbidden: account ownership mismatch.' });
          return;
        }
      }

      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({
          success: false,
          error: 'Gemini API key is not configured on the server. Please check Settings > Secrets.',
        });
        return;
      }

      const file = req.file;
      if (!file || !file.buffer || file.size === 0 || file.buffer.length === 0) {
        res.status(400).json({
          success: false,
          error: 'Please select a non-empty MP3, WAV, M4A, MP4, or WEBM recording file.',
        });
        return;
      }

      const rawInputLanguage = String(req.body?.inputLanguage || 'Auto Detect Language').trim();
      if (!SUPPORTED_INPUT_LANGUAGE_SET.has(rawInputLanguage)) {
        res.status(400).json({
          success: false,
          error: 'Unsupported input language selected.',
        });
        return;
      }
      const inputLanguage = rawInputLanguage;
      const ext = path.extname(file.originalname || '').toLowerCase();
      const baseMime = normalizeMimeType(file.mimetype);
      const detectedByBytes = detectAudioMimeFromBytes(file.buffer);

      if (!detectedByBytes && hasDisguisedNonAudioHeader(file.buffer)) {
        res.status(400).json({
          success: false,
          error:
            'Unsupported or corrupted file. Please upload a valid MP3, WAV, M4A, MP4, or WEBM recording.',
        });
        return;
      }

      const resolvedMime =
        detectedByBytes || AUDIO_MIME_MAP[ext] || BASE_MIME_TO_CANONICAL[baseMime] || '';

      if (!resolvedMime) {
        res.status(400).json({
          success: false,
          error: 'Unsupported audio format. Please upload MP3, WAV, M4A, MP4, or WEBM.',
        });
        return;
      }

      console.info('[AUDIO_UPLOAD_DIAG]', {
        model: TRANSCRIBE_MODEL,
        byteSize: file.buffer.length,
        ext: ext || null,
        clientMime: baseMime || null,
        detectedByBytes: detectedByBytes || null,
        resolvedMime,
        headerHex: file.buffer.subarray(0, 8).toString('hex'),
        inputLanguage,
      });

      const base64Audio = file.buffer.toString('base64');

      const languagePrompt =
        inputLanguage === 'Auto Detect Language' || inputLanguage === 'Auto-detected'
          ? 'Transcribe only the exact spoken words from this meeting audio in their original spoken language. Do not translate, summarize, add commentary, return JSON, return HTML, return markdown code fences, or invent dialogue. Preserve speaker changes if clear, proper nouns, numbers, dates, and technical terms.'
          : `Transcribe only the exact spoken words from this meeting audio in ${inputLanguage}. Do not translate, summarize, add commentary, return JSON, return HTML, return markdown code fences, or invent dialogue. Preserve speaker changes if clear, proper nouns, numbers, dates, and technical terms.`;

      const transcription = await withRetry(() =>
        audioAi.interactions.create({
          model: TRANSCRIBE_MODEL,
          input: [
            {
              type: 'audio',
              data: base64Audio,
              mime_type: resolvedMime,
            },
            {
              type: 'text',
              text: languagePrompt,
            },
          ],
          store: false,
        }),
      );

      const status = typeof transcription?.status === 'string' ? transcription.status : '';
      if (status === 'failed' || status === 'cancelled') {
        res.status(502).json({
          success: false,
          error: 'The transcription service could not complete this request. Please try again.',
        });
        return;
      }

      const rawTranscript = extractInteractionText(transcription);
      const checked = cleanAndValidateTranscript(rawTranscript);
      if (checked.ok === false) {
        res.status(422).json({
          success: false,
          error: checked.error,
        });
        return;
      }
      const transcript = checked.transcript;

      const skipLanguageDetection =
        String(req.body?.skipLanguageDetection || '').trim().toLowerCase() === 'true';

      let detectedLanguage =
        inputLanguage === 'Auto Detect Language' || inputLanguage === 'Auto-detected'
          ? 'Auto-detected'
          : inputLanguage;

      if (
        !skipLanguageDetection &&
        (inputLanguage === 'Auto Detect Language' || inputLanguage === 'Auto-detected')
      ) {
        try {
          const langCheck = await ai.interactions.create({
            model: TEXT_MODEL,
            input: `Identify the primary language of the following transcript. Respond with ONLY the single language name in English (e.g., English, Telugu, Hindi, Tamil, Kannada, Malayalam, Bengali, Marathi, Spanish, French, German, Japanese, Chinese).\n\nTranscript snippet:\n${transcript.slice(0, 1200)}`,
            generation_config: { thinking_level: 'minimal' },
            store: false,
          });
          const detected = extractInteractionText(langCheck).split('\n')[0]?.slice(0, 40);
          if (detected) detectedLanguage = normalizeDetectedLanguage(detected);
        } catch {
          detectedLanguage = 'Auto-detected';
        }
      }

      res.status(200).json({
        success: true,
        transcript,
        language: detectedLanguage,
      });
    } catch (err) {
      sendGeminiError(res, err, { operation: 'transcription', model: TRANSCRIBE_MODEL });
    }
  },
);

app.post(
  '/api/meetings/summarize',
  requireFirebaseAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      if (!req.authUser?.uid) {
        res.status(401).json({
          success: false,
          error: 'Authentication required. Please sign in with Google.',
        });
        return;
      }

      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({
          success: false,
          error: 'Gemini API key is not configured on the server. Please check Settings > Secrets.',
        });
        return;
      }

      const parsed = SummarizeRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          success: false,
          error: parsed.error.issues[0]?.message || 'Invalid summarization request.',
        });
        return;
      }

      const transcriptCheck = cleanAndValidateTranscript(parsed.data.transcript);
      if (transcriptCheck.ok === false) {
        res.status(422).json({ success: false, error: transcriptCheck.error });
        return;
      }

      const transcript = transcriptCheck.transcript;
      const inputLanguage = parsed.data.inputLanguage || parsed.data.language || 'Auto Detect Language';
      const outputLanguage = parsed.data.outputLanguage || 'English';
      const { meetingTitle, duration } = parsed.data;
      const summaryLength =
        parsed.data.summaryLength || (transcript.length >= 1500 ? 'detailed' : 'standard');
      const isLongTranscript = transcript.length >= 1500;
      const summaryRule =
        summaryLength === 'detailed'
          ? isLongTranscript
            ? '5. Write shortSummary as a comprehensive, line-by-line summary of the main points with BETWEEN 50 AND 100 concise, informative plain-text lines separated by single newlines (\\n). Group logically using short plain section headings (e.g., "Overview:", "Main Points:", "Key Takeaways:", "Decisions:", "Open Questions:", "Next Steps:"). Keep each line crisp (roughly 60–110 characters) so the total stays under 9,500 characters. Cover only facts actually spoken—never invent, pad, or dump raw transcript verbatim, and never return code or HTML.'
            : '5. Write shortSummary as a structured, line-by-line summary of every main point separated by single newlines (\\n), using short plain headings where helpful (e.g., "Overview:", "Main Points:", "Decisions:", "Next Steps:"). For longer transcripts write 50 to 100 lines; because this transcript is shorter, cover all real points thoroughly without padding or inventing facts, and never return code, HTML, or raw transcript dumps.'
          : '5. Keep shortSummary concise, readable, and plain-language (2 to 5 sentences). Never return programming code, HTML, or raw transcript dumps as the summary.';

      const systemInstruction = `You are MINUTEWISE AI, a careful multilingual meeting summarization and task extraction assistant.
Rules you must follow:
1. Input language hint: ${inputLanguage}. Automatically detect the true primary language of the transcript for "detectedLanguage".
2. Write ALL summary fields (title, mainTopic, shortSummary, discussionPoints, keyDecisions, unresolvedQuestions, importantDates, and each action item description) clearly in ${outputLanguage}.
3. Preserve personal names, company/project names, exact dates, numbers, URLs, and technical terms accurately without mistranslating them.
4. NEVER invent or hallucinate missing details. If the meeting date, duration, participants, task owner, or deadline cannot be determined confidently from the transcript, write exactly "Not specified".
${summaryRule}
6. Extract concrete discussionPoints (max 15), keyDecisions (max 15), unresolvedQuestions (max 15), importantDates (max 15), and actionItems (max 20) with realistic priority ("High", "Medium", or "Low").
7. For EVERY action item, include "sourceSentence": copy the exact verbatim sentence or short quote from the transcript that supports that task (keep it in the original wording, max 400 characters; if unclear, write "Not specified").
8. Return strictly valid JSON matching the requested schema.`;

      const userPrompt = [
        meetingTitle ? `Preferred title hint: ${meetingTitle}` : '',
        duration ? `Known recording duration: ${duration}` : '',
        `Transcript:\n${transcript}`,
      ]
        .filter(Boolean)
        .join('\n\n');

      const interaction = await withRetry(() =>
        ai.interactions.create({
          model: TEXT_MODEL,
          input: userPrompt,
          system_instruction: systemInstruction,
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                meetingDate: { type: 'string' },
                duration: { type: 'string' },
                participants: { type: 'string' },
                mainTopic: { type: 'string' },
                detectedLanguage: { type: 'string' },
                shortSummary: { type: 'string' },
                discussionPoints: { type: 'array', items: { type: 'string' } },
                keyDecisions: { type: 'array', items: { type: 'string' } },
                actionItems: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      description: { type: 'string' },
                      assignedTo: { type: 'string' },
                      deadline: { type: 'string' },
                      priority: { type: 'string', enum: ['High', 'Medium', 'Low'] },
                      sourceSentence: { type: 'string' },
                    },
                    required: ['description', 'assignedTo', 'deadline', 'priority', 'sourceSentence'],
                  },
                },
                unresolvedQuestions: { type: 'array', items: { type: 'string' } },
                importantDates: { type: 'array', items: { type: 'string' } },
              },
              required: [
                'title',
                'meetingDate',
                'duration',
                'participants',
                'mainTopic',
                'detectedLanguage',
                'shortSummary',
                'discussionPoints',
                'keyDecisions',
                'actionItems',
                'unresolvedQuestions',
                'importantDates',
              ],
            },
          },
        }),
      );

      const status = typeof interaction?.status === 'string' ? interaction.status : '';
      if (status === 'failed' || status === 'cancelled') {
        res.status(502).json({
          success: false,
          error: 'The AI summarization service could not complete this request. Please retry.',
        });
        return;
      }

      const rawText = extractInteractionText(interaction);
      const result = rawText ? parseAiJsonObject(rawText) : null;
      const shortSummary =
        result && typeof result.shortSummary === 'string' ? result.shortSummary.trim() : '';
      if (!result || shortSummary.length < 10) {
        res.status(502).json({
          success: false,
          error: 'The AI did not produce a complete meeting summary. Please retry.',
        });
        return;
      }

      res.status(200).json({
        success: true,
        title:
          String(result.title || meetingTitle || 'Untitled Meeting').trim().slice(0, 200) ||
          'Untitled Meeting',
        meetingDate: String(result.meetingDate || 'Not specified').trim().slice(0, 60) || 'Not specified',
        duration:
          String(duration || result.duration || 'Not specified').trim().slice(0, 60) || 'Not specified',
        participants:
          String(result.participants || 'Not specified').trim().slice(0, 1000) || 'Not specified',
        mainTopic:
          String(result.mainTopic || 'Not specified').trim().slice(0, 500) || 'Not specified',
        detectedLanguage: normalizeDetectedLanguage(result.detectedLanguage || inputLanguage),
        outputLanguage,
        shortSummary: shortSummary.slice(0, 9800),
        discussionPoints: Array.isArray(result.discussionPoints)
          ? result.discussionPoints
              .filter((s: unknown): s is string => typeof s === 'string' && Boolean(s.trim()))
              .slice(0, 30)
              .map((s) => s.trim().slice(0, 1000))
          : [],
        keyDecisions: Array.isArray(result.keyDecisions)
          ? result.keyDecisions
              .filter((s: unknown): s is string => typeof s === 'string' && Boolean(s.trim()))
              .slice(0, 30)
              .map((s) => s.trim().slice(0, 1000))
          : [],
        actionItems: Array.isArray(result.actionItems)
          ? result.actionItems
              .filter((item: unknown): item is Record<string, unknown> =>
                Boolean(item && typeof item === 'object'),
              )
              .slice(0, 25)
              .map((item) => ({
                description: String(item.description || '').trim().slice(0, 1000),
                assignedTo:
                  String(item.assignedTo || 'Not specified').trim().slice(0, 120) || 'Not specified',
                deadline:
                  String(item.deadline || 'Not specified').trim().slice(0, 80) || 'Not specified',
                priority:
                  item.priority === 'High' || item.priority === 'Low' ? item.priority : 'Medium',
                sourceSentence:
                  String(item.sourceSentence || 'Not specified').trim().slice(0, 500) ||
                  'Not specified',
              }))
              .filter((item) => item.description.length > 0)
          : [],
        unresolvedQuestions: Array.isArray(result.unresolvedQuestions)
          ? result.unresolvedQuestions
              .filter((s: unknown): s is string => typeof s === 'string' && Boolean(s.trim()))
              .slice(0, 30)
              .map((s) => s.trim().slice(0, 1000))
          : [],
        importantDates: Array.isArray(result.importantDates)
          ? result.importantDates
              .filter((s: unknown): s is string => typeof s === 'string' && Boolean(s.trim()))
              .slice(0, 30)
              .map((s) => s.trim().slice(0, 500))
          : [],
      });
    } catch (err) {
      sendGeminiError(res, err, { operation: 'summarization', model: TEXT_MODEL });
    }
  },
);

app.post(
  '/api/meetings/translate',
  requireFirebaseAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      if (!req.authUser?.uid) {
        res.status(401).json({ error: 'Authentication required. Please sign in with Google.' });
        return;
      }
      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({
          error: 'Gemini API key is not configured on the server. Please check Settings > Secrets.',
        });
        return;
      }
      const parsed = TranslateRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid translation request.',
        });
        return;
      }
      const data = parsed.data;
      const interaction = await withRetry(() =>
        ai.interactions.create({
          model: TEXT_MODEL,
          system_instruction: `Translate this structured meeting summary accurately into ${data.targetLanguage}. Preserve personal names, project names, dates, numbers, technical terms, and all line breaks (\\n) inside shortSummary without distorting them. Return strictly valid JSON matching the schema and preserve the exact array lengths and actionItem order.`,
          input: JSON.stringify({
            title: data.title,
            mainTopic: data.mainTopic,
            shortSummary: data.shortSummary,
            discussionPoints: data.discussionPoints,
            keyDecisions: data.keyDecisions,
            unresolvedQuestions: data.unresolvedQuestions,
            importantDates: data.importantDates,
            actionItems: data.actionItems,
          }),
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                mainTopic: { type: 'string' },
                shortSummary: { type: 'string' },
                discussionPoints: { type: 'array', items: { type: 'string' } },
                keyDecisions: { type: 'array', items: { type: 'string' } },
                unresolvedQuestions: { type: 'array', items: { type: 'string' } },
                importantDates: { type: 'array', items: { type: 'string' } },
                actionItems: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      id: { type: 'string' },
                      description: { type: 'string' },
                      assignedTo: { type: 'string' },
                      deadline: { type: 'string' },
                      priority: { type: 'string', enum: ['High', 'Medium', 'Low'] },
                    },
                    required: ['description', 'assignedTo', 'deadline', 'priority'],
                  },
                },
              },
              required: [
                'title',
                'mainTopic',
                'shortSummary',
                'discussionPoints',
                'keyDecisions',
                'unresolvedQuestions',
                'importantDates',
                'actionItems',
              ],
            },
          },
        }),
      );

      const rawText = extractInteractionText(interaction);
      const translated = rawText ? parseAiJsonObject(rawText) : null;
      if (!translated) {
        res.status(502).json({ success: false, error: 'Translation returned an invalid response.' });
        return;
      }

      res.json({
        success: true,
        outputLanguage: data.targetLanguage,
        title: String(translated.title || data.title).slice(0, 200),
        mainTopic: String(translated.mainTopic || data.mainTopic).slice(0, 500),
        shortSummary: String(translated.shortSummary || data.shortSummary).slice(0, 10000),
        discussionPoints: Array.isArray(translated.discussionPoints)
          ? translated.discussionPoints.slice(0, 30).map((s: unknown) => String(s).slice(0, 1000))
          : data.discussionPoints,
        keyDecisions: Array.isArray(translated.keyDecisions)
          ? translated.keyDecisions.slice(0, 30).map((s: unknown) => String(s).slice(0, 1000))
          : data.keyDecisions,
        unresolvedQuestions: Array.isArray(translated.unresolvedQuestions)
          ? translated.unresolvedQuestions.slice(0, 30).map((s: unknown) => String(s).slice(0, 1000))
          : data.unresolvedQuestions,
        importantDates: Array.isArray(translated.importantDates)
          ? translated.importantDates.slice(0, 30).map((s: unknown) => String(s).slice(0, 500))
          : data.importantDates,
        actionItems: Array.isArray(translated.actionItems)
          ? translated.actionItems.slice(0, 30).map((item: Record<string, unknown>, idx: number) => ({
              id: data.actionItems[idx]?.id,
              description: String(
                item.description || data.actionItems[idx]?.description || '',
              ).slice(0, 1000),
              assignedTo: String(
                item.assignedTo || data.actionItems[idx]?.assignedTo || 'Not specified',
              ).slice(0, 120),
              deadline: String(
                item.deadline || data.actionItems[idx]?.deadline || 'Not specified',
              ).slice(0, 80),
              priority:
                item.priority === 'High' || item.priority === 'Low'
                  ? item.priority
                  : data.actionItems[idx]?.priority || 'Medium',
            }))
          : data.actionItems,
      });
    } catch (err) {
      sendGeminiError(res, err, { operation: 'translation', model: TEXT_MODEL });
    }
  },
);

app.post(
  '/api/meetings/recap',
  requireFirebaseAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      if (!req.authUser?.uid) {
        res.status(401).json({ error: 'Authentication required. Please sign in with Google.' });
        return;
      }
      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({
          error: 'Gemini API key is not configured on the server. Please check Settings > Secrets.',
        });
        return;
      }
      const parsed = RecapRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid recap request.' });
        return;
      }
      const data = parsed.data;
      const toneGuide =
        data.tone === 'concise'
          ? 'Keep both the email and chat recap very brief, crisp, and scannable.'
          : data.tone === 'friendly'
            ? 'Use a warm, approachable, collaborative team tone.'
            : 'Use a clear, polished, professional business tone.';

      const interaction = await withRetry(() =>
        ai.interactions.create({
          model: TEXT_MODEL,
          system_instruction: `You are MINUTEWISE AI, drafting accurate post-meeting follow-up communications.
Rules:
1. Write EVERYTHING in ${data.outputLanguage}.
2. ${toneGuide}
3. Use ONLY the facts provided in the meeting context. NEVER invent owners, deadlines, emails, URLs, or decisions.
4. "emailSubject": crisp subject line (under 100 chars).
5. "emailBody": complete plain-text follow-up email.
6. "chatRecap": compact plain-text recap formatted cleanly for Slack, Teams, or WhatsApp.
7. Return strictly valid JSON matching the schema.`,
          input: JSON.stringify({
            title: data.title,
            meetingDate: data.meetingDate || 'Not specified',
            duration: data.duration || 'Not specified',
            participants: data.participants || 'Not specified',
            mainTopic: data.mainTopic || 'Not specified',
            shortSummary: data.shortSummary,
            keyDecisions: data.keyDecisions,
            unresolvedQuestions: data.unresolvedQuestions,
            importantDates: data.importantDates,
            actionItems: data.actionItems,
          }),
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                emailSubject: { type: 'string' },
                emailBody: { type: 'string' },
                chatRecap: { type: 'string' },
              },
              required: ['emailSubject', 'emailBody', 'chatRecap'],
            },
          },
        }),
      );

      const rawText = extractInteractionText(interaction);
      const result = rawText ? parseAiJsonObject(rawText) : null;
      if (!result) {
        res.status(502).json({ success: false, error: 'Recap generation returned an invalid response.' });
        return;
      }
      res.json({
        success: true,
        emailSubject: String(result.emailSubject || `Follow-up: ${data.title}`).slice(0, 200),
        emailBody: String(result.emailBody || '').slice(0, 12000),
        chatRecap: String(result.chatRecap || '').slice(0, 6000),
        outputLanguage: data.outputLanguage,
        tone: data.tone,
      });
    } catch (err) {
      sendGeminiError(res, err, { operation: 'recap', model: TEXT_MODEL });
    }
  },
);

app.post(
  '/api/meetings/ask',
  requireFirebaseAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      if (!req.authUser?.uid) {
        res.status(401).json({ error: 'Authentication required. Please sign in with Google.' });
        return;
      }
      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({
          error: 'Gemini API key is not configured on the server. Please check Settings > Secrets.',
        });
        return;
      }
      const parsed = AskMeetingRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid question request.',
        });
        return;
      }
      const data = parsed.data;
      const interaction = await withRetry(() =>
        ai.interactions.create({
          model: TEXT_MODEL,
          system_instruction: `You are MINUTEWISE AI answering a user's question strictly from a single saved meeting record.
Rules:
1. Answer clearly and concisely in ${data.outputLanguage}.
2. Use ONLY information present in the provided meeting summary, decisions, action items, dates, and transcript.
3. NEVER invent facts, guesses, external knowledge, or assumptions. If not mentioned, explicitly say it was not specified in this meeting.
4. Return plain text without markdown code blocks or HTML.`,
          input: JSON.stringify({
            question: data.question,
            meeting: {
              title: data.title,
              meetingDate: data.meetingDate || 'Not specified',
              participants: data.participants || 'Not specified',
              shortSummary: data.shortSummary,
              keyDecisions: data.keyDecisions || [],
              unresolvedQuestions: data.unresolvedQuestions || [],
              importantDates: data.importantDates || [],
              actionItems: data.actionItems || [],
              transcript: data.transcript.slice(0, 100000),
            },
          }),
          store: false,
        }),
      );

      const answer = extractInteractionText(interaction);
      if (!answer) {
        res.status(502).json({ success: false, error: 'Could not generate an answer. Please try again.' });
        return;
      }
      res.json({
        success: true,
        answer: answer.slice(0, 6000),
        outputLanguage: data.outputLanguage,
      });
    } catch (err) {
      sendGeminiError(res, err, { operation: 'qa', model: TEXT_MODEL });
    }
  },
);

app.all('/api/audio/transcribe', (_req: Request, res: Response) => {
  res.status(405).json({
    success: false,
    error: 'Method not allowed. Use POST /api/audio/transcribe with multipart/form-data.',
  });
});

app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({
    success: false,
    error: 'API endpoint not found.',
  });
});

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      res.status(413).json({
        success: false,
        error: 'Audio file exceeds the 20 MB limit. Please upload a smaller recording.',
      });
      return;
    }
    res.status(400).json({ success: false, error: err.message });
    return;
  }
  if (err instanceof Error) {
    res.status(400).json({ success: false, error: err.message });
    return;
  }
  res.status(500).json({ success: false, error: 'Unexpected server error.' });
});

async function startServer() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req: Request, res: Response) => {
      if (req.path === '/api' || req.path.startsWith('/api/')) {
        res.status(404).json({ success: false, error: 'API endpoint not found.' });
        return;
      }
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MINUTEWISE AI server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
