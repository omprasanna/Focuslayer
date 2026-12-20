import { browser, type Browser } from 'wxt/browser';
import {
  BroadcastPayloadSchemas,
  ErrorCodeSchema,
  RequestPayloadSchemas,
  SUPPORTED_HOST_PATTERNS,
  type ApiResponse,
  type BroadcastEnvelope,
  type BroadcastEventType,
  type BroadcastPayloadMap,
  type RequestEnvelope,
  type RequestPayloadMap,
  type RequestResponseMap,
  type RequestType,
} from '../types/index.ts';

// ---------------------------------------------------------------------------
// Handler Types
// ---------------------------------------------------------------------------

export type RequestHandler<T extends RequestType> = (
  payload: RequestPayloadMap[T],
  sender: Browser.runtime.MessageSender,
) => Promise<ApiResponse<RequestResponseMap[T]>> | ApiResponse<RequestResponseMap[T]>;

export type RequestHandlerMap = {
  [T in RequestType]?: RequestHandler<T>;
};

export type BroadcastEventHandler<E extends BroadcastEventType> = (
  payload: BroadcastPayloadMap[E],
  sender: Browser.runtime.MessageSender,
) => void;

// ---------------------------------------------------------------------------
// Runtime Type Guards
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isRequestType(value: unknown): value is RequestType {
  return (
    typeof value === 'string' &&
    Object.prototype.hasOwnProperty.call(RequestPayloadSchemas, value)
  );
}

function isBroadcastEventType(value: unknown): value is BroadcastEventType {
  return (
    typeof value === 'string' &&
    Object.prototype.hasOwnProperty.call(BroadcastPayloadSchemas, value)
  );
}

function isFromForeignExtension(
  sender: Browser.runtime.MessageSender,
): boolean {
  return (
    sender.id !== undefined &&
    browser.runtime?.id !== undefined &&
    sender.id !== browser.runtime.id
  );
}

function normalizeApiResponse<T>(value: unknown): ApiResponse<T> | null {
  if (!isRecord(value) || typeof value['ok'] !== 'boolean') {
    return null;
  }
  if (value['ok'] === true) {
    if ('data' in value) {
      return value as ApiResponse<T>;
    }
    // Chrome JSON serialization strips `{ data: undefined }` on void responses.
    if (!('error' in value)) {
      return { ok: true, data: undefined as T };
    }
    return null;
  }
  if (
    ErrorCodeSchema.safeParse(value['error']).success &&
    typeof value['message'] === 'string'
  ) {
    return value as ApiResponse<T>;
  }
  return null;
}

function isRequestEnvelope(message: unknown): message is RequestEnvelope {
  return (
    isRecord(message) &&
    message['kind'] === 'FL_REQUEST' &&
    isRequestType(message['type'])
  );
}

function isBroadcastEnvelope(message: unknown): message is BroadcastEnvelope {
  return (
    isRecord(message) &&
    message['kind'] === 'FL_EVENT' &&
    isBroadcastEventType(message['type'])
  );
}

function toErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

// ---------------------------------------------------------------------------
// Requests (UI / Content -> Background)
// ---------------------------------------------------------------------------

/**
 * Sends a typed request to the background service worker and returns a
 * standardized `ApiResponse<T>`.
 */
export async function sendRequest<T extends RequestType>(
  type: T,
  ...args: RequestPayloadMap[T] extends void
    ? []
    : [payload: RequestPayloadMap[T]]
): Promise<ApiResponse<RequestResponseMap[T]>> {
  const payload = args[0] as RequestPayloadMap[T];
  const envelope: RequestEnvelope<T> = {
    kind: 'FL_REQUEST',
    type,
    payload,
  };

  try {
    const rawResponse: unknown = await browser.runtime.sendMessage(envelope);
    const normalized = normalizeApiResponse<RequestResponseMap[T]>(rawResponse);
    if (normalized !== null) {
      return normalized;
    }
    return {
      ok: false,
      error: 'STORAGE_ERROR',
      message: `No valid handler response received for '${type}'.`,
    };
  } catch (err) {
    return {
      ok: false,
      error: 'STORAGE_ERROR',
      message: toErrorMessage(err),
    };
  }
}

/**
 * Registers background request handlers for one or more endpoints.
 * Uses `sendResponse` + synchronous `return true` for MV3 & fakeBrowser
 * compatibility. Returns an unsubscribe cleanup function.
 */
export function registerRequestHandlers(handlers: RequestHandlerMap): () => void {
  const listener = (
    message: unknown,
    sender: Browser.runtime.MessageSender,
    sendResponse: (response?: ApiResponse<unknown>) => void,
  ): true | undefined => {
    if (isFromForeignExtension(sender) || !isRequestEnvelope(message)) {
      return undefined;
    }

    const handler = handlers[message.type] as
      | ((
          payload: unknown,
          sender: Browser.runtime.MessageSender,
        ) => Promise<ApiResponse<unknown>> | ApiResponse<unknown>)
      | undefined;

    if (!handler) {
      return undefined;
    }

    const schema = RequestPayloadSchemas[message.type];
    const parsedPayload = schema.safeParse(message.payload);

    if (!parsedPayload.success) {
      const details = parsedPayload.error.issues
        .map(
          (issue) =>
            `${issue.path.map(String).join('.') || 'payload'}: ${issue.message}`,
        )
        .join('; ');
      sendResponse({
        ok: false,
        error: 'INVALID_PAYLOAD',
        message: `Invalid payload for '${message.type}': ${details}`,
      });
      return true;
    }

    void (async () => {
      try {
        const result = await handler(parsedPayload.data, sender);
        sendResponse(result);
      } catch (err) {
        sendResponse({
          ok: false,
          error: 'STORAGE_ERROR',
          message: toErrorMessage(err),
        });
      }
    })();

    return true;
  };

  browser.runtime.onMessage.addListener(listener);
  return () => {
    browser.runtime.onMessage.removeListener(listener);
  };
}

/**
 * Convenience helper to register a handler for a single request endpoint.
 */
export function onRequest<T extends RequestType>(
  type: T,
  handler: RequestHandler<T>,
): () => void {
  return registerRequestHandlers({ [type]: handler } as RequestHandlerMap);
}

// ---------------------------------------------------------------------------
// Broadcast Events (Background -> Content Scripts & UI)
// ---------------------------------------------------------------------------

/**
 * Broadcasts an event to extension UI pages (Popup / Options) listening on
 * `browser.runtime.onMessage`. Swallows expected errors when no UI is open.
 */
export async function broadcastToRuntime<E extends BroadcastEventType>(
  type: E,
  payload: BroadcastPayloadMap[E],
): Promise<void> {
  const envelope: BroadcastEnvelope<E> = {
    kind: 'FL_EVENT',
    type,
    payload,
  };
  try {
    await browser.runtime.sendMessage(envelope);
  } catch {
    // Expected when no popup or options page is currently open.
  }
}

/**
 * Sends a typed broadcast event to a specific tab's content script.
 * Returns `false` if the tab has no active listener or has closed.
 */
export async function sendEventToTab<E extends BroadcastEventType>(
  tabId: number,
  type: E,
  payload: BroadcastPayloadMap[E],
): Promise<boolean> {
  const envelope: BroadcastEnvelope<E> = {
    kind: 'FL_EVENT',
    type,
    payload,
  };
  try {
    await browser.tabs.sendMessage(tabId, envelope);
    return true;
  } catch {
    return false;
  }
}

/**
 * Sends a typed broadcast event to all open tabs matching the supported
 * social platform host patterns (or a custom subset). Returns the number of
 * tabs delivered successfully.
 */
export async function broadcastToMatchingTabs<E extends BroadcastEventType>(
  type: E,
  payload: BroadcastPayloadMap[E],
  urlPatterns: readonly string[] = SUPPORTED_HOST_PATTERNS,
): Promise<number> {
  let tabs: Browser.tabs.Tab[];
  try {
    tabs = await browser.tabs.query({ url: [...urlPatterns] });
  } catch {
    return 0;
  }

  const tabIds = tabs
    .map((tab) => tab.id)
    .filter((id): id is number => typeof id === 'number');
  const results = await Promise.all(
    tabIds.map((tabId) => sendEventToTab(tabId, type, payload)),
  );
  return results.filter(Boolean).length;
}

/**
 * Convenience dispatcher for emitting an event to a single tab or all
 * matching tabs, and optionally to open extension UI pages.
 */
export async function broadcastEvent<E extends BroadcastEventType>(
  type: E,
  payload: BroadcastPayloadMap[E],
  options?: {
    tabId?: number;
    urlPatterns?: readonly string[];
    includeRuntime?: boolean;
  },
): Promise<void> {
  const tabPromise =
    typeof options?.tabId === 'number'
      ? sendEventToTab(options.tabId, type, payload)
      : broadcastToMatchingTabs(type, payload, options?.urlPatterns);

  if (options?.includeRuntime !== false) {
    await Promise.all([tabPromise, broadcastToRuntime(type, payload)]);
  } else {
    await tabPromise;
  }
}

/**
 * Subscribes to a specific typed broadcast event emitted by the background
 * service worker. Validates payload via Zod before invoking `handler`.
 */
export function onBroadcastEvent<E extends BroadcastEventType>(
  type: E,
  handler: BroadcastEventHandler<E>,
): () => void {
  const listener = (
    message: unknown,
    sender: Browser.runtime.MessageSender,
  ): undefined => {
    if (
      isFromForeignExtension(sender) ||
      !isBroadcastEnvelope(message) ||
      message.type !== type
    ) {
      return undefined;
    }

    const schema = BroadcastPayloadSchemas[type];
    const parsed = schema.safeParse(message.payload);
    if (!parsed.success) {
      return undefined;
    }

    handler(parsed.data as BroadcastPayloadMap[E], sender);
    return undefined;
  };

  browser.runtime.onMessage.addListener(listener);
  return () => {
    browser.runtime.onMessage.removeListener(listener);
  };
}
