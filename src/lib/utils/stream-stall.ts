const STREAM_STALL_TIMEOUT_MS = 30_000;
const STALL_CHECK_INTERVAL_MS = 1_000;

type StreamStallDetails = {
  receivedBytes: number;
  expectedBytes: number;
  cause?: unknown;
};

export class StreamStallError extends Error {
  constructor(public readonly partialData: Uint8Array, details?: StreamStallDetails) {
    super(details ? describeStall(details) : "Stream stalled", { cause: details?.cause });
    this.name = "StreamStallError";
  }
}

function describeStall({ receivedBytes, expectedBytes, cause }: StreamStallDetails) {
  const progress = `Stream stalled after ${receivedBytes} of ${expectedBytes} bytes`;
  return cause ? `${progress}: ${String(cause)}` : progress;
}

export function createStallChecker(onStall: () => void) {
  let lastActivityAt = Date.now();
  let isStalled = false;

  const timer = setInterval(() => {
    const isTimedOut = Date.now() - lastActivityAt > STREAM_STALL_TIMEOUT_MS;
    if (isTimedOut) {
      isStalled = true;
      onStall();
    }
  }, STALL_CHECK_INTERVAL_MS);

  return {
    touch() {
      lastActivityAt = Date.now();
    },
    get isStalled() {
      return isStalled;
    },
    clear() {
      clearInterval(timer);
    }
  };
}

export async function readChunk(reader: ReadableStreamDefaultReader<Uint8Array>) {
  try {
    return {
      chunk: await reader.read(),
      error: null
    };
  } catch (error) {
    const isDomException = error instanceof DOMException;
    const isAbortError = isDomException && error.name === "AbortError";
    if (isAbortError) {
      throw error;
    }

    return {
      chunk: null,
      error
    };
  }
}

export function mergeChunks({ chunks, totalBytes }: {
  chunks: Uint8Array[];
  totalBytes: number;
}) {
  const result = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return result;
}
