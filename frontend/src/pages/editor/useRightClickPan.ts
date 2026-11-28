import { useEffect } from "react";
import type { MutableRefObject, RefObject } from "react";

import { attachRightClickPan } from "./rightClickPan";

/** Right-click drag pans the canvas inside the editor container. */
export const useRightClickPan = (
  containerRef: RefObject<HTMLElement | null>,
  excalidrawAPI: MutableRefObject<any>,
): void => {
  useEffect(
    () =>
      attachRightClickPan(containerRef.current, () => excalidrawAPI.current),
    [containerRef, excalidrawAPI],
  );
};
