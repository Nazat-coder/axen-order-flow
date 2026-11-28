export type FrameRequest = (callback: FrameRequestCallback) => number;
export type FrameCancel = (handle: number) => void;

export function createRenderScheduler(
  render: () => void,
  requestFrame: FrameRequest = (callback) => window.requestAnimationFrame(callback),
  cancelFrame: FrameCancel = (handle) => window.cancelAnimationFrame(handle),
) {
  let pendingFrame: number | null = null;
  let disposed = false;

  return {
    request() {
      if (disposed || pendingFrame !== null) return;
      pendingFrame = requestFrame(() => {
        pendingFrame = null;
        if (!disposed) render();
      });
    },
    dispose() {
      disposed = true;
      if (pendingFrame !== null) {
        cancelFrame(pendingFrame);
        pendingFrame = null;
      }
    },
  };
}
