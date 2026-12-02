import { createStallChecker, mergeChunks, readChunk, StreamStallError } from "./stream-stall";

export { StreamStallError } from "./stream-stall";

export async function readStreamToBuffer({ reader, expectedBytes, onBytesReceived, onChunk }: {
  reader: ReadableStreamDefaultReader<Uint8Array>;
  expectedBytes: number;
  onBytesReceived?: (bytes: number) => void;
  onChunk?: (chunk: Uint8Array) => void;
}) {
  const stall = createStallChecker(() => {
    reader.cancel().catch(() => {});
  });

  const isStreamingMode = !!onChunk;
  let preallocated: Uint8Array | null = null;
  const hasExpectedBytes = expectedBytes > 0;
  const canPreallocate = hasExpectedBytes && !isStreamingMode;
  if (canPreallocate) {
    try {
      preallocated = new Uint8Array(expectedBytes);
    } catch { /* OOM fallback */ }
  }

  const chunks: Uint8Array[] = [];
  let writeOffset = 0;
  let totalBytes = 0;

  function buildPartial() {
    if (isStreamingMode) {
      return new Uint8Array(0);
    }

    return preallocated
      ? preallocated.subarray(0, writeOffset)
      : mergeChunks({
        chunks,
        totalBytes
      });
  }

  function buildStall(cause?: unknown) {
    return new StreamStallError(buildPartial(), {
      receivedBytes: totalBytes,
      expectedBytes,
      cause
    });
  }

  try {
    while (true) {
      const { chunk, error: readError } = await readChunk(reader);
      const isChunkMissing = !chunk;
      // SABR can error the stream after delivering every byte: its follow-up request gets no media
      const isEveryByteReceived = hasExpectedBytes && totalBytes >= expectedBytes;
      const isUnexpectedEnd = isChunkMissing && !stall.isStalled && !isEveryByteReceived;
      if (isUnexpectedEnd) {
        throw buildStall(readError);
      }

      if (isChunkMissing) {
        break;
      }

      const { done, value } = chunk;
      if (done) {
        break;
      }

      totalBytes += value!.byteLength;

      if (isStreamingMode) {
        onChunk!(value!);
      } else if (preallocated) {
        preallocated.set(value!, writeOffset);
        writeOffset += value!.byteLength;
      } else {
        chunks.push(value!);
      }

      stall.touch();
      onBytesReceived?.(value!.byteLength);
    }
  } finally {
    stall.clear();
  }

  const isStreamStalled = stall.isStalled;
  if (isStreamStalled) {
    throw buildStall();
  }

  const isShortRead = hasExpectedBytes && totalBytes < expectedBytes;
  if (isShortRead) {
    throw buildStall();
  }

  if (isStreamingMode) {
    return new Uint8Array(0);
  }

  return preallocated ?? mergeChunks({
    chunks,
    totalBytes
  });
}
