/**
 * Right-click-and-drag pans the canvas, as on excalidraw.com.
 *
 * Excalidraw 0.18.1 only pans with the middle button, space + left drag or
 * the hand tool; a right-button press always ends in the context menu.
 * Upstream added right-click panning in excalidraw PR #12110, which is not in
 * a stable release yet. This mirrors its rules until it is:
 *
 * - the press is a pan only once the pointer travels past a small threshold;
 *   released before that, it is still a right-click and opens the menu
 * - after a drag the menu must not open
 *
 * The platform decides when `contextmenu` fires: on mouseup on Windows, on
 * mousedown on macOS and Linux. Where it fires with the press, it is
 * swallowed and, if the press turns out to be a plain click, replayed at the
 * release point. Where it fires after the release, it is swallowed only if
 * the press was a drag.
 *
 * Everything is attached to our own container in the capture phase, so no
 * Excalidraw internals are involved. Returns a cleanup.
 */
export const RIGHT_CLICK_PAN_THRESHOLD_PX = 5;
/** class set on the container while a drag is panning, see index.css */
export const RIGHT_CLICK_PANNING_CLASS = "rclick-panning";

const SECONDARY_BUTTON = 2;

type PanAppState = {
  scrollX: number;
  scrollY: number;
  zoom: { value: number };
  viewModeEnabled?: boolean;
};

export type RightClickPanApi = {
  getAppState: () => PanAppState;
  updateScene: (scene: {
    appState: { scrollX: number; scrollY: number };
  }) => void;
};

type Session = {
  target: Element;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  /** the pointer has travelled far enough for this to be a pan */
  engaged: boolean;
  /** `contextmenu` already fired with the press and was swallowed */
  menuSeen: boolean;
};

const swallow = (event: Event) => {
  event.preventDefault();
  event.stopPropagation();
};

export const attachRightClickPan = (
  container: HTMLElement | null,
  getApi: () => RightClickPanApi | null,
  win: Window = window,
): (() => void) => {
  if (!container) return () => {};

  let session: Session | null = null;
  // the `contextmenu` that follows a release which ended a drag
  let suppressNextContextMenu = false;
  // our own replayed `contextmenu` must not be swallowed again
  let replaying = false;

  const handleContextMenu = (event: Event) => {
    if (replaying) return;
    if (session) {
      session.menuSeen = true;
      swallow(event);
      return;
    }
    if (suppressNextContextMenu) {
      suppressNextContextMenu = false;
      swallow(event);
    }
  };

  const handlePointerMove = (event: PointerEvent) => {
    if (!session) return;
    if (!session.engaged) {
      const distance = Math.hypot(
        event.clientX - session.startX,
        event.clientY - session.startY,
      );
      if (distance <= RIGHT_CLICK_PAN_THRESHOLD_PX) return;
      session.engaged = true;
      container.classList.add(RIGHT_CLICK_PANNING_CLASS);
      // pans from here on; the threshold distance is not caught up
      session.lastX = event.clientX;
      session.lastY = event.clientY;
      return;
    }
    const deltaX = event.clientX - session.lastX;
    const deltaY = event.clientY - session.lastY;
    session.lastX = event.clientX;
    session.lastY = event.clientY;
    const api = getApi();
    if (!api) return;
    // read fresh every move: a wheel zoom in between would otherwise be
    // overwritten by a pan computed from the pre-zoom state
    const { scrollX, scrollY, zoom } = api.getAppState();
    api.updateScene({
      appState: {
        scrollX: scrollX + deltaX / zoom.value,
        scrollY: scrollY + deltaY / zoom.value,
      },
    });
  };

  const detachSessionListeners = () => {
    win.removeEventListener("pointermove", handlePointerMove);
    win.removeEventListener("pointerup", handlePointerUp);
    win.removeEventListener("blur", handleBlur);
  };

  const endSession = (upEvent: PointerEvent | null) => {
    const ended = session;
    if (!ended) return;
    session = null;
    detachSessionListeners();
    container.classList.remove(RIGHT_CLICK_PANNING_CLASS);
    if (ended.engaged) {
      // a drag: a `contextmenu` still to come is no click
      suppressNextContextMenu = !ended.menuSeen;
      return;
    }
    // released without a drag: a right-click. Where `contextmenu` came with
    // the press it was swallowed, so open the menu here, at the release
    // point. Where it is still to come, it opens the menu on its own.
    if (ended.menuSeen && upEvent && ended.target.isConnected) {
      replaying = true;
      try {
        ended.target.dispatchEvent(
          new MouseEvent("contextmenu", {
            bubbles: true,
            cancelable: true,
            clientX: upEvent.clientX,
            clientY: upEvent.clientY,
            button: SECONDARY_BUTTON,
          }),
        );
      } finally {
        replaying = false;
      }
    }
  };

  function handlePointerUp(event: PointerEvent) {
    if (event.button !== SECONDARY_BUTTON) return;
    endSession(event);
  }

  // pointerup may not fire when the user tabs away mid-drag
  function handleBlur() {
    endSession(null);
  }

  const handlePointerDown = (event: PointerEvent) => {
    // a new press supersedes whatever the previous one left pending
    suppressNextContextMenu = false;
    if (session) endSession(null);
    if (event.button !== SECONDARY_BUTTON) return;
    // touch has its own long-press menu and two-finger pan
    if (event.pointerType === "touch") return;
    // only the drawing surface: toolbars, menus and dialogs keep their own
    // right-click behaviour
    const target = event.target;
    if (!(target instanceof Element) || target.tagName !== "CANVAS") return;
    const api = getApi();
    if (!api) return;
    // view mode (shared links, history preview) already pans on any button
    if (api.getAppState().viewModeEnabled) return;
    session = {
      target,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      engaged: false,
      menuSeen: false,
    };
    win.addEventListener("pointermove", handlePointerMove, { passive: true });
    win.addEventListener("pointerup", handlePointerUp);
    win.addEventListener("blur", handleBlur);
  };

  container.addEventListener("pointerdown", handlePointerDown, true);
  container.addEventListener("contextmenu", handleContextMenu, true);
  return () => {
    container.removeEventListener("pointerdown", handlePointerDown, true);
    container.removeEventListener("contextmenu", handleContextMenu, true);
    endSession(null);
    suppressNextContextMenu = false;
  };
};
