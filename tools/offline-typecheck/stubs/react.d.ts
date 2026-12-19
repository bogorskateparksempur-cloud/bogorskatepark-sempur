// OFFLINE-TYPECHECK STUB — minimal, deliberately loose declarations. NOT the real library types.
interface SyntheticEvt { target: any; currentTarget: any; preventDefault(): void; stopPropagation(): void; key: string; [k: string]: any }
interface HtmlProps {
  onChange?: (e: SyntheticEvt) => void; onClick?: (e: SyntheticEvt) => void; onSubmit?: (e: SyntheticEvt) => void;
  onMouseDown?: (e: SyntheticEvt) => void; onKeyDown?: (e: SyntheticEvt) => void; onInput?: (e: SyntheticEvt) => void;
  onBlur?: (e: SyntheticEvt) => void; onFocus?: (e: SyntheticEvt) => void;
  [k: string]: any
}
declare namespace JSX {
  interface Element {}
  interface IntrinsicElements { [name: string]: HtmlProps }
  interface ElementChildrenAttribute { children: {} }
  interface IntrinsicAttributes { key?: string | number | null }
}
declare module 'react' {
  export type ReactNode = any;
  export type Dispatch<A> = (value: A) => void;
  export type SetStateAction<S> = S | ((prev: S) => S);
  export function useState<S>(initial: S | (() => S)): [S, Dispatch<SetStateAction<S>>];
  export function useRef<T>(initial: T): { current: T };
  export function useState<S = undefined>(): [S | undefined, Dispatch<SetStateAction<S | undefined>>];
  export function useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void;
  export function useMemo<T>(factory: () => T, deps: readonly unknown[]): T;
  export function useCallback<T extends (...args: any[]) => any>(cb: T, deps: readonly unknown[]): T;
  export const StrictMode: (props: { children?: any }) => JSX.Element;
  export interface FormEvent<T = Element> { preventDefault(): void; currentTarget: EventTarget & T; target: EventTarget }
  export interface ChangeEvent<T = Element> { target: EventTarget & T; currentTarget: EventTarget & T; preventDefault(): void }
}
declare module 'react/jsx-runtime' { export const jsx: any; export const jsxs: any; export const Fragment: any; }
declare module 'react-dom/client' { export function createRoot(el: Element | DocumentFragment): { render(node: any): void; unmount(): void }; }
