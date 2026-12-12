import { useRef, type ClipboardEvent, type InputHTMLAttributes } from "react";
import { findVariables, lookupVariable, type VariableContext } from "@dispatch/shared";
import { describeVariables } from "../lib/variables";
import styles from "./VariableInput.module.css";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange"> & {
  value: string;
  onChange: (value: string) => void;
  variables: VariableContext;
  onPaste?: (e: ClipboardEvent<HTMLInputElement>) => void;
};

/**
 * A text input that highlights `{{variables}}`: green when they resolve, red when they don't.
 * Hovering lists each variable's value, with secrets masked.
 */
export function VariableInput({
  value,
  onChange,
  variables,
  className,
  ...rest
}: Props): JSX.Element {
  const mirror = useRef<HTMLDivElement>(null);
  const tokens = findVariables(value);
  const sync = (el: HTMLInputElement): void => {
    if (mirror.current) mirror.current.style.transform = `translateX(${-el.scrollLeft}px)`;
  };

  const parts: JSX.Element[] = [];
  let at = 0;
  tokens.forEach((t, i) => {
    if (t.start > at) parts.push(<span key={`t${i}`}>{value.slice(at, t.start)}</span>);
    const ok = lookupVariable(t.name, variables) !== undefined;
    parts.push(
      <mark key={`v${i}`} className={ok ? styles.resolved : styles.unresolved}>
        {value.slice(t.start, t.end)}
      </mark>,
    );
    at = t.end;
  });
  if (at < value.length) parts.push(<span key="rest">{value.slice(at)}</span>);
  const unresolved = tokens.filter((t) => lookupVariable(t.name, variables) === undefined);

  return (
    <span className={`${styles.wrap} ${className ?? ""}`}>
      <div className={styles.mirror} aria-hidden="true">
        <div ref={mirror} className={styles.mirrorText}>
          {parts}
        </div>
      </div>
      <input
        {...rest}
        className={styles.input}
        value={value}
        spellCheck={false}
        autoComplete="off"
        title={tokens.length > 0 ? describeVariables(value, variables) : rest.title}
        data-unresolved={unresolved.length > 0 || undefined}
        onChange={(e) => {
          onChange(e.target.value);
          sync(e.target);
        }}
        onScroll={(e) => sync(e.currentTarget)}
        onKeyUp={(e) => sync(e.currentTarget)}
        onSelect={(e) => sync(e.currentTarget)}
      />
    </span>
  );
}
