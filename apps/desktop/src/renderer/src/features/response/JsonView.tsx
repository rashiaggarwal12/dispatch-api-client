import { useEffect, useRef } from "react";
import { defineJsonViewer, type JsonViewer, type PathCopyDetail } from "@dispatch/json-viewer";
import { useColorScheme } from "../../lib/color-scheme";

defineJsonViewer();

type Props = {
  data: unknown;
  search: string;
  onPathCopy?: (path: string) => void;
};

/** Thin React wrapper around the framework-free <json-viewer> element. */
export function JsonView({ data, search, onPathCopy }: Props): JSX.Element {
  const ref = useRef<JsonViewer>(null);
  const scheme = useColorScheme();
  const onPathCopyRef = useRef(onPathCopy);
  onPathCopyRef.current = onPathCopy;

  useEffect(() => {
    if (ref.current) ref.current.data = data;
  }, [data]);

  useEffect(() => {
    if (ref.current) ref.current.search = search;
  }, [search]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const listener = (e: Event): void =>
      onPathCopyRef.current?.((e as CustomEvent<PathCopyDetail>).detail.path);
    el.addEventListener("path-copy", listener);
    return () => el.removeEventListener("path-copy", listener);
  }, []);

  return <json-viewer ref={ref} theme={scheme} data-testid="json-viewer" />;
}
