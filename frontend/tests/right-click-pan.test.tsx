import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  attachRightClickPan,
  RIGHT_CLICK_PANNING_CLASS,
  type RightClickPanApi,
} from "../src/pages/editor/rightClickPan";

// The suite runs in node: a tiny DOM stand-in built on EventTarget, enough
// for capture-phase listeners, dispatch and stopPropagation.
type Listener = {
  type: string;
  fn: (event: Event) => void;
  capture: boolean;
};

class FakeNode extends EventTarget {
  parent: FakeNode | null = null;
  tagName = "DIV";
  isConnected = true;
  classes = new Set<string>();
  classList = {
    add: (name: string) => this.classes.add(name),
    remove: (name: string) => this.classes.delete(name),
  };
  private registered: Listener[] = [];

  append(child: FakeNode) {
    child.parent = this;
    return child;
  }

  private ancestors(): FakeNode[] {
    const result: FakeNode[] = [];
    for (let n = this.parent; n; n = n.parent) result.unshift(n);
    return result;
  }

  // capture from the root down, then bubble back up; a stopPropagation at any
  // point ends delivery, as in a browser
  dispatchEvent(event: Event) {
    const ancestors = this.ancestors();
    Object.defineProperty(event, "target", { value: this });
    let stopped = false;
    const stop = event.stopPropagation.bind(event);
    event.stopPropagation = () => {
      stopped = true;
      stop();
    };
    const fire = (node: FakeNode, capture: boolean) => {
      if (stopped) return;
      for (const l of [...node.registered]) {
        if (l.type === event.type && l.capture === capture) l.fn(event);
      }
    };
    for (const node of ancestors) fire(node, true);
    fire(this, true);
    fire(this, false);
    for (const node of [...ancestors].reverse()) fire(node, false);
    return !event.defaultPrevented;
  }

  addEventListener(type: string, fn: any, options?: any) {
    const capture = options === true || options?.capture === true;
    this.registered.push({ type, fn, capture });
  }

  removeEventListener(type: string, fn: any, options?: any) {
    const capture = options === true || options?.capture === true;
    this.registered = this.registered.filter(
      (l) => !(l.type === type && l.fn === fn && l.capture === capture),
    );
  }
}

class FakeCanvas extends FakeNode {
  tagName = "CANVAS";
}

const makeEvent = (type: string, props: Record<string, unknown> = {}) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, props);
  return event;
};

const SECONDARY = 2;

describe("right-click pan", () => {
  let container: FakeNode;
  let canvas: FakeCanvas;
  let win: FakeNode;
  let state: {
    scrollX: number;
    scrollY: number;
    zoom: { value: number };
    viewModeEnabled: boolean;
  };
  let api: RightClickPanApi;
  let menuOpened: { clientX: number; clientY: number }[];
  let cleanup: () => void;

  beforeEach(() => {
    vi.stubGlobal(
      "Element",
      class FakeElement {
        static [Symbol.hasInstance](value: unknown) {
          return value instanceof FakeNode;
        }
      },
    );
    vi.stubGlobal(
      "MouseEvent",
      class extends Event {
        clientX: number;
        clientY: number;
        button: number;
        constructor(type: string, init: any) {
          super(type, init);
          this.clientX = init.clientX;
          this.clientY = init.clientY;
          this.button = init.button;
        }
      },
    );
    container = new FakeNode();
    canvas = container.append(new FakeCanvas()) as FakeCanvas;
    win = new FakeNode();
    state = {
      scrollX: 100,
      scrollY: 50,
      zoom: { value: 1 },
      viewModeEnabled: false,
    };
    api = {
      getAppState: () => state,
      updateScene: ({ appState }) => {
        state = { ...state, ...appState };
      },
    };
    menuOpened = [];
    // stands in for Excalidraw's React onContextMenu, above our capture
    // listener only in the bubble phase
    container.addEventListener("contextmenu", (e: any) => {
      menuOpened.push({ clientX: e.clientX, clientY: e.clientY });
    });
    cleanup = attachRightClickPan(
      container as unknown as HTMLElement,
      () => api,
      win as unknown as Window,
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  const press = (x: number, y: number, props: Record<string, unknown> = {}) =>
    canvas.dispatchEvent(
      makeEvent("pointerdown", {
        button: SECONDARY,
        pointerType: "mouse",
        clientX: x,
        clientY: y,
        ...props,
      }),
    );
  const move = (x: number, y: number) =>
    win.dispatchEvent(makeEvent("pointermove", { clientX: x, clientY: y }));
  const release = (x: number, y: number) =>
    win.dispatchEvent(
      makeEvent("pointerup", { button: SECONDARY, clientX: x, clientY: y }),
    );
  const contextMenu = (x: number, y: number) =>
    canvas.dispatchEvent(
      makeEvent("contextmenu", { clientX: x, clientY: y, button: SECONDARY }),
    );

  it("pans by the drag distance once past the threshold", () => {
    press(200, 200);
    move(203, 200); // inside the threshold: nothing yet
    expect(state.scrollX).toBe(100);
    move(220, 210); // engages; the threshold distance is not caught up
    expect(state.scrollX).toBe(100);
    expect(container.classes.has(RIGHT_CLICK_PANNING_CLASS)).toBe(true);
    move(230, 215);
    expect(state.scrollX).toBe(110);
    expect(state.scrollY).toBe(55);
    release(230, 215);
    expect(container.classes.has(RIGHT_CLICK_PANNING_CLASS)).toBe(false);
  });

  it("divides the pan by the zoom", () => {
    state.zoom = { value: 2 };
    press(0, 0);
    move(50, 0);
    move(70, 0);
    expect(state.scrollX).toBe(110);
  });

  it("stops panning after release", () => {
    press(0, 0);
    move(20, 0);
    move(30, 0);
    release(30, 0);
    move(100, 0);
    expect(state.scrollX).toBe(110);
  });

  describe("on Windows, where contextmenu follows the release", () => {
    it("opens the menu on a plain right-click", () => {
      press(10, 10);
      release(10, 10);
      contextMenu(10, 10);
      expect(menuOpened).toEqual([{ clientX: 10, clientY: 10 }]);
    });

    it("does not open the menu after a drag", () => {
      press(10, 10);
      move(60, 10);
      move(80, 10);
      release(80, 10);
      contextMenu(80, 10);
      expect(menuOpened).toEqual([]);
    });

    it("opens the menu again for the next plain right-click", () => {
      press(10, 10);
      move(60, 10);
      release(60, 10);
      contextMenu(60, 10);
      press(5, 5);
      release(5, 5);
      contextMenu(5, 5);
      expect(menuOpened).toEqual([{ clientX: 5, clientY: 5 }]);
    });

    it("does not leave a stale suppression behind if no menu came", () => {
      press(10, 10);
      move(60, 10);
      release(60, 10);
      // no contextmenu followed; the next press resets it
      press(5, 5);
      release(5, 5);
      contextMenu(5, 5);
      expect(menuOpened).toHaveLength(1);
    });
  });

  describe("on macOS and Linux, where contextmenu comes with the press", () => {
    it("holds the menu back and opens it at the release for a plain click", () => {
      press(10, 10);
      contextMenu(10, 10);
      expect(menuOpened).toEqual([]);
      release(12, 11);
      expect(menuOpened).toEqual([{ clientX: 12, clientY: 11 }]);
    });

    it("never opens the menu for a drag", () => {
      press(10, 10);
      contextMenu(10, 10);
      move(60, 10);
      move(90, 10);
      release(90, 10);
      expect(menuOpened).toEqual([]);
      expect(state.scrollX).toBe(130);
      // and the next plain right-click is not swallowed
      press(5, 5);
      contextMenu(5, 5);
      release(5, 5);
      expect(menuOpened).toEqual([{ clientX: 5, clientY: 5 }]);
    });
  });

  describe("leaves everything else alone", () => {
    it("ignores the primary button", () => {
      press(0, 0, { button: 0 });
      move(50, 0);
      move(80, 0);
      expect(state.scrollX).toBe(100);
    });

    it("ignores touch", () => {
      press(0, 0, { pointerType: "touch" });
      move(50, 0);
      move(80, 0);
      expect(state.scrollX).toBe(100);
    });

    it("ignores presses outside the canvas", () => {
      const toolbar = container.append(new FakeNode());
      toolbar.dispatchEvent(
        makeEvent("pointerdown", {
          button: SECONDARY,
          pointerType: "mouse",
          clientX: 0,
          clientY: 0,
        }),
      );
      move(50, 0);
      move(80, 0);
      expect(state.scrollX).toBe(100);
      toolbar.dispatchEvent(makeEvent("contextmenu", {}));
      expect(menuOpened).toHaveLength(1);
    });

    it("leaves view mode to Excalidraw, which already pans there", () => {
      state.viewModeEnabled = true;
      press(0, 0);
      move(50, 0);
      move(80, 0);
      expect(state.scrollX).toBe(100);
      release(80, 0);
      contextMenu(80, 0);
      expect(menuOpened).toHaveLength(1);
    });

    it("ends the session when the window loses focus", () => {
      press(0, 0);
      move(50, 0);
      win.dispatchEvent(makeEvent("blur"));
      move(90, 0);
      expect(state.scrollX).toBe(100);
      expect(container.classes.has(RIGHT_CLICK_PANNING_CLASS)).toBe(false);
    });

    it("detaches on cleanup", () => {
      cleanup();
      press(0, 0);
      move(50, 0);
      move(80, 0);
      expect(state.scrollX).toBe(100);
      contextMenu(0, 0);
      expect(menuOpened).toHaveLength(1);
    });
  });
});
