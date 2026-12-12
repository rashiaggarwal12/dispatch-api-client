import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import styles from "./Splitter.module.css";

type Props = {
  /** "vertical" = a vertical bar that resizes horizontally. */
  orientation: "vertical" | "horizontal";
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
  /** Convert a pointer delta (px) to a value delta; a function is read when a drag starts. */
  scale?: number | (() => number);
};

/** A draggable, keyboard-accessible splitter (role="separator"). */
export function Splitter({
  orientation,
  label,
  value,
  min,
  max,
  onChange,
  scale = 1,
}: Props): JSX.Element {
  const start = useRef<{ pos: number; value: number; scale: number } | null>(null);
  const clamp = (v: number): number => Math.min(max, Math.max(min, v));
  const pos = (e: PointerEvent): number => (orientation === "vertical" ? e.clientX : e.clientY);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>): void => {
    e.currentTarget.setPointerCapture(e.pointerId);
    start.current = { pos: pos(e), value, scale: typeof scale === "function" ? scale() : scale };
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>): void => {
    if (!start.current) return;
    onChange(clamp(start.current.value + (pos(e) - start.current.pos) * start.current.scale));
  };
  const onPointerUp = (): void => {
    start.current = null;
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    const step = (max - min) / 20;
    const back = orientation === "vertical" ? "ArrowLeft" : "ArrowUp";
    const fwd = orientation === "vertical" ? "ArrowRight" : "ArrowDown";
    if (e.key === back) onChange(clamp(value - step));
    else if (e.key === fwd) onChange(clamp(value + step));
    else return;
    e.preventDefault();
  };

  return (
    <div
      role="separator"
      aria-label={label}
      aria-orientation={orientation}
      aria-valuemin={Math.round(min)}
      aria-valuemax={Math.round(max)}
      aria-valuenow={Math.round(value)}
      tabIndex={0}
      className={`${styles.splitter} ${styles[orientation]}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onKeyDown={onKeyDown}
    />
  );
}
