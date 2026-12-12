/// <reference types="vite/client" />
import type { DetailedHTMLProps, HTMLAttributes } from "react";
import type { JsonViewer } from "@dispatch/json-viewer";
import type { DispatchApi } from "../../preload/api-types";

declare global {
  interface Window {
    api: DispatchApi;
  }
  namespace JSX {
    interface IntrinsicElements {
      "json-viewer": DetailedHTMLProps<HTMLAttributes<JsonViewer>, JsonViewer> & {
        theme?: "dark" | "light";
        "expand-depth"?: number | string;
      };
    }
  }
}

declare module "*.module.css" {
  const classes: Readonly<Record<string, string>>;
  export default classes;
}
