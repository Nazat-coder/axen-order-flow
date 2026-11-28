export type DrawingPoint = { time: number; price: number };

export type DrawingObject =
  | {
      id: string;
      type: "trend_line" | "ray" | "rectangle";
      start: DrawingPoint;
      end: DrawingPoint;
      color: string;
      lineWidth: number;
      locked: boolean;
      visible: boolean;
    }
  | {
      id: string;
      type: "horizontal_line";
      start: DrawingPoint;
      end: DrawingPoint;
      color: string;
      lineWidth: number;
      locked: boolean;
      visible: boolean;
    }
  | {
      id: string;
      type: "text";
      start: DrawingPoint;
      end: DrawingPoint;
      text: string;
      color: string;
      lineWidth: number;
      locked: boolean;
      visible: boolean;
    };

export type DrawingTool =
  | "cursor"
  | "trend_line"
  | "ray"
  | "horizontal_line"
  | "rectangle"
  | "text";

export const drawingTools: readonly DrawingTool[] = [
  "cursor",
  "trend_line",
  "ray",
  "horizontal_line",
  "rectangle",
  "text",
];

export function createDrawingId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `drawing-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function validateDrawing(drawing: DrawingObject): boolean {
  if (
    !drawing.id ||
    !drawingTools.includes(drawing.type as DrawingTool) ||
    !Number.isFinite(drawing.start.time) ||
    !Number.isFinite(drawing.start.price) ||
    !Number.isFinite(drawing.end.time) ||
    !Number.isFinite(drawing.end.price) ||
    !Number.isFinite(drawing.lineWidth) ||
    drawing.lineWidth <= 0
  ) {
    return false;
  }
  if (drawing.type === "text") return drawing.text.trim().length > 0;
  return true;
}

export function serializeDrawings(drawings: readonly DrawingObject[]): string {
  return JSON.stringify(drawings.filter(validateDrawing));
}

export function deserializeDrawings(value: string | null): DrawingObject[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is DrawingObject =>
        typeof item === "object" &&
        item !== null &&
        validateDrawing(item as DrawingObject),
    );
  } catch {
    return [];
  }
}

export function createDrawingHistory(initial: readonly DrawingObject[] = []) {
  let past: DrawingObject[][] = [];
  let present = initial.map((drawing) => structuredClone(drawing));
  let future: DrawingObject[][] = [];

  const commit = (next: readonly DrawingObject[]) => {
    past = [...past, present];
    present = next.map((drawing) => structuredClone(drawing));
    future = [];
  };

  return {
    get(): DrawingObject[] {
      return present.map((drawing) => structuredClone(drawing));
    },
    commit,
    undo(): DrawingObject[] {
      const previous = past.pop();
      if (!previous) return this.get();
      future = [present, ...future];
      present = previous;
      return this.get();
    },
    redo(): DrawingObject[] {
      const next = future.shift();
      if (!next) return this.get();
      past = [...past, present];
      present = next;
      return this.get();
    },
  };
}
