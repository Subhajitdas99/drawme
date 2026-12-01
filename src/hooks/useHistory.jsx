import { useEffect, useRef, useCallback, useState } from "react";

const MAX_HISTORY = 50;
const GUIDE_ID = "__printable_guide__";

export default function useHistory(canvas, side) {
  const stacksRef = useRef({
    front: { undo: [], redo: [] },
    back: { undo: [], redo: [] }
  });
  const isRestoringRef = useRef(false);

  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);

  const serializeCanvas = useCallback(() => {
    if (!canvas) return null;
    const objects = canvas.getObjects().filter((obj) => obj.id !== GUIDE_ID);
    return JSON.stringify(objects.map((obj) =>
      obj.toObject([
        "id",
        "type",
        "left",
        "top",
        "width",
        "height",
        "fill",
        "stroke",
        "scaleX",
        "scaleY",
        "angle",
        "opacity",
        "visible",
        "fontSize",
        "fontWeight",
        "fontStyle",
        "fontFamily",
        "text",
        "textAlign",
        "underline",
        "charSpacing",
        "lineHeight",
        "strokeWidth",
        "shadow",
        "borderColor",
        "cornerColor",
        "locked",
        "selectable",
        "evented"
      ])
    ));
  }, [canvas]);

  const refresh = useCallback(() => {
    const stack = stacksRef.current[side];
    setCanUndo(stack.undo.length > 1);
    setCanRedo(stack.redo.length > 0);
  }, [side]);

  const restoreSnapshot = useCallback((serialized) => {
    if (!canvas) return;
    isRestoringRef.current = true;
    const restored = JSON.parse(serialized);
    canvas.loadFromJSON({ objects: restored }).then(() => {
      canvas.discardActiveObject();
      canvas.renderAll();
      isRestoringRef.current = false;
      refresh();
    }).catch(() => {
      isRestoringRef.current = false;
      refresh();
    });
  }, [canvas, refresh]);

  const saveState = useCallback(() => {
    if (!canvas || isRestoringRef.current) return;
    const stack = stacksRef.current[side];
    const serialized = serializeCanvas();
    if (!serialized) return;
    const last = stack.undo[stack.undo.length - 1];
    if (last === serialized) return;
    stack.redo = [];
    if (stack.undo.length >= MAX_HISTORY) stack.undo.shift();
    stack.undo.push(serialized);
    refresh();
  }, [canvas, serializeCanvas, side, refresh]);

  const undo = useCallback(() => {
    const stack = stacksRef.current[side];
    if (stack.undo.length <= 1) return;
    const current = stack.undo.pop();
    stack.redo.push(current);
      restoreSnapshot(stack.undo[stack.undo.length - 1]);
  }, [side, restoreSnapshot]);

  const redo = useCallback(() => {
    const stack = stacksRef.current[side];
    if (stack.redo.length === 0) return;
    const next = stack.redo.pop();
    stack.undo.push(next);
    restoreSnapshot(next);
  }, [side, restoreSnapshot]);

  const silenceOn = useCallback(() => {
    isRestoringRef.current = true;
  }, []);

  const silenceOff = useCallback(() => {
    isRestoringRef.current = false;
    refresh();
  }, [refresh]);

  useEffect(() => {
    if (!canvas) return;
    canvas.on("object:added", saveState);
    canvas.on("object:removed", saveState);
    canvas.on("object:modified", saveState);
    return () => {
      canvas.off("object:added", saveState);
      canvas.off("object:removed", saveState);
      canvas.off("object:modified", saveState);
    };
  }, [canvas, saveState, side]);

  // Seed baseline snapshot for the current side on first visit
  useEffect(() => {
    if (!canvas) return;
    const stack = stacksRef.current[side];
    if (stack.undo.length === 0) {
      const serialized = serializeCanvas();
      if (serialized) stack.undo.push(serialized);
    }
    refresh();
  }, [canvas, side, serializeCanvas, refresh]);

  return {
    undo,
    redo,
    canUndo,
    canRedo,
    silenceOn,
    silenceOff,
    saveState,
    isRestoringRef
  };
}
