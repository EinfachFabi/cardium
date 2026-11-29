import { fetch as undiciFetch, ProxyAgent } from 'undici';

export interface RemoteRequestOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  /** Optional HTTP(S) proxy, e.g. "http://proxy.local:8080" or "http://user:pass@proxy:3128" */
  proxyUrl?: string;
  /** Request timeout in milliseconds */
  timeoutMs?: number;
  /** Optional external abort signal (e.g. to cancel a long-poll when sync settings change). */
  signal?: AbortSignal;
}

const proxyAgents = new Map<string, ProxyAgent>();

function normalizeProxyUrl(raw: string): string {
  const trimmed = raw.trim();
  return /^[a-z]+:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
}

function getProxyAgent(proxyUrl: string): ProxyAgent {
  const url = normalizeProxyUrl(proxyUrl);
  let agent = proxyAgents.get(url);
  if (!agent) {
    agent = new ProxyAgent(url);
    proxyAgents.set(url, agent);
  }
  return agent;
}

function describeNetworkError(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const cause = (err as Error & { cause?: unknown }).cause;
  if (cause instanceof Error) {
    const code = (cause as Error & { code?: string }).code;
    return code ? `${cause.message} (${code})` : cause.message;
  }
  return err.message;
}

/**
 * Performs an outgoing HTTP request with optional proxy and timeout support.
 * Used for sync with remote Cardium instances and GitHub update checks.
 */
export async function remoteFetch(url: string, options: RemoteRequestOptions = {}) {
  const timeoutMs = options.timeoutMs && options.timeoutMs > 0 ? options.timeoutMs : 120_000;
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal = options.signal ? AbortSignal.any([timeoutSignal, options.signal]) : timeoutSignal;
  try {
    return await undiciFetch(url, {
      method: options.method ?? 'GET',
      headers: options.headers,
      body: options.body,
      dispatcher: options.proxyUrl?.trim() ? getProxyAgent(options.proxyUrl) : undefined,
      signal,
    });
  } catch (err) {
    if (options.signal?.aborted) {
      throw new Error('Request was cancelled.');
    }
    if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      throw new Error(`Connection timed out after ${Math.round(timeoutMs / 1000)} seconds.`);
    }
    throw new Error(describeNetworkError(err));
  }
}
